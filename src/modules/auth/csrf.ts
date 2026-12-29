import { randomBytes } from "node:crypto"
import type { Response } from "express"

import { cookieFlags, readCookie } from "./cookies.js"

export const CSRF_COOKIE = "dit.csrf"
export const CSRF_HEADER = "x-csrf-token"

export function issueCsrfToken() {
  return randomBytes(32).toString("hex")
}

export function setCsrfCookie(res: Response, token: string) {
  res.cookie(CSRF_COOKIE, token, {
    httpOnly: false,
    ...cookieFlags(),
    maxAge: 12 * 60 * 60 * 1000,
  })
}

export function readCsrfCookie(header: string | undefined) {
  return readCookie(header, CSRF_COOKIE)
}
