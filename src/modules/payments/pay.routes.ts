import { randomBytes } from "node:crypto"

import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, notFound, pending } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { assertClientAccess, assertSiteAccess, requireCapability, staffHasAllSites } from "../auth/session.js"
import { toSummary } from "../bookings/bookings.service.js"
import { chargeSavedMethod, ensureStripeCustomer, stripeConfigured } from "../integrations/stripe.js"
import { startStripeCheckout } from "./checkout-session.js"
import { getRules } from "../catalogue/catalogue.service.js"
import { notify } from "../notifications/notify.js"
import { operationalTemplate } from "../mail/templates.js"
import { env } from "../../config/env.js"

export const payRouter = Router()

async function savedCardsFor(clientId: string) {
  const rows = await query(
    "select id, brand, last4, exp_month, exp_year, provider_method_id from public.payment_methods where client_id = $1 and deleted_at is null order by is_default desc",
    [clientId]
  )
  return rows.rows.map((row) => ({
    id: row.id,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.exp_month,
    expYear: row.exp_year,
    providerMethodId: row.provider_method_id as string,
  }))
}

payRouter.get("/links/:token", async (req, res, next) => {
  try {
    const link = await query("select * from public.payment_links where token = $1", [req.params.token])
    if (!link.rowCount) notFound("Payment link")
    const booking = await query("select * from public.bookings where id = $1", [link.rows[0].booking_id])
    if (!booking.rowCount) notFound("Payment link")
    const summary = await toSummary(booking.rows[0])
    const expired = new Date(link.rows[0].expires_at).getTime() < Date.now()
    ok(res, {
      token: req.params.token,
      state: expired ? "expired" : summary.outstandingCents === 0 ? "paid" : "payable",
      title: summary.categoryName,
      reference: summary.reference,
      amountCents: summary.outstandingCents,
    })
  } catch (error) {
    next(error)
  }
})

payRouter.post("/links/:token/pay", async (req, res, next) => {
  try {
    if (!stripeConfigured()) pending("Card payment stays pending until Stripe is connected. No payment has been taken.")
    const link = await query("select * from public.payment_links where token = $1", [req.params.token])
    if (!link.rowCount) notFound("Payment link")
    if (new Date(link.rows[0].expires_at).getTime() < Date.now()) pending("This payment link has expired.")
    const booking = await query("select * from public.bookings where id = $1", [link.rows[0].booking_id])
    if (!booking.rowCount) notFound("Payment link")
    const summary = await toSummary(booking.rows[0])
    if (summary.outstandingCents <= 0) pending("This booking has no outstanding balance.")
    const client = await query<{ email: string }>("select email from public.clients where id = $1", [booking.rows[0].client_id])
    const payment = await query<{ id: string }>(
      `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, site_id)
       values ($1,$2,'balance','pending','payment_link',$3,'stripe',$4) returning id`,
      [booking.rows[0].client_id, booking.rows[0].id, summary.outstandingCents, booking.rows[0].site_id]
    )
    const checkout = await startStripeCheckout({
      paymentId: payment.rows[0].id,
      clientId: booking.rows[0].client_id,
      amountCents: summary.outstandingCents,
      name: `Balance for ${summary.reference}`,
      customerEmail: client.rows[0].email,
      successPath: `/pay/${req.params.token}`,
      cancelPath: `/pay/${req.params.token}`,
      metadata: { bookingId: booking.rows[0].id },
    })
    ok(res, { outcome: "requires_checkout", checkoutUrl: checkout.checkoutUrl })
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/bookings/:id/link", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.charge_balance")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    const existing = await query(
      "select token from public.payment_links where booking_id = $1 and expires_at > now() order by created_at desc limit 1",
      [req.params.id]
    )
    const token = existing.rowCount ? String(existing.rows[0].token) : randomBytes(16).toString("hex")
    if (!existing.rowCount) {
      await query(
        "insert into public.payment_links (token, booking_id, client_id, expires_at) values ($1,$2,$3, now() + interval '14 days')",
        [token, booking.rows[0].id, booking.rows[0].client_id]
      )
    }
    const owner = await query<{ email: string }>("select email from public.clients where id = $1", [booking.rows[0].client_id])
    const path = `/pay/${token}`
    let emailStatus = "skipped"
    if (owner.rowCount) {
      const notified = await notify({
        recipientKind: "client",
        recipientId: booking.rows[0].client_id,
        email: owner.rows[0].email,
        type: "payment.link",
        category: "payment",
        title: "Payment link for your booking",
        body: `A payment link is ready for booking ${booking.rows[0].reference}.`,
        href: path,
        idempotencyKey: `payment.link:${token}`,
        template: operationalTemplate(`Pay the outstanding balance for ${booking.rows[0].reference}: ${env.publicAppUrl}${path}`),
      })
      emailStatus = notified && "emailStatus" in notified ? String(notified.emailStatus ?? "skipped") : notified?.duplicate ? "duplicate" : "skipped"
    }
    ok(res, { path, notified: emailStatus === "accepted", emailStatus })
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/bookings/:id/charge-approval", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.charge_balance")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    const summary = await toSummary(booking.rows[0])
    const rules = await getRules()
    if (rules.chargeLimitCents === null || summary.outstandingCents <= rules.chargeLimitCents) {
      throw new AppError(422, "VALIDATION_ERROR", "This charge is within the staff limit.")
    }
    const existing = await query<{ id: string }>(
      "select id from public.approvals where type = 'charge_over_limit' and reference_id = $1 and status = 'pending' limit 1",
      [booking.rows[0].id]
    )
    if (existing.rowCount) {
      ok(res, { id: existing.rows[0].id })
      return
    }
    const created = await query<{ id: string }>(
      `insert into public.approvals (type, client_id, site_id, reference_id, reason, amount_cents)
       values ('charge_over_limit',$1,$2,$3,$4,$5) returning id`,
      [
        booking.rows[0].client_id,
        booking.rows[0].site_id,
        booking.rows[0].id,
        `Charge ${summary.outstandingCents} cents exceeds the staff limit of ${rules.chargeLimitCents} cents.`,
        summary.outstandingCents,
      ]
    )
    ok(res, { id: created.rows[0].id }, 201)
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/bookings/:id/charge", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.charge_balance")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    const summary = await toSummary(booking.rows[0])
    if (summary.outstandingCents <= 0) pending("This booking has no outstanding balance.")
    const rules = await getRules()
    if (rules.chargeLimitCents !== null && summary.outstandingCents > rules.chargeLimitCents) {
      const approved = await query(
        "select 1 from public.approvals where type = 'charge_over_limit' and reference_id = $1 and status = 'approved' limit 1",
        [booking.rows[0].id]
      )
      if (!approved.rowCount) {
        const pendingApproval = await query(
          "select id from public.approvals where type = 'charge_over_limit' and reference_id = $1 and status = 'pending' limit 1",
          [booking.rows[0].id]
        )
        if (!pendingApproval.rowCount) {
          await query(
            `insert into public.approvals (type, client_id, site_id, reference_id, reason, amount_cents)
             values ('charge_over_limit',$1,$2,$3,$4,$5)`,
            [
              booking.rows[0].client_id,
              booking.rows[0].site_id,
              booking.rows[0].id,
              `Charge ${summary.outstandingCents} cents exceeds the staff limit of ${rules.chargeLimitCents} cents.`,
              summary.outstandingCents,
            ]
          )
        }
        throw new AppError(409, "APPROVAL_REQUIRED", "This charge is above the staff limit and needs a manager approval.")
      }
    }
    if (!stripeConfigured()) pending("Card charges stay pending until Stripe is connected. Record a back-office settlement if the balance was taken in store.")
    const client = await query<{ email: string; first_name: string; last_name: string; stripe_customer_id: string | null }>(
      "select email, first_name, last_name, stripe_customer_id from public.clients where id = $1",
      [booking.rows[0].client_id]
    )
    const cards = await savedCardsFor(booking.rows[0].client_id)
    const requestedId = typeof req.body?.paymentMethodId === "string" ? req.body.paymentMethodId : cards[0]?.id
    const card = cards.find((item) => item.id === requestedId)
    const payment = await query<{ id: string }>(
      `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, site_id)
       values ($1,$2,'balance','pending','back_office',$3,'stripe',$4,$5) returning id`,
      [booking.rows[0].client_id, booking.rows[0].id, summary.outstandingCents, session.userId, booking.rows[0].site_id]
    )
    if (card && client.rows[0].stripe_customer_id) {
      try {
        const intent = await chargeSavedMethod({
          customerId: client.rows[0].stripe_customer_id,
          paymentMethodId: card.providerMethodId,
          amountCents: summary.outstandingCents,
          metadata: { paymentId: payment.rows[0].id, bookingId: booking.rows[0].id },
        })
        if (intent.status === "succeeded") {
          await query(
            "update public.payments set status = 'succeeded', provider_reference = $2, updated_at = now() where id = $1",
            [payment.rows[0].id, intent.id]
          )
          await query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
            payment.rows[0].id,
            summary.outstandingCents,
          ])
          ok(res, { outcome: "completed", outstandingCents: 0 })
          return
        }
      } catch (error) {
        await query("update public.payments set status = 'failed', failure_reason = $2, updated_at = now() where id = $1", [
          payment.rows[0].id,
          "Card charge failed",
        ])
      }
    }
    const checkout = await startStripeCheckout({
      paymentId: payment.rows[0].id,
      clientId: booking.rows[0].client_id,
      amountCents: summary.outstandingCents,
      name: `Balance for ${summary.reference}`,
      customerEmail: client.rows[0].email,
      successPath: `/staff/bookings/${booking.rows[0].id}`,
      cancelPath: `/staff/bookings/${booking.rows[0].id}`,
      metadata: { bookingId: booking.rows[0].id },
    })
    ok(res, { outcome: "requires_checkout", checkoutUrl: checkout.checkoutUrl, outstandingCents: summary.outstandingCents })
  } catch (error) {
    next(error)
  }
})

payRouter.get("/staff/custom/clients", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.custom_charge")
    const needle = String(req.query.query ?? "").trim().toLowerCase()
    if (needle.length < 2) {
      ok(res, [])
      return
    }
    const sites = (await staffHasAllSites(session.role)) ? null : session.siteIds
    const rows = await query(
      `select id, first_name, last_name, email, phone, home_site_id from public.clients
       where deleted_at is null
         and ($2::text[] is null or home_site_id = any($2))
         and (
         lower(email) like $1 or lower(first_name) like $1 or lower(last_name) like $1
       ) order by first_name limit 20`,
      [`%${needle}%`, sites]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      name: `${row.first_name} ${row.last_name}`,
      email: row.email,
      phone: row.phone,
      homeSiteId: row.home_site_id,
    })))
  } catch (error) {
    next(error)
  }
})

payRouter.get("/staff/custom/clients/:id", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.custom_charge")
    const client = await query("select * from public.clients where id = $1 and deleted_at is null", [req.params.id])
    if (!client.rowCount) notFound("Client")
    await assertClientAccess(session, client.rows[0].id)
    const cards = await savedCardsFor(String(req.params.id))
    ok(res, {
      id: client.rows[0].id,
      name: `${client.rows[0].first_name} ${client.rows[0].last_name}`,
      email: client.rows[0].email,
      phone: client.rows[0].phone,
      homeSiteId: client.rows[0].home_site_id,
      savedCards: cards.map(({ providerMethodId: _providerMethodId, ...card }) => card),
    })
  } catch (error) {
    next(error)
  }
})

payRouter.get("/staff/custom/sites", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.custom_charge")
    const rows = await query("select id, name from public.sites where deleted_at is null and ($1::text = 'admin' or id = any($2)) order by name", [
      session.role,
      session.siteIds,
    ])
    ok(res, rows.rows)
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/custom", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.custom_charge")
    const data = parseInput(
      z.object({
        clientId: z.string().uuid(),
        siteId: z.string(),
        amountCents: z.number().int().positive().optional(),
        amount: z.number().optional(),
        reason: z.string().min(3),
        paymentMethodId: z.string().optional(),
      }),
      req.body
    )
    assertSiteAccess(session, data.siteId)
    if (!stripeConfigured()) pending("Custom card charges stay pending until Stripe is connected. No payment has been taken.")
    const amountCents = data.amountCents ?? (typeof data.amount === "number" ? Math.round(data.amount) : 0)
    if (amountCents <= 0) throw new AppError(422, "VALIDATION_ERROR", "Enter an amount greater than $0.")
    const client = await query<{ email: string; first_name: string; last_name: string; stripe_customer_id: string | null }>(
      "select email, first_name, last_name, stripe_customer_id from public.clients where id = $1 and deleted_at is null",
      [data.clientId]
    )
    if (!client.rowCount) notFound("Client")
    const payment = await query<{ id: string }>(
      `insert into public.payments (client_id, type, status, channel, amount_cents, provider, created_by, note, site_id)
       values ($1,'custom','pending','back_office',$2,'stripe',$3,$4,$5) returning id`,
      [data.clientId, amountCents, session.userId, data.reason, data.siteId]
    )
    const cards = await savedCardsFor(data.clientId)
    const card = cards.find((item) => item.id === data.paymentMethodId) ?? cards[0]
    if (card) {
      const customerId = await ensureStripeCustomer({
        email: client.rows[0].email,
        name: `${client.rows[0].first_name} ${client.rows[0].last_name}`,
        existingId: client.rows[0].stripe_customer_id,
      })
      await query("update public.clients set stripe_customer_id = $2, updated_at = now() where id = $1", [data.clientId, customerId])
      try {
        const intent = await chargeSavedMethod({
          customerId,
          paymentMethodId: card.providerMethodId,
          amountCents,
          metadata: { paymentId: payment.rows[0].id },
        })
        if (intent.status === "succeeded") {
          await query("update public.payments set status = 'succeeded', provider_reference = $2, updated_at = now() where id = $1", [
            payment.rows[0].id,
            intent.id,
          ])
          ok(res, { outcome: "completed", paymentId: payment.rows[0].id, amountCents })
          return
        }
      } catch {
        await query("update public.payments set status = 'failed', updated_at = now() where id = $1", [payment.rows[0].id])
      }
    }
    const checkout = await startStripeCheckout({
      paymentId: payment.rows[0].id,
      clientId: data.clientId,
      amountCents,
      name: data.reason,
      customerEmail: client.rows[0].email,
      successPath: "/staff/custom-charge",
      cancelPath: "/staff/custom-charge",
      metadata: { custom: "true" },
    })
    ok(res, { outcome: "requires_checkout", checkoutUrl: checkout.checkoutUrl, paymentId: payment.rows[0].id, amountCents })
  } catch (error) {
    next(error)
  }
})

payRouter.get("/staff/custom", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.custom_charge")
    const rows = await query(
      `select p.*, c.first_name, c.last_name, s.name as site_name, st.name as staff_name
       from public.payments p
       left join public.clients c on c.id = p.client_id
       left join public.sites s on s.id = p.site_id
       left join public.staff_users st on st.id = p.created_by
       where p.type = 'custom' and ($1::text = 'admin' or p.site_id = any($2))
       order by p.created_at desc limit 20`,
      [session.role, session.siteIds]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      createdAt: new Date(row.created_at).toISOString(),
      clientName: row.first_name ? `${row.first_name} ${row.last_name}` : "Unknown client",
      siteName: row.site_name ?? "—",
      staffName: row.staff_name ?? "Staff",
      amountCents: row.amount_cents,
      status: row.status,
      reason: row.note ?? "",
    })))
  } catch (error) {
    next(error)
  }
})
