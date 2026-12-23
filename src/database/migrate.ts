import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { pool } from "./pool.js"

const here = path.dirname(fileURLToPath(import.meta.url))
const migrationsDir = path.resolve(here, "../../supabase/migrations")

async function migrate() {
  await pool.query(`
    create table if not exists public.schema_migrations (
      id text primary key,
      applied_at timestamptz not null default now()
    )
  `)

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort()

  for (const file of files) {
    const applied = await pool.query("select 1 from public.schema_migrations where id = $1", [file])
    if (applied.rowCount) {
      console.log(`skip ${file}`)
      continue
    }
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8")
    const client = await pool.connect()
    try {
      await client.query("BEGIN")
      await client.query(sql)
      await client.query("insert into public.schema_migrations (id) values ($1)", [file])
      await client.query("COMMIT")
      console.log(`applied ${file}`)
    } catch (error) {
      await client.query("ROLLBACK")
      throw error
    } finally {
      client.release()
    }
  }
}

migrate()
  .then(async () => {
    await pool.end()
  })
  .catch(async (error) => {
    console.error(error instanceof Error ? error.message : "Migration failed")
    await pool.end()
    process.exit(1)
  })
