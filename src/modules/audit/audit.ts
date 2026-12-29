import type { PoolClient } from "pg"

import { query } from "../../database/pool.js"
import type { Session } from "../auth/session.js"

const SENSITIVE = /password|token|otp|code|secret|authorization|card/i

function sanitizeMetadata(value: unknown): unknown {
  if (!value || typeof value !== "object") return value ?? null
  if (Array.isArray(value)) return value.map(sanitizeMetadata)
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = SENSITIVE.test(key) ? "[redacted]" : sanitizeMetadata(item)
  }
  return output
}

export async function recordAudit(
  session: Session,
  input: {
    action: string
    entityType: string
    entityId: string
    summary: string
    siteId?: string | null
    metadata?: Record<string, unknown> | null
    requestId?: string | null
  },
  client?: PoolClient
) {
  const run = client ? client.query.bind(client) : query
  await run(
    `insert into public.audit_logs (actor_id, actor_role, site_id, action, entity_type, entity_id, summary, metadata, request_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
    [
      session.userId,
      session.role,
      input.siteId ?? session.activeSiteId,
      input.action,
      input.entityType,
      input.entityId,
      input.summary,
      input.metadata ? JSON.stringify(sanitizeMetadata(input.metadata)) : null,
      input.requestId ?? null,
    ]
  )
}
