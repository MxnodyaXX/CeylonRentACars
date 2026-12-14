-- =============================================================================
-- 40 · Signatures of the people who sign documents for Ceylon Rent A Cars
-- Run after 01–39 (needs 16_staff_roles.sql). Safe to re-run.
-- Undo: rollback/40_rollback_staff_signatures.sql
--
-- Each employee (and admin) can have a signature picture, added on Permissions → Team.
-- When an invoice, agreement or payment receipt is printed, whoever prints picks whose signature goes on the
-- "Authorized by — Ceylon Rent A Cars" line. Documents sent automatically use the usual one
-- (app_settings key 'document_signatory' = {"userId": "..."}, set by an admin).
--
--   admin   adds / changes / removes anyone's signature, picks the usual one
--   staff   can see the signatures (to print with them); nothing else
--   owners / customers   nothing
-- =============================================================================

create table if not exists public.staff_signatures (
  user_id     text primary key,          -- the login it belongs to
  name        text not null,
  image       text not null check (image ~ '^data:image/(png|jpeg|webp);base64,' and length(image) <= 400000),
  updated_by  text,
  updated_at  timestamptz not null default now()
);

alter table public.staff_signatures enable row level security;
revoke all on public.staff_signatures from anon;
grant select, insert, update, delete on public.staff_signatures to authenticated;

drop policy if exists admin_all on public.staff_signatures;
create policy admin_all on public.staff_signatures for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
drop policy if exists staff_select on public.staff_signatures;
create policy staff_select on public.staff_signatures for select to authenticated using (private.is_staff());

-- who changed it last comes from the login
create or replace function private.stamp_staff_signature() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_by := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'name', ''), new.updated_by);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists stamp_staff_signature on public.staff_signatures;
create trigger stamp_staff_signature before insert or update on public.staff_signatures
  for each row execute function private.stamp_staff_signature();

-- on the Changes page (and undoable), like everything else
do $$ declare v_key text; begin
  if to_regprocedure('private.change_key(text)') is not null and to_regprocedure('private.log_change()') is not null then
    v_key := private.change_key('staff_signatures');
    if v_key is not null then
      execute 'drop trigger if exists change_log on public.staff_signatures';
      execute format('create trigger change_log after insert or update or delete on public.staff_signatures for each row execute function private.log_change(%L)', v_key);
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
