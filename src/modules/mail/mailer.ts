import nodemailer from "nodemailer"

import { env, isProduction } from "../../config/env.js"
import { AppError } from "../../shared/errors.js"
import { logger } from "../../shared/logger.js"
import { providerFetch } from "../../shared/provider-http.js"
import { renderStoredTemplate } from "./db-templates.js"
import { otpTemplate, staffInviteTemplate, type MailTemplate } from "./templates.js"

export type MailMessage = {
  to: string
  subject: string
  text: string
  html?: string
}

export type MailResult = {
  accepted: boolean
  transport: "test" | "resend" | "smtp"
  providerReference: string | null
}

const captured: MailMessage[] = []
const MAIL_TIMEOUT_MS = 12_000

export function takeCapturedMail() {
  return captured.splice(0, captured.length)
}

async function withMailTimeout<T>(work: Promise<T>) {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new AppError(502, "EMAIL_FAILED", "The email could not be sent. Try again shortly."))
        }, MAIL_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function smtpReady() {
  return Boolean(env.smtpHost && env.smtpFrom)
}

function resendReady() {
  return Boolean(env.resendApiKey && env.smtpFrom)
}

export function mailConfigured() {
  return smtpReady() || resendReady() || process.env.VITEST === "true" || process.env.NODE_ENV === "test"
}

export async function sendMail(message: MailMessage): Promise<MailResult> {
  if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") {
    captured.push(message)
    return { accepted: true, transport: "test", providerReference: `test-${captured.length}` }
  }
  if (resendReady()) {
    const response = await providerFetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: env.smtpFrom,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    })
    const body = (await response.json().catch(() => ({}))) as { id?: string }
    if (!response.ok || !body.id) {
      logger.error({ status: response.status }, "Resend rejected a message")
      throw new AppError(502, "EMAIL_FAILED", "The email could not be sent. Try again shortly.")
    }
    return { accepted: true, transport: "resend", providerReference: body.id }
  }
  if (smtpReady()) {
    const transporter = nodemailer.createTransport({
      host: env.smtpHost,
      port: env.smtpPort,
      secure: env.smtpPort === 465,
      auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPassword } : undefined,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
    })
    try {
      const result = await withMailTimeout(
        transporter.sendMail({
          from: env.smtpFrom,
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
        })
      )
      if (!result.messageId && result.accepted.length === 0) {
        throw new AppError(502, "EMAIL_FAILED", "The email could not be sent. Try again shortly.")
      }
      return { accepted: true, transport: "smtp", providerReference: result.messageId ?? null }
    } catch (error) {
      if (error instanceof AppError) throw error
      logger.error({ err: error instanceof Error ? error.message : "smtp failed" }, "SMTP send failed")
      throw new AppError(502, "EMAIL_FAILED", "The email could not be sent. Try again shortly.")
    } finally {
      transporter.close()
    }
  }
  if (!isProduction) {
    logger.info({ subject: message.subject }, "Email transport is not configured")
  }
  throw new AppError(503, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured. Ask an administrator to connect mail.")
}

export async function sendTemplate(to: string, mail: MailTemplate) {
  return sendMail({ to, subject: mail.subject, text: mail.text, html: mail.html })
}

export async function sendCodeEmail(to: string, purpose: string, code: string) {
  const templateId = purpose === "reset" ? "password_reset" : "otp"
  const fallback = otpTemplate(purpose, code)
  return sendTemplate(to, await renderStoredTemplate(templateId, { code }, fallback))
}

export async function sendInviteEmail(to: string, name: string, activateUrl: string) {
  const fallback = staffInviteTemplate(name, activateUrl)
  return sendTemplate(to, await renderStoredTemplate("staff_invite", { name, activateUrl }, fallback))
}
