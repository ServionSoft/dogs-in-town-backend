# Limitations

Phase 1 is not production-complete.

## Blockers for live booking and payment

- Acuity is disconnected. The customer wizard cannot choose a time.
- Stripe is disconnected. The API will not claim a card charge succeeded.
- Reschedule, package, membership and gift-card purchase stay `INTEGRATION_PENDING`.

## Auth and messaging

- Secret-key Auth admin and Data API calls return 401. User creation uses SQL.
- OTP, claim and reset emails are not sent. `devCode` is always `null`.
- Staff invite creates a database row only. It does not create an Auth user or send mail.
- Optional `seed:dev` staff accounts are off unless explicitly enabled.

## Product gaps

- Checkout still renders the original mock hosted-card widget. Payment calls fail closed.
- `lib/mock` remains in the frontend repo for leftover demo/dev screens. Production `lib/api` modules call HTTP or throw pending errors.
- Restore catalogue from admin is forbidden; catalogue changes go through seed or admin patches.
- Some catalogue audit writes are missing for add-on, package and membership patches.
- Staff decline does not write an audit row.
- Reports include requested bookings that are not cancelled. Test and verification requests therefore appear in overview totals.
- Client file address can render as empty punctuation when address fields are blank.
- Pre-existing hydration warnings remain on Logo, catalogue and login.

## Operations

- The API database role bypasses RLS. Do not expose that connection string.
- Rate limit is 120 requests per minute per process.
- Tests and browser verification created throwaway `@example.com` records in the connected database.
