import { addDays, addMinutes } from "../../shared/dates.js"

export type DraftSlot = { date: string; time: string; startAt: string }

export function expandDraftSlots(slots: DraftSlot[], recurringWeeks?: number | null) {
  const expanded = [...slots]
  if (recurringWeeks && recurringWeeks > 1 && expanded.length === 1) {
    for (let week = 1; week < recurringWeeks; week += 1) {
      const nextDate = addDays(expanded[0].date, week * 7)
      expanded.push({
        date: nextDate,
        time: expanded[0].time,
        startAt: addMinutes(expanded[0].startAt, week * 7 * 24 * 60),
      })
    }
  }
  return expanded
}
