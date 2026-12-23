import type { Request } from "express"

import { query } from "../database/pool.js"

export async function readIdempotent(req: Request) {
  const key = req.header("Idempotency-Key")
  if (!key) return null
  const rows = await query<{ response: unknown }>("select response from public.idempotency_keys where key = $1", [key])
  return rows.rows[0]?.response ?? null
}

export async function writeIdempotent(req: Request, actorId: string | null, response: unknown) {
  const key = req.header("Idempotency-Key")
  if (!key) return
  await query(
    `insert into public.idempotency_keys (key, actor_id, response)
     values ($1,$2,$3::jsonb)
     on conflict (key) do nothing`,
    [key, actorId, JSON.stringify(response)]
  )
}
