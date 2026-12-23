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
  databaseUrl: required("database_url", "APP_DATABASE_URL"),
  supabaseUrl: required("SUPABASE_URL"),
  supabasePublishableKey: required("SUPABASE_PUBLISHABLE_KEY"),
  supabaseServiceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
  jwtAud: optional("SUPABASE_JWT_AUD", "authenticated"),
  seedDevAccounts: optional("SEED_DEV_ACCOUNTS", "false") === "true",
  seedDevPassword: optional("SEED_DEV_PASSWORD"),
}

export const isProduction = env.nodeEnv === "production"
export const isTest = env.nodeEnv === "test"
