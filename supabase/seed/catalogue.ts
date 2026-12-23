import { pool } from "../../src/database/pool.js"
import { ROLE_CAPABILITIES } from "../../src/modules/auth/permissions.js"
import {
  ADD_ONS,
  CATEGORIES,
  GIFT_CARD_PRODUCTS,
  INTAKE_QUESTIONS,
  INTEGRATIONS,
  MEMBERSHIP_PLANS,
  PACKAGE_CATEGORIES,
  PACKAGE_PRODUCTS,
  SITE_CATEGORIES,
  SITES,
  TERMS,
  TRANSPORT_ZONES,
} from "./catalogue-data.js"

export async function seedCatalogue() {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    await client.query(
      `insert into public.sites (id, name, address, suburb, postcode, is_transport_hub, opening_hours, acuity_calendar_id, image_url)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::text[], $8::text[], $9::text[])
       on conflict (id) do update set name = excluded.name, address = excluded.address, updated_at = now()`,
      [
        SITES.map((site) => site.id),
        SITES.map((site) => site.name),
        SITES.map((site) => site.address),
        SITES.map((site) => site.suburb),
        SITES.map((site) => site.postcode),
        SITES.map((site) => site.isTransportHub),
        SITES.map((site) => site.openingHours),
        SITES.map((site) => site.acuityCalendarId),
        SITES.map((site) => site.imageUrl),
      ]
    )
    await client.query(
      `insert into public.site_capacity (site_id, day_capacity)
       select * from unnest($1::text[], $2::int[])
       on conflict (site_id) do update set day_capacity = excluded.day_capacity, updated_at = now()`,
      [SITES.map((site) => site.id), SITES.map((site) => site.capacity)]
    )
    await client.query(
      `insert into public.add_ons (id, name, group_name, price_cents, is_from_price, payment_timing)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::boolean[], $6::text[])
       on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, updated_at = now()`,
      [
        ADD_ONS.map((addOn) => addOn.id),
        ADD_ONS.map((addOn) => addOn.name),
        ADD_ONS.map((addOn) => addOn.group),
        ADD_ONS.map((addOn) => addOn.priceCents),
        ADD_ONS.map((addOn) => addOn.isFromPrice),
        ADD_ONS.map((addOn) => addOn.paymentTiming),
      ]
    )
    await client.query(
      `insert into public.service_categories (
         id, slug, name, short_description, details, service_line, flow, payment_mode, deposit_cents, deposit_basis,
         new_clients_only, requires_intro, min_weight_kg, min_notice_days, rules, calendar_name, sort_order, visible, image_url
       )
       select id, slug, name, short_description, details::jsonb, service_line, flow, payment_mode, deposit_cents, deposit_basis,
              new_clients_only, requires_intro, min_weight_kg, min_notice_days, rules::jsonb, calendar_name, sort_order, true, image_url
       from unnest(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::int[], $10::text[],
         $11::boolean[], $12::boolean[], $13::numeric[], $14::int[], $15::text[], $16::text[], $17::int[], $18::text[]
       ) as t(
         id, slug, name, short_description, details, service_line, flow, payment_mode, deposit_cents, deposit_basis,
         new_clients_only, requires_intro, min_weight_kg, min_notice_days, rules, calendar_name, sort_order, image_url
       )
       on conflict (id) do update set name = excluded.name, updated_at = now()`,
      [
        CATEGORIES.map((category) => category.id),
        CATEGORIES.map((category) => category.slug),
        CATEGORIES.map((category) => category.name),
        CATEGORIES.map((category) => category.shortDescription),
        CATEGORIES.map((category) => JSON.stringify(category.details)),
        CATEGORIES.map((category) => category.serviceLine),
        CATEGORIES.map((category) => category.flow),
        CATEGORIES.map((category) => category.paymentMode),
        CATEGORIES.map((category) => category.depositCents),
        CATEGORIES.map((category) => category.depositBasis),
        CATEGORIES.map((category) => category.newClientsOnly),
        CATEGORIES.map((category) => category.requiresIntro),
        CATEGORIES.map((category) => category.minWeightKg),
        CATEGORIES.map((category) => category.minNoticeDays),
        CATEGORIES.map((category) => JSON.stringify(category.rules)),
        CATEGORIES.map((category) => category.calendarName),
        CATEGORIES.map((category) => category.sortOrder),
        CATEGORIES.map((category) => category.imageUrl),
      ]
    )

    const bands = CATEGORIES.flatMap((category) =>
      category.weightBands.map((band, index) => ({ categoryId: category.id, sortOrder: index + 1, ...band }))
    )
    if (bands.length) {
      await client.query(
        `insert into public.service_weight_bands (id, category_id, label, min_kg, max_kg, sort_order)
         select * from unnest($1::text[], $2::text[], $3::text[], $4::numeric[], $5::numeric[], $6::int[])
         on conflict (category_id, id) do update set label = excluded.label`,
        [
          bands.map((band) => band.id),
          bands.map((band) => band.categoryId),
          bands.map((band) => band.label),
          bands.map((band) => band.minKg),
          bands.map((band) => band.maxKg),
          bands.map((band) => band.sortOrder),
        ]
      )
    }

    const variants = CATEGORIES.flatMap((category) => category.variants.map((variant) => ({ categoryId: category.id, ...variant })))
    await client.query(
      `insert into public.service_variants (
         id, category_id, name, price_cents, is_from_price, dog_count, includes_transport, weight_band_id, duration_minutes, acuity_appointment_type_id, sort_order
       )
       select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::boolean[], $6::int[], $7::boolean[], $8::text[], $9::int[], $10::text[], $11::int[])
       on conflict (id) do update set price_cents = excluded.price_cents, updated_at = now()`,
      [
        variants.map((variant) => variant.id),
        variants.map((variant) => variant.categoryId),
        variants.map((variant) => variant.name),
        variants.map((variant) => variant.priceCents),
        variants.map((variant) => variant.isFromPrice),
        variants.map((variant) => variant.dogCount),
        variants.map((variant) => variant.includesTransport),
        variants.map((variant) => variant.weightBandId),
        variants.map((variant) => variant.durationMinutes),
        variants.map((variant) => variant.acuityAppointmentTypeId),
        variants.map((variant) => variant.sortOrder),
      ]
    )

    const categoryAddOns = CATEGORIES.flatMap((category) => category.addOnIds.map((addOnId) => ({ categoryId: category.id, addOnId })))
    await client.query("delete from public.category_add_ons where category_id = any($1::text[])", [CATEGORIES.map((category) => category.id)])
    await client.query(
      `insert into public.category_add_ons (category_id, add_on_id)
       select * from unnest($1::text[], $2::text[])
       on conflict do nothing`,
      [categoryAddOns.map((row) => row.categoryId), categoryAddOns.map((row) => row.addOnId)]
    )

    const siteCategories = Object.entries(SITE_CATEGORIES).flatMap(([siteId, categoryIds]) =>
      categoryIds.map((categoryId) => ({ siteId, categoryId }))
    )
    await client.query(
      `insert into public.site_categories (site_id, category_id)
       select * from unnest($1::text[], $2::text[])
       on conflict do nothing`,
      [siteCategories.map((row) => row.siteId), siteCategories.map((row) => row.categoryId)]
    )

    await client.query(
      `insert into public.package_categories (id, title, description, image_url, sort_order, archived)
       select id, title, description, image_url, sort_order, false
       from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[]) as t(id, title, description, image_url, sort_order)
       on conflict (id) do update set title = excluded.title, updated_at = now()`,
      [
        PACKAGE_CATEGORIES.map((category) => category.id),
        PACKAGE_CATEGORIES.map((category) => category.title),
        PACKAGE_CATEGORIES.map((category) => category.description),
        PACKAGE_CATEGORIES.map((category) => category.imageUrl),
        PACKAGE_CATEGORIES.map((category) => category.sortOrder),
      ]
    )
    await client.query(
      `insert into public.package_products (
         id, name, family_name, visits, validity_months, price_cents, dog_count, includes_transport, includes_adventure, day_type, package_category_id
       )
       select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::boolean[], $9::boolean[], $10::text[], $11::text[])
       on conflict (id) do update set price_cents = excluded.price_cents, updated_at = now()`,
      [
        PACKAGE_PRODUCTS.map((product) => product.id),
        PACKAGE_PRODUCTS.map((product) => product.name),
        PACKAGE_PRODUCTS.map((product) => product.familyName),
        PACKAGE_PRODUCTS.map((product) => product.visits),
        PACKAGE_PRODUCTS.map((product) => product.validityMonths),
        PACKAGE_PRODUCTS.map((product) => product.priceCents),
        PACKAGE_PRODUCTS.map((product) => product.dogCount),
        PACKAGE_PRODUCTS.map((product) => product.includesTransport),
        PACKAGE_PRODUCTS.map((product) => product.includesAdventure),
        PACKAGE_PRODUCTS.map((product) => product.dayType),
        PACKAGE_PRODUCTS.map((product) => product.packageCategoryId),
      ]
    )
    const packageCategories = PACKAGE_PRODUCTS.flatMap((product) =>
      product.categoryIds.map((categoryId) => ({ productId: product.id, categoryId }))
    )
    await client.query(
      `insert into public.package_product_categories (product_id, category_id)
       select * from unnest($1::text[], $2::text[])
       on conflict do nothing`,
      [packageCategories.map((row) => row.productId), packageCategories.map((row) => row.categoryId)]
    )

    await client.query(
      `insert into public.membership_plans (id, plan_type, name, visits_per_week, weekly_price_cents, setup_fee_cents)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::int[], $5::int[], $6::int[])
       on conflict (id) do update set weekly_price_cents = excluded.weekly_price_cents, updated_at = now()`,
      [
        MEMBERSHIP_PLANS.map((plan) => plan.id),
        MEMBERSHIP_PLANS.map((plan) => plan.planType),
        MEMBERSHIP_PLANS.map((plan) => plan.name),
        MEMBERSHIP_PLANS.map((plan) => plan.visitsPerWeek),
        MEMBERSHIP_PLANS.map((plan) => plan.weeklyPriceCents),
        MEMBERSHIP_PLANS.map((plan) => plan.setupFeeCents),
      ]
    )
    await client.query(
      `insert into public.gift_card_products (id, amount_cents)
       select * from unnest($1::text[], $2::int[])
       on conflict (id) do update set amount_cents = excluded.amount_cents`,
      [GIFT_CARD_PRODUCTS.map((product) => product.id), GIFT_CARD_PRODUCTS.map((product) => product.amountCents)]
    )
    await client.query(
      `insert into public.transport_zones (id, hub_site_id, name, pickup_window, dropoff_window)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[])
       on conflict (id) do update set name = excluded.name, pickup_window = excluded.pickup_window, dropoff_window = excluded.dropoff_window, updated_at = now()`,
      [
        TRANSPORT_ZONES.map((zone) => zone.id),
        TRANSPORT_ZONES.map((zone) => zone.hubSiteId),
        TRANSPORT_ZONES.map((zone) => zone.name),
        TRANSPORT_ZONES.map((zone) => zone.pickupWindow),
        TRANSPORT_ZONES.map((zone) => zone.dropoffWindow),
      ]
    )
    const zoneSuburbs = TRANSPORT_ZONES.flatMap((zone) => zone.suburbs.map((suburb) => ({ zoneId: zone.id, suburb })))
    await client.query(
      `insert into public.transport_zone_suburbs (zone_id, suburb)
       select * from unnest($1::text[], $2::text[])
       on conflict do nothing`,
      [zoneSuburbs.map((row) => row.zoneId), zoneSuburbs.map((row) => row.suburb)]
    )
    await client.query(
      `insert into public.intake_questions (
         id, service_line, question_key, label, kind, required, options, description, per_booking, hidden, sort_order
       )
       select id, service_line, question_key, label, kind, required, options::jsonb, description, per_booking, false, sort_order
       from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[], $7::text[], $8::text[], $9::boolean[], $10::int[])
         as t(id, service_line, question_key, label, kind, required, options, description, per_booking, sort_order)
       on conflict (id) do update set label = excluded.label, updated_at = now()`,
      [
        INTAKE_QUESTIONS.map((question) => question.id),
        INTAKE_QUESTIONS.map((question) => question.serviceLine),
        INTAKE_QUESTIONS.map((question) => question.questionKey),
        INTAKE_QUESTIONS.map((question) => question.label),
        INTAKE_QUESTIONS.map((question) => question.kind),
        INTAKE_QUESTIONS.map((question) => question.required),
        INTAKE_QUESTIONS.map((question) => JSON.stringify(question.options)),
        INTAKE_QUESTIONS.map((question) => question.description),
        INTAKE_QUESTIONS.map((question) => question.perBooking),
        INTAKE_QUESTIONS.map((question) => question.sortOrder),
      ]
    )
    await client.query(
      `insert into public.terms_versions (version, paragraphs, published_at, is_current)
       select version, paragraphs::jsonb, published_at::timestamptz, is_current
       from unnest($1::text[], $2::text[], $3::text[], $4::boolean[]) as t(version, paragraphs, published_at, is_current)
       on conflict (version) do update set paragraphs = excluded.paragraphs, is_current = excluded.is_current`,
      [
        TERMS.map((terms) => terms.version),
        TERMS.map((terms) => JSON.stringify(terms.paragraphs)),
        TERMS.map((terms) => terms.publishedAt),
        TERMS.map((terms) => terms.current),
      ]
    )
    await client.query(
      `insert into public.catalogue_rules (
         id, member_discount_percent, long_weekend_surcharge_percent, long_weekend_dates, grooming_senior_age, grooming_entire_male_kg, lapsed_weeks_by_category_id, charge_limit_cents
       ) values (1, 10, 25, '{}', 10, 25, $1::jsonb, null)
       on conflict (id) do update set member_discount_percent = excluded.member_discount_percent, updated_at = now()`,
      [JSON.stringify({ playcare: 6, adventures: 6, boarding: 12, "full-groom": 8, "tidy-up": 8, "wash-long": 8, "wash-short": 8, "nails-ears-teeth": 8 })]
    )
    await client.query(
      `insert into public.booking_coupons (code, label, percent_off, category_ids, expires_on)
       values ('FREEINTRO', 'Free Intro Assessment', 100, array['intro'], null)
       on conflict (code) do nothing`
    )
    await client.query("insert into public.booking_reference_seq (id, next_value) values (1, 24001) on conflict do nothing")

    const roles: string[] = []
    const capabilities: string[] = []
    for (const [role, list] of Object.entries(ROLE_CAPABILITIES)) {
      for (const capability of list) {
        roles.push(role)
        capabilities.push(capability)
      }
    }
    await client.query(
      `insert into public.role_capabilities (role, capability)
       select * from unnest($1::text[], $2::text[])
       on conflict do nothing`,
      [roles, capabilities]
    )
    await client.query(
      `insert into public.integration_status (provider, name, purpose, health, is_required_at_launch)
       select provider, name, purpose, 'not_connected', required
       from unnest($1::text[], $2::text[], $3::text[], $4::boolean[]) as t(provider, name, purpose, required)
       on conflict (provider) do update set health = 'not_connected', updated_at = now()`,
      [
        INTEGRATIONS.map((integration) => integration.provider),
        INTEGRATIONS.map((integration) => integration.name),
        INTEGRATIONS.map((integration) => integration.purpose),
        INTEGRATIONS.map((integration) => integration.required),
      ]
    )
    await client.query("COMMIT")
    console.log("catalogue seed complete")
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
  }
}

const isDirect = process.argv[1]?.includes("catalogue.ts") || process.argv[1]?.includes("catalogue.js")
if (isDirect) {
  seedCatalogue()
    .then(async () => {
      await pool.end()
    })
    .catch(async (error) => {
      console.error(error instanceof Error ? error.message : "Seed failed")
      await pool.end()
      process.exit(1)
    })
}
