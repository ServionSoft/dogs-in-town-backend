import { randomInt } from "node:crypto"
import bcrypt from "bcryptjs"

import { query } from "../../database/pool.js"
import { AppError } from "../../shared/errors.js"
import { logger } from "../../shared/logger.js"
import { mailConfigured, sendCodeEmail, sendTemplate } from "../mail/mailer.js"
import type { MailTemplate } from "../mail/templates.js"
import { recordAuthMail } from "../notifications/notify.js"

export async function issueCode(
  email: string,
  purpose: string,
  options?: { failIfUndelivered?: boolean; template?: (code: string) => MailTemplate }
) {
  const failIfUndelivered = options?.failIfUndelivered !== false
  const code = String(randomInt(100000, 1000000))
  const hash = await bcrypt.hash(code, 12)
  await query(
    `update public.auth_challenges
     set consumed_at = now()
     where email = $1 and purpose = $2 and consumed_at is null`,
    [email, purpose]
  )
  await query(
    `insert into public.auth_challenges (email, purpose, code_hash, expires_at)
     values ($1,$2,$3, now() + interval '15 minutes')`,
    [email, purpose, hash]
  )
  if (!mailConfigured()) {
    await recordAuthMail({ email, type: `otp.${purpose}`, status: "not_configured", error: "Email delivery is not configured." })
    if (failIfUndelivered) {
      throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured. Ask an administrator to connect mail.")
    }
    return { code, accepted: false }
  }
  try {
    const result = options?.template ? await sendTemplate(email, options.template(code)) : await sendCodeEmail(email, purpose, code)
    await recordAuthMail({
      email,
      type: `otp.${purpose}`,
      status: result.accepted ? "accepted" : "failed",
      provider: result.transport,
      providerReference: result.providerReference,
    })
    return { code, accepted: result.accepted }
  } catch (error) {
    logger.error({ purpose }, "Verification email was not delivered")
    await recordAuthMail({
      email,
      type: `otp.${purpose}`,
      status: "failed",
      error: error instanceof Error ? error.message : "Email failed",
    })
    if (failIfUndelivered) throw error
    return { code, accepted: false }
  }
}

export async function consumeCode(email: string, purpose: string, code: string) {
  const rows = await query<{ id: string; code_hash: string; expires_at: Date; attempts: number }>(
    `select id, code_hash, expires_at, attempts from public.auth_challenges
     where email = $1 and purpose = $2 and consumed_at is null
     order by created_at desc limit 1`,
    [email, purpose]
  )
  const challenge = rows.rows[0]
  if (!challenge) throw new AppError(400, "INVALID_CODE", "That code isn't right. Check it and try again.")
  if (new Date(challenge.expires_at).getTime() < Date.now()) {
    throw new AppError(400, "CODE_EXPIRED", "That code has expired. Request a new one.")
  }
  if (challenge.attempts >= 5) {
    throw new AppError(429, "CODE_LOCKED", "Too many incorrect attempts. Request a new code.")
  }
  const matches = await bcrypt.compare(code, challenge.code_hash)
  if (!matches) {
    await query("update public.auth_challenges set attempts = attempts + 1 where id = $1", [challenge.id])
    throw new AppError(400, "INVALID_CODE", "That code isn't right. Check it and try again.")
  }
  await query("update public.auth_challenges set consumed_at = now() where id = $1", [challenge.id])
}
