-- Undo 37_app_errors.sql — the app stops being able to save its errors (it carries on working).
-- The reports already saved are KEPT. To remove them too:  drop table public.app_errors;
do $$
begin
  if to_regclass('public.app_errors') is null then return; end if;
  drop policy if exists app_errors_add on public.app_errors;
  drop policy if exists app_errors_admin_read on public.app_errors;
  drop policy if exists app_errors_admin_clear on public.app_errors;
  drop trigger if exists stamp_app_error on public.app_errors;
end $$;
drop function if exists private.stamp_app_error();
notify pgrst, 'reload schema';
