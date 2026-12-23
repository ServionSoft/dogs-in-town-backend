alter table public.memberships
  add column if not exists last_reset_on date,
  add column if not exists stripe_subscription_id text;

create unique index if not exists bookings_active_dog_start_uidx
  on public.bookings (dog_id, start_at)
  where dog_id is not null and status <> 'cancelled';

create table if not exists public.job_locks (
  job_name text primary key,
  locked_until timestamptz not null,
  last_run_at timestamptz
);

create index if not exists memberships_next_charge_idx
  on public.memberships (status, next_charge_at)
  where status in ('active', 'payment_failed');
