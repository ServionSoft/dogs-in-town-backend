import pino from "pino"

import { env, isProduction } from "../config/env.js"

export const logger = pino({
  level: isProduction ? "info" : "debug",
  redact: {
    paths: [
      "req.headers.authorization",
      "password",
      "token",
      "accessToken",
      "refreshToken",
      "SUPABASE_SERVICE_ROLE_KEY",
    ],
    remove: true,
  },
  transport: isProduction || env.nodeEnv === "test" ? undefined : { target: "pino/file", options: { destination: 1 } },
})
