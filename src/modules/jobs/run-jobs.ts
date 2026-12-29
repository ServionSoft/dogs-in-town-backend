import { logger } from "../../shared/logger.js"
import { reconcileAcuityAppointments } from "./acuity-reconcile.js"
import { withJobLock } from "./lock.js"
import { chargeDueMemberships, resetMembershipVisits } from "./membership-jobs.js"
import { retryFailedNotifications } from "./notification-retry.js"
import { sendBookingReminders, sendMembershipReminders, sendPackageExpiryReminders } from "./reminders.js"
import type { JobName } from "./registry.js"

const RUNNERS: Record<JobName, () => Promise<void>> = {
  "membership-reset": resetMembershipVisits,
  "membership-charge": chargeDueMemberships,
  "acuity-reconcile": reconcileAcuityAppointments,
  "notification-retry": retryFailedNotifications,
  "booking-reminders": sendBookingReminders,
  "package-expiry-reminders": sendPackageExpiryReminders,
  "membership-reminders": sendMembershipReminders,
}

export async function runScheduledJobs(trigger: "scheduler" | "manual" = "scheduler") {
  for (const [name, run] of Object.entries(RUNNERS) as [JobName, () => Promise<void>][]) {
    await withJobLock(name, 10 * 60_000, run, trigger)
  }
}

export async function runNamedJob(name: JobName, trigger: "scheduler" | "manual" = "manual") {
  const run = RUNNERS[name]
  if (!run) return false
  return withJobLock(name, 10 * 60_000, run, trigger)
}

export function startJobScheduler() {
  const tick = () => {
    void runScheduledJobs("scheduler").catch((error) => {
      logger.warn({ err: error instanceof Error ? error.message : "job failed" }, "Scheduled jobs failed")
    })
  }
  tick()
  return setInterval(tick, 15 * 60_000)
}
