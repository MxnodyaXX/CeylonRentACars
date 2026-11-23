-- Undo 34: agreements are changed by admins only again (the permission stays on logins but does nothing)
drop policy if exists staff_agreement_design_insert on public.app_settings;
drop policy if exists staff_agreement_design_update on public.app_settings;
drop policy if exists staff_agreement_images on storage.objects;
drop policy if exists staff_agreement_images_update on storage.objects;

create or replace function public.eag_templates() returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.esign_need(private.is_admin(), 'NOT_ALLOWED', 'admins only');
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.version desc) from esign.agreement_templates t), '[]');
end $$;

create or replace function public.eag_save_template(p_title text, p_sections jsonb, p_statement text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare t esign.agreement_templates; ver int;
begin
  perform private.esign_need(private.is_admin(), 'NOT_ALLOWED', 'admins only');
  perform private.esign_need(jsonb_typeof(p_sections) = 'array' and jsonb_array_length(p_sections) > 0, 'BAD_INPUT', 'add the sections');
  perform private.esign_need(length(trim(coalesce(p_statement, ''))) >= 20, 'BAD_INPUT', 'write the acceptance statement');
  select coalesce(max(version), 0) + 1 into ver from esign.agreement_templates where document_code = 'CRC-AGR-003';
  insert into esign.agreement_templates (version, title, sections, acceptance_statement, created_by)
  values (ver, trim(p_title), p_sections, trim(p_statement), private.esign_actor()) returning * into t;
  return jsonb_build_object('id', t.id, 'version', t.version, 'status', t.status);
end $$;

drop function if exists private.staff_part(text, text);
notify pgrst, 'reload schema';
