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

Optional local seed accounts:

```bash
npm run seed:dev
```

Requires `SEED_DEV_ACCOUNTS=true` and `SEED_DEV_PASSWORD`. Never enable this in production.

## Env vars

See `.env.example`:

- `NODE_ENV`
- `PORT`
- `CORS_ORIGIN`
- `database_url` / `APP_DATABASE_URL`
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_JWT_AUD`
- `SEED_DEV_ACCOUNTS`
- `SEED_DEV_PASSWORD`

## Scripts

- `npm run dev` — local development
- `npm run build` — compile TypeScript
- `npm run start` — serve compiled build
- `npm run typecheck` — TypeScript check
- `npm run migrate` — apply SQL migrations
- `npm run seed` — seed catalogue
- `npm run test` — API tests
