# Testing

## Backend

```bash
npm test
npm run typecheck
npm run build
```

`tests/api.test.ts` covers:

- Health and catalogue
- Customer registration, unverified booking 403, email verification, dog create, cross-customer 403, unauthenticated 401
- Notification inbox, read state, preferences, delivery ledger, duplicate welcome prevention, deactivation and recovery
- Staff notification inbox
- Pending availability, pending booking create, package checkout 409
- Server-side quote, including `attendees: 0`
- Wallet preview, invalid coupon, unsigned Stripe webhook, saved-card setup pending without Stripe
- HttpOnly login cookie, duplicate booking 409
- Customer blocked from staff and reports
- Paddington staff isolation
- Admin login site ids, report filters and overview
- Malformed JSON 400 and past booking slot 422
- Notice window, intro eligibility, 24-hour cancel window, gift-card redeem once, rejected non-image upload, staff unpaid queue, admin site capacity, invalid token 401
- Two-dog package quote charged once, with stored booking totals matching the quote

Vitest is configured to ignore `dist/` so compiled copies are not run twice.

Tests create throwaway `@example.com` customers and staff. They write to the connected database. Do not point tests at a production dataset you cannot afford to dirty.

`tests/core-platform.test.ts` covers signature, template escaping and capability whitelist helpers.

`tests/security.test.ts` covers unauthenticated admin access, CSRF origin/token rejection, generic login failure, unsigned Acuity webhooks and public settings without secrets. Cookie-authenticated test posts send Origin and `X-CSRF-Token`. Login and register responses set HttpOnly cookies and do not return tokens in JSON.

## Frontend

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Frontend unit tests cover booking-draft resets and money formatting. Journey checks are recorded in `docs/e2e.md`. There is no Playwright suite yet.

Do not run `next build` while `next dev` is serving the same `.next` directory.
