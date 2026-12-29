import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { env } from "../../config/env.js"
import { AppError, forbidden, notFound, pending, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { PROTECTED_ADMIN_CAPABILITIES, ROLE_CAPABILITIES } from "../auth/permissions.js"
import { createInviteToken, hashInviteToken } from "../auth/auth.routes.js"
import { assertKnownCapabilities, staffRoleExists } from "../auth/roles.js"
import { revokeAllPlatformSessions } from "../auth/platform-sessions.js"
import { assertClientAccess, assertSiteAccess, requireCapability, requireSession } from "../auth/session.js"
import { providerHealth } from "../integrations/health.js"
import { toPortalHealth } from "../integrations/health-map.js"
import { runScheduledJobs } from "../jobs/run-jobs.js"
import { staffInviteTemplate } from "../mail/templates.js"
import { notifyRefund } from "../notifications/events.js"
import { notifyExternalEmail } from "../notifications/notify.js"
import { revokeAppSessions } from "../auth/supabase-auth.js"
import { stripeConfigured, getStripe } from "../integrations/stripe.js"
import { getRules, listIntakeQuestions } from "../catalogue/catalogue.service.js"

export const adminRouter = Router()
adminRouter.use(requireAuth)

adminRouter.get("/staff", async (req, res, next) => {
  try {
    await requireCapability(req, "users.manage")
    const needle = typeof req.query.query === "string" && req.query.query.trim() ? `%${req.query.query.trim().toLowerCase()}%` : null
    const users = await query(
      `select s.*, coalesce(r.all_sites, s.role = 'admin') as all_sites
       from public.staff_users s
       left join public.platform_roles r on r.slug = s.role
       where s.deleted_at is null
         and ($1::text is null or lower(s.name) like $1 or lower(s.email) like $1 or lower(s.role) like $1)
       order by s.name`,
      [needle]
    )
    const sites = await query<{ staff_id: string; site_id: string }>("select staff_id, site_id from public.staff_site_assignments")
    const allSites = await query<{ id: string }>("select id from public.sites where deleted_at is null order by name")
    ok(res, users.rows.map((user) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      siteIds: user.all_sites ? allSites.rows.map((site) => site.id) : sites.rows.filter((row) => row.staff_id === user.id).map((row) => row.site_id),
      isSharedShopLogin: user.is_shared_shop_login,
      active: user.active,
    })))
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/roles", async (req, res, next) => {
  try {
    await requireCapability(req, "users.manage")
    const rows = await query<{ role: string; capability: string }>("select role, capability from public.role_capabilities")
    const roles = await query<{ slug: string }>("select slug from public.platform_roles where deleted_at is null order by slug")
    const matrix: Record<string, string[]> = {}
    for (const role of roles.rows) matrix[role.slug] = []
    for (const role of Object.keys(ROLE_CAPABILITIES)) matrix[role] = matrix[role] ?? []
    for (const row of rows.rows) {
      matrix[row.role] = [...(matrix[row.role] ?? []), row.capability]
    }
    ok(res, matrix)
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/integrations", async (req, res, next) => {
  try {
    await requireCapability(req, "integrations.view")
    const rows = await query("select * from public.integration_status order by name")
    const items = []
    for (const row of rows.rows) {
      const live = await providerHealth(row.provider)
      const failed = await query<{ n: number }>(
        `select count(*)::int as n from public.sync_exceptions
         where provider = $1 and status in ('failed','retrying') and received_at > now() - interval '24 hours'`,
        [row.provider]
      )
      items.push({
        provider: row.provider,
        name: row.name,
        purpose: row.purpose,
        health: toPortalHealth(live.health),
        lastSyncAt: row.last_sync_at,
        failedLast24h: failed.rows[0].n,
        isRequiredAtLaunch: row.is_required_at_launch,
      })
    }
    ok(res, items)
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/integrations/:provider", async (req, res, next) => {
  try {
    await requireCapability(req, "integrations.view")
    const row = await query("select * from public.integration_status where provider = $1", [req.params.provider])
    if (!row.rowCount) notFound("Integration")
    const live = await providerHealth(String(req.params.provider))
    const failed = await query<{ n: number }>(
      `select count(*)::int as n from public.sync_exceptions
       where provider = $1 and status in ('failed','retrying') and received_at > now() - interval '24 hours'`,
      [req.params.provider]
    )
    ok(res, {
      provider: row.rows[0].provider,
      name: row.rows[0].name,
      purpose: row.rows[0].purpose,
      health: toPortalHealth(live.health),
      lastSyncAt: row.rows[0].last_sync_at,
      failedLast24h: failed.rows[0].n,
      isRequiredAtLaunch: row.rows[0].is_required_at_launch,
      connection: [{ label: "Status", value: live.detail }],
    })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/sync-events", async (req, res, next) => {
  try {
    await requireCapability(req, "integrations.view")
    const page = Math.max(1, Number(req.query.page ?? 1))
    const provider = typeof req.query.provider === "string" ? req.query.provider : null
    const status = typeof req.query.status === "string" ? req.query.status : null
    const openOnly = req.query.open === "true"
    const rows = await query(
      `select * from public.sync_exceptions
       where ($1::text is null or provider = $1)
         and ($2::text is null or status = $2)
         and ($3::boolean is not true or status in ('failed','retrying'))
       order by received_at desc`,
      [provider, status, openOnly]
    )
    const items = rows.rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      externalEventId: row.external_event_id,
      eventType: row.event_type,
      status: row.status,
      receivedAt: new Date(row.received_at).toISOString(),
      processedAt: row.processed_at ? new Date(row.processed_at).toISOString() : null,
      retryCount: row.retry_count,
      errorSummary: row.error_summary,
      payload: row.payload,
      kind: row.provider === "lightspeed" ? "Unmatched POS payment" : row.provider === "xero" ? "Xero posting" : "Failed webhook",
    }))
    const start = (page - 1) * 25
    ok(res, { items: items.slice(start, start + 25), page, pageSize: 25, total: items.length })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/jobs/run", async (req, res, next) => {
  try {
    await requireCapability(req, "jobs.manage")
    await runScheduledJobs("manual")
    ok(res, { ran: true })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/sync-events/:id/resolve", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "integrations.view")
    const event = await query("select * from public.sync_exceptions where id = $1", [req.params.id])
    if (!event.rowCount) notFound("Sync event")
    await query(
      "update public.sync_exceptions set status = 'resolved', processed_at = now(), error_summary = coalesce(error_summary, 'Resolved by staff') where id = $1",
      [req.params.id]
    )
    await recordAudit(session, {
      action: "sync.resolve",
      entityType: "sync_event",
      entityId: String(req.params.id),
      summary: `Resolved ${event.rows[0].provider} sync exception.`,
    })
    ok(res, { id: req.params.id, status: "resolved" })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/sync-events/:id/retry", async (req, res, next) => {
  try {
    await requireCapability(req, "integrations.view")
    const event = await query("select * from public.sync_exceptions where id = $1", [req.params.id])
    if (!event.rowCount) notFound("Sync event")
    const live = await providerHealth(event.rows[0].provider)
    if (live.health !== "connected") pending("Sync retry stays pending until the provider is connected.")
    if (event.rows[0].provider === "xero" && event.rows[0].event_type === "invoice") {
      const payload = (event.rows[0].payload ?? {}) as { paymentId?: string; amountCents?: number; clientId?: string | null }
      if (payload.paymentId && typeof payload.amountCents === "number") {
        const { notifyPaymentSettled } = await import("../integrations/outbound.js")
        await notifyPaymentSettled({
          paymentId: payload.paymentId,
          amountCents: payload.amountCents,
          clientId: payload.clientId ?? null,
        })
      }
    }
    await query(
      "update public.sync_exceptions set status = 'retrying', retry_count = retry_count + 1, processed_at = now() where id = $1",
      [req.params.id]
    )
    ok(res, { id: req.params.id, status: "retrying" })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/audit/filters", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "audit.view")
    const logs = await query(
      `select distinct a.actor_id, coalesce(s.name, a.actor_id::text) as name, a.entity_type
       from public.audit_logs a
       left join public.staff_users s on s.id = a.actor_id
       where ($1::text = 'admin' or a.site_id is null or a.site_id = any($2))`,
      [session.role, session.siteIds]
    )
    const sites = await query("select id, name from public.sites order by name")
    const actors = new Map<string, string>()
    const entityTypes = new Set<string>()
    for (const row of logs.rows) {
      actors.set(row.actor_id, row.name)
      entityTypes.add(row.entity_type)
    }
    ok(res, {
      actors: [...actors].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      sites: sites.rows.filter((site) => session.role === "admin" || session.siteIds.includes(site.id)),
      entityTypes: [...entityTypes].sort(),
    })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/audit", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "audit.view")
    const page = Math.max(1, Number(req.query.page ?? 1))
    const all = req.query.all === "true"
    const rows = await query(
      `select a.*, coalesce(s.name, a.actor_id::text) as actor_name
       from public.audit_logs a
       left join public.staff_users s on s.id = a.actor_id
       where ($1::text = 'admin' or a.site_id is null or a.site_id = any($2))
         and ($3::text is null or a.action = $3)
         and ($4::uuid is null or a.actor_id = $4)
         and ($5::text is null or a.site_id = $5)
         and ($6::text is null or a.entity_type = $6)
         and ($7::date is null or (a.created_at at time zone 'Australia/Sydney')::date >= $7::date)
         and ($8::date is null or (a.created_at at time zone 'Australia/Sydney')::date <= $8::date)
         and ($9::text is null or a.summary ilike $9 or a.action ilike $9 or a.entity_id ilike $9)
       order by a.created_at desc
       limit $10 offset $11`,
      [
        session.role,
        session.siteIds,
        typeof req.query.action === "string" ? req.query.action : null,
        typeof req.query.actorId === "string" ? req.query.actorId : null,
        typeof req.query.siteId === "string" ? req.query.siteId : null,
        typeof req.query.entityType === "string" ? req.query.entityType : null,
        typeof req.query.from === "string" ? req.query.from : null,
        typeof req.query.to === "string" ? req.query.to : null,
        typeof req.query.query === "string" && req.query.query.trim() ? `%${req.query.query.trim()}%` : null,
        all ? 1000 : 25,
        all ? 0 : (page - 1) * 25,
      ]
    )
    const total = await query<{ n: number }>(
      `select count(*)::int as n
       from public.audit_logs a
       where ($1::text = 'admin' or a.site_id is null or a.site_id = any($2))
         and ($3::text is null or a.action = $3)
         and ($4::uuid is null or a.actor_id = $4)
         and ($5::text is null or a.site_id = $5)
         and ($6::text is null or a.entity_type = $6)
         and ($7::date is null or (a.created_at at time zone 'Australia/Sydney')::date >= $7::date)
         and ($8::date is null or (a.created_at at time zone 'Australia/Sydney')::date <= $8::date)
         and ($9::text is null or a.summary ilike $9 or a.action ilike $9 or a.entity_id ilike $9)`,
      [
        session.role,
        session.siteIds,
        typeof req.query.action === "string" ? req.query.action : null,
        typeof req.query.actorId === "string" ? req.query.actorId : null,
        typeof req.query.siteId === "string" ? req.query.siteId : null,
        typeof req.query.entityType === "string" ? req.query.entityType : null,
        typeof req.query.from === "string" ? req.query.from : null,
        typeof req.query.to === "string" ? req.query.to : null,
        typeof req.query.query === "string" && req.query.query.trim() ? `%${req.query.query.trim()}%` : null,
      ]
    )
    const items = rows.rows.map((row) => ({
      id: row.id,
      actorId: row.actor_id,
      actorRole: row.actor_role,
      actorName: row.actor_name,
      siteId: row.site_id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      summary: row.summary,
      metadata: row.metadata ?? null,
      createdAt: new Date(row.created_at).toISOString(),
    }))
    ok(res, { items, page: all ? 1 : page, pageSize: all ? items.length : 25, total: total.rows[0].n })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/approvals", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "approvals.decide")
    const sites = session.role === "admin" ? null : session.siteIds
    const status = typeof req.query.status === "string" ? req.query.status : null
    const rows = await query(
      `select a.*, c.first_name, c.last_name,
              m.pause_from, m.pause_to, p.code as pass_code, p.expires_at as pass_expires_at
       from public.approvals a
       join public.clients c on c.id = a.client_id
       left join public.memberships m on m.id = a.reference_id and a.type = 'membership_pause'
       left join public.package_passes p on p.id = a.reference_id and a.type = 'package_extension'
       where ($1::text[] is null or a.site_id = any($1))
         and ($2::text is null or a.status = $2)
       order by a.requested_at desc`,
      [sites, status]
    )
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      type: row.type,
      clientId: row.client_id,
      siteId: row.site_id,
      referenceId: row.reference_id,
      reason: row.reason,
      proofFileName: row.proof_file_name,
      status: row.status,
      requestedAt: new Date(row.requested_at).toISOString(),
      decidedBy: row.decided_by,
      decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
      clientName: `${row.first_name} ${row.last_name}`,
      pauseFrom: row.pause_from ? String(row.pause_from).slice(0, 10) : null,
      pauseTo: row.pause_to ? String(row.pause_to).slice(0, 10) : null,
      passCode: row.pass_code ?? null,
      passExpiresAt: row.pass_expires_at ? new Date(row.pass_expires_at).toISOString() : null,
    })))
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/forms", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    ok(res, await listIntakeQuestions())
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/rules", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    ok(res, await getRules())
  } catch (error) {
    next(error)
  }
})

adminRouter.patch("/staff/:id", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "users.manage")
    const data = parseInput(
      z.object({
        role: z.string().trim().min(2).max(40),
        siteIds: z.array(z.string()).min(1),
        active: z.boolean(),
      }),
      req.body
    )
    if (!(await staffRoleExists(data.role))) validation("Choose a valid staff role.")
    const user = await query("select id from public.staff_users where id = $1 and deleted_at is null", [req.params.id])
    if (!user.rowCount) notFound("Staff user")
    const previous = await query<{ auth_user_id: string | null; active: boolean }>(
      "select auth_user_id, active from public.staff_users where id = $1",
      [req.params.id]
    )
    await query("update public.staff_users set role=$2, active=$3, updated_at=now() where id=$1", [req.params.id, data.role, data.active])
    if (previous.rowCount && previous.rows[0].active && !data.active && previous.rows[0].auth_user_id) {
      await revokeAppSessions(previous.rows[0].auth_user_id)
      await revokeAllPlatformSessions(previous.rows[0].auth_user_id)
    }
    await query("delete from public.staff_site_assignments where staff_id = $1", [req.params.id])
    for (const siteId of data.siteIds) {
      await query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,$2)", [req.params.id, siteId])
    }
    await recordAudit(session, { action: "user.role_change", entityType: "staff", entityId: req.params.id, summary: `Updated staff role to ${data.role}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/staff", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "users.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        email: z.string().email(),
        role: z.string().trim().min(2).max(40),
        siteIds: z.array(z.string()).min(1),
        active: z.boolean(),
      }),
      req.body
    )
    if (!(await staffRoleExists(data.role))) validation("Choose a valid staff role.")
    const sites = await query("select id from public.sites where id = any($1) and deleted_at is null", [data.siteIds])
    if (sites.rowCount !== data.siteIds.length) validation("Choose valid locations for this staff member.")
    const created = await query<{ id: string }>(
      "insert into public.staff_users (name, email, role, active) values ($1,$2,$3,$4) returning id",
      [data.name, data.email.toLowerCase(), data.role, data.active]
    )
    for (const siteId of data.siteIds) {
      await query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,$2)", [created.rows[0].id, siteId])
    }
    const token = createInviteToken()
    await query(
      "insert into public.staff_invites (staff_id, token_hash, expires_at) values ($1,$2, now() + interval '7 days')",
      [created.rows[0].id, hashInviteToken(token)]
    )
    const inviteMail = await notifyExternalEmail({
      email: data.email.toLowerCase(),
      idempotencyKey: `staff.invite:${created.rows[0].id}`,
      template: staffInviteTemplate(data.name, `${env.publicAppUrl}/staff/activate?token=${token}`),
    })
    const emailQueued = inviteMail.emailStatus === "accepted"
    await recordAudit(session, { action: "staff.invite", entityType: "staff", entityId: created.rows[0].id, summary: `Invited ${data.email}.` })
    ok(res, { id: created.rows[0].id, emailQueued }, 201)
  } catch (error) {
    next(error)
  }
})

adminRouter.put("/roles", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "users.manage")
    const matrix = parseInput(z.record(z.string(), z.array(z.string())), req.body)
    const roles = await query<{ slug: string }>("select slug from public.platform_roles where deleted_at is null")
    const allowedRoles = new Set(roles.rows.map((row) => row.slug))
    for (const [role, capabilities] of Object.entries(matrix)) {
      if (!allowedRoles.has(role) || role === "client") validation(`Unknown role: ${role}`)
      assertKnownCapabilities(capabilities)
    }
    for (const role of allowedRoles) {
      if (!Object.prototype.hasOwnProperty.call(matrix, role)) validation(`The permission matrix must include ${role}.`)
    }
    const adminCaps = matrix.admin ?? []
    for (const capability of PROTECTED_ADMIN_CAPABILITIES) {
      if (!adminCaps.includes(capability)) validation("Admin must keep user, settings and security management.")
    }
    const before = await query<{ role: string; capability: string }>("select role, capability from public.role_capabilities")
    await withTransaction(async (client) => {
      await client.query("delete from public.role_capabilities")
      for (const [role, capabilities] of Object.entries(matrix)) {
        for (const capability of capabilities) {
          await client.query("insert into public.role_capabilities (role, capability) values ($1,$2)", [role, capability])
        }
      }
      await recordAudit(session, {
        action: "roles.update",
        entityType: "roles",
        entityId: "roles",
        summary: "Updated role capabilities.",
        metadata: { before: before.rows, after: matrix },
      }, client)
    })
    ok(res, matrix)
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/approvals/:id/decide", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "approvals.decide")
    const data = parseInput(z.object({ approve: z.boolean(), expiresOn: z.string().optional() }), req.body)
    const approval = await query("select * from public.approvals where id = $1", [req.params.id])
    if (!approval.rowCount) notFound("Approval")
    if (session.role !== "admin" && !session.siteIds.includes(approval.rows[0].site_id)) {
      forbidden("You cannot decide approvals for another site.")
    }
    if (approval.rows[0].status !== "pending") {
      throw new AppError(409, "ALREADY_DECIDED", "This approval has already been decided.")
    }
    if (approval.rows[0].type === "package_extension" && data.approve && !data.expiresOn) {
      validation("Choose the new package expiry date.")
    }
    await withTransaction(async (client) => {
      await client.query(
        "update public.approvals set status=$2, decided_by=$3, decided_at=now() where id=$1",
        [req.params.id, data.approve ? "approved" : "declined", session.userId]
      )
      if (approval.rows[0].type === "membership_pause") {
        await client.query(
          "update public.memberships set status=$2, updated_at=now() where id=$1",
          [approval.rows[0].reference_id, data.approve ? "paused" : "active"]
        )
        await client.query("insert into public.membership_history (membership_id, action, detail) values ($1,$2,$3)", [
          approval.rows[0].reference_id,
          data.approve ? "pause_approved" : "pause_declined",
          approval.rows[0].reason,
        ])
      }
      if (approval.rows[0].type === "package_extension" && data.approve) {
        await client.query("update public.package_passes set expires_at = $2::date, status = 'active', updated_at = now() where id = $1", [
          approval.rows[0].reference_id,
          data.expiresOn,
        ])
      }
    })
    if (approval.rows[0].type === "charge_over_limit" && data.approve) {
      await query(
        "insert into public.audit_logs (actor_id, actor_role, site_id, action, entity_type, entity_id, summary) values ($1,$2,$3,'charge.approve','booking',$4,$5)",
        [session.userId, session.role, approval.rows[0].site_id, approval.rows[0].reference_id, "Approved a charge over the staff limit."]
      )
    }
    await recordAudit(session, {
      action: "approval.decide",
      entityType: "approval",
      entityId: req.params.id,
      summary: data.approve ? "Approved request." : "Declined request.",
      siteId: approval.rows[0].site_id,
    })
    ok(res, { id: req.params.id, status: data.approve ? "approved" : "declined" })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/coupons", async (req, res, next) => {
  try {
    await requireCapability(req, "coupons.manage")
    const coupons = await query("select *, to_char(expires_on, 'YYYY-MM-DD') as expires_on_ymd from public.package_coupons order by code")
    const links = await query<{ coupon_id: string; product_id: string }>("select coupon_id, product_id from public.package_coupon_products")
    const uses = await query<{ coupon_id: string; n: number }>("select coupon_id, count(*)::int as n from public.package_coupon_redemptions group by coupon_id")
    const redeemed = await query<{ coupon_id: string; client_id: string }>("select distinct coupon_id, client_id from public.package_coupon_redemptions")
    ok(res, coupons.rows.map((coupon) => ({
      id: coupon.id,
      code: coupon.code,
      discountType: coupon.discount_type,
      percentOff: coupon.percent_off,
      amountOffCents: coupon.amount_off_cents,
      useType: coupon.use_type,
      maxUses: coupon.max_uses,
      expiresOn: coupon.expires_on_ymd ?? null,
      packageIds: links.rows.filter((link) => link.coupon_id === coupon.id).map((link) => link.product_id),
      active: coupon.active,
      timesUsed: uses.rows.find((row) => row.coupon_id === coupon.id)?.n ?? 0,
      redeemedByClientIds: redeemed.rows.filter((row) => row.coupon_id === coupon.id).map((row) => row.client_id),
      createdAt: new Date(coupon.created_at).toISOString(),
    })))
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/coupons", async (req, res, next) => {
  try {
    await requireCapability(req, "coupons.manage")
    const data = parseInput(
      z.object({
        code: z.string(),
        discountType: z.enum(["percent", "fixed_amount"]),
        percentOff: z.number().nullable().optional(),
        amountOffCents: z.number().nullable().optional(),
        discountValue: z.string().optional(),
        useType: z.enum(["one_per_user", "number_of_uses", "unlimited"]),
        maxUses: z.number().nullable(),
        expiresOn: z.string().nullable().optional(),
        packageIds: z.array(z.string()).min(1),
        active: z.boolean(),
      }),
      req.body
    )
    const percentOff = data.discountType === "percent" ? Number(data.percentOff ?? data.discountValue) : null
    const amountOffCents = data.discountType === "fixed_amount" ? Math.round(Number(data.amountOffCents ?? data.discountValue) * (String(data.discountValue ?? "").includes(".") || data.amountOffCents == null ? 100 : 1)) : null
    const id = `pcoupon-${Date.now()}`
    await query(
      `insert into public.package_coupons (id, code, discount_type, percent_off, amount_off_cents, use_type, max_uses, expires_on, active)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, String(data.code).toUpperCase(), data.discountType, percentOff, amountOffCents, data.useType, data.maxUses, data.expiresOn || null, data.active]
    )
    for (const productId of data.packageIds) {
      await query("insert into public.package_coupon_products (coupon_id, product_id) values ($1,$2)", [id, productId])
    }
    await recordAudit(requireSession(req), { action: "coupon.create", entityType: "coupon", entityId: id, summary: `Created coupon ${String(data.code).toUpperCase()}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminRouter.patch("/coupons/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "coupons.manage")
    const session = requireSession(req)
    const existing = await query("select id from public.package_coupons where id = $1", [req.params.id])
    if (!existing.rowCount) notFound("Coupon")
    const data = parseInput(
      z.object({
        code: z.string().optional(),
        discountType: z.enum(["percent", "fixed_amount"]).optional(),
        percentOff: z.number().nullable().optional(),
        amountOffCents: z.number().nullable().optional(),
        discountValue: z.string().optional(),
        useType: z.enum(["one_per_user", "number_of_uses", "unlimited"]).optional(),
        maxUses: z.number().nullable().optional(),
        expiresOn: z.string().nullable().optional(),
        packageIds: z.array(z.string()).optional(),
        active: z.boolean().optional(),
      }),
      req.body
    )
    const onlyActive = Object.keys(req.body ?? {}).length === 1 && typeof data.active === "boolean"
    if (onlyActive) {
      await query("update public.package_coupons set active = $2, updated_at = now() where id = $1", [req.params.id, data.active])
    } else {
      const percentOff = data.discountType === "percent" ? Number(data.percentOff ?? data.discountValue ?? 0) : data.percentOff
      const amountOffCents =
        data.discountType === "fixed_amount"
          ? Math.round(Number(data.amountOffCents ?? data.discountValue) * (String(data.discountValue ?? "").includes(".") || data.amountOffCents == null ? 100 : 1))
          : data.amountOffCents
      const expiresOn = data.expiresOn === undefined ? undefined : data.expiresOn?.trim() ? data.expiresOn : null
      await query(
        `update public.package_coupons set
           code = coalesce($2, code),
           discount_type = coalesce($3, discount_type),
           percent_off = case when $10::boolean then $4 else percent_off end,
           amount_off_cents = case when $11::boolean then $5 else amount_off_cents end,
           use_type = coalesce($6, use_type),
           max_uses = case when $12::boolean then $7 else max_uses end,
           expires_on = case when $13::boolean then $8::date else expires_on end,
           active = coalesce($9, active),
           updated_at = now()
         where id = $1`,
        [
          req.params.id,
          data.code ? String(data.code).toUpperCase() : null,
          data.discountType ?? null,
          percentOff ?? null,
          amountOffCents ?? null,
          data.useType ?? null,
          data.maxUses ?? null,
          expiresOn ?? null,
          typeof data.active === "boolean" ? data.active : null,
          data.discountType === "percent" || data.percentOff !== undefined || data.discountValue !== undefined,
          data.discountType === "fixed_amount" || data.amountOffCents !== undefined || data.discountValue !== undefined,
          data.maxUses !== undefined || data.useType !== undefined,
          data.expiresOn !== undefined,
        ]
      )
    }
    if (data.packageIds) {
      await query("delete from public.package_coupon_products where coupon_id = $1", [req.params.id])
      for (const productId of data.packageIds) {
        await query("insert into public.package_coupon_products (coupon_id, product_id) values ($1,$2)", [req.params.id, productId])
      }
    }
    await recordAudit(session, { action: "coupon.update", entityType: "coupon", entityId: String(req.params.id), summary: "Updated a package coupon." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/wallet/credit", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "wallet.adjust")
    const data = parseInput(z.object({ clientId: z.string().uuid(), amountCents: z.number().int().positive(), reason: z.string().min(3) }), req.body)
    await assertClientAccess(session, data.clientId)
    await query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [data.clientId])
    await query(
      "insert into public.wallet_entries (client_id, type, amount_cents, reason, created_by) values ($1,'credit_issued',$2,$3,$4)",
      [data.clientId, data.amountCents, data.reason, session.userId]
    )
    await recordAudit(session, { action: "wallet.adjust", entityType: "client", entityId: data.clientId, summary: data.reason })
    ok(res, { credited: true })
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/wallet/adjust", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "wallet.adjust")
    const data = parseInput(
      z.object({
        clientId: z.string().uuid(),
        amountCents: z.number().int().positive(),
        direction: z.enum(["credit", "debit"]),
        reason: z.string().min(3),
      }),
      req.body
    )
    await assertClientAccess(session, data.clientId)
    if (data.direction === "debit") {
      const balance = await query<{ balance: string }>(
        "select coalesce(sum(amount_cents),0)::text as balance from public.wallet_entries where client_id = $1",
        [data.clientId]
      )
      if (Number(balance.rows[0].balance) < data.amountCents) throw pending("The wallet does not have enough credit for this debit.")
    }
    await query("insert into public.wallet_accounts (client_id) values ($1) on conflict do nothing", [data.clientId])
    await query(
      "insert into public.wallet_entries (client_id, type, amount_cents, reason, created_by) values ($1,$2,$3,$4,$5)",
      [
        data.clientId,
        data.direction === "credit" ? "credit_issued" : "adjustment_debit",
        data.direction === "credit" ? data.amountCents : -data.amountCents,
        data.reason,
        session.userId,
      ]
    )
    await recordAudit(session, { action: "wallet.adjust", entityType: "client", entityId: data.clientId, summary: data.reason })
    ok(res, { adjusted: true })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/adjustments", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "wallet.adjust")
    const sites = session.role === "admin" ? null : session.siteIds
    const credits = await query(
      `select w.id, w.amount_cents, w.reason, w.created_at, w.type, c.first_name, c.last_name, c.home_site_id
       from public.wallet_entries w
       join public.clients c on c.id = w.client_id
       where w.type in ('credit_issued','adjustment_debit')
         and ($1::text[] is null or c.home_site_id = any($1))
       order by w.created_at desc`,
      [sites]
    )
    const refunds = await query(
      `select p.id, p.amount_cents, p.note, p.created_at, c.first_name, c.last_name, c.home_site_id
       from public.payments p
       join public.clients c on c.id = p.client_id
       where p.type = 'refund'
         and ($1::text[] is null or c.home_site_id = any($1))
       order by p.created_at desc`,
      [sites]
    )
    const items = [
      ...credits.rows.map((row) => ({
        id: row.id,
        clientName: `${row.first_name} ${row.last_name}`,
        kind: row.type === "adjustment_debit" ? "Debit" : "Credit",
        amountCents: row.amount_cents,
        reason: row.reason,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      ...refunds.rows.map((row) => ({
        id: row.id,
        clientName: `${row.first_name} ${row.last_name}`,
        kind: "Refund",
        amountCents: -row.amount_cents,
        reason: row.note ?? "",
        createdAt: new Date(row.created_at).toISOString(),
      })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    ok(res, items)
  } catch (error) {
    next(error)
  }
})

adminRouter.post("/payments/refund", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "payments.refund")
    const data = parseInput(
      z.object({ paymentId: z.string().uuid(), amountCents: z.number().int().positive().optional(), reason: z.string().min(3) }),
      req.body
    )
    const payment = await query("select * from public.payments where id = $1", [data.paymentId])
    if (!payment.rowCount) notFound("Payment")
    if (payment.rows[0].site_id) assertSiteAccess(session, payment.rows[0].site_id)
    if (payment.rows[0].status !== "succeeded") throw pending("Only settled payments can be refunded.")
    const already = await query<{ refunded: string }>(
      "select coalesce(sum(amount_cents),0)::text as refunded from public.payments where booking_id is not distinct from $1 and type = 'refund' and status = 'succeeded' and client_id = $2 and created_at >= $3",
      [payment.rows[0].booking_id, payment.rows[0].client_id, payment.rows[0].created_at]
    )
    const remaining = payment.rows[0].amount_cents - Number(already.rows[0].refunded)
    const amountCents = data.amountCents ?? remaining
    if (amountCents <= 0 || amountCents > remaining) throw pending("A refund cannot exceed the settled amount.")
    let refundProvider = "internal"
    if (payment.rows[0].provider === "stripe") {
      if (!stripeConfigured() || !payment.rows[0].provider_reference) {
        pending("Stripe refunds stay pending until Stripe is connected. No refund has been issued.")
      }
      await getStripe().refunds.create({
        payment_intent: payment.rows[0].provider_reference,
        amount: amountCents,
      })
      refundProvider = "stripe"
    }
    const refund = await query(
      `insert into public.payments (client_id, booking_id, type, status, channel, amount_cents, provider, created_by, note, site_id)
       values ($1,$2,'refund','succeeded',$3,$4,$5,$6,$7,$8) returning id`,
      [payment.rows[0].client_id, payment.rows[0].booking_id, payment.rows[0].channel, amountCents, refundProvider, session.userId, data.reason, payment.rows[0].site_id]
    )
    await recordAudit(session, { action: "payment.refund", entityType: "payment", entityId: data.paymentId, summary: data.reason })
    if (payment.rows[0].client_id) await notifyRefund(refund.rows[0].id, amountCents, payment.rows[0].client_id)
    ok(res, { id: refund.rows[0].id })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/reports/overview", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "reports.view")
    const from = String(req.query.from ?? "")
    const to = String(req.query.to ?? "")
    const managerAll = session.role === "manager"
      ? Boolean((await query<{ report_all_sites: boolean }>("select report_all_sites from public.staff_users where id = $1", [session.userId])).rows[0]?.report_all_sites)
      : false
    const sites = session.role === "admin" || managerAll ? null : session.siteIds
    const rows = await query(
      `select b.site_id, c.service_line, count(*)::int as bookings,
              count(*) filter (where b.status = 'no_show')::int as no_shows,
              count(*) filter (where b.status = 'cancelled')::int as cancellations
       from public.bookings b
       join public.service_categories c on c.id = b.category_id
       where b.start_at::date >= $1::date and b.start_at::date <= $2::date
         and ($3::text[] is null or b.site_id = any($3))
       group by b.site_id, c.service_line`,
      [from, to, sites]
    )
    const payments = await query(
      `select coalesce(sum(amount_cents) filter (where status = 'succeeded' and type <> 'refund'),0)::int as revenue,
              coalesce(sum(amount_cents) filter (where status = 'succeeded' and type = 'deposit'),0)::int as deposits
       from public.payments p
       left join public.bookings b on b.id = p.booking_id
       where p.created_at::date >= $1::date and p.created_at::date <= $2::date
         and ($3::text[] is null or coalesce(p.site_id, b.site_id) = any($3))`,
      [from, to, sites]
    )
    ok(res, {
      compare: false,
      bucket: "day",
      current: {
        bookings: rows.rows.reduce((sum, row) => sum + row.bookings, 0),
        revenueCents: payments.rows[0].revenue,
        depositsCents: payments.rows[0].deposits,
        noShows: rows.rows.reduce((sum, row) => sum + row.no_shows, 0),
        cancellations: rows.rows.reduce((sum, row) => sum + row.cancellations, 0),
      },
      previous: null,
      series: [],
      mix: [],
      leadTimeDays: 0,
      previousLeadTimeDays: null,
      addOns: [],
      peak: [],
      previousPeak: [],
      rows: rows.rows,
    })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/xero-mappings", async (req, res, next) => {
  try {
    await requireCapability(req, "integrations.view")
    const rows = await query("select * from public.xero_mappings order by id")
    ok(res, rows.rows.map((row) => ({
      id: row.id,
      transactionType: row.transaction_type,
      accountName: row.account_name,
      taxRateName: row.tax_rate_name,
      trackingCategory: row.tracking_category,
    })))
  } catch (error) {
    next(error)
  }
})

adminRouter.put("/xero-mappings", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "integrations.view")
    const data = parseInput(
      z.object({
        rows: z.array(
          z.object({
            id: z.string().min(1),
            accountName: z.string().trim().min(2).max(80),
            taxRateName: z.string().trim().min(2).max(80),
            trackingCategory: z.string().trim().min(2).max(80),
          })
        ),
      }),
      req.body
    )
    for (const row of data.rows) {
      await query(
        `update public.xero_mappings
         set account_name=$2, tax_rate_name=$3, tracking_category=$4, updated_at=now()
         where id=$1`,
        [row.id, row.accountName, row.taxRateName, row.trackingCategory]
      )
    }
    await recordAudit(session, { action: "xero.mapping", entityType: "xero", entityId: "mappings", summary: "Updated Xero mapping metadata." })
    ok(res, { saved: true })
  } catch (error) {
    next(error)
  }
})

adminRouter.get("/reports/export", async (req, res, next) => {
  try {
    await requireCapability(req, "reports.view")
    const rows = await query("select reference, status, start_at, site_id from public.bookings order by start_at")
    const csv = ["reference,status,startAt,siteId", ...rows.rows.map((row) => `${row.reference},${row.status},${new Date(row.start_at).toISOString()},${row.site_id}`)].join("\n")
    res.setHeader("Content-Type", "text/csv")
    res.send(csv)
  } catch (error) {
    next(error)
  }
})
