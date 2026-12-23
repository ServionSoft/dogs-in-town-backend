import { query } from "../../database/pool.js"
import { logger } from "../../shared/logger.js"
import { mailConfigured, sendMail } from "../mail/mailer.js"

export async function retryFailedNotifications() {
  if (!mailConfigured()) return
  const due = await query<{
    id: string
    to_email: string | null
    subject: string | null
    body_text: string | null
    body_html: string | null
    attempts: number
  }>(
    `select id, to_email, subject, body_text, body_html, attempts
     from public.notification_deliveries
     where channel = 'email'
       and attempts < 5
       and (
         status in ('queued', 'failed')
         or (status = 'not_configured' and coalesce(body_text, '') <> '[redacted]')
       )
       and (next_attempt_at is null or next_attempt_at <= now())
     order by created_at
     limit 20`
  )
  for (const row of due.rows) {
    if (!row.to_email || !row.subject || !row.body_text) continue
    try {
      const result = await sendMail({
        to: row.to_email,
        subject: row.subject,
        text: row.body_text,
        html: row.body_html ?? undefined,
      })
      await query(
        `update public.notification_deliveries
         set status = 'accepted', provider = $2, provider_reference = $3, attempts = attempts + 1,
             last_error = null, next_attempt_at = null, updated_at = now()
         where id = $1`,
        [row.id, result.transport, result.providerReference]
      )
    } catch (error) {
      const attempts = row.attempts + 1
      await query(
        `update public.notification_deliveries
         set status = 'failed', attempts = $2, last_error = $3,
             next_attempt_at = now() + ($4 || ' minutes')::interval, updated_at = now()
         where id = $1`,
        [row.id, attempts, error instanceof Error ? error.message : "Email failed", String(Math.min(60, 5 * attempts))]
      )
      logger.warn({ deliveryId: row.id }, "Notification retry was not accepted")
    }
  }
}
