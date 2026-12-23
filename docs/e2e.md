# End-to-end verification

Evidence collected against local `http://localhost:3000` and `http://localhost:4000`.

## Customer

- Register page loaded sites from `GET /api/v1/sites`.
- A throwaway customer registered, session persisted, `/account` loaded from `GET /api/v1/customers/me/dashboard`.
- Profile showed the persisted name, email and mobile.
- Dog create persisted and the dog detail page loaded.
- Homepage catalogue loaded service cards from the API.
- Booking wizard reached the time step. Quote succeeded after allowing `attendees: 0`. Add-ons showed names and prices. Every date stayed disabled because availability is Acuity-pending, so the wizard could not submit a slot.

## Staff and admin

After admin login returned all five sites:

- `/staff/today` loaded Alexandria capacity from `GET /api/v1/staff/today`.
- `/staff/clients` listed persisted Alexandria clients.
- Client file loaded dogs and wallet.
- `/staff/bookings` loaded the site calendar.
- `/staff/requests` listed API requests after the payload included `answers` and `weightLabel`.
- A request was confirmed; `/admin/audit` showed `Booking confirmed`.
- Staff booking detail loaded reference, dog, pending payment and outstanding balance.
- `/staff/grooming` and `/staff/transport` loaded empty-day states from the API.
- `/staff/approvals` loaded the empty queue.
- `/reports` loaded overview figures from persisted bookings.
- `/admin`, `/admin/sites`, `/admin/services`, `/admin/integrations`, `/admin/users` loaded API catalogue and staff rows.

## Files

API upload of a PNG photo and a PDF document returned 201. Unauthenticated photo read returned 401. Authenticated staff read redirected to a signed storage URL.

## What was not completed in the browser

- Booking confirmation through the customer wizard, because no Acuity slot exists.
- Live card payment.
- OTP email receipt.
- Browser file-picker upload. Upload was verified through the API.
