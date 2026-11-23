-- =============================================================================
-- 35 · "Edit invoice design": a team member may change the printed invoice when the admin allows it
-- Run after 01–34. Safe to re-run. Undo: rollback/35_rollback_invoice_design.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run 16, 34 and this file again after it.
--
-- Permissions page → Team → "Edit invoice design" (canDesignInvoice):
--   Settings → Invoice design — app_settings 'invoice_template' (the design Print invoice uses),
--   'invoice_templates' (the saved templates), and the page images in vehicle-images/templates/invoice/.
-- Admins already can (01). Every other setting stays the admins'.
-- =============================================================================

do $$
begin
  if to_regclass('public.app_settings') is null then return; end if;
  drop policy if exists staff_invoice_design_insert on public.app_settings;
  drop policy if exists staff_invoice_design_update on public.app_settings;
  create policy staff_invoice_design_insert on public.app_settings for insert to authenticated
    with check (key in ('invoice_template', 'invoice_templates') and private.staff_may('canDesignInvoice'));
  create policy staff_invoice_design_update on public.app_settings for update to authenticated
    using      (key in ('invoice_template', 'invoice_templates') and private.staff_may('canDesignInvoice'))
    with check (key in ('invoice_template', 'invoice_templates') and private.staff_may('canDesignInvoice'));
end $$;

-- its page images (the uploaded invoice PDF pages and pictures placed on it)
drop policy if exists staff_invoice_images on storage.objects;
drop policy if exists staff_invoice_images_update on storage.objects;
create policy staff_invoice_images on storage.objects for insert to authenticated
  with check (bucket_id = 'vehicle-images' and name like 'templates/invoice/%' and private.staff_may('canDesignInvoice'));
create policy staff_invoice_images_update on storage.objects for update to authenticated
  using (bucket_id = 'vehicle-images' and name like 'templates/invoice/%' and private.staff_may('canDesignInvoice'));

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select policyname from pg_policies where policyname like 'staff_invoice%';   -- 4 rows
