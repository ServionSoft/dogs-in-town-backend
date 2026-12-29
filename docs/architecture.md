# Architecture

The Dogs in Town portal uses the existing Next.js app as the UI and the Express API as the system of record.

## Repositories

- Frontend: `D:\dog-in-town` — Next.js 16, React 19, TypeScript. Pages, routes and workflows were preserved. `lib/api` calls the Express API.
- Backend: `D:\dogs-in-town-backend` — Node.js, Express 5, TypeScript, PostgreSQL through `pg`.

## Runtime

```
Browser
  -> Next.js on :3000
    -> Express on :4000  (NEXT_PUBLIC_API_BASE_URL)
      -> Supabase Postgres (direct connection)
      -> Supabase Auth password grant
      -> Supabase Storage private buckets
      -> Acuity / Stripe / mail / other providers when credentials exist
```

The API binds to `0.0.0.0` and reads `PORT` (default 4000). CORS is limited to `CORS_ORIGIN`.

## Layers

- `src/server.ts` starts the HTTP server.
- `src/app.ts` applies Helmet, CORS, Stripe raw-body webhook parsing, JSON parsing, rate limiting, request logging and route mounts.
- Route modules validate input with Zod, enforce session and capability checks, then run SQL.
- Provider adapters live under `src/modules/integrations`. They call official APIs only when credentials are present and fail closed otherwise.
- `src/database/pool.ts` opens a Postgres pool. The connection string is parsed manually because the database password can contain reserved URL characters. TLS verification uses the Supabase CA and `rejectUnauthorized: true`.
- Cookie mutations are CSRF-protected. Platform sessions are stored hashed in `platform_sessions`.
- Admin consoles for settings, email, notifications, security, files, jobs and health read live API data.
- `src/modules/auth/supabase-auth.ts` creates Auth users in SQL and signs in through GoTrue.

## Data access

The Express process uses the database role from `database_url` / `APP_DATABASE_URL`. That role bypasses RLS. RLS remains enabled on public tables so the Data API cannot read them with the anon or authenticated keys. Customer isolation and site restrictions are enforced in Express.

## Money and time

- Money is stored and returned as integer cents, AUD, GST inclusive.
- Business dates use Australia/Sydney.
- Quote, checkout preview and booking create share the same pricing rules for two-dog package prices, banded per-dog prices, add-on quantities, member discount, long-weekend surcharge, coupons, package visits, membership visits and wallet credit. Booking rows and payment rows are allocated from that priced total.
- Card data is collected only on Stripe Checkout. The API never accepts raw card numbers.

## External authority

- Acuity is the source of appointment availability and confirmed appointments.
- Stripe is the source of card payment success. A payment stays `pending` until a verified webhook or a successful off-session charge.
- Staff confirmation requires a successful Acuity appointment create.
