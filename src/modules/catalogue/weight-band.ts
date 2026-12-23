import { query } from "../../database/pool.js"

export async function weightBandLabel(categoryId: string, weightKg: number | null) {
  if (weightKg === null) return null
  const bands = await query<{ label: string; min_kg: string; max_kg: string | null }>(
    "select label, min_kg, max_kg from public.service_weight_bands where category_id = $1 order by sort_order",
    [categoryId]
  )
  const match = bands.rows.find((band) => weightKg >= Number(band.min_kg) && (band.max_kg === null || weightKg <= Number(band.max_kg)))
  return match?.label ?? null
}
