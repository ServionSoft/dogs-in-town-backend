import { query } from "../../database/pool.js"

export type PlatformSettings = {
  businessName: string
  legalName: string
  logoPath: string | null
  contactEmail: string
  contactPhone: string
  address: string
  website: string
  description: string
  timezone: string
  currency: string
  locale: string
  dateFormat: string
  timeFormat: string
  language: string
  taxRateBps: number
  taxDisplayMode: "inclusive" | "exclusive"
  maintenanceMode: boolean
  maintenanceMessage: string
  loginMaxAttempts: number
  loginLockoutMinutes: number
  loginIpMaxAttempts: number
  fileRetentionDays: number
  bookingReminderHours: number
  expiryReminderDays: number
}

const DEFAULTS: PlatformSettings = {
  businessName: "Dogs in Town",
  legalName: "The Dog's Group Pty Ltd",
  logoPath: null,
  contactEmail: "",
  contactPhone: "",
  address: "",
  website: "https://dogsintown.com.au",
  description: "Grooming, playcare, adventures and boarding across Sydney.",
  timezone: "Australia/Sydney",
  currency: "AUD",
  locale: "en-AU",
  dateFormat: "d MMM yyyy",
  timeFormat: "h:mm a",
  language: "en-AU",
  taxRateBps: 1000,
  taxDisplayMode: "inclusive",
  maintenanceMode: false,
  maintenanceMessage: "Online booking is briefly unavailable. Existing bookings are not affected.",
  loginMaxAttempts: 5,
  loginLockoutMinutes: 15,
  loginIpMaxAttempts: 20,
  fileRetentionDays: 365,
  bookingReminderHours: 24,
  expiryReminderDays: 7,
}

let cache: { at: number; value: PlatformSettings } | null = null

function mapRow(row: Record<string, unknown>): PlatformSettings {
  return {
    businessName: String(row.business_name ?? DEFAULTS.businessName),
    legalName: String(row.legal_name ?? DEFAULTS.legalName),
    logoPath: row.logo_path ? String(row.logo_path) : null,
    contactEmail: String(row.contact_email ?? ""),
    contactPhone: String(row.contact_phone ?? ""),
    address: String(row.address ?? ""),
    website: String(row.website ?? DEFAULTS.website),
    description: String(row.description ?? DEFAULTS.description),
    timezone: String(row.timezone ?? DEFAULTS.timezone),
    currency: String(row.currency ?? DEFAULTS.currency),
    locale: String(row.locale ?? DEFAULTS.locale),
    dateFormat: String(row.date_format ?? DEFAULTS.dateFormat),
    timeFormat: String(row.time_format ?? DEFAULTS.timeFormat),
    language: String(row.language ?? DEFAULTS.language),
    taxRateBps: Number(row.tax_rate_bps ?? DEFAULTS.taxRateBps),
    taxDisplayMode: row.tax_display_mode === "exclusive" ? "exclusive" : "inclusive",
    maintenanceMode: Boolean(row.maintenance_mode),
    maintenanceMessage: String(row.maintenance_message ?? DEFAULTS.maintenanceMessage),
    loginMaxAttempts: Number(row.login_max_attempts ?? DEFAULTS.loginMaxAttempts),
    loginLockoutMinutes: Number(row.login_lockout_minutes ?? DEFAULTS.loginLockoutMinutes),
    loginIpMaxAttempts: Number(row.login_ip_max_attempts ?? DEFAULTS.loginIpMaxAttempts),
    fileRetentionDays: Number(row.file_retention_days ?? DEFAULTS.fileRetentionDays),
    bookingReminderHours: Number(row.booking_reminder_hours ?? DEFAULTS.bookingReminderHours),
    expiryReminderDays: Number(row.expiry_reminder_days ?? DEFAULTS.expiryReminderDays),
  }
}

export function clearSettingsCache() {
  cache = null
}

export async function loadSettings(): Promise<PlatformSettings> {
  if (cache && Date.now() - cache.at < 15_000) return cache.value
  try {
    const rows = await query("select * from public.platform_settings where id = 1")
    const value = rows.rowCount ? mapRow(rows.rows[0]) : DEFAULTS
    cache = { at: Date.now(), value }
    return value
  } catch (error) {
    throw error
  }
}

export function publicSettings(settings: PlatformSettings, logoUrl: string | null) {
  return {
    businessName: settings.businessName,
    legalName: settings.legalName,
    logoUrl,
    contactEmail: settings.contactEmail,
    contactPhone: settings.contactPhone,
    address: settings.address,
    website: settings.website,
    description: settings.description,
    timezone: settings.timezone,
    currency: settings.currency,
    locale: settings.locale,
    dateFormat: settings.dateFormat,
    timeFormat: settings.timeFormat,
    language: settings.language,
    taxRateBps: settings.taxRateBps,
    taxDisplayMode: settings.taxDisplayMode,
    maintenanceMode: settings.maintenanceMode,
    maintenanceMessage: settings.maintenanceMessage,
  }
}
