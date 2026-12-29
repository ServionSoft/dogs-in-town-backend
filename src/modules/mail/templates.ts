export type MailTemplate = {
  subject: string
  text: string
  html: string
}

function wrap(title: string, body: string) {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f2933;line-height:1.5"><h1 style="font-size:20px">${title}</h1><p>${body.replace(/\n/g, "<br>")}</p><p style="color:#52606d;font-size:12px">Dogs in Town · The Dog's Group Pty Ltd</p></body></html>`
}

function template(subject: string, text: string): MailTemplate {
  return { subject, text, html: wrap(subject, text) }
}

export function welcomeVerificationTemplate(name: string, code: string) {
  return template(
    "Verify your Dogs in Town email",
    `Hello ${name},\n\nYour verification code is ${code}. It expires in 15 minutes.\n\nIf you did not create this account, ignore this email.`
  )
}

export function otpTemplate(purpose: string, code: string) {
  const labels: Record<string, string> = {
    sign_in: "sign-in",
    claim: "account claim",
    reset: "password reset",
    verify_email: "email verification",
    reactivate: "account recovery",
  }
  return template(
    `Your Dogs in Town ${labels[purpose] ?? "verification"} code`,
    `Your Dogs in Town code is ${code}. It expires in 15 minutes. If you did not request this, ignore this email.`
  )
}

export function passwordResetTemplate(code: string) {
  return otpTemplate("reset", code)
}

export function staffInviteTemplate(name: string, activateUrl: string) {
  return template(
    "Activate your Dogs in Town staff account",
    `Hello ${name},\n\nActivate your staff account and set a password:\n${activateUrl}\n\nThis link expires in 7 days.`
  )
}

export function bookingRequestTemplate(reference: string) {
  return template(
    "Dogs in Town booking request received",
    `We received your booking request ${reference}. Staff confirmation still depends on Acuity.`
  )
}

export function bookingConfirmedTemplate(reference: string) {
  return template(`Booking ${reference} confirmed`, `Your Dogs in Town booking ${reference} is confirmed.`)
}

export function bookingCancelledTemplate(reference: string) {
  return template(`Booking ${reference} cancelled`, `Your Dogs in Town booking ${reference} has been cancelled.`)
}

export function bookingRescheduledTemplate(reference: string, startAt: string) {
  return template(`Booking ${reference} rescheduled`, `Your Dogs in Town booking ${reference} was moved to ${startAt}.`)
}

export function paymentReceiptTemplate(amountLabel: string, reference: string) {
  return template("Dogs in Town payment receipt", `We received ${amountLabel} for ${reference}.`)
}

export function paymentFailedTemplate(reference: string) {
  return template("Dogs in Town payment failed", `Payment for ${reference} did not succeed. No successful charge was recorded.`)
}

export function refundTemplate(amountLabel: string, reference: string) {
  return template("Dogs in Town refund update", `A refund of ${amountLabel} was recorded for ${reference}.`)
}

export function purchaseTemplate(kind: string, code: string) {
  return template(`Your Dogs in Town ${kind} is ready`, `Your ${kind} is now on your account. Reference: ${code}.`)
}

export function giftCardDeliveryTemplate(amountLabel: string, code: string, message: string) {
  return template(
    "You received a Dogs in Town gift card",
    `A Dogs in Town gift card for ${amountLabel} is ready. Code: ${code}. ${message}`.trim()
  )
}

export function accountUpdateTemplate(summary: string) {
  return template("Dogs in Town account update", summary)
}

export function operationalTemplate(summary: string) {
  return template("Dogs in Town operational update", summary)
}

export function bookingReminderTemplate(reference: string, startAt: string) {
  return template(`Reminder for booking ${reference}`, `This is a reminder for your Dogs in Town booking ${reference} at ${startAt}.`)
}

export function packageExpiryTemplate(code: string, expiresAt: string) {
  return template("Your Dogs in Town package expires soon", `Your package ${code} expires on ${expiresAt}.`)
}

export function membershipReminderTemplate(code: string, status: string) {
  return template("Your Dogs in Town membership update", `Your membership ${code} needs attention. Status: ${status}.`)
}
