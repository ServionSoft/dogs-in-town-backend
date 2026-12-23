# End-to-end verification

Evidence collected against local `http://localhost:3000` and `http://localhost:4000`.

## Customer

- Register page loaded sites from `GET /api/v1/sites`.
- A throwaway customer registered, session persisted, `/account` loaded from `GET /api/v1/customers/me/dashboard`.
- Profile showed the persisted name, email and mobile.
- Dog create persisted. After refresh, `/account/dogs` still showed Maple.
- Homepage catalogue loaded service cards from the API.
- Booking wizard reached Services, Appointment, Location and Time. Quote and add-ons loaded from the API. Every date stayed disabled because availability is Acuity-pending, so the wizard could not submit a slot.
- `/account/wallet` showed a persisted `$0.00` balance and gift-card redeem.
- `/account/packages` and `/account/membership` showed empty states from the API.
- `/account/bookings` and `/account/receipts` showed empty persisted lists.
- Gift-card checkout refused payment with `Gift card checkout stays pending until Stripe is connected. No payment has been taken.`
- Payment methods showed no saved card and that saved cards stay pending until Stripe is connected.
- OTP request returned `EMAIL_NOT_CONFIGURED` when mail was not configured.
- Registration now leaves the account unverified until the emailed code is entered. API tests capture that code, verify the account, then book. Live mailbox receipt still needs mail credentials.
- A fresh browser customer registered, landed on `/register/verify`, saw the verify banner, opened `/account/notifications`, marked the welcome item read, saved a preference change, then verified with a locally issued code because mail is unconfigured. The banner disappeared and the session showed `emailVerified: true`.
- Logout returned to `/`. Password sign-in worked. Profile deactivation redirected to `/recover`. Login then returned `ACCOUNT_DISABLED`. Recovery request failed closed with `EMAIL_NOT_CONFIGURED`. After a locally issued recovery code, the account signed in again.
- Forgot-password page loaded. Reset delivery cannot complete until mail is configured.

## Staff and admin

Earlier browser checks against a staff/admin session:

- `/staff/today` loaded site capacity from `GET /api/v1/staff/today`.
- `/staff/clients` listed persisted clients.
- `/staff/bookings`, `/staff/grooming`, `/staff/transport` and `/staff/approvals` loaded API data.
- `/reports` loaded overview figures from persisted bookings.
- `/admin`, `/admin/sites`, `/admin/services`, `/admin/integrations`, `/admin/users` loaded API catalogue and staff rows.
- `/admin/sites` showed daily capacities Alexandria 40, Edgecliff 20, Marrickville 32, Paddington 24, Zetland 28. Saving Alexandria returned `Site saved`.
- `/staff/today` showed capacity and the Unpaid section.
- Shop Online linked to `https://dogsintown.com.au/collections/all`.
- `/account/dogs` showed Maple after refresh. `/account/wallet` showed `$0.00`.

Current confirm logic refuses to mark a request confirmed until Acuity creates the appointment. That path cannot be completed in this environment.

A Paddington manager signed in, opened `/staff/notifications`, and after a verified customer booking request saw an unread in-app item. The matching email row stayed `not_configured`. The staff client file showed the customer as Active with a deactivate control.

## Files

API upload of a PNG photo and a PDF document returned 201. Unauthenticated photo read returned 401. Authenticated staff read redirected to a signed storage URL.

## What was not completed in the browser

- Booking confirmation through the customer wizard, because no Acuity slot exists.
- Live card payment.
- OTP email receipt.
- Browser file-picker upload. Upload was verified through the API.
- Live mailbox delivery of verification, recovery, reset, invite and booking emails.
