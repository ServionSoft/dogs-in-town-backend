-- Core platform: lockout, sessions, settings, templates, jobs, audit metadata, roles, RLS.

create table if not exists public.platform_roles (
  slug text primary key,
  label text not null,
  is_system boolean not null default false,
  all_sites boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

insert into public.platform_roles (slug, label, is_system, all_sites) values
  ('front_desk', 'Front desk', true, false),
  ('groomer', 'Groomer', true, false),
  ('driver', 'Driver', true, false),
  ('manager', 'Site lead / manager', true, false),
  ('admin', 'Admin', true, true)
on conflict (slug) do nothing;

alter table public.staff_users drop constraint if exists staff_users_role_check;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'staff_users_role_fkey'
  ) then
    alter table public.staff_users
      add constraint staff_users_role_fkey
      foreign key (role) references public.platform_roles(slug);
  end if;
end $$;

alter table public.role_capabilities
  drop constraint if exists role_capabilities_role_fkey;

alter table public.role_capabilities
  add constraint role_capabilities_role_fkey
  foreign key (role) references public.platform_roles(slug);

insert into public.role_capabilities (role, capability) values
  ('admin', 'settings.manage'),
  ('admin', 'email.manage'),
  ('admin', 'notifications.manage'),
  ('admin', 'security.manage'),
  ('admin', 'files.manage'),
  ('admin', 'jobs.manage'),
  ('admin', 'health.view'),
  ('manager', 'health.view')
on conflict do nothing;

create table if not exists public.platform_settings (
  id integer primary key default 1 check (id = 1),
  business_name text not null default 'Dogs in Town',
  legal_name text not null default 'The Dog''s Group Pty Ltd',
  logo_path text,
  contact_email text not null default '',
  contact_phone text not null default '',
  address text not null default '',
  website text not null default 'https://dogsintown.com.au',
  description text not null default 'Grooming, playcare, adventures and boarding across Sydney.',
  timezone text not null default 'Australia/Sydney',
  currency text not null default 'AUD',
  locale text not null default 'en-AU',
  date_format text not null default 'd MMM yyyy',
  time_format text not null default 'h:mm a',
  language text not null default 'en-AU',
  tax_rate_bps integer not null default 1000 check (tax_rate_bps >= 0 and tax_rate_bps <= 10000),
  tax_display_mode text not null default 'inclusive' check (tax_display_mode in ('inclusive', 'exclusive')),
  maintenance_mode boolean not null default false,
  maintenance_message text not null default 'Online booking is briefly unavailable. Existing bookings are not affected.',
  login_max_attempts integer not null default 5 check (login_max_attempts between 3 and 20),
  login_lockout_minutes integer not null default 15 check (login_lockout_minutes between 1 and 1440),
  login_ip_max_attempts integer not null default 20 check (login_ip_max_attempts between 5 and 200),
  file_retention_days integer not null default 365 check (file_retention_days between 30 and 3650),
  booking_reminder_hours integer not null default 24 check (booking_reminder_hours between 1 and 168),
  expiry_reminder_days integer not null default 7 check (expiry_reminder_days between 1 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.login_attempts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip_address text,
  success boolean not null,
  failure_reason text,
  created_at timestamptz not null default now()
);

create index if not exists login_attempts_email_created_idx
  on public.login_attempts (lower(email), created_at desc);
create index if not exists login_attempts_ip_created_idx
  on public.login_attempts (ip_address, created_at desc);

create table if not exists public.account_lockouts (
  email text primary key,
  locked_until timestamptz not null,
  failed_count integer not null default 0,
  last_failed_at timestamptz,
  unlocked_at timestamptz,
  unlocked_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  access_token_hash text not null unique,
  refresh_token_hash text,
  user_agent text,
  ip_address text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists platform_sessions_user_idx
  on public.platform_sessions (auth_user_id, created_at desc);
create index if not exists platform_sessions_refresh_idx
  on public.platform_sessions (refresh_token_hash)
  where refresh_token_hash is not null;

alter table public.app_sessions
  add column if not exists refresh_token_hash text,
  add column if not exists user_agent text,
  add column if not exists ip_address text,
  add column if not exists revoked_at timestamptz;

create table if not exists public.email_templates (
  id text primary key,
  name text not null,
  category text not null,
  subject text not null,
  body_text text not null,
  enabled boolean not null default true,
  required_variables text[] not null default '{}',
  version integer not null default 1,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.email_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id text not null references public.email_templates(id) on delete cascade,
  version integer not null,
  subject text not null,
  body_text text not null,
  enabled boolean not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  unique (template_id, version)
);

insert into public.email_templates (id, name, category, subject, body_text, required_variables) values
  ('welcome', 'Welcome verification', 'account', 'Verify your Dogs in Town email', 'Hello {{name}},\n\nYour verification code is {{code}}. It expires in 15 minutes.\n\nIf you did not create this account, ignore this email.', array['name','code']),
  ('otp', 'One-time code', 'account', 'Your Dogs in Town verification code', 'Your Dogs in Town code is {{code}}. It expires in 15 minutes. If you did not request this, ignore this email.', array['code']),
  ('password_reset', 'Password reset', 'account', 'Your Dogs in Town password reset code', 'Your Dogs in Town code is {{code}}. It expires in 15 minutes. If you did not request this, ignore this email.', array['code']),
  ('staff_invite', 'Staff invitation', 'account', 'Activate your Dogs in Town staff account', 'Hello {{name}},\n\nActivate your staff account and set a password:\n{{activateUrl}}\n\nThis link expires in 7 days.', array['name','activateUrl']),
  ('booking_request', 'Booking request', 'booking', 'Dogs in Town booking request received', 'We received your booking request {{reference}}. Staff confirmation still depends on Acuity.', array['reference']),
  ('booking_confirmed', 'Booking confirmation', 'booking', 'Booking {{reference}} confirmed', 'Your Dogs in Town booking {{reference}} is confirmed.', array['reference']),
  ('booking_cancelled', 'Booking cancellation', 'booking', 'Booking {{reference}} cancelled', 'Your Dogs in Town booking {{reference}} has been cancelled.', array['reference']),
  ('booking_rescheduled', 'Booking reschedule', 'booking', 'Booking {{reference}} rescheduled', 'Your Dogs in Town booking {{reference}} was moved to {{startAt}}.', array['reference','startAt']),
  ('booking_reminder', 'Booking reminder', 'booking', 'Reminder for booking {{reference}}', 'This is a reminder for your Dogs in Town booking {{reference}} at {{startAt}}.', array['reference','startAt']),
  ('payment_receipt', 'Payment receipt', 'payment', 'Dogs in Town payment receipt', 'We received {{amountLabel}} for {{reference}}.', array['amountLabel','reference']),
  ('payment_failed', 'Payment failure', 'payment', 'Dogs in Town payment failed', 'Payment for {{reference}} did not succeed. No successful charge was recorded.', array['reference']),
  ('refund', 'Refund', 'payment', 'Dogs in Town refund update', 'A refund of {{amountLabel}} was recorded for {{reference}}.', array['amountLabel','reference']),
  ('membership', 'Membership', 'payment', 'Your Dogs in Town membership is ready', 'Your membership is now on your account. Reference: {{code}}.', array['code']),
  ('package', 'Package', 'payment', 'Your Dogs in Town package is ready', 'Your package is now on your account. Reference: {{code}}.', array['code']),
  ('gift_card', 'Gift card', 'payment', 'You received a Dogs in Town gift card', 'A Dogs in Town gift card for {{amountLabel}} is ready. Code: {{code}}. {{message}}', array['amountLabel','code']),
  ('account_update', 'Account update', 'account', 'Dogs in Town account update', '{{summary}}', array['summary']),
  ('operational', 'Operational notification', 'operational', 'Dogs in Town operational update', '{{summary}}', array['summary']),
  ('package_expiry', 'Package expiry reminder', 'operational', 'Your Dogs in Town package expires soon', 'Your package {{code}} expires on {{expiresAt}}.', array['code','expiresAt']),
  ('membership_expiry', 'Membership reminder', 'operational', 'Your Dogs in Town membership update', 'Your membership {{code}} needs attention. Status: {{status}}.', array['code','status'])
on conflict (id) do nothing;

alter table public.audit_logs
  add column if not exists metadata jsonb,
  add column if not exists request_id text;

create index if not exists audit_logs_action_created_idx
  on public.audit_logs (action, created_at desc);
create index if not exists audit_logs_actor_created_idx
  on public.audit_logs (actor_id, created_at desc);

create table if not exists public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  status text not null check (status in ('running', 'succeeded', 'failed', 'skipped')),
  trigger text not null default 'scheduler' check (trigger in ('scheduler', 'manual')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms integer,
  error_summary text,
  detail jsonb
);

create index if not exists job_runs_name_started_idx
  on public.job_runs (job_name, started_at desc);

alter table public.job_locks
  add column if not exists last_success_at timestamptz,
  add column if not exists last_failure_at timestamptz,
  add column if not exists last_error text,
  add column if not exists last_duration_ms integer,
  add column if not exists description text;

update public.job_locks set description = case job_name
  when 'membership-reset' then 'Reset weekly membership visits and resume paused memberships.'
  when 'membership-charge' then 'Charge due weekly memberships when Stripe is connected.'
  when 'acuity-reconcile' then 'Reconcile Acuity appointments when Acuity is connected.'
  when 'notification-retry' then 'Retry queued or failed notification emails.'
  else description
end
where description is null;

create table if not exists public.health_checks (
  id uuid primary key default gen_random_uuid(),
  component text not null,
  status text not null check (status in ('healthy', 'degraded', 'down', 'not_configured', 'unknown')),
  detail text,
  checked_at timestamptz not null default now()
);

create index if not exists health_checks_component_checked_idx
  on public.health_checks (component, checked_at desc);

alter table public.file_assets
  add column if not exists purged_at timestamptz,
  add column if not exists retention_until timestamptz;

alter table public.staff_invites
  add column if not exists last_sent_at timestamptz,
  add column if not exists send_count integer not null default 0;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-assets', 'brand-assets', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

alter table public.platform_roles enable row level security;
alter table public.platform_settings enable row level security;
alter table public.login_attempts enable row level security;
alter table public.account_lockouts enable row level security;
alter table public.platform_sessions enable row level security;
alter table public.email_templates enable row level security;
alter table public.email_template_versions enable row level security;
alter table public.job_runs enable row level security;
alter table public.health_checks enable row level security;
alter table public.job_locks enable row level security;

revoke all on public.platform_roles from anon, authenticated;
revoke all on public.platform_settings from anon, authenticated;
revoke all on public.login_attempts from anon, authenticated;
revoke all on public.account_lockouts from anon, authenticated;
revoke all on public.platform_sessions from anon, authenticated;
revoke all on public.email_templates from anon, authenticated;
revoke all on public.email_template_versions from anon, authenticated;
revoke all on public.job_runs from anon, authenticated;
revoke all on public.health_checks from anon, authenticated;
revoke all on public.job_locks from anon, authenticated;
