import { notify } from "../notifications/notify.js"
import { renderStoredTemplate } from "./db-templates.js"
import {
  bookingCancelledTemplate,
  bookingConfirmedTemplate,
  bookingRequestTemplate,
  bookingRescheduledTemplate,
} from "./templates.js"

export async function notifyBookingEvent(input: {
  clientId: string
  email: string
  type: "booking.request" | "booking.confirmed" | "booking.cancelled" | "booking.rescheduled"
  reference: string
  href: string
  startAt?: string
}) {
  const fallback =
    input.type === "booking.confirmed"
      ? bookingConfirmedTemplate(input.reference)
      : input.type === "booking.cancelled"
        ? bookingCancelledTemplate(input.reference)
        : input.type === "booking.rescheduled"
          ? bookingRescheduledTemplate(input.reference, input.startAt ?? "")
          : bookingRequestTemplate(input.reference)
  const templateId =
    input.type === "booking.confirmed"
      ? "booking_confirmed"
      : input.type === "booking.cancelled"
        ? "booking_cancelled"
        : input.type === "booking.rescheduled"
          ? "booking_rescheduled"
          : "booking_request"
  const template = await renderStoredTemplate(templateId, { reference: input.reference, startAt: input.startAt ?? "" }, fallback)
  return notify({
    recipientKind: "client",
    recipientId: input.clientId,
    email: input.email,
    type: input.type,
    category: "booking",
    title: template.subject,
    body: template.text,
    href: input.href,
    idempotencyKey: `${input.type}:${input.reference}`,
    template,
  })
}
