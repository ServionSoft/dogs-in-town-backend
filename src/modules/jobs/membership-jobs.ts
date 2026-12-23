import { query, withTransaction } from "../../database/pool.js"
import { sydneyWeekday, todaySydney } from "../../shared/dates.js"
import { logger } from "../../shared/logger.js"
import { chargeSavedMethod, stripeConfigured } from "../integrations/stripe.js"
import { notifyMembershipChargeFailed, notifyPaymentFailed, notifyPaymentReceipt } from "../notifications/events.js"

async function recordFailure(eventId: string, error: unknown, payload: unknown) {
  await query(
    `insert into public.sync_exceptions (provider, external_event_id, event_type, status, error_summary, payload)
     values ('stripe',$1,'membership_charge','failed',$2,$3::jsonb)`,
    [eventId, error instanceof Error ? error.message : "Membership charge failed", JSON.stringify(payload)]
  ).catch(() => undefined)
}

export async function resetMembershipVisits() {
  const today = todaySydney()
  const weekday = sydneyWeekday()
  await query(
    `update public.memberships
     set visits_used_this_week = 0, last_reset_on = $1::date, updated_at = now()
     where status in ('active', 'paused')
       and reset_weekday = $2
       and (last_reset_on is distinct from $1::date)`,
    [today, weekday]
  )
  await query(
    `update public.memberships
     set status = 'active', updated_at = now()
     where status = 'paused' and pause_to is not null and pause_to < $1::date`,
    [today]
  )
}

export async function chargeDueMemberships() {
  const due = await query<{
    id: string
    client_id: string
    weekly_price_cents: number
    stripe_customer_id: string | null
    provider_method_id: string | null
  }>(
    `select m.id, m.client_id, p.weekly_price_cents, c.stripe_customer_id, pm.provider_method_id
     from public.memberships m
     join public.membership_plans p on p.id = m.plan_id
     join public.clients c on c.id = m.client_id
     left join public.payment_methods pm
       on pm.client_id = m.client_id and pm.deleted_at is null and pm.is_default = true
     where m.status in ('active', 'payment_failed')
       and m.next_charge_at is not null
       and m.next_charge_at <= now()`
  )

  for (const membership of due.rows) {
    if (!stripeConfigured()) {
      await recordFailure(membership.id, new Error("Stripe is not connected. Weekly membership charges stay pending."), membership)
      continue
    }
    if (!membership.stripe_customer_id || !membership.provider_method_id) {
      await query("update public.memberships set status = 'payment_failed', updated_at = now() where id = $1", [membership.id])
      await recordFailure(membership.id, new Error("No saved payment method is available for the weekly membership charge."), membership)
      await notifyMembershipChargeFailed(membership.client_id, membership.id)
      continue
    }
    const payment = await query<{ id: string }>(
      `insert into public.payments (client_id, type, status, channel, amount_cents, provider, note)
       values ($1,'membership_weekly','pending','saved_card',$2,'stripe',$3) returning id`,
      [membership.client_id, membership.weekly_price_cents, `Weekly membership ${membership.id}`]
    )
    try {
      const intent = await chargeSavedMethod({
        customerId: membership.stripe_customer_id,
        paymentMethodId: membership.provider_method_id,
        amountCents: membership.weekly_price_cents,
        metadata: { paymentId: payment.rows[0].id, membershipId: membership.id },
      })
      if (intent.status !== "succeeded") {
        throw new Error(`Stripe returned ${intent.status}`)
      }
      await withTransaction(async (client) => {
        await client.query(
          "update public.payments set status = 'succeeded', provider_reference = $2, updated_at = now() where id = $1",
          [payment.rows[0].id, intent.id]
        )
        await client.query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
          payment.rows[0].id,
          membership.weekly_price_cents,
        ])
        await client.query(
          "update public.memberships set status = 'active', next_charge_at = now() + interval '7 days', updated_at = now() where id = $1",
          [membership.id]
        )
        await client.query("insert into public.membership_history (membership_id, action, detail) values ($1,'weekly_charge',$2)", [
          membership.id,
          intent.id,
        ])
      })
      await notifyPaymentReceipt(payment.rows[0].id)
    } catch (error) {
      await query("update public.payments set status = 'failed', failure_reason = $2, updated_at = now() where id = $1", [
        payment.rows[0].id,
        "Weekly membership charge failed",
      ])
      await query("update public.memberships set status = 'payment_failed', updated_at = now() where id = $1", [membership.id])
      await recordFailure(membership.id, error, { paymentId: payment.rows[0].id })
      await notifyPaymentFailed(payment.rows[0].id)
      logger.warn({ membershipId: membership.id }, "Weekly membership charge failed")
    }
  }
}
