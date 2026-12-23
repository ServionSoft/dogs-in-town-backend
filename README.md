# dogs-in-town-backend

Dogs in Town API (Node.js, Express, PostgreSQL / Supabase).

## Stack

- Node.js
- Express
- TypeScript
- PostgreSQL (Supabase)
- Vitest

## Setup

```bash
npm install
cp .env.example .env
npm run migrate
npm run seed
npm run dev
```

Copy values from `.env.example` into `.env`. Do not commit `.env`.

The API listens on `PORT` (default 4000) and allows `CORS_ORIGIN` (default `http://localhost:3000`).

Optional local seed accounts:

```bash
npm run seed:dev
```

Requires `SEED_DEV_ACCOUNTS=true` and `SEED_DEV_PASSWORD`. Never enable this in production. Catalogue seed does not insert customers or bookings.

## Env vars

See `.env.example` and `docs/env.md`.

## Scripts

- `npm run dev` — local development
- `npm run build` — compile TypeScript
- `npm run start` — serve compiled build
- `npm run typecheck` — TypeScript check
- `npm run migrate` — apply SQL migrations
- `npm run seed` — seed catalogue
- `npm run test` — API tests
- `npm run import:migration` — import `clients.json` from `MIGRATION_SOURCE_DIR`

## Docs

- `docs/architecture.md`
- `docs/schema.md`
- `docs/api.md`
- `docs/auth.md`
- `docs/integrations.md`
- `docs/env.md`
- `docs/testing.md`
- `docs/e2e.md`
- `docs/limitations.md`
- `docs/phase-1-report.md`
- `docs/delivery-report.md`

Acuity and Stripe stay fail-closed until credentials are supplied. The API does not store card data.
