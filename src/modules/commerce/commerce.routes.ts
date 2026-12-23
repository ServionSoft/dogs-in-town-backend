import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, notFound, pending, unauthorized, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, assertSiteAccess, effectiveClientId, requireCapability, requireSession, requireVerifiedClient } from "../auth/session.js"
import { notifyPaymentReceipt } from "../notifications/events.js"
import { applyPackageCoupon } from "./checkout-pricing.js"
import { stripeConfigured, ensureStripeCustomer, createSetupSession } from "../integrations/stripe.js"
import { startStripeCheckout } from "../payments/checkout-session.js"
import { walletBalance } from "../people/mappers.js"
import { env } from "../../config/env.js"
import { receiptTitle } from "../payments/receipt-title.js"
import { fulfillPurchase } from "./fulfillment.js"
import { randomBytes } from "node:crypto"

export const commerceRouter = Router()
commerceRouter.use((req, res, next) => {
  if (req.method === "POST" && req.path === "/purchases/gift-card") return next()
  if (req.method === "GET" && req.path.startsWith("/purchases/")) return next()
  return requireAuth(req, res, next)
})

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
    const rows = await query(
      "select id, provider_method_id, brand, last4, exp_month, exp_year, is_default, consent_version, consent_at from public.payment_methods where client_id = $1 and deleted_at is null order by is_default desc, created_at desc",
      [req.params.clientId]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      clientId: req.params.clientId,
      stripePaymentMethodId: row.provider_method_id ?? "",
      brand: row.brand,
      last4: row.last4,
      expMonth: row.exp_month,
      expYear: row.exp_year,
      isDefault: row.is_default,
      consentVersion: row.consent_version,
      consentAt: row.consent_at ? new Date(row.consent_at).toISOString() : null,
    })))
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/payment-methods/setup", async (req, res, next) => {
  try {
    if (!stripeConfigured()) pending("Saved cards stay pending until Stripe is connected.")
    const clientId = effectiveClientId(requireSession(req))
    const replaceMethodId = typeof req.body?.replaceMethodId === "string" ? req.body.replaceMethodId : undefined
    if (replaceMethodId) {
      const existing = await query("select id from public.payment_methods where id = $1 and client_id = $2 and deleted_at is null", [
        replaceMethodId,
        clientId,
      ])
      if (!existing.rowCount) notFound("Payment method")
    }
    const client = await query<{ email: string; first_name: string; last_name: string; stripe_customer_id: string | null }>(
      "select email, first_name, last_name, stripe_customer_id from public.clients where id = $1",
      [clientId]
    )
    const customerId = await ensureStripeCustomer({
      email: client.rows[0].email,
      name: `${client.rows[0].first_name} ${client.rows[0].last_name}`,
      existingId: client.rows[0].stripe_customer_id,
    })
    await query("update public.clients set stripe_customer_id = $2, updated_at = now() where id = $1", [clientId, customerId])
    const session = await createSetupSession({
      customerId,
      successUrl: `${env.publicAppUrl}/account/payment-methods`,
      cancelUrl: `${env.publicAppUrl}/account/payment-methods`,
      metadata: { clientId, replaceMethodId: replaceMethodId ?? "" },
    })
    ok(res, { checkoutUrl: session.url })
  } catch (error) {
    next(error)
  }
})

commerceRouter.delete("/payment-methods/:id", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const method = await query(
      "update public.payment_methods set deleted_at = now() where id = $1 and client_id = $2 and deleted_at is null returning id",
      [req.params.id, clientId]
    )
    if (!method.rowCount) notFound("Payment method")
    ok(res, { id: req.params.id })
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
    const passIds = rows.rows.map((row) => row.id)
    const dogs = await query<{ pass_id: string; name: string }>(
      `select pd.pass_id, d.name from public.package_pass_dogs pd join public.dogs d on d.id = pd.dog_id
       where pd.pass_id = any($1)`,
      [passIds]
    )
    const redemptions = await query<{ pass_redemption_id: string; id: string; reference: string; start_at: Date; dog_name: string | null }>(
      `select b.pass_redemption_id, b.id, b.reference, b.start_at, d.name as dog_name
       from public.bookings b
       left join public.dogs d on d.id = b.dog_id
       where b.pass_redemption_id = any($1) and b.status <> 'cancelled'
       order by b.start_at`,
      [passIds]
    )
    const productCategories = await query<{ product_id: string; category_id: string }>(
      "select product_id, category_id from public.package_product_categories where product_id = any($1)",
      [rows.rows.map((row) => row.product_id)]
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
      redemptions: redemptions.rows
        .filter((visit) => visit.pass_redemption_id === row.id)
        .map((visit) => ({
          bookingId: visit.id,
          reference: visit.reference,
          dogName: visit.dog_name ?? "Dog",
          startAt: new Date(visit.start_at).toISOString(),
        })),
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
        categoryIds: productCategories.rows.filter((link) => link.product_id === row.product_id).map((link) => link.category_id),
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
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = 20
    const total = await query<{ n: string }>(
      "select count(*)::text as n from public.payments where client_id = $1 and status = 'succeeded'",
      [clientId]
    )
    const payments = await query(
      "select id, amount_cents, created_at, type from public.payments where client_id = $1 and status = 'succeeded' order by created_at desc limit $2 offset $3",
      [clientId, pageSize, (page - 1) * pageSize]
    )
    ok(res, {
      items: payments.rows.map((row) => ({
        id: row.id,
        title: receiptTitle(row.type),
        amountCents: row.amount_cents,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      page,
      pageSize,
      total: Number(total.rows[0].n),
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/gift-cards/redeem", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const { code } = parseInput(z.object({ code: z.string().trim().min(4) }), req.body)
    const balanceCents = await withTransaction(async (client) => {
      const card = await client.query("select * from public.gift_cards where upper(code) = upper($1) for update", [code])
      if (!card.rowCount) notFound("Gift card")
      if (card.rows[0].expires_at && new Date(card.rows[0].expires_at).getTime() < Date.now()) {
        throw new AppError(422, "GIFT_CARD_EXPIRED", "This gift card has expired.")
      }
      if (card.rows[0].balance_cents <= 0) throw new AppError(422, "GIFT_CARD_EMPTY", "This gift card has no remaining balance.")
      const amount = card.rows[0].balance_cents
      await client.query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [clientId])
      await client.query(
        "insert into public.wallet_entries (client_id, type, amount_cents, reason) values ($1,'gift_card_loaded',$2,$3)",
        [clientId, amount, `Gift card ${card.rows[0].code}`]
      )
      await client.query(
        "insert into public.gift_card_ledger (gift_card_id, amount_cents, reason) values ($1,$2,$3)",
        [card.rows[0].id, -amount, "Redeemed to wallet"]
      )
      await client.query(
        "update public.gift_cards set balance_cents = 0, redeemed_by_client_id = $2, updated_at = now() where id = $1",
        [card.rows[0].id, clientId]
      )
      const wallet = await client.query<{ balance: string }>(
        "select coalesce(sum(amount_cents),0)::text as balance from public.wallet_entries where client_id = $1",
        [clientId]
      )
      return Number(wallet.rows[0].balance)
    })
    ok(res, { balanceCents })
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

commerceRouter.post("/memberships/:id/cancel", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const membership = await query("select * from public.memberships where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!membership.rowCount) notFound("Membership")
    if (membership.rows[0].status === "cancelled") throw new AppError(409, "ALREADY_CANCELLED", "This membership is already cancelled.")
    await query("update public.memberships set status = 'cancelled', next_charge_at = null, updated_at = now() where id = $1", [req.params.id])
    await query("insert into public.membership_history (membership_id, action, detail) values ($1,'cancelled',$2)", [
      req.params.id,
      "Customer cancelled membership",
    ])
    await recordAudit(session, {
      action: "membership.cancel",
      entityType: "membership",
      entityId: String(req.params.id),
      summary: `Cancelled membership ${membership.rows[0].code}.`,
    })
    ok(res, { id: req.params.id, status: "cancelled" })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/memberships/:id/pause", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const data = parseInput(
      z.object({ from: z.string(), to: z.string(), reason: z.string(), proofFileName: z.string().optional(), proofFileId: z.string().uuid().optional() }),
      req.body
    )
    const membership = await query("select * from public.memberships where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!membership.rowCount) notFound("Membership")
    if (!data.proofFileId) validation("Attach proof for the pause request.")
    const proof = await query("select id, file_name from public.file_assets where id = $1 and owner_client_id = $2 and deleted_at is null", [
      data.proofFileId,
      clientId,
    ])
    if (!proof.rowCount) validation("Upload the pause proof before submitting.")
    const client = await query("select home_site_id from public.clients where id = $1", [clientId])
    await query(
      "update public.memberships set status='pause_requested', pause_from=$2, pause_to=$3, pause_reason=$4, pause_proof_name=$5, pause_proof_file_id=$6, updated_at=now() where id=$1",
      [req.params.id, data.from, data.to, data.reason, proof.rows[0].file_name, data.proofFileId]
    )
    await query(
      `insert into public.approvals (type, client_id, site_id, reference_id, reason, proof_file_name, proof_file_id)
       values ('membership_pause',$1,$2,$3,$4,$5,$6)`,
      [clientId, client.rows[0].home_site_id, req.params.id, data.reason, proof.rows[0].file_name, data.proofFileId]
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
      title: receiptTitle(payment.rows[0].type),
      amountCents: payment.rows[0].amount_cents,
      createdAt: new Date(payment.rows[0].created_at).toISOString(),
      lines: [{ label: "Amount", value: String(payment.rows[0].amount_cents) }],
    })
  } catch (error) {
    next(error)
  }
})

async function startPurchase(
  req: Parameters<typeof requireSession>[0],
  kind: "package" | "membership" | "gift_card",
  amountCents: number,
  payload: Record<string, unknown>,
  extras?: { couponCode?: string | null; discountCents?: number; guest?: { name: string; email: string } }
) {
  const session = req.session
  const guest = extras?.guest
  const actingAsClient = Boolean(session && (session.role === "client" || session.impersonatingClientId))
  if (!actingAsClient && !guest) unauthorized()
  const clientId = actingAsClient && session ? effectiveClientId(session) : null
  if (actingAsClient && session) await requireVerifiedClient(session)
  if (!Number.isInteger(amountCents) || amountCents < 0) validation("This product cannot be purchased.")
  const guestToken = guest && !clientId ? randomBytes(16).toString("hex") : null
  const created = await withTransaction(async (client) => {
    const purchase = await client.query<{ id: string }>(
      `insert into public.purchases (kind, client_id, amount_cents, status, payload, coupon_code, discount_cents, guest_token)
       values ($1,$2,$3,'pending',$4::jsonb,$5,$6,$7) returning id`,
      [kind, clientId, amountCents, JSON.stringify(payload), extras?.couponCode ?? null, extras?.discountCents ?? 0, guestToken]
    )
    const payment = await client.query<{ id: string }>(
      `insert into public.payments (client_id, type, status, channel, amount_cents, provider, created_by)
       values ($1,$2,$3,'online',$4,$5,$6) returning id`,
      [
        clientId,
        kind === "gift_card" ? "gift_card" : kind === "membership" ? "membership_setup" : kind,
        amountCents === 0 ? "succeeded" : "pending",
        amountCents,
        amountCents === 0 ? "internal" : "stripe",
        session?.userId ?? null,
      ]
    )
    await client.query("update public.purchases set payment_id = $2, updated_at = now() where id = $1", [purchase.rows[0].id, payment.rows[0].id])
    if (amountCents === 0) {
      if (!clientId) validation("Sign in to complete a zero-value purchase.")
      await fulfillPurchase(client, purchase.rows[0].id)
    }
    return { purchaseId: purchase.rows[0].id, paymentId: payment.rows[0].id }
  })
  if (amountCents === 0) {
    return { outcome: "completed" as const, purchaseId: created.purchaseId }
  }
  if (!stripeConfigured()) {
    pending("Online checkout stays pending until Stripe is connected. No payment has been taken.")
  }
  const customerEmail = clientId
    ? (await query<{ email: string }>("select email from public.clients where id = $1", [clientId])).rows[0].email
    : guest?.email ?? ""
  const checkout = await startStripeCheckout({
    paymentId: created.paymentId,
    clientId,
    amountCents,
    name: `Dogs in Town ${kind.replace("_", " ")}`,
    customerEmail,
    successPath: guestToken ? `/purchase/success/${created.purchaseId}?guest=${guestToken}` : `/purchase/success/${created.purchaseId}`,
    cancelPath: kind === "gift_card" ? "/gift-cards/checkout" : "/account",
    metadata: { purchaseId: created.purchaseId },
  })
  return { outcome: "requires_checkout" as const, purchaseId: created.purchaseId, checkoutUrl: checkout.checkoutUrl, guestToken }
}

commerceRouter.get("/purchases/:id", async (req, res, next) => {
  try {
    const guestToken = typeof req.query.guest === "string" ? req.query.guest : null
    const purchase = guestToken
      ? await query("select * from public.purchases where id = $1 and guest_token = $2", [req.params.id, guestToken])
      : await query("select * from public.purchases where id = $1 and client_id = $2", [req.params.id, effectiveClientId(requireSession(req))])
    if (!purchase.rowCount) notFound("Purchase")
    let issuedCode = "PENDING"
    if (purchase.rows[0].status === "completed" && purchase.rows[0].reference_id) {
      if (purchase.rows[0].kind === "package") {
        issuedCode = (await query<{ code: string }>("select code from public.package_passes where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? issuedCode
      } else if (purchase.rows[0].kind === "membership") {
        issuedCode = (await query<{ code: string }>("select code from public.memberships where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? issuedCode
      } else if (purchase.rows[0].kind === "gift_card") {
        issuedCode = (await query<{ code: string }>("select code from public.gift_cards where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? issuedCode
      }
    }
    ok(res, {
      id: purchase.rows[0].id,
      kind: purchase.rows[0].kind,
      title: purchase.rows[0].kind === "gift_card" ? "Gift card" : purchase.rows[0].kind === "membership" ? "Membership" : "Package",
      code: issuedCode,
      amountCents: purchase.rows[0].amount_cents,
      createdAt: new Date(purchase.rows[0].created_at).toISOString(),
      status: purchase.rows[0].status,
      details: [
        { label: "Status", value: purchase.rows[0].status },
        { label: "Amount", value: String(purchase.rows[0].amount_cents) },
      ],
      howToUse: purchase.rows[0].status === "completed"
        ? ["This purchase is recorded on your account."]
        : ["This purchase stays pending until Stripe confirms payment. No entitlement has been issued."],
    })
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/package", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({ productId: z.string(), couponCode: z.string().optional(), dogIds: z.array(z.string()).optional() }),
      (req.body ?? {}).input ?? req.body ?? {}
    )
    const clientId = effectiveClientId(requireSession(req))
    const priced = await applyPackageCoupon(data.productId, data.couponCode, clientId)
    ok(res, await startPurchase(req, "package", priced.amountCents, data, { couponCode: priced.couponCode, discountCents: priced.discountCents }), 201)
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/membership", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ planId: z.string(), dogId: z.string().optional(), startDate: z.string().optional() }), (req.body ?? {}).input ?? req.body ?? {})
    const plan = await query("select weekly_price_cents, setup_fee_cents from public.membership_plans where id = $1", [data.planId])
    if (!plan.rowCount) notFound("Membership")
    if (!data.startDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.startDate)) validation("Choose a membership start date.")
    const amountCents = plan.rows[0].setup_fee_cents
    ok(res, await startPurchase(req, "membership", amountCents, data), 201)
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/purchases/gift-card", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        productId: z.string().optional(),
        amountCents: z.number().int().positive().optional(),
        recipientName: z.string().optional(),
        recipientEmail: z.string().optional(),
        message: z.string().optional(),
        purchaserName: z.string().optional(),
        purchaserEmail: z.string().optional(),
      }),
      (req.body ?? {}).input ?? req.body ?? {}
    )
    let amount = data.amountCents ?? 0
    if (data.productId) {
      const product = await query("select amount_cents from public.gift_card_products where id = $1", [data.productId])
      if (!product.rowCount) notFound("Gift card")
      amount = product.rows[0].amount_cents
    }
    const session = req.session
    const actingAsClient = Boolean(session && (session.role === "client" || session.impersonatingClientId))
    if (!actingAsClient && (!data.purchaserName?.trim() || !data.purchaserEmail?.trim())) {
      validation("Enter the purchaser name and email.")
    }
    if (amount <= 0) validation("Choose a gift card amount.")
    ok(
      res,
      await startPurchase(
        req,
        "gift_card",
        amount,
        data,
        actingAsClient ? undefined : { guest: { name: data.purchaserName!.trim(), email: data.purchaserEmail!.trim() } }
      ),
      201
    )
  } catch (error) {
    next(error)
  }
})

commerceRouter.post("/packages/:id/extend", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const data = parseInput(z.object({ reason: z.string().trim().min(5).max(300), proofFileId: z.string().uuid().optional() }), req.body)
    const pass = await query("select * from public.package_passes where id = $1 and client_id = $2", [req.params.id, clientId])
    if (!pass.rowCount) notFound("Package")
    const client = await query("select home_site_id from public.clients where id = $1", [clientId])
    const created = await query<{ id: string }>(
      `insert into public.approvals (type, client_id, site_id, reference_id, reason, proof_file_name, proof_file_id)
       values ('package_extension',$1,$2,$3,$4,$5,$6) returning id`,
      [clientId, client.rows[0].home_site_id, req.params.id, data.reason, "", data.proofFileId ?? null]
    )
    ok(res, { id: created.rows[0].id, status: "pending" }, 201)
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
    assertSiteAccess(session, booking.rows[0].site_id)
    const payment = await withTransaction(async (client) => {
      const created = await client.query<{ id: string }>(
        `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, note, site_id)
         values ($1,$2,'balance','succeeded','back_office',$3,'internal',$4,$5,$6) returning id`,
        [booking.rows[0].client_id, data.bookingId, data.amountCents, session.userId, data.note, booking.rows[0].site_id]
      )
      await client.query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
        created.rows[0].id,
        data.amountCents,
      ])
      return created.rows[0]
    })
    await recordAudit(session, {
      action: "payment.settle_manual",
      entityType: "payment",
      entityId: payment.id,
      summary: `Recorded a back-office settlement for ${booking.rows[0].reference}.`,
      siteId: booking.rows[0].site_id,
    })
    await notifyPaymentReceipt(payment.id)
    ok(res, { id: payment.id, status: "succeeded" })
  } catch (error) {
    next(error)
  }
})
