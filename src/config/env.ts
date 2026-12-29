import dotenv from "dotenv"

dotenv.config()

function required(name: string, fallbackName?: string) {
  const value = process.env[name] ?? (fallbackName ? process.env[fallbackName] : undefined)
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`)
  }
  return value
}

function optional(name: string, fallback = "") {
  return process.env[name] ?? fallback
}

export const env = {
  nodeEnv: optional("NODE_ENV", "development"),
  port: Number(optional("PORT", "4000")),
  corsOrigin: optional("CORS_ORIGIN", "http://localhost:3000"),
  publicAppUrl: optional("PUBLIC_APP_URL", "http://localhost:3000"),
  databaseUrl: required("database_url", "APP_DATABASE_URL"),
  supabaseUrl: required("SUPABASE_URL"),
  supabasePublishableKey: required("SUPABASE_PUBLISHABLE_KEY"),
  supabaseServiceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
  jwtAud: optional("SUPABASE_JWT_AUD", "authenticated"),
  seedDevAccounts: optional("SEED_DEV_ACCOUNTS", "false") === "true",
  seedDevPassword: optional("SEED_DEV_PASSWORD"),
  smtpHost: optional("SMTP_HOST"),
  smtpPort: Number(optional("SMTP_PORT", "587")),
  smtpUser: optional("SMTP_USER"),
  smtpPassword: optional("SMTP_PASSWORD"),
  smtpFrom: optional("SMTP_FROM"),
  resendApiKey: optional("RESEND_API_KEY"),
  acuityUserId: optional("ACUITY_USER_ID"),
  acuityApiKey: optional("ACUITY_API_KEY"),
  acuityWebhookSecret: optional("ACUITY_WEBHOOK_SECRET"),
  stripeSecretKey: optional("STRIPE_SECRET_KEY"),
  stripeWebhookSecret: optional("STRIPE_WEBHOOK_SECRET"),
  stripePublishableKey: optional("STRIPE_PUBLISHABLE_KEY"),
  xeroClientId: optional("XERO_CLIENT_ID"),
  xeroClientSecret: optional("XERO_CLIENT_SECRET"),
  xeroTenantId: optional("XERO_TENANT_ID"),
  xeroAccessToken: optional("XERO_ACCESS_TOKEN"),
  lightspeedApiBase: optional("LIGHTSPEED_API_BASE"),
  lightspeedApiKey: optional("LIGHTSPEED_API_KEY"),
  lightspeedEdition: optional("LIGHTSPEED_EDITION"),
  lightspeedAccountId: optional("LIGHTSPEED_ACCOUNT_ID"),
  lightspeedEmployeeId: optional("LIGHTSPEED_EMPLOYEE_ID"),
  lightspeedRegisterId: optional("LIGHTSPEED_REGISTER_ID"),
  lightspeedShopId: optional("LIGHTSPEED_SHOP_ID"),
  lightspeedItemId: optional("LIGHTSPEED_ITEM_ID"),
  lightspeedPaymentTypeId: optional("LIGHTSPEED_PAYMENT_TYPE_ID"),
  mailchimpApiKey: optional("MAILCHIMP_API_KEY"),
  mailchimpServer: optional("MAILCHIMP_SERVER"),
  mailchimpListId: optional("MAILCHIMP_LIST_ID"),
  ga4MeasurementId: optional("GA4_MEASUREMENT_ID"),
  ga4ApiSecret: optional("GA4_API_SECRET"),
  googleAdsConversionId: optional("GOOGLE_ADS_CONVERSION_ID"),
  metaPixelId: optional("META_PIXEL_ID"),
  metaCapiToken: optional("META_CAPI_TOKEN"),
  whatsappToken: optional("WHATSAPP_TOKEN"),
  whatsappPhoneNumberId: optional("WHATSAPP_PHONE_NUMBER_ID"),
  deputyApiBase: optional("DEPUTY_API_BASE"),
  deputyApiToken: optional("DEPUTY_API_TOKEN"),
  shopUrl: optional("SHOP_URL"),
  databaseSslRejectUnauthorized: optional("DATABASE_SSL_REJECT_UNAUTHORIZED", "true") !== "false",
  databaseSslCa: optional("DATABASE_SSL_CA"),
}

export const isProduction = env.nodeEnv === "production"
export const isTest = env.nodeEnv === "test"
