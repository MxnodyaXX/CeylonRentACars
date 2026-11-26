-- =============================================================================
-- 36 · "SMS templates": a team member may change the wording of the texts when the admin allows it
-- Run after 01–35. Safe to re-run. Undo: rollback/36_rollback_sms_templates.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run 16, 34, 35 and this file again after it.
--
-- Permissions page → Team → "SMS templates" (canSmsTemplates), two parts:
--   canSmsTemplatesView   read the texts (every signed-in team member can already read app_settings — 16 —
--                         because the app needs the wording to send them; this part only shows the page)
--   canSmsTemplatesEdit   save app_settings 'sms_templates' — checked here
-- Admins already can (01). Every other setting stays the admins'.
-- Needs private.staff_part from 34_agreement_editors.sql.
-- =============================================================================

do $$
begin
  if to_regclass('public.app_settings') is null then return; end if;
  drop policy if exists staff_sms_templates_insert on public.app_settings;
  drop policy if exists staff_sms_templates_update on public.app_settings;
  create policy staff_sms_templates_insert on public.app_settings for insert to authenticated
    with check (key = 'sms_templates' and private.staff_part('canSmsTemplates', 'canSmsTemplatesEdit'));
  create policy staff_sms_templates_update on public.app_settings for update to authenticated
    using      (key = 'sms_templates' and private.staff_part('canSmsTemplates', 'canSmsTemplatesEdit'))
    with check (key = 'sms_templates' and private.staff_part('canSmsTemplates', 'canSmsTemplatesEdit'));
end $$;

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select policyname from pg_policies where policyname like 'staff_sms_templates%';   -- 2 rows
