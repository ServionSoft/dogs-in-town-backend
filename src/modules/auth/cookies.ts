import type { Response } from "express"

import { env, isProduction } from "../../config/env.js"

export const ACCESS_COOKIE = "dit.access"
export const REFRESH_COOKIE = "dit.refresh"

export function crossSiteCookieMode(origins = allowedOrigins()) {
  return origins.some((origin) => {
    try {
      const url = new URL(origin)
      return url.protocol === "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1"
    } catch {
      return false
    }
  })
}

export function cookieFlags() {
  const crossSite = crossSiteCookieMode()
  return {
    secure: isProduction || crossSite,
    sameSite: (crossSite ? "none" : "lax") as "none" | "lax",
    partitioned: crossSite,
    path: "/",
  }
}

function cookieBase() {
  return {
    httpOnly: true,
    ...cookieFlags(),
  }
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  res.cookie(ACCESS_COOKIE, accessToken, { ...cookieBase(), maxAge: 60 * 60 * 1000 })
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieBase(), maxAge: 30 * 24 * 60 * 60 * 1000 })
}

export function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE, cookieBase())
  res.clearCookie(REFRESH_COOKIE, cookieBase())
}

export function readCookie(header: string | undefined, name: string) {
  if (!header) return null
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=")
    if (key === name) return decodeURIComponent(rest.join("="))
  }
  return null
}

export function allowedOrigins() {
  return env.corsOrigin.split(",").map((value) => value.trim()).filter(Boolean)
}
