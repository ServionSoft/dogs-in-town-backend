import { createHmac } from "node:crypto"

import { env } from "../../config/env.js"
import { safeEqual } from "../../shared/hash.js"

export function acuitySigningKey() {
  // Official Acuity webhooks are HMAC-SHA256 over the raw body, keyed with the API key.
  // ACUITY_WEBHOOK_SECRET is accepted as an extra configured secret when present.
  return env.acuityApiKey || env.acuityWebhookSecret
}

export function verifyAcuitySignature(rawBody: Buffer, signature: string | undefined) {
  const keys = [
    process.env.ACUITY_API_KEY || env.acuityApiKey,
    process.env.ACUITY_WEBHOOK_SECRET || env.acuityWebhookSecret,
  ].filter(Boolean)
  if (!keys.length || !signature) return false
  const received = signature.trim()
  return keys.some((key) => {
    const expected = createHmac("sha256", key).update(rawBody).digest("base64")
    return safeEqual(expected, received)
  })
}
