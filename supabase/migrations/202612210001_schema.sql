create extension if not exists pgcrypto;

create table public.sites (
  id text primary key,
  name text not null,
  address text not null,
  suburb text not null,
  postcode text not null,
  is_transport_hub boolean not null default false,
  opening_hours text not null,
  acuity_calendar_id text not null default '',
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.site_capacity (
  site_id text primary key references public.sites(id),
  day_capacity integer not null check (day_capacity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.service_categories (
  id text primary key,
  slug text not null unique,
  name text not null,
  short_description text not null,
  details jsonb not null default '[]'::jsonb,
  service_line text not null,
  flow text not null check (flow in ('instant', 'request')),
  payment_mode text not null check (payment_mode in ('full', 'deposit')),
  deposit_cents integer,
  deposit_basis text check (deposit_basis in ('per_dog', 'per_dog_per_night')),
  new_clients_only boolean not null default false,
  requires_intro boolean not null default false,
  min_weight_kg numeric,
  min_notice_days integer not null default 0,
  rules jsonb not null default '[]'::jsonb,
  calendar_name text not null,
  sort_order integer not null,
  visible boolean not null default true,
  image_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.service_weight_bands (
  id text not null,
  category_id text not null references public.service_categories(id) on delete cascade,
  label text not null,
  min_kg numeric not null,
  max_kg numeric,
  sort_order integer not null,
  primary key (category_id, id)
);

create table public.service_variants (
  id text primary key,
  category_id text not null references public.service_categories(id) on delete cascade,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  is_from_price boolean not null default false,
  dog_count integer not null check (dog_count in (1, 2)),
  includes_transport boolean not null default false,
  weight_band_id text,
  duration_minutes integer not null,
  acuity_appointment_type_id text not null default '',
  sort_order integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.add_ons (
  id text primary key,
  name text not null,
  group_name text not null,
  price_cents integer not null check (price_cents >= 0),
  is_from_price boolean not null default false,
  payment_timing text not null check (payment_timing in ('at_booking', 'in_store')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.category_add_ons (
  category_id text not null references public.service_categories(id) on delete cascade,
  add_on_id text not null references public.add_ons(id) on delete cascade,
  primary key (category_id, add_on_id)
);

create table public.site_categories (
  site_id text not null references public.sites(id) on delete cascade,
  category_id text not null references public.service_categories(id) on delete cascade,
  primary key (site_id, category_id)
);

create table public.package_categories (
  id text primary key,
  title text not null,
  description text not null,
  image_url text,
  sort_order integer not null,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.package_products (
  id text primary key,
  name text not null,
  family_name text not null,
  visits integer not null check (visits in (5, 10)),
  validity_months integer not null,
  price_cents integer not null check (price_cents >= 0),
  dog_count integer not null check (dog_count in (1, 2)),
  includes_transport boolean not null default false,
  includes_adventure boolean not null default false,
  day_type text not null,
  package_category_id text references public.package_categories(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.package_product_categories (
  product_id text not null references public.package_products(id) on delete cascade,
  category_id text not null references public.service_categories(id),
  primary key (product_id, category_id)
);

create table public.membership_plans (
  id text primary key,
  plan_type text not null,
  name text not null,
  visits_per_week integer not null,
  weekly_price_cents integer not null check (weekly_price_cents >= 0),
  setup_fee_cents integer not null check (setup_fee_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.gift_card_products (
  id text primary key,
  amount_cents integer not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.booking_coupons (
  code text primary key,
  label text not null,
  percent_off integer not null check (percent_off between 1 and 100),
  category_ids text[],
  expires_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.package_coupons (
  id text primary key,
  code text not null unique,
  discount_type text not null check (discount_type in ('percent', 'fixed_amount')),
  percent_off integer,
  amount_off_cents integer,
  use_type text not null check (use_type in ('one_per_user', 'number_of_uses', 'unlimited')),
  max_uses integer,
  expires_on date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.package_coupon_products (
  coupon_id text not null references public.package_coupons(id) on delete cascade,
  product_id text not null references public.package_products(id) on delete cascade,
  primary key (coupon_id, product_id)
);

create table public.transport_zones (
  id text primary key,
  hub_site_id text not null references public.sites(id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.transport_zone_suburbs (
  zone_id text not null references public.transport_zones(id) on delete cascade,
  suburb text not null,
  primary key (zone_id, suburb)
);

create table public.intake_questions (
  id text primary key,
  service_line text not null,
  question_key text not null,
  label text not null,
  kind text not null,
  required boolean not null default false,
  options jsonb not null default '[]'::jsonb,
  description text not null default '',
  per_booking boolean not null default false,
  hidden boolean not null default false,
  sort_order integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.terms_versions (
  version text primary key,
  paragraphs jsonb not null,
  published_at timestamptz not null,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.catalogue_rules (
  id integer primary key default 1 check (id = 1),
  member_discount_percent integer not null,
  long_weekend_surcharge_percent integer not null,
  long_weekend_dates date[] not null default '{}',
  grooming_senior_age integer not null,
  grooming_entire_male_kg integer not null,
  lapsed_weeks_by_category_id jsonb not null default '{}'::jsonb,
  charge_limit_cents integer,
  updated_at timestamptz not null default now()
);

create table public.role_capabilities (
  role text not null,
  capability text not null,
  primary key (role, capability)
);

create table public.staff_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  name text not null,
  email text not null unique,
  role text not null check (role in ('front_desk', 'groomer', 'driver', 'manager', 'admin')),
  is_shared_shop_login boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.staff_site_assignments (
  staff_id uuid not null references public.staff_users(id) on delete cascade,
  site_id text not null references public.sites(id),
  primary key (staff_id, site_id)
);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  first_name text not null,
  last_name text not null,
  email text not null unique,
  phone text not null default '',
  address_line1 text not null default '',
  address_suburb text not null default '',
  address_postcode text not null default '',
  address_state text not null default 'NSW',
  home_site_id text not null references public.sites(id),
  emergency_name text not null default '',
  emergency_phone text not null default '',
  marketing_consent boolean not null default false,
  photo_consent boolean not null default false,
  acuity_client_id text not null default '',
  notes text not null default '',
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.dogs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  name text not null,
  breed text not null,
  sex text not null check (sex in ('male', 'female')),
  weight_kg numeric not null,
  birth_date date not null,
  desexed boolean not null,
  medications text not null default '',
  flea_treatment text not null default '',
  vet_clinic text not null default '',
  vet_phone text not null default '',
  haircut_notes text not null default '',
  photo_path text,
  intro_status text not null default 'not_booked',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.dog_flags (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs(id) on delete cascade,
  type text not null check (type in ('behaviour', 'medical')),
  label text not null,
  created_at timestamptz not null default now(),
  unique (dog_id, type, label)
);

create table public.file_assets (
  id uuid primary key default gen_random_uuid(),
  owner_client_id uuid references public.clients(id),
  uploaded_by uuid,
  bucket text not null,
  object_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes integer not null,
  kind text not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.dog_documents (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs(id) on delete cascade,
  file_id uuid not null references public.file_assets(id),
  kind text not null check (kind in ('vaccination', 'insurance', 'other')),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.booking_groups (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  is_recurring boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  group_id uuid not null references public.booking_groups(id),
  client_id uuid not null references public.clients(id),
  dog_id uuid references public.dogs(id),
  attendees integer not null default 1,
  site_id text not null references public.sites(id),
  category_id text not null references public.service_categories(id),
  variant_id text not null references public.service_variants(id),
  status text not null,
  source text not null default 'portal',
  start_at timestamptz not null,
  end_at timestamptz not null,
  nights integer not null default 0,
  price_cents integer not null,
  discount_cents integer not null default 0,
  deposit_cents integer not null default 0,
  transport_legs text[] not null default '{}',
  pass_redemption_id uuid,
  coupon_code text,
  acuity_appointment_id text not null default '',
  acuity_calendar_id text not null default '',
  form_answers jsonb not null default '{}'::jsonb,
  groom_notes text not null default '',
  haircut_photo_path text,
  haircut_photo_name text,
  extra_charge_flagged boolean not null default false,
  availability_status text not null default 'integration_pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.booking_add_ons (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  add_on_id text not null,
  name text not null,
  price_cents integer not null,
  payment_timing text not null
);

create table public.booking_extras (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  label text not null,
  price_cents integer not null,
  added_by uuid,
  added_at timestamptz not null default now()
);

create table public.booking_reschedules (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  previous_start_at timestamptz not null,
  previous_end_at timestamptz not null,
  next_start_at timestamptz not null,
  next_end_at timestamptz not null,
  changed_by uuid,
  created_at timestamptz not null default now()
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id),
  booking_id uuid references public.bookings(id),
  type text not null,
  status text not null,
  channel text not null,
  amount_cents integer not null,
  provider text not null default 'internal',
  provider_reference text,
  created_by uuid,
  failure_reason text,
  note text,
  site_id text references public.sites(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.payment_ledger (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id),
  entry_type text not null,
  amount_cents integer not null,
  created_at timestamptz not null default now()
);

create table public.payment_links (
  token text primary key,
  booking_id uuid not null references public.bookings(id),
  client_id uuid not null references public.clients(id),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  provider_method_id text not null,
  brand text not null,
  last4 text not null,
  exp_month integer not null,
  exp_year integer not null,
  is_default boolean not null default false,
  consent_version text not null,
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  client_id uuid references public.clients(id),
  reference_id uuid,
  payment_id uuid references public.payments(id),
  amount_cents integer not null,
  coupon_code text,
  discount_cents integer not null default 0,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

create table public.package_passes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  product_id text not null references public.package_products(id),
  code text not null unique,
  visits_total integer not null,
  visits_used integer not null default 0,
  purchased_at timestamptz not null default now(),
  expires_at timestamptz not null,
  status text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.package_pass_dogs (
  pass_id uuid not null references public.package_passes(id) on delete cascade,
  dog_id uuid not null references public.dogs(id),
  primary key (pass_id, dog_id)
);

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  plan_id text not null references public.membership_plans(id),
  code text not null unique,
  joined_at timestamptz not null default now(),
  reset_weekday integer not null,
  visits_used_this_week integer not null default 0,
  status text not null,
  next_charge_at timestamptz,
  pause_from date,
  pause_to date,
  pause_reason text,
  pause_proof_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.membership_dogs (
  membership_id uuid not null references public.memberships(id) on delete cascade,
  dog_id uuid not null references public.dogs(id),
  primary key (membership_id, dog_id)
);

create table public.membership_history (
  id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references public.memberships(id) on delete cascade,
  action text not null,
  detail text not null,
  created_at timestamptz not null default now()
);

create table public.gift_cards (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  amount_cents integer not null,
  balance_cents integer not null,
  purchaser_client_id uuid references public.clients(id),
  purchaser_name text not null,
  purchaser_email text not null,
  recipient_name text not null,
  recipient_email text not null,
  message text not null default '',
  redeemed_by_client_id uuid references public.clients(id),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.gift_card_ledger (
  id uuid primary key default gen_random_uuid(),
  gift_card_id uuid not null references public.gift_cards(id),
  amount_cents integer not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create table public.wallet_accounts (
  client_id uuid primary key references public.clients(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.wallet_entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id),
  type text not null,
  amount_cents integer not null,
  reason text not null,
  booking_id uuid references public.bookings(id),
  created_by uuid,
  created_at timestamptz not null default now()
);

create table public.package_coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  coupon_id text not null references public.package_coupons(id),
  client_id uuid not null references public.clients(id),
  purchase_id uuid references public.purchases(id),
  created_at timestamptz not null default now()
);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  client_id uuid not null references public.clients(id),
  site_id text not null references public.sites(id),
  reference_id uuid not null,
  reason text not null,
  proof_file_name text not null default '',
  status text not null default 'pending',
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz
);

create table public.transport_progress (
  booking_id uuid not null references public.bookings(id) on delete cascade,
  leg text not null check (leg in ('pickup', 'dropoff')),
  status text not null,
  updated_at timestamptz not null default now(),
  primary key (booking_id, leg)
);

create table public.front_desk_events (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id),
  site_id text not null references public.sites(id),
  action text not null,
  actor_id uuid,
  created_at timestamptz not null default now()
);

create table public.integration_status (
  provider text primary key,
  name text not null,
  purpose text not null,
  health text not null default 'not_connected',
  last_sync_at timestamptz,
  failed_last_24h integer not null default 0,
  is_required_at_launch boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.sync_exceptions (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  external_event_id text not null,
  event_type text not null,
  status text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  retry_count integer not null default 0,
  error_summary text,
  payload jsonb not null default '{}'::jsonb
);

create table public.xero_mappings (
  id text primary key,
  transaction_type text not null,
  account_name text not null default '',
  tax_rate_name text not null default '',
  tracking_category text not null default '',
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  actor_role text not null,
  site_id text,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

create table public.auth_challenges (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  purpose text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.login_on_behalf_sessions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.staff_users(id),
  client_id uuid not null references public.clients(id),
  reason text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

create table public.idempotency_keys (
  key text primary key,
  actor_id uuid,
  response jsonb not null,
  created_at timestamptz not null default now()
);

create table public.booking_reference_seq (
  id integer primary key default 1 check (id = 1),
  next_value integer not null default 24001
);

create index dogs_client_id_idx on public.dogs (client_id);
create index bookings_client_id_idx on public.bookings (client_id);
create index bookings_site_start_idx on public.bookings (site_id, start_at);
create index bookings_status_idx on public.bookings (status);
create index payments_client_id_idx on public.payments (client_id);
create index payments_booking_id_idx on public.payments (booking_id);
create index wallet_entries_client_id_idx on public.wallet_entries (client_id);
create index audit_logs_created_at_idx on public.audit_logs (created_at desc);
create index staff_email_idx on public.staff_users (email);
create index clients_email_idx on public.clients (email);
