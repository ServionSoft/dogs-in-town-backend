import { Router } from "express"

import { query, withTransaction } from "../../database/pool.js"
import { AppError, pending } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { logger } from "../../shared/logger.js"
import { cancelBookingAndRestore } from "../bookings/cancel-booking.js"
import { fulfillPurchase } from "../commerce/fulfillment.js"
import { notifyPaymentFailed, notifyPaymentReceipt, notifyPurchaseCompleted } from "../notifications/events.js"
import { notifyBookingEvent } from "../mail/booking-mail.js"
import { acuityConfigured, acuityGetAppointment } from "./acuity.js"
import { verifyAcuitySignature } from "./acuity-signature.js"
import { notifyPaymentSettled } from "./outbound.js"
import { constructStripeEvent, retrieveCheckoutSession, retrievePaymentMethod } from "./stripe.js"

export const webhooksRouter = Router()

async function rememberEvent(provider: string, eventId: string, eventType: string, payload: unknown) {
  const inserted = await query(
    `insert into public.provider_events (provider, event_id, event_type, payload)
     values ($1,$2,$3,$4::jsonb)
     on conflict (provider, event_id) do nothing
     returning id`,
    [provider, eventId, eventType, JSON.stringify(payload)]
  )
  return Boolean(inserted.rowCount)
}

async function persistPaymentMethod(clientId: string, paymentMethodId: string) {
  const method = await retrievePaymentMethod(paymentMethodId)
  const card = method.card
  if (!card) return
  const existing = await query(
    "select id from public.payment_methods where client_id = $1 and provider_method_id = $2 and deleted_at is null",
    [clientId, method.id]
  )
  await query("update public.payment_methods set is_default = false where client_id = $1 and deleted_at is null", [clientId])
  if (existing.rowCount) {
    await query("update public.payment_methods set is_default = true where id = $1", [existing.rows[0].id])
    return
  }
  await query(
    `insert into public.payment_methods (client_id, provider_method_id, brand, last4, exp_month, exp_year, is_default, consent_version, consent_at)
     values ($1,$2,$3,$4,$5,$6,true,'checkout', now())`,
    [clientId, method.id, card.brand, card.last4, card.exp_month, card.exp_year]
  )
}

async function settlePayment(paymentId: string, providerReference: string, checkoutSessionId: string | null, groupId?: string | null) {
  await withTransaction(async (client) => {
    const payment = await client.query("select * from public.payments where id = $1 for update", [paymentId])
    if (!payment.rowCount || payment.rows[0].status === "succeeded") return
    await client.query(
      `update public.payments
       set status = 'succeeded', provider = 'stripe', provider_reference = $2, checkout_session_id = coalesce($3, checkout_session_id), updated_at = now()
       where id = $1`,
      [paymentId, providerReference, checkoutSessionId]
    )
    await client.query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
      paymentId,
      payment.rows[0].amount_cents,
    ])
    if (groupId) {
      const siblings = await client.query(
        `select p.id, p.amount_cents from public.payments p
         join public.bookings b on b.id = p.booking_id
         where b.group_id = $1 and p.status = 'pending' and p.id <> $2`,
        [groupId, paymentId]
      )
      for (const sibling of siblings.rows) {
        await client.query(
          `update public.payments set status = 'succeeded', provider = 'stripe', provider_reference = $2, updated_at = now() where id = $1`,
          [sibling.id, providerReference]
        )
        await client.query("insert into public.payment_ledger (payment_id, entry_type, amount_cents) values ($1,'settle',$2)", [
          sibling.id,
          sibling.amount_cents,
        ])
      }
    }
    const purchaseId = payment.rows[0].type === "package" || payment.rows[0].type === "membership" || payment.rows[0].type === "gift_card"
      ? (await client.query("select id from public.purchases where payment_id = $1", [paymentId])).rows[0]?.id
      : null
    if (purchaseId) await fulfillPurchase(client, purchaseId)
  })
  await notifyPaymentReceipt(paymentId)
  const purchase = await query<{ id: string }>("select id from public.purchases where payment_id = $1", [paymentId])
  if (purchase.rowCount) await notifyPurchaseCompleted(purchase.rows[0].id)
}

webhooksRouter.post("/stripe", async (req, res, next) => {
  try {
    const signature = req.header("stripe-signature")
    if (!signature || !Buffer.isBuffer(req.body)) {
      throw new AppError(400, "INVALID_WEBHOOK", "Stripe webhook signature is missing.")
    }
    const event = constructStripeEvent(req.body, signature)
    const fresh = await rememberEvent("stripe", event.id, event.type, { id: event.id, type: event.type })
    if (!fresh) {
      ok(res, { duplicate: true })
      return
    }
    if (event.type === "checkout.session.completed") {
      const session = event.data.object
      if (session.mode === "setup" && session.metadata?.clientId && session.id) {
        const expanded = await retrieveCheckoutSession(session.id)
        const setupIntent = expanded.setup_intent
        const methodId = typeof setupIntent === "object" && setupIntent && "payment_method" in setupIntent
          ? String(setupIntent.payment_method ?? "")
          : ""
        if (methodId) {
          if (session.customer) {
            await query("update public.clients set stripe_customer_id = $2, updated_at = now() where id = $1", [
              session.metadata.clientId,
              String(session.customer),
            ])
          }
          await persistPaymentMethod(session.metadata.clientId, methodId)
          if (session.metadata.replaceMethodId) {
            await query(
              "update public.payment_methods set deleted_at = now() where id = $1 and client_id = $2",
              [session.metadata.replaceMethodId, session.metadata.clientId]
            )
          }
        }
      }
      const paymentId = session.metadata?.paymentId
      if (paymentId && session.payment_status === "paid") {
        if (session.customer && session.metadata?.clientId) {
          await query("update public.clients set stripe_customer_id = $2, updated_at = now() where id = $1", [
            session.metadata.clientId,
            String(session.customer),
          ])
        }
        const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id
        if (session.metadata?.saveCard === "true" && paymentIntentId && session.metadata.clientId) {
          const expanded = await retrieveCheckoutSession(session.id)
          const intent = expanded.payment_intent
          const methodId = typeof intent === "object" && intent && "payment_method" in intent ? String(intent.payment_method ?? "") : ""
          if (methodId) await persistPaymentMethod(session.metadata.clientId, methodId)
        }
        await settlePayment(paymentId, paymentIntentId ?? session.id, session.id, session.metadata?.groupId)
        const payment = await query("select amount_cents, client_id from public.payments where id = $1", [paymentId])
        if (payment.rowCount) {
          await notifyPaymentSettled({
            paymentId,
            amountCents: payment.rows[0].amount_cents,
            clientId: payment.rows[0].client_id,
          })
        }
      }
      if (session.metadata?.purchaseId && session.payment_status === "paid") {
        await withTransaction(async (client) => {
          await fulfillPurchase(client, session.metadata!.purchaseId!)
        })
        await notifyPurchaseCompleted(session.metadata.purchaseId)
      }
    }
    if (event.type === "payment_intent.succeeded") {
      const intent = event.data.object
      const paymentId = intent.metadata?.paymentId
      if (paymentId) await settlePayment(paymentId, intent.id, null, intent.metadata?.groupId)
    }
    if (event.type === "payment_intent.payment_failed" || event.type === "checkout.session.async_payment_failed") {
      const object = event.data.object as { metadata?: { paymentId?: string } }
      if (object.metadata?.paymentId) {
        await query("update public.payments set status = 'failed', updated_at = now() where id = $1 and status = 'pending'", [object.metadata.paymentId])
        await notifyPaymentFailed(object.metadata.paymentId)
      }
    }
    await query(
      "update public.provider_events set status = 'processed', processed_at = now() where provider = 'stripe' and event_id = $1",
      [event.id]
    )
    ok(res, { received: true })
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : "webhook failed" }, "Stripe webhook rejected")
    next(error)
  }
})

webhooksRouter.post("/acuity", async (req, res, next) => {
  try {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === "string" ? req.body : "")
    if (!verifyAcuitySignature(raw, req.header("x-acuity-signature"))) {
      throw new AppError(401, "INVALID_WEBHOOK", "Acuity webhook signature is invalid.")
    }
    if (!acuityConfigured()) pending("Acuity webhooks stay pending until Acuity is connected.")
    const payload = Object.fromEntries(new URLSearchParams(raw.toString("utf8")))
    const appointmentId = String(payload.appointmentID ?? payload.id ?? "")
    if (!appointmentId) throw new AppError(400, "INVALID_WEBHOOK", "Acuity appointment id is missing.")
    const appointment = await acuityGetAppointment(appointmentId)
    const eventId = `${payload.action ?? "changed"}-${appointmentId}-${appointment.datetime}`
    const fresh = await rememberEvent("acuity", eventId, String(payload.action ?? "appointment"), { appointmentId, action: payload.action })
    if (!fresh) {
      ok(res, { duplicate: true })
      return
    }
    if (payload.action === "canceled" || appointment.canceled) {
      const cancelled = await query(
        "select * from public.bookings where acuity_appointment_id = $1 and status not in ('completed','cancelled')",
        [appointmentId]
      )
      for (const booking of cancelled.rows) {
        await cancelBookingAndRestore(booking)
        const owner = await query<{ email: string }>("select email from public.clients where id = $1", [booking.client_id])
        if (owner.rowCount) {
          await notifyBookingEvent({
            clientId: booking.client_id,
            email: owner.rows[0].email,
            type: "booking.cancelled",
            reference: booking.reference,
            href: `/account/bookings/${booking.id}`,
          })
        }
      }
    }
    await query(
      "update public.provider_events set status = 'processed', processed_at = now() where provider = 'acuity' and event_id = $1",
      [eventId]
    )
    ok(res, { received: true })
  } catch (error) {
    next(error)
  }
})
