import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

import pg from "pg"

import { env } from "../config/env.js"

function sslConfig() {
  if (!env.databaseSslRejectUnauthorized) {
    return { rejectUnauthorized: false }
  }
  const configured = process.env.DATABASE_SSL_CA
  const fallback = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../certs/supabase-prod-ca-2021.crt")
  const caPath = configured || fallback
  if (!fs.existsSync(caPath)) {
    throw new Error("DATABASE_SSL_CA is missing. Provide the Supabase CA certificate to verify TLS.")
  }
  return { rejectUnauthorized: true, ca: fs.readFileSync(caPath, "utf8") }
}

function poolConfig(raw: string): pg.PoolConfig {
  const match = raw.match(/^postgres(?:ql)?:\/\/([^:]+):(.+)@([^:/]+):(\d+)\/([^?]+)/)
  if (!match) {
    throw new Error("DATABASE_URL could not be parsed")
  }
  return {
    user: decodeURIComponent(match[1]),
    password: match[2],
    host: match[3],
    port: Number(match[4]),
    database: match[5],
    ssl: sslConfig(),
    max: 10,
  }
}

export const pool = new pg.Pool(poolConfig(env.databaseUrl))

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = []
) {
  return pool.query<T>(text, params)
}

export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    const result = await fn(client)
    await client.query("COMMIT")
    return result
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}
