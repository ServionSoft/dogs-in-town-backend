import { query } from "../../database/pool.js"
import {
  accountUpdateTemplate,
  giftCardDeliveryTemplate,
  paymentFailedTemplate,
  paymentReceiptTemplate,
  purchaseTemplate,
  refundTemplate,
} from "../mail/templates.js"
import { notify, notifyExternalEmail } from "./notify.js"

function aud(cents: number) {
  return `$${(cents / 100).toFixed(2)} AUD`
}

export async function notifyClientAccount(clientId: string, summary: string, idempotencyKey: string) {
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [clientId])
  if (!client.rowCount) return
  const template = accountUpdateTemplate(summary)
  await notify({
    recipientKind: "client",
    recipientId: clientId,
    email: client.rows[0].email,
    type: "account.update",
    category: "account",
    title: template.subject,
    body: summary,
    href: "/account/profile",
    idempotencyKey,
    template,
    forceEmail: true,
  })
}

export async function notifyPaymentReceipt(paymentId: string) {
  const payment = await query<{ client_id: string | null; amount_cents: number; type: string }>(
    "select client_id, amount_cents, type from public.payments where id = $1",
    [paymentId]
  )
  if (!payment.rowCount || !payment.rows[0].client_id) return
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [payment.rows[0].client_id])
  if (!client.rowCount) return
  const template = paymentReceiptTemplate(aud(payment.rows[0].amount_cents), payment.rows[0].type)
  await notify({
    recipientKind: "client",
    recipientId: payment.rows[0].client_id,
    email: client.rows[0].email,
    type: "payment.receipt",
    category: "payment",
    title: template.subject,
    body: template.text,
    href: "/account/receipts",
    idempotencyKey: `payment.receipt:${paymentId}`,
    template,
  })
}

export async function notifyPaymentFailed(paymentId: string) {
  const payment = await query<{ client_id: string | null; type: string }>(
    "select client_id, type from public.payments where id = $1",
    [paymentId]
  )
  if (!payment.rowCount || !payment.rows[0].client_id) return
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [payment.rows[0].client_id])
  if (!client.rowCount) return
  const template = paymentFailedTemplate(payment.rows[0].type)
  await notify({
    recipientKind: "client",
    recipientId: payment.rows[0].client_id,
    email: client.rows[0].email,
    type: "payment.failed",
    category: "payment",
    title: template.subject,
    body: template.text,
    href: "/account/receipts",
    idempotencyKey: `payment.failed:${paymentId}`,
    template,
    forceEmail: true,
  })
}

export async function notifyMembershipChargeFailed(clientId: string, membershipId: string) {
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [clientId])
  if (!client.rowCount) return
  const template = paymentFailedTemplate(`membership ${membershipId}`)
  await notify({
    recipientKind: "client",
    recipientId: clientId,
    email: client.rows[0].email,
    type: "payment.failed",
    category: "payment",
    title: template.subject,
    body: template.text,
    href: "/account/membership",
    idempotencyKey: `membership.failed:${membershipId}:${new Date().toISOString().slice(0, 10)}`,
    template,
    forceEmail: true,
  })
}

export async function notifyRefund(paymentId: string, amountCents: number, clientId: string) {
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [clientId])
  if (!client.rowCount) return
  const template = refundTemplate(aud(amountCents), paymentId)
  await notify({
    recipientKind: "client",
    recipientId: clientId,
    email: client.rows[0].email,
    type: "payment.refund",
    category: "payment",
    title: template.subject,
    body: template.text,
    href: "/account/receipts",
    idempotencyKey: `payment.refund:${paymentId}:${amountCents}`,
    template,
  })
}

export async function notifyPurchaseCompleted(purchaseId: string) {
  const purchase = await query<{ client_id: string; kind: string; amount_cents: number; reference_id: string | null; payload: Record<string, unknown> }>(
    "select client_id, kind, amount_cents, reference_id, payload from public.purchases where id = $1",
    [purchaseId]
  )
  if (!purchase.rowCount || !purchase.rows[0].reference_id) return
  const client = await query<{ email: string }>("select email from public.clients where id = $1", [purchase.rows[0].client_id])
  if (!client.rowCount) return
  let code = purchase.rows[0].reference_id
  if (purchase.rows[0].kind === "package") {
    code = (await query<{ code: string }>("select code from public.package_passes where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? code
  } else if (purchase.rows[0].kind === "membership") {
    code = (await query<{ code: string }>("select code from public.memberships where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? code
  } else if (purchase.rows[0].kind === "gift_card") {
    code = (await query<{ code: string }>("select code from public.gift_cards where id = $1", [purchase.rows[0].reference_id])).rows[0]?.code ?? code
  }
  const template = purchaseTemplate(purchase.rows[0].kind.replace("_", " "), code)
  await notify({
    recipientKind: "client",
    recipientId: purchase.rows[0].client_id,
    email: client.rows[0].email,
    type: "purchase.completed",
    category: "payment",
    title: template.subject,
    body: template.text,
    href: "/account",
    idempotencyKey: `purchase.completed:${purchaseId}`,
    template,
  })
  if (purchase.rows[0].kind === "gift_card") {
    const payload = purchase.rows[0].payload ?? {}
    const recipientEmail = String(payload.recipientEmail ?? "")
    if (recipientEmail) {
      await notifyExternalEmail({
        email: recipientEmail,
        idempotencyKey: `gift.delivery:${purchaseId}`,
        template: giftCardDeliveryTemplate(aud(purchase.rows[0].amount_cents), code, String(payload.message ?? "")),
      })
    }
  }
}
