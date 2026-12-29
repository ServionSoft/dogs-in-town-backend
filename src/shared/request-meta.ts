import type { Request } from "express"

export function clientIp(req: Request) {
  const forwarded = req.header("x-forwarded-for")
  if (forwarded) return forwarded.split(",")[0]?.trim() || req.ip || null
  return req.ip ?? null
}

export function requestId(req: Request) {
  return typeof req.requestId === "string" ? req.requestId : null
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string
      csrfToken?: string
    }
  }
}
