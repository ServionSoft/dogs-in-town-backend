import { env } from "../../config/env.js"
import { query } from "../../database/pool.js"
import { acuityHealth } from "./acuity.js"
import {
  analyticsHealth,
  deputyHealth,
  lightspeedHealth,
  mailchimpHealth,
  metaHealth,
  whatsappHealth,
  xeroHealth,
} from "./providers.js"
import { stripeHealth } from "./stripe.js"

const CHECKS: Record<string, () => Promise<{ health: string; detail: string }>> = {
  acuity: acuityHealth,
  stripe: stripeHealth,
  xero: xeroHealth,
  lightspeed: lightspeedHealth,
  mailchimp: mailchimpHealth,
  analytics: analyticsHealth,
  meta: metaHealth,
  whatsapp: whatsappHealth,
  deputy: deputyHealth,
  shopify: async () =>
    env.shopUrl
      ? { health: "connected", detail: "Shopify remains an external Shop Online link. No API sync is in scope." }
      : { health: "not_connected", detail: "SHOP_URL is not set. The portal Shop Online link stays hidden until the store URL is supplied." },
}

export async function refreshIntegrationHealth(provider: string) {
  const check = CHECKS[provider]
  const result = check ? await check() : { health: "not_connected", detail: "No adapter is registered for this provider." }
  await query(
    `update public.integration_status
     set health = $2, last_sync_at = case when $2 = 'connected' then now() else last_sync_at end, updated_at = now()
     where provider = $1`,
    [provider, result.health]
  )
  return result
}

export async function providerHealth(provider: string) {
  return CHECKS[provider] ? CHECKS[provider]() : { health: "not_connected", detail: "No adapter is registered for this provider." }
}
