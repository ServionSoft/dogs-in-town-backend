import { env } from "../../config/env.js"
import { query } from "../../database/pool.js"
import { pending } from "../../shared/errors.js"
import { createCheckoutSession, stripeConfigured } from "../integrations/stripe.js"

export async function startStripeCheckout(input: {
  paymentId: string
  clientId: string | null
  amountCents: number
  name: string
  customerEmail: string
  successPath: string
  cancelPath: string
  metadata: Record<string, string>
  saveCard?: boolean
}) {
  if (!stripeConfigured()) pending("Card payment stays pending until Stripe is connected. No payment has been taken.")
  const client = input.clientId
    ? await query<{ stripe_customer_id: string | null }>("select stripe_customer_id from public.clients where id = $1", [input.clientId])
    : { rows: [] as { stripe_customer_id: string | null }[] }
  const session = await createCheckoutSession({
    amountCents: input.amountCents,
    name: input.name,
    customerEmail: input.customerEmail,
    successUrl: `${env.publicAppUrl}${input.successPath}`,
    cancelUrl: `${env.publicAppUrl}${input.cancelPath}`,
    metadata: { ...input.metadata, paymentId: input.paymentId, clientId: input.clientId ?? "", saveCard: input.saveCard ? "true" : "false" },
    saveCard: input.saveCard,
    customerId: client.rows[0]?.stripe_customer_id,
  })
  await query("update public.payments set checkout_session_id = $2, provider_reference = $3, updated_at = now() where id = $1", [
    input.paymentId,
    session.id,
    session.payment_intent ? String(session.payment_intent) : session.id,
  ])
  return { checkoutUrl: session.url, checkoutSessionId: session.id }
}
