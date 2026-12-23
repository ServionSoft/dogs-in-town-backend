import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { addMinutes } from "../../shared/dates.js"
import { AppError, forbidden, notFound, pending, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { depositAmount, splitAcrossDogs } from "../../shared/money.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, assertSiteAccess, effectiveClientId, requireCapability, requireSession } from "../auth/session.js"
import { getCategory, listAddOns, listSites, listTransportZones } from "../catalogue/catalogue.service.js"
import { bookingDetail, nextReference, toSummary } from "./bookings.service.js"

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
      }),
      req.body
    )
    ok(
      res,
      data.dates.map((date) => ({
        date,
        closedReason: "Live availability is pending the Acuity connection",
        slots: [],
      }))
    )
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
    const draft = parseInput(draftSchema, req.body.draft ?? req.body)
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const variant = category.variants.find((item) => item.id === draft.variantId)
    if (!variant) {
      ok(res, null)
      return
    }
    const dates = Math.max(1, draft.slots.length)
    const dogs = Math.max(1, draft.dogIds.length)
    const unit = category.serviceLine === "boarding" ? variant.priceCents * Math.max(1, draft.nights) : variant.priceCents
    const servicesCents = unit * dates * (category.serviceLine === "puppy_yoga" ? 1 : dogs)
    const addOns = (await listAddOns()).filter((addOn) => draft.addOnIds.includes(addOn.id))
    const addOnsNowCents = addOns.filter((addOn) => addOn.paymentTiming === "at_booking").reduce((sum, addOn) => sum + addOn.priceCents, 0)
    const addOnsInStoreCents = addOns.filter((addOn) => addOn.paymentTiming === "in_store").reduce((sum, addOn) => sum + addOn.priceCents, 0)
    const depositCents = category.paymentMode === "deposit" && category.depositCents
      ? depositAmount(category.depositCents, category.depositBasis, Math.max(1, draft.nights)) * dogs * dates
      : null
    const dueNowCents = (depositCents ?? servicesCents) + addOnsNowCents
    ok(res, {
      lines: [
        { label: variant.name, detail: null, cents: servicesCents, timing: depositCents ? "in_store" : "now" },
        ...addOns.map((addOn) => ({
          label: addOn.name,
          detail: null,
          cents: addOn.priceCents,
          timing: addOn.paymentTiming === "in_store" ? "in_store" : "now",
        })),
      ],
      servicesCents,
      addOnsNowCents,
      addOnsInStoreCents,
      fullPriceCents: servicesCents + addOnsNowCents + addOnsInStoreCents,
      depositCents,
      dueNowCents,
      dueInStoreCents: Math.max(0, servicesCents + addOnsInStoreCents - (depositCents ?? servicesCents)),
      dogCount: dogs,
      dateCount: dates,
      nights: draft.nights,
      isEstimate: draft.slots.length === 0 || (category.serviceLine !== "puppy_yoga" && draft.dogIds.length === 0),
    })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const draft = parseInput(draftSchema, req.body.draft ?? req.body)
    if (!draft.siteId || !draft.variantId || draft.slots.length === 0) validation("Complete the booking details before submitting.")
    if (!draft.consents.terms) throw new AppError(422, "CONSENT_REQUIRED", "Accept the booking terms before paying.")
    const { category } = await getCategory({ id: draft.categoryId }, true)
    const variant = category.variants.find((item) => item.id === draft.variantId)
    if (!variant) notFound("Service")
    const dogs = draft.dogIds.length
      ? (await query("select * from public.dogs where id = any($1) and client_id = $2 and deleted_at is null", [draft.dogIds, clientId])).rows
      : []
    if (category.serviceLine !== "puppy_yoga" && dogs.length === 0) validation("Choose your dogs.")
    const addOns = (await listAddOns()).filter((addOn) => draft.addOnIds.includes(addOn.id))
    const site = (await listSites()).find((item) => item.id === draft.siteId)
    if (!site) notFound("Location")

    const groupId = await withTransaction(async (client) => {
      const group = await client.query<{ id: string }>(
        "insert into public.booking_groups (client_id, is_recurring) values ($1,$2) returning id",
        [clientId, Boolean(draft.recurringWeeks && draft.recurringWeeks > 1)]
      )
      const targets = dogs.length ? dogs : [null]
      const prices = splitAcrossDogs(
        (category.serviceLine === "boarding" ? variant.priceCents * Math.max(1, draft.nights) : variant.priceCents) * draft.slots.length,
        targets.length
      )
      for (const slot of draft.slots) {
        for (const [index, dog] of targets.entries()) {
          const reference = await nextReference()
          const deposit = category.paymentMode === "deposit" && category.depositCents
            ? depositAmount(category.depositCents, category.depositBasis, Math.max(1, draft.nights))
            : 0
          const booking = await client.query<{ id: string }>(
            `insert into public.bookings (
               reference, group_id, client_id, dog_id, attendees, site_id, category_id, variant_id, status, source,
               start_at, end_at, nights, price_cents, deposit_cents, transport_legs, acuity_calendar_id, form_answers, availability_status
             ) values ($1,$2,$3,$4,$5,$6,$7,$8,'requested','portal',$9,$10,$11,$12,$13,$14,$15,$16::jsonb,'integration_pending')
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
              prices[index],
              deposit,
              variant.includesTransport ? ["pickup", "dropoff"] : [],
              site.acuityCalendarId,
              JSON.stringify(draft.formAnswers),
            ]
          )
          for (const addOn of addOns) {
            await client.query(
              `insert into public.booking_add_ons (booking_id, add_on_id, name, price_cents, payment_timing)
               values ($1,$2,$3,$4,$5)`,
              [booking.rows[0].id, addOn.id, addOn.name, addOn.priceCents, addOn.paymentTiming]
            )
          }
          const due = deposit || prices[index]
          if (due > 0) {
            await client.query(
              `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, site_id)
               values ($1,$2,$3,'pending','online',$4,'stripe',$5,$6)`,
              [clientId, booking.rows[0].id, deposit ? "deposit" : "full", due, session.userId, draft.siteId]
            )
          }
        }
      }
      return group.rows[0].id
    })

    ok(res, {
      outcome: "pending_integration",
      groupId,
      message: "Booking request saved. Live availability and card payment stay pending until Acuity and Stripe are connected.",
    }, 201)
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
    const summaries = await Promise.all(filtered.map(toSummary))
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
    const summaries = await Promise.all(bookings.rows.map(toSummary))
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
    const rows = await query(
      `select * from public.bookings
       where ($1::text[] is null or site_id = any($1))
         and ($2::text is null or site_id = $2)
       order by start_at`,
      [sites, typeof req.query.siteId === "string" ? req.query.siteId : null]
    )
    const summaries = await Promise.all(rows.rows.map(toSummary))
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = Math.min(50, Number(req.query.pageSize ?? 25))
    const start = (page - 1) * pageSize
    ok(res, { items: summaries.slice(start, start + pageSize), page, pageSize, total: summaries.length })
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
    await query("update public.bookings set status = 'cancelled', updated_at = now() where id = $1", [bookingId])
    await recordAudit(session, {
      action: "booking.cancel",
      entityType: "booking",
      entityId: bookingId,
      summary: `Cancelled ${booking.rows[0].reference}.`,
      siteId: booking.rows[0].site_id,
    })
    ok(res, { id: bookingId, reference: booking.rows[0].reference })
  } catch (error) {
    next(error)
  }
})

bookingsRouter.post("/:id/reschedule", requireAuth, async (req, res, next) => {
  try {
    pending("Rescheduling needs live Acuity availability. Choose a new time after the calendar is connected.")
  } catch (error) {
    next(error)
  }
})
