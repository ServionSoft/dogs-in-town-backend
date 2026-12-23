import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { toSydneyDate } from "../../shared/dates.js"
import { AppError, forbidden, notFound } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { assertSiteAccess, requireCapability, requireSession } from "../auth/session.js"
import { bookingDetail, toSummary } from "../bookings/bookings.service.js"
import { listAddOns } from "../catalogue/catalogue.service.js"
import { signedOrNull } from "../people/mappers.js"

const NEXT: Record<string, string> = {
  confirmed: "checked_in",
  checked_in: "ready_for_pickup",
  ready_for_pickup: "completed",
}

async function extraOptionsFor(bookingId: string, categoryId: string, serviceLine: string, dogWeightKg: number | null) {
  const addOns = await listAddOns()
  const categoryAddOns = await query<{ add_on_id: string }>("select add_on_id from public.category_add_ons where category_id = $1", [categoryId])
  const allowed = new Set(categoryAddOns.rows.map((row) => row.add_on_id))
  const extras = await query<{ label: string }>("select label from public.booking_extras where booking_id = $1", [bookingId])
  const booked = await query<{ name: string }>("select name from public.booking_add_ons where booking_id = $1", [bookingId])
  const taken = new Set([...extras.rows.map((row) => row.label), ...booked.rows.map((row) => row.name)])
  const options = addOns
    .filter((addOn) => addOn.paymentTiming === "in_store" && allowed.has(addOn.id))
    .map((addOn) => ({ id: addOn.id, label: addOn.name, priceCents: addOn.priceCents, fromPrice: addOn.isFromPrice }))
  if (dogWeightKg !== null && serviceLine === "grooming") {
    options.push(
      dogWeightKg > 20
        ? { id: "flea-large", label: "Flea procedure (Large)", priceCents: 3000, fromPrice: false }
        : { id: "flea-standard", label: "Flea procedure (XS–Standard)", priceCents: 2000, fromPrice: false }
    )
  }
  return options.filter((option) => !taken.has(option.label))
}

const TRIP_NEXT: Record<string, string[]> = {
  pending_pickup: ["picked_up"],
  picked_up: ["en_route"],
  en_route: ["dropped_off"],
  dropped_off: ["completed"],
  completed: [],
}

export const staffRouter = Router()
staffRouter.use(requireAuth)

staffRouter.get("/today", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.view")
    const siteId = session.activeSiteId
    if (!siteId) forbidden()
    assertSiteAccess(session, siteId)
    const date = parseInput(z.object({ date: z.string() }), { date: req.query.date }).date
    const site = await query("select name from public.sites where id = $1", [siteId])
    const capacity = await query("select day_capacity from public.site_capacity where site_id = $1", [siteId])
    const bookings = await query("select * from public.bookings where site_id = $1", [siteId])
    const summaries = await Promise.all(bookings.rows.map(toSummary))
    const onDay = (item: (typeof summaries)[number]) => toSydneyDate(item.startAt) === date || toSydneyDate(item.endAt) === date
    const booked = summaries.filter((item) => !["cancelled", "no_show", "completed"].includes(item.status) && onDay(item)).length
    const total = capacity.rows[0]?.day_capacity ?? 24
    ok(res, {
      date,
      siteName: site.rows[0]?.name ?? "Site",
      capacity: {
        total,
        booked,
        remaining: Math.max(0, total - booked),
        onSite: summaries.filter((item) => item.status === "checked_in" && onDay(item)).length,
        status: booked >= total ? "full" : booked / total >= 0.85 ? "nearly_full" : "available",
      },
      arrivals: summaries.filter((item) => item.status === "confirmed" && toSydneyDate(item.startAt) === date),
      onSite: summaries.filter((item) => item.status === "checked_in" && onDay(item)),
      departures: summaries.filter((item) => item.status === "ready_for_pickup" && onDay(item)),
      requests: summaries.filter((item) => item.status === "requested" && toSydneyDate(item.startAt) === date),
    })
  } catch (error) {
    next(error)
  }
})

staffRouter.get("/requests", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.view")
    const sites = session.role === "admin" ? null : session.siteIds
    const rows = await query("select * from public.bookings where status = 'requested' and ($1::text[] is null or site_id = any($1)) order by start_at", [sites])
    ok(
      res,
      await Promise.all(
        rows.rows.map(async (row) => {
          const summary = await toSummary(row)
          const dog = row.dog_id
            ? await query<{ weight_kg: string | number }>("select weight_kg from public.dogs where id = $1", [row.dog_id])
            : { rows: [] }
          const answers = Object.entries((row.form_answers ?? {}) as Record<string, string>)
            .filter(([, value]) => String(value).trim() !== "")
            .map(([label, value]) => ({ label, value: String(value) }))
          return {
            ...summary,
            weightLabel: dog.rows[0] ? `${Number(dog.rows[0].weight_kg)} kg` : null,
            answers,
          }
        })
      )
    )
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/bookings/:id/confirm", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.confirm")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    if (booking.rows[0].status !== "requested") throw new AppError(409, "INVALID_STATUS", "Only requests can be confirmed.")
    await query("update public.bookings set status = 'confirmed', updated_at = now() where id = $1", [req.params.id])
    await recordAudit(session, { action: "booking.confirm", entityType: "booking", entityId: req.params.id, summary: `Confirmed ${booking.rows[0].reference}.`, siteId: booking.rows[0].site_id })
    ok(res, { id: req.params.id, status: "confirmed" })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/bookings/:id/decline", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.confirm")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    await query("update public.bookings set status = 'cancelled', updated_at = now() where id = $1", [req.params.id])
    ok(res, { id: req.params.id, status: "cancelled" })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/bookings/:id/advance", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.check_in")
    const booking = await query("select * from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    const nextStatus = NEXT[booking.rows[0].status]
    if (!nextStatus) throw new AppError(409, "INVALID_STATUS", "This booking cannot move to the next status.")
    await query("update public.bookings set status = $2, updated_at = now() where id = $1", [req.params.id, nextStatus])
    await query("insert into public.front_desk_events (booking_id, site_id, action, actor_id) values ($1,$2,$3,$4)", [
      req.params.id,
      booking.rows[0].site_id,
      nextStatus,
      session.userId,
    ])
    ok(res, { id: req.params.id, status: nextStatus })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/bookings/:id/extras", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.add_extras")
    const data = parseInput(z.object({ extraId: z.string().min(1) }), req.body)
    const bookingId = String(req.params.id)
    const booking = await query("select * from public.bookings where id = $1", [bookingId])
    if (!booking.rowCount) notFound("Booking")
    assertSiteAccess(session, booking.rows[0].site_id)
    const detail = await bookingDetail(bookingId)
    if (!detail) notFound("Booking")
    const option = (await extraOptionsFor(bookingId, detail.booking.categoryId, detail.category.serviceLine, detail.dog?.weightKg ?? null)).find(
      (item) => item.id === data.extraId
    )
    if (!option) notFound("Extra")
    await query(
      "insert into public.booking_extras (booking_id, label, price_cents, added_by) values ($1,$2,$3,$4)",
      [bookingId, option.label, option.priceCents, session.userId]
    )
    const updated = await bookingDetail(bookingId)
    ok(res, { id: bookingId, outstandingCents: updated?.summary.outstandingCents ?? 0 })
  } catch (error) {
    next(error)
  }
})

staffRouter.get("/bookings/:id", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "bookings.view")
    const detail = await bookingDetail(req.params.id)
    if (!detail) notFound("Booking")
    assertSiteAccess(session, detail.booking.siteId)
    ok(res, {
      id: detail.booking.id,
      reference: detail.booking.reference,
      status: detail.booking.status,
      source: detail.booking.source,
      startAt: detail.booking.startAt,
      endAt: detail.booking.endAt,
      categoryName: detail.category.name,
      variantName: detail.variant.name,
      client: { name: `${detail.client.firstName} ${detail.client.lastName}`, email: detail.client.email, phone: detail.client.phone },
      dog: detail.dog
        ? {
            name: detail.dog.name,
            breed: detail.dog.breed,
            weightKg: detail.dog.weightKg,
            weightBand: null,
            photoUrl: detail.dog.photoUrl,
            haircutNotes: detail.dog.haircutNotes,
            flags: detail.dog.flags,
          }
        : null,
      attendeesLabel: detail.dog ? null : `${detail.booking.attendees} people`,
      answers: Object.entries(detail.booking.formAnswers).map(([label, value]) => ({ label, value })),
      lines: [{ label: detail.variant.name, cents: detail.booking.priceCents }],
      payments: detail.payments,
      paidCents: detail.summary.paidCents,
      outstandingCents: detail.summary.outstandingCents,
      card: null,
      savedCards: [],
      extraOptions: await extraOptionsFor(detail.booking.id, detail.booking.categoryId, detail.category.serviceLine, detail.dog?.weightKg ?? null),
      nextStatus: NEXT[detail.booking.status] ?? null,
      extraChargeFlagged: detail.booking.extraChargeFlagged,
      haircutPhotoUrl: detail.booking.haircutPhotoUrl,
      haircutPhotoName: detail.booking.haircutPhotoName,
    })
  } catch (error) {
    next(error)
  }
})

staffRouter.get("/grooming", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "grooming.view")
    if (!session.activeSiteId) forbidden()
    const date = String(req.query.date ?? "")
    const rows = await query(
      `select b.*, c.name as category_name from public.bookings b
       join public.service_categories c on c.id = b.category_id
       where b.site_id = $1 and c.service_line = 'grooming' and b.status <> 'cancelled'`,
      [session.activeSiteId]
    )
    const summaries = await Promise.all(rows.rows.filter((row) => toSydneyDate(row.start_at) === date).map(async (row) => ({
      ...(await toSummary(row)),
      categoryName: row.category_name,
    })))
    const groups = [...new Set(summaries.map((row) => row.categoryName))].map((categoryName) => ({
      categoryName,
      rows: summaries.filter((row) => row.categoryName === categoryName).map((row) => ({
        id: row.id,
        reference: row.reference,
        startAt: row.startAt,
        dogName: row.dogName,
        clientName: row.clientName,
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        status: row.status,
        weightLabel: null,
      })),
    }))
    ok(res, { date, groups })
  } catch (error) {
    next(error)
  }
})

staffRouter.get("/grooming/:id", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "grooming.view")
    const detail = await bookingDetail(req.params.id)
    if (!detail) notFound("Grooming job")
    assertSiteAccess(session, detail.booking.siteId)
    ok(res, {
      id: detail.booking.id,
      reference: detail.booking.reference,
      startAt: detail.booking.startAt,
      status: detail.booking.status,
      categoryName: detail.category.name,
      groomNotes: detail.booking.groomNotes,
      haircutPhotoUrl: detail.booking.haircutPhotoUrl,
      haircutPhotoName: detail.booking.haircutPhotoName,
      extraChargeFlagged: detail.booking.extraChargeFlagged,
      clientName: `${detail.client.firstName} ${detail.client.lastName}`,
      dog: detail.dog
        ? {
            id: detail.dog.id,
            name: detail.dog.name,
            breed: detail.dog.breed,
            weightKg: detail.dog.weightKg,
            weightBand: null,
            photoUrl: detail.dog.photoUrl,
            haircutNotes: detail.dog.haircutNotes,
            flags: detail.dog.flags,
          }
        : null,
      previousCuts: detail.dog
        ? await Promise.all(
            (
              await query(
                `select b.id, b.start_at, b.groom_notes, b.haircut_photo_path, c.name as category_name
                 from public.bookings b
                 join public.service_categories c on c.id = b.category_id
                 where b.dog_id = $1 and b.id <> $2 and c.service_line = 'grooming' and b.start_at < $3
                 order by b.start_at desc limit 5`,
                [detail.dog.id, detail.booking.id, detail.booking.startAt]
              )
            ).rows.map(async (row) => ({
              id: row.id,
              startAt: new Date(row.start_at).toISOString(),
              categoryName: row.category_name,
              notes: row.groom_notes,
              photoUrl: await signedOrNull("groom-photos", row.haircut_photo_path),
            }))
          )
        : [],
      extraOptions: await extraOptionsFor(detail.booking.id, detail.booking.categoryId, detail.category.serviceLine, detail.dog?.weightKg ?? null),
      canMarkReady: detail.booking.status === "confirmed" || detail.booking.status === "checked_in",
    })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/grooming/:id/notes", async (req, res, next) => {
  try {
    await requireCapability(req, "grooming.view")
    const data = parseInput(z.object({ notes: z.string().max(2000) }), req.body)
    await query("update public.bookings set groom_notes = $2, updated_at = now() where id = $1", [req.params.id, data.notes])
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

staffRouter.delete("/grooming/:id/photo", async (req, res, next) => {
  try {
    await requireCapability(req, "grooming.view")
    await query("update public.bookings set haircut_photo_path = null, haircut_photo_name = null, updated_at = now() where id = $1", [req.params.id])
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/grooming/:id/ready", async (req, res, next) => {
  try {
    await requireCapability(req, "grooming.view")
    const booking = await query("select status from public.bookings where id = $1", [req.params.id])
    if (!booking.rowCount) notFound("Grooming job")
    if (!["confirmed", "checked_in"].includes(booking.rows[0].status)) {
      throw new AppError(422, "VALIDATION_ERROR", "This groom can't be marked ready.")
    }
    await query("update public.bookings set status = 'ready_for_pickup', updated_at = now() where id = $1", [req.params.id])
    ok(res, { id: req.params.id, status: "ready_for_pickup" })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/grooming/:id/flag", async (req, res, next) => {
  try {
    await requireCapability(req, "grooming.view")
    const data = parseInput(z.object({ flagged: z.boolean() }), req.body)
    await query("update public.bookings set extra_charge_flagged = $2, updated_at = now() where id = $1", [req.params.id, data.flagged])
    ok(res, { id: req.params.id, extraChargeFlagged: data.flagged })
  } catch (error) {
    next(error)
  }
})

staffRouter.get("/transport", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "transport.view")
    if (!session.activeSiteId) forbidden()
    const date = String(req.query.date ?? "")
    const zone = await query("select name from public.transport_zones where hub_site_id = $1", [session.activeSiteId])
    const bookings = await query("select * from public.bookings where site_id = $1 and status not in ('cancelled','no_show')", [session.activeSiteId])
    const stops = async (leg: "pickup" | "dropoff") => {
      const items = []
      for (const booking of bookings.rows) {
        if (!(booking.transport_legs ?? []).includes(leg)) continue
        const onDate = leg === "pickup" ? toSydneyDate(booking.start_at) === date : toSydneyDate(booking.nights === 0 ? booking.start_at : booking.end_at) === date
        if (!onDate) continue
        const summary = await toSummary(booking)
        const client = await query("select * from public.clients where id = $1", [booking.client_id])
        const progress = await query("select status from public.transport_progress where booking_id = $1 and leg = $2", [booking.id, leg])
        items.push({
          bookingId: booking.id,
          reference: booking.reference,
          time: leg === "dropoff" ? new Date(booking.end_at).toISOString() : new Date(booking.start_at).toISOString(),
          dogName: summary.dogName,
          clientName: summary.clientName,
          phone: client.rows[0]?.phone ?? "",
          address: client.rowCount ? `${client.rows[0].address_line1}, ${client.rows[0].address_suburb} ${client.rows[0].address_postcode}` : "",
          notes: client.rows[0]?.notes?.trim() || "No instructions.",
          leg,
          status: progress.rows[0]?.status ?? "pending_pickup",
        })
      }
      return items
    }
    ok(res, {
      date,
      areaName: zone.rows[0]?.name ?? "No Doggy Bus run from this site",
      pickup: zone.rowCount ? await stops("pickup") : [],
      dropoff: zone.rowCount ? await stops("dropoff") : [],
    })
  } catch (error) {
    next(error)
  }
})

staffRouter.post("/transport/status", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "transport.view")
    const data = parseInput(
      z.object({
        bookingId: z.string().uuid(),
        leg: z.enum(["pickup", "dropoff"]),
        status: z.enum(["pending_pickup", "picked_up", "en_route", "dropped_off", "completed"]),
      }),
      req.body
    )
    const booking = await query("select site_id from public.bookings where id = $1", [data.bookingId])
    if (!booking.rowCount || booking.rows[0].site_id !== session.activeSiteId) forbidden()
    const current = await query("select status from public.transport_progress where booking_id = $1 and leg = $2", [data.bookingId, data.leg])
    const from = current.rows[0]?.status ?? "pending_pickup"
    if (from !== data.status && !(TRIP_NEXT[from] ?? []).includes(data.status)) {
      throw new AppError(409, "INVALID_STATUS", "That trip status change is not allowed.")
    }
    await query(
      `insert into public.transport_progress (booking_id, leg, status) values ($1,$2,$3)
       on conflict (booking_id, leg) do update set status = excluded.status, updated_at = now()`,
      [data.bookingId, data.leg, data.status]
    )
    ok(res, data)
  } catch (error) {
    next(error)
  }
})
