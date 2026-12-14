-- Undo 40_staff_signatures.sql — the signatures are removed (documents print without the "Authorized by" signature).
drop table if exists public.staff_signatures;
drop function if exists private.stamp_staff_signature();
delete from public.app_settings where key = 'document_signatory';
notify pgrst, 'reload schema';
