import { env } from "../../src/config/env.js"
import { pool } from "../../src/database/pool.js"
import { createAuthUser } from "../../src/modules/auth/supabase-auth.js"

const ACCOUNTS = [
  { email: "admin@dogsintown.local", name: "Local Admin", role: "admin", sites: ["alexandria", "marrickville", "paddington", "edgecliff", "zetland"] },
  { email: "manager.paddington@dogsintown.local", name: "Paddington Manager", role: "manager", sites: ["paddington"] },
  { email: "desk.paddington@dogsintown.local", name: "Paddington Desk", role: "front_desk", sites: ["paddington"] },
  { email: "desk.alexandria@dogsintown.local", name: "Alexandria Desk", role: "front_desk", sites: ["alexandria"] },
  { email: "groomer.paddington@dogsintown.local", name: "Paddington Groomer", role: "groomer", sites: ["paddington"] },
  { email: "driver.paddington@dogsintown.local", name: "Paddington Driver", role: "driver", sites: ["paddington"] },
] as const

async function seed() {
  if (!env.seedDevAccounts) {
    throw new Error("SEED_DEV_ACCOUNTS is not enabled.")
  }
  if (!env.seedDevPassword || env.seedDevPassword.length < 8) {
    throw new Error("SEED_DEV_PASSWORD must be at least 8 characters.")
  }
  for (const account of ACCOUNTS) {
    const existing = await pool.query("select id, auth_user_id from public.staff_users where lower(email) = $1", [account.email])
    let staffId = existing.rows[0]?.id as string | undefined
    if (!staffId) {
      const authUserId = await createAuthUser(account.email, env.seedDevPassword)
      const created = await pool.query<{ id: string }>(
        "insert into public.staff_users (auth_user_id, name, email, role, active) values ($1,$2,$3,$4,true) returning id",
        [authUserId, account.name, account.email, account.role]
      )
      staffId = created.rows[0].id
    }
    await pool.query("delete from public.staff_site_assignments where staff_id = $1", [staffId])
    for (const siteId of account.sites) {
      await pool.query("insert into public.staff_site_assignments (staff_id, site_id) values ($1,$2) on conflict do nothing", [staffId, siteId])
    }
  }
  await pool.end()
}

seed().catch((error) => {
  console.error(error instanceof Error ? error.message : "Seed failed")
  process.exit(1)
})
