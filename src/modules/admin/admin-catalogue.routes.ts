import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { requireCapability, requireSession } from "../auth/session.js"
import { currentTerms, getRules, listIntakeQuestions, listPackageCategories, listPackageProducts } from "../catalogue/catalogue.service.js"

const dollars = z.union([z.number().int().nonnegative(), z.string()]).transform((value) =>
  typeof value === "number" ? value : Math.round(Number(value) * 100)
)

export const adminCatalogueRouter = Router()
adminCatalogueRouter.use(requireAuth)

adminCatalogueRouter.patch("/sites/:id", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(60),
        address: z.string().trim().min(3).max(120),
        suburb: z.string().trim().min(2).max(60),
        postcode: z.string().regex(/^\d{4}$/),
        openingHours: z.string().trim().min(3).max(200),
        categoryIds: z.array(z.string()).min(1),
        isTransportHub: z.boolean(),
        acuityCalendarId: z.string().trim().max(80),
        dayCapacity: z.number().int().min(1).max(500),
      }),
      req.body
    )
    const site = await query("select id from public.sites where id = $1", [req.params.id])
    if (!site.rowCount) notFound("Site")
    await withTransaction(async (client) => {
      await client.query(
        `update public.sites set name=$2, address=$3, suburb=$4, postcode=$5, opening_hours=$6,
           is_transport_hub=$7, acuity_calendar_id=$8, updated_at=now() where id=$1`,
        [req.params.id, data.name, data.address, data.suburb, data.postcode, data.openingHours, data.isTransportHub, data.acuityCalendarId]
      )
      await client.query(
        `insert into public.site_capacity (site_id, day_capacity) values ($1,$2)
         on conflict (site_id) do update set day_capacity = excluded.day_capacity, updated_at = now()`,
        [req.params.id, data.dayCapacity]
      )
      await client.query("delete from public.site_categories where site_id = $1", [req.params.id])
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.site_categories (site_id, category_id) values ($1,$2)", [req.params.id, categoryId])
      }
    })
    await recordAudit(session, { action: "catalogue.update", entityType: "site", entityId: req.params.id, summary: `Updated site ${data.name}.`, siteId: req.params.id })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/services/:id/content", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        shortDescription: z.string().trim().min(2).max(280),
        details: z.array(z.string()).optional(),
        detailsText: z.string().optional(),
        sortOrder: z.number().int().min(0).max(99),
        visible: z.boolean(),
        imageUrl: z.string().nullable(),
      }),
      req.body
    )
    const details = data.details ?? (data.detailsText ?? "").split("\n").map((line) => line.trim()).filter(Boolean)
    const updated = await query(
      `update public.service_categories set name=$2, short_description=$3, details=$4::jsonb, sort_order=$5, visible=$6, image_url=$7, updated_at=now()
       where id=$1 returning id`,
      [req.params.id, data.name, data.shortDescription, JSON.stringify(details), data.sortOrder, data.visible, data.imageUrl || null]
    )
    if (!updated.rowCount) notFound("Service")
    await recordAudit(session, { action: "catalogue.update", entityType: "category", entityId: req.params.id, summary: `Updated ${data.name}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/services/:id/commercial", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        flow: z.enum(["instant", "request"]),
        paymentMode: z.enum(["full", "deposit"]),
        deposit: z.union([z.string(), z.number()]).optional(),
        depositBasis: z.enum(["per_dog", "per_dog_per_night"]).nullable(),
        calendarName: z.string().trim().min(2).max(80),
        rulesText: z.string().max(2000).optional(),
        rules: z.array(z.string()).optional(),
        minNoticeDays: z.number().int().min(0).max(60),
        minWeightKg: z.number().nullable(),
        newClientsOnly: z.boolean(),
        requiresIntro: z.boolean(),
      }),
      req.body
    )
    const rules = data.rules ?? (data.rulesText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const depositCents = data.paymentMode === "full" ? null : Math.round(Number(data.deposit ?? 0) * (typeof data.deposit === "string" && data.deposit.includes(".") ? 100 : 1))
    if (data.paymentMode === "deposit" && !data.depositBasis) validation("Choose how the deposit is charged.")
    const updated = await query(
      `update public.service_categories set flow=$2, payment_mode=$3, deposit_cents=$4, deposit_basis=$5, calendar_name=$6,
         rules=$7::jsonb, min_notice_days=$8, min_weight_kg=$9, new_clients_only=$10, requires_intro=$11, updated_at=now()
       where id=$1 returning id`,
      [req.params.id, data.flow, data.paymentMode, data.paymentMode === "full" ? null : depositCents, data.paymentMode === "full" ? null : data.depositBasis, data.calendarName, JSON.stringify(rules), data.minNoticeDays, data.minWeightKg, data.newClientsOnly, data.requiresIntro]
    )
    if (!updated.rowCount) notFound("Service")
    await recordAudit(session, { action: "catalogue.update", entityType: "category", entityId: req.params.id, summary: "Updated service pricing." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/services/:id/variants/:variantId", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        price: dollars,
        durationMinutes: z.number().int().min(15).max(2880),
        acuityAppointmentTypeId: z.string().trim().min(1).max(80),
        isFromPrice: z.boolean(),
        dogCount: z.union([z.literal(1), z.literal(2)]),
      }),
      req.body
    )
    const updated = await query(
      `update public.service_variants set price_cents=$3, duration_minutes=$4, acuity_appointment_type_id=$5, is_from_price=$6, dog_count=$7, updated_at=now()
       where id=$2 and category_id=$1 returning id`,
      [req.params.id, req.params.variantId, data.price, data.durationMinutes, data.acuityAppointmentTypeId, data.isFromPrice, data.dogCount]
    )
    if (!updated.rowCount) notFound("Variant")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "variant", entityId: String(req.params.variantId), summary: "Updated a service variant." })
    ok(res, { id: req.params.variantId })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/services/:id/bands/:bandId", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ label: z.string().trim().min(1).max(40), minKg: z.number(), maxKg: z.number().nullable() }), req.body)
    if (data.maxKg !== null && data.maxKg < data.minKg) validation("The maximum weight must be at least the minimum.")
    const updated = await query(
      "update public.service_weight_bands set label=$3, min_kg=$4, max_kg=$5 where category_id=$1 and id=$2 returning id",
      [req.params.id, req.params.bandId, data.label, data.minKg, data.maxKg]
    )
    if (!updated.rowCount) notFound("Weight band")
    await query("update public.service_variants set name=$3, updated_at=now() where category_id=$1 and weight_band_id=$2", [
      req.params.id,
      req.params.bandId,
      data.label,
    ])
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "weight_band", entityId: String(req.params.bandId), summary: "Updated a weight band." })
    ok(res, { id: req.params.bandId })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/add-ons/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        price: dollars,
        isFromPrice: z.boolean(),
        paymentTiming: z.enum(["at_booking", "in_store"]),
        categoryIds: z.array(z.string()),
      }),
      req.body
    )
    await withTransaction(async (client) => {
      const updated = await client.query(
        "update public.add_ons set name=$2, price_cents=$3, is_from_price=$4, payment_timing=$5, updated_at=now() where id=$1 returning id",
        [req.params.id, data.name, data.price, data.isFromPrice, data.paymentTiming]
      )
      if (!updated.rowCount) notFound("Add-on")
      await client.query("delete from public.category_add_ons where add_on_id = $1", [req.params.id])
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.category_add_ons (category_id, add_on_id) values ($1,$2)", [categoryId, req.params.id])
      }
    })
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "add_on", entityId: String(req.params.id), summary: `Updated add-on ${data.name}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/packages/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        visits: z.union([z.literal(5), z.literal(10)]),
        validityMonths: z.number().int().min(1).max(36),
        price: dollars,
        dogCount: z.union([z.literal(1), z.literal(2)]),
        includesTransport: z.boolean(),
        includesAdventure: z.boolean(),
        dayType: z.enum(["full", "half", "adventure_only"]),
        categoryIds: z.array(z.string()),
        packageCategoryId: z.string().nullable(),
      }),
      req.body
    )
    await withTransaction(async (client) => {
      const updated = await client.query(
        `update public.package_products set name=$2, visits=$3, validity_months=$4, price_cents=$5, dog_count=$6,
           includes_transport=$7, includes_adventure=$8, day_type=$9, package_category_id=$10, updated_at=now()
         where id=$1 returning id`,
        [req.params.id, data.name, data.visits, data.validityMonths, data.price, data.dogCount, data.includesTransport, data.includesAdventure, data.dayType, data.packageCategoryId]
      )
      if (!updated.rowCount) notFound("Package")
      await client.query("delete from public.package_product_categories where product_id = $1", [req.params.id])
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.package_product_categories (product_id, category_id) values ($1,$2)", [req.params.id, categoryId])
      }
    })
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "package", entityId: String(req.params.id), summary: `Updated package ${data.name}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/memberships/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ weeklyPrice: dollars, visitsPerWeek: z.number().int().min(1).max(7), setupFee: dollars }), req.body)
    const updated = await query(
      "update public.membership_plans set weekly_price_cents=$2, visits_per_week=$3, setup_fee_cents=$4, updated_at=now() where id=$1 returning id",
      [req.params.id, data.weeklyPrice, data.visitsPerWeek, data.setupFee]
    )
    if (!updated.rowCount) notFound("Membership")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "membership_plan", entityId: String(req.params.id), summary: "Updated a membership plan." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/gift-card-products/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ amount: dollars }), req.body)
    const updated = await query("update public.gift_card_products set amount_cents=$2, updated_at=now() where id=$1 returning id", [
      req.params.id,
      data.amount,
    ])
    if (!updated.rowCount) notFound("Gift card")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "gift_card_product", entityId: String(req.params.id), summary: "Updated a gift card denomination." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.get("/gift-cards", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const rows = await query("select * from public.gift_cards order by created_at desc")
    ok(res, rows.rows.map((card) => ({
      id: card.id,
      code: card.code,
      amountCents: card.amount_cents,
      balanceCents: card.balance_cents,
      recipientName: card.recipient_name,
      createdAt: new Date(card.created_at).toISOString(),
    })))
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.get("/package-categories", async (req, res, next) => {
  try {
    if (req.query.includeArchived === "true") await requireCapability(req, "catalogue.manage")
    const categories = await listPackageCategories(req.query.includeArchived === "true")
    const products = await listPackageProducts()
    ok(res, categories.map((category) => ({
      ...category,
      packageCount: products.filter((product) => product.packageCategoryId === category.id).length,
    })))
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/package-categories", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ title: z.string().trim().min(2).max(60), description: z.string().trim().max(400), imageUrl: z.string() }), req.body)
    const sort = await query("select coalesce(max(sort_order),0)+1 as n from public.package_categories")
    const id = `pkgcat-${Date.now()}`
    await query(
      "insert into public.package_categories (id, title, description, image_url, sort_order) values ($1,$2,$3,$4,$5)",
      [id, data.title, data.description, data.imageUrl || null, sort.rows[0].n]
    )
    await recordAudit(requireSession(req), { action: "catalogue.create", entityType: "package_category", entityId: id, summary: `Created package category ${data.title}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/package-categories/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ title: z.string().trim().min(2).max(60), description: z.string().trim().max(400), imageUrl: z.string() }), req.body)
    const updated = await query(
      "update public.package_categories set title=$2, description=$3, image_url=$4, updated_at=now() where id=$1 returning id",
      [req.params.id, data.title, data.description, data.imageUrl || null]
    )
    if (!updated.rowCount) notFound("Package category")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "package_category", entityId: String(req.params.id), summary: `Updated package category ${data.title}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/package-categories/:id/move", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const direction = parseInput(z.object({ direction: z.enum(["up", "down"]) }), req.body).direction
    const rows = await query("select id, sort_order from public.package_categories order by sort_order, title")
    const index = rows.rows.findIndex((row) => row.id === req.params.id)
    if (index < 0) notFound("Package category")
    const target = direction === "up" ? index - 1 : index + 1
    if (target >= 0 && target < rows.rows.length) {
      const current = rows.rows[index]
      const swap = rows.rows[target]
      await query("update public.package_categories set sort_order=$2 where id=$1", [current.id, swap.sort_order])
      await query("update public.package_categories set sort_order=$2 where id=$1", [swap.id, current.sort_order])
    }
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "package_category", entityId: String(req.params.id), summary: "Reordered a package category." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/package-categories/:id/archive", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const archived = parseInput(z.object({ archived: z.boolean() }), req.body).archived
    const updated = await query("update public.package_categories set archived=$2, updated_at=now() where id=$1 returning id", [req.params.id, archived])
    if (!updated.rowCount) notFound("Package category")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "package_category", entityId: String(req.params.id), summary: archived ? "Archived a package category." : "Restored a package category." })
    ok(res, { id: req.params.id, archived })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/rules", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        memberDiscountPercent: z.number().int().min(0).max(100),
        longWeekendSurchargePercent: z.number().int().min(0).max(100),
        longWeekendDates: z.array(z.string()).optional(),
        longWeekendDatesText: z.string().optional(),
        groomingSeniorAge: z.number().int().min(1).max(25),
        groomingEntireMaleKg: z.number().int().min(1).max(80),
        lapsedWeeksByCategoryId: z.record(z.string(), z.number()).optional(),
        lapsedText: z.string().optional(),
        chargeLimitCents: z.number().int().nullable().optional(),
        chargeLimitText: z.string().optional(),
      }),
      req.body
    )
    const dates = data.longWeekendDates ?? (data.longWeekendDatesText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const lapsed = data.lapsedWeeksByCategoryId ?? Object.fromEntries(
      (data.lapsedText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
        const [categoryId, weeks] = line.split(/\s+/)
        return [categoryId, Number(weeks)]
      })
    )
    const chargeLimitCents = data.chargeLimitCents !== undefined
      ? data.chargeLimitCents
      : data.chargeLimitText?.trim()
        ? Math.round(Number(data.chargeLimitText) * 100)
        : null
    await query(
      `update public.catalogue_rules set member_discount_percent=$1, long_weekend_surcharge_percent=$2, long_weekend_dates=$3,
         grooming_senior_age=$4, grooming_entire_male_kg=$5, lapsed_weeks_by_category_id=$6::jsonb, charge_limit_cents=$7, updated_at=now()
       where id=1`,
      [data.memberDiscountPercent, data.longWeekendSurchargePercent, dates, data.groomingSeniorAge, data.groomingEntireMaleKg, JSON.stringify(lapsed), chargeLimitCents]
    )
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "rules", entityId: "1", summary: "Updated catalogue rules." })
    ok(res, { chargeLimitCents })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.get("/terms", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    ok(res, await currentTerms())
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.put("/terms/current", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const paragraphs = parseInput(z.object({ paragraphs: z.array(z.string()).optional(), paragraphsText: z.string().optional() }), req.body)
    const list = paragraphs.paragraphs ?? (paragraphs.paragraphsText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (!list.length) validation("Add at least one paragraph.")
    const current = await query("select version from public.terms_versions where is_current limit 1")
    if (!current.rowCount) notFound("Terms")
    await query("update public.terms_versions set paragraphs=$2::jsonb, updated_at=now() where version=$1", [current.rows[0].version, JSON.stringify(list)])
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "terms", entityId: current.rows[0].version, summary: "Updated the current terms." })
    ok(res, { version: current.rows[0].version })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/terms", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ version: z.string().trim().min(3).max(40), paragraphs: z.array(z.string()).optional(), paragraphsText: z.string().optional() }), req.body)
    const list = data.paragraphs ?? (data.paragraphsText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (!list.length) validation("Add at least one paragraph.")
    await query("update public.terms_versions set is_current = false")
    await query(
      "insert into public.terms_versions (version, paragraphs, published_at, is_current) values ($1,$2::jsonb, now(), true)",
      [data.version, JSON.stringify(list)]
    )
    await recordAudit(requireSession(req), { action: "catalogue.create", entityType: "terms", entityId: data.version, summary: `Published terms ${data.version}.` })
    ok(res, { version: data.version }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/forms/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        label: z.string().trim().min(2).max(120),
        kind: z.enum(["text", "textarea", "select", "photo"]),
        required: z.boolean(),
        options: z.array(z.string()).optional(),
        optionsText: z.string().optional(),
        description: z.string().trim().max(240),
        perBooking: z.boolean(),
        hidden: z.boolean(),
      }),
      req.body
    )
    const options = data.options ?? (data.optionsText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const updated = await query(
      `update public.intake_questions set label=$2, kind=$3, required=$4, options=$5::jsonb, description=$6, per_booking=$7, hidden=$8, updated_at=now()
       where id=$1 returning id`,
      [req.params.id, data.label, data.kind, data.required, JSON.stringify(data.kind === "select" ? options : []), data.description, data.perBooking, data.hidden]
    )
    if (!updated.rowCount) notFound("Question")
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "form", entityId: String(req.params.id), summary: "Updated an intake question." })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/forms", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        serviceLine: z.string(),
        label: z.string().trim().min(2).max(120),
        kind: z.enum(["text", "textarea", "select", "photo"]),
        required: z.boolean(),
        options: z.array(z.string()).optional(),
        optionsText: z.string().optional(),
        description: z.string().trim().max(240),
        perBooking: z.boolean(),
        hidden: z.boolean(),
      }),
      req.body
    )
    const options = data.options ?? (data.optionsText ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const count = await query("select count(*)::int as n from public.intake_questions where service_line = $1", [data.serviceLine])
    const questionKey = `custom-${count.rows[0].n + 1}`
    const id = `${data.serviceLine}:${questionKey}`
    await query(
      `insert into public.intake_questions (id, service_line, question_key, label, kind, required, options, description, per_booking, hidden, sort_order)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11)`,
      [id, data.serviceLine, questionKey, data.label, data.kind, data.required, JSON.stringify(data.kind === "select" ? options : []), data.description, data.perBooking, data.hidden, count.rows[0].n + 1]
    )
    await recordAudit(requireSession(req), { action: "catalogue.create", entityType: "form", entityId: id, summary: "Created an intake question." })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/transport-zones/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        suburbs: z.array(z.string()).optional(),
        suburbsText: z.string().optional(),
        pickupWindow: z.string().trim().min(3).max(40).optional(),
        dropoffWindow: z.string().trim().min(3).max(40).optional(),
      }),
      req.body
    )
    const suburbs = data.suburbs ?? (data.suburbsText ?? "").split(/[\n,]/).map((part) => part.trim()).filter(Boolean)
    await query(
      "update public.transport_zones set name=$2, pickup_window=coalesce($3, pickup_window), dropoff_window=coalesce($4, dropoff_window), updated_at=now() where id=$1",
      [req.params.id, data.name, data.pickupWindow ?? null, data.dropoffWindow ?? null]
    )
    await query("delete from public.transport_zone_suburbs where zone_id = $1", [req.params.id])
    for (const suburb of [...new Set(suburbs)]) {
      await query("insert into public.transport_zone_suburbs (zone_id, suburb) values ($1,$2)", [req.params.id, suburb])
    }
    await recordAudit(requireSession(req), { action: "catalogue.update", entityType: "transport_zone", entityId: String(req.params.id), summary: `Updated transport zone ${data.name}.` })
    ok(res, { id: req.params.id })
  } catch (error) {
    next(error)
  }
})

function slugId(prefix: string, name: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)
  return `${prefix}-${slug || "item"}-${Date.now().toString(36)}`
}

adminCatalogueRouter.post("/sites", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        id: z.string().trim().min(2).max(40).optional(),
        name: z.string().trim().min(2).max(60),
        address: z.string().trim().min(3).max(120),
        suburb: z.string().trim().min(2).max(60),
        postcode: z.string().regex(/^\d{4}$/),
        openingHours: z.string().trim().min(3).max(200),
        categoryIds: z.array(z.string()).min(1),
        isTransportHub: z.boolean(),
        acuityCalendarId: z.string().trim().max(80),
        dayCapacity: z.number().int().min(1).max(500),
      }),
      req.body
    )
    const id = data.id ?? slugId("site", data.name)
    await withTransaction(async (client) => {
      await client.query(
        `insert into public.sites (id, name, address, suburb, postcode, is_transport_hub, opening_hours, acuity_calendar_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, data.name, data.address, data.suburb, data.postcode, data.isTransportHub, data.openingHours, data.acuityCalendarId]
      )
      await client.query("insert into public.site_capacity (site_id, day_capacity) values ($1,$2)", [id, data.dayCapacity])
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.site_categories (site_id, category_id) values ($1,$2)", [id, categoryId])
      }
    })
    await recordAudit(session, { action: "catalogue.create", entityType: "site", entityId: id, summary: `Created site ${data.name}.`, siteId: id })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/services", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        shortDescription: z.string().trim().min(2).max(280),
        serviceLine: z.string().trim().min(2).max(40),
        flow: z.enum(["instant", "request"]),
        paymentMode: z.enum(["full", "deposit"]),
        calendarName: z.string().trim().min(2).max(80),
        priceCents: z.number().int().nonnegative(),
        durationMinutes: z.number().int().min(15).max(2880),
      }),
      req.body
    )
    const id = slugId("svc", data.name)
    const sort = await query("select coalesce(max(sort_order),0)+1 as n from public.service_categories")
    await withTransaction(async (client) => {
      await client.query(
        `insert into public.service_categories (
           id, slug, name, short_description, service_line, flow, payment_mode, calendar_name, sort_order, visible
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`,
        [id, id, data.name, data.shortDescription, data.serviceLine, data.flow, data.paymentMode, data.calendarName, sort.rows[0].n]
      )
      await client.query(
        `insert into public.service_variants (id, category_id, name, price_cents, dog_count, duration_minutes, sort_order)
         values ($1,$2,$3,$4,1,$5,1)`,
        [`${id}-1`, id, data.name, data.priceCents, data.durationMinutes]
      )
    })
    await recordAudit(session, { action: "catalogue.create", entityType: "category", entityId: id, summary: `Created service ${data.name}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/add-ons", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        groupName: z.string().trim().min(2).max(40),
        priceCents: z.number().int().nonnegative(),
        isFromPrice: z.boolean(),
        paymentTiming: z.enum(["at_booking", "in_store"]),
        categoryIds: z.array(z.string()).default([]),
      }),
      req.body
    )
    const id = slugId("addon", data.name)
    await withTransaction(async (client) => {
      await client.query(
        "insert into public.add_ons (id, name, group_name, price_cents, is_from_price, payment_timing) values ($1,$2,$3,$4,$5,$6)",
        [id, data.name, data.groupName, data.priceCents, data.isFromPrice, data.paymentTiming]
      )
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.category_add_ons (category_id, add_on_id) values ($1,$2)", [categoryId, id])
      }
    })
    await recordAudit(session, { action: "catalogue.create", entityType: "add_on", entityId: id, summary: `Created add-on ${data.name}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/packages", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        familyName: z.string().trim().min(2).max(80),
        visits: z.union([z.literal(5), z.literal(10)]),
        validityMonths: z.number().int().min(1).max(36),
        priceCents: z.number().int().nonnegative(),
        dogCount: z.union([z.literal(1), z.literal(2)]),
        includesTransport: z.boolean(),
        includesAdventure: z.boolean(),
        dayType: z.enum(["full", "half", "adventure_only"]),
        categoryIds: z.array(z.string()).default([]),
        packageCategoryId: z.string().nullable().optional(),
      }),
      req.body
    )
    const id = slugId("pkg", data.name)
    await withTransaction(async (client) => {
      await client.query(
        `insert into public.package_products (
           id, name, family_name, visits, validity_months, price_cents, dog_count, includes_transport, includes_adventure, day_type, package_category_id
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, data.name, data.familyName, data.visits, data.validityMonths, data.priceCents, data.dogCount, data.includesTransport, data.includesAdventure, data.dayType, data.packageCategoryId ?? null]
      )
      for (const categoryId of data.categoryIds) {
        await client.query("insert into public.package_product_categories (product_id, category_id) values ($1,$2)", [id, categoryId])
      }
    })
    await recordAudit(session, { action: "catalogue.create", entityType: "package", entityId: id, summary: `Created package ${data.name}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/memberships", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        name: z.string().trim().min(2).max(80),
        planType: z.string().trim().min(2).max(40),
        visitsPerWeek: z.number().int().min(1).max(7),
        weeklyPriceCents: z.number().int().nonnegative(),
        setupFeeCents: z.number().int().nonnegative(),
      }),
      req.body
    )
    const id = slugId("plan", data.name)
    await query(
      "insert into public.membership_plans (id, plan_type, name, visits_per_week, weekly_price_cents, setup_fee_cents) values ($1,$2,$3,$4,$5,$6)",
      [id, data.planType, data.name, data.visitsPerWeek, data.weeklyPriceCents, data.setupFeeCents]
    )
    await recordAudit(session, { action: "catalogue.create", entityType: "membership_plan", entityId: id, summary: `Created membership plan ${data.name}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/gift-card-products", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ amountCents: z.number().int().positive() }), req.body)
    const id = `gift-${data.amountCents}`
    await query("insert into public.gift_card_products (id, amount_cents) values ($1,$2)", [id, data.amountCents])
    await recordAudit(session, { action: "catalogue.create", entityType: "gift_card_product", entityId: id, summary: "Created a gift card denomination." })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/transport-zones", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const data = parseInput(
      z.object({
        hubSiteId: z.string().min(1),
        name: z.string().trim().min(2).max(80),
        suburbs: z.array(z.string()).min(1),
        pickupWindow: z.string().trim().min(3).max(40).optional(),
        dropoffWindow: z.string().trim().min(3).max(40).optional(),
      }),
      req.body
    )
    const id = slugId("zone", data.name)
    await query(
      "insert into public.transport_zones (id, hub_site_id, name, pickup_window, dropoff_window) values ($1,$2,$3,$4,$5)",
      [id, data.hubSiteId, data.name, data.pickupWindow ?? null, data.dropoffWindow ?? null]
    )
    for (const suburb of [...new Set(data.suburbs)]) {
      await query("insert into public.transport_zone_suburbs (zone_id, suburb) values ($1,$2)", [id, suburb])
    }
    await recordAudit(session, { action: "catalogue.create", entityType: "transport_zone", entityId: id, summary: `Created transport zone ${data.name}.` })
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.post("/catalogue/restore", async (req, res, next) => {
  try {
    const session = await requireCapability(req, "catalogue.manage")
    const { seedCatalogue } = await import("../../../supabase/seed/catalogue.js")
    await seedCatalogue()
    await recordAudit(session, { action: "catalogue.restore", entityType: "catalogue", entityId: "seed", summary: "Restored the seeded catalogue." })
    ok(res, { restored: true })
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.get("/forms-list", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    ok(res, await listIntakeQuestions())
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.get("/rules-current", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    ok(res, await getRules())
  } catch (error) {
    next(error)
  }
})
