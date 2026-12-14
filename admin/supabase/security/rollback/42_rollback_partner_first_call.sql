-- Undo 42_partner_first_call.sql: partner applications are admin only again.
-- The first_call column is kept (the answers stay); drop it by hand if you really want them gone:
--   alter table public.partner_applications drop column if exists first_call;
drop trigger if exists partner_staff_guard on public.partner_applications;
drop function if exists private.partner_staff_guard();
drop policy if exists staff_select on public.partner_applications;
drop policy if exists staff_update on public.partner_applications;
drop policy if exists partner_files_staff_read on storage.objects;
drop policy if exists partner_files_staff_add on storage.objects;
notify pgrst, 'reload schema';
