import { query } from "../../database/pool.js"
import { notFound } from "../../shared/errors.js"

type CategoryRow = {
  id: string
  slug: string
  name: string
  short_description: string
  details: string[]
  service_line: string
  flow: string
  payment_mode: string
  deposit_cents: number | null
  deposit_basis: string | null
  new_clients_only: boolean
  requires_intro: boolean
  min_weight_kg: string | null
  min_notice_days: number
  rules: string[]
  calendar_name: string
  sort_order: number
  visible: boolean
  image_url: string | null
}

export async function listSites() {
  const [sites, mappings, capacities] = await Promise.all([
    query("select * from public.sites where deleted_at is null order by name"),
    query<{ site_id: string; category_id: string }>("select site_id, category_id from public.site_categories"),
    query<{ site_id: string; day_capacity: number }>("select site_id, day_capacity from public.site_capacity"),
  ])
  return sites.rows.map((site) => ({
    id: site.id,
    name: site.name,
    address: site.address,
    suburb: site.suburb,
    postcode: site.postcode,
    isTransportHub: site.is_transport_hub,
    openingHours: site.opening_hours,
    acuityCalendarId: site.acuity_calendar_id,
    categoryIds: mappings.rows.filter((row) => row.site_id === site.id).map((row) => row.category_id),
    imageUrl: site.image_url,
    dayCapacity: capacities.rows.find((row) => row.site_id === site.id)?.day_capacity ?? 0,
  }))
}

async function variantsFor(categoryId: string) {
  const rows = await query(
    "select * from public.service_variants where category_id = $1 order by sort_order",
    [categoryId]
  )
  return rows.rows.map((row) => ({
    id: row.id,
    name: row.name,
    priceCents: row.price_cents,
    isFromPrice: row.is_from_price,
    dogCount: row.dog_count,
    includesTransport: row.includes_transport,
    weightBandId: row.weight_band_id,
    durationMinutes: row.duration_minutes,
    acuityAppointmentTypeId: row.acuity_appointment_type_id,
  }))
}

async function bandsFor(categoryId: string) {
  const rows = await query(
    "select * from public.service_weight_bands where category_id = $1 order by sort_order",
    [categoryId]
  )
  return rows.rows.map((row) => ({
    id: row.id,
    label: row.label,
    minKg: Number(row.min_kg),
    maxKg: row.max_kg === null ? null : Number(row.max_kg),
  }))
}

async function addOnIdsFor(categoryId: string) {
  const rows = await query<{ add_on_id: string }>(
    "select add_on_id from public.category_add_ons where category_id = $1",
    [categoryId]
  )
  return rows.rows.map((row) => row.add_on_id)
}

export async function mapCategory(row: CategoryRow) {
  const [weightBands, variants, addOnIds] = await Promise.all([bandsFor(row.id), variantsFor(row.id), addOnIdsFor(row.id)])
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortDescription: row.short_description,
    details: row.details,
    serviceLine: row.service_line,
    flow: row.flow,
    paymentMode: row.payment_mode,
    depositCents: row.deposit_cents,
    depositBasis: row.deposit_basis,
    newClientsOnly: row.new_clients_only,
    requiresIntro: row.requires_intro,
    minWeightKg: row.min_weight_kg === null ? null : Number(row.min_weight_kg),
    minNoticeDays: row.min_notice_days,
    weightBands,
    variants,
    addOnIds,
    rules: row.rules,
    calendarName: row.calendar_name,
    sortOrder: row.sort_order,
    visible: row.visible,
    imageUrl: row.image_url,
  }
}

export async function listCategories(options: { siteId?: string; includeHidden?: boolean } = {}) {
  const rows = await query<CategoryRow>(
    `select c.* from public.service_categories c
     where ($1::boolean or c.visible)
       and ($2::text is null or exists (
         select 1 from public.site_categories sc where sc.category_id = c.id and sc.site_id = $2
       ))
     order by c.sort_order`,
    [Boolean(options.includeHidden), options.siteId ?? null]
  )
  return Promise.all(rows.rows.map(mapCategory))
}

export async function getCategory(match: { id?: string; slug?: string }, publicOnly: boolean) {
  const rows = await query<CategoryRow>(
    "select * from public.service_categories where ($1::text is not null and id = $1) or ($2::text is not null and slug = $2)",
    [match.id ?? null, match.slug ?? null]
  )
  const row = rows.rows[0]
  if (!row || (publicOnly && !row.visible)) notFound("Service")
  const category = await mapCategory(row)
  const [addOns, sites] = await Promise.all([listAddOns(), listSites()])
  const offered = sites.filter((site) => site.categoryIds.includes(category.id))
  return { category, addOns: addOns.filter((addOn) => category.addOnIds.includes(addOn.id)), sites: offered }
}

export async function listAddOns() {
  const rows = await query("select * from public.add_ons order by name")
  return rows.rows.map((row) => ({
    id: row.id,
    name: row.name,
    group: row.group_name,
    priceCents: row.price_cents,
    isFromPrice: row.is_from_price,
    paymentTiming: row.payment_timing,
  }))
}

export async function listLocations() {
  const sites = await listSites()
  const categories = await listCategories()
  return sites.map((site) => ({
    ...site,
    services: categories
      .filter((category) => site.categoryIds.includes(category.id))
      .map(({ id, slug, name }) => ({ id, slug, name })),
  }))
}

export async function listPackageProducts() {
  const products = await query("select * from public.package_products order by name")
  const links = await query<{ product_id: string; category_id: string }>(
    "select product_id, category_id from public.package_product_categories"
  )
  return products.rows.map((row) => ({
    id: row.id,
    name: row.name,
    familyName: row.family_name,
    visits: row.visits,
    validityMonths: row.validity_months,
    priceCents: row.price_cents,
    dogCount: row.dog_count,
    includesTransport: row.includes_transport,
    includesAdventure: row.includes_adventure,
    dayType: row.day_type,
    categoryIds: links.rows.filter((link) => link.product_id === row.id).map((link) => link.category_id),
    packageCategoryId: row.package_category_id,
  }))
}

export async function listPackageCategories(includeArchived = false) {
  const rows = await query(
    "select * from public.package_categories where $1::boolean or archived = false order by sort_order",
    [includeArchived]
  )
  return rows.rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    imageUrl: row.image_url,
    sortOrder: row.sort_order,
    archived: row.archived,
  }))
}

export async function getRules() {
  const row = (await query("select * from public.catalogue_rules where id = 1")).rows[0]
  return {
    memberDiscountPercent: row.member_discount_percent,
    longWeekendSurchargePercent: row.long_weekend_surcharge_percent,
    longWeekendDates: row.long_weekend_dates ?? [],
    groomingSeniorAge: row.grooming_senior_age,
    groomingEntireMaleKg: row.grooming_entire_male_kg,
    lapsedWeeksByCategoryId: row.lapsed_weeks_by_category_id,
    chargeLimitCents: row.charge_limit_cents,
  }
}

export async function listMembershipPlans() {
  const rows = await query("select * from public.membership_plans order by plan_type, visits_per_week")
  return rows.rows.map((row) => ({
    id: row.id,
    planType: row.plan_type,
    name: row.name,
    visitsPerWeek: row.visits_per_week,
    weeklyPriceCents: row.weekly_price_cents,
    setupFeeCents: row.setup_fee_cents,
  }))
}

export async function listGiftCardProducts() {
  const rows = await query("select * from public.gift_card_products order by amount_cents")
  return rows.rows.map((row) => ({ id: row.id, amountCents: row.amount_cents }))
}

export async function listTransportZones() {
  const zones = await query("select * from public.transport_zones order by name")
  const suburbs = await query<{ zone_id: string; suburb: string }>("select zone_id, suburb from public.transport_zone_suburbs")
  return zones.rows.map((zone) => ({
    id: zone.id,
    hubSiteId: zone.hub_site_id,
    name: zone.name,
    suburbs: suburbs.rows.filter((row) => row.zone_id === zone.id).map((row) => row.suburb),
    pickupWindow: zone.pickup_window,
    dropoffWindow: zone.dropoff_window,
  }))
}

export async function currentTerms() {
  const current = await query("select version from public.terms_versions where is_current limit 1")
  const versions = await query("select version, paragraphs, published_at from public.terms_versions order by published_at desc")
  return {
    currentVersion: current.rows[0]?.version ?? "",
    versions: versions.rows.map((row) => ({
      version: row.version,
      paragraphs: row.paragraphs,
      publishedAt: new Date(row.published_at).toISOString(),
    })),
  }
}

export async function listIntakeQuestions() {
  const rows = await query("select * from public.intake_questions order by service_line, sort_order")
  return rows.rows.map((row) => ({
    id: row.id,
    serviceLine: row.service_line,
    questionKey: row.question_key,
    label: row.label,
    kind: row.kind,
    required: row.required,
    options: row.options,
    description: row.description,
    perBooking: row.per_booking,
    hidden: row.hidden,
    sortOrder: row.sort_order,
  }))
}
