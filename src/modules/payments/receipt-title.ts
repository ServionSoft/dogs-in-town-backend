const TITLES: Record<string, string> = {
  deposit: "Booking deposit",
  full: "Booking payment",
  balance: "Balance payment",
  extra: "Extra charge",
  custom: "Custom charge",
  package: "Package purchase",
  membership: "Membership",
  membership_setup: "Membership setup",
  membership_weekly: "Membership weekly",
  gift_card: "Gift card",
  refund: "Refund",
}

export function receiptTitle(type: string) {
  return TITLES[type] ?? "Payment"
}
