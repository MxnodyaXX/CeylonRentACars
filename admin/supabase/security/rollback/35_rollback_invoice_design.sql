-- Undo 35_invoice_design.sql — the invoice design goes back to admins only (the saved design stays)
do $$
begin
  if to_regclass('public.app_settings') is null then return; end if;
  drop policy if exists staff_invoice_design_insert on public.app_settings;
  drop policy if exists staff_invoice_design_update on public.app_settings;
end $$;
drop policy if exists staff_invoice_images on storage.objects;
drop policy if exists staff_invoice_images_update on storage.objects;
notify pgrst, 'reload schema';
