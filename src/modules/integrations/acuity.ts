import { env } from "../../config/env.js"
import { AppError, pending } from "../../shared/errors.js"
import { providerJson } from "../../shared/provider-http.js"

const ACUITY_BASE = "https://acuityscheduling.com/api/v1"

export function acuityConfigured() {
  return Boolean(env.acuityUserId && env.acuityApiKey)
}

function authHeader() {
  return `Basic ${Buffer.from(`${env.acuityUserId}:${env.acuityApiKey}`).toString("base64")}`
}

async function acuityRequest<T>(path: string, init: RequestInit = {}) {
  if (!acuityConfigured()) pending("Live availability is pending the Acuity connection.")
  const { response, body } = await providerJson<T>(`${ACUITY_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })
  if (!response.ok) {
    throw new AppError(502, "ACUITY_ERROR", "Acuity could not complete that request.")
  }
  return body
}

export async function acuityHealth() {
  if (!acuityConfigured()) return { health: "not_connected" as const, detail: "ACUITY_USER_ID and ACUITY_API_KEY are not set." }
  try {
    await acuityRequest<unknown[]>("/calendars")
    return { health: "connected" as const, detail: "Acuity calendars responded." }
  } catch {
    return { health: "error" as const, detail: "Acuity credentials are set but the API did not respond successfully." }
  }
}

export type AcuitySlot = { time: string; slotsAvailable?: number }

export async function acuityTimes(input: { appointmentTypeId: string; calendarId: string; date: string }) {
  const params = new URLSearchParams({
    appointmentTypeID: input.appointmentTypeId,
    calendarID: input.calendarId,
    date: input.date,
  })
  return acuityRequest<AcuitySlot[]>(`/availability/times?${params.toString()}`)
}

export async function acuityCreateAppointment(input: {
  appointmentTypeId: string
  calendarId: string
  datetime: string
  firstName: string
  lastName: string
  email: string
  phone: string
}) {
  return acuityRequest<{ id: number; datetime: string }>("/appointments", {
    method: "POST",
    body: JSON.stringify({
      appointmentTypeID: Number(input.appointmentTypeId),
      calendarID: Number(input.calendarId),
      datetime: input.datetime,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone,
    }),
  })
}

export async function acuityCancelAppointment(appointmentId: string) {
  return acuityRequest(`/appointments/${appointmentId}/cancel`, { method: "PUT", body: JSON.stringify({}) })
}

export async function acuityRescheduleAppointment(appointmentId: string, datetime: string) {
  return acuityRequest(`/appointments/${appointmentId}/reschedule`, {
    method: "PUT",
    body: JSON.stringify({ datetime }),
  })
}

export async function acuityGetAppointment(appointmentId: string) {
  return acuityRequest<{ id: number; canceled?: boolean; datetime: string }>(`/appointments/${appointmentId}`)
}

export async function acuityListAppointments(minDate: string, maxDate: string) {
  const params = new URLSearchParams({ minDate, maxDate, max: "100" })
  return acuityRequest<{ id: number; canceled?: boolean; datetime: string }[]>(`/appointments?${params.toString()}`)
}
