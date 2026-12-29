import { Router } from "express"

import { env } from "../../config/env.js"
import { ok } from "../../shared/http.js"
import { loadSettings, publicSettings } from "./settings.js"

export const platformRouter = Router()

function logoUrl(path: string | null) {
  if (!path) return null
  return `${env.supabaseUrl}/storage/v1/object/public/brand-assets/${path}`
}

platformRouter.get("/settings", async (_req, res, next) => {
  try {
    const settings = await loadSettings()
    ok(res, publicSettings(settings, logoUrl(settings.logoPath)))
  } catch (error) {
    next(error)
  }
})
