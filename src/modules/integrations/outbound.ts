import { query } from "../../database/pool.js"
import { env } from "../../config/env.js"
import { logger } from "../../shared/logger.js"
import { providerFetch } from "../../shared/provider-http.js"
import { postLightspeedSale } from "./lightspeed.js"
import { sendGa4Event } from "./providers.js"

async function recordFailure(provider: string, eventType: string, eventId: string, error: unknown, payload: unknown) {
  await query(
    `insert into public.sync_exceptions (provider, external_event_id, event_type, status, error_summary, payload)
     values ($1,$2,$3,'failed',$4,$5::jsonb)`,
    [provider, eventId, eventType, error instanceof Error ? error.message : "Provider sync failed", JSON.stringify(payload)]
  ).catch(() => undefined)
}

export async function subscribeMailchimp(email: string, firstName: string, lastName: string) {
  if (!env.mailchimpApiKey || !env.mailchimpServer || !env.mailchimpListId) return
  const hash = (await import("node:crypto")).createHash("md5").update(email.toLowerCase()).digest("hex")
  const auth = Buffer.from(`any:${env.mailchimpApiKey}`).toString("base64")
  try {
    const response = await providerFetch(
      `https://${env.mailchimpServer}.api.mailchimp.com/3.0/lists/${env.mailchimpListId}/members/${hash}`,
      {
        method: "PUT",
        headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          email_address: email,
          status_if_new: "subscribed",
          merge_fields: { FNAME: firstName, LNAME: lastName },
        }),
      }
    )
    if (!response.ok) throw new Error(`Mailchimp returned HTTP ${response.status}`)
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : "mailchimp failed" }, "Mailchimp subscribe failed")
    await recordFailure("mailchimp", "subscribe", email, error, { email })
  }
}

export async function notifyPaymentSettled(input: { paymentId: string; amountCents: number; clientId: string | null }) {
  await sendGa4Event("purchase", { transaction_id: input.paymentId, value: input.amountCents / 100, currency: "AUD" })
  if (env.metaPixelId && env.metaCapiToken) {
    try {
      const response = await providerFetch(`https://graph.facebook.com/v21.0/${env.metaPixelId}/events?access_token=${encodeURIComponent(env.metaCapiToken)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: [
            {
              event_name: "Purchase",
              event_time: Math.floor(Date.now() / 1000),
              action_source: "website",
              custom_data: { currency: "AUD", value: input.amountCents / 100 },
            },
          ],
        }),
      })
      if (!response.ok) throw new Error(`Meta returned HTTP ${response.status}`)
    } catch (error) {
      await recordFailure("meta", "purchase", input.paymentId, error, input)
    }
  }
  if (env.xeroAccessToken && env.xeroTenantId) {
    const mapping = await query("select * from public.xero_mappings where transaction_type = 'stripe_payment' limit 1")
    if (!mapping.rowCount || !mapping.rows[0].account_name) {
      await recordFailure("xero", "invoice", input.paymentId, new Error("Xero mapping is incomplete."), input)
      return
    }
    try {
      const response = await providerFetch("https://api.xero.com/api.xro/2.0/Invoices", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.xeroAccessToken}`,
          "xero-tenant-id": env.xeroTenantId,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          Type: "ACCREC",
          Status: "AUTHORISED",
          LineAmountTypes: "Inclusive",
          Reference: input.paymentId,
          LineItems: [
            {
              Description: "Dogs in Town payment",
              Quantity: 1,
              UnitAmount: input.amountCents / 100,
              AccountCode: mapping.rows[0].account_name,
              TaxType: mapping.rows[0].tax_rate_name || undefined,
            },
          ],
        }),
      })
      if (!response.ok) throw new Error(`Xero returned HTTP ${response.status}`)
    } catch (error) {
      await recordFailure("xero", "invoice", input.paymentId, error, input)
    }
  }
  if (env.lightspeedApiBase && env.lightspeedApiKey) {
    try {
      await postLightspeedSale({ paymentId: input.paymentId, amountCents: input.amountCents })
    } catch (error) {
      await recordFailure("lightspeed", "sale", input.paymentId, error, input)
    }
  }
}

export async function sendWhatsAppText(to: string, body: string) {
  if (!env.whatsappToken || !env.whatsappPhoneNumberId) return false
  const response = await providerFetch(`https://graph.facebook.com/v21.0/${env.whatsappPhoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.whatsappToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body } }),
  })
  return response.ok
}
