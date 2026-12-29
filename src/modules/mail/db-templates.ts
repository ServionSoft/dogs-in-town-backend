import { query } from "../../database/pool.js"
import { logger } from "../../shared/logger.js"
import { loadSettings } from "../platform/settings.js"
import { missingVariables, renderTemplate, wrapEmail } from "./render-template.js"
import type { MailTemplate } from "./templates.js"

export async function renderStoredTemplate(id: string, values: Record<string, string>, fallback: MailTemplate): Promise<MailTemplate> {
  try {
    const row = await query<{
      subject: string
      body_text: string
      enabled: boolean
      required_variables: string[]
    }>("select subject, body_text, enabled, required_variables from public.email_templates where id = $1", [id])
    if (!row.rowCount || !row.rows[0].enabled) return fallback
    const missing = missingVariables(row.rows[0].required_variables ?? [], values)
    if (missing.length) return fallback
    const settings = await loadSettings()
    const subject = renderTemplate(row.rows[0].subject, values, false)
    const text = renderTemplate(row.rows[0].body_text, values, false)
    const htmlBody = renderTemplate(row.rows[0].body_text, values, true)
    return {
      subject,
      text,
      html: wrapEmail(subject, htmlBody, `${settings.businessName} · ${settings.legalName}`),
    }
  } catch (error) {
    logger.warn({ templateId: id, err: error instanceof Error ? error.message : "template render failed" }, "Stored email template could not be rendered")
    return fallback
  }
}
