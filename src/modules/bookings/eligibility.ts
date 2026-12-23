import { query } from "../../database/pool.js"
import { addDays, todaySydney } from "../../shared/dates.js"
import { AppError, validation } from "../../shared/errors.js"

type CategoryRules = {
  id: string
  serviceLine: string
  newClientsOnly: boolean
  requiresIntro: boolean
  minWeightKg: number | null
  minNoticeDays: number
}

export async function assertDogsEligible(category: CategoryRules, dogs: Array<Record<string, unknown>>) {
  for (const dog of dogs) {
    const name = String(dog.name)
    const introStatus = String(dog.intro_status)
    if (category.newClientsOnly) {
      if (introStatus === "passed") {
        throw new AppError(422, "DOG_NOT_ELIGIBLE", `${name} has already completed the Intro Assessment.`)
      }
      if (introStatus === "booked") {
        throw new AppError(422, "DOG_NOT_ELIGIBLE", `${name} already has an Intro Assessment booked.`)
      }
    }
    if (category.requiresIntro) {
      if (introStatus === "not_booked") {
        throw new AppError(422, "DOG_NOT_ELIGIBLE", `${name} needs to complete the Intro Assessment first.`)
      }
      if (introStatus === "booked") {
        throw new AppError(422, "DOG_NOT_ELIGIBLE", `${name}'s Intro Assessment is booked but not completed yet.`)
      }
    }
    if (introStatus === "not_suitable" && (category.requiresIntro || category.newClientsOnly)) {
      throw new AppError(422, "DOG_NOT_ELIGIBLE", `${name} isn't suited to group care. Please contact the team.`)
    }
    if (category.minWeightKg !== null && Number(dog.weight_kg) <= category.minWeightKg) {
      throw new AppError(
        422,
        "DOG_NOT_ELIGIBLE",
        `This service is for dogs over ${category.minWeightKg} kg. ${name} is ${Number(dog.weight_kg)} kg.`
      )
    }
  }
}

export function assertNoticeDays(category: CategoryRules, dates: string[]) {
  if (category.minNoticeDays <= 0) return
  const earliest = addDays(todaySydney(), category.minNoticeDays)
  if (dates.some((date) => date < earliest)) {
    validation(`Book at least ${category.minNoticeDays} day${category.minNoticeDays === 1 ? "" : "s"} ahead.`)
  }
}

export async function assertSiteCapacity(siteId: string, dates: string[], places: number) {
  const capacity = await query<{ day_capacity: number }>(
    "select day_capacity from public.site_capacity where site_id = $1",
    [siteId]
  )
  const total = capacity.rows[0]?.day_capacity ?? 0
  for (const date of [...new Set(dates)]) {
    const booked = await query<{ n: string }>(
      `select count(*)::text as n from public.bookings
       where site_id = $1
         and status not in ('cancelled', 'no_show')
         and (
           (start_at at time zone 'Australia/Sydney')::date = $2::date
           or (end_at at time zone 'Australia/Sydney')::date = $2::date
         )`,
      [siteId, date]
    )
    if (Number(booked.rows[0].n) + places > total) {
      throw new AppError(409, "CAPACITY_FULL", "That location has no remaining places on one of the selected dates.")
    }
  }
}

export const CHANGE_NOTICE_HOURS = 24

export function assertCustomerChangeWindow(startAt: string | Date) {
  const noticeMs = new Date(startAt).getTime() - Date.now()
  if (noticeMs < CHANGE_NOTICE_HOURS * 60 * 60 * 1000) {
    throw new AppError(
      409,
      "OUTSIDE_POLICY",
      `Changes need at least ${CHANGE_NOTICE_HOURS} hours' notice. Contact the team and they'll help with a late change.`
    )
  }
}
