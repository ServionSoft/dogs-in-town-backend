import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const CA_FILE = "supabase-prod-ca-2021.crt"

function existing(candidate: string) {
  return fs.existsSync(candidate) ? candidate : null
}

export function resolveDatabaseSslCaPath(configured = process.env.DATABASE_SSL_CA) {
  if (configured) {
    const resolved = path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured)
    const found = existing(resolved)
    if (found) return found
  }

  const fromCwd = existing(path.resolve(process.cwd(), "certs", CA_FILE))
  if (fromCwd) return fromCwd

  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 6; i += 1) {
    const found = existing(path.join(dir, "certs", CA_FILE))
    if (found) return found
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  return null
}
