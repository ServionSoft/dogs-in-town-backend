import type { Request } from "express"

import { query } from "../../database/pool.js"
import { AppError, forbidden, unauthorized } from "../../shared/errors.js"
import { ROLE_CAPABILITIES, type Capability, type Role } from "./permissions.js"

export type Session = {
  userId: string
  authUserId: string
  role: Role
  displayName: string
  siteIds: string[]
  activeSiteId: string | null
  impersonatingClientId: string | null
  email: string
  emailVerified: boolean
  active: boolean
}

declare global {
  namespace Express {
    interface Request {
      session?: Session
      accessToken?: string
    }
  }
}

export async function loadCapabilities(role: Exclude<Role, "client">) {
  const rows = await query<{ capability: Capability }>(
    "select capability from public.role_capabilities where role = $1",
    [role]
  )
  if (rows.rowCount) return rows.rows.map((row) => row.capability)
  return ROLE_CAPABILITIES[role] ?? []
}

export async function hasCapability(session: Session, capability: Capability) {
  if (session.role === "client") return false
  const list = await loadCapabilities(session.role)
  return list.includes(capability)
}

export function requireSession(req: Request): Session {
  if (!req.session) unauthorized()
  return req.session
}

export async function requireCapability(req: Request, capability: Capability) {
  const session = requireSession(req)
  if (!(await hasCapability(session, capability))) forbidden()
  return session
}

export function accessibleSiteIds(session: Session) {
  if (session.role === "admin") return session.siteIds
  return session.siteIds
}

export function assertSiteAccess(session: Session, siteId: string) {
  if (session.role === "admin") return
  if (!session.siteIds.includes(siteId)) forbidden()
}

export async function staffHasAllSites(role: string) {
  if (role === "admin") return true
  const row = await query<{ all_sites: boolean }>(
    "select all_sites from public.platform_roles where slug = $1 and deleted_at is null",
    [role]
  )
  return Boolean(row.rows[0]?.all_sites)
}

export function effectiveClientId(session: Session) {
  if (session.impersonatingClientId) return session.impersonatingClientId
  if (session.role === "client") return session.userId
  forbidden("Sign in as a client to continue.")
}

export async function requireVerifiedClient(session: Session) {
  if (session.role !== "client" || session.impersonatingClientId) return
  const client = await query<{ active: boolean; email_verified_at: Date | null }>(
    "select active, email_verified_at from public.clients where id = $1 and deleted_at is null",
    [session.userId]
  )
  if (!client.rowCount || !client.rows[0].active) {
    throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.")
  }
  if (!client.rows[0].email_verified_at) {
    throw new AppError(403, "EMAIL_NOT_VERIFIED", "Verify your email before booking or purchasing.")
  }
}

export async function assertClientAccess(session: Session, clientId: string) {
  if (session.role === "client" || session.impersonatingClientId) {
    if (effectiveClientId(session) !== clientId) forbidden()
    return
  }
  if (!(await hasCapability(session, "clients.view"))) forbidden()
  const client = await query<{ home_site_id: string }>(
    "select home_site_id from public.clients where id = $1 and deleted_at is null",
    [clientId]
  )
  if (!client.rowCount) forbidden()
  assertSiteAccess(session, client.rows[0].home_site_id)
}
