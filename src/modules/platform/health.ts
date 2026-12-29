import { query } from "../../database/pool.js"
import { mailConfigured } from "../mail/mailer.js"
import { env } from "../../config/env.js"
import { providerHealth } from "../integrations/health.js"
import { toPortalHealth } from "../integrations/health-map.js"
import { JOBS } from "../jobs/registry.js"

export type HealthStatus = "healthy" | "degraded" | "down" | "not_configured" | "unknown"

export type HealthComponent = {
  component: string
  status: HealthStatus
  detail: string
}

async function storageHealth(): Promise<HealthComponent> {
  try {
    const response = await fetch(`${env.supabaseUrl}/storage/v1/bucket`, {
      headers: {
        apikey: env.supabaseServiceRoleKey,
        Authorization: `Bearer ${env.supabaseServiceRoleKey}`,
      },
    })
    if (!response.ok) return { component: "storage", status: "down", detail: "Storage API did not accept the service request." }
    return { component: "storage", status: "healthy", detail: "Private storage buckets are reachable." }
  } catch {
    return { component: "storage", status: "down", detail: "Storage could not be reached." }
  }
}

export async function collectHealth(): Promise<HealthComponent[]> {
  const items: HealthComponent[] = [{ component: "api", status: "healthy", detail: "Express API is accepting requests." }]
  try {
    await query("select 1")
    items.push({ component: "database", status: "healthy", detail: "Postgres answered a ping." })
  } catch {
    items.push({ component: "database", status: "down", detail: "Postgres did not answer." })
  }

  items.push(await storageHealth())

  try {
    const locks = await query<{ job_name: string; last_run_at: Date | null; last_failure_at: Date | null; last_error: string | null }>(
      "select job_name, last_run_at, last_failure_at, last_error from public.job_locks"
    )
    const stale = locks.rows.filter((row) => !row.last_run_at || Date.now() - new Date(row.last_run_at).getTime() > 45 * 60_000)
    const failed = locks.rows.filter((row) => row.last_failure_at && (!row.last_run_at || new Date(row.last_failure_at) >= new Date(row.last_run_at)))
    if (!locks.rowCount) {
      items.push({ component: "scheduler", status: "unknown", detail: "No job lock rows exist yet." })
    } else if (failed.length) {
      items.push({ component: "scheduler", status: "degraded", detail: `${failed.length} job(s) last ended in failure.` })
    } else if (stale.length) {
      items.push({ component: "scheduler", status: "degraded", detail: "One or more jobs have not run in the last 45 minutes." })
    } else {
      items.push({ component: "scheduler", status: "healthy", detail: `${JOBS.length} registered jobs have recent lock activity.` })
    }
    const recentFails = await query<{ n: number }>(
      "select count(*)::int as n from public.job_runs where status = 'failed' and started_at > now() - interval '24 hours'"
    )
    items.push({
      component: "job_failures",
      status: recentFails.rows[0].n ? "degraded" : "healthy",
      detail: recentFails.rows[0].n ? `${recentFails.rows[0].n} job run(s) failed in the last 24 hours.` : "No job failures in the last 24 hours.",
    })
  } catch {
    items.push({ component: "scheduler", status: "unknown", detail: "Job tables could not be read." })
    items.push({ component: "job_failures", status: "unknown", detail: "Job history could not be read." })
  }

  items.push(
    mailConfigured()
      ? { component: "email", status: "healthy", detail: env.resendApiKey ? "Resend is configured." : "SMTP is configured." }
      : { component: "email", status: "not_configured", detail: "SMTP and Resend are not configured. Auth email fails closed." }
  )

  try {
    const queue = await query<{ status: string; n: number }>(
      `select status, count(*)::int as n from public.notification_deliveries
       where channel = 'email' group by status`
    )
    const counts = Object.fromEntries(queue.rows.map((row) => [row.status, row.n]))
    const backlog = (counts.queued ?? 0) + (counts.failed ?? 0)
    items.push({
      component: "notification_queue",
      status: (counts.failed ?? 0) > 0 ? "degraded" : "healthy",
      detail: `queued ${counts.queued ?? 0}, failed ${counts.failed ?? 0}, accepted ${counts.accepted ?? 0}, not_configured ${counts.not_configured ?? 0}, skipped ${counts.skipped ?? 0}. Backlog ${backlog}.`,
    })
  } catch {
    items.push({ component: "notification_queue", status: "unknown", detail: "Notification deliveries could not be counted." })
  }

  const providers = await query<{ provider: string; name: string }>("select provider, name from public.integration_status order by name")
  for (const row of providers.rows) {
    const live = await providerHealth(row.provider)
    const mapped = toPortalHealth(live.health)
    const status: HealthStatus = mapped === "not_connected" ? "not_configured" : mapped
    items.push({ component: `integration:${row.provider}`, status, detail: live.detail })
  }

  return items
}

export async function recordHealthSnapshot(items: HealthComponent[]) {
  for (const item of items) {
    await query(
      "insert into public.health_checks (component, status, detail) values ($1,$2,$3)",
      [item.component, item.status, item.detail]
    )
  }
}
