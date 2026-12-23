# Limitations

The portal is connected to the Express API and Postgres. Live third-party systems are not connected in this environment because the client has not supplied credentials.

## External blockers

- Acuity credentials are absent. Availability returns no slots. Staff cannot confirm a request, because confirmation now requires an Acuity appointment.
- Stripe keys are absent. Card checkout, purchases, pay links and staff card charges fail closed. No successful card payment is recorded.
- Mail (SMTP or Resend) is absent. OTP, verification, claim, reset, invite and other transactional emails cannot be delivered until mail is configured. In-app notifications still persist. Email rows stay `not_configured` rather than `accepted`. The retry job can send stored transactional messages after mail is connected. Redacted OTP rows are not retried.
- Xero, Lightspeed, Mailchimp, GA4, Meta, WhatsApp Cloud API and Deputy credentials are absent. Adapters and health checks exist; posting and sync stay disconnected.
- Shopify remains an external Shop Online link only.

## Remaining product constraints

- Catalogue Acuity calendar and appointment-type ids must be mapped before live availability works, even after credentials are added.
- Xero posting needs accountant-approved mapping and a tenant token.
- Lightspeed posting stays pending until `LIGHTSPEED_EDITION=retail_r` and the account, register, shop, item and payment-type mapping are confirmed.
- Data migration, production hosting, backups and CI/CD are delivery items that still need client environments.
- Next.js 16.4.4 has a published security advisory. Upgrade only after approval.
- The API database role bypasses RLS. Server-side authorisation is the live control. Do not expose the connection string.
- Unused frontend `lib/mock` modules remain in the repository. Production pages call the API.
- There is no Playwright suite. Journey checks are recorded in `docs/e2e.md`.
