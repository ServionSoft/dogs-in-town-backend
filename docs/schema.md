# Schema

Migrations live in `supabase/migrations` and are applied with `npm run migrate`. Applied files are recorded in `public.schema_migrations`.

## Migrations

| File | Purpose |
| --- | --- |
| `202612210001_schema.sql` | 60 application tables |
| `202612210002_rls.sql` | Enable RLS, revoke Data API table grants, add limited own-row select policies |
| `202612210003_storage.sql` | Private buckets `dog-media`, `dog-documents`, `groom-photos`, `approval-proofs` |
| `202612210004_app_sessions.sql` | Hashed application sessions for email-code sign-in |
| `202612230001_production_hardening.sql` | OTP attempts, staff invites, provider events, Stripe customer and checkout columns |
| `202612230002_booking_redemptions.sql` | Membership redemption on bookings and saved-card uniqueness |
| `202612230003_jobs_and_booking_safety.sql` | Membership reset tracking, job locks and duplicate active booking protection |
| `202612230004_auth_notifications.sql` | Client email verification and active flags, notification preferences, inbox and delivery ledger |
| `202612230005_phase1_internal_gaps.sql` | Transport windows, pause proofs, guest gift tokens, manager report scope, flea add-ons |
| `202612230006_grooming_add_on_scope.sql` | Remove daycare extras from grooming services and flea fees from nails/ears/teeth |
| `202612240001_core_platform.sql` | Settings, lockouts, platform sessions, email templates, job history, audit metadata, custom roles, file retention, health history and RLS on `job_locks` |

## Table groups

- Catalogue: `sites`, `site_capacity`, `service_categories`, `service_weight_bands`, `service_variants`, `add_ons`, `category_add_ons`, `site_categories`, `package_categories`, `package_products`, `package_product_categories`, `membership_plans`, `gift_card_products`, `booking_coupons`, `package_coupons`, `package_coupon_products`, `transport_zones`, `transport_zone_suburbs`, `intake_questions`, `terms_versions`, `catalogue_rules`
- People and access: `role_capabilities`, `staff_users`, `staff_site_assignments`, `clients`, `dogs`, `dog_flags`, `file_assets`, `dog_documents`
- Bookings: `booking_groups`, `bookings`, `booking_add_ons`, `booking_extras`, `booking_reschedules`, `booking_reference_seq`
- Money: `payments`, `payment_ledger`, `payment_links`, `payment_methods`, `purchases`, `wallet_accounts`, `wallet_entries`
- Products owned by clients: `package_passes`, `package_pass_dogs`, `memberships`, `membership_dogs`, `membership_history`, `gift_cards`, `gift_card_ledger`, `package_coupon_redemptions`
- Operations: `approvals`, `transport_progress`, `front_desk_events`
- Integrations and audit: `integration_status`, `sync_exceptions`, `xero_mappings`, `audit_logs`, `idempotency_keys`
- Auth helpers: `auth_challenges`, `login_on_behalf_sessions`, `app_sessions`
- Notifications: `notification_preferences`, `notifications`, `notification_deliveries`

## Booking status used in Phase 1

Portal submissions are stored as `requested`. When Acuity is disconnected, `availability_status` is `integration_pending`. Card payments stay `pending` until Stripe confirms them. Wallet credit applied at checkout is recorded as a succeeded internal payment.

## Seed

`npm run seed` writes catalogue rows only: five sites, services, packages, memberships, gift-card products, zones, terms, intake questions, role capabilities and disconnected integration rows. It does not insert customers or bookings.

`npm run seed:dev` can create local staff accounts only when `SEED_DEV_ACCOUNTS=true` and `SEED_DEV_PASSWORD` is set. Do not enable that in production.
