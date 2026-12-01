-- =============================================================================
-- 38 · Who took each booking, and payments reported by the team for Finance to record
-- Run after 01–37 (needs 16_staff_roles.sql). Safe to re-run. Undo: rollback/38_rollback_taken_by_and_payment_reports.sql
--
--   bookings.created_by       who took the booking. Stamped by the DATABASE from the login (not what the
--                             browser sends) when the booking is made; only an admin can change it later.
--   bookings.payment_reports  "the customer says they paid": anyone on the team who doesn't record money
--                             (e.g. Bookings & Customer Care) can ADD a report — only as "reported", in their own
--                             name. Changing a report (recording it, turning it down) is Finance's
--                             (Payments & deposits) or an admin's. The money itself still goes into the payment
--                             log only through Finance (16 → protect_staff_fields).
-- =============================================================================

alter table public.bookings add column if not exists created_by text;
alter table public.bookings add column if not exists payment_reports jsonb;

-- the signed-in person's name, from the login (app_metadata — users can't change it)
create or replace function private.login_name() returns text
language sql stable set search_path = '' as $$
  select nullif(left(coalesce(auth.jwt() -> 'app_metadata' ->> 'name', auth.jwt() -> 'app_metadata' ->> 'username', ''), 80), '')
$$;

create or replace function private.guard_booking_team_fields() returns trigger
language plpgsql set search_path = '' as $$
declare
  who text := private.login_name();
  finance boolean;
begin
  -- the website's own functions, the service and SQL editor: as sent
  if current_user <> 'authenticated' then return new; end if;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(who, new.created_by);
    return new;
  end if;

  -- who took it never changes, except by an admin (a correction)
  if not private.is_admin() then new.created_by := old.created_by; end if;

  finance := private.is_admin() or private.staff_may('canTakePayments');
  if not finance and new.payment_reports is distinct from old.payment_reports then
    -- the reports already there stay exactly as they were; new ones go in as "reported", in this person's name
    new.payment_reports := coalesce(old.payment_reports, '[]'::jsonb) || coalesce((
      select jsonb_agg((e - 'handledBy' - 'handledAt' - 'handledNote' - 'paymentId')
                       || jsonb_build_object('status', 'reported', 'by', coalesce(who, e ->> 'by'), 'at', to_jsonb(now())))
      from jsonb_array_elements(case when jsonb_typeof(new.payment_reports) = 'array' then new.payment_reports else '[]'::jsonb end) e
      where jsonb_typeof(e) = 'object'
        and (e ->> 'amount') ~ '^[0-9]+(\.[0-9]+)?$' and (e ->> 'amount')::numeric > 0
        and not exists (select 1 from jsonb_array_elements(coalesce(old.payment_reports, '[]'::jsonb)) o where o ->> 'id' = e ->> 'id')
    ), '[]'::jsonb);
  end if;
  return new;
end $$;

drop trigger if exists guard_booking_team_fields on public.bookings;
create trigger guard_booking_team_fields before insert or update on public.bookings
  for each row execute function private.guard_booking_team_fields();

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select column_name from information_schema.columns where table_name = 'bookings' and column_name in ('created_by', 'payment_reports');  -- 2 rows
--   select tgname from pg_trigger where tgname = 'guard_booking_team_fields';                                                          -- 1 row
