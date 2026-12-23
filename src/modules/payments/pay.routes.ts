import { randomBytes } from "node:crypto"

import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound, pending } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { requireCapability } from "../auth/session.js"
import { toSummary } from "../bookings/bookings.service.js"

export const payRouter = Router()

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

payRouter.post("/links/:token/pay", async (_req, res, next) => {
  try {
    pending("Card payment stays pending until Stripe is connected. No payment has been taken.")
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/bookings/:id/link", requireAuth, async (req, res, next) => {
  try {
    await requireCapability(req, "payments.charge_balance")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    const existing = await query(
      "select token from public.payment_links where booking_id = $1 and expires_at > now() order by created_at desc limit 1",
      [req.params.id]
    )
    if (existing.rowCount) {
      ok(res, { path: `/pay/${existing.rows[0].token}` })
      return
    }
    const token = randomBytes(16).toString("hex")
    await query(
      "insert into public.payment_links (token, booking_id, client_id, expires_at) values ($1,$2,$3, now() + interval '14 days')",
      [token, booking.rows[0].id, booking.rows[0].client_id]
    )
    ok(res, { path: `/pay/${token}` })
  } catch (error) {
    next(error)
  }
})

payRouter.post("/staff/bookings/:id/charge", requireAuth, async (_req, res, next) => {
  try {
    await requireCapability(_req, "payments.charge_balance")
    pending("Card charges stay pending until Stripe is connected. Record a back-office settlement if the balance was taken in store.")
  } catch (error) {
    next(error)
  }
})

payRouter.get("/staff/custom/clients", requireAuth, async (req, res, next) => {
  try {
    await requireCapability(req, "payments.custom_charge")
    const needle = String(req.query.query ?? "").trim().toLowerCase()
    if (needle.length < 2) {
      ok(res, [])
      return
    }
    const rows = await query(
      `select id, first_name, last_name, email, phone, home_site_id from public.clients
       where deleted_at is null and (
         lower(email) like $1 or lower(first_name) like $1 or lower(last_name) like $1
       ) order by first_name limit 20`,
      [`%${needle}%`]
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
    await requireCapability(req, "payments.custom_charge")
    const client = await query("select * from public.clients where id = $1 and deleted_at is null", [req.params.id])
    if (!client.rowCount) notFound("Client")
    ok(res, {
      id: client.rows[0].id,
      name: `${client.rows[0].first_name} ${client.rows[0].last_name}`,
      email: client.rows[0].email,
      phone: client.rows[0].phone,
      homeSiteId: client.rows[0].home_site_id,
      savedCards: [],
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
    await requireCapability(req, "payments.custom_charge")
    parseInput(z.object({ clientId: z.string(), siteId: z.string(), amount: z.number(), reason: z.string() }), req.body)
    pending("Custom card charges stay pending until Stripe is connected. No payment has been taken.")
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
