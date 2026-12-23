import { query } from "../../database/pool.js"

export async function clientHasCard(clientId: string) {
  const cards = await query("select 1 from public.payment_methods where client_id = $1 and deleted_at is null limit 1", [clientId])
  return Boolean(cards.rowCount)
}

export async function defaultCard(clientId: string) {
  const cards = await query<{ id: string; brand: string; last4: string; exp_month: number; exp_year: number; is_default: boolean }>(
    `select id, brand, last4, exp_month, exp_year, is_default
     from public.payment_methods
     where client_id = $1 and deleted_at is null
     order by is_default desc, created_at desc
     limit 1`,
    [clientId]
  )
  const row = cards.rows[0]
  if (!row) return null
  return {
    id: row.id,
    brand: row.brand,
    last4: row.last4,
    expMonth: row.exp_month,
    expYear: row.exp_year,
    isDefault: row.is_default,
  }
}
