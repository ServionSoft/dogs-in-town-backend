import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, notFound, pending } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { assertClientAccess, effectiveClientId, requireCapability, requireSession } from "../auth/session.js"
import { walletBalance } from "../people/mappers.js"

export const commerceRouter = Router()
commerceRouter.use(requireAuth)

commerceRouter.get("/wallet/:clientId", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.clientId)
    const entries = await query("select * from public.wallet_entries where client_id = $1 order by created_at desc", [req.params.clientId])
    ok(res, {
      balanceCents: await walletBalance(req.params.clientId),
      entries: entries.rows.map((row) => ({
        id: row.id,
        clientId: row.client_id,
        type: row.type,
        amountCents: row.amount_cents,
        reason: row.reason,
        bookingId: row.booking_id,
        createdBy: row.created_by,
        createdAt: new Date(row.created_at).toISOString(),
      })),
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/payments/:clientId", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.clientId)
    const rows = await query("select * from public.payments where client_id = $1 order by created_at desc", [req.params.clientId])
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      bookingId: row.booking_id,
      type: row.type,
      status: row.status,
      channel: row.channel,
      amountCents: row.amount_cents,
      stripePaymentIntentId: row.provider_reference,
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
      failureReason: row.failure_reason,
      note: row.note,
      siteId: row.site_id,
    })))
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/payment-methods/:clientId", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.clientId)
    ok(res, [])
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/packages/:clientId", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.clientId)
    const rows = await query(
      `select p.*, pr.name, pr.price_cents, pr.visits, pr.validity_months, pr.dog_count, pr.includes_transport, pr.includes_adventure, pr.day_type, pr.family_name, pr.package_category_id
       from public.package_passes p join public.package_products pr on pr.id = p.product_id
       where p.client_id = $1 order by p.purchased_at desc`,
      [req.params.clientId]
    )
    const dogs = await query<{ pass_id: string; name: string }>(
      `select pd.pass_id, d.name from public.package_pass_dogs pd join public.dogs d on d.id = pd.dog_id
       where pd.pass_id = any($1)`,
      [rows.rows.map((row) => row.id)]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      productId: row.product_id,
      code: row.code,
      visitsTotal: row.visits_total,
      visitsUsed: row.visits_used,
      purchasedAt: new Date(row.purchased_at).toISOString(),
      expiresAt: new Date(row.expires_at).toISOString(),
      status: row.status,
      name: row.name,
      visitsLeft: row.visits_total - row.visits_used,
      dogNames: dogs.rows.filter((dog) => dog.pass_id === row.id).map((dog) => dog.name),
      redemptions: [],
      product: {
        id: row.product_id,
        name: row.name,
        familyName: row.family_name,
        visits: row.visits,
        validityMonths: row.validity_months,
        priceCents: row.price_cents,
        dogCount: row.dog_count,
        includesTransport: row.includes_transport,
        includesAdventure: row.includes_adventure,
        dayType: row.day_type,
        categoryIds: [],
        packageCategoryId: row.package_category_id,
      },
    })))
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/memberships/:clientId", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.clientId)
    const rows = await query(
      `select m.*, p.name, p.plan_type, p.visits_per_week, p.weekly_price_cents, p.setup_fee_cents
       from public.memberships m join public.membership_plans p on p.id = m.plan_id
       where m.client_id = $1 order by m.joined_at desc`,
      [req.params.clientId]
    )
    const dogs = await query<{ membership_id: string; name: string }>(
      `select md.membership_id, d.name from public.membership_dogs md join public.dogs d on d.id = md.dog_id
       where md.membership_id = any($1)`,
      [rows.rows.map((row) => row.id)]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      planId: row.plan_id,
      code: row.code,
      joinedAt: new Date(row.joined_at).toISOString(),
      resetWeekday: row.reset_weekday,
      visitsUsedThisWeek: row.visits_used_this_week,
      status: row.status,
      nextChargeAt: row.next_charge_at ? new Date(row.next_charge_at).toISOString() : null,
      pauseRequest: row.pause_from ? { from: String(row.pause_from).slice(0, 10), to: row.pause_to ? String(row.pause_to).slice(0, 10) : null, reason: row.pause_reason, proofFileName: row.pause_proof_name } : null,
      dogNames: dogs.rows.filter((dog) => dog.membership_id === row.id).map((dog) => dog.name),
      plan: {
        id: row.plan_id,
        planType: row.plan_type,
        name: row.name,
        visitsPerWeek: row.visits_per_week,
        weeklyPriceCents: row.weekly_price_cents,
        setupFeeCents: row.setup_fee_cents,
      },
    })))
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/receipts", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const payments = await query(
      "select id, amount_cents, created_at, type from public.payments where client_id = $1 and status = 'succeeded' order by created_at desc",
      [clientId]
    )
    ok(res, {
      items: payments.rows.map((row) => ({
        id: row.id,
        title: row.type,
        amountCents: row.amount_cents,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      page: 1,
      pageSize: 20,
      total: payments.rowCount ?? 0,
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/gift-cards/redeem", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const { code } = parseInput(z.object({ code: z.string().trim().min(4) }), req.body)
    const card = await query("select * from public.gift_cards where upper(code) = upper($1)", [code])
    if (!card.rowCount) notFound("Gift card")
    if (card.rows[0].balance_cents <= 0) throw pending("This gift card has no remaining balance.")
    await query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [clientId])
    await query(
      "insert into public.wallet_entries (client_id, type, amount_cents, reason) values ($1,'gift_card_loaded',$2,$3)",
      [clientId, card.rows[0].balance_cents, `Gift card ${card.rows[0].code}`]
    )
    await query(
      "update public.gift_cards set balance_cents = 0, redeemed_by_client_id = $2, updated_at = now() where id = $1",
      [card.rows[0].id, clientId]
    )
    ok(res, { balanceCents: await walletBalance(clientId) })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/coupons/check", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const data = parseInput(z.object({ productId: z.string(), code: z.string() }), req.body)
    const product = await query("select * from public.package_products where id = $1", [data.productId])
    if (!product.rowCount) notFound("Package")
    const coupon = await query("select * from public.package_coupons where upper(code) = upper($1)", [data.code])
    if (!coupon.rowCount) throw new AppError(422, "COUPON_INVALID", "This coupon code is not valid.")
    const linked = await query("select 1 from public.package_coupon_products where coupon_id = $1 and product_id = $2", [coupon.rows[0].id, data.productId])
    if (!linked.rowCount) throw new AppError(422, "COUPON_NOT_FOR_PACKAGE", `This coupon can't be used for ${product.rows[0].name}.`)
    if (!coupon.rows[0].active) throw new AppError(422, "COUPON_OFF", "This coupon is no longer available.")
    const price = product.rows[0].price_cents
    const discountCents = coupon.rows[0].discount_type === "percent"
      ? Math.round((price * (coupon.rows[0].percent_off ?? 0)) / 100)
      : (coupon.rows[0].amount_off_cents ?? 0)
    const applied = Math.max(0, Math.min(price, discountCents))
    ok(res, {
      code: coupon.rows[0].code,
      discountLabel: coupon.rows[0].discount_type === "percent" ? `${coupon.rows[0].percent_off}% off` : `${applied} cents off`,
      discountCents: applied,
      totalCents: price - applied,
      clientId,
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/memberships/:id/plan", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const { planId } = parseInput(z.object({ planId: z.string() }), req.body)
    const membership = await query("select * from public.memberships where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!membership.rowCount) notFound("Membership")
    if (membership.rows[0].status !== "active") throw pending("Only an active membership can change plan.")
    await query("update public.memberships set plan_id = $2, updated_at = now() where id = $1", [req.params.id, planId])
    await query("insert into public.membership_history (membership_id, action, detail) values ($1,'plan_change',$2)", [req.params.id, planId])
    ok(res, { id: req.params.id, planId })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/memberships/:id/pause", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const data = parseInput(z.object({ from: z.string(), to: z.string(), reason: z.string(), proofFileName: z.string().optional() }), req.body)
    const membership = await query("select * from public.memberships where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!membership.rowCount) notFound("Membership")
    const client = await query("select home_site_id from public.clients where id = $1", [clientId])
    await query(
      "update public.memberships set status='pause_requested', pause_from=$2, pause_to=$3, pause_reason=$4, pause_proof_name=$5, updated_at=now() where id=$1",
      [req.params.id, data.from, data.to, data.reason, data.proofFileName ?? ""]
    )
    await query(
      `insert into public.approvals (type, client_id, site_id, reference_id, reason, proof_file_name)
       values ('membership_pause',$1,$2,$3,$4,$5)`,
      [clientId, client.rows[0].home_site_id, req.params.id, data.reason, data.proofFileName ?? ""]
    )
    ok(res, { id: req.params.id, status: "pause_requested" })
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/receipts/:id", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const payment = await query("select * from public.payments where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!payment.rowCount) notFound("Receipt")
    ok(res, {
      id: payment.rows[0].id,
      title: payment.rows[0].type,
      amountCents: payment.rows[0].amount_cents,
      createdAt: new Date(payment.rows[0].created_at).toISOString(),
      lines: [{ label: "Amount", value: String(payment.rows[0].amount_cents) }],
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.get("/purchases/:id", async (req, res, next) => {
  try {
    notFound("Purchase")
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/package", async (_req, res, next) => {
  try {
    pending("Package checkout stays pending until Stripe is connected. No payment has been taken.")
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/membership", async (_req, res, next) => {
  try {
    pending("Membership checkout stays pending until Stripe is connected. No payment has been taken.")
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/gift-card", async (_req, res, next) => {
  try {
    pending("Gift card checkout stays pending until Stripe is connected. No payment has been taken.")
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/payments/settle-manual", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.charge_balance")
    const data = parseInput(z.object({ bookingId: z.string().uuid(), amountCents: z.number().int().positive(), note: z.string().trim().min(3) }), req.body)
    const booking = await query("select * from public.bookings where id = $1", [data.bookingId])
    if (!booking.rowCount) notFound("Booking")
    const payment = await query(
      `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, note, site_id)
       values ($1,$2,'balance','succeeded','back_office',$3,'internal',$4,$5,$6) returning id`,
      [booking.rows[0].client_id, data.bookingId, data.amountCents, session.userId, data.note, booking.rows[0].site_id]
    )
    await query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
      payment.rows[0].id,
      data.amountCents,
    ])
    ok(res, { id: payment.rows[0].id, status: "succeeded" })
  } catch (error) {
    next(error)
  }
})
