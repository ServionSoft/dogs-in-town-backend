import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertClientAccess, effectiveClientId, hasCapability, requireCapability, requireSession, staffHasAllSites } from "../auth/session.js"
import { revokeAllPlatformSessions } from "../auth/platform-sessions.js"
import { revokeAppSessions } from "../auth/supabase-auth.js"
import { notifyClientAccount } from "../notifications/events.js"
import { mapClient, mapDog, walletBalance } from "../people/mappers.js"
import { toSummary } from "../bookings/bookings.service.js"

const mobile = z
  .string()
  .trim()
  .transform((value) => value.replace(/\s+/g, ""))
  .pipe(z.string().regex(/^(?:\+?61|0)4\d{8}$/, "Enter an Australian mobile number."))

export const customersRouter = Router()
customersRouter.use(requireAuth)

async function overview(clientId: string) {
  const client = await query("select * from public.clients where id = $1 and deleted_at is null", [clientId])
  if (!client.rowCount) notFound("Client")
  const dogs = await query("select * from public.dogs where client_id = $1 and deleted_at is null order by name", [clientId])
  const membership = await query(
    "select status from public.memberships where client_id = $1 and status <> 'cancelled' order by joined_at desc limit 1",
    [clientId]
  )
  const cards = await query("select 1 from public.payment_methods where client_id = $1 and deleted_at is null limit 1", [clientId])
  const passes = await query("select count(*)::int as n from public.package_passes where client_id = $1 and status = 'active'", [clientId])
  return {
    client: await mapClient(client.rows[0]),
    dogs: await Promise.all(dogs.rows.map(mapDog)),
    walletBalanceCents: await walletBalance(clientId),
    hasCardOnFile: Boolean(cards.rowCount),
    activePassCount: passes.rows[0].n,
    membershipStatus: membership.rows[0]?.status ?? null,
  }
}

customersRouter.get("/me", async (req, res, next) => {
  try {
    ok(res, await overview(effectiveClientId(requireSession(req))))
  } catch (error) {
    next(error)
  }
})

customersRouter.get("/me/dashboard", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const client = await query("select first_name from public.clients where id = $1", [clientId])
    if (!client.rowCount) notFound("Account")
    const bookings = await query(
      `select b.*, s.name as site_name, c.name as category_name, c.service_line, c.flow, v.name as variant_name,
              cl.first_name, cl.last_name, d.name as dog_name
       from public.bookings b
       join public.sites s on s.id = b.site_id
       join public.service_categories c on c.id = b.category_id
       join public.service_variants v on v.id = b.variant_id
       join public.clients cl on cl.id = b.client_id
       left join public.dogs d on d.id = b.dog_id
       where b.client_id = $1
       order by b.start_at`,
      [clientId]
    )
    const now = new Date().toISOString()
    const nextBookingRow = bookings.rows.find(
      (booking) => ["confirmed", "checked_in", "ready_for_pickup"].includes(booking.status) && new Date(booking.end_at).toISOString() >= now
    )
    const nextBooking = nextBookingRow ? await toSummary(nextBookingRow) : null
    const passes = await query(
      `select p.*, pr.name from public.package_passes p
       join public.package_products pr on pr.id = p.product_id
       where p.client_id = $1 and p.status = 'active'`,
      [clientId]
    )
    const membership = await query(
      `select m.status, p.name from public.memberships m
       join public.membership_plans p on p.id = m.plan_id
       where m.client_id = $1 and m.status <> 'cancelled' limit 1`,
      [clientId]
    )
    const gifts = await query(
      "select id, code, balance_cents from public.gift_cards where redeemed_by_client_id = $1 or purchaser_client_id = $1",
      [clientId]
    )
    ok(res, {
      firstName: client.rows[0].first_name,
      nextBooking,
      passes: passes.rows.map((pass) => ({
        id: pass.id,
        name: pass.name,
        visitsLeft: pass.visits_total - pass.visits_used,
        visitsTotal: pass.visits_total,
        expiresAt: new Date(pass.expires_at).toISOString(),
      })),
      walletBalanceCents: await walletBalance(clientId),
      membership: membership.rowCount ? { name: membership.rows[0].name, status: membership.rows[0].status } : null,
      giftCards: gifts.rows.map((card) => ({ id: card.id, code: card.code, balanceCents: card.balance_cents })),
      alerts: [],
    })
  } catch (error) {
    next(error)
  }
})

customersRouter.patch("/me", async (req, res, next) => {
  try {
    const clientId = effectiveClientId(requireSession(req))
    const data = parseInput(
      z.object({
        firstName: z.string().trim().min(1).max(60),
        lastName: z.string().trim().min(1).max(60),
        phone: mobile,
        line1: z.string().trim().min(3).max(80),
        suburb: z.string().trim().min(2).max(40),
        postcode: z.string().regex(/^\d{4}$/),
        homeSiteId: z.string().min(1),
        emergencyName: z.string().trim().min(1).max(60),
        emergencyPhone: mobile,
        marketingConsent: z.boolean(),
      }),
      req.body
    )
    await query(
      `update public.clients set first_name=$2, last_name=$3, phone=$4, address_line1=$5, address_suburb=$6,
         address_postcode=$7, home_site_id=$8, emergency_name=$9, emergency_phone=$10, marketing_consent=$11, updated_at=now()
       where id=$1`,
      [clientId, data.firstName, data.lastName, data.phone, data.line1, data.suburb, data.postcode, data.homeSiteId, data.emergencyName, data.emergencyPhone, data.marketingConsent]
    )
    const updated = await query("select * from public.clients where id = $1", [clientId])
    ok(res, await mapClient(updated.rows[0]))
  } catch (error) {
    next(error)
  }
})

customersRouter.post("/me/deactivate", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const clientId = effectiveClientId(session)
    const client = await query<{ auth_user_id: string | null }>("select auth_user_id from public.clients where id = $1", [clientId])
    if (!client.rowCount) notFound("Client")
    await query("update public.clients set active = false, updated_at = now() where id = $1", [clientId])
    if (client.rows[0].auth_user_id) {
      await revokeAppSessions(client.rows[0].auth_user_id)
      await revokeAllPlatformSessions(client.rows[0].auth_user_id)
    }
    await recordAudit(session, { action: "client.deactivate", entityType: "client", entityId: clientId, summary: "Customer deactivated their account." })
    await notifyClientAccount(clientId, "Your Dogs in Town account has been deactivated. Use account recovery to restore access.", `account.deactivated:${clientId}:${Date.now()}`)
    ok(res, { active: false })
  } catch (error) {
    next(error)
  }
})

customersRouter.patch("/:id/status", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "login_on_behalf")
    await assertClientAccess(session, req.params.id)
    const data = parseInput(z.object({ active: z.boolean() }), req.body)
    const client = await query<{ auth_user_id: string | null; home_site_id: string }>(
      "select auth_user_id, home_site_id from public.clients where id = $1 and deleted_at is null",
      [req.params.id]
    )
    if (!client.rowCount) notFound("Client")
    await query("update public.clients set active = $2, updated_at = now() where id = $1", [req.params.id, data.active])
    if (!data.active && client.rows[0].auth_user_id) {
      await revokeAppSessions(client.rows[0].auth_user_id)
      await revokeAllPlatformSessions(client.rows[0].auth_user_id)
    }
    await notifyClientAccount(
      String(req.params.id),
      data.active ? "Your Dogs in Town account has been reactivated." : "Your Dogs in Town account has been deactivated. Use account recovery to restore access.",
      `account.status:${req.params.id}:${data.active}:${Date.now()}`
    )
    await recordAudit(session, {
      action: data.active ? "client.activate" : "client.deactivate",
      entityType: "client",
      entityId: String(req.params.id),
      summary: data.active ? "Reactivated a client account." : "Deactivated a client account.",
      siteId: client.rows[0].home_site_id,
    })
    ok(res, { id: req.params.id, active: data.active })
  } catch (error) {
    next(error)
  }
})

customersRouter.get("/", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const queryText = String(req.query.query ?? "").trim().toLowerCase()
    const allSites = await staffHasAllSites(session.role)
    const siteId = typeof req.query.siteId === "string" ? req.query.siteId : allSites ? null : session.activeSiteId
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize ?? 20)))
    const sites = allSites ? null : session.siteIds
    const needle = queryText ? `%${queryText}%` : null
    const total = await query<{ n: number }>(
      `select count(*)::int as n from public.clients c
       where c.deleted_at is null
         and ($1::text[] is null or c.home_site_id = any($1))
         and ($2::text is null or c.home_site_id = $2)
         and ($3::text is null or lower(c.first_name || ' ' || c.last_name) like $3 or lower(c.email) like $3 or c.phone like $3
              or exists (select 1 from public.dogs d where d.client_id = c.id and d.deleted_at is null and lower(d.name) like $3))`,
      [sites, siteId, needle]
    )
    const rows = await query(
      `select c.*, coalesce(array_agg(d.name) filter (where d.id is not null), '{}') as dog_names,
              bool_or(exists(select 1 from public.dog_flags f where f.dog_id = d.id)) as has_flags
              , exists(select 1 from public.payment_methods pm where pm.client_id = c.id and pm.deleted_at is null) as has_card
       from public.clients c
       left join public.dogs d on d.client_id = c.id and d.deleted_at is null
       where c.deleted_at is null
         and ($1::text[] is null or c.home_site_id = any($1))
         and ($2::text is null or c.home_site_id = $2)
         and ($3::text is null or lower(c.first_name || ' ' || c.last_name) like $3 or lower(c.email) like $3 or c.phone like $3
              or exists (select 1 from public.dogs dx where dx.client_id = c.id and dx.deleted_at is null and lower(dx.name) like $3))
       group by c.id
       order by c.first_name, c.last_name
       limit $4 offset $5`,
      [sites, siteId, needle, pageSize, (page - 1) * pageSize]
    )
    const items = rows.rows.map((row) => ({
      id: row.id,
      name: `${row.first_name} ${row.last_name}`,
      email: row.email,
      phone: row.phone,
      homeSiteId: row.home_site_id,
      dogNames: row.dog_names,
      hasFlags: Boolean(row.has_flags),
      hasCardOnFile: Boolean(row.has_card),
    }))
    ok(res, { items, page, pageSize, total: total.rows[0].n })
  } catch (error) {
    next(error)
  }
})

customersRouter.get("/:id/staff", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    await assertClientAccess(session, req.params.id)
    const data = await overview(req.params.id)
    const site = await query("select name from public.sites where id = $1", [data.client.homeSiteId])
    const bookings = await query(
      `select b.id, b.reference, b.start_at, b.status, c.name as category_name
       from public.bookings b join public.service_categories c on c.id = b.category_id
       where b.client_id = $1 order by b.start_at desc limit 8`,
      [req.params.id]
    )
    const passes = await query(
      `select p.id, p.code, p.status, p.visits_total, p.visits_used, p.expires_at, pr.name
       from public.package_passes p join public.package_products pr on pr.id = p.product_id
       where p.client_id = $1 order by p.purchased_at desc`,
      [req.params.id]
    )
    const memberships = await query(
      `select m.id, m.code, m.status, p.name
       from public.memberships m join public.membership_plans p on p.id = m.plan_id
       where m.client_id = $1 order by m.joined_at desc`,
      [req.params.id]
    )
    const cards = await query<{ brand: string; last4: string }>(
      "select brand, last4 from public.payment_methods where client_id = $1 and deleted_at is null order by is_default desc",
      [req.params.id]
    )
    const addressParts = [data.client.address.line1, data.client.address.suburb, data.client.address.postcode].filter((part) => String(part ?? "").trim())
    ok(res, {
      id: data.client.id,
      name: `${data.client.firstName} ${data.client.lastName}`,
      email: data.client.email,
      phone: data.client.phone,
      notes: data.client.notes,
      address: addressParts.join(", "),
      homeSiteName: site.rows[0]?.name ?? data.client.homeSiteId,
      canImpersonate: await hasCapability(session, "login_on_behalf"),
      active: data.client.active,
      emailVerified: data.client.emailVerified,
      dogs: data.dogs.map((dog) => ({
        id: dog.id,
        name: dog.name,
        breed: dog.breed,
        introStatus: dog.introStatus,
        flags: dog.flags.map((flag) => flag.label),
      })),
      bookings: bookings.rows.map((booking) => ({
        id: booking.id,
        reference: booking.reference,
        startAt: new Date(booking.start_at).toISOString(),
        categoryName: booking.category_name,
        status: booking.status,
      })),
      passes: passes.rows.map((pass) => ({
        id: pass.id,
        name: pass.name,
        code: pass.code,
        status: pass.status,
        visitsLeft: pass.visits_total - pass.visits_used,
        expiresAt: new Date(pass.expires_at).toISOString(),
      })),
      memberships: memberships.rows.map((membership) => ({
        id: membership.id,
        name: membership.name,
        code: membership.code,
        status: membership.status,
      })),
      walletBalanceCents: data.walletBalanceCents,
      cards: cards.rows.map((card) => ({ brand: card.brand, last4: card.last4 })),
    })
  } catch (error) {
    next(error)
  }
})

customersRouter.get("/:id", async (req, res, next) => {
  try {
    await assertClientAccess(requireSession(req), req.params.id)
    ok(res, await overview(req.params.id))
  } catch (error) {
    next(error)
  }
})
