-- Undo 36_sms_templates.sql — changing the SMS wording goes back to admins only (the saved wording stays and is still used)
do $$
begin
  if to_regclass('public.app_settings') is null then return; end if;
  drop policy if exists staff_sms_templates_insert on public.app_settings;
  drop policy if exists staff_sms_templates_update on public.app_settings;
end $$;
notify pgrst, 'reload schema';
