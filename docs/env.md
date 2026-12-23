# Environment

Never commit `.env`. Copy from `.env.example`.

## Backend

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test` or `production` |
| `PORT` | API port, default 4000 |
| `CORS_ORIGIN` | Allowed browser origin, local default `http://localhost:3000` |
| `database_url` / `APP_DATABASE_URL` | Postgres connection string |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Auth password grant and token checks |
| `SUPABASE_SERVICE_ROLE_KEY` | Storage upload and signed URLs |
| `SUPABASE_JWT_AUD` | Expected JWT audience, default `authenticated` |
| `SEED_DEV_ACCOUNTS` | Must stay `false` outside local seed |
| `SEED_DEV_PASSWORD` | Local staff seed password only |

## Frontend

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Express origin, local default `http://localhost:4000` |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | Optional floating chat button |
| `NEXT_PUBLIC_MAIN_SITE_URL` | Header link to the main site |
| `NEXT_PUBLIC_SHOP_URL` | External Shopify collection |
| `NEXT_PUBLIC_TERMS_URL` | Public terms page |

Frontend env must not contain backend secrets.
