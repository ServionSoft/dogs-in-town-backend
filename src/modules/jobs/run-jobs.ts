import { logger } from "../../shared/logger.js"
import { reconcileAcuityAppointments } from "./acuity-reconcile.js"
import { withJobLock } from "./lock.js"
import { chargeDueMemberships, resetMembershipVisits } from "./membership-jobs.js"
import { retryFailedNotifications } from "./notification-retry.js"

export async function runScheduledJobs() {
  await withJobLock("membership-reset", 10 * 60_000, resetMembershipVisits)
  await withJobLock("membership-charge", 10 * 60_000, chargeDueMemberships)
  await withJobLock("acuity-reconcile", 10 * 60_000, reconcileAcuityAppointments)
  await withJobLock("notification-retry", 10 * 60_000, retryFailedNotifications)
}

export function startJobScheduler() {
  const tick = () => {
    void runScheduledJobs().catch((error) => {
      logger.warn({ err: error instanceof Error ? error.message : "job failed" }, "Scheduled jobs failed")
    })
  }
  tick()
  return setInterval(tick, 15 * 60_000)
}
