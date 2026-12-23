# Authentication and authorisation

## Roles

`client`, `front_desk`, `groomer`, `driver`, `manager`, `admin`.

Capabilities are loaded from `public.role_capabilities`, with the in-code matrix as fallback. Authorisation is enforced in Express, not only in the UI.

## Sign-in

1. Password login uses Supabase Auth `grant_type=password` with the publishable key.
2. The API then loads the matching `staff_users` or `clients` row.
3. The portal stores `dit.session` and `dit.auth.tokens`.

Admin sessions receive every site id so `/staff/today` can load. Staff without a site assignment cannot open site-scoped boards.

## Account creation workaround

The configured secret key currently returns 401 for Auth admin and Data API REST. Phase 1 therefore:

- Creates `auth.users` and `auth.identities` through the database connection.
- Signs in through GoTrue with the publishable key.
- Uses direct Postgres for application data.

Do not treat that as a reason to weaken RLS.

## Email codes

Sign-in, claim and password-reset codes are stored as bcrypt hashes in `auth_challenges`. The API returns `devCode: null`. Email delivery is not implemented, so a user cannot complete those flows from an inbox yet.

Email-code verify issues an application session token prefixed for `app_sessions`.

## Isolation

- Unauthenticated dog access returns 401.
- A client cannot read another client's dog.
- A customer cannot call staff or report endpoints.
- Site-assigned staff cannot open another site's booking.

## Login On Behalf

Staff with `login_on_behalf` can start and end an impersonation session. The portal then sends `X-Impersonate-Client-Id`. The backend accepts that header only when an open `login_on_behalf_sessions` row exists.

## Staff invites

`POST /admin/staff` inserts a staff row and site assignments. It does not create an Auth user and does not send email. The invited person cannot sign in until an Auth account exists.
