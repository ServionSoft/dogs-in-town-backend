import type { NextFunction, Request, Response } from "express"

import { query } from "../database/pool.js"
import { ACCESS_COOKIE, readCookie } from "../modules/auth/cookies.js"
import { assertPlatformSession } from "../modules/auth/platform-sessions.js"
import { staffHasAllSites } from "../modules/auth/session.js"
import { userFromAccessToken } from "../modules/auth/supabase-auth.js"
import type { Role } from "../modules/auth/permissions.js"
import type { Session } from "../modules/auth/session.js"
import { unauthorized } from "../shared/errors.js"

async function sessionForAuthUser(authUserId: string, email: string, impersonatingClientId: string | null): Promise<Session | null> {
  const staff = await query<{
    id: string
    name: string
    role: Exclude<Role, "client">
    active: boolean
  }>("select id, name, role, active from public.staff_users where auth_user_id = $1 and deleted_at is null", [authUserId])

  if (staff.rowCount) {
    const user = staff.rows[0]
    if (!user.active) return null
    const allSites = await staffHasAllSites(user.role)
    const sites = await query<{ site_id: string }>(
      allSites
        ? "select id as site_id from public.sites where deleted_at is null order by name"
        : "select site_id from public.staff_site_assignments where staff_id = $1 order by site_id",
      allSites ? [] : [user.id]
    )
    const siteIds = sites.rows.map((row) => row.site_id)
    return {
      userId: user.id,
      authUserId,
      role: user.role,
      displayName: user.name,
      siteIds,
      activeSiteId: siteIds[0] ?? null,
      impersonatingClientId,
      email,
      emailVerified: true,
      active: user.active,
    }
  }

  const client = await query<{
    id: string
    first_name: string
    last_name: string
    home_site_id: string
    active: boolean
    email_verified_at: Date | null
  }>("select id, first_name, last_name, home_site_id, active, email_verified_at from public.clients where auth_user_id = $1 and deleted_at is null", [
    authUserId,
  ])
  if (!client.rowCount) return null
  const row = client.rows[0]
  if (!row.active) return null
  return {
    userId: row.id,
    authUserId,
    role: "client",
    displayName: `${row.first_name} ${row.last_name}`,
    siteIds: [row.home_site_id],
    activeSiteId: row.home_site_id,
    impersonatingClientId: null,
    email,
    emailVerified: Boolean(row.email_verified_at),
    active: row.active,
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.header("authorization")
    const bearer = header?.startsWith("Bearer ") ? header.slice(7) : null
    const cookieToken = readCookie(req.header("cookie"), ACCESS_COOKIE)
    const token = bearer ?? cookieToken
    if (!token) return next()
    const user = await userFromAccessToken(token)
    if (!user) return next()
    if (!(await assertPlatformSession(token, user.id, req))) return next()
    const impersonation = req.header("x-impersonate-client-id")
    let impersonating: string | null = null
    if (impersonation) {
      const active = await query(
        `select 1 from public.login_on_behalf_sessions s
         join public.staff_users st on st.id = s.staff_id
         where st.auth_user_id = $1 and s.client_id = $2 and s.ended_at is null`,
        [user.id, impersonation]
      )
      if (active.rowCount) impersonating = impersonation
    }
    const session = await sessionForAuthUser(user.id, user.email ?? "", impersonating)
    if (session) {
      const activeSite = req.header("x-active-site-id")
      if (activeSite && session.siteIds.includes(activeSite)) session.activeSiteId = activeSite
      req.session = session
      req.accessToken = token
    }
    next()
  } catch (error) {
    next(error)
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.session) return next(unauthorized())
  next()
}
