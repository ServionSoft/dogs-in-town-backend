import fs from "node:fs"
import pg from "pg"

function loadEnv(path) {
  const env = {}
  for (const line of fs.readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#") || !line.includes("=")) continue
    const index = line.indexOf("=")
    env[line.slice(0, index)] = line.slice(index + 1)
  }
  return env
}

function poolConfig(raw) {
  const match = raw.match(/^postgres(?:ql)?:\/\/([^:]+):(.+)@([^:/]+):(\d+)\/([^?]+)/)
  if (!match) throw new Error("Could not parse database URL")
  return {
    user: decodeURIComponent(match[1]),
    password: match[2],
    host: match[3],
    port: Number(match[4]),
    database: match[5],
    ssl: { rejectUnauthorized: false },
  }
}

const env = loadEnv(".env")
const pool = new pg.Pool(poolConfig(env.database_url || env.APP_DATABASE_URL))
try {
  const tables = await pool.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'"
  )
  const rls = await pool.query(
    "select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity"
  )
  const buckets = await pool.query("select id, public from storage.buckets order by id")
  console.log(JSON.stringify({ tables: tables.rows[0].n, rls: rls.rows[0].n, buckets: buckets.rows }))
} finally {
  await pool.end()
}
