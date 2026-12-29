import type { Request } from "express"

import { query } from "../../database/pool.js"
import { sha256 } from "../../shared/hash.js"
import { clientIp } from "../../shared/request-meta.js"

export async function bindPlatformSession(input: {
  authUserId: string
  accessToken: string
  refreshToken: string | null
  req: Request
  expiresAt?: Date
}) {
  const expires = input.expiresAt ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
  await query(
    `insert into public.platform_sessions (auth_user_id, access_token_hash, refresh_token_hash, user_agent, ip_address, expires_at)
     values ($1,$2,$3,$4,$5,$6)
     on conflict (access_token_hash) do update
       set refresh_token_hash = excluded.refresh_token_hash,
           last_seen_at = now(),
           revoked_at = null,
           expires_at = excluded.expires_at`,
    [
      input.authUserId,
      sha256(input.accessToken),
      input.refreshToken ? sha256(input.refreshToken) : null,
      input.req.header("user-agent")?.slice(0, 240) ?? null,
      clientIp(input.req),
      expires.toISOString(),
    ]
  )
}

export async function rotatePlatformSession(input: {
  oldRefreshToken: string | null
  oldAccessToken: string | null
  authUserId: string
  accessToken: string
  refreshToken: string | null
  req: Request
}) {
  if (input.oldAccessToken) {
    await query(
      "update public.platform_sessions set revoked_at = now() where access_token_hash = $1 and revoked_at is null",
      [sha256(input.oldAccessToken)]
    )
  }
  if (input.oldRefreshToken) {
    await query(
      "update public.platform_sessions set revoked_at = now() where refresh_token_hash = $1 and revoked_at is null",
      [sha256(input.oldRefreshToken)]
    )
  }
  await bindPlatformSession({
    authUserId: input.authUserId,
    accessToken: input.accessToken,
    refreshToken: input.refreshToken,
    req: input.req,
  })
}

export async function assertPlatformSession(accessToken: string, authUserId: string, req: Request) {
  const hash = sha256(accessToken)
  const row = await query<{ id: string; revoked_at: Date | null; expires_at: Date }>(
    "select id, revoked_at, expires_at from public.platform_sessions where access_token_hash = $1",
    [hash]
  )
  if (!row.rowCount) {
    await bindPlatformSession({ authUserId, accessToken, refreshToken: null, req })
    return true
  }
  if (row.rows[0].revoked_at || new Date(row.rows[0].expires_at).getTime() < Date.now()) return false
  await query("update public.platform_sessions set last_seen_at = now() where id = $1", [row.rows[0].id])
  return true
}

export async function revokeCurrentSession(accessToken: string | undefined) {
  if (!accessToken) return
  await query(
    "update public.platform_sessions set revoked_at = now() where access_token_hash = $1 and revoked_at is null",
    [sha256(accessToken)]
  )
}

export async function revokeOtherSessions(authUserId: string, accessToken: string | undefined) {
  await query(
    `update public.platform_sessions
     set revoked_at = now()
     where auth_user_id = $1 and revoked_at is null
       and ($2::text is null or access_token_hash <> $2)`,
    [authUserId, accessToken ? sha256(accessToken) : null]
  )
}

export async function revokeAllPlatformSessions(authUserId: string) {
  await query(
    "update public.platform_sessions set revoked_at = now() where auth_user_id = $1 and revoked_at is null",
    [authUserId]
  )
}

export async function listPlatformSessions(authUserId: string, currentAccess: string | undefined) {
  const rows = await query(
    `select id, user_agent, ip_address, created_at, last_seen_at, expires_at, revoked_at, access_token_hash
     from public.platform_sessions
     where auth_user_id = $1
     order by last_seen_at desc
     limit 50`,
    [authUserId]
  )
  const currentHash = currentAccess ? sha256(currentAccess) : null
  return rows.rows.map((row) => ({
    id: row.id,
    userAgent: row.user_agent,
    ipAddress: row.ip_address,
    createdAt: new Date(row.created_at).toISOString(),
    lastSeenAt: new Date(row.last_seen_at).toISOString(),
    expiresAt: new Date(row.expires_at).toISOString(),
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    current: currentHash === row.access_token_hash,
  }))
}

export async function findAppSessionByRefresh(refreshToken: string) {
  const rows = await query<{ auth_user_id: string; token_hash: string }>(
    `select auth_user_id, token_hash from public.app_sessions
     where refresh_token_hash = $1 and revoked_at is null and expires_at > now()`,
    [sha256(refreshToken)]
  )
  return rows.rows[0] ?? null
}
