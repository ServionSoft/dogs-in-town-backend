import { query } from "../../database/pool.js"
import { logger } from "../../shared/logger.js"
import { mailConfigured, sendMail } from "../mail/mailer.js"
import type { MailTemplate } from "../mail/templates.js"

export type RecipientKind = "client" | "staff"
export type NotificationCategory = "account" | "booking" | "payment" | "operational"

type PreferenceRow = {
  email_enabled: boolean
  in_app_enabled: boolean
  booking_updates: boolean
  payment_updates: boolean
  account_updates: boolean
  operational_updates: boolean
}

export type NotifyInput = {
  recipientKind: RecipientKind
  recipientId: string
  email: string
  type: string
  category: NotificationCategory
  title: string
  body: string
  href?: string | null
  idempotencyKey: string
  template: MailTemplate
  forceEmail?: boolean
  skipEmail?: boolean
}

async function preferencesFor(kind: RecipientKind, recipientId: string): Promise<PreferenceRow> {
  const existing = await query<PreferenceRow>(
    `select email_enabled, in_app_enabled, booking_updates, payment_updates, account_updates, operational_updates
     from public.notification_preferences where recipient_kind = $1 and recipient_id = $2`,
    [kind, recipientId]
  )
  if (existing.rowCount) return existing.rows[0]
  await query(
    `insert into public.notification_preferences (recipient_kind, recipient_id)
     values ($1,$2) on conflict (recipient_kind, recipient_id) do nothing`,
    [kind, recipientId]
  )
  return {
    email_enabled: true,
    in_app_enabled: true,
    booking_updates: true,
    payment_updates: true,
    account_updates: true,
    operational_updates: true,
  }
}

function categoryAllowed(prefs: PreferenceRow, category: NotificationCategory) {
  if (category === "booking") return prefs.booking_updates
  if (category === "payment") return prefs.payment_updates
  if (category === "operational") return prefs.operational_updates
  return prefs.account_updates
}

async function recordDelivery(input: {
  notificationId: string | null
  recipientKind: RecipientKind | "external"
  recipientId: string | null
  channel: "email" | "in_app"
  status: string
  provider?: string | null
  providerReference?: string | null
  attempts: number
  lastError?: string | null
  idempotencyKey: string
  toEmail?: string | null
  template?: MailTemplate
  nextAttemptAt?: Date | null
}) {
  await query(
    `insert into public.notification_deliveries (
       notification_id, recipient_kind, recipient_id, channel, status, provider, provider_reference,
       attempts, last_error, idempotency_key, to_email, subject, body_text, body_html, next_attempt_at
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     on conflict (idempotency_key) do nothing`,
    [
      input.notificationId,
      input.recipientKind,
      input.recipientId,
      input.channel,
      input.status,
      input.provider ?? null,
      input.providerReference ?? null,
      input.attempts,
      input.lastError ?? null,
      input.idempotencyKey,
      input.toEmail ?? null,
      input.template?.subject ?? null,
      input.template?.text ?? null,
      input.template?.html ?? null,
      input.nextAttemptAt ?? null,
    ]
  )
}

export async function notify(input: NotifyInput) {
  const existing = await query("select id from public.notification_deliveries where idempotency_key = $1", [
    `${input.idempotencyKey}:in_app`,
  ])
  if (existing.rowCount) return { duplicate: true }

  const prefs = await preferencesFor(input.recipientKind, input.recipientId)
  const allowed = input.forceEmail || categoryAllowed(prefs, input.category)
  let notificationId: string | null = null

  if (prefs.in_app_enabled && allowed) {
    const created = await query<{ id: string }>(
      `insert into public.notifications (recipient_kind, recipient_id, type, category, title, body, href)
       values ($1,$2,$3,$4,$5,$6,$7) returning id`,
      [input.recipientKind, input.recipientId, input.type, input.category, input.title, input.body, input.href ?? null]
    )
    notificationId = created.rows[0].id
    await recordDelivery({
      notificationId,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "in_app",
      status: "accepted",
      provider: "internal",
      attempts: 1,
      idempotencyKey: `${input.idempotencyKey}:in_app`,
    })
  } else {
    await recordDelivery({
      notificationId: null,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "in_app",
      status: "skipped",
      attempts: 0,
      idempotencyKey: `${input.idempotencyKey}:in_app`,
    })
  }

  const emailKey = `${input.idempotencyKey}:email`
  if (input.skipEmail || (!input.forceEmail && (!prefs.email_enabled || !allowed))) {
    await recordDelivery({
      notificationId,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "email",
      status: "skipped",
      attempts: 0,
      idempotencyKey: emailKey,
      toEmail: input.email,
      template: input.template,
    })
    return { duplicate: false, notificationId }
  }

  if (!mailConfigured()) {
    await recordDelivery({
      notificationId,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "email",
      status: "not_configured",
      attempts: 0,
      lastError: "Email delivery is not configured.",
      idempotencyKey: emailKey,
      toEmail: input.email,
      template: input.template,
    })
    return { duplicate: false, notificationId, emailStatus: "not_configured" as const }
  }

  try {
    const result = await sendMail({
      to: input.email,
      subject: input.template.subject,
      text: input.template.text,
      html: input.template.html,
    })
    await recordDelivery({
      notificationId,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "email",
      status: result.accepted ? "accepted" : "failed",
      provider: result.transport,
      providerReference: result.providerReference,
      attempts: 1,
      idempotencyKey: emailKey,
      toEmail: input.email,
      template: input.template,
    })
    return { duplicate: false, notificationId, emailStatus: "accepted" as const }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Email failed"
    await recordDelivery({
      notificationId,
      recipientKind: input.recipientKind,
      recipientId: input.recipientId,
      channel: "email",
      status: "failed",
      attempts: 1,
      lastError: message,
      idempotencyKey: emailKey,
      toEmail: input.email,
      template: input.template,
      nextAttemptAt: new Date(Date.now() + 5 * 60_000),
    })
    logger.warn({ type: input.type }, "Notification email was not accepted")
    return { duplicate: false, notificationId, emailStatus: "failed" as const }
  }
}

export async function notifyExternalEmail(input: {
  email: string
  idempotencyKey: string
  template: MailTemplate
  redactLedger?: boolean
}) {
  const key = `${input.idempotencyKey}:email`
  const existing = await query("select id from public.notification_deliveries where idempotency_key = $1", [key])
  if (existing.rowCount) return { duplicate: true }
  if (!mailConfigured()) {
    await recordDelivery({
      notificationId: null,
      recipientKind: "external",
      recipientId: null,
      channel: "email",
      status: "not_configured",
      attempts: 0,
      lastError: "Email delivery is not configured.",
      idempotencyKey: key,
      toEmail: input.email,
      template: input.redactLedger ? { ...input.template, text: "[redacted]", html: "" } : input.template,
    })
    return { duplicate: false, emailStatus: "not_configured" as const }
  }
  try {
    const result = await sendMail({
      to: input.email,
      subject: input.template.subject,
      text: input.template.text,
      html: input.template.html,
    })
    await recordDelivery({
      notificationId: null,
      recipientKind: "external",
      recipientId: null,
      channel: "email",
      status: result.accepted ? "accepted" : "failed",
      provider: result.transport,
      providerReference: result.providerReference,
      attempts: 1,
      idempotencyKey: key,
      toEmail: input.email,
      template: input.redactLedger ? { ...input.template, text: "[redacted]", html: "" } : input.template,
    })
    return { duplicate: false, emailStatus: "accepted" as const }
  } catch (error) {
    await recordDelivery({
      notificationId: null,
      recipientKind: "external",
      recipientId: null,
      channel: "email",
      status: "failed",
      attempts: 1,
      lastError: error instanceof Error ? error.message : "Email failed",
      idempotencyKey: key,
      toEmail: input.email,
      template: input.redactLedger ? { ...input.template, text: "[redacted]", html: "" } : input.template,
      nextAttemptAt: new Date(Date.now() + 5 * 60_000),
    })
    return { duplicate: false, emailStatus: "failed" as const }
  }
}

export async function recordAuthMail(input: {
  email: string
  type: string
  status: "accepted" | "failed" | "not_configured"
  provider?: string | null
  providerReference?: string | null
  error?: string | null
}) {
  await recordDelivery({
    notificationId: null,
    recipientKind: "external",
    recipientId: null,
    channel: "email",
    status: input.status,
    provider: input.provider ?? null,
    providerReference: input.providerReference ?? null,
    attempts: input.status === "not_configured" ? 0 : 1,
    lastError: input.error ?? null,
    idempotencyKey: `${input.type}:${input.email}:${Date.now()}`,
    toEmail: input.email,
    template: { subject: input.type, text: "[redacted]", html: "" },
  })
}

export async function notifySiteStaff(input: {
  siteId: string
  type: string
  title: string
  body: string
  href: string
  idempotencyKey: string
  template: MailTemplate
}) {
  const staff = await query<{ id: string; email: string }>(
    `select distinct s.id, s.email
     from public.staff_users s
     left join public.staff_site_assignments a on a.staff_id = s.id
     where s.active and s.deleted_at is null
       and (s.role = 'admin' or (s.role in ('front_desk', 'manager') and a.site_id = $1))`,
    [input.siteId]
  )
  if (!staff.rowCount) return
  const emailReady = mailConfigured()
  const keys = staff.rows.map((user) => `${input.idempotencyKey}:${user.id}:in_app`)
  const existing = await query<{ idempotency_key: string }>(
    "select idempotency_key from public.notification_deliveries where idempotency_key = any($1)",
    [keys]
  )
  const seen = new Set(existing.rows.map((row) => row.idempotency_key))
  const pending = staff.rows.filter((user) => !seen.has(`${input.idempotencyKey}:${user.id}:in_app`))
  if (!pending.length) return
  const created = await query<{ id: string; recipient_id: string }>(
    `insert into public.notifications (recipient_kind, recipient_id, type, category, title, body, href)
     select 'staff', staff_id, $2, 'operational', $3, $4, $5
     from unnest($1::uuid[]) as staff_id
     returning id, recipient_id`,
    [pending.map((user) => user.id), input.type, input.title, input.body, input.href]
  )
  const emails = created.rows.map((row) => pending.find((user) => user.id === row.recipient_id)?.email ?? null)
  const notificationIds = created.rows.map((row) => row.id)
  const recipientIds = created.rows.map((row) => row.recipient_id)
  await query(
    `insert into public.notification_deliveries (
       notification_id, recipient_kind, recipient_id, channel, status, provider, attempts, idempotency_key
     )
     select notification_id, 'staff', recipient_id, 'in_app', 'accepted', 'internal', 1,
            $3 || recipient_id::text || ':in_app'
     from unnest($1::uuid[], $2::uuid[]) as rows(notification_id, recipient_id)
     on conflict (idempotency_key) do nothing`,
    [notificationIds, recipientIds, `${input.idempotencyKey}:`]
  )
  await query(
    `insert into public.notification_deliveries (
       notification_id, recipient_kind, recipient_id, channel, status, attempts, last_error,
       idempotency_key, to_email, subject, body_text, body_html, next_attempt_at
     )
     select notification_id, 'staff', recipient_id, 'email', $4, 0, $5,
            $6 || recipient_id::text || ':email', email, $7, $8, $9, $10
     from unnest($1::uuid[], $2::uuid[], $3::text[]) as rows(notification_id, recipient_id, email)
     on conflict (idempotency_key) do nothing`,
    [
      notificationIds,
      recipientIds,
      emails,
      emailReady ? "queued" : "not_configured",
      emailReady ? null : "Email delivery is not configured.",
      `${input.idempotencyKey}:`,
      input.template.subject,
      input.template.text,
      input.template.html,
      emailReady ? new Date() : null,
    ]
  )
}
