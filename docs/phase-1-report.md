# Phase 1 completion report

Verdict: **PHASE 1 INCOMPLETE**

Estimated completion: **86%**

The portal now talks to a real API and persisted Postgres data, but live booking, live payment, email delivery and a fully finished staff-invite path are still open. That is enough to withhold a complete verdict.

## A. What was built

- Express API with health, auth, catalogue, customers, dogs, bookings, checkout, commerce, staff, admin, reports, pay and files.
- Postgres schema, RLS, private storage buckets and catalogue seed.
- Frontend `lib/api` conversion from mock transport to HTTP, with explicit pending errors where Phase 2 providers are required.

## B. Schema

60 application tables plus `app_sessions` and `schema_migrations`. RLS is enabled. Storage buckets are private.

## C. API contract

JSON envelope `{ success, data }` / `{ success: false, error }`. Money is integer cents. Staff and client isolation is enforced on the server.

## D. Auth

Password login works through GoTrue. Sessions carry role and site ids. Admin sessions include all sites. Secret-key Auth admin remains 401, so user creation uses SQL.

## E. Integrations

Providers remain `not_connected`. Booking create stores a request and pending payment. Card and purchase endpoints fail closed.

## F. Evidence

- Backend `npm test`: 1 file, 9 tests passed. Vitest now excludes `dist/` so compiled copies are not run twice.
- Backend typecheck and build succeeded.
- Frontend typecheck succeeded. Lint previously exited 0 with unused-variable warnings.
- Browser: customer register/account/dog/catalogue/booking time step; staff Today, clients, requests, booking detail, grooming, transport, approvals; reports; admin overview, sites, services, integrations, users, audit.
- File upload API returned 201; unauthenticated file read returned 401.

## G. Limitations

See `docs/limitations.md`. The customer cannot finish a booking in the UI while Acuity availability is pending. OTP email is not delivered. Staff invite cannot sign in. Mock card UI remains on checkout screens.

## H. Setup

See the backend and frontend READMEs. Start Postgres-backed API on port 4000, then the Next.js app on port 3000 with `NEXT_PUBLIC_API_BASE_URL`.

Do not seed demo customers or bookings into production. Do not enable `SEED_DEV_ACCOUNTS` in production.
