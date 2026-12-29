# Environment

Never commit `.env`. Copy from `.env.example`.

## Backend

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | `development`, `test` or `production` |
| `PORT` | API port, default 4000 |
| `CORS_ORIGIN` | Allowed browser origin, local default `http://localhost:3000` |
| `database_url` / `APP_DATABASE_URL` | Postgres connection string |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Defaults to `true`. Set `false` only for a documented emergency. |
| `DATABASE_SSL_CA` | Optional path to the Supabase CA certificate. Relative paths resolve from the process working directory. Defaults to `certs/supabase-prod-ca-2021.crt`, including when the API starts from `dist/src/server.js`. |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Auth password grant and token checks |
| `SUPABASE_SERVICE_ROLE_KEY` | Storage upload and signed URLs |
| `SUPABASE_JWT_AUD` | Expected JWT audience, default `authenticated` |
| `SEED_DEV_ACCOUNTS` | Must stay `false` outside local seed |
| `SEED_DEV_PASSWORD` | Local staff seed password only |
| `PUBLIC_APP_URL` | Frontend origin used in invite and Stripe return URLs |
| `SMTP_*` / `RESEND_API_KEY` / `SMTP_FROM` | OTP, verification, reset, invite, booking, payment and account mail |
| `ACUITY_USER_ID` / `ACUITY_API_KEY` | Acuity availability and appointments |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Stripe Checkout and webhooks |
| `XERO_*`, `LIGHTSPEED_*`, `MAILCHIMP_*` | Accounting, POS and marketing adapters. Lightspeed sale posting also needs `LIGHTSPEED_EDITION=retail_r` and the confirmed account, register, shop, item and payment-type ids. |
| `GA4_*`, `META_*`, `WHATSAPP_*`, `DEPUTY_*` | Analytics, ads, messaging and optional roster |
| `SHOP_URL` | Marks the Shopify Shop Online link as configured. No Shopify API is used. |

## Frontend

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | Express origin, local default `http://localhost:4000` |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | Optional floating chat button |
| `NEXT_PUBLIC_MAIN_SITE_URL` | Header link to the main site |
| `NEXT_PUBLIC_SHOP_URL` | External Shopify collection |
| `NEXT_PUBLIC_TERMS_URL` | Public terms page |

Frontend env must not contain backend secrets.
