export function depositAmount(depositCents: number, basis: string | null, nights: number) {
  return basis === "per_dog_per_night" ? depositCents * Math.max(1, nights) : depositCents
}

export function splitAcrossDogs(totalCents: number, dogCount: number) {
  const base = Math.floor(totalCents / dogCount)
  const remainder = totalCents - base * dogCount
  return Array.from({ length: dogCount }, (_, index) => base + (index < remainder ? 1 : 0))
}

const SETTLED = new Set([
  "deposit",
  "full",
  "balance",
  "extra",
  "custom",
  "package",
  "membership",
  "membership_setup",
  "membership_weekly",
  "gift_card",
])

export function paidCents(
  payments: { type: string; status: string; amount_cents?: number; amountCents?: number }[]
) {
  return payments.reduce((sum, payment) => {
    const amount = payment.amount_cents ?? payment.amountCents ?? 0
    if (payment.type === "refund" && payment.status === "succeeded") return sum - amount
    if (SETTLED.has(payment.type) && payment.status === "succeeded") return sum + amount
    return sum
  }, 0)
}
