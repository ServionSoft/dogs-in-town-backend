create table public.app_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.app_sessions enable row level security;
revoke all on public.app_sessions from anon, authenticated;
