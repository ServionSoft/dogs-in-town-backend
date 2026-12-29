export const JOBS = [
  {
    name: "membership-reset",
    description: "Reset weekly membership visits and resume paused memberships.",
    schedule: "Every 15 minutes",
  },
  {
    name: "membership-charge",
    description: "Charge due weekly memberships when Stripe is connected. Unconfigured charges stay pending.",
    schedule: "Every 15 minutes",
  },
  {
    name: "acuity-reconcile",
    description: "Reconcile Acuity appointments when Acuity is connected.",
    schedule: "Every 15 minutes",
  },
  {
    name: "notification-retry",
    description: "Retry queued or failed notification emails without creating duplicates.",
    schedule: "Every 15 minutes",
  },
  {
    name: "booking-reminders",
    description: "Send booking reminders using an idempotency key per booking window.",
    schedule: "Every 15 minutes",
  },
  {
    name: "package-expiry-reminders",
    description: "Remind clients before an active package pass expires.",
    schedule: "Every 15 minutes",
  },
  {
    name: "membership-reminders",
    description: "Remind clients about paused or failed memberships. Does not charge cards.",
    schedule: "Every 15 minutes",
  },
] as const

export type JobName = (typeof JOBS)[number]["name"]
