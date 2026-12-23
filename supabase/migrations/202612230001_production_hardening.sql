alter table public.auth_challenges
  add column if not exists attempts integer not null default 0;

create table if not exists public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_users(id),
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  event_type text not null,
  status text not null default 'received',
  payload jsonb not null default '{}'::jsonb,
  error_summary text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);

alter table public.clients
  add column if not exists stripe_customer_id text;

alter table public.purchases
  add column if not exists checkout_session_id text,
  add column if not exists payload jsonb not null default '{}'::jsonb,
  add column if not exists updated_at timestamptz not null default now();

alter table public.payments
  add column if not exists checkout_session_id text;

create index if not exists staff_invites_staff_id_idx on public.staff_invites (staff_id);
create index if not exists provider_events_provider_idx on public.provider_events (provider, received_at desc);
create index if not exists auth_challenges_email_purpose_idx on public.auth_challenges (email, purpose, created_at desc);

alter table public.staff_invites enable row level security;
alter table public.provider_events enable row level security;

revoke all on public.staff_invites from anon, authenticated;
revoke all on public.provider_events from anon, authenticated;
