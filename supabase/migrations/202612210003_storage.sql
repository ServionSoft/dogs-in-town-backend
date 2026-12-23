insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('dog-media', 'dog-media', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  ('dog-documents', 'dog-documents', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  ('groom-photos', 'groom-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp']),
  ('approval-proofs', 'approval-proofs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
