import { createHash, randomBytes } from "node:crypto"

import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { AppError, notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import type { Role } from "./permissions.js"
import { loadCapabilities, requireCapability, requireSession } from "./session.js"
import { consumeCode, issueCode } from "./challenges.js"
import { createAppSession, createAuthUser, refreshAppSession, refreshSession, revokeAppSessions, setAuthPassword, signInWithPassword, signOut, userFromAccessToken } from "./supabase-auth.js"
import { subscribeMailchimp } from "../integrations/outbound.js"
import { accountUpdateTemplate, welcomeVerificationTemplate } from "../mail/templates.js"
import { notifyClientAccount } from "../notifications/events.js"
import { notify } from "../notifications/notify.js"
import { clearAuthCookies, readCookie, REFRESH_COOKIE, setAuthCookies } from "./cookies.js"
import { issueCsrfToken, readCsrfCookie, setCsrfCookie } from "./csrf.js"
import { assertLoginAllowed, recordLoginFailure, recordLoginSuccess } from "./lockout.js"
import { bindPlatformSession, listPlatformSessions, revokeAllPlatformSessions, revokeCurrentSession, revokeOtherSessions, rotatePlatformSession } from "./platform-sessions.js"
import { staffHasAllSites } from "./session.js"
import { clientIp } from "../../shared/request-meta.js"

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.")
const passwordSchema = z.string().min(8, "Use at least 8 characters.").max(128, "Use at most 128 characters.")
const mobileSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^(?:\+?61|0)4\d{8}$/, "Enter an Australian mobile number."))

async function siteIdsForStaff(role: string, staffId: string) {
  if (await staffHasAllSites(role)) {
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
        email,
        emailVerified: true,
        active: true,
        capabilities: await loadCapabilities(user.role),
      },
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
    }
  }
  const client = await query(
    "select id, first_name, last_name, home_site_id, claimed_at, active, email_verified_at from public.clients where lower(email) = $1 and deleted_at is null",
    [email]
  )
  if (!client.rowCount) throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
  const row = client.rows[0]
  if (!row.active) throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled. Recover it with an email code.")
  return {
    session: {
      userId: row.id,
      role: "client",
      displayName: `${row.first_name} ${row.last_name}`,
      siteIds: [row.home_site_id],
      activeSiteId: row.home_site_id,
      impersonatingClientId: null,
      email,
      emailVerified: Boolean(row.email_verified_at),
      active: row.active,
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
    const site = await query("select id from public.sites where id = $1 and deleted_at is null", [data.homeSiteId])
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
    void subscribeMailchimp(data.email, data.firstName, data.lastName)
    const issued = await issueCode(data.email, "verify_email", {
      failIfUndelivered: false,
      template: (code) => welcomeVerificationTemplate(`${data.firstName} ${data.lastName}`, code),
    })
    await notify({
      recipientKind: "client",
      recipientId: created.rows[0].id,
      email: data.email,
      type: "account.welcome",
      category: "account",
      title: "Verify your Dogs in Town email",
      body: "Enter the verification code we sent to your email before booking or purchasing.",
      href: "/register/verify",
      idempotencyKey: `account.welcome:${created.rows[0].id}`,
      template: accountUpdateTemplate("Verify your email before booking or purchasing."),
      skipEmail: true,
    })
    const payload = await buildAuthPayload(data.email, data.password)
    setAuthCookies(res, payload.accessToken, payload.refreshToken)
    await bindPlatformSession({ authUserId, accessToken: payload.accessToken, refreshToken: payload.refreshToken, req })
    await recordAudit(
      {
        userId: created.rows[0].id,
        authUserId,
        role: "client",
        displayName: `${data.firstName} ${data.lastName}`,
        siteIds: [data.homeSiteId],
        activeSiteId: data.homeSiteId,
        impersonatingClientId: null,
        email: data.email,
        emailVerified: false,
        active: true,
      },
      { action: "auth.register", entityType: "client", entityId: created.rows[0].id, summary: "Customer registered and email verification was requested." }
    )
    ok(res, { session: payload.session, emailQueued: issued.accepted }, 201)
  } catch (error) {
    next(error)
  }
})

authRouter.get("/csrf", (req, res) => {
  const existing = readCsrfCookie(req.header("cookie"))
  const token = existing ?? issueCsrfToken()
  if (!existing) setCsrfCookie(res, token)
  ok(res, { csrfToken: token })
})

authRouter.post("/login", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ email: emailSchema, password: z.string().min(1, "Enter your password.") }), req.body)
    const ip = clientIp(req)
    await assertLoginAllowed(data.email, ip)
    let payload
    try {
      payload = await buildAuthPayload(data.email, data.password)
    } catch (error) {
      if (error instanceof AppError && error.status === 401) {
        await recordLoginFailure(data.email, ip, "invalid_credentials")
        throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.")
      }
      throw error
    }
    await recordLoginSuccess(data.email, ip)
    setAuthCookies(res, payload.accessToken, payload.refreshToken)
    const user = await userFromAccessToken(payload.accessToken)
    if (user) await bindPlatformSession({ authUserId: user.id, accessToken: payload.accessToken, refreshToken: payload.refreshToken, req })
    if (user) {
      await recordAudit(
        {
          userId: payload.session.userId,
          authUserId: user.id,
          role: payload.session.role,
          displayName: payload.session.displayName,
          siteIds: payload.session.siteIds,
          activeSiteId: payload.session.activeSiteId,
          impersonatingClientId: null,
          email: data.email,
          emailVerified: payload.session.emailVerified,
          active: true,
        },
        { action: "auth.login", entityType: payload.session.role === "client" ? "client" : "staff", entityId: payload.session.userId, summary: "Signed in with a password." }
      )
    }
    ok(res, { session: payload.session })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/refresh", async (req, res, next) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === "string" && req.body.refreshToken
      ? req.body.refreshToken
      : readCookie(req.header("cookie"), REFRESH_COOKIE)
    if (!refreshToken) throw new AppError(401, "UNAUTHENTICATED", "Sign in to continue.")
    const previousAccess = readCookie(req.header("cookie"), "dit.access")
    let accessToken: string
    let nextRefresh: string
    let authUserId: string
    if (refreshToken.startsWith("app.")) {
      const rotated = refreshToken.startsWith("app.r.")
        ? await refreshAppSession(refreshToken)
        : await refreshAppSessionFromLegacy(refreshToken)
      accessToken = rotated.accessToken
      nextRefresh = rotated.refreshToken
      authUserId = rotated.authUserId
    } else {
      const tokens = await refreshSession(refreshToken)
      const user = await userFromAccessToken(tokens.access_token)
      if (!user) throw new AppError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.")
      accessToken = tokens.access_token
      nextRefresh = tokens.refresh_token
      authUserId = user.id
    }
    const staff = await query<{ active: boolean }>("select active from public.staff_users where auth_user_id = $1 and deleted_at is null", [authUserId])
    if (staff.rowCount && !staff.rows[0].active) throw new AppError(401, "ACCOUNT_DISABLED", "This account has been disabled.")
    const client = await query<{ active: boolean }>("select active from public.clients where auth_user_id = $1 and deleted_at is null", [authUserId])
    if (client.rowCount && !client.rows[0].active) throw new AppError(401, "ACCOUNT_DISABLED", "This account has been disabled.")
    setAuthCookies(res, accessToken, nextRefresh)
    await rotatePlatformSession({
      oldRefreshToken: refreshToken,
      oldAccessToken: previousAccess,
      authUserId,
      accessToken,
      refreshToken: nextRefresh,
      req,
    })
    ok(res, { refreshed: true })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/logout", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    if (req.accessToken) await signOut(req.accessToken, "local")
    await revokeCurrentSession(req.accessToken)
    clearAuthCookies(res)
    await recordAudit(session, { action: "auth.logout", entityType: session.role === "client" ? "client" : "staff", entityId: session.userId, summary: "Signed out the current session." })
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
      email: session.email,
      emailVerified: session.emailVerified,
      active: session.active,
      capabilities: session.role === "client" ? [] : await loadCapabilities(session.role),
    })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/email-code/request", async (req, res, next) => {
  try {
    const { email } = parseInput(z.object({ email: emailSchema }), req.body)
    const staff = await query("select id from public.staff_users where lower(email) = $1 and active", [email])
    const client = await query("select id, auth_user_id, active from public.clients where lower(email) = $1 and deleted_at is null", [email])
    if (staff.rowCount || (client.rowCount && client.rows[0].auth_user_id && client.rows[0].active)) {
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
    const issued = await createAppSession(authUserId)
    const accessToken = issued.accessToken
    const refreshToken = issued.refreshToken
    const staffUser = await query<{ id: string; name: string; role: string; active: boolean }>(
      "select id, name, role, active from public.staff_users where auth_user_id = $1",
      [authUserId]
    )
    if (staffUser.rowCount) {
      if (!staffUser.rows[0].active) throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.")
      const siteIds = await siteIdsForStaff(staffUser.rows[0].role, staffUser.rows[0].id)
      setAuthCookies(res, accessToken, refreshToken)
      await bindPlatformSession({ authUserId, accessToken, refreshToken, req })
      ok(res, {
        session: {
          userId: staffUser.rows[0].id,
          role: staffUser.rows[0].role,
          displayName: staffUser.rows[0].name,
          siteIds,
          activeSiteId: siteIds[0] ?? null,
          impersonatingClientId: null,
          email: data.email,
          emailVerified: true,
          active: true,
          capabilities: await loadCapabilities(staffUser.rows[0].role),
        },
      })
      return
    }
    const profile = await query("select id, first_name, last_name, home_site_id, active, email_verified_at from public.clients where auth_user_id = $1", [authUserId])
    if (!profile.rowCount || !profile.rows[0].active) throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled. Recover it with an email code.")
    await query("update public.clients set email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1", [profile.rows[0].id])
    setAuthCookies(res, accessToken, refreshToken)
    await bindPlatformSession({ authUserId, accessToken, refreshToken, req })
    ok(res, {
      session: {
        userId: profile.rows[0].id,
        role: "client",
        displayName: `${profile.rows[0].first_name} ${profile.rows[0].last_name}`,
        siteIds: [profile.rows[0].home_site_id],
        activeSiteId: profile.rows[0].home_site_id,
        impersonatingClientId: null,
        email: data.email,
        emailVerified: true,
        active: true,
      },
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
    await query("update public.clients set auth_user_id = $2, claimed_at = now(), email_verified_at = now(), active = true, updated_at = now() where id = $1", [
      client.rows[0].id,
      authUserId,
    ])
    const payload = await buildAuthPayload(data.email, data.password)
    setAuthCookies(res, payload.accessToken, payload.refreshToken)
    const user = await userFromAccessToken(payload.accessToken)
    if (user) await bindPlatformSession({ authUserId: user.id, accessToken: payload.accessToken, refreshToken: payload.refreshToken, req })
    ok(res, { session: payload.session })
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
    await revokeAppSessions(authUserId)
    await revokeAllPlatformSessions(authUserId)
    const clientRow = await query<{ id: string }>("select id from public.clients where auth_user_id = $1", [authUserId])
    const staffRow = await query<{ id: string; role: string }>("select id, role from public.staff_users where auth_user_id = $1", [authUserId])
    if (clientRow.rowCount || staffRow.rowCount) {
      await recordAudit(
        {
          userId: clientRow.rows[0]?.id ?? staffRow.rows[0].id,
          authUserId,
          role: clientRow.rowCount ? "client" : (staffRow.rows[0].role as Role),
          displayName: data.email,
          siteIds: [],
          activeSiteId: null,
          impersonatingClientId: null,
          email: data.email,
          emailVerified: true,
          active: true,
        },
        { action: "auth.password_reset", entityType: clientRow.rowCount ? "client" : "staff", entityId: clientRow.rows[0]?.id ?? staffRow.rows[0].id, summary: "Password reset completed and sessions were revoked." }
      )
    }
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
    await revokeAppSessions(session.authUserId)
    await revokeAllPlatformSessions(session.authUserId)
    if (req.accessToken) await signOut(req.accessToken, "global")
    clearAuthCookies(res)
    await recordAudit(session, { action: "auth.password_change", entityType: session.role === "client" ? "client" : "staff", entityId: session.userId, summary: "Password changed and all sessions were revoked." })
    if (session.role === "client") {
      await notifyClientAccount(session.userId, "Your Dogs in Town password was changed. Sign in again with the new password.", `account.password:${session.userId}:${Date.now()}`)
    }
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

authRouter.post("/verify-email/request", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    if (session.role !== "client") throw new AppError(403, "FORBIDDEN", "Only customer accounts use email verification.")
    if (session.emailVerified) {
      ok(res, { alreadyVerified: true, emailQueued: false })
      return
    }
    const issued = await issueCode(session.email, "verify_email", {
      failIfUndelivered: false,
      template: (code) => welcomeVerificationTemplate(session.displayName, code),
    })
    ok(res, { alreadyVerified: false, emailQueued: issued.accepted })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/verify-email", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    if (session.role !== "client") throw new AppError(403, "FORBIDDEN", "Only customer accounts use email verification.")
    const data = parseInput(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body)
    await consumeCode(session.email, "verify_email", data.code)
    await query("update public.clients set email_verified_at = now(), updated_at = now() where id = $1", [session.userId])
    await notifyClientAccount(session.userId, "Your email address is verified. You can now book and purchase.", `account.verified:${session.userId}`)
    await recordAudit(session, { action: "auth.verify_email", entityType: "client", entityId: session.userId, summary: "Customer email verified." })
    ok(res, { emailVerified: true })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/recover/request", async (req, res, next) => {
  try {
    const { email } = parseInput(z.object({ email: emailSchema }), req.body)
    const client = await query("select id, auth_user_id, active from public.clients where lower(email) = $1 and deleted_at is null", [email])
    if (client.rowCount && client.rows[0].auth_user_id && !client.rows[0].active) {
      await issueCode(email, "reactivate")
    }
    ok(res, { devCode: null })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/recover", async (req, res, next) => {
  try {
    const data = parseInput(z.object({ email: emailSchema, code: z.string().regex(/^\d{6}$/) }), req.body)
    await consumeCode(data.email, "reactivate", data.code)
    const client = await query<{ id: string; auth_user_id: string | null }>(
      "select id, auth_user_id from public.clients where lower(email) = $1 and deleted_at is null",
      [data.email]
    )
    if (!client.rowCount || !client.rows[0].auth_user_id) throw new AppError(400, "INVALID_CODE", "That recovery code is no longer valid.")
    await query("update public.clients set active = true, email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1", [client.rows[0].id])
    await notifyClientAccount(client.rows[0].id, "Your Dogs in Town account has been reactivated. Sign in to continue.", `account.reactivated:${client.rows[0].id}:${Date.now()}`)
    await recordAudit(
      {
        userId: client.rows[0].id,
        authUserId: client.rows[0].auth_user_id,
        role: "client",
        displayName: data.email,
        siteIds: [],
        activeSiteId: null,
        impersonatingClientId: null,
        email: data.email,
        emailVerified: true,
        active: true,
      },
      { action: "auth.recover", entityType: "client", entityId: client.rows[0].id, summary: "Customer account recovered." }
    )
    ok(res, { recovered: true, email: data.email })
  } catch (error) {
    next(error)
  }
})

authRouter.post("/staff-invite/accept", async (req, res, next) => {
  try {
    const data = parseInput(
      z.object({
        token: z.string().min(20),
        password: passwordSchema,
        confirmPassword: z.string(),
      }).refine((value) => value.password === value.confirmPassword, { message: "Passwords don't match." }),
      req.body
    )
    const tokenHash = createHash("sha256").update(data.token).digest("hex")
    const invite = await query<{ id: string; staff_id: string; expires_at: Date; accepted_at: Date | null }>(
      "select id, staff_id, expires_at, accepted_at from public.staff_invites where token_hash = $1",
      [tokenHash]
    )
    if (!invite.rowCount || invite.rows[0].accepted_at) {
      throw new AppError(400, "INVALID_INVITE", "This invite is no longer valid.")
    }
    if (new Date(invite.rows[0].expires_at).getTime() < Date.now()) {
      throw new AppError(400, "INVITE_EXPIRED", "This invite has expired. Ask an admin to send a new one.")
    }
    const staff = await query<{ id: string; email: string; active: boolean }>(
      "select id, email, active from public.staff_users where id = $1 and deleted_at is null",
      [invite.rows[0].staff_id]
    )
    if (!staff.rowCount || !staff.rows[0].active) throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.")
    const authUserId = await createAuthUser(staff.rows[0].email, data.password)
    await query("update public.staff_users set auth_user_id = $2, updated_at = now() where id = $1", [staff.rows[0].id, authUserId])
    await query("update public.staff_invites set accepted_at = now() where id = $1", [invite.rows[0].id])
    const payload = await buildAuthPayload(staff.rows[0].email, data.password)
    setAuthCookies(res, payload.accessToken, payload.refreshToken)
    await bindPlatformSession({ authUserId, accessToken: payload.accessToken, refreshToken: payload.refreshToken, req })
    await recordAudit(
      {
        userId: staff.rows[0].id,
        authUserId,
        role: payload.session.role,
        displayName: payload.session.displayName,
        siteIds: payload.session.siteIds,
        activeSiteId: payload.session.activeSiteId,
        impersonatingClientId: null,
        email: staff.rows[0].email,
        emailVerified: true,
        active: true,
      },
      { action: "auth.staff_invite_accept", entityType: "staff", entityId: staff.rows[0].id, summary: "Staff invite accepted." }
    )
    ok(res, { session: payload.session })
  } catch (error) {
    next(error)
  }
})

authRouter.get("/sessions", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    ok(res, await listPlatformSessions(session.authUserId, req.accessToken))
  } catch (error) {
    next(error)
  }
})

authRouter.post("/sessions/revoke-others", requireAuth, async (req, res, next) => {
  try {
    const session = requireSession(req)
    await revokeOtherSessions(session.authUserId, req.accessToken)
    await recordAudit(session, { action: "security.revoke_others", entityType: session.role === "client" ? "client" : "staff", entityId: session.userId, summary: "Signed out other devices." })
    ok(res, { revoked: true })
  } catch (error) {
    next(error)
  }
})

async function refreshAppSessionFromLegacy(refreshToken: string) {
  const crypto = await import("node:crypto")
  const tokenHash = crypto.createHash("sha256").update(refreshToken).digest("hex")
  const current = await query<{ auth_user_id: string }>(
    "select auth_user_id from public.app_sessions where token_hash = $1 and expires_at > now()",
    [tokenHash]
  )
  if (!current.rowCount) throw new AppError(401, "UNAUTHENTICATED", "Your session has expired. Sign in again.")
  await query("update public.app_sessions set expires_at = now(), revoked_at = now() where token_hash = $1", [tokenHash])
  const next = await createAppSession(current.rows[0].auth_user_id)
  return { ...next, authUserId: current.rows[0].auth_user_id }
}

export function createInviteToken() {
  return randomBytes(32).toString("hex")
}

export function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}
