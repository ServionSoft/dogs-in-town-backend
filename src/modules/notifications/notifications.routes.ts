import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { requireSession } from "../auth/session.js"

export const notificationsRouter = Router()
notificationsRouter.use(requireAuth)

function recipient(session: { role: string; userId: string }) {
  return {
    kind: session.role === "client" ? "client" : "staff",
    id: session.userId,
  }
}

notificationsRouter.get("/", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const owner = recipient(session)
    const page = Math.max(1, Number(req.query.page ?? 1))
    const unreadOnly = String(req.query.unread ?? "") === "true"
    const rows = await query(
      `select * from public.notifications
       where recipient_kind = $1 and recipient_id = $2
         and ($3::boolean is not true or read_at is null)
       order by created_at desc`,
      [owner.kind, owner.id, unreadOnly]
    )
    const unread = await query<{ n: string }>(
      "select count(*)::text as n from public.notifications where recipient_kind = $1 and recipient_id = $2 and read_at is null",
      [owner.kind, owner.id]
    )
    const start = (page - 1) * 20
    ok(res, {
      items: rows.rows.slice(start, start + 20).map((row) => ({
        id: row.id,
        type: row.type,
        category: row.category,
        title: row.title,
        body: row.body,
        href: row.href,
        readAt: row.read_at ? new Date(row.read_at).toISOString() : null,
        createdAt: new Date(row.created_at).toISOString(),
      })),
      page,
      pageSize: 20,
      total: rows.rowCount,
      unreadCount: Number(unread.rows[0].n),
    })
  } catch (error) {
    next(error)
  }
})

notificationsRouter.post("/read-all", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const owner = recipient(session)
    await query(
      `update public.notifications set read_at = now(), updated_at = now()
       where recipient_kind = $1 and recipient_id = $2 and read_at is null`,
      [owner.kind, owner.id]
    )
    ok(res, { updated: true })
  } catch (error) {
    next(error)
  }
})

notificationsRouter.post("/:id/read", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const owner = recipient(session)
    const updated = await query(
      `update public.notifications set read_at = coalesce(read_at, now()), updated_at = now()
       where id = $1 and recipient_kind = $2 and recipient_id = $3 returning id, read_at`,
      [req.params.id, owner.kind, owner.id]
    )
    if (!updated.rowCount) notFound("Notification")
    ok(res, { id: updated.rows[0].id, readAt: new Date(updated.rows[0].read_at).toISOString() })
  } catch (error) {
    next(error)
  }
})

notificationsRouter.get("/preferences", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const owner = recipient(session)
    await query(
      `insert into public.notification_preferences (recipient_kind, recipient_id)
       values ($1,$2) on conflict (recipient_kind, recipient_id) do nothing`,
      [owner.kind, owner.id]
    )
    const row = await query("select * from public.notification_preferences where recipient_kind = $1 and recipient_id = $2", [
      owner.kind,
      owner.id,
    ])
    ok(res, {
      emailEnabled: row.rows[0].email_enabled,
      inAppEnabled: row.rows[0].in_app_enabled,
      bookingUpdates: row.rows[0].booking_updates,
      paymentUpdates: row.rows[0].payment_updates,
      accountUpdates: row.rows[0].account_updates,
      operationalUpdates: row.rows[0].operational_updates,
    })
  } catch (error) {
    next(error)
  }
})

notificationsRouter.patch("/preferences", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const owner = recipient(session)
    const data = parseInput(
      z.object({
        emailEnabled: z.boolean(),
        inAppEnabled: z.boolean(),
        bookingUpdates: z.boolean(),
        paymentUpdates: z.boolean(),
        accountUpdates: z.boolean(),
        operationalUpdates: z.boolean(),
      }),
      req.body
    )
    await query(
      `insert into public.notification_preferences (
         recipient_kind, recipient_id, email_enabled, in_app_enabled, booking_updates, payment_updates, account_updates, operational_updates
       ) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (recipient_kind, recipient_id) do update set
         email_enabled = excluded.email_enabled,
         in_app_enabled = excluded.in_app_enabled,
         booking_updates = excluded.booking_updates,
         payment_updates = excluded.payment_updates,
         account_updates = excluded.account_updates,
         operational_updates = excluded.operational_updates,
         updated_at = now()`,
      [
        owner.kind,
        owner.id,
        data.emailEnabled,
        data.inAppEnabled,
        data.bookingUpdates,
        data.paymentUpdates,
        data.accountUpdates,
        data.operationalUpdates,
      ]
    )
    ok(res, data)
  } catch (error) {
    next(error)
  }
})

notificationsRouter.get("/deliveries", async (req, res, next) => {
  try {
    const session = requireSession(req)
    if (session.role !== "admin") {
      const owner = recipient(session)
      const rows = await query(
        `select id, channel, status, attempts, last_error, created_at
         from public.notification_deliveries
         where recipient_kind = $1 and recipient_id = $2
         order by created_at desc limit 50`,
        [owner.kind, owner.id]
      )
      ok(res, rows.rows)
      return
    }
    const rows = await query(
      `select id, recipient_kind, channel, status, provider, attempts, last_error, created_at
       from public.notification_deliveries order by created_at desc limit 100`
    )
    ok(res, rows.rows)
  } catch (error) {
    next(error)
  }
})
