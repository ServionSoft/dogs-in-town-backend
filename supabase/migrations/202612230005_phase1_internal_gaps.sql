alter table public.transport_zones
  add column if not exists pickup_window text not null default '7:00–9:30am',
  add column if not exists dropoff_window text not null default '2:00–5:00pm';

alter table public.memberships
  add column if not exists pause_proof_file_id uuid references public.file_assets(id);

alter table public.approvals
  add column if not exists proof_file_id uuid references public.file_assets(id),
  add column if not exists amount_cents integer;

alter table public.staff_users
  add column if not exists report_all_sites boolean not null default false;

alter table public.purchases
  add column if not exists guest_token text unique;

insert into public.xero_mappings (id, transaction_type, account_name, tax_rate_name, tracking_category)
values
  ('xero-map-1', 'Stripe takings', '', '', ''),
  ('xero-map-2', 'Portal takings', '', '', ''),
  ('xero-map-3', 'Stripe fees', '', '', ''),
  ('xero-map-4', 'Refunds', '', '', ''),
  ('xero-map-5', 'Lightspeed sales', '', '', '')
on conflict (id) do nothing;

insert into public.add_ons (id, name, group_name, price_cents, is_from_price, payment_timing)
values
  ('flea-standard', 'Flea procedure (XS–Standard)', 'grooming', 2000, false, 'in_store'),
  ('flea-large', 'Flea procedure (Large)', 'grooming', 3000, false, 'in_store')
on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, payment_timing = excluded.payment_timing, updated_at = now();

insert into public.category_add_ons (category_id, add_on_id)
select c.id, a.id
from public.service_categories c
cross join (values ('flea-standard'), ('flea-large')) as a(id)
where c.service_line = 'grooming'
on conflict do nothing;
