import fs from "node:fs"
import path from "node:path"

import { pool, query } from "../src/database/pool.js"

type ClientRow = {
  externalId: string
  firstName: string
  lastName: string
  email: string
  phone: string
  homeSiteId: string
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T
}

async function importClients(filePath: string) {
  const rows = readJson<ClientRow[]>(filePath)
  let inserted = 0
  let matched = 0
  for (const row of rows) {
    const existing = await query("select id from public.clients where lower(email) = lower($1) and deleted_at is null", [row.email])
    if (existing.rowCount) {
      matched += 1
      continue
    }
    await query(
      `insert into public.clients (first_name, last_name, email, phone, home_site_id)
       values ($1,$2,$3,$4,$5)`,
      [row.firstName, row.lastName, row.email.toLowerCase(), row.phone, row.homeSiteId]
    )
    inserted += 1
  }
  return { source: rows.length, inserted, matched }
}

async function main() {
  const dir = process.env.MIGRATION_SOURCE_DIR
  if (!dir) {
    throw new Error("Set MIGRATION_SOURCE_DIR to the folder that contains clients.json exported from the agreed source.")
  }
  const clientsFile = path.join(dir, "clients.json")
  if (!fs.existsSync(clientsFile)) {
    throw new Error("clients.json is missing from MIGRATION_SOURCE_DIR.")
  }
  const clients = await importClients(clientsFile)
  console.log(JSON.stringify({ clients }, null, 2))
}

main()
  .then(async () => {
    await pool.end()
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : "Migration import failed")
    await pool.end()
    process.exit(1)
  })
