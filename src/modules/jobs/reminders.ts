import { query } from "../../database/pool.js"
import { loadSettings } from "../platform/settings.js"
import { renderStoredTemplate } from "../mail/db-templates.js"
import { bookingReminderTemplate, membershipReminderTemplate, packageExpiryTemplate } from "../mail/templates.js"
import { notify } from "../notifications/notify.js"

export async function sendBookingReminders() {
  const settings = await loadSettings()
  const rows = await query<{
    id: string
    client_id: string
    reference: string
    start_at: Date
    email: string
  }>(
    `select b.id, b.client_id, b.reference, b.start_at, c.email
     from public.bookings b
     join public.clients c on c.id = b.client_id
     where b.status in ('confirmed', 'requested')
       and b.start_at > now()
       and b.start_at <= now() + ($1 || ' hours')::interval
       and c.deleted_at is null
       and c.active`,
    [String(settings.bookingReminderHours)]
  )
  for (const row of rows.rows) {
    const startAt = new Date(row.start_at).toISOString()
    await notify({
      recipientKind: "client",
      recipientId: row.client_id,
      email: row.email,
      type: "booking.reminder",
      category: "booking",
      title: `Reminder for booking ${row.reference}`,
      body: `This is a reminder for your Dogs in Town booking ${row.reference}.`,
      href: `/account/bookings/${row.id}`,
      idempotencyKey: `booking.reminder:${row.id}:${startAt.slice(0, 13)}`,
      template: await renderStoredTemplate("booking_reminder", { reference: row.reference, startAt }, bookingReminderTemplate(row.reference, startAt)),
    })
  }
}

export async function sendPackageExpiryReminders() {
  const settings = await loadSettings()
  const rows = await query<{ id: string; client_id: string; code: string; expires_at: Date; email: string }>(
    `select p.id, p.client_id, p.code, p.expires_at, c.email
     from public.package_passes p
     join public.clients c on c.id = p.client_id
     where p.status = 'active'
       and p.expires_at > now()
       and p.expires_at <= now() + ($1 || ' days')::interval
       and c.active and c.deleted_at is null`,
    [String(settings.expiryReminderDays)]
  )
  for (const row of rows.rows) {
    const expiresAt = new Date(row.expires_at).toISOString()
    await notify({
      recipientKind: "client",
      recipientId: row.client_id,
      email: row.email,
      type: "package.expiry_reminder",
      category: "operational",
      title: "Your Dogs in Town package expires soon",
      body: `Your package ${row.code} expires on ${expiresAt.slice(0, 10)}.`,
      href: "/account/packages",
      idempotencyKey: `package.expiry:${row.id}:${expiresAt.slice(0, 10)}`,
      template: await renderStoredTemplate("package_expiry", { code: row.code, expiresAt: expiresAt.slice(0, 10) }, packageExpiryTemplate(row.code, expiresAt.slice(0, 10))),
    })
  }
}

export async function sendMembershipReminders() {
  const settings = await loadSettings()
  const rows = await query<{ id: string; client_id: string; code: string; status: string; email: string }>(
    `select m.id, m.client_id, m.code, m.status, c.email
     from public.memberships m
     join public.clients c on c.id = m.client_id
     where m.status in ('payment_failed', 'paused')
       and c.active and c.deleted_at is null
       and m.updated_at > now() - ($1 || ' days')::interval`,
    [String(settings.expiryReminderDays)]
  )
  for (const row of rows.rows) {
    await notify({
      recipientKind: "client",
      recipientId: row.client_id,
      email: row.email,
      type: "membership.reminder",
      category: "payment",
      title: "Your Dogs in Town membership needs attention",
      body: `Your membership ${row.code} is currently ${row.status.replace("_", " ")}.`,
      href: "/account/membership",
      idempotencyKey: `membership.reminder:${row.id}:${row.status}:${new Date().toISOString().slice(0, 10)}`,
      template: await renderStoredTemplate("membership_expiry", { code: row.code, status: row.status }, membershipReminderTemplate(row.code, row.status)),
    })
  }
}
