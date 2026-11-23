-- =============================================================================
-- 34 · "Edit agreements": a team member may change the agreements when the admin allows it
-- Run after 01–33. Safe to re-run. Undo: rollback/34_rollback_agreement_editors.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run 16 and this file again after it.
--
-- Permissions page → Team → "Edit agreements" (canEditAgreements), with two parts that can be switched off:
--   canAgreementDesign    Settings → Agreement design: the printed rental agreement (app_settings
--                         'agreement_template', the saved templates 'agreement_templates', and the page
--                         images in vehicle-images/templates/agreement/)
--   canAgreementWording   e-Agreements → Wording: write a new CRC-AGR-003 version as a DRAFT
-- Approving the wording and the e-Agreement policy stay with the business approver (22, 23, 25) — unchanged.
-- =============================================================================

-- A part of an ability: on when the ability is on and the part wasn't switched off (not set = follows the ability)
create or replace function private.staff_part(p_ability text, p_part text) returns boolean
language sql stable set search_path = '' as $$
  select private.staff_may(p_ability)
     and coalesce((auth.jwt() -> 'app_metadata' -> 'permissions' ->> p_part)::boolean, true)
$$;
revoke all on function private.staff_part(text, text) from public, anon;
grant execute on function private.staff_part(text, text) to authenticated;

-- ── The printed agreement design ─────────────────────────────────────────────
do $$
begin
  if to_regclass('public.app_settings') is null then return; end if;
  drop policy if exists staff_agreement_design_insert on public.app_settings;
  drop policy if exists staff_agreement_design_update on public.app_settings;
  -- only the design in use ('agreement_template') and the saved templates ('agreement_templates') — every other setting stays the admins'
  create policy staff_agreement_design_insert on public.app_settings for insert to authenticated
    with check (key in ('agreement_template', 'agreement_templates') and private.staff_part('canEditAgreements', 'canAgreementDesign'));
  create policy staff_agreement_design_update on public.app_settings for update to authenticated
    using      (key in ('agreement_template', 'agreement_templates') and private.staff_part('canEditAgreements', 'canAgreementDesign'))
    with check (key in ('agreement_template', 'agreement_templates') and private.staff_part('canEditAgreements', 'canAgreementDesign'));
end $$;

-- its page images (the uploaded PDF pages and pictures placed on it)
drop policy if exists staff_agreement_images on storage.objects;
drop policy if exists staff_agreement_images_update on storage.objects;
create policy staff_agreement_images on storage.objects for insert to authenticated
  with check (bucket_id = 'vehicle-images' and name like 'templates/agreement/%'
              and private.staff_part('canEditAgreements', 'canAgreementDesign'));
create policy staff_agreement_images_update on storage.objects for update to authenticated
  using (bucket_id = 'vehicle-images' and name like 'templates/agreement/%'
         and private.staff_part('canEditAgreements', 'canAgreementDesign'));

-- ── The e-Agreement wording: drafts ──────────────────────────────────────────
-- (same as 25 and 23, with the team member allowed next to the admin)
create or replace function public.eag_templates() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.esign_need(private.is_admin() or private.staff_part('canEditAgreements', 'canAgreementWording'), 'NOT_ALLOWED', 'needs the "Edit agreements" permission');
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.version desc) from esign.agreement_templates t), '[]');
end $$;

create or replace function public.eag_save_template(p_title text, p_sections jsonb, p_statement text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t esign.agreement_templates; ver int;
begin
  perform private.esign_need(private.is_admin() or private.staff_part('canEditAgreements', 'canAgreementWording'), 'NOT_ALLOWED', 'needs the "Edit agreements" permission');
  perform private.esign_need(jsonb_typeof(p_sections) = 'array' and jsonb_array_length(p_sections) > 0, 'BAD_INPUT', 'add the sections');
  perform private.esign_need(length(trim(coalesce(p_statement, ''))) >= 20, 'BAD_INPUT', 'write the acceptance statement');
  select coalesce(max(version), 0) + 1 into ver from esign.agreement_templates where document_code = 'CRC-AGR-003';
  -- always a DRAFT: only the business approver makes it the wording customers see (eag_approve_template)
  insert into esign.agreement_templates (version, title, sections, acceptance_statement, created_by)
  values (ver, trim(p_title), p_sections, trim(p_statement), private.esign_actor()) returning * into t;
  return jsonb_build_object('id', t.id, 'version', t.version, 'status', t.status);
end $$;

revoke all on function public.eag_templates(), public.eag_save_template(text, jsonb, text) from public, anon;
grant execute on function public.eag_templates(), public.eag_save_template(text, jsonb, text) to authenticated;

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select policyname from pg_policies where policyname like 'staff_agreement%';   -- 4 rows
