import { addDays, toSydneyDate } from "../../shared/dates.js"

const LINES = ["intro", "playcare", "adventures", "grooming", "boarding", "pawties", "puppy_yoga"] as const

export type ServiceLine = (typeof LINES)[number]

export const SERVICE_LINE_LABELS: Record<ServiceLine, string> = {
  intro: "Intro Assessment",
  playcare: "Playcare",
  adventures: "Adventures",
  grooming: "Grooming",
  boarding: "Boarding",
  pawties: "Pawties",
  puppy_yoga: "Puppy Yoga",
}

export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

export function eachDate(from: string, to: string) {
  const dates: string[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) dates.push(date)
  return dates
}

export function weekStart(date: string) {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay()
  return addDays(date, day === 0 ? -6 : 1 - day)
}

export function shortLabel(date: string) {
  const [year, month, day] = date.split("-").map(Number)
  return new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day))
  )
}

export function weekdayIndex(date: string) {
  return new Date(`${date}T12:00:00Z`).getUTCDay()
}

export function sydneyHour(value: string | Date) {
  const hour = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(typeof value === "string" ? new Date(value) : value)
    .find((part) => part.type === "hour")?.value
  return Number(hour ?? "0") % 24
}

export function bucketLabels(from: string, to: string) {
  const daily = daysBetween(from, to) <= 21
  const keys: string[] = []
  for (const date of eachDate(from, to)) {
    const key = daily ? date : weekStart(date)
    if (keys[keys.length - 1] !== key) keys.push(key)
  }
  return { daily, keys }
}

export function median(values: number[]) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export function dateOf(value: string | Date) {
  return toSydneyDate(value)
}

export { LINES }
