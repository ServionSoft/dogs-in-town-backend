alter table public.clients
  add column if not exists email_verified_at timestamptz,
  add column if not exists active boolean not null default true;

update public.clients
set email_verified_at = coalesce(claimed_at, created_at)
where email_verified_at is null
  and claimed_at is not null;

create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  recipient_kind text not null check (recipient_kind in ('client', 'staff')),
  recipient_id uuid not null,
  email_enabled boolean not null default true,
  in_app_enabled boolean not null default true,
  booking_updates boolean not null default true,
  payment_updates boolean not null default true,
  account_updates boolean not null default true,
  operational_updates boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (recipient_kind, recipient_id)
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_kind text not null check (recipient_kind in ('client', 'staff')),
  recipient_id uuid not null,
  type text not null,
  category text not null check (category in ('account', 'booking', 'payment', 'operational')),
  title text not null,
  body text not null,
  href text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid references public.notifications(id) on delete cascade,
  recipient_kind text not null check (recipient_kind in ('client', 'staff', 'external')),
  recipient_id uuid,
  channel text not null check (channel in ('email', 'in_app')),
  status text not null check (status in ('queued', 'accepted', 'failed', 'skipped', 'not_configured')),
  provider text,
  provider_reference text,
  attempts integer not null default 0,
  last_error text,
  idempotency_key text not null unique,
  to_email text,
  subject text,
  body_text text,
  body_html text,
  next_attempt_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notifications_recipient_idx
  on public.notifications (recipient_kind, recipient_id, created_at desc);
create index if not exists notifications_unread_idx
  on public.notifications (recipient_kind, recipient_id)
  where read_at is null;
create index if not exists notification_deliveries_retry_idx
  on public.notification_deliveries (status, next_attempt_at)
  where status in ('queued', 'failed');
create index if not exists clients_active_idx on public.clients (active) where deleted_at is null;

alter table public.notification_preferences enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_deliveries enable row level security;

revoke all on public.notification_preferences from anon, authenticated;
revoke all on public.notifications from anon, authenticated;
revoke all on public.notification_deliveries from anon, authenticated;
