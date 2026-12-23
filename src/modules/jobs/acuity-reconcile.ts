import { query } from "../../database/pool.js"
import { acuityConfigured, acuityGetAppointment } from "../integrations/acuity.js"

export async function reconcileAcuityAppointments() {
  if (!acuityConfigured()) return
  const rows = await query<{ id: string; acuity_appointment_id: string; status: string; start_at: string }>(
    `select id, acuity_appointment_id, status, start_at
     from public.bookings
     where acuity_appointment_id <> ''
       and status in ('confirmed', 'checked_in', 'ready_for_pickup')
     order by start_at
     limit 100`
  )
  for (const booking of rows.rows) {
    try {
      const appointment = await acuityGetAppointment(booking.acuity_appointment_id)
      if (appointment.canceled && booking.status !== "cancelled") {
        await query("update public.bookings set status = 'cancelled', updated_at = now() where id = $1", [booking.id])
        await query(
          `insert into public.sync_exceptions (provider, external_event_id, event_type, status, error_summary, payload)
           values ('acuity',$1,'reconcile_cancel','resolved','Acuity appointment was cancelled.',$2::jsonb)`,
          [booking.acuity_appointment_id, JSON.stringify({ bookingId: booking.id })]
        )
      }
    } catch (error) {
      await query(
        `insert into public.sync_exceptions (provider, external_event_id, event_type, status, error_summary, payload)
         values ('acuity',$1,'reconcile','failed',$2,$3::jsonb)`,
        [
          booking.acuity_appointment_id,
          error instanceof Error ? error.message : "Acuity reconciliation failed",
          JSON.stringify({ bookingId: booking.id }),
        ]
      )
    }
  }
}
