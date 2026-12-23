import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { addMinutes, toSydneyDate } from "../../shared/dates.js"
import { AppError, forbidden, notFound, pending, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { readIdempotent, writeIdempotent } from "../../shared/idempotency.js"
import { splitAcrossDogs } from "../../shared/money.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, assertSiteAccess, effectiveClientId, requireCapability, requireSession, requireVerifiedClient } from "../auth/session.js"
import { getCategory, listSites, listTransportZones } from "../catalogue/catalogue.service.js"
import { acuityCancelAppointment, acuityConfigured, acuityRescheduleAppointment, acuityTimes } from "../integrations/acuity.js"
import { stripeConfigured } from "../integrations/stripe.js"
import { startStripeCheckout } from "../payments/checkout-session.js"
import { priceCheckout } from "../commerce/checkout-pricing.js"
import { chargeSavedMethod } from "../integrations/stripe.js"
import { notifyBookingEvent } from "../mail/booking-mail.js"
import { operationalTemplate } from "../mail/templates.js"
import { notifySiteStaff } from "../notifications/notify.js"
import { notifyPaymentFailed, notifyPaymentReceipt } from "../notifications/events.js"
import { bookingDetail, nextReference, toSummaries } from "./bookings.service.js"
import { cancelBookingAndRestore } from "./cancel-booking.js"
import { expandDraftSlots } from "./draft-slots.js"
import { assertCustomerChangeWindow, assertDogsEligible, assertNoticeDays, assertSiteCapacity } from "./eligibility.js"

const draftSchema = z.object({
  categoryId: z.string().min(1),
  variantId: z.string().nullable(),
  dogIds: z.array(z.string()).default([]),
  attendees: z.number().int().min(0).default(1),
  siteId: z.string().nullable(),
  slots: z.array(z.object({ date: z.string(), time: z.string(), startAt: z.string() })).default([]),
  nights: z.number().int().min(0).default(0),
  recurringWeeks: z.number().int().nullable().optional(),
  addOnIds: z.array(z.string()).default([]),
  formAnswers: z.record(z.string(), z.string()).default({}),
  consents: z.record(z.string(), z.boolean()).default({}),
})

export const bookingsRouter = Router()

bookingsRouter.post("/availability", requireAuth, async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        categoryId: z.string(),
        variantId: z.string().nullable(),
        siteId: z.string(),
        dogCount: z.number().int().min(1),
        dates: z.array(z.string()),
        ignoreBookingIds: z.array(z.string()).optional(),
      }),
      req.body
    )
    if (!acuityConfigured()) {
      ok(
        res,
        data.dates.map((date) => ({
          date,
          closedReason: "Live availability is pending the Acuity connection",
          slots: [],
        }))
      )
      return
    }
    const { category } = await getCategory({ id: data.categoryId }, true)
    const variant = category.variants.find((item) => item.id === data.variantId) ?? category.variants[0]
    const site = (await listSites()).find((item) => item.id === data.siteId)
    if (!variant || !site) notFound("Service")
    if (!site.acuityCalendarId || !variant.acuityAppointmentTypeId) {
      ok(res, data.dates.map((date) => ({ date, closedReason: "This service is not mapped to an Acuity calendar yet.", slots: [] })))
      return
    }
    const ignored = data.ignoreBookingIds?.length
      ? (
          await query<{ start_at: Date }>(
            "select start_at from public.bookings where id = any($1::uuid[]) and status <> 'cancelled'",
            [data.ignoreBookingIds]
          )
        ).rows.map((row) => new Date(row.start_at).toISOString())
      : []
    const days = []
    for (const date of data.dates) {
      const times = await acuityTimes({
        appointmentTypeId: variant.acuityAppointmentTypeId,
        calendarId: site.acuityCalendarId,
        date,
      })
      const slots = times.map((slot) => {
        const startAt = new Date(slot.time).toISOString()
        const remaining = (slot.slotsAvailable ?? 1) + (ignored.includes(startAt) ? 1 : 0)
        return {
          date,
          time: new Date(slot.time).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Australia/Sydney" }),
          startAt,
          remaining,
          available: remaining > 0,
        }
      })
      days.push({
        date,
        closedReason: slots.some((slot) => slot.available) ? null : "No times are available on this date.",
        slots,
      })
    }
    ok(res, days)
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/sites", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const data = parseInput(z.object({ categoryId: z.string(), variantId: z.string().nullable() }), req.body)
    const { category } = await getCategory({ id: data.categoryId }, true)
    const variant = category.variants.find((item) => item.id === data.variantId) ?? null
    const client = (await query("select * from public.clients where id = $1", [clientId])).rows[0]
    const sites = await listSites()
    const zones = await listTransportZones()
    const filtered = sites.filter((site) => {
      if (!site.categoryIds.includes(category.id)) return false
      if (!variant?.includesTransport) return true
      const zone = zones.find((item) => item.hubSiteId === site.id && item.suburbs.includes(client.address_suburb))
      return site.isTransportHub && Boolean(zone)
    })
    ok(res, {
      sites: filtered,
      homeSiteId: client.home_site_id,
      transportUnavailableFor: variant?.includesTransport && filtered.length === 0 ? client.address_suburb : null,
    })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/quote", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const draft = parseInput(draftSchema, req.body.draft ?? req.body)
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const variant = category.variants.find((item) => item.id === draft.variantId)
    if (!variant) {
      ok(res, null)
      return
    }
    const slots = expandDraftSlots(draft.slots, draft.recurringWeeks)
    const priced = await priceCheckout(effectiveClientId(session), { ...draft, slots }, { redemption: null, couponCode: null, useWallet: false })
    if (!priced) {
      ok(res, null)
      return
    }
    const dates = Math.max(1, slots.length)
    ok(res, {
      lines: priced.lines,
      servicesCents: priced.servicesCents,
      addOnsNowCents: priced.addOnsNowCents,
      addOnsInStoreCents: priced.addOnsInStoreCents,
      fullPriceCents: priced.fullPriceCents,
      depositCents: priced.depositCents,
      dueNowCents: priced.dueNowCents,
      dueInStoreCents: priced.dueInStoreCents,
      dogCount: priced.dogCount,
      dateCount: dates,
      nights: draft.nights,
      isEstimate: slots.length === 0 || (category.serviceLine !== "puppy_yoga" && draft.dogIds.length === 0),
    })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const cached = await readIdempotent(req)
    if (cached) {
      ok(res, cached, 201)
      return
    }
    const clientId = effectiveClientId(session)
    await requireVerifiedClient(session)
    const draft = parseInput(draftSchema, req.body.draft ?? req.body)
    const choice = {
      redemption: req.body.redemption ?? null,
      couponCode: typeof req.body.couponCode === "string" ? req.body.couponCode : null,
      useWallet: Boolean(req.body.useWallet),
    }
    if (!draft.siteId || !draft.variantId || draft.slots.length === 0) validation("Complete the booking details before submitting.")
    if (!draft.consents.terms) throw new AppError(422, "CONSENT_REQUIRED", "Accept the booking terms before paying.")
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const variant = category.variants.find((item) => item.id === draft.variantId)
    if (!variant) notFound("Service")
    const dogs = draft.dogIds.length
      ? (await query("select * from public.dogs where id = any($1) and client_id = $2 and deleted_at is null", [draft.dogIds, clientId])).rows
      : []
    if (category.serviceLine !== "puppy_yoga" && dogs.length === 0) validation("Choose your dogs.")
    if (variant.dogCount && dogs.length && dogs.length !== variant.dogCount) validation("Choose the number of dogs required for this service.")
    await assertDogsEligible(category, dogs)
    const allowedAddOns = new Set(category.addOnIds)
    if (draft.addOnIds.some((id) => !allowedAddOns.has(id))) throw new AppError(422, "ADD_ON_UNAVAILABLE", "One of the selected extras is not available for this service.")
    const site = (await listSites()).find((item) => item.id === draft.siteId)
    if (!site) notFound("Location")
    if (!site.categoryIds.includes(category.id)) throw new AppError(422, "SITE_UNAVAILABLE", "This service is not offered at the selected location.")
    const slots = expandDraftSlots(draft.slots, draft.recurringWeeks)
    for (const slot of slots) {
      const start = new Date(slot.startAt)
      if (Number.isNaN(start.getTime())) validation("Choose a valid appointment time.")
      if (start.getTime() < Date.now()) validation("Choose a future appointment time.")
      if (toSydneyDate(start) !== slot.date) validation("The appointment time does not match the selected date.")
    }
    assertNoticeDays(category, slots.map((slot) => slot.date))
    await assertSiteCapacity(draft.siteId, slots.map((slot) => slot.date), Math.max(1, dogs.length || draft.attendees))
    if (draft.dogIds.length) {
      const duplicate = await query(
        `select 1 from public.bookings
         where dog_id = any($1) and start_at = any($2::timestamptz[]) and status <> 'cancelled'
         limit 1`,
        [draft.dogIds, slots.map((slot) => slot.startAt)]
      )
      if (duplicate.rowCount) throw new AppError(409, "DUPLICATE_BOOKING", "That dog already has a booking at this time.")
    }
    if (acuityConfigured()) {
      if (!site.acuityCalendarId || !variant.acuityAppointmentTypeId) {
        throw new AppError(409, "ACUITY_UNMAPPED", "This service is not mapped to Acuity yet.")
      }
      for (const slot of slots) {
        const times = await acuityTimes({
          appointmentTypeId: variant.acuityAppointmentTypeId,
          calendarId: site.acuityCalendarId,
          date: slot.date,
        })
        const match = times.some((item) => new Date(item.time).toISOString() === new Date(slot.startAt).toISOString())
        if (!match) throw new AppError(409, "SLOT_UNAVAILABLE", "That time is no longer available.")
      }
    }

    const priced = await priceCheckout(clientId, { ...draft, slots }, choice)
    if (!priced) validation("Complete the booking details before submitting.")
    const groupId = await withTransaction(async (client) => {
      const group = await client.query<{ id: string }>(
        "insert into public.booking_groups (client_id, is_recurring) values ($1,$2) returning id",
        [clientId, Boolean(draft.recurringWeeks && draft.recurringWeeks > 1)]
      )
      const targets = dogs.length ? dogs : [null]
      const visitCount = targets.length * slots.length
      const banded = category.weightBands.length > 0
      const yoga = category.serviceLine === "puppy_yoga"
      const unit = category.serviceLine === "boarding" ? variant.priceCents * Math.max(1, draft.nights) : variant.priceCents
      const packageShares = splitAcrossDogs(unit, targets.length)
      const discounts = splitAcrossDogs(priced.discountCents, visitCount)
      const deposits = splitAcrossDogs(priced.depositCents ?? 0, visitCount)
      const collectNow = splitAcrossDogs(priced.walletAppliedCents + priced.dueNowCents, visitCount)
      const chargeShares = priced.chargeLines.map((line) => splitAcrossDogs(line.cents, visitCount))
      let visitIndex = 0
      if (priced.passId) {
        await client.query("update public.package_passes set visits_used = visits_used + $2, updated_at = now() where id = $1", [priced.passId, visitCount])
      }
      if (priced.membershipId) {
        await client.query("update public.memberships set visits_used_this_week = visits_used_this_week + $2, updated_at = now() where id = $1", [
          priced.membershipId,
          visitCount,
        ])
      }
      if (priced.walletAppliedCents > 0) {
        const locked = await client.query<{ balance: string }>(
          "select coalesce(sum(amount_cents),0)::text as balance from public.wallet_entries where client_id = $1",
          [clientId]
        )
        if (Number(locked.rows[0].balance) < priced.walletAppliedCents) {
          throw new AppError(409, "WALLET_CHANGED", "Wallet credit changed. Review the total and try again.")
        }
        await client.query(
          "insert into public.wallet_entries (client_id, type, amount_cents, reason, created_by) values ($1,'booking_credit',$2,$3,$4)",
          [clientId, -priced.walletAppliedCents, "Applied at booking checkout", session.userId]
        )
      }
      let walletLeft = priced.walletAppliedCents
      let cardLeft = priced.dueNowCents
      for (const slot of slots) {
        for (const [index, dog] of targets.entries()) {
          const reference = await nextReference(client)
          const priceCents = yoga ? unit * Math.max(1, draft.attendees) : banded ? unit : packageShares[index]
          const deposit = deposits[visitIndex] ?? 0
          const booking = await client.query<{ id: string }>(
            `insert into public.bookings (
               reference, group_id, client_id, dog_id, attendees, site_id, category_id, variant_id, status, source,
               start_at, end_at, nights, price_cents, discount_cents, deposit_cents, transport_legs, acuity_calendar_id, form_answers,
               availability_status, pass_redemption_id, membership_redemption_id, coupon_code
             ) values ($1,$2,$3,$4,$5,$6,$7,$8,'requested','portal',$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21)
             returning id`,
            [
              reference,
              group.rows[0].id,
              clientId,
              dog?.id ?? null,
              dog ? 1 : draft.attendees,
              draft.siteId,
              category.id,
              variant.id,
              slot.startAt,
              addMinutes(slot.startAt, variant.durationMinutes * Math.max(1, draft.nights || 1)),
              draft.nights,
              priceCents,
              discounts[visitIndex] ?? 0,
              deposit,
              variant.includesTransport ? ["pickup", "dropoff"] : [],
              site.acuityCalendarId,
              JSON.stringify(draft.formAnswers),
              acuityConfigured() ? "available" : "integration_pending",
              priced.passId,
              priced.membershipId,
              priced.couponCode,
            ]
          )
          for (const [lineIndex, line] of priced.chargeLines.entries()) {
            const share = chargeShares[lineIndex][visitIndex] ?? 0
            if (share <= 0) continue
            await client.query(
              `insert into public.booking_add_ons (booking_id, add_on_id, name, price_cents, payment_timing)
               values ($1,$2,$3,$4,$5)`,
              [booking.rows[0].id, line.addOnId, line.name, share, line.timing === "in_store" ? "in_store" : "at_booking"]
            )
          }
          const due = collectNow[visitIndex] ?? 0
          const walletShare = Math.min(walletLeft, due)
          walletLeft -= walletShare
          if (walletShare > 0) {
            await client.query(
              `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, site_id, note)
               values ($1,$2,$3,'succeeded','wallet',$4,'internal',$5,$6,'Wallet credit')`,
              [clientId, booking.rows[0].id, deposit ? "deposit" : "full", walletShare, session.userId, draft.siteId]
            )
          }
          const cardShare = Math.min(cardLeft, Math.max(0, due - walletShare))
          cardLeft -= cardShare
          if (cardShare > 0) {
            await client.query(
              `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, site_id)
               values ($1,$2,$3,'pending','online',$4,'stripe',$5,$6)`,
              [clientId, booking.rows[0].id, deposit ? "deposit" : "full", cardShare, session.userId, draft.siteId]
            )
          }
          visitIndex += 1
        }
      }
      return group.rows[0].id
    })

    await recordAudit(session, {
      action: "booking.create",
      entityType: "booking_group",
      entityId: groupId,
      summary: "Created a booking request.",
      siteId: draft.siteId,
    })
    const payments = await query<{ id: string; amount_cents: number }>(
      "select p.id, p.amount_cents from public.payments p join public.bookings b on b.id = p.booking_id where b.group_id = $1 and p.status = 'pending'",
      [groupId]
    )
    const dueNow = payments.rows.reduce((sum, row) => sum + row.amount_cents, 0)
    let payload: Record<string, unknown> = {
      outcome: "pending_integration",
      groupId,
      message: acuityConfigured()
        ? "Booking request saved. Staff confirmation still requires an Acuity appointment."
        : "Booking request saved. Live availability and card payment stay pending until Acuity and Stripe are connected.",
    }
    const client = await query<{ email: string; stripe_customer_id: string | null }>(
      "select email, stripe_customer_id from public.clients where id = $1",
      [clientId]
    )
    const savedMethodId = typeof req.body?.card?.paymentMethodId === "string" ? req.body.card.paymentMethodId : null
    let savedCardCharged = false
    if (stripeConfigured() && dueNow > 0 && payments.rows[0] && req.body?.card?.kind === "saved" && savedMethodId) {
      const method = await query<{ provider_method_id: string }>(
        "select provider_method_id from public.payment_methods where id = $1 and client_id = $2 and deleted_at is null",
        [savedMethodId, clientId]
      )
      if (method.rowCount && client.rows[0].stripe_customer_id) {
        try {
          const intent = await chargeSavedMethod({
            customerId: client.rows[0].stripe_customer_id,
            paymentMethodId: method.rows[0].provider_method_id,
            amountCents: dueNow,
            metadata: { paymentId: payments.rows[0].id, groupId },
          })
          if (intent.status === "succeeded") {
            for (const payment of payments.rows) {
              await query(
                "update public.payments set status = 'succeeded', provider_reference = $2, updated_at = now() where id = $1",
                [payment.id, intent.id]
              )
              await query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
                payment.id,
                payment.amount_cents,
              ])
            }
            savedCardCharged = true
            for (const payment of payments.rows) await notifyPaymentReceipt(payment.id)
            payload = {
              outcome: "pending_integration",
              groupId,
              message: acuityConfigured()
                ? "Booking request saved and the saved card was charged. Staff confirmation still requires an Acuity appointment."
                : "Booking request saved and the saved card was charged. Live availability stays pending until Acuity is connected.",
            }
          }
        } catch {
          if (payments.rows[0]) await notifyPaymentFailed(payments.rows[0].id)
          payload = { outcome: "pending_integration", groupId, message: "The saved card could not be charged. No successful payment was recorded." }
        }
      }
    }
    if (stripeConfigured() && dueNow > 0 && payments.rows[0] && !savedCardCharged && payload.message !== "The saved card could not be charged. No successful payment was recorded.") {
      const checkout = await startStripeCheckout({
        paymentId: payments.rows[0].id,
        clientId,
        amountCents: dueNow,
        name: `${category.name} booking`,
        customerEmail: client.rows[0].email,
        successPath: `/book/requested/${groupId}`,
        cancelPath: "/book/payment",
        metadata: { groupId },
        saveCard: true,
      })
      payload = { outcome: "requires_checkout", groupId, checkoutUrl: checkout.checkoutUrl }
    } else if (dueNow === 0) {
      payload = {
        outcome: "pending_integration",
        groupId,
        message: acuityConfigured()
          ? "Booking request saved. No card payment was required."
          : "Booking request saved. Live availability stays pending until Acuity is connected.",
      }
    }
    await notifyBookingEvent({
      clientId,
      email: client.rows[0].email,
      type: "booking.request",
      reference: groupId,
      href: `/account/bookings`,
    })
    if (draft.siteId) {
      await notifySiteStaff({
        siteId: draft.siteId,
        type: "booking.request.staff",
        title: "New booking request",
        body: `A customer submitted booking request ${groupId}.`,
        href: "/staff/requests",
        idempotencyKey: `booking.request.staff:${groupId}`,
        template: operationalTemplate(`A customer submitted booking request ${groupId}.`),
      })
    }
    await writeIdempotent(req, session.userId, payload)
    ok(res, payload, 201)
  } catch (error) {
    next(error)
  }
})

bookingsRouter.get("/mine", requireAuth, async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const view = String(req.query.view ?? "upcoming")
    const page = Math.max(1, Number(req.query.page ?? 1))
    const rows = await query("select * from public.bookings where client_id = $1 order by start_at", [clientId])
    const now = new Date().toISOString()
    const filtered = rows.rows.filter((booking) => {
      if (view === "requests") return booking.status === "requested"
      const active = ["confirmed", "checked_in", "ready_for_pickup"].includes(booking.status)
      if (view === "upcoming") return active && new Date(booking.end_at).toISOString() >= now
      return !active || new Date(booking.end_at).toISOString() < now
    })
    const summaries = await toSummaries(filtered)
    const start = (page - 1) * 10
    ok(res, { items: summaries.slice(start, start + 10), page, pageSize: 10, total: summaries.length })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.get("/groups/:id", requireAuth, async (req, res, next) => {
  try {
    const group = await query("select * from public.booking_groups where id = $1", [req.params.id])
    if (!group.rowCount) notFound("Booking")
    await assertClientAccess(requireSession(req), group.rows[0].client_id)
    const bookings = await query("select * from public.bookings where group_id = $1 order by start_at", [req.params.id])
    const first = bookings.rows[0]
    if (!first) notFound("Booking")
    const summaries = await toSummaries(bookings.rows)
    const category = await query("select name, flow from public.service_categories where id = $1", [first.category_id])
    const site = await query("select name, address, suburb, postcode from public.sites where id = $1", [first.site_id])
    ok(res, {
      groupId: req.params.id,
      status: first.status,
      flow: category.rows[0]?.flow ?? "request",
      isRecurring: group.rows[0].is_recurring,
      categoryName: category.rows[0]?.name ?? first.category_id,
      siteName: site.rows[0]?.name ?? first.site_id,
      siteAddress: site.rowCount ? `${site.rows[0].address}, ${site.rows[0].suburb} ${site.rows[0].postcode}` : "",
      bookings: summaries,
      paidNowCents: summaries.reduce((sum, item) => sum + item.paidCents, 0),
      dueInStoreCents: summaries.reduce((sum, item) => sum + item.outstandingCents, 0),
    })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.view")
    const sites = session.role === "admin" ? null : session.siteIds
    const requestedSite = typeof req.query.siteId === "string" ? req.query.siteId : session.activeSiteId
    if (requestedSite) assertSiteAccess(session, requestedSite)
    const from = typeof req.query.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : null
    const to = typeof req.query.to === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : null
    const categoryId = typeof req.query.categoryId === "string" && req.query.categoryId ? req.query.categoryId : null
    const rows = await query(
      `select * from public.bookings
       where ($1::text[] is null or site_id = any($1))
         and ($2::text is null or site_id = $2)
         and ($3::date is null or (start_at at time zone 'Australia/Sydney')::date >= $3::date)
         and ($4::date is null or (start_at at time zone 'Australia/Sydney')::date <= $4::date)
         and ($5::text is null or category_id = $5)
       order by start_at`,
      [sites, requestedSite, from, to, categoryId]
    )
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = Math.min(50, Number(req.query.pageSize ?? 25))
    const start = (page - 1) * pageSize
    const pageRows = rows.rows.slice(start, start + pageSize)
    ok(res, { items: await toSummaries(pageRows), page, pageSize, total: rows.rowCount ?? rows.rows.length })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.get("/:id", requireAuth, async (req, res, next) => {
  try {
    const bookingId = String(req.params.id)
    const detail = await bookingDetail(bookingId)
    if (!detail) notFound("Booking")
    const session = requireSession(req)
    if (session.role === "client" || session.impersonatingClientId) await assertClientAccess(session, detail.booking.clientId)
    else {
      await requireCapability(req, "bookings.view")
      assertSiteAccess(session, detail.booking.siteId)
    }
    ok(res, detail)
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/:id/cancel", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const bookingId = String(req.params.id)
    const booking = await query("select * from public.bookings where id = $1", [bookingId])
    if (!booking.rowCount) notFound("Booking")
    if (booking.rows[0].client_id !== effectiveClientId(session) && session.role === "client") forbidden()
    if (!["requested", "confirmed"].includes(booking.rows[0].status)) {
      throw new AppError(409, "OUTSIDE_POLICY", "This booking can no longer be changed.")
    }
    if (session.role === "client") assertCustomerChangeWindow(booking.rows[0].start_at)
    if (acuityConfigured() && booking.rows[0].acuity_appointment_id) {
      await acuityCancelAppointment(booking.rows[0].acuity_appointment_id)
    }
    await cancelBookingAndRestore(booking.rows[0])
    await recordAudit(session, {
      action: "booking.cancel",
      entityType: "booking",
      entityId: bookingId,
      summary: `Cancelled ${booking.rows[0].reference}.`,
      siteId: booking.rows[0].site_id,
    })
    const owner = await query<{ email: string }>("select email from public.clients where id = $1", [booking.rows[0].client_id])
    if (owner.rowCount) {
      await notifyBookingEvent({
        clientId: booking.rows[0].client_id,
        email: owner.rows[0].email,
        type: "booking.cancelled",
        reference: booking.rows[0].reference,
        href: `/account/bookings/${bookingId}`,
      })
    }
    ok(res, { id: bookingId, reference: booking.rows[0].reference })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/:id/reschedule", requireAuth, async (req, res, next) => {
  try {
    if (!acuityConfigured()) pending("Rescheduling needs live Acuity availability. Choose a new time after the calendar is connected.")
    const session = requireSession(req)
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    if (booking.rows[0].client_id !== effectiveClientId(session) && session.role === "client") forbidden()
    if (session.role === "client") assertCustomerChangeWindow(booking.rows[0].start_at)
    const data = parseInput(z.object({ startAt: z.string().min(1) }), req.body)
    const start = new Date(data.startAt)
    if (Number.isNaN(start.getTime()) || start.getTime() < Date.now()) validation("Choose a future appointment time.")
    if (!booking.rows[0].acuity_appointment_id) pending("This booking is not linked to an Acuity appointment yet.")
    await acuityRescheduleAppointment(booking.rows[0].acuity_appointment_id, start.toISOString())
    const durationMs = new Date(booking.rows[0].end_at).getTime() - new Date(booking.rows[0].start_at).getTime()
    const endAt = new Date(start.getTime() + durationMs).toISOString()
    await query(
      `insert into public.booking_reschedules (booking_id, previous_start_at, previous_end_at, next_start_at, next_end_at, changed_by)
       values ($1,$2,$3,$4,$5,$6)`,
      [req.params.id, booking.rows[0].start_at, booking.rows[0].end_at, start.toISOString(), endAt, session.userId]
    )
    await query("update public.bookings set start_at = $2, end_at = $3, updated_at = now() where id = $1", [req.params.id, start.toISOString(), endAt])
    await recordAudit(session, {
      action: "booking.reschedule",
      entityType: "booking",
      entityId: String(req.params.id),
      summary: `Rescheduled ${booking.rows[0].reference}.`,
      siteId: booking.rows[0].site_id,
    })
    const owner = await query<{ email: string }>("select email from public.clients where id = $1", [booking.rows[0].client_id])
    if (owner.rowCount) {
      await notifyBookingEvent({
        clientId: booking.rows[0].client_id,
        email: owner.rows[0].email,
        type: "booking.rescheduled",
        reference: booking.rows[0].reference,
        href: `/account/bookings/${req.params.id}`,
        startAt: start.toISOString(),
      })
    }
    ok(res, { id: req.params.id, startAt: start.toISOString() })
  } catch (error) {
    next(error)
  }
})
