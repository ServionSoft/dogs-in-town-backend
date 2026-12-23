import { withTransaction } from "../../database/pool.js"

export async function cancelBookingAndRestore(booking: Record<string, unknown>) {
  const bookingId = String(booking.id)
  await withTransaction(async (client) => {
    await client.query("update public.bookings set status = 'cancelled', updated_at = now() where id = $1", [bookingId])
    const walletPaid = await client.query<{ amount: string }>(
      "select coalesce(sum(amount_cents),0)::text as amount from public.payments where booking_id = $1 and channel = 'wallet' and status = 'succeeded'",
      [bookingId]
    )
    if (Number(walletPaid.rows[0].amount) > 0) {
      await client.query(
        "insert into public.wallet_entries (client_id, type, amount_cents, reason, booking_id) values ($1,'booking_refund',$2,$3,$4)",
        [booking.client_id, Number(walletPaid.rows[0].amount), `Wallet credit restored for ${booking.reference}`, bookingId]
      )
    }
    if (booking.pass_redemption_id) {
      await client.query("update public.package_passes set visits_used = greatest(visits_used - 1, 0), updated_at = now() where id = $1", [
        booking.pass_redemption_id,
      ])
    }
    if (booking.membership_redemption_id) {
      await client.query(
        "update public.memberships set visits_used_this_week = greatest(visits_used_this_week - 1, 0), updated_at = now() where id = $1",
        [booking.membership_redemption_id]
      )
    }
  })
}
