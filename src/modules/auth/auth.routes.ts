import { Router } from "express"
import bcrypt from "bcryptjs"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { requireCapability, requireSession } from "./session.js"
import { createAppSession, createAuthUser, refreshSession, setAuthPassword, signInWithPassword, signOut } from "./supabase-auth.js"

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.")
const passwordSchema = z.string().min(8, "Use at least 8 characters.").max(128, "Use at most 128 characters.")
const mobileSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^(?:\+?61|0)4\d{8}$/, "Enter an Australian mobile number."))

async function issueCode(email: string, purpose: string) {
  const code = String(Math.floor(100000 + Math.random() * 900000))
  const hash = await bcrypt.hash(code, 10)
  await query(
    `insert into public.auth_challenges (email, purpose, code_hash, expires_at)
     values ($1,$2,$3, now() + interval '15 minutes')`,
    [email, purpose, hash]
  )
  return code
}

async function consumeCode(email: string, purpose: string, code: string) {
  const rows = await query<{ id: string; code_hash: string; expires_at: Date }>(
    `select id, code_hash, expires_at from public.auth_challenges
     where email = $1 and purpose = $2 and consumed_at is null
     order by created_at desc limit 1`,
    [email, purpose]
  )
  const challenge = rows.rows[0]
  if (!challenge) throw new AppError(400, "INVALID_CODE", "That code isn't right. Check it and try again.")
  if (new Date(challenge.expires_at).getTime() < Date.now()) {
    throw new AppError(400, "CODE_EXPIRED", "That code has expired. Request a new one.")
  }
  const matches = await bcrypt.compare(code, challenge.code_hash)
  if (!matches) throw new AppError(400, "INVALID_CODE", "That code isn't right. Check it and try again.")
  await query("update public.auth_challenges set consumed_at = now() where id = $1", [challenge.id])
}

async function siteIdsForStaff(role: string, staffId: string) {
  if (role === "admin") {
    const sites = await query<{ id: string }>("select id from public.sites where deleted_at is null order by name")
    return sites.rows.map((row) => row.id)
  }
  const sites = await query<{ site_id: string }>(
    "select site_id from public.staff_site_assignments where staff_id = $1 order by site_id",
    [staffId]
  )
  return sites.rows.map((row) => row.site_id)
}

async function buildAuthPayload(email: string, password: string, activeSiteId?: string | null) {
  const tokens = await signInWithPassword(email, password)
  const staff = await query("select id, name, role, active from public.staff_users where lower(email) = $1 and deleted_at is null", [email])
  if (staff.rowCount) {
    const user = staff.rows[0]
    if (!user.active) throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.")
    const siteIds = await siteIdsForStaff(user.role, user.id)
    return {
      session: {
        userId: user.id,
        role: user.role,
        displayName: user.name,
        siteIds,
        activeSiteId: activeSiteId && siteIds.includes(activeSiteId) ? activeSiteId : siteIds[0] ?? null,
        impersonatingClientId: null,
      },
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
    }
  }
  const client = await query(
    "select id, first_name, last_name, home_site_id, claimed_at from public.clients where lower(email) = $1 and deleted_at is null",
    [email]
  )
  if (!client.rowCount) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
  const row = client.rows[0]
  return {
    session: {
      userId: row.id,
      role: "client",
      displayName: `${row.first_name} ${row.last_name}`,
      siteIds: [row.home_site_id],
      activeSiteId: row.home_site_id,
      impersonatingClientId: null,
    },
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
  }
}

export const authRouter = Router()

authRouter.post("/register", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        firstName: z.string().trim().min(1).max(60),
        lastName: z.string().trim().min(1).max(60),
        email: emailSchema,
        phone: mobileSchema,
        homeSiteId: z.string().min(1),
        password: passwordSchema,
        confirmPassword: z.string(),
      }).refine((value) => value.password === value.confirmPassword, { message: "Passwords don't match.", path: ["confirmPassword"] }),
      req.body
    )
    const site = await query("select id from public.sites where id = $1", [data.homeSiteId])
    if (!site.rowCount) validation("Choose a valid location.")
    const existingClient = await query("select id, claimed_at, auth_user_id from public.clients where lower(email) = $1", [data.email])
    if (existingClient.rowCount && !existingClient.rows[0].claimed_at) {
      throw new AppError(409, "EXISTING_CLIENT", "This email is already on file from a previous visit. Claim your account instead of creating a new one.")
    }
    if (existingClient.rowCount) throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists. Sign in instead.")
    const staff = await query("select id from public.staff_users where lower(email) = $1", [data.email])
    if (staff.rowCount) throw new AppError(409, "EMAIL_IN_USE", "An account with this email already exists. Sign in instead.")
    const authUserId = await createAuthUser(data.email, data.password)
    const created = await query<{ id: string }>(
      `insert into public.clients (auth_user_id, first_name, last_name, email, phone, home_site_id, claimed_at)
       values ($1,$2,$3,$4,$5,$6, now()) returning id`,
      [authUserId, data.firstName, data.lastName, data.email, data.phone, data.homeSiteId]
    )
    await query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [created.rows[0].id])
    ok(res, await buildAuthPayload(data.email, data.password), 201)
  } catch (error) {
    next(error)
  }
})

authRouter.post("/login", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ email: emailSchema, password: z.string().min(1, "Enter your password.") }), req.body)
    const client = await query("select claimed_at, auth_user_id from public.clients where lower(email) = $1 and deleted_at is null", [data.email])
    if (client.rowCount && !client.rows[0].auth_user_id) {
      throw new AppError(409, "ACCOUNT_NOT_CLAIMED", "You're already a Dogs in Town client. Claim your online account to set a password.")
    }
    ok(res, await buildAuthPayload(data.email, data.password))
  } catch (error) {
    next(error)
  }
})

authRouter.post("/refresh", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ refreshToken: z.string().min(1) }), req.body)
    const tokens = await refreshSession(data.refreshToken)
    ok(res, { accessToken: tokens.access_token, refreshToken: tokens.refresh_token })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/logout", requireAuth, async (req, res, next) => {
  try {
    if (req.accessToken) await signOut(req.accessToken)
    ok(res, { signedOut: true })
  } catch (error) {
    next(error)
  }
})

authRouter.get("/session", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    ok(res, {
      userId: session.userId,
      role: session.role,
      displayName: session.displayName,
      siteIds: session.siteIds,
      activeSiteId: session.activeSiteId,
      impersonatingClientId: session.impersonatingClientId,
    })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/email-code/request", async (req, res, next) => {
  try {
    const { email } = parseInput(z.object({ email: emailSchema }), req.body)
    const staff = await query("select id from public.staff_users where lower(email) = $1 and active", [email])
    const client = await query("select id, auth_user_id from public.clients where lower(email) = $1 and deleted_at is null", [email])
    if (staff.rowCount || (client.rowCount && client.rows[0].auth_user_id)) {
      await issueCode(email, "sign_in")
    }
    ok(res, { devCode: null })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/email-code/verify", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }), req.body)
    await consumeCode(data.email, "sign_in", data.code)
    const client = await query<{ auth_user_id: string }>("select auth_user_id from public.clients where lower(email) = $1", [data.email])
    const staff = await query<{ auth_user_id: string }>("select auth_user_id from public.staff_users where lower(email) = $1", [data.email])
    const authUserId = client.rows[0]?.auth_user_id ?? staff.rows[0]?.auth_user_id
    if (!authUserId) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
    const accessToken = await createAppSession(authUserId)
    const staffUser = await query<{ id: string; name: string; role: string; active: boolean }>(
      "select id, name, role, active from public.staff_users where auth_user_id = $1",
      [authUserId]
    )
    if (staffUser.rowCount) {
      const siteIds = await siteIdsForStaff(staffUser.rows[0].role, staffUser.rows[0].id)
      ok(res, {
        session: {
          userId: staffUser.rows[0].id,
          role: staffUser.rows[0].role,
          displayName: staffUser.rows[0].name,
          siteIds,
          activeSiteId: siteIds[0] ?? null,
          impersonatingClientId: null,
        },
        accessToken,
        refreshToken: accessToken,
      })
      return
    }
    const profile = await query("select id, first_name, last_name, home_site_id from public.clients where auth_user_id = $1", [authUserId])
    ok(res, {
      session: {
        userId: profile.rows[0].id,
        role: "client",
        displayName: `${profile.rows[0].first_name} ${profile.rows[0].last_name}`,
        siteIds: [profile.rows[0].home_site_id],
        activeSiteId: profile.rows[0].home_site_id,
        impersonatingClientId: null,
      },
      accessToken,
      refreshToken: accessToken,
    })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/claim/request", async (req, res, next) => {
  try {
    const { email } = parseInput(z.object({ email: emailSchema }), req.body)
    const client = await query("select id, claimed_at from public.clients where lower(email) = $1 and deleted_at is null", [email])
    if (!client.rowCount) throw new AppError(404, "NO_CLIENT_RECORD", "We couldn't find a client record for this email. Create a new account instead.")
    if (client.rows[0].claimed_at) throw new AppError(409, "ALREADY_CLAIMED", "This account is already set up. Sign in or reset your password.")
    await issueCode(email, "claim")
    ok(res, { devCode: null })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/claim", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        email: emailSchema,
        code: z.string().regex(/^\d{6}$/),
        password: passwordSchema,
        confirmPassword: z.string(),
      }).refine((value) => value.password === value.confirmPassword, { message: "Passwords don't match." }),
      req.body
    )
    await consumeCode(data.email, "claim", data.code)
    const client = await query<{ id: string }>("select id from public.clients where lower(email) = $1", [data.email])
    if (!client.rowCount) throw new AppError(404, "NO_CLIENT_RECORD", "We couldn't find a client record for this email.")
    const authUserId = await createAuthUser(data.email, data.password)
    await query("update public.clients set auth_user_id = $2, claimed_at = now(), updated_at = now() where id = $1", [
      client.rows[0].id,
      authUserId,
    ])
    ok(res, await buildAuthPayload(data.email, data.password))
  } catch (error) {
    next(error)
  }
})

authRouter.post("/password-reset/request", async (req, res, next) => {
  try {
    const { email } = parseInput(z.object({ email: emailSchema }), req.body)
    const client = await query("select auth_user_id from public.clients where lower(email) = $1", [email])
    const staff = await query("select auth_user_id from public.staff_users where lower(email) = $1", [email])
    if (client.rows[0]?.auth_user_id || staff.rows[0]?.auth_user_id) await issueCode(email, "reset")
    ok(res, { devCode: null })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/password-reset", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        email: emailSchema,
        code: z.string().regex(/^\d{6}$/),
        password: passwordSchema,
        confirmPassword: z.string(),
      }).refine((value) => value.password === value.confirmPassword, { message: "Passwords don't match." }),
      req.body
    )
    await consumeCode(data.email, "reset", data.code)
    const client = await query<{ auth_user_id: string }>("select auth_user_id from public.clients where lower(email) = $1", [data.email])
    const staff = await query<{ auth_user_id: string }>("select auth_user_id from public.staff_users where lower(email) = $1", [data.email])
    const authUserId = client.rows[0]?.auth_user_id ?? staff.rows[0]?.auth_user_id
    if (!authUserId) throw new AppError(400, "INVALID_CODE", "That reset link is no longer valid.")
    await setAuthPassword(authUserId, data.password)
    ok(res, { email: data.email })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/password", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const data = parseInput(
      z.object({
        currentPassword: z.string().min(1),
        password: passwordSchema,
        confirmPassword: z.string(),
      }).refine((value) => value.password === value.confirmPassword, { message: "Passwords don't match." }),
      req.body
    )
    await signInWithPassword(session.email, data.currentPassword)
    await setAuthPassword(session.authUserId, data.password)
    ok(res, { updated: true })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/login-on-behalf", requireAuth, async (req, res, next) => {
  try {
    const session = await requireCapability(req, "login_on_behalf")
    const data = parseInput(z.object({ clientId: z.string().uuid(), reason: z.string().trim().min(8).max(200) }), req.body)
    const client = await query<{ id: string; first_name: string; last_name: string; home_site_id: string }>(
      "select id, first_name, last_name, home_site_id from public.clients where id = $1 and deleted_at is null",
      [data.clientId]
    )
    if (!client.rowCount) notFound("Client")
    if (session.role !== "admin" && !session.siteIds.includes(client.rows[0].home_site_id)) {
      throw new AppError(403, "FORBIDDEN", "You do not have permission to do that.")
    }
    await query(
      "update public.login_on_behalf_sessions set ended_at = now() where staff_id = $1 and ended_at is null",
      [session.userId]
    )
    await query(
      "insert into public.login_on_behalf_sessions (staff_id, client_id, reason) values ($1,$2,$3)",
      [session.userId, data.clientId, data.reason]
    )
    await recordAudit(session, {
      action: "login_on_behalf.start",
      entityType: "client",
      entityId: data.clientId,
      summary: `Started acting on behalf of ${client.rows[0].first_name} ${client.rows[0].last_name}. Reason: ${data.reason}`,
    })
    ok(res, { clientName: `${client.rows[0].first_name} ${client.rows[0].last_name}`, clientId: data.clientId })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/login-on-behalf/end", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    const active = await query<{ client_id: string }>(
      "select client_id from public.login_on_behalf_sessions where staff_id = $1 and ended_at is null order by started_at desc limit 1",
      [session.userId]
    )
    if (!active.rowCount) throw new AppError(409, "NOT_IMPERSONATING", "You are not acting on behalf of a client.")
    await query("update public.login_on_behalf_sessions set ended_at = now() where staff_id = $1 and ended_at is null", [session.userId])
    await recordAudit(session, {
      action: "login_on_behalf.end",
      entityType: "client",
      entityId: active.rows[0].client_id,
      summary: "Ended Login On Behalf session",
    })
    ok(res, { clientId: active.rows[0].client_id })
  } catch (error) {
    next(error)
  }
})
