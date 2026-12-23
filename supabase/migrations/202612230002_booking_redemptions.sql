alter table public.bookings
  add column if not exists membership_redemption_id uuid references public.memberships(id);

create unique index if not exists payment_methods_client_provider_uidx
  on public.payment_methods (client_id, provider_method_id)
  where deleted_at is null;

create index if not exists bookings_membership_redemption_idx
  on public.bookings (membership_redemption_id)
  where membership_redemption_id is not null;
