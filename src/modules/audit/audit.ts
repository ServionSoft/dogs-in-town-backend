import { query } from "../../database/pool.js"
import type { Session } from "../auth/session.js"

export async function recordAudit(
  session: Session,
  input: { action: string; entityType: string; entityId: string; summary: string; siteId?: string | null }
) {
  await query(
    `insert into public.audit_logs (actor_id, actor_role, site_id, action, entity_type, entity_id, summary)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [session.userId, session.role, input.siteId ?? session.activeSiteId, input.action, input.entityType, input.entityId, input.summary]
  )
}
