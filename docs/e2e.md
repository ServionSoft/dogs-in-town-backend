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

## Core platform verification, 24 December 2026

Local servers: frontend `http://localhost:3000`, API `http://localhost:4000`.

- `GET /health` returned 200. `GET /api/v1/settings` returned 200. Unauthenticated `GET /api/v1/admin/settings` and `GET /api/v1/admin/health` returned 401.
- Homepage and `/locations` loaded public catalogue and site data. Public description came from settings.
- `/register` loaded the create-account form and usual-location control.
- A leftover front-desk session opened `/staff/today` for Paddington. Capacity 24, booked 0. `/admin/settings` and `/admin/health` showed the permission gate for that role. `localStorage` held `dit.session` and `dit.activeSite` only. No access or refresh tokens were stored there.
- Sign out called `POST /api/v1/auth/logout` with 200, cleared local session keys, and returned to `/`.
- After logout, `/admin/settings` redirected to `/login?next=%2Fadmin%2Fsettings`. `/staff/today` redirected to `/login?next=%2Fstaff%2Ftoday`.
- Failed password login for `nobody@example.com` returned 401. The page showed `Email or password is incorrect.` The login 401 did not call a successful refresh.
- `/dev/login-as` loaded in development and stated that demo impersonation is disabled.
- Mobile viewport 390×844 showed the homepage with the collapsed menu.
- Connected database counts after this run: clients 150, staff 202, platform settings 1, email templates 19, platform roles 5, job locks 7, `job_locks` RLS enabled.

## What was not completed in the browser

- Successful customer, staff or admin password login, because no credentials were used in this run.
- Admin settings save/reload, email test send, notification retry UI, file manager, job history and health dashboard after an admin sign-in.
- Booking confirmation through the customer wizard, because no Acuity slot exists.
- Live card payment.
- OTP email receipt.
- Browser file-picker upload. Upload was verified through the API.
- Live mailbox delivery of verification, recovery, reset, invite and booking emails.
- Cross-site denial with two live staff accounts.
