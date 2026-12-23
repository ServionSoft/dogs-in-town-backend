export type Role = "client" | "front_desk" | "groomer" | "driver" | "manager" | "admin"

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

export const ROLE_CAPABILITIES: Record<Exclude<Role, "client">, Capability[]> = {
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
  ],
}
