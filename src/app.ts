import cors from "cors"
import express from "express"
import rateLimit from "express-rate-limit"
import helmet from "helmet"
import { pinoHttp } from "pino-http"

import { env } from "./config/env.js"
import { query } from "./database/pool.js"
import { optionalAuth } from "./middleware/auth.js"
import { csrfProtect } from "./middleware/csrf.js"
import { errorHandler } from "./middleware/error-handler.js"
import { maintenanceGate } from "./middleware/maintenance.js"
import { notFoundHandler } from "./middleware/not-found.js"
import { attachRequestId } from "./middleware/request-id.js"
import { adminCatalogueRouter } from "./modules/admin/admin-catalogue.routes.js"
import { adminPlatformRouter } from "./modules/admin/admin-platform.routes.js"
import { adminRouter } from "./modules/admin/admin.routes.js"
import { platformRouter } from "./modules/platform/platform.routes.js"
import { payRouter } from "./modules/payments/pay.routes.js"
import { reportsRouter } from "./modules/reports/reports.routes.js"
import { authRouter } from "./modules/auth/auth.routes.js"
import { bookingsRouter } from "./modules/bookings/bookings.routes.js"
import { checkoutRouter } from "./modules/bookings/checkout.routes.js"
import { catalogueRouter } from "./modules/catalogue/catalogue.routes.js"
import { commerceRouter } from "./modules/commerce/commerce.routes.js"
import { customersRouter } from "./modules/customers/customers.routes.js"
import { dogsRouter } from "./modules/dogs/dogs.routes.js"
import { filesRouter } from "./modules/files/files.routes.js"
import { notificationsRouter } from "./modules/notifications/notifications.routes.js"
import { staffRouter } from "./modules/staff/staff.routes.js"
import { webhooksRouter } from "./modules/integrations/webhooks.routes.js"
import { logger } from "./shared/logger.js"
import { ok } from "./shared/http.js"

export function createApp() {
  const app = express()
  app.disable("x-powered-by")
  app.use(helmet())
  app.use(
    cors({
      origin: env.corsOrigin.split(",").map((value) => value.trim()),
      credentials: true,
    })
  )
  app.post("/webhooks/stripe", express.raw({ type: "application/json" }), (req, res, next) => {
    req.url = "/stripe"
    webhooksRouter(req, res, next)
  })
  app.post("/webhooks/acuity", express.raw({ type: "*/*" }), (req, res, next) => {
    req.url = "/acuity"
    webhooksRouter(req, res, next)
  })
  app.use(express.json({ limit: "1mb" }))
  app.use(attachRequestId)
  app.use(pinoHttp({ logger }))
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: process.env.VITEST === "true" || process.env.NODE_ENV === "test" ? 2000 : 120,
      standardHeaders: true,
      legacyHeaders: false,
    })
  )
  app.use(
    "/api/v1/auth",
    rateLimit({
      windowMs: 60_000,
      limit: process.env.VITEST === "true" || process.env.NODE_ENV === "test" ? 200 : 20,
      standardHeaders: true,
      legacyHeaders: false,
    })
  )
  app.use(optionalAuth)
  app.use(csrfProtect)
  app.use(maintenanceGate)

  app.get("/health", async (_req, res, next) => {
    try {
      await query("select 1")
      ok(res, { status: "ok", database: "up" })
    } catch (error) {
      next(error)
    }
  })

  app.use("/api/v1/auth", authRouter)
  app.use("/api/v1", catalogueRouter)
  app.use("/api/v1", platformRouter)
  app.use("/api/v1/customers", customersRouter)
  app.use("/api/v1/dogs", dogsRouter)
  app.use("/api/v1/bookings", bookingsRouter)
  app.use("/api/v1/checkout", checkoutRouter)
  app.use("/api/v1/commerce", commerceRouter)
  app.use("/api/v1/staff", staffRouter)
  app.use("/api/v1/admin", adminRouter)
  app.use("/api/v1/admin", adminCatalogueRouter)
  app.use("/api/v1/admin", adminPlatformRouter)
  app.use("/api/v1/reports", reportsRouter)
  app.use("/api/v1/pay", payRouter)
  app.use("/api/v1/files", filesRouter)
  app.use("/api/v1/notifications", notificationsRouter)
  app.use("/webhooks", webhooksRouter)

  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}
