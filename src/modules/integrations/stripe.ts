import Stripe from "stripe"

import { env } from "../../config/env.js"
import { pending } from "../../shared/errors.js"

let client: Stripe | null = null

export function stripeConfigured() {
  return Boolean(env.stripeSecretKey)
}

export function getStripe() {
  if (!env.stripeSecretKey) pending("Card payment stays pending until Stripe is connected. No payment has been taken.")
  if (!client) client = new Stripe(env.stripeSecretKey)
  return client
}

export async function stripeHealth() {
  if (!stripeConfigured()) return { health: "not_connected" as const, detail: "STRIPE_SECRET_KEY is not set." }
  try {
    await getStripe().balance.retrieve()
    return { health: "connected" as const, detail: "Stripe balance endpoint responded." }
  } catch {
    return { health: "error" as const, detail: "Stripe credentials are set but the API did not respond successfully." }
  }
}

export async function createCheckoutSession(input: {
  amountCents: number
  name: string
  customerEmail: string
  successUrl: string
  cancelUrl: string
  metadata: Record<string, string>
  saveCard?: boolean
  customerId?: string | null
}) {
  const stripe = getStripe()
  return stripe.checkout.sessions.create({
    mode: "payment",
    customer: input.customerId ?? undefined,
    customer_email: input.customerId ? undefined : input.customerEmail,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "aud",
          unit_amount: input.amountCents,
          product_data: { name: input.name },
        },
      },
    ],
    payment_intent_data: input.saveCard ? { setup_future_usage: "off_session" } : undefined,
    metadata: input.metadata,
  })
}

export async function ensureStripeCustomer(input: { email: string; name: string; existingId?: string | null }) {
  const stripe = getStripe()
  if (input.existingId) return input.existingId
  const customer = await stripe.customers.create({ email: input.email, name: input.name })
  return customer.id
}

export async function createSetupSession(input: {
  customerId: string
  successUrl: string
  cancelUrl: string
  metadata: Record<string, string>
}) {
  return getStripe().checkout.sessions.create({
    mode: "setup",
    customer: input.customerId,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    metadata: input.metadata,
  })
}

export async function retrievePaymentMethod(paymentMethodId: string) {
  return getStripe().paymentMethods.retrieve(paymentMethodId)
}

export async function retrieveCheckoutSession(sessionId: string) {
  return getStripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent", "payment_intent"] })
}

export async function chargeSavedMethod(input: {
  customerId: string
  paymentMethodId: string
  amountCents: number
  metadata: Record<string, string>
}) {
  return getStripe().paymentIntents.create({
    amount: input.amountCents,
    currency: "aud",
    customer: input.customerId,
    payment_method: input.paymentMethodId,
    off_session: true,
    confirm: true,
    metadata: input.metadata,
  })
}

export function constructStripeEvent(rawBody: Buffer, signature: string) {
  if (!env.stripeWebhookSecret) pending("Stripe webhook secret is not configured.")
  return getStripe().webhooks.constructEvent(rawBody, signature, env.stripeWebhookSecret)
}
