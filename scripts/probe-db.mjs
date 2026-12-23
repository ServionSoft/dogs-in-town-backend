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
  const who = await pool.query("select current_user, current_database(), version()")
  const tables = await pool.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'"
  )
  const authUsage = await pool.query("select has_schema_privilege(current_user, 'auth', 'USAGE') as ok")
  const authInsert = await pool.query(
    "select has_table_privilege(current_user, 'auth.users', 'INSERT') as ok"
  )
  const storageUsage = await pool.query(
    "select has_schema_privilege(current_user, 'storage', 'USAGE') as ok"
  )
  console.log(
    JSON.stringify({
      user: who.rows[0].current_user,
      database: who.rows[0].current_database,
      publicTables: tables.rows[0].n,
      authUsage: authUsage.rows[0].ok,
      authInsert: authInsert.rows[0].ok,
      storageUsage: storageUsage.rows[0].ok,
    })
  )
} finally {
  await pool.end()
}
