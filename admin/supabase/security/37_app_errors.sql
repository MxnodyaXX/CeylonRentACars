-- =============================================================================
-- 37 · App errors: the admin app reports its own crashes and failed saves here
-- Run after 01–36. Safe to re-run. Undo: rollback/37_rollback_app_errors.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run this file again after it.
--
--   Any signed-in user (admin, team, owner) may ADD an error report — only their own, short, and stamped
--   with who they are by the database (not by the browser).
--   Only an admin may read them and clear them (Admin → App errors).
--   Nothing else in the database changes.
-- =============================================================================

create table if not exists public.app_errors (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  kind        text not null default 'crash',          -- crash | error | database
  message     text not null,
  stack       text,
  page        text,
  app_version text,
  user_agent  text,
  user_id     uuid default auth.uid(),
  user_name   text,
  user_role   text
);
create index if not exists app_errors_at on public.app_errors (at desc);

alter table public.app_errors enable row level security;

-- who it was comes from the login, not from what the browser sends
create or replace function private.stamp_app_error() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.at := now();
  new.user_id := auth.uid();
  new.user_role := coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'user');
  new.user_name := left(coalesce(auth.jwt() -> 'app_metadata' ->> 'name', auth.jwt() -> 'app_metadata' ->> 'username', ''), 80);
  new.kind := case when new.kind in ('crash', 'error', 'database') then new.kind else 'error' end;
  new.message := left(new.message, 1000);
  new.stack := left(new.stack, 6000);
  new.page := left(new.page, 300);
  new.app_version := left(new.app_version, 40);
  new.user_agent := left(new.user_agent, 300);
  return new;
end $$;
drop trigger if exists stamp_app_error on public.app_errors;
create trigger stamp_app_error before insert on public.app_errors for each row execute function private.stamp_app_error();

do $$
begin
  drop policy if exists app_errors_add on public.app_errors;
  drop policy if exists app_errors_admin_read on public.app_errors;
  drop policy if exists app_errors_admin_clear on public.app_errors;
  create policy app_errors_add on public.app_errors for insert to authenticated
    with check (auth.uid() is not null and length(message) between 1 and 1000);
  create policy app_errors_admin_read on public.app_errors for select to authenticated using (private.is_admin());
  create policy app_errors_admin_clear on public.app_errors for delete to authenticated using (private.is_admin());
end $$;

revoke all on public.app_errors from anon;
grant insert on public.app_errors to authenticated;
grant select, delete on public.app_errors to authenticated;
grant usage on sequence public.app_errors_id_seq to authenticated;

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select policyname from pg_policies where tablename = 'app_errors';   -- 3 rows
