export type PortalHealth = "healthy" | "degraded" | "down" | "not_connected"

export function toPortalHealth(health: string): PortalHealth {
  if (health === "connected" || health === "healthy") return "healthy"
  if (health === "error" || health === "down") return "down"
  if (health === "degraded") return "degraded"
  return "not_connected"
}
