delete from public.category_add_ons cao
using public.service_categories c, public.add_ons a
where cao.category_id = c.id
  and cao.add_on_id = a.id
  and c.id in ('full-groom', 'tidy-up', 'wash-long', 'wash-short')
  and a.group_name = 'daycare';

delete from public.category_add_ons
where category_id = 'nails-ears-teeth'
  and add_on_id in ('flea-standard', 'flea-large');
