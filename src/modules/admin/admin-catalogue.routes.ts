import { Router } from "express"
import { z } from "zod"

import { query, withTransaction } from "../../database/pool.js"
import { requireAuth } from "../../middleware/auth.js"
import { notFound, validation } from "../../shared/errors.js"
import { ok } from "../../shared/http.js"
import { parseInput } from "../../shared/validate.js"
import { recordAudit } from "../audit/audit.js"
import { requireCapability } from "../auth/session.js"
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
    ok(res, { id }, 201)
  } catch (error) {
    next(error)
  }
})

adminCatalogueRouter.patch("/transport-zones/:id", async (req, res, next) => {
  try {
    await requireCapability(req, "catalogue.manage")
    const data = parseInput(z.object({ name: z.string().trim().min(2).max(80), suburbs: z.array(z.string()).optional(), suburbsText: z.string().optional() }), req.body)
    const suburbs = data.suburbs ?? (data.suburbsText ?? "").split(/[\n,]/).map((part) => part.trim()).filter(Boolean)
    await query("update public.transport_zones set name=$2, updated_at=now() where id=$1", [req.params.id, data.name])
    await query("delete from public.transport_zone_suburbs where zone_id = $1", [req.params.id])
    for (const suburb of [...new Set(suburbs)]) {
      await query("insert into public.transport_zone_suburbs (zone_id, suburb) values ($1,$2)", [req.params.id, suburb])
    }
    ok(res, { id: req.params.id })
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
