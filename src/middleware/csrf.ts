import type { NextFunction, Request, Response } from "express"

import { ACCESS_COOKIE, allowedOrigins, readCookie } from "../modules/auth/cookies.js"
import { CSRF_HEADER, readCsrfCookie } from "../modules/auth/csrf.js"
import { AppError } from "../shared/errors.js"
import { safeEqual } from "../shared/hash.js"

const SAFE = new Set(["GET", "HEAD", "OPTIONS"])

function originFromReferer(referer: string | undefined) {
  if (!referer) return null
  try {
    return new URL(referer).origin
  } catch {
    return null
  }
}

export function csrfProtect(req: Request, res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next()

  if (req.path.startsWith("/webhooks") || req.originalUrl.startsWith("/webhooks")) return next()

  const bearer = req.header("authorization")?.startsWith("Bearer ")
  if (bearer) return next()

  const access = readCookie(req.header("cookie"), ACCESS_COOKIE)
  const cookieAuth = Boolean(access) || ["/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/refresh", "/api/v1/auth/logout"].includes(req.path) || req.originalUrl.startsWith("/api/v1/auth/")

  if (!cookieAuth && !access) return next()

  const allowed = allowedOrigins()
  const origin = req.header("origin") ?? originFromReferer(req.header("referer"))
  if (!origin || !allowed.includes(origin)) {
    return next(new AppError(403, "CSRF_REJECTED", "This request was blocked because its origin could not be verified."))
  }

  const cookieToken = readCsrfCookie(req.header("cookie"))
  const headerToken = req.header(CSRF_HEADER)
  if (!cookieToken || !headerToken || !safeEqual(cookieToken, headerToken)) {
    return next(new AppError(403, "CSRF_REJECTED", "This request was blocked because the CSRF token was missing or invalid."))
  }
  next()
}
