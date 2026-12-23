# Architecture

Phase 1 of the Dogs in Town portal uses the existing Next.js app as the UI and a new Express API as the system of record.

## Repositories

- Frontend: `D:\dog-in-town` — Next.js 16, React 19, TypeScript. Pages, routes and workflows were preserved. `lib/api` now calls the Express API.
- Backend: `D:\dogs-in-town-backend` — Node.js, Express 5, TypeScript, PostgreSQL through `pg`.

## Runtime

```
Browser
  -> Next.js on :3000
    -> Express on :4000  (NEXT_PUBLIC_API_BASE_URL)
      -> Supabase Postgres (direct connection)
      -> Supabase Auth password grant
      -> Supabase Storage private buckets
```

The API binds to `0.0.0.0` and reads `PORT` (default 4000). CORS is limited to `CORS_ORIGIN`.

## Layers

- `src/server.ts` starts the HTTP server.
- `src/app.ts` applies Helmet, CORS, JSON parsing, rate limiting, request logging and route mounts.
- Route modules validate input with Zod, enforce session and capability checks, then run SQL.
- `src/database/pool.ts` opens a Postgres pool. The connection string is parsed manually because the database password can contain reserved URL characters.
- `src/modules/auth/supabase-auth.ts` creates Auth users in SQL and signs in through GoTrue.

## Data access

The Express process uses the database role from `database_url` / `APP_DATABASE_URL`. That role bypasses RLS. RLS remains enabled on public tables so the Data API cannot read them with the anon or authenticated keys.

## Money and time

- Money is stored and returned as integer cents, AUD, GST inclusive.
- Business dates use Australia/Sydney.

## What Phase 1 does not own

Acuity remains the future availability authority. Stripe live charges, Xero, Lightspeed, Mailchimp, GA4/Google Ads, Meta Pixel/CAPI, WhatsApp and Deputy are Phase 2. Shopify stays an external Shop Online link.
