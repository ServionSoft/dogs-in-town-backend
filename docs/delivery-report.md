# Delivery report

Source of truth: Dogs in Town Booking Portal Rebuild proposal, 8 December 2026.

The portal and API are implemented against persisted Postgres data. Live Acuity, Stripe, mail and the other provider accounts are not connected in this environment. The project is not production-complete.

Status key:

- COMPLETE AND VERIFIED
- IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED
- NOT COMPLETE

## 1. Implementation summary

Customer, staff and admin screens call the Express API. Bookings, dogs, wallet, catalogue and reports persist. Card payments, live availability and OTP delivery fail closed until the matching provider is configured.

This pass aligned quote, checkout preview and booking create on one pricing model: two-dog package prices are charged once, banded services stay per dog, add-on quantities and long-weekend surcharge are stored on the booking, and payment rows match the priced amount due now. Server rules also enforce intro eligibility, notice days, site capacity and the 24-hour customer change window. Cancel and decline restore wallet credit and pass or membership visits. Admin can edit daily site capacity. Staff today returns unpaid balances. `/dev` returns 404 in production.

## 2. Scope versus delivery

| Requirement | Status |
| --- | --- |
| Customer register, login, logout, password recovery | COMPLETE AND VERIFIED for password, verification, deactivation and recovery flows; live OTP delivery IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Email verification / OTP | App verification COMPLETE AND VERIFIED in tests; live mail IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Transactional email and notifications | In-app inbox, preferences, delivery ledger and retries COMPLETE AND VERIFIED locally; live mail IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Profile, multiple dogs, notes, documents | COMPLETE AND VERIFIED for profile and dogs; file upload verified through the API |
| Service, location, pricing, booking wizard | COMPLETE AND VERIFIED to the time step; live slot selection IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Live availability and Acuity appointment create/update/cancel | IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Multi-dog and recurring booking persistence | COMPLETE AND VERIFIED at API level for request creation |
| Booking history, cancel, reschedule | Cancel COMPLETE AND VERIFIED at API level; reschedule IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Stripe checkout, deposits, saved cards, webhooks, refunds | IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Packages, memberships, gift cards, wallet, coupons | Entitlement and wallet rules COMPLETE AND VERIFIED locally; purchases IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Shopify Shop Online link | COMPLETE AND VERIFIED as an external link |
| Staff roles, site scoping, back office | COMPLETE AND VERIFIED for isolation and screen loads; confirm stays blocked without Acuity |
| Admin catalogue, staff, refunds, reports, CSV | COMPLETE AND VERIFIED for local persisted data, including daily capacity |
| Xero, Lightspeed, Mailchimp, GA4, Ads, Meta, WhatsApp | IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED |
| Deputy | Optional; IMPLEMENTED BUT EXTERNAL ACCESS REQUIRED if selected |
| Data migration rehearsal | NOT COMPLETE — importer exists; client source files were not supplied |
| Production hosting, backups, monitoring | NOT COMPLETE — client environments not supplied |
| Playwright customer/staff/admin journeys | NOT COMPLETE |
| Next.js 16.4.4 security upgrade | NOT COMPLETE |

## 3. Backend architecture

Express 5 modular routes, Zod validation, Postgres via `pg`, provider adapters under `src/modules/integrations`, scheduled jobs for membership reset/charge and Acuity reconciliation. Quote, checkout preview and booking create share `priceCheckout`.

## 4. Database

Migrations through `202612230004_auth_notifications.sql`. Unique active booking per dog and start time. RLS remains enabled. The API role still bypasses RLS; Express is the live isolation control.

## 5. API

See `docs/api.md`. Auth accepts Bearer tokens or httpOnly cookies.

## 6. Frontend

Existing Next.js routes preserved. Checkout uses Stripe-hosted payment copy. Tokens are no longer written to `localStorage`. `lib/mock` remains in the repo as unused legacy modules. `/dev` is blocked in production.

## 7. Integrations

All required adapters exist and fail closed without credentials. None are live in this environment. Shopify is a Shop Online link only.

## 8. Security

Helmet, CORS allow-list, rate limits, hashed OTP, server RBAC, site scoping, httpOnly cookies, webhook signature checks, no raw card storage. Next.js 16.4.4 still has a published advisory.

## 9. Tests

- Backend `npm test`: 32/32 passed
- Backend typecheck and build: passed
- Frontend typecheck: passed
- Frontend lint: 0 errors, 38 unused-variable warnings
- Frontend `npm test`: 3/3 passed
- Frontend production build: passed on retry after the Next.js advisory stop
- Production `/dev/demo`: 404

## 10. Build and deployment

Local API on port 4000 and Next.js on port 3000. CI workflow files exist. Production hosting is not configured.

## 11. Environment and credentials required

See `.env.example` and `docs/env.md`. Live operation needs Acuity, Stripe, mail, catalogue Acuity mappings, `SHOP_URL` / `NEXT_PUBLIC_SHOP_URL`, and the other provider credentials listed there.

## 12. Remaining blockers

- Client credentials and Acuity calendar/type mapping
- Mail delivery
- Lightspeed edition confirmation and sale mapping
- Xero accountant mapping
- Migration source files
- Production hosting, backups, monitoring
- Playwright suite
- Next.js upgrade

## 13. Production deployment checklist

1. Supply provider credentials and map Acuity calendars and appointment types.
2. Configure mail and send a real OTP.
3. Complete a sandbox Stripe payment and webhook.
4. Confirm one Acuity availability and appointment lifecycle.
5. Upgrade Next.js after approval.
6. Load migration source data into a rehearsal environment and reconcile counts.
7. Configure hosting, backups, monitoring and CI secrets.
8. Run UAT against the approved scenarios.
