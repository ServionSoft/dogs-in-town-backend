export type Role = "client" | "front_desk" | "groomer" | "driver" | "manager" | "admin" | (string & {})

export type Capability =
  | "bookings.view"
  | "bookings.confirm"
  | "bookings.check_in"
  | "bookings.add_extras"
  | "payments.charge_balance"
  | "payments.refund"
  | "payments.custom_charge"
  | "payments.approve_over_limit"
  | "wallet.adjust"
  | "approvals.decide"
  | "clients.view"
  | "login_on_behalf"
  | "grooming.view"
  | "transport.view"
  | "reports.view"
  | "reports.all_sites"
  | "catalogue.manage"
  | "coupons.manage"
  | "users.manage"
  | "integrations.view"
  | "audit.view"
  | "settings.manage"
  | "email.manage"
  | "notifications.manage"
  | "security.manage"
  | "files.manage"
  | "jobs.manage"
  | "health.view"

export const ROLE_CAPABILITIES: Record<string, Capability[]> = {
  front_desk: [
    "bookings.view",
    "bookings.confirm",
    "bookings.check_in",
    "bookings.add_extras",
    "payments.charge_balance",
    "clients.view",
    "grooming.view",
    "transport.view",
    "reports.view",
  ],
  groomer: ["bookings.view", "bookings.add_extras", "grooming.view"],
  driver: ["transport.view"],
  manager: [
    "bookings.view",
    "bookings.confirm",
    "bookings.check_in",
    "bookings.add_extras",
    "payments.charge_balance",
    "payments.refund",
    "payments.approve_over_limit",
    "wallet.adjust",
    "approvals.decide",
    "clients.view",
    "login_on_behalf",
    "grooming.view",
    "transport.view",
    "reports.view",
    "audit.view",
    "health.view",
  ],
  admin: [
    "bookings.view",
    "bookings.confirm",
    "bookings.check_in",
    "bookings.add_extras",
    "payments.charge_balance",
    "payments.refund",
    "payments.custom_charge",
    "payments.approve_over_limit",
    "wallet.adjust",
    "approvals.decide",
    "clients.view",
    "login_on_behalf",
    "grooming.view",
    "transport.view",
    "reports.view",
    "reports.all_sites",
    "catalogue.manage",
    "coupons.manage",
    "users.manage",
    "integrations.view",
    "audit.view",
    "settings.manage",
    "email.manage",
    "notifications.manage",
    "security.manage",
    "files.manage",
    "jobs.manage",
    "health.view",
  ],
}

export const ALL_CAPABILITIES: Capability[] = [
  "bookings.view",
  "bookings.confirm",
  "bookings.check_in",
  "bookings.add_extras",
  "payments.charge_balance",
  "payments.refund",
  "payments.custom_charge",
  "payments.approve_over_limit",
  "wallet.adjust",
  "approvals.decide",
  "clients.view",
  "login_on_behalf",
  "grooming.view",
  "transport.view",
  "reports.view",
  "reports.all_sites",
  "catalogue.manage",
  "coupons.manage",
  "users.manage",
  "integrations.view",
  "audit.view",
  "settings.manage",
  "email.manage",
  "notifications.manage",
  "security.manage",
  "files.manage",
  "jobs.manage",
  "health.view",
]

export const SYSTEM_STAFF_ROLES = ["front_desk", "groomer", "driver", "manager", "admin"] as const
export const PROTECTED_ADMIN_CAPABILITIES: Capability[] = ["users.manage", "settings.manage", "security.manage"]
