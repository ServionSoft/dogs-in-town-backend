# Authentication and authorisation

## Roles

`client`, `front_desk`, `groomer`, `driver`, `manager`, `admin`.

Capabilities are loaded from `public.role_capabilities`. Custom staff roles live in `public.platform_roles`. The in-code matrix is used only when a system role has no database rows. Authorisation is enforced in Express, not only in the UI. The portal reads capabilities from the session payload and does not fall back to a hardcoded matrix.

## Sign-in

1. Password login uses Supabase Auth `grant_type=password` with the publishable key.
2. The API then loads the matching `staff_users` or `clients` row.
3. The API sets `HttpOnly` cookies `dit.access` and `dit.refresh`. Login responses return the session only. The portal keeps `dit.session` for display and does not store access tokens in `localStorage`. Bearer tokens remain accepted for API tests.
4. Failed password attempts are stored in `login_attempts` and `account_lockouts`. Account lockout cannot be bypassed by changing IP. Errors stay generic.
5. Cookie-authenticated mutations require a matching `dit.csrf` cookie, `X-CSRF-Token` header, and an allowed Origin or Referer. Bearer requests skip CSRF.
6. When `CORS_ORIGIN` is an HTTPS site other than localhost, session and CSRF cookies use `SameSite=None; Secure; Partitioned` so the Vercel portal can call the Render API. Localhost keeps `SameSite=Lax`.

Admin sessions receive every site id so `/staff/today` can load. Staff without a site assignment cannot open site-scoped boards.

## Account creation workaround

The configured secret key currently returns 401 for Auth admin and Data API REST. Phase 1 therefore:

- Creates `auth.users` and `auth.identities` through the database connection.
- Signs in through GoTrue with the publishable key.
- Uses direct Postgres for application data.

Do not treat that as a reason to weaken RLS.

## Email codes

Sign-in, claim, password-reset, email-verification and account-recovery codes are generated with `crypto.randomInt`, stored as bcrypt hashes, expire after 15 minutes and lock after 5 failed attempts. The API returns `devCode: null`. Delivery uses SMTP or Resend when configured. SMTP connections time out instead of leaving password-reset requests hanging. Logout, password changes and account deactivation revoke `app.` sessions.

Customer registration creates the account and session, then sends a welcome verification code. Login is allowed before verification. Booking and purchases require `email_verified_at`. Existing claimed clients were backfilled as verified. Deactivated customers cannot sign in until they complete `/recover`. An inactive session cookie does not block public recover, reset or login routes. Staff deactivation blocks authenticated requests even if a token is still unexpired.

Auth events write audit rows for register, logout, email verification, password reset, recovery, self-deactivation and staff invite acceptance. OTP ledger bodies stay redacted.

Email-code verify issues an application session token prefixed for `app_sessions`.

## Isolation

- Unauthenticated dog access returns 401.
- A client cannot read another client's dog.
- A customer cannot call staff or report endpoints.
- Site-assigned staff cannot open another site's booking.

## Login On Behalf

Staff with `login_on_behalf` can start and end an impersonation session. The portal then sends `X-Impersonate-Client-Id`. The backend accepts that header only when an open `login_on_behalf_sessions` row exists.

## Staff invites

`POST /admin/staff` inserts a staff row, site assignments and a hashed invite. When mail is configured, the invite email links to `/staff/activate`. Activation creates the Auth user and signs the staff member in.
