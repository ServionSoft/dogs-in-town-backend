import { query } from "../../database/pool.js"
import { paidCents } from "../../shared/money.js"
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

export async function toSummary(row: Record<string, any>) {
  const booking = await mapBooking(row)
  const client = await query("select first_name, last_name from public.clients where id = $1", [row.client_id])
  const dog = row.dog_id ? await query("select name from public.dogs where id = $1", [row.dog_id]) : { rows: [] }
  const category = await query("select name, service_line, flow from public.service_categories where id = $1", [row.category_id])
  const variant = await query("select name from public.service_variants where id = $1", [row.variant_id])
  const site = await query("select name from public.sites where id = $1", [row.site_id])
  const payments = await bookingPayments(row.id)
  const extras = booking.extras.reduce((sum, extra) => sum + extra.priceCents, 0)
  const addOns = booking.addOns.reduce((sum, addOn) => sum + addOn.priceCents, 0)
  const total = Math.max(0, booking.priceCents - booking.discountCents) + addOns + extras
  const paid = paidCents(payments)
  const flags = row.dog_id ? await query("select count(*)::int as n from public.dog_flags where dog_id = $1", [row.dog_id]) : { rows: [{ n: 0 }] }
  return {
    id: booking.id,
    reference: booking.reference,
    groupId: booking.groupId,
    status: booking.status,
    source: booking.source,
    startAt: booking.startAt,
    endAt: booking.endAt,
    nights: booking.nights,
    siteId: booking.siteId,
    siteName: site.rows[0]?.name ?? booking.siteId,
    categoryId: booking.categoryId,
    categoryName: category.rows[0]?.name ?? booking.categoryId,
    serviceLine: category.rows[0]?.service_line,
    flow: category.rows[0]?.flow,
    variantName: variant.rows[0]?.name ?? booking.variantId,
    clientId: booking.clientId,
    clientName: client.rowCount ? `${client.rows[0].first_name} ${client.rows[0].last_name}` : "Client",
    dogId: booking.dogId,
    dogName: dog.rows[0]?.name ?? `${booking.attendees} people`,
    attendees: booking.attendees,
    totalCents: total,
    depositCents: booking.depositCents,
    paidCents: paid,
    outstandingCents: booking.status === "cancelled" ? 0 : Math.max(0, total - paid),
    hasTransport: booking.transportLegs.length > 0,
    isPassRedemption: Boolean(booking.passRedemptionId),
    hasCardOnFile: false,
    dogFlagCount: flags.rows[0].n,
  }
}

export async function bookingDetail(bookingId: string) {
  const rows = await query("select * from public.bookings where id = $1", [bookingId])
  if (!rows.rowCount) return null
  const booking = await mapBooking(rows.rows[0])
  const clientRow = (await query("select * from public.clients where id = $1", [booking.clientId])).rows[0]
  const dogRow = booking.dogId ? (await query("select * from public.dogs where id = $1", [booking.dogId])).rows[0] : null
  const category = await getCategory({ id: booking.categoryId }, false)
  const group = await query("select * from public.bookings where group_id = $1 order by start_at", [booking.groupId])
  return {
    summary: await toSummary(rows.rows[0]),
    booking,
    client: await mapClient(clientRow),
    dog: dogRow ? await mapDog(dogRow) : null,
    category: category.category,
    variant: category.category.variants.find((variant) => variant.id === booking.variantId) ?? category.category.variants[0],
    payments: await bookingPayments(booking.id),
    paymentMethod: null,
    groupBookings: await Promise.all(group.rows.map(toSummary)),
  }
}

export async function nextReference() {
  const updated = await query<{ next_value: number }>(
    "update public.booking_reference_seq set next_value = next_value + 1 where id = 1 returning next_value - 1 as next_value"
  )
  return `DIT-${updated.rows[0].next_value}`
}

export { listSites }
