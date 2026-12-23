import { addDays } from "../../shared/dates.js"

export function surchargeCents(
  priceCents: number,
  start: string,
  nights: number,
  rules: { longWeekendDates: string[]; longWeekendSurchargePercent: number }
) {
  const percent = rules.longWeekendSurchargePercent
  if (percent <= 0 || rules.longWeekendDates.length === 0 || priceCents <= 0) return 0
  const span = Math.max(1, nights)
  const dates = new Set(rules.longWeekendDates)
  let hits = 0
  for (let offset = 0; offset < span; offset += 1) {
    if (dates.has(addDays(start, offset))) hits += 1
  }
  if (hits === 0) return 0
  return Math.round((priceCents / span) * hits * (percent / 100))
}
