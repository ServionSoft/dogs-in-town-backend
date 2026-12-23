import { query } from "../../database/pool.js"
import { AppError } from "../../shared/errors.js"
import { depositAmount } from "../../shared/money.js"
import { getCategory, getRules, listAddOns } from "../catalogue/catalogue.service.js"
import { walletBalance } from "../people/mappers.js"
import { surchargeCents } from "./price-adjustments.js"

export type CheckoutChoice = {
  redemption: { kind: "pass" | "membership"; id: string } | null
  couponCode: string | null
  useWallet: boolean
}

export type ChargeLine = {
  addOnId: string
  name: string
  cents: number
  timing: "now" | "in_store"
}

export type PricedCheckout = {
  lines: { label: string; detail: string | null; cents: number; timing: "now" | "in_store" }[]
  chargeLines: ChargeLine[]
  servicesCents: number
  addOnsNowCents: number
  addOnsInStoreCents: number
  discountCents: number
  discountLabel: string | null
  walletAppliedCents: number
  fullPriceCents: number
  depositCents: number | null
  dueNowCents: number
  dueInStoreCents: number
  couponCode: string | null
  passId: string | null
  membershipId: string | null
  dogCount: number
}

function emptyChoice(choice?: Partial<CheckoutChoice> | null): CheckoutChoice {
  return {
    redemption: choice?.redemption ?? null,
    couponCode: choice?.couponCode?.trim() || null,
    useWallet: Boolean(choice?.useWallet),
  }
}

export async function listRedemptionOptions(clientId: string, categoryId: string) {
  const passes = await query(
    `select p.id, p.code, p.visits_total, p.visits_used, p.expires_at, pr.name
     from public.package_passes p
     join public.package_products pr on pr.id = p.product_id
     join public.package_product_categories pc on pc.product_id = p.product_id
     where p.client_id = $1 and p.status = 'active' and pc.category_id = $2
     order by p.expires_at`,
    [clientId, categoryId]
  )
  const memberships = await query(
    `select m.id, m.code, m.visits_used_this_week, m.status, pl.name, pl.visits_per_week
     from public.memberships m
     join public.membership_plans pl on pl.id = m.plan_id
     where m.client_id = $1 and m.status = 'active'`,
    [clientId]
  )
  return [
    ...passes.rows.map((row) => ({
      kind: "pass" as const,
      id: row.id,
      label: row.name,
      detail: `${row.visits_total - row.visits_used} visits left · ${row.code}`,
      unavailableReason:
        row.visits_used >= row.visits_total
          ? "This pass has no visits left."
          : new Date(row.expires_at).getTime() < Date.now()
            ? "This pass has expired."
            : null,
    })),
    ...memberships.rows.map((row) => ({
      kind: "membership" as const,
      id: row.id,
      label: row.name,
      detail: `${Math.max(0, row.visits_per_week - row.visits_used_this_week)} visits left this week · ${row.code}`,
      unavailableReason:
        row.visits_used_this_week >= row.visits_per_week ? "This membership has no visits left this week." : null,
    })),
  ]
}

async function resolveDiscount(clientId: string, categoryId: string, servicesCents: number, choice: CheckoutChoice) {
  if (choice.redemption?.kind === "pass") {
    const pass = await query(
      `select p.*, pc.category_id
       from public.package_passes p
       join public.package_product_categories pc on pc.product_id = p.product_id
       where p.id = $1 and p.client_id = $2 and pc.category_id = $3`,
      [choice.redemption.id, clientId, categoryId]
    )
    if (!pass.rowCount) throw new AppError(422, "PASS_UNAVAILABLE", "That package pass cannot be used for this service.")
    if (pass.rows[0].status !== "active" || pass.rows[0].visits_used >= pass.rows[0].visits_total) {
      throw new AppError(422, "PASS_UNAVAILABLE", "That package pass has no visits left.")
    }
    if (new Date(pass.rows[0].expires_at).getTime() < Date.now()) {
      throw new AppError(422, "PASS_UNAVAILABLE", "That package pass has expired.")
    }
    return { discountCents: servicesCents, label: "Package visit", passId: pass.rows[0].id as string, membershipId: null, couponCode: null }
  }
  if (choice.redemption?.kind === "membership") {
    const membership = await query(
      `select m.*, pl.visits_per_week, pl.name
       from public.memberships m
       join public.membership_plans pl on pl.id = m.plan_id
       where m.id = $1 and m.client_id = $2`,
      [choice.redemption.id, clientId]
    )
    if (!membership.rowCount || membership.rows[0].status !== "active") {
      throw new AppError(422, "MEMBERSHIP_UNAVAILABLE", "That membership cannot be used for this booking.")
    }
    if (membership.rows[0].visits_used_this_week >= membership.rows[0].visits_per_week) {
      throw new AppError(422, "MEMBERSHIP_UNAVAILABLE", "This membership has no visits left this week.")
    }
    return {
      discountCents: servicesCents,
      label: "Membership visit",
      passId: null,
      membershipId: membership.rows[0].id as string,
      couponCode: null,
    }
  }
  if (choice.couponCode) {
    const coupon = await query("select * from public.booking_coupons where upper(code) = upper($1)", [choice.couponCode])
    if (!coupon.rowCount) throw new AppError(422, "COUPON_INVALID", "This coupon code is not valid.")
    if (coupon.rows[0].expires_on && String(coupon.rows[0].expires_on).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
      throw new AppError(422, "COUPON_EXPIRED", "This coupon has expired.")
    }
    const allowed: string[] | null = coupon.rows[0].category_ids
    if (allowed?.length && !allowed.includes(categoryId)) {
      throw new AppError(422, "COUPON_NOT_FOR_SERVICE", "This coupon cannot be used for this service.")
    }
    const discountCents = Math.round((servicesCents * coupon.rows[0].percent_off) / 100)
    return { discountCents, label: coupon.rows[0].label, passId: null, membershipId: null, couponCode: coupon.rows[0].code as string }
  }
  return { discountCents: 0, label: null, passId: null, membershipId: null, couponCode: null }
}

type SlotLike = { date?: string }

export async function priceCheckout(
  clientId: string,
  draft: {
    categoryId: string
    variantId: string | null
    dogIds?: string[]
    attendees?: number
    slots?: SlotLike[]
    nights?: number
    addOnIds?: string[]
  },
  rawChoice?: Partial<CheckoutChoice> | null
): Promise<PricedCheckout | null> {
  const choice = emptyChoice(rawChoice)
  const { category } = await getCategory({ id: draft.categoryId }, true)
  const variant = category.variants.find((item) => item.id === draft.variantId) ?? category.variants[0]
  if (!variant) return null
  const slots = draft.slots ?? []
  const dates = Math.max(1, slots.length)
  const dogs = Math.max(1, draft.dogIds?.length ?? 1)
  const banded = category.weightBands.length > 0
  const attendees = Math.max(1, draft.attendees ?? 1)
  const dogCount =
    category.serviceLine === "puppy_yoga" ? attendees : banded ? dogs : (variant.dogCount ?? 1)
  const unit = category.serviceLine === "boarding" ? variant.priceCents * Math.max(1, draft.nights ?? 1) : variant.priceCents
  const serviceUnits = category.serviceLine === "puppy_yoga" ? attendees : banded ? dogs : 1
  const grossServicesCents = unit * dates * serviceUnits
  const rules = await getRules()
  const membership = await query(
    "select 1 from public.memberships where client_id = $1 and status = 'active' limit 1",
    [clientId]
  )
  const memberPercent = category.serviceLine === "grooming" && membership.rowCount ? rules.memberDiscountPercent : 0
  const memberCents = memberPercent > 0 ? Math.round((grossServicesCents * memberPercent) / 100) : 0
  const servicesCents = grossServicesCents - memberCents
  const nights = category.serviceLine === "boarding" ? Math.max(1, draft.nights ?? 1) : 1
  const surcharge =
    slots.length === 0
      ? 0
      : slots.reduce(
          (sum, slot) =>
            sum +
            surchargeCents(grossServicesCents / slots.length, slot.date ?? "", nights, {
              longWeekendDates: rules.longWeekendDates,
              longWeekendSurchargePercent: rules.longWeekendSurchargePercent,
            }),
          0
        )
  const addOns = (await listAddOns()).filter((addOn) => (draft.addOnIds ?? []).includes(addOn.id))
  const chargeLines: ChargeLine[] = addOns.map((addOn) => {
    const quantity = addOn.group === "transport" ? dates : dogCount * dates
    return {
      addOnId: addOn.id,
      name: addOn.name,
      cents: addOn.priceCents * quantity,
      timing: (addOn.paymentTiming === "in_store" ? "in_store" : "now") as "now" | "in_store",
    }
  })
  if (surcharge > 0) {
    chargeLines.push({
      addOnId: "long-weekend-surcharge",
      name: `Long-weekend surcharge (${rules.longWeekendSurchargePercent}%)`,
      cents: surcharge,
      timing: "now",
    })
  }
  const addOnLines = chargeLines.map((line) => ({
    label: line.name,
    detail: null as string | null,
    cents: line.cents,
    timing: line.timing,
  }))
  const addOnsNowCents = addOnLines.filter((addOn) => addOn.timing === "now").reduce((sum, addOn) => sum + addOn.cents, 0)
  const addOnsInStoreCents = addOnLines.filter((addOn) => addOn.timing === "in_store").reduce((sum, addOn) => sum + addOn.cents, 0)
  const discount = await resolveDiscount(clientId, category.id, servicesCents, choice)
  const netServices = Math.max(0, servicesCents - discount.discountCents)
  const depositCents =
    category.paymentMode === "deposit" && category.depositCents
      ? Math.min(netServices, depositAmount(category.depositCents, category.depositBasis, Math.max(1, draft.nights ?? 1)) * dogCount * dates)
      : null
  const dueBeforeCredit = (depositCents ?? netServices) + addOnsNowCents
  const balance = Math.max(0, await walletBalance(clientId))
  const walletAppliedCents = choice.useWallet ? Math.min(balance, dueBeforeCredit) : 0
  const lines = [
    { label: variant.name, detail: null, cents: grossServicesCents, timing: (depositCents ? "in_store" : "now") as "now" | "in_store" },
    ...addOnLines,
  ]
  if (memberCents > 0) {
    lines.push({ label: `Member discount (${memberPercent}%)`, detail: null, cents: -memberCents, timing: "now" })
  }
  if (discount.label && discount.discountCents > 0) {
    lines.push({ label: discount.label, detail: null, cents: -discount.discountCents, timing: "now" })
  }
  return {
    lines,
    chargeLines,
    servicesCents,
    addOnsNowCents,
    addOnsInStoreCents,
    discountCents: discount.discountCents + memberCents,
    discountLabel: discount.label ?? (memberCents > 0 ? `Member discount (${memberPercent}%)` : null),
    walletAppliedCents,
    fullPriceCents: netServices + addOnsNowCents + addOnsInStoreCents,
    depositCents,
    dueNowCents: Math.max(0, dueBeforeCredit - walletAppliedCents),
    dueInStoreCents: Math.max(0, netServices + addOnsInStoreCents - (depositCents ?? netServices)),
    couponCode: discount.couponCode,
    passId: discount.passId,
    membershipId: discount.membershipId,
    dogCount,
  }
}

export async function applyPackageCoupon(productId: string, couponCode: string | undefined, clientId: string) {
  const product = await query("select * from public.package_products where id = $1", [productId])
  if (!product.rowCount) throw new AppError(404, "NOT_FOUND", "Package not found.")
  if (!couponCode) return { amountCents: product.rows[0].price_cents as number, discountCents: 0, couponCode: null as string | null, couponId: null as string | null }
  const coupon = await query("select * from public.package_coupons where upper(code) = upper($1)", [couponCode])
  if (!coupon.rowCount) throw new AppError(422, "COUPON_INVALID", "This coupon code is not valid.")
  if (!coupon.rows[0].active) throw new AppError(422, "COUPON_OFF", "This coupon is no longer available.")
  if (coupon.rows[0].expires_on && String(coupon.rows[0].expires_on).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
    throw new AppError(422, "COUPON_EXPIRED", "This coupon has expired.")
  }
  const linked = await query("select 1 from public.package_coupon_products where coupon_id = $1 and product_id = $2", [
    coupon.rows[0].id,
    productId,
  ])
  if (!linked.rowCount) throw new AppError(422, "COUPON_NOT_FOR_PACKAGE", "This coupon cannot be used for this package.")
  if (coupon.rows[0].use_type === "one_per_user") {
    const used = await query("select 1 from public.package_coupon_redemptions where coupon_id = $1 and client_id = $2", [
      coupon.rows[0].id,
      clientId,
    ])
    if (used.rowCount) throw new AppError(422, "COUPON_USED", "You have already used this coupon.")
  }
  if (coupon.rows[0].use_type === "number_of_uses" && coupon.rows[0].max_uses) {
    const used = await query<{ n: string }>("select count(*)::text as n from public.package_coupon_redemptions where coupon_id = $1", [
      coupon.rows[0].id,
    ])
    if (Number(used.rows[0].n) >= coupon.rows[0].max_uses) throw new AppError(422, "COUPON_USED", "This coupon has no uses left.")
  }
  const price = product.rows[0].price_cents as number
  const discountCents =
    coupon.rows[0].discount_type === "percent"
      ? Math.round((price * (coupon.rows[0].percent_off ?? 0)) / 100)
      : (coupon.rows[0].amount_off_cents ?? 0)
  const applied = Math.max(0, Math.min(price, discountCents))
  return { amountCents: price - applied, discountCents: applied, couponCode: coupon.rows[0].code as string, couponId: coupon.rows[0].id as string }
}
