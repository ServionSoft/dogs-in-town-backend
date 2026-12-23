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

async function seed() {
  const client = await pool.connect()
  try {
    await client.query("BEGIN")
    for (const site of SITES) {
      await client.query(
        `insert into public.sites (id, name, address, suburb, postcode, is_transport_hub, opening_hours, acuity_calendar_id, image_url)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         on conflict (id) do update set name = excluded.name, address = excluded.address, updated_at = now()`,
        [site.id, site.name, site.address, site.suburb, site.postcode, site.isTransportHub, site.openingHours, site.acuityCalendarId, site.imageUrl]
      )
      await client.query(
        `insert into public.site_capacity (site_id, day_capacity) values ($1,$2)
         on conflict (site_id) do update set day_capacity = excluded.day_capacity, updated_at = now()`,
        [site.id, site.capacity]
      )
    }
    for (const addOn of ADD_ONS) {
      await client.query(
        `insert into public.add_ons (id, name, group_name, price_cents, is_from_price, payment_timing)
         values ($1,$2,$3,$4,$5,$6)
         on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, updated_at = now()`,
        [addOn.id, addOn.name, addOn.group, addOn.priceCents, addOn.isFromPrice, addOn.paymentTiming]
      )
    }
    for (const category of CATEGORIES) {
      await client.query(
        `insert into public.service_categories (
           id, slug, name, short_description, details, service_line, flow, payment_mode, deposit_cents, deposit_basis,
           new_clients_only, requires_intro, min_weight_kg, min_notice_days, rules, calendar_name, sort_order, visible, image_url
         ) values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,true,$18)
         on conflict (id) do update set name = excluded.name, updated_at = now()`,
        [
          category.id, category.slug, category.name, category.shortDescription, JSON.stringify(category.details),
          category.serviceLine, category.flow, category.paymentMode, category.depositCents, category.depositBasis,
          category.newClientsOnly, category.requiresIntro, category.minWeightKg, category.minNoticeDays,
          JSON.stringify(category.rules), category.calendarName, category.sortOrder, category.imageUrl,
        ]
      )
      for (const [index, band] of category.weightBands.entries()) {
        await client.query(
          `insert into public.service_weight_bands (id, category_id, label, min_kg, max_kg, sort_order)
           values ($1,$2,$3,$4,$5,$6) on conflict (category_id, id) do update set label = excluded.label`,
          [band.id, category.id, band.label, band.minKg, band.maxKg, index + 1]
        )
      }
      for (const variant of category.variants) {
        await client.query(
          `insert into public.service_variants (
             id, category_id, name, price_cents, is_from_price, dog_count, includes_transport, weight_band_id, duration_minutes, acuity_appointment_type_id, sort_order
           ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           on conflict (id) do update set price_cents = excluded.price_cents, updated_at = now()`,
          [variant.id, category.id, variant.name, variant.priceCents, variant.isFromPrice, variant.dogCount, variant.includesTransport, variant.weightBandId, variant.durationMinutes, variant.acuityAppointmentTypeId, variant.sortOrder]
        )
      }
      for (const addOnId of category.addOnIds) {
        await client.query(
          "insert into public.category_add_ons (category_id, add_on_id) values ($1,$2) on conflict do nothing",
          [category.id, addOnId]
        )
      }
    }
    for (const [siteId, categoryIds] of Object.entries(SITE_CATEGORIES)) {
      for (const categoryId of categoryIds) {
        await client.query(
          "insert into public.site_categories (site_id, category_id) values ($1,$2) on conflict do nothing",
          [siteId, categoryId]
        )
      }
    }
    for (const category of PACKAGE_CATEGORIES) {
      await client.query(
        `insert into public.package_categories (id, title, description, image_url, sort_order, archived)
         values ($1,$2,$3,$4,$5,false) on conflict (id) do update set title = excluded.title, updated_at = now()`,
        [category.id, category.title, category.description, category.imageUrl, category.sortOrder]
      )
    }
    for (const product of PACKAGE_PRODUCTS) {
      await client.query(
        `insert into public.package_products (
           id, name, family_name, visits, validity_months, price_cents, dog_count, includes_transport, includes_adventure, day_type, package_category_id
         ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         on conflict (id) do update set price_cents = excluded.price_cents, updated_at = now()`,
        [product.id, product.name, product.familyName, product.visits, product.validityMonths, product.priceCents, product.dogCount, product.includesTransport, product.includesAdventure, product.dayType, product.packageCategoryId]
      )
      for (const categoryId of product.categoryIds) {
        await client.query(
          "insert into public.package_product_categories (product_id, category_id) values ($1,$2) on conflict do nothing",
          [product.id, categoryId]
        )
      }
    }
    for (const plan of MEMBERSHIP_PLANS) {
      await client.query(
        `insert into public.membership_plans (id, plan_type, name, visits_per_week, weekly_price_cents, setup_fee_cents)
         values ($1,$2,$3,$4,$5,$6) on conflict (id) do update set weekly_price_cents = excluded.weekly_price_cents, updated_at = now()`,
        [plan.id, plan.planType, plan.name, plan.visitsPerWeek, plan.weeklyPriceCents, plan.setupFeeCents]
      )
    }
    for (const product of GIFT_CARD_PRODUCTS) {
      await client.query(
        "insert into public.gift_card_products (id, amount_cents) values ($1,$2) on conflict (id) do update set amount_cents = excluded.amount_cents",
        [product.id, product.amountCents]
      )
    }
    for (const zone of TRANSPORT_ZONES) {
      await client.query(
        "insert into public.transport_zones (id, hub_site_id, name) values ($1,$2,$3) on conflict (id) do update set name = excluded.name",
        [zone.id, zone.hubSiteId, zone.name]
      )
      for (const suburb of zone.suburbs) {
        await client.query(
          "insert into public.transport_zone_suburbs (zone_id, suburb) values ($1,$2) on conflict do nothing",
          [zone.id, suburb]
        )
      }
    }
    for (const question of INTAKE_QUESTIONS) {
      await client.query(
        `insert into public.intake_questions (
           id, service_line, question_key, label, kind, required, options, description, per_booking, hidden, sort_order
         ) values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,false,$10)
         on conflict (id) do update set label = excluded.label, updated_at = now()`,
        [question.id, question.serviceLine, question.questionKey, question.label, question.kind, question.required, JSON.stringify(question.options), question.description, question.perBooking, question.sortOrder]
      )
    }
    for (const terms of TERMS) {
      await client.query(
        `insert into public.terms_versions (version, paragraphs, published_at, is_current)
         values ($1,$2::jsonb,$3,$4) on conflict (version) do update set paragraphs = excluded.paragraphs, is_current = excluded.is_current`,
        [terms.version, JSON.stringify(terms.paragraphs), terms.publishedAt, terms.current]
      )
    }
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
    for (const [role, capabilities] of Object.entries(ROLE_CAPABILITIES)) {
      for (const capability of capabilities) {
        await client.query(
          "insert into public.role_capabilities (role, capability) values ($1,$2) on conflict do nothing",
          [role, capability]
        )
      }
    }
    for (const integration of INTEGRATIONS) {
      await client.query(
        `insert into public.integration_status (provider, name, purpose, health, is_required_at_launch)
         values ($1,$2,$3,'not_connected',$4)
         on conflict (provider) do update set health = 'not_connected', updated_at = now()`,
        [integration.provider, integration.name, integration.purpose, integration.required]
      )
    }
    await client.query("COMMIT")
    console.log("catalogue seed complete")
  } catch (error) {
    await client.query("ROLLBACK")
    throw error
  } finally {
    client.release()
    await pool.end()
  }
}

seed().catch((error) => {
  console.error(error instanceof Error ? error.message : "Seed failed")
  process.exit(1)
})
