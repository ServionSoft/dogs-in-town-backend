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
  const users = await pool.query(
    `select column_name, is_nullable, data_type
     from information_schema.columns
     where table_schema = 'auth' and table_name = 'users'
     order by ordinal_position`
  )
  const identities = await pool.query(
    `select column_name, is_nullable, data_type
     from information_schema.columns
     where table_schema = 'auth' and table_name = 'identities'
     order by ordinal_position`
  )
  const requiredUsers = users.rows.filter((row) => row.is_nullable === "NO").map((row) => row.column_name)
  const requiredIdentities = identities.rows.filter((row) => row.is_nullable === "NO").map((row) => row.column_name)
  console.log(JSON.stringify({ requiredUsers, requiredIdentities, userCount: (await pool.query("select count(*)::int as n from auth.users")).rows[0].n }))
} finally {
  await pool.end()
}
