import pino from "pino"

import { env, isProduction } from "../config/env.js"

export const logger = pino({
  level: isProduction ? "info" : "debug",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "res.headers[\"set-cookie\"]",
      "res.headers.set-cookie",
      "password",
      "currentPassword",
      "confirmPassword",
      "code",
      "token",
      "accessToken",
      "refreshToken",
      "SUPABASE_SERVICE_ROLE_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "ACUITY_API_KEY",
    ],
    remove: true,
  },
  transport: isProduction || env.nodeEnv === "test" ? undefined : { target: "pino/file", options: { destination: 1 } },
})
