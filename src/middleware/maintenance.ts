import type { NextFunction, Request, Response } from "express"

import { loadSettings } from "../modules/platform/settings.js"
import { AppError } from "../shared/errors.js"

const BLOCKED = [/^\/api\/v1\/bookings/, /^\/api\/v1\/checkout/, /^\/api\/v1\/commerce/]

export async function maintenanceGate(req: Request, _res: Response, next: NextFunction) {
  try {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next()
    if (req.session && req.session.role !== "client") return next()
    if (!BLOCKED.some((pattern) => pattern.test(req.originalUrl))) return next()
    const settings = await loadSettings()
    if (!settings.maintenanceMode) return next()
    next(new AppError(503, "MAINTENANCE", settings.maintenanceMessage))
  } catch (error) {
    next(error)
  }
}
