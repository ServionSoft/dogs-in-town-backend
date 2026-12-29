# API

Base path: `/api/v1`. Successful responses use `{ "success": true, "data": ... }`. Failures use `{ "success": false, "error": { "code", "message" } }`.

Authenticated requests send `Authorization: Bearer <accessToken>` or the `dit.access` httpOnly cookie. The portal also sends `X-Active-Site-Id` and, during Login On Behalf, `X-Impersonate-Client-Id`.

## Health

- `GET /health`

## Auth

- `POST /auth/register`
- `GET /auth/csrf`
- `POST /auth/login`
- `GET /auth/sessions`
- `POST /auth/sessions/revoke-others`
- `POST /auth/refresh`
- `POST /auth/logout`
- `GET /auth/session`
- `POST /auth/email-code/request`
- `POST /auth/email-code/verify`
- `POST /auth/claim/request`
- `POST /auth/claim`
- `POST /auth/password-reset/request`
- `POST /auth/password-reset`
- `POST /auth/password`
- `POST /auth/login-on-behalf`
- `POST /auth/login-on-behalf/end`
- `POST /auth/staff-invite/accept`
- `POST /auth/verify-email/request`
- `POST /auth/verify-email`
- `POST /auth/recover/request`
- `POST /auth/recover`

## Notifications

- `GET /notifications`
- `POST /notifications/:id/read`
- `POST /notifications/read-all`
- `GET/PATCH /notifications/preferences`
- `GET /notifications/deliveries`

Email deliveries are recorded as `accepted` only after Resend returns an id, SMTP accepts the message, or the test transport captures it. Unconfigured mail is stored as `not_configured`. Failed sends stay `failed` or `queued` and are retried by the notification job.

## Webhooks

- `POST /webhooks/stripe` — raw body, Stripe signature required
- `POST /webhooks/acuity`

Admin login and session payloads include every site id. Other staff receive assigned sites only.

## Catalogue

Public reads: `/sites`, `/services`, `/services/slug/:slug`, `/services/:id`, `/add-ons`, `/locations`, `/packages`, `/packages/catalogue`, `/memberships/plans`, `/memberships/catalogue`, `/gift-cards/products`, `/transport-zones`, `/terms`, `/intake-questions`.

`GET /catalogue-rules` requires a session. Hidden services require `catalogue.manage`.

## Customers and dogs

- `GET/PATCH /customers/me`
- `POST /customers/me/deactivate`
- `PATCH /customers/:id/status`
- `GET /customers/me/dashboard`
- `GET /customers` staff search
- `GET /customers/:id` and `GET /customers/:id/staff`
- `GET/POST /dogs`, `GET/PATCH /dogs/:id`, staff dog file, intro status and flags

A client can read only their own dogs. Another client receives 403.

## Bookings and checkout

- `POST /bookings/availability` — Acuity times when connected; otherwise empty slots and a pending reason
- `POST /bookings/sites`
- `POST /bookings/quote` — uses the same pricing rules as checkout, including two-dog package prices and add-on quantities
- `POST /bookings` — stores `requested`. Payment rows match the priced amount due now. Returns `pending_integration`, or `requires_checkout` when Stripe can collect the remaining amount
- `GET /bookings/mine`, `/bookings/groups/:id`, `/bookings`, `/bookings/:id`
- `POST /bookings/:id/cancel` — restores wallet credit and pass or membership visits
- `POST /bookings/:id/reschedule` — requires a connected Acuity appointment
- `POST /checkout/add-ons`, `/details`, `/options`, `/preview` — preview applies coupons, pass or membership visits, and wallet credit

Quote drafts accept `attendees: 0` because the booking wizard starts with that default.

## Commerce and pay

- Wallet, payments, packages, memberships, receipts, gift-card redeem, coupon check
- `POST /commerce/memberships/:id/cancel`
- `POST /commerce/purchases/package|membership|gift-card` — Stripe Checkout when connected; otherwise `INTEGRATION_PENDING`
- `GET /commerce/purchases/:id`
- `GET/POST/DELETE /commerce/payment-methods...` — list, Stripe Setup Checkout, remove
- Pay-link GET and Stripe pay
- Staff payment link, saved-card or Checkout balance charge, custom charge
- `POST /commerce/payments/settle-manual` — internal back-office settlement

## Staff

- `GET /staff/today`
- `GET /staff/requests` — includes `weightLabel` and `answers`
- Confirm, decline, advance, extras
- `GET /staff/bookings/:id`
- Grooming day and job, notes, ready, flag
- Transport run and status

## Admin, reports, files

Admin covers staff, roles, integrations, sync events, audit, approvals, forms, terms, rules, coupons, wallet adjustments, refunds of already settled payments, Xero mapping metadata and catalogue patches.

Platform consoles:

- `GET/PUT /admin/settings`, `POST /admin/settings/logo`
- `GET /admin/email`, `POST /admin/email/test`, template list/update/preview
- `GET /admin/notifications/deliveries`, retry and bulk retry
- `GET /admin/security`, session revoke, account unlock
- `GET /admin/files`, orphans, soft-delete, purge
- `GET /admin/jobs`, history, manual run
- `GET /admin/health`
- `GET /admin/roles/catalog`, `POST /admin/roles/custom`
- `POST /admin/staff/:id/invite/resend`
- Public `GET /settings`

Reports: filters plus overview, no-shows, deposits, lapsed, inactive packages, memberships, retention, intro, daily and CSV export.

Files: dog photo, dog documents, groom photo, signed redirects for stored objects. Unauthenticated file reads return 401.

## Pagination

Staff client search and booking lists return `{ items, page, pageSize, total }`.
