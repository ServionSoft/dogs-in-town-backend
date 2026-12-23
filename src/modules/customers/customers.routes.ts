import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { assertClientAccess, effectiveClientId, requireCapability, requireSession } from "../auth/session.js"
import { mapClient, mapDog, walletBalance } from "../people/mappers.js"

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
    const nextBooking = bookings.rows.find(
      (booking) => ["confirmed", "checked_in", "ready_for_pickup"].includes(booking.status) && new Date(booking.end_at).toISOString() >= now
    )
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
      nextBooking: nextBooking
        ? {
            id: nextBooking.id,
            reference: nextBooking.reference,
            groupId: nextBooking.group_id,
            status: nextBooking.status,
            source: nextBooking.source,
            startAt: new Date(nextBooking.start_at).toISOString(),
            endAt: new Date(nextBooking.end_at).toISOString(),
            nights: nextBooking.nights,
            siteId: nextBooking.site_id,
            siteName: nextBooking.site_name,
            categoryId: nextBooking.category_id,
            categoryName: nextBooking.category_name,
            serviceLine: nextBooking.service_line,
            flow: nextBooking.flow,
            variantName: nextBooking.variant_name,
            clientId: nextBooking.client_id,
            clientName: `${nextBooking.first_name} ${nextBooking.last_name}`,
            dogId: nextBooking.dog_id,
            dogName: nextBooking.dog_name ?? `${nextBooking.attendees} people`,
            attendees: nextBooking.attendees,
            totalCents: nextBooking.price_cents,
            depositCents: nextBooking.deposit_cents,
            paidCents: 0,
            outstandingCents: nextBooking.price_cents,
            hasTransport: (nextBooking.transport_legs ?? []).length > 0,
            isPassRedemption: Boolean(nextBooking.pass_redemption_id),
            hasCardOnFile: false,
            dogFlagCount: 0,
          }
        : null,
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

customersRouter.get("/", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const queryText = String(req.query.query ?? "").trim().toLowerCase()
    const siteId = typeof req.query.siteId === "string" ? req.query.siteId : null
    const page = Math.max(1, Number(req.query.page ?? 1))
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize ?? 20)))
    const sites = session.role === "admin" ? null : session.siteIds
    const rows = await query(
      `select c.*, coalesce(array_agg(d.name) filter (where d.id is not null), '{}') as dog_names,
              bool_or(exists(select 1 from public.dog_flags f where f.dog_id = d.id)) as has_flags
       from public.clients c
       left join public.dogs d on d.client_id = c.id and d.deleted_at is null
       where c.deleted_at is null
         and ($1::text[] is null or c.home_site_id = any($1))
         and ($2::text is null or c.home_site_id = $2)
       group by c.id
       order by c.first_name, c.last_name`,
      [sites, siteId]
    )
    const items = rows.rows
      .map((row) => ({
        id: row.id,
        name: `${row.first_name} ${row.last_name}`,
        email: row.email,
        phone: row.phone,
        homeSiteId: row.home_site_id,
        dogNames: row.dog_names,
        hasFlags: Boolean(row.has_flags),
        hasCardOnFile: false,
      }))
      .filter((item) => {
        if (!queryText) return true
        return [item.name, item.email, item.phone, ...item.dogNames].join(" ").toLowerCase().includes(queryText)
      })
    const start = (page - 1) * pageSize
    ok(res, { items: items.slice(start, start + pageSize), page, pageSize, total: items.length })
  } catch (error) {
    next(error)
  }
})

customersRouter.get("/:id/staff", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "clients.view")
    const data = await overview(req.params.id)
    const site = await query("select name from public.sites where id = $1", [data.client.homeSiteId])
    const bookings = await query(
      `select b.id, b.reference, b.start_at, b.status, c.name as category_name
       from public.bookings b join public.service_categories c on c.id = b.category_id
       where b.client_id = $1 order by b.start_at desc limit 8`,
      [req.params.id]
    )
    ok(res, {
      id: data.client.id,
      name: `${data.client.firstName} ${data.client.lastName}`,
      email: data.client.email,
      phone: data.client.phone,
      notes: data.client.notes,
      address: `${data.client.address.line1}, ${data.client.address.suburb} ${data.client.address.postcode}`,
      homeSiteName: site.rows[0]?.name ?? data.client.homeSiteId,
      canImpersonate: session.role === "admin" || session.role === "manager",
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
      passes: [],
      memberships: [],
      walletBalanceCents: data.walletBalanceCents,
      cards: [],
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
