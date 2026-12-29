import { env } from "../../config/env.js"
import { query, withTransaction } from "../../database/pool.js"
import { AppError } from "../../shared/errors.js"

type TokenResponse = {
  access_token: string
  refresh_token: string
  expires_in: number
  user: { id: string; email?: string }
}

async function authFetch(path: string, init: RequestInit) {
  const response = await fetch(`${env.supabaseUrl}${path}`, {
    ...init,
    headers: {
      apikey: env.supabasePublishableKey,
      Authorization: `Bearer ${env.supabasePublishableKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { response, body }
}

export async function createAuthUser(email: string, password: string) {
  return withTransaction(async (client) => {
    const existing = await client.query("select id from auth.users where email = $1", [email])
    if (existing.rowCount) {
      throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists. Sign in instead.")
    }
    const created = await client.query<{ id: string }>(
      `insert into auth.users (
         instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
         confirmation_token, email_change, email_change_token_new, recovery_token
       ) values (
         '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
         $1, crypt($2, gen_salt('bf')), now(),
         '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(),
         '', '', '', ''
       ) returning id`,
      [email, password]
    )
    const userId = created.rows[0].id
    await client.query(
      `insert into auth.identities (
         id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
       ) values (
         gen_random_uuid(), $1::uuid, jsonb_build_object('sub', $1::text, 'email', $2::text),
         'email', $1::text, now(), now(), now()
       )`,
      [userId, email]
    )
    return userId
  })
}

export async function setAuthPassword(authUserId: string, password: string) {
  await query("update auth.users set encrypted_password = crypt($2, gen_salt('bf')), updated_at = now() where id = $1", [
    authUserId,
    password,
  ])
}

export async function signInWithPassword(email: string, password: string): Promise<TokenResponse> {
  const { response, body } = await authFetch("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
  }
  return body as unknown as TokenResponse
}

export async function refreshSession(refreshToken: string): Promise<TokenResponse> {
  const { response, body } = await authFetch("/auth/v1/token?grant_type=refresh_token", {
    method: "POST",
    body: JSON.stringify({ refresh_token: refreshToken }),
  })
  if (!response.ok) {
    throw new AppError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.")
  }
  return body as unknown as TokenResponse
}

export async function userFromAccessToken(accessToken: string) {
  if (accessToken.startsWith("app.")) {
    const crypto = await import("node:crypto")
    const tokenHash = crypto.createHash("sha256").update(accessToken).digest("hex")
    const rows = await query<{ auth_user_id: string; email: string }>(
      `select s.auth_user_id, coalesce(c.email, st.email) as email
       from public.app_sessions s
       left join public.clients c on c.auth_user_id = s.auth_user_id
       left join public.staff_users st on st.auth_user_id = s.auth_user_id
       where s.token_hash = $1 and s.expires_at > now()`,
      [tokenHash]
    )
    if (!rows.rowCount) return null
    return { id: rows.rows[0].auth_user_id, email: rows.rows[0].email }
  }
  const response = await fetch(`${env.supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: env.supabasePublishableKey,
      Authorization: `Bearer ${accessToken}`,
    },
  })
  if (!response.ok) return null
  return (await response.json()) as { id: string; email?: string }
}

export async function createAppSession(authUserId: string) {
  const crypto = await import("node:crypto")
  const token = `app.${crypto.randomBytes(32).toString("hex")}`
  const refresh = `app.r.${crypto.randomBytes(32).toString("hex")}`
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex")
  const refreshHash = crypto.createHash("sha256").update(refresh).digest("hex")
  await query(
    `insert into public.app_sessions (auth_user_id, token_hash, refresh_token_hash, expires_at)
     values ($1,$2,$3, now() + interval '7 days')`,
    [authUserId, tokenHash, refreshHash]
  )
  return { accessToken: token, refreshToken: refresh }
}

export async function refreshAppSession(refreshToken: string) {
  const crypto = await import("node:crypto")
  const refreshHash = crypto.createHash("sha256").update(refreshToken).digest("hex")
  const current = await query<{ auth_user_id: string }>(
    `select auth_user_id from public.app_sessions
     where refresh_token_hash = $1 and expires_at > now() and revoked_at is null`,
    [refreshHash]
  )
  if (!current.rowCount) throw new AppError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.")
  await query("update public.app_sessions set expires_at = now(), revoked_at = now() where refresh_token_hash = $1", [refreshHash])
  const next = await createAppSession(current.rows[0].auth_user_id)
  return { ...next, authUserId: current.rows[0].auth_user_id }
}

export async function revokeAppSessions(authUserId: string) {
  await query(
    "update public.app_sessions set expires_at = now(), revoked_at = now() where auth_user_id = $1 and expires_at > now()",
    [authUserId]
  )
}

export async function signOut(accessToken: string, scope: "local" | "global" = "local") {
  if (accessToken.startsWith("app.")) {
    const crypto = await import("node:crypto")
    const tokenHash = crypto.createHash("sha256").update(accessToken).digest("hex")
    await query("update public.app_sessions set expires_at = now(), revoked_at = now() where token_hash = $1", [tokenHash])
    return
  }
  const path = scope === "global" ? "/auth/v1/logout?scope=global" : "/auth/v1/logout"
  await fetch(`${env.supabaseUrl}${path}`, {
    method: "POST",
    headers: {
      apikey: env.supabasePublishableKey,
      Authorization: `Bearer ${accessToken}`,
    },
  })
}
