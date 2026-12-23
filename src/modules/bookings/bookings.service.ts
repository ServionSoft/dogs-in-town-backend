import { query } from "../../database/pool.js"
import { paidCents } from "../../shared/money.js"
import { defaultCard } from "../people/cards.js"
import { mapClient, mapDog, signedOrNull } from "../people/mappers.js"
import { getCategory, listSites } from "../catalogue/catalogue.service.js"

export async function bookingPayments(bookingId: string) {
  const rows = await query("select * from public.payments where booking_id = $1 order by created_at", [bookingId])
  return rows.rows.map((row) => ({
    id: row.id,
    clientId: row.client_id,
    bookingId: row.booking_id,
    type: row.type,
    status: row.status,
    channel: row.channel,
    amountCents: row.amount_cents,
    stripePaymentIntentId: row.provider_reference,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).toISOString(),
    failureReason: row.failure_reason,
    note: row.note,
    siteId: row.site_id,
  }))
}

export async function mapBooking(row: Record<string, any>) {
  const addOns = await query("select * from public.booking_add_ons where booking_id = $1", [row.id])
  const extras = await query("select * from public.booking_extras where booking_id = $1 order by added_at", [row.id])
  return {
    id: row.id,
    reference: row.reference,
    groupId: row.group_id,
    clientId: row.client_id,
    dogId: row.dog_id,
    attendees: row.attendees,
    siteId: row.site_id,
    categoryId: row.category_id,
    variantId: row.variant_id,
    status: row.status,
    source: row.source,
    startAt: new Date(row.start_at).toISOString(),
    endAt: new Date(row.end_at).toISOString(),
    nights: row.nights,
    priceCents: row.price_cents,
    discountCents: row.discount_cents,
    depositCents: row.deposit_cents,
    addOns: addOns.rows.map((addOn) => ({
      addOnId: addOn.add_on_id,
      name: addOn.name,
      priceCents: addOn.price_cents,
      paymentTiming: addOn.payment_timing,
    })),
    extras: extras.rows.map((extra) => ({
      id: extra.id,
      label: extra.label,
      priceCents: extra.price_cents,
      addedBy: extra.added_by,
      addedAt: new Date(extra.added_at).toISOString(),
    })),
    transportLegs: row.transport_legs ?? [],
    passRedemptionId: row.pass_redemption_id,
    couponCode: row.coupon_code,
    acuityAppointmentId: row.acuity_appointment_id,
    acuityCalendarId: row.acuity_calendar_id,
    formAnswers: row.form_answers ?? {},
    groomNotes: row.groom_notes,
    haircutPhotoUrl: await signedOrNull("groom-photos", row.haircut_photo_path),
    haircutPhotoName: row.haircut_photo_name,
    extraChargeFlagged: row.extra_charge_flagged,
    createdAt: new Date(row.created_at).toISOString(),
  }
}

function uniqueIds(values: Array<string | null | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

async function rowsForIds<T extends Record<string, unknown>>(sql: string, ids: string[]) {
  if (ids.length === 0) return [] as T[]
  return (await query<T>(sql, [ids])).rows
}

export async function toSummaries(rows: Record<string, any>[]) {
  if (rows.length === 0) return []
  const bookingIds = uniqueIds(rows.map((row) => row.id))
  const clientIds = uniqueIds(rows.map((row) => row.client_id))
  const dogIds = uniqueIds(rows.map((row) => row.dog_id))
  const categoryIds = uniqueIds(rows.map((row) => row.category_id))
  const variantIds = uniqueIds(rows.map((row) => row.variant_id))
  const siteIds = uniqueIds(rows.map((row) => row.site_id))
  const [clients, dogs, categories, variants, sites, addOns, extras, payments, cards, flags] = await Promise.all([
    rowsForIds<{ id: string; first_name: string; last_name: string }>(
      "select id, first_name, last_name from public.clients where id = any($1::uuid[])",
      clientIds
    ),
    rowsForIds<{ id: string; name: string }>("select id, name from public.dogs where id = any($1::uuid[])", dogIds),
    rowsForIds<{ id: string; name: string; service_line: string; flow: string }>(
      "select id, name, service_line, flow from public.service_categories where id = any($1::text[])",
      categoryIds
    ),
    rowsForIds<{ id: string; name: string }>("select id, name from public.service_variants where id = any($1::text[])", variantIds),
    rowsForIds<{ id: string; name: string }>("select id, name from public.sites where id = any($1::text[])", siteIds),
    rowsForIds<{ booking_id: string; price_cents: number }>(
      "select booking_id, price_cents from public.booking_add_ons where booking_id = any($1::uuid[])",
      bookingIds
    ),
    rowsForIds<{ booking_id: string; price_cents: number }>(
      "select booking_id, price_cents from public.booking_extras where booking_id = any($1::uuid[])",
      bookingIds
    ),
    rowsForIds<{ booking_id: string; type: string; status: string; amount_cents: number }>(
      "select booking_id, type, status, amount_cents from public.payments where booking_id = any($1::uuid[])",
      bookingIds
    ),
    rowsForIds<{ client_id: string }>(
      "select distinct client_id from public.payment_methods where client_id = any($1::uuid[]) and deleted_at is null",
      clientIds
    ),
    rowsForIds<{ dog_id: string; n: number }>(
      "select dog_id, count(*)::int as n from public.dog_flags where dog_id = any($1::uuid[]) group by dog_id",
      dogIds
    ),
  ])
  const clientById = new Map(clients.map((row) => [row.id, row]))
  const dogById = new Map(dogs.map((row) => [row.id, row]))
  const categoryById = new Map(categories.map((row) => [row.id, row]))
  const variantById = new Map(variants.map((row) => [row.id, row]))
  const siteById = new Map(sites.map((row) => [row.id, row]))
  const addOnCents = new Map<string, number>()
  for (const row of addOns) addOnCents.set(row.booking_id, (addOnCents.get(row.booking_id) ?? 0) + row.price_cents)
  const extraCents = new Map<string, number>()
  for (const row of extras) extraCents.set(row.booking_id, (extraCents.get(row.booking_id) ?? 0) + row.price_cents)
  const paymentsByBooking = new Map<string, { type: string; status: string; amount_cents: number }[]>()
  for (const row of payments) {
    const list = paymentsByBooking.get(row.booking_id) ?? []
    list.push(row)
    paymentsByBooking.set(row.booking_id, list)
  }
  const cardClients = new Set(cards.map((row) => row.client_id))
  const flagsByDog = new Map(flags.map((row) => [row.dog_id, row.n]))
  return rows.map((row) => {
    const client = clientById.get(row.client_id)
    const category = categoryById.get(row.category_id)
    const total = Math.max(0, row.price_cents - row.discount_cents) + (addOnCents.get(row.id) ?? 0) + (extraCents.get(row.id) ?? 0)
    const paid = paidCents(paymentsByBooking.get(row.id) ?? [])
    const legs = Array.isArray(row.transport_legs) ? row.transport_legs : []
    return {
      id: row.id,
      reference: row.reference,
      groupId: row.group_id,
      status: row.status,
      source: row.source,
      startAt: new Date(row.start_at).toISOString(),
      endAt: new Date(row.end_at).toISOString(),
      nights: row.nights,
      siteId: row.site_id,
      siteName: siteById.get(row.site_id)?.name ?? row.site_id,
      categoryId: row.category_id,
      categoryName: category?.name ?? row.category_id,
      serviceLine: category?.service_line,
      flow: category?.flow,
      variantName: variantById.get(row.variant_id)?.name ?? row.variant_id,
      clientId: row.client_id,
      clientName: client ? `${client.first_name} ${client.last_name}` : "Client",
      dogId: row.dog_id,
      dogName: row.dog_id ? (dogById.get(row.dog_id)?.name ?? `${row.attendees} people`) : `${row.attendees} people`,
      attendees: row.attendees,
      totalCents: total,
      depositCents: row.deposit_cents,
      paidCents: paid,
      outstandingCents: row.status === "cancelled" ? 0 : Math.max(0, total - paid),
      hasTransport: legs.length > 0,
      isPassRedemption: Boolean(row.pass_redemption_id),
      hasCardOnFile: cardClients.has(row.client_id),
      dogFlagCount: row.dog_id ? (flagsByDog.get(row.dog_id) ?? 0) : 0,
    }
  })
}

export async function toSummary(row: Record<string, any>) {
  const [summary] = await toSummaries([row])
  return summary
}

export async function bookingDetail(bookingId: string) {
  const rows = await query("select * from public.bookings where id = $1", [bookingId])
  if (!rows.rowCount) return null
  const row = rows.rows[0]
  const [booking, clientRow, dogRow, category, group, payments, paymentMethod, summary] = await Promise.all([
    mapBooking(row),
    query("select * from public.clients where id = $1", [row.client_id]).then((result) => result.rows[0]),
    row.dog_id ? query("select * from public.dogs where id = $1", [row.dog_id]).then((result) => result.rows[0] ?? null) : Promise.resolve(null),
    getCategory({ id: row.category_id }, false),
    query("select * from public.bookings where group_id = $1 order by start_at", [row.group_id]),
    bookingPayments(row.id),
    defaultCard(row.client_id),
    toSummary(row),
  ])
  const [client, dog, groupBookings] = await Promise.all([
    mapClient(clientRow),
    dogRow ? mapDog(dogRow) : Promise.resolve(null),
    toSummaries(group.rows),
  ])
  return {
    summary,
    booking,
    client,
    dog,
    category: category.category,
    variant: category.category.variants.find((variant) => variant.id === booking.variantId) ?? category.category.variants[0],
    payments,
    paymentMethod,
    groupBookings,
  }
}

export async function nextReference(client?: { query: typeof query }) {
  const runner = client ?? { query }
  const updated = await runner.query<{ next_value: number }>(
    "update public.booking_reference_seq set next_value = next_value + 1 where id = 1 returning next_value - 1 as next_value"
  )
  return `DIT-${updated.rows[0].next_value}`
}

export { listSites }
