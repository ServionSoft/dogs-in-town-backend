alter table public.sites enable row level security;
alter table public.site_capacity enable row level security;
alter table public.service_categories enable row level security;
alter table public.service_weight_bands enable row level security;
alter table public.service_variants enable row level security;
alter table public.add_ons enable row level security;
alter table public.category_add_ons enable row level security;
alter table public.site_categories enable row level security;
alter table public.package_categories enable row level security;
alter table public.package_products enable row level security;
alter table public.package_product_categories enable row level security;
alter table public.membership_plans enable row level security;
alter table public.gift_card_products enable row level security;
alter table public.booking_coupons enable row level security;
alter table public.package_coupons enable row level security;
alter table public.package_coupon_products enable row level security;
alter table public.transport_zones enable row level security;
alter table public.transport_zone_suburbs enable row level security;
alter table public.intake_questions enable row level security;
alter table public.terms_versions enable row level security;
alter table public.catalogue_rules enable row level security;
alter table public.role_capabilities enable row level security;
alter table public.staff_users enable row level security;
alter table public.staff_site_assignments enable row level security;
alter table public.clients enable row level security;
alter table public.dogs enable row level security;
alter table public.dog_flags enable row level security;
alter table public.file_assets enable row level security;
alter table public.dog_documents enable row level security;
alter table public.booking_groups enable row level security;
alter table public.bookings enable row level security;
alter table public.booking_add_ons enable row level security;
alter table public.booking_extras enable row level security;
alter table public.booking_reschedules enable row level security;
alter table public.payments enable row level security;
alter table public.payment_ledger enable row level security;
alter table public.payment_links enable row level security;
alter table public.payment_methods enable row level security;
alter table public.purchases enable row level security;
alter table public.package_passes enable row level security;
alter table public.package_pass_dogs enable row level security;
alter table public.memberships enable row level security;
alter table public.membership_dogs enable row level security;
alter table public.membership_history enable row level security;
alter table public.gift_cards enable row level security;
alter table public.gift_card_ledger enable row level security;
alter table public.wallet_accounts enable row level security;
alter table public.wallet_entries enable row level security;
alter table public.package_coupon_redemptions enable row level security;
alter table public.approvals enable row level security;
alter table public.transport_progress enable row level security;
alter table public.front_desk_events enable row level security;
alter table public.integration_status enable row level security;
alter table public.sync_exceptions enable row level security;
alter table public.xero_mappings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.auth_challenges enable row level security;
alter table public.login_on_behalf_sessions enable row level security;
alter table public.idempotency_keys enable row level security;
alter table public.booking_reference_seq enable row level security;
alter table public.schema_migrations enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant usage on schema public to anon, authenticated;

create policy clients_own_select on public.clients
  for select to authenticated
  using (auth_user_id = (select auth.uid()));

create policy dogs_own_select on public.dogs
  for select to authenticated
  using (
    client_id in (select id from public.clients where auth_user_id = (select auth.uid()))
  );

create policy bookings_own_select on public.bookings
  for select to authenticated
  using (
    client_id in (select id from public.clients where auth_user_id = (select auth.uid()))
  );
