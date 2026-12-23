# API

Base path: `/api/v1`. Successful responses use `{ "success": true, "data": ... }`. Failures use `{ "success": false, "error": { "code", "message" } }`.

Authenticated requests send `Authorization: Bearer <accessToken>`. The portal also sends `X-Active-Site-Id` and, during Login On Behalf, `X-Impersonate-Client-Id`.

## Health

- `GET /health`

## Auth

- `POST /auth/register`
- `POST /auth/login`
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

Admin login and session payloads include every site id. Other staff receive assigned sites only.

## Catalogue

Public reads: `/sites`, `/services`, `/services/slug/:slug`, `/services/:id`, `/add-ons`, `/locations`, `/packages`, `/packages/catalogue`, `/memberships/plans`, `/memberships/catalogue`, `/gift-cards/products`, `/transport-zones`, `/terms`, `/intake-questions`.

`GET /catalogue-rules` requires a session. Hidden services require `catalogue.manage`.

## Customers and dogs

- `GET/PATCH /customers/me`
- `GET /customers/me/dashboard`
- `GET /customers` staff search
- `GET /customers/:id` and `GET /customers/:id/staff`
- `GET/POST /dogs`, `GET/PATCH /dogs/:id`, staff dog file, intro status and flags

A client can read only their own dogs. Another client receives 403.

## Bookings and checkout

- `POST /bookings/availability` — empty slots, Acuity pending reason
- `POST /bookings/sites`
- `POST /bookings/quote`
- `POST /bookings` — stores `requested` and returns `{ outcome: "pending_integration", groupId, message }`
- `GET /bookings/mine`, `/bookings/groups/:id`, `/bookings`, `/bookings/:id`
- `POST /bookings/:id/cancel`
- `POST /bookings/:id/reschedule` — `INTEGRATION_PENDING`
- `POST /checkout/add-ons`, `/details`, `/options`, `/preview`

Quote drafts accept `attendees: 0` because the booking wizard starts with that default.

## Commerce and pay

Reads for wallet, payments, packages, memberships, receipts and gift-card redeem exist. Package, membership and gift-card checkout return `INTEGRATION_PENDING`. Pay-link GET works; pay-link POST and card charges stay pending. Staff can record `POST /commerce/payments/settle-manual` as an internal back-office settlement.

## Staff

- `GET /staff/today`
- `GET /staff/requests` — includes `weightLabel` and `answers`
- Confirm, decline, advance, extras
- `GET /staff/bookings/:id`
- Grooming day and job, notes, ready, flag
- Transport run and status

## Admin, reports, files

Admin covers staff, roles, integrations, sync events, audit, approvals, forms, terms, rules, coupons, wallet adjustments, refunds of already settled payments, Xero mapping metadata and catalogue patches.

Reports: filters plus overview, no-shows, deposits, lapsed, inactive packages, memberships, retention, intro, daily and CSV export.

Files: dog photo, dog documents, groom photo, signed redirects for stored objects. Unauthenticated file reads return 401.

## Pagination

Staff client search and booking lists return `{ items, page, pageSize, total }`.
