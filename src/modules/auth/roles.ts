import { query } from "../../database/pool.js"
import { validation } from "../../shared/errors.js"
import { ALL_CAPABILITIES, type Capability } from "./permissions.js"

export async function listStaffRoles() {
  const rows = await query<{ slug: string; label: string; is_system: boolean; all_sites: boolean }>(
    "select slug, label, is_system, all_sites from public.platform_roles where deleted_at is null order by is_system desc, label"
  )
  return rows.rows
}

export async function staffRoleExists(slug: string) {
  const row = await query("select slug from public.platform_roles where slug = $1 and deleted_at is null", [slug])
  return Boolean(row.rowCount)
}

export async function roleHasAllSites(slug: string) {
  if (slug === "admin") return true
  const row = await query<{ all_sites: boolean }>(
    "select all_sites from public.platform_roles where slug = $1 and deleted_at is null",
    [slug]
  )
  return Boolean(row.rows[0]?.all_sites)
}

export function assertKnownCapabilities(values: string[]) {
  for (const value of values) {
    if (!ALL_CAPABILITIES.includes(value as Capability)) validation(`Unknown capability: ${value}`)
  }
}
