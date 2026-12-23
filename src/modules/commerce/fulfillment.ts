import { randomBytes } from "node:crypto"

import type { PoolClient } from "pg"

import { sydneyWeekday, todaySydney } from "../../shared/dates.js"

function code(prefix: string) {
  return `${prefix}-${randomBytes(4).toString("hex").toUpperCase()}`
}

function addMonths(from: Date, months: number) {
  const next = new Date(from)
  next.setMonth(next.getMonth() + months)
  return next
}

export async function fulfillPurchase(client: PoolClient, purchaseId: string) {
  const purchase = await client.query("select * from public.purchases where id = $1 for update", [purchaseId])
  if (!purchase.rowCount) return
  if (purchase.rows[0].reference_id) return
  const payload = (purchase.rows[0].payload ?? {}) as Record<string, unknown>
  const clientId = purchase.rows[0].client_id as string
  const kind = purchase.rows[0].kind as string

  if (kind === "package") {
    const productId = String(payload.productId ?? "")
    const product = await client.query("select * from public.package_products where id = $1", [productId])
    if (!product.rowCount) return
    const pass = await client.query<{ id: string; code: string }>(
      `insert into public.package_passes (client_id, product_id, code, visits_total, visits_used, expires_at, status)
       values ($1,$2,$3,$4,0,$5,'active') returning id, code`,
      [clientId, productId, code("PASS"), product.rows[0].visits, addMonths(new Date(), product.rows[0].validity_months).toISOString()]
    )
    const dogIds = Array.isArray(payload.dogIds) ? payload.dogIds.map(String) : []
    for (const dogId of dogIds) {
      await client.query("insert into public.package_pass_dogs (pass_id, dog_id) values ($1,$2) on conflict do nothing", [
        pass.rows[0].id,
        dogId,
      ])
    }
    if (purchase.rows[0].coupon_code) {
      const coupon = await client.query("select id from public.package_coupons where upper(code) = upper($1)", [purchase.rows[0].coupon_code])
      if (coupon.rowCount) {
        await client.query(
          "insert into public.package_coupon_redemptions (coupon_id, client_id, purchase_id) values ($1,$2,$3)",
          [coupon.rows[0].id, clientId, purchaseId]
        )
      }
    }
    await client.query("update public.purchases set reference_id = $2, status = 'completed', updated_at = now() where id = $1", [
      purchaseId,
      pass.rows[0].id,
    ])
    return pass.rows[0].code
  }

  if (kind === "membership") {
    const planId = String(payload.planId ?? "")
    const startDate = typeof payload.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.startDate) ? payload.startDate : todaySydney()
    const startAt = new Date(`${startDate}T12:00:00+10:00`)
    const nextCharge = new Date(startAt)
    nextCharge.setDate(nextCharge.getDate() + 7)
    const membership = await client.query<{ id: string; code: string }>(
      `insert into public.memberships (client_id, plan_id, code, joined_at, reset_weekday, visits_used_this_week, status, next_charge_at, last_reset_on)
       values ($1,$2,$3,$4,$5,0,'active',$6,$7) returning id, code`,
      [clientId, planId, code("MEM"), startAt.toISOString(), sydneyWeekday(startAt), nextCharge.toISOString(), startDate]
    )
    if (payload.dogId) {
      await client.query("insert into public.membership_dogs (membership_id, dog_id) values ($1,$2) on conflict do nothing", [
        membership.rows[0].id,
        String(payload.dogId),
      ])
    }
    await client.query("insert into public.membership_history (membership_id, action, detail) values ($1,'joined',$2)", [
      membership.rows[0].id,
      planId,
    ])
    await client.query("update public.purchases set reference_id = $2, status = 'completed', updated_at = now() where id = $1", [
      purchaseId,
      membership.rows[0].id,
    ])
    return membership.rows[0].code
  }

  if (kind === "gift_card") {
    const amount = purchase.rows[0].amount_cents as number
    const gift = await client.query<{ id: string; code: string }>(
      `insert into public.gift_cards (
         code, amount_cents, balance_cents, purchaser_client_id, purchaser_name, purchaser_email,
         recipient_name, recipient_email, message, expires_at
       ) values ($1,$2,$2,$3,$4,$5,$6,$7,$8, now() + interval '3 years')
       returning id, code`,
      [
        code("GIFT"),
        amount,
        purchase.rows[0].client_id,
        String(payload.purchaserName ?? "Customer"),
        String(payload.purchaserEmail ?? ""),
        String(payload.recipientName ?? "Recipient"),
        String(payload.recipientEmail ?? ""),
        String(payload.message ?? ""),
      ]
    )
    await client.query("insert into public.gift_card_ledger (gift_card_id, amount_cents, reason) values ($1,$2,'Issued')", [
      gift.rows[0].id,
      amount,
    ])
    await client.query("update public.purchases set reference_id = $2, status = 'completed', updated_at = now() where id = $1", [
      purchaseId,
      gift.rows[0].id,
    ])
    return gift.rows[0].code
  }
}
