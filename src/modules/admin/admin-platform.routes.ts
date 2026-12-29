import { randomUUID } from "node:crypto"

import { Router } from "express"
import multer from "multer"
import { z } from "zod"

import { env } from "../../config/env.js"
import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, forbidden, notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { createInviteToken, hashInviteToken } from "../auth/auth.routes.js"
import { ALL_CAPABILITIES, PROTECTED_ADMIN_CAPABILITIES } from "../auth/permissions.js"
import { assertKnownCapabilities, listStaffRoles } from "../auth/roles.js"
import { listPlatformSessions, revokeOtherSessions } from "../auth/platform-sessions.js"
import { requireCapability, requireSession } from "../auth/session.js"
import { mailConfigured, sendMail } from "../mail/mailer.js"
import { missingVariables, renderTemplate, wrapEmail } from "../mail/render-template.js"
import { staffInviteTemplate } from "../mail/templates.js"
import { notifyExternalEmail } from "../notifications/notify.js"
import { collectHealth } from "../platform/health.js"
import { clearSettingsCache, loadSettings } from "../platform/settings.js"
import { JOBS, type JobName } from "../jobs/registry.js"
import { runNamedJob } from "../jobs/run-jobs.js"
import { deleteObject, uploadObject } from "../files/storage.js"

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } })

export const adminPlatformRouter = Router()
adminPlatformRouter.use(requireAuth)

adminPlatformRouter.get("/settings", async (req, res, next) => {
  try {
    await requireCapability(req, "settings.manage")
    ok(res, await loadSettings())
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.put("/settings", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "settings.manage")
    const before = await loadSettings()
    const data = parseInput(
      z.object({
        businessName: z.string().trim().min(2).max(80),
        legalName: z.string().trim().min(2).max(120),
        contactEmail: z.string().trim().email().or(z.literal("")),
        contactPhone: z.string().trim().max(40),
        address: z.string().trim().max(200),
        website: z.string().trim().url().or(z.literal("")),
        description: z.string().trim().max(400),
        timezone: z.string().trim().min(3).max(60),
        currency: z.string().trim().length(3),
        locale: z.string().trim().min(2).max(20),
        dateFormat: z.string().trim().min(3).max(40),
        timeFormat: z.string().trim().min(3).max(40),
        language: z.string().trim().min(2).max(20),
        taxRateBps: z.number().int().min(0).max(10000),
        taxDisplayMode: z.enum(["inclusive", "exclusive"]),
        maintenanceMode: z.boolean(),
        maintenanceMessage: z.string().trim().min(8).max(240),
        loginMaxAttempts: z.number().int().min(3).max(20),
        loginLockoutMinutes: z.number().int().min(1).max(1440),
        loginIpMaxAttempts: z.number().int().min(5).max(200),
        fileRetentionDays: z.number().int().min(30).max(3650),
        bookingReminderHours: z.number().int().min(1).max(168),
        expiryReminderDays: z.number().int().min(1).max(60),
      }),
      req.body
    )
    await query(
      `update public.platform_settings set
         business_name=$1, legal_name=$2, contact_email=$3, contact_phone=$4, address=$5, website=$6, description=$7,
         timezone=$8, currency=$9, locale=$10, date_format=$11, time_format=$12, language=$13,
         tax_rate_bps=$14, tax_display_mode=$15, maintenance_mode=$16, maintenance_message=$17,
         login_max_attempts=$18, login_lockout_minutes=$19, login_ip_max_attempts=$20,
         file_retention_days=$21, booking_reminder_hours=$22, expiry_reminder_days=$23, updated_at=now()
       where id = 1`,
      [
        data.businessName, data.legalName, data.contactEmail, data.contactPhone, data.address, data.website, data.description,
        data.timezone, data.currency.toUpperCase(), data.locale, data.dateFormat, data.timeFormat, data.language,
        data.taxRateBps, data.taxDisplayMode, data.maintenanceMode, data.maintenanceMessage,
        data.loginMaxAttempts, data.loginLockoutMinutes, data.loginIpMaxAttempts,
        data.fileRetentionDays, data.bookingReminderHours, data.expiryReminderDays,
      ]
    )
    clearSettingsCache()
    const after = await loadSettings()
    await recordAudit(session, {
      action: "settings.update",
      entityType: "settings",
      entityId: "platform",
      summary: "Updated general settings. Historical financial records were not rewritten.",
      metadata: { before, after },
    })
    ok(res, after)
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/settings/logo", upload.single("file"), async (req, res, next) => {
  try {
    const session = await requireCapability(req, "settings.manage")
    if (!req.file) validation("Choose a logo file.")
    const mime = req.file.mimetype
    if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) validation("Use a JPG, PNG or WebP logo.")
    const objectPath = `logo/${randomUUID()}`
    await uploadObject("brand-assets", objectPath, req.file.buffer, mime)
    await query("update public.platform_settings set logo_path = $1, updated_at = now() where id = 1", [objectPath])
    clearSettingsCache()
    await recordAudit(session, { action: "settings.logo", entityType: "settings", entityId: "logo", summary: "Updated the business logo." })
    ok(res, { logoPath: objectPath, logoUrl: `${env.supabaseUrl}/storage/v1/object/public/brand-assets/${objectPath}` })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/email", async (req, res, next) => {
  try {
    await requireCapability(req, "email.manage")
    const recent = await query(
      `select id, status, provider, attempts, last_error, created_at, subject
       from public.notification_deliveries
       where channel = 'email'
       order by created_at desc
       limit 25`
    )
    ok(res, {
      configured: mailConfigured() && process.env.VITEST !== "true",
      provider: env.resendApiKey && env.smtpFrom ? "resend" : env.smtpHost && env.smtpFrom ? "smtp" : "none",
      smtp: {
        configured: Boolean(env.smtpHost && env.smtpFrom),
        host: env.smtpHost || null,
        port: env.smtpHost ? env.smtpPort : null,
        secure: env.smtpPort === 465,
        from: env.smtpFrom || null,
        userConfigured: Boolean(env.smtpUser),
      },
      resend: { configured: Boolean(env.resendApiKey && env.smtpFrom) },
      secretsManagedBy: "environment",
      guidance: "SMTP_PASSWORD and RESEND_API_KEY stay in server environment variables. They are never returned to the browser. Restart the API after changing them.",
      recent: recent.rows.map((row) => ({
        id: row.id,
        status: row.status,
        provider: row.provider,
        attempts: row.attempts,
        lastError: row.last_error,
        subject: row.subject,
        createdAt: new Date(row.created_at).toISOString(),
      })),
    })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/email/test", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "email.manage")
    const data = parseInput(z.object({ to: z.string().trim().email() }), req.body)
    if (!mailConfigured() || process.env.VITEST === "true") {
      throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured. A test message was not sent.")
    }
    const result = await sendMail({
      to: data.to,
      subject: "Dogs in Town mail test",
      text: "This is a test message from the Dogs in Town admin console. Provider acceptance is not mailbox delivery.",
    })
    await recordAudit(session, {
      action: "email.test",
      entityType: "email",
      entityId: result.transport,
      summary: "Sent a test email. Success means the provider accepted the message.",
    })
    ok(res, {
      accepted: result.accepted,
      transport: result.transport,
      providerReference: result.providerReference,
      deliveredToMailbox: false,
    })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/email/templates", async (req, res, next) => {
  try {
    await requireCapability(req, "email.manage")
    const rows = await query("select * from public.email_templates order by category, name")
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      subject: row.subject,
      bodyText: row.body_text,
      enabled: row.enabled,
      requiredVariables: row.required_variables,
      version: row.version,
      updatedAt: new Date(row.updated_at).toISOString(),
    })))
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.put("/email/templates/:id", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "email.manage")
    const data = parseInput(
      z.object({
        subject: z.string().trim().min(3).max(160),
        bodyText: z.string().trim().min(3).max(4000),
        enabled: z.boolean(),
      }),
      req.body
    )
    const existing = await query("select * from public.email_templates where id = $1", [req.params.id])
    if (!existing.rowCount) notFound("Template")
    const required: string[] = existing.rows[0].required_variables ?? []
    for (const name of required) {
      if (!data.subject.includes(`{{${name}}}`) && !data.bodyText.includes(`{{${name}}}`)) {
        validation(`Keep the required variable {{${name}}}.`)
      }
    }
    const version = Number(existing.rows[0].version) + 1
    await withTransaction(async (client) => {
      await client.query(
        `insert into public.email_template_versions (template_id, version, subject, body_text, enabled, updated_by)
         values ($1,$2,$3,$4,$5,$6)`,
        [req.params.id, existing.rows[0].version, existing.rows[0].subject, existing.rows[0].body_text, existing.rows[0].enabled, session.userId]
      )
      await client.query(
        `update public.email_templates
         set subject=$2, body_text=$3, enabled=$4, version=$5, updated_by=$6, updated_at=now()
         where id=$1`,
        [req.params.id, data.subject, data.bodyText, data.enabled, version, session.userId]
      )
    })
    await recordAudit(session, {
      action: "email.template_update",
      entityType: "email_template",
      entityId: String(req.params.id),
      summary: `Updated email template ${req.params.id}.`,
      metadata: { before: { subject: existing.rows[0].subject, version: existing.rows[0].version }, after: { subject: data.subject, version } },
    })
    ok(res, { id: req.params.id, version })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/email/templates/:id/preview", async (req, res, next) => {
  try {
    await requireCapability(req, "email.manage")
    const existing = await query("select * from public.email_templates where id = $1", [req.params.id])
    if (!existing.rowCount) notFound("Template")
    const values = parseInput(z.record(z.string(), z.string()), req.body?.values ?? {})
    const missing = missingVariables(existing.rows[0].required_variables ?? [], values)
    if (missing.length) validation(`Missing variables: ${missing.join(", ")}`)
    const subject = renderTemplate(existing.rows[0].subject, values, false)
    const text = renderTemplate(existing.rows[0].body_text, values, false)
    ok(res, { subject, text, html: wrapEmail(subject, renderTemplate(existing.rows[0].body_text, values, true), "Dogs in Town") })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/notifications/deliveries", async (req, res, next) => {
  try {
    await requireCapability(req, "notifications.manage")
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = 25
    const status = typeof req.query.status === "string" ? req.query.status : null
    const category = typeof req.query.category === "string" ? req.query.category : null
    const rows = await query(
      `select d.*, n.category, n.type, n.title
       from public.notification_deliveries d
       left join public.notifications n on n.id = d.notification_id
       where ($1::text is null or d.status = $1)
         and ($2::text is null or n.category = $2)
       order by d.created_at desc
       limit $3 offset $4`,
      [status, category, pageSize, (page - 1) * pageSize]
    )
    const total = await query<{ n: number }>(
      `select count(*)::int as n
       from public.notification_deliveries d
       left join public.notifications n on n.id = d.notification_id
       where ($1::text is null or d.status = $1)
         and ($2::text is null or n.category = $2)`,
      [status, category]
    )
    ok(res, {
      items: rows.rows.map((row) => ({
        id: row.id,
        status: row.status,
        channel: row.channel,
        category: row.category,
        type: row.type,
        title: row.title,
        recipientKind: row.recipient_kind,
        recipientId: row.recipient_id,
        attempts: row.attempts,
        lastError: row.last_error,
        provider: row.provider,
        createdAt: new Date(row.created_at).toISOString(),
        updatedAt: new Date(row.updated_at).toISOString(),
      })),
      page,
      pageSize,
      total: total.rows[0].n,
    })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/notifications/deliveries/:id/retry", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "notifications.manage")
    const row = await query("select * from public.notification_deliveries where id = $1", [req.params.id])
    if (!row.rowCount) notFound("Delivery")
    if (row.rows[0].channel !== "email") validation("Only email deliveries can be retried.")
    if (row.rows[0].status === "accepted") validation("This delivery was already accepted. A retry would send a duplicate.")
    if (row.rows[0].body_text === "[redacted]") validation("Redacted authentication mail cannot be retried from this console.")
    if (!mailConfigured()) throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured.")
    if (!row.rows[0].to_email || !row.rows[0].subject || !row.rows[0].body_text) validation("This delivery has no stored message to retry.")
    const result = await sendMail({
      to: row.rows[0].to_email,
      subject: row.rows[0].subject,
      text: row.rows[0].body_text,
      html: row.rows[0].body_html ?? undefined,
    })
    await query(
      `update public.notification_deliveries
       set status = $2, provider = $3, provider_reference = $4, attempts = attempts + 1, last_error = null, next_attempt_at = null, updated_at = now()
       where id = $1`,
      [req.params.id, result.accepted ? "accepted" : "failed", result.transport, result.providerReference]
    )
    await recordAudit(session, { action: "notification.retry", entityType: "notification_delivery", entityId: String(req.params.id), summary: "Retried a notification email." })
    ok(res, { id: req.params.id, accepted: result.accepted })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/notifications/deliveries/retry-failed", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "notifications.manage")
    parseInput(z.object({ confirm: z.literal(true) }), req.body)
    const due = await query<{ id: string }>(
      `select id from public.notification_deliveries
       where channel = 'email' and status = 'failed' and coalesce(body_text,'') <> '[redacted]'
       order by created_at limit 20`
    )
    let accepted = 0
    for (const item of due.rows) {
      const row = await query("select * from public.notification_deliveries where id = $1 and status = 'failed'", [item.id])
      if (!row.rowCount || !row.rows[0].to_email || !row.rows[0].subject || !row.rows[0].body_text) continue
      if (!mailConfigured()) break
      try {
        const result = await sendMail({
          to: row.rows[0].to_email,
          subject: row.rows[0].subject,
          text: row.rows[0].body_text,
          html: row.rows[0].body_html ?? undefined,
        })
        await query(
          `update public.notification_deliveries set status='accepted', provider=$2, provider_reference=$3, attempts=attempts+1, updated_at=now() where id=$1`,
          [item.id, result.transport, result.providerReference]
        )
        if (result.accepted) accepted += 1
      } catch (error) {
        await query(
          `update public.notification_deliveries set attempts=attempts+1, last_error=$2, updated_at=now() where id=$1`,
          [item.id, error instanceof Error ? error.message : "Retry failed"]
        )
      }
    }
    await recordAudit(session, { action: "notification.bulk_retry", entityType: "notification_delivery", entityId: "failed", summary: `Retried ${due.rowCount} failed deliveries. ${accepted} accepted.` })
    ok(res, { attempted: due.rowCount, accepted })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/security", async (req, res, next) => {
  try {
    await requireCapability(req, "security.manage")
    const sessions = await query(
      `select s.id, s.auth_user_id, s.user_agent, s.ip_address, s.created_at, s.last_seen_at, s.expires_at, s.revoked_at,
              coalesce(st.email, c.email) as email, coalesce(st.name, c.first_name || ' ' || c.last_name) as name
       from public.platform_sessions s
       left join public.staff_users st on st.auth_user_id = s.auth_user_id
       left join public.clients c on c.auth_user_id = s.auth_user_id
       where s.revoked_at is null and s.expires_at > now()
       order by s.last_seen_at desc
       limit 100`
    )
    const attempts = await query(
      `select id, email, ip_address, success, failure_reason, created_at
       from public.login_attempts order by created_at desc limit 50`
    )
    const lockouts = await query(
      `select email, locked_until, failed_count, last_failed_at, unlocked_at
       from public.account_lockouts
       where locked_until > now()
       order by locked_until desc`
    )
    const events = await query(
      `select id, actor_id, actor_role, action, entity_type, entity_id, summary, created_at
       from public.audit_logs
       where action like 'auth.%' or action like 'security.%' or action in ('client.deactivate','client.activate')
       order by created_at desc limit 50`
    )
    ok(res, {
      sessions: sessions.rows.map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name,
        userAgent: row.user_agent,
        ipAddress: row.ip_address,
        createdAt: new Date(row.created_at).toISOString(),
        lastSeenAt: new Date(row.last_seen_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
      })),
      attempts: attempts.rows.map((row) => ({
        id: row.id,
        email: row.email,
        ipAddress: row.ip_address,
        success: row.success,
        failureReason: row.failure_reason,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      lockouts: lockouts.rows.map((row) => ({
        email: row.email,
        lockedUntil: new Date(row.locked_until).toISOString(),
        failedCount: row.failed_count,
        lastFailedAt: row.last_failed_at ? new Date(row.last_failed_at).toISOString() : null,
      })),
      events: events.rows.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorRole: row.actor_role,
        action: row.action,
        summary: row.summary,
        createdAt: new Date(row.created_at).toISOString(),
      })),
    })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/security/sessions/:id/revoke", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "security.manage")
    const row = await query("update public.platform_sessions set revoked_at = now() where id = $1 and revoked_at is null returning auth_user_id", [req.params.id])
    if (!row.rowCount) notFound("Session")
    await recordAudit(session, { action: "security.session_revoke", entityType: "session", entityId: String(req.params.id), summary: "Revoked a platform session." })
    ok(res, { revoked: true })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/security/lockouts/unlock", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "security.manage")
    const data = parseInput(z.object({ email: z.string().trim().email() }), req.body)
    await query(
      `update public.account_lockouts
       set locked_until = now(), failed_count = 0, unlocked_at = now(), unlocked_by = $2, updated_at = now()
       where email = $1`,
      [data.email.toLowerCase(), session.userId]
    )
    await recordAudit(session, { action: "security.unlock", entityType: "account", entityId: data.email.toLowerCase(), summary: "Unlocked a locked account." })
    ok(res, { unlocked: true })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/files", async (req, res, next) => {
  try {
    await requireCapability(req, "files.manage")
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = 25
    const needle = typeof req.query.query === "string" ? `%${req.query.query.trim().toLowerCase()}%` : null
    const kind = typeof req.query.kind === "string" ? req.query.kind : null
    const includeDeleted = req.query.deleted === "true"
    const rows = await query(
      `select f.*, c.first_name, c.last_name, d.name as dog_name
       from public.file_assets f
       left join public.clients c on c.id = f.owner_client_id
       left join public.dog_documents dd on dd.file_id = f.id
       left join public.dogs d on d.id = dd.dog_id
       where ($1::boolean or f.deleted_at is null)
         and ($2::text is null or f.kind = $2)
         and ($3::text is null or lower(f.file_name) like $3 or lower(coalesce(c.email,'')) like $3)
       order by f.created_at desc
       limit $4 offset $5`,
      [includeDeleted, kind, needle, pageSize, (page - 1) * pageSize]
    )
    const total = await query<{ n: number }>(
      `select count(*)::int as n from public.file_assets f
       left join public.clients c on c.id = f.owner_client_id
       where ($1::boolean or f.deleted_at is null)
         and ($2::text is null or f.kind = $2)
         and ($3::text is null or lower(f.file_name) like $3 or lower(coalesce(c.email,'')) like $3)`,
      [includeDeleted, kind, needle]
    )
    const usage = await query<{ files: number; bytes: string }>(
      "select count(*)::int as files, coalesce(sum(size_bytes),0)::text as bytes from public.file_assets where deleted_at is null and purged_at is null"
    )
    const settings = await loadSettings()
    ok(res, {
      items: rows.rows.map((row) => ({
        id: row.id,
        fileName: row.file_name,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        kind: row.kind,
        bucket: row.bucket,
        ownerName: row.first_name ? `${row.first_name} ${row.last_name}` : null,
        dogName: row.dog_name,
        createdAt: new Date(row.created_at).toISOString(),
        deletedAt: row.deleted_at ? new Date(row.deleted_at).toISOString() : null,
        purgedAt: row.purged_at ? new Date(row.purged_at).toISOString() : null,
        status: row.purged_at ? "purged" : row.deleted_at ? "deleted" : "active",
      })),
      page,
      pageSize,
      total: total.rows[0].n,
      usage: { files: usage.rows[0].files, bytes: Number(usage.rows[0].bytes) },
      retentionDays: settings.fileRetentionDays,
    })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/files/orphans", async (req, res, next) => {
  try {
    await requireCapability(req, "files.manage")
    const rows = await query(
      `select f.id, f.file_name, f.kind, f.bucket, f.created_at
       from public.file_assets f
       where f.deleted_at is null
         and not exists (select 1 from public.dog_documents d where d.file_id = f.id and d.deleted_at is null)
         and not exists (select 1 from public.dogs g where g.photo_path = f.object_path)
         and not exists (select 1 from public.bookings b where b.haircut_photo_path = f.object_path)
         and f.kind not in ('pause_proof')
       order by f.created_at desc
       limit 100`
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      fileName: row.file_name,
      kind: row.kind,
      bucket: row.bucket,
      createdAt: new Date(row.created_at).toISOString(),
    })))
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/files/:id/delete", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "files.manage")
    const file = await query("select * from public.file_assets where id = $1", [req.params.id])
    if (!file.rowCount) notFound("File")
    await query("update public.file_assets set deleted_at = now() where id = $1", [req.params.id])
    await query("update public.dog_documents set deleted_at = now() where file_id = $1 and deleted_at is null", [req.params.id])
    await recordAudit(session, { action: "file.soft_delete", entityType: "file", entityId: String(req.params.id), summary: "Soft-deleted a file. The storage object is retained until purge." })
    ok(res, { deleted: true })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/files/:id/purge", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "files.manage")
    parseInput(z.object({ confirm: z.literal(true) }), req.body)
    const file = await query("select * from public.file_assets where id = $1", [req.params.id])
    if (!file.rowCount) notFound("File")
    const referenced = await query(
      `select 1 from public.dog_documents where file_id = $1 and deleted_at is null
       union all
       select 1 from public.dogs where photo_path = $2
       union all
       select 1 from public.bookings where haircut_photo_path = $2`,
      [req.params.id, file.rows[0].object_path]
    )
    if (referenced.rowCount) validation("This file is still referenced by an active record and cannot be purged.")
    await deleteObject(file.rows[0].bucket, file.rows[0].object_path)
    await query("update public.file_assets set deleted_at = coalesce(deleted_at, now()), purged_at = now() where id = $1", [req.params.id])
    await recordAudit(session, { action: "file.purge", entityType: "file", entityId: String(req.params.id), summary: "Permanently purged a file and its storage object." })
    ok(res, { purged: true })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/jobs", async (req, res, next) => {
  try {
    await requireCapability(req, "jobs.manage")
    const locks = await query("select * from public.job_locks")
    const byName = new Map(locks.rows.map((row) => [row.job_name, row]))
    ok(res, JOBS.map((job) => {
      const lock = byName.get(job.name)
      return {
        name: job.name,
        description: job.description,
        schedule: job.schedule,
        lastRunAt: lock?.last_run_at ? new Date(lock.last_run_at).toISOString() : null,
        lastSuccessAt: lock?.last_success_at ? new Date(lock.last_success_at).toISOString() : null,
        lastFailureAt: lock?.last_failure_at ? new Date(lock.last_failure_at).toISOString() : null,
        lastError: lock?.last_error ?? null,
        lastDurationMs: lock?.last_duration_ms ?? null,
        running: lock?.locked_until ? new Date(lock.locked_until).getTime() > Date.now() : false,
        nextRunAt: lock?.last_run_at ? new Date(new Date(lock.last_run_at).getTime() + 15 * 60_000).toISOString() : null,
      }
    }))
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/jobs/:name/history", async (req, res, next) => {
  try {
    await requireCapability(req, "jobs.manage")
    const rows = await query(
      `select id, status, trigger, started_at, finished_at, duration_ms, error_summary
       from public.job_runs where job_name = $1 order by started_at desc limit 50`,
      [req.params.name]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      status: row.status,
      trigger: row.trigger,
      startedAt: new Date(row.started_at).toISOString(),
      finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      durationMs: row.duration_ms,
      errorSummary: row.error_summary,
    })))
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/jobs/:name/run", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "jobs.manage")
    const name = String(req.params.name) as JobName
    if (!JOBS.some((job) => job.name === name)) notFound("Job")
    const ran = await runNamedJob(name, "manual")
    if (!ran) throw new AppError(409, "JOB_RUNNING", "This job is already running.")
    await recordAudit(session, { action: "job.run", entityType: "job", entityId: name, summary: `Manually ran job ${name}.` })
    ok(res, { ran: true, name })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/health", async (req, res, next) => {
  try {
    await requireCapability(req, "health.view")
    const items = await collectHealth()
    ok(res, { items, checkedAt: new Date().toISOString() })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/roles/catalog", async (req, res, next) => {
  try {
    await requireCapability(req, "users.manage")
    ok(res, { roles: await listStaffRoles(), capabilities: ALL_CAPABILITIES })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/roles/custom", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "users.manage")
    const data = parseInput(
      z.object({
        slug: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{2,40}$/),
        label: z.string().trim().min(2).max(60),
        capabilities: z.array(z.string()).default([]),
      }),
      req.body
    )
    if (["client", "admin", "front_desk", "groomer", "driver", "manager"].includes(data.slug)) {
      validation("That role slug is reserved.")
    }
    assertKnownCapabilities(data.capabilities)
    if (data.capabilities.some((item) => PROTECTED_ADMIN_CAPABILITIES.includes(item as typeof PROTECTED_ADMIN_CAPABILITIES[number]))) {
      forbidden("Custom roles cannot receive protected admin capabilities.")
    }
    await withTransaction(async (client) => {
      await client.query(
        "insert into public.platform_roles (slug, label, is_system, all_sites) values ($1,$2,false,false)",
        [data.slug, data.label]
      )
      for (const capability of data.capabilities) {
        await client.query("insert into public.role_capabilities (role, capability) values ($1,$2)", [data.slug, capability])
      }
    })
    await recordAudit(session, { action: "roles.custom_create", entityType: "role", entityId: data.slug, summary: `Created custom role ${data.label}.` })
    ok(res, { slug: data.slug }, 201)
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/staff/:id/invite/resend", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "users.manage")
    const staff = await query<{ id: string; name: string; email: string; auth_user_id: string | null }>(
      "select id, name, email, auth_user_id from public.staff_users where id = $1 and deleted_at is null",
      [req.params.id]
    )
    if (!staff.rowCount) notFound("Staff user")
    if (staff.rows[0].auth_user_id) validation("This staff member has already activated their account.")
    const open = await query<{ id: string; expires_at: Date }>(
      "select id, expires_at from public.staff_invites where staff_id = $1 and accepted_at is null order by created_at desc limit 1",
      [req.params.id]
    )
    const token = createInviteToken()
    if (open.rowCount) {
      await query(
        `update public.staff_invites
         set token_hash = $2, expires_at = now() + interval '7 days', last_sent_at = now(), send_count = send_count + 1
         where id = $1`,
        [open.rows[0].id, hashInviteToken(token)]
      )
    } else {
      await query(
        "insert into public.staff_invites (staff_id, token_hash, expires_at, last_sent_at, send_count) values ($1,$2, now() + interval '7 days', now(), 1)",
        [req.params.id, hashInviteToken(token)]
      )
    }
    const mail = await notifyExternalEmail({
      email: staff.rows[0].email,
      idempotencyKey: `staff.invite.resend:${req.params.id}:${Date.now()}`,
      template: staffInviteTemplate(staff.rows[0].name, `${env.publicAppUrl}/staff/activate?token=${token}`),
    })
    await recordAudit(session, { action: "staff.invite_resend", entityType: "staff", entityId: String(req.params.id), summary: "Resent a staff invitation. The token was rotated." })
    ok(res, { emailQueued: mail.emailStatus === "accepted", emailStatus: mail.emailStatus ?? "failed" })
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.get("/sessions/me", async (req, res, next) => {
  try {
    const session = requireSession(req)
    ok(res, await listPlatformSessions(session.authUserId, req.accessToken))
  } catch (error) {
    next(error)
  }
})

adminPlatformRouter.post("/sessions/revoke-others", async (req, res, next) => {
  try {
    const session = requireSession(req)
    await revokeOtherSessions(session.authUserId, req.accessToken)
    await recordAudit(session, { action: "security.revoke_others", entityType: session.role === "client" ? "client" : "staff", entityId: session.userId, summary: "Signed out other devices." })
    ok(res, { revoked: true })
  } catch (error) {
    next(error)
  }
})

