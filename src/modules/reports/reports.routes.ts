import { Router } from "express"
import { z } from "zod"

import { query } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { addDays } from "../../shared/dates.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { hasCapability, requireCapability, requireSession } from "../auth/session.js"
import { listSites } from "../catalogue/catalogue.service.js"
import {
  dailyMetrics,
  depositsReport,
  inactivePackagesReport,
  introReport,
  lapsedReport,
  membershipsReport,
  noShowsReport,
  overviewReport,
  retentionReport,
  type ReportWindow,
} from "./report.service.js"
import { daysBetween, LINES, SERVICE_LINE_LABELS } from "./report-window.js"

const querySchema = z.object({
  siteIds: z.array(z.string()).optional(),
  serviceLines: z.array(z.enum(LINES)).optional(),
  from: z.string(),
  to: z.string(),
  compare: z.boolean().optional(),
})

export const reportsRouter = Router()
reportsRouter.use(requireAuth)

async function allowedSites(req: Parameters<typeof requireSession>[0]) {
  const session = await requireCapability(req, "reports.view")
  const all = session.role === "admin" || (await hasCapability(session, "reports.all_sites"))
  const sites = await listSites()
  return all ? sites : sites.filter((site) => session.siteIds.includes(site.id))
}

async function windowOf(req: Parameters<typeof requireSession>[0]): Promise<ReportWindow> {
  const data = parseInput(querySchema, req.method === "GET" ? {
    from: req.query.from,
    to: req.query.to,
    siteIds: typeof req.query.siteIds === "string" ? req.query.siteIds.split(",") : undefined,
    serviceLines: typeof req.query.serviceLines === "string" ? req.query.serviceLines.split(",") : undefined,
    compare: req.query.compare !== "false",
  } : req.body)
  const sites = await allowedSites(req)
  const allowed = sites.map((site) => site.id)
  const previousTo = addDays(data.from, -1)
  const span = daysBetween(data.from, data.to)
  return {
    sites,
    siteIds: data.siteIds?.length ? data.siteIds.filter((id) => allowed.includes(id)) : allowed,
    serviceLines: data.serviceLines,
    from: data.from,
    to: data.to,
    compare: data.compare !== false,
    previousFrom: addDays(previousTo, -span),
    previousTo,
  }
}

reportsRouter.get("/filters", async (req, res, next) => {
  try {
    const session = requireSession(req)
    const sites = await allowedSites(req)
    ok(res, {
      sites: sites.map((site) => ({ id: site.id, name: site.name })),
      serviceLines: LINES.map((id) => ({ id, label: SERVICE_LINE_LABELS[id] })),
      managerScope: session.role === "manager" ? ((await hasCapability(session, "reports.all_sites")) ? "all" : "assigned") : null,
      refreshedAt: new Date().toISOString(),
    })
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/overview", async (req, res, next) => {
  try {
    ok(res, await overviewReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/no-shows", async (req, res, next) => {
  try {
    ok(res, await noShowsReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/deposits", async (req, res, next) => {
  try {
    ok(res, await depositsReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/lapsed", async (req, res, next) => {
  try {
    ok(res, await lapsedReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/inactive-packages", async (req, res, next) => {
  try {
    ok(res, await inactivePackagesReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/memberships", async (req, res, next) => {
  try {
    ok(res, await membershipsReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/retention", async (req, res, next) => {
  try {
    ok(res, await retentionReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/intro", async (req, res, next) => {
  try {
    ok(res, await introReport(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.post("/daily", async (req, res, next) => {
  try {
    ok(res, await dailyMetrics(await windowOf(req)))
  } catch (error) {
    next(error)
  }
})

reportsRouter.get("/export", async (req, res, next) => {
  try {
    await requireCapability(req, "reports.view")
    const from = String(req.query.from ?? "")
    const to = String(req.query.to ?? "")
    const siteIds = typeof req.query.siteIds === "string" ? req.query.siteIds.split(",").filter(Boolean) : undefined
    const rows = await query(
      `select b.reference, b.status, b.start_at, b.site_id, b.price_cents, c.name as service_name
       from public.bookings b
       join public.service_categories c on c.id = b.category_id
       where ($1 = '' or (b.start_at at time zone 'Australia/Sydney')::date >= $1::date)
         and ($2 = '' or (b.start_at at time zone 'Australia/Sydney')::date <= $2::date)
         and ($3::text[] is null or b.site_id = any($3))
       order by b.start_at`,
      [from, to, siteIds ?? null]
    )
    const csv = [
      "reference,status,startAt,siteId,service,priceCents",
      ...rows.rows.map((row) =>
        `${row.reference},${row.status},${new Date(row.start_at).toISOString()},${row.site_id},${row.service_name},${row.price_cents}`
      ),
    ].join("\n")
    res.setHeader("Content-Type", "text/csv")
    res.send(csv)
  } catch (error) {
    next(error)
  }
})
