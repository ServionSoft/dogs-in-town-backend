# Testing

## Backend

```bash
npm test
npm run typecheck
npm run build
```

`tests/api.test.ts` covers:

- Health and catalogue
- Customer registration, dog create, cross-customer 403, unauthenticated 401
- Pending availability, pending booking create, package checkout 409
- Server-side quote, including `attendees: 0`
- Customer blocked from staff and reports
- Paddington staff isolation
- Admin login site ids, report filters and overview

Vitest is configured to ignore `dist/` so compiled copies are not run twice.

Tests create throwaway `@example.com` customers and staff. They write to the connected database. Do not point tests at a production dataset you cannot afford to dirty.

## Frontend

```bash
npm run typecheck
npm run lint
npm run build
```

Do not run `next build` while `next dev` is serving the same `.next` directory.
