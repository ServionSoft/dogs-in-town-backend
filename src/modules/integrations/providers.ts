import { env } from "../../config/env.js"
import { providerFetch } from "../../shared/provider-http.js"

type Health = { health: "connected" | "not_connected" | "error"; detail: string }

async function ping(url: string, headers: Record<string, string>, missing: string): Promise<Health> {
  try {
    const response = await providerFetch(url, { headers })
    if (!response.ok) return { health: "error", detail: `Provider returned HTTP ${response.status}.` }
    return { health: "connected", detail: "Provider health check succeeded." }
  } catch {
    return { health: "error", detail: missing }
  }
}

export async function xeroHealth(): Promise<Health> {
  if (!env.xeroAccessToken || !env.xeroTenantId) {
    return { health: "not_connected", detail: "XERO_ACCESS_TOKEN and XERO_TENANT_ID are not set." }
  }
  return ping("https://api.xero.com/api.xro/2.0/Organisation", {
    Authorization: `Bearer ${env.xeroAccessToken}`,
    "xero-tenant-id": env.xeroTenantId,
    Accept: "application/json",
  }, "Xero did not respond.")
}

export async function lightspeedHealth(): Promise<Health> {
  if (!env.lightspeedApiBase || !env.lightspeedApiKey) {
    return { health: "not_connected", detail: "LIGHTSPEED_API_BASE and LIGHTSPEED_API_KEY are not set." }
  }
  return ping(`${env.lightspeedApiBase.replace(/\/$/, "")}/Account.json`, {
    Authorization: `Bearer ${env.lightspeedApiKey}`,
  }, "Lightspeed did not respond.")
}

export async function mailchimpHealth(): Promise<Health> {
  if (!env.mailchimpApiKey || !env.mailchimpServer) {
    return { health: "not_connected", detail: "MAILCHIMP_API_KEY and MAILCHIMP_SERVER are not set." }
  }
  const auth = Buffer.from(`any:${env.mailchimpApiKey}`).toString("base64")
  return ping(`https://${env.mailchimpServer}.api.mailchimp.com/3.0/ping`, {
    Authorization: `Basic ${auth}`,
  }, "Mailchimp did not respond.")
}

export async function analyticsHealth(): Promise<Health> {
  if (!env.ga4MeasurementId || !env.ga4ApiSecret) {
    return { health: "not_connected", detail: "GA4_MEASUREMENT_ID and GA4_API_SECRET are not set." }
  }
  try {
    const response = await providerFetch(
      `https://www.google-analytics.com/debug/mp/collect?measurement_id=${encodeURIComponent(env.ga4MeasurementId)}&api_secret=${encodeURIComponent(env.ga4ApiSecret)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: "dogs-in-town-health", events: [{ name: "health_check" }] }),
      }
    )
    if (!response.ok) return { health: "error", detail: `GA4 returned HTTP ${response.status}.` }
    return { health: "connected", detail: "GA4 Measurement Protocol debug endpoint responded." }
  } catch {
    return { health: "error", detail: "GA4 credentials are set but the Measurement Protocol did not respond." }
  }
}

export async function metaHealth(): Promise<Health> {
  if (!env.metaPixelId || !env.metaCapiToken) {
    return { health: "not_connected", detail: "META_PIXEL_ID and META_CAPI_TOKEN are not set." }
  }
  return ping(`https://graph.facebook.com/v21.0/${env.metaPixelId}?fields=id`, {
    Authorization: `Bearer ${env.metaCapiToken}`,
  }, "Meta did not respond.")
}

export async function whatsappHealth(): Promise<Health> {
  if (!env.whatsappToken || !env.whatsappPhoneNumberId) {
    return { health: "not_connected", detail: "WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID are not set. The portal still uses the public WhatsApp click-to-chat link." }
  }
  return ping(`https://graph.facebook.com/v21.0/${env.whatsappPhoneNumberId}`, {
    Authorization: `Bearer ${env.whatsappToken}`,
  }, "WhatsApp Cloud API did not respond.")
}

export async function deputyHealth(): Promise<Health> {
  if (!env.deputyApiBase || !env.deputyApiToken) {
    return { health: "not_connected", detail: "Deputy is optional. DEPUTY_API_BASE and DEPUTY_API_TOKEN are not set." }
  }
  return ping(`${env.deputyApiBase.replace(/\/$/, "")}/api/v1/me`, {
    Authorization: `Bearer ${env.deputyApiToken}`,
  }, "Deputy did not respond.")
}

export async function sendGa4Event(name: string, params: Record<string, string | number>) {
  if (!env.ga4MeasurementId || !env.ga4ApiSecret) return
  await providerFetch(
    `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(env.ga4MeasurementId)}&api_secret=${encodeURIComponent(env.ga4ApiSecret)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: "dogs-in-town-server", events: [{ name, params }] }),
    }
  ).catch(() => undefined)
}
