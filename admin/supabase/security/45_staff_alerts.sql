-- =============================================================================
-- 45 · Employee notifications: a message on the phone / computer of the people who need to know
--      (Chrome, Edge, Firefox, Android; iPhone once the admin is added to the Home Screen) and in their bell.
-- Run after 01–44 (needs 16_staff_roles.sql). Safe to re-run. Undo: rollback/45_rollback_staff_alerts.sql
--
--   public.staff_alerts        one line per thing that happened. The DATABASE writes it (triggers below) —
--                              a booking change, a new booking or inquiry, a payment report, a car out of use,
--                              a breakdown, a deleted booking, an undone change — with WHO did it (from the
--                              login). The staff-alerts Edge Function then words it, picks who gets it (never
--                              the person who did it) and sends it. Each person can read only their own lines.
--   public.push_subscriptions  each device that said "Allow notifications" (saved only through the two
--                              functions below; nobody can read another person's devices).
--   public.staff_alert_prefs   each person's own switches (which kinds they want).
--
-- After running this: deploy the function and schedule it (bottom of this file, and DEPLOY-CHECKLIST.md).
-- A trigger that fails here never stops the booking from saving — it only skips the alert.
-- =============================================================================

create table if not exists public.staff_alerts (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  source        text not null,          -- activity | booking_insert | booking_delete | payment_report | vehicle_status | inquiry | breakdown | undo | timed | direct
  payload       jsonb,
  booking_id    text,
  actor_id      uuid,
  actor_name    text,
  target_ids    uuid[],                 -- only these people (e.g. whose change was undone)
  dedupe        text unique,
  kind          text,
  title         text,
  body          text,
  url           text,
  recipients    uuid[] not null default '{}',
  read_by       uuid[] not null default '{}',
  processed_at  timestamptz,
  pushed        integer not null default 0
);
create index if not exists staff_alerts_queue on public.staff_alerts (id) where processed_at is null;
create index if not exists staff_alerts_to on public.staff_alerts using gin (recipients);
create index if not exists staff_alerts_at on public.staff_alerts (at desc);

alter table public.staff_alerts enable row level security;
revoke all on public.staff_alerts from public, anon, authenticated;
grant select on public.staff_alerts to authenticated;
drop policy if exists mine on public.staff_alerts;
create policy mine on public.staff_alerts for select to authenticated using (auth.uid() = any (recipients));

-- mark my alerts read (all of them when no ids are given)
create or replace function public.read_staff_alerts(p_ids bigint[] default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if auth.uid() is null then return 0; end if;
  update public.staff_alerts a set read_by = array_append(a.read_by, auth.uid())
   where auth.uid() = any (a.recipients) and not (auth.uid() = any (a.read_by)) and (p_ids is null or a.id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.read_staff_alerts(bigint[]) from public, anon;
grant execute on function public.read_staff_alerts(bigint[]) to authenticated;

-- ── devices ─────────────────────────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  device      text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz,
  failures    integer not null default 0
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select on public.push_subscriptions to authenticated;
drop policy if exists mine on public.push_subscriptions;
create policy mine on public.push_subscriptions for select to authenticated using (user_id = auth.uid());

-- this device now belongs to whoever is signed in on it (a shared office computer moves to the new login)
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_device text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not (private.is_admin() or private.is_staff()) then
    raise exception 'Only the team can get notifications.' using errcode = '42501';
  end if;
  if coalesce(p_endpoint, '') !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'That is not a browser notification address.';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_device, 120))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    device = excluded.device, failures = 0, created_at = now();
end $$;
create or replace function public.remove_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;
revoke all on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text), public.remove_push_subscription(text) to authenticated;

-- ── each person's switches ─────────────────────────────────────────────────
create table if not exists public.staff_alert_prefs (
  user_id     uuid primary key default auth.uid(),
  on_kinds    text[] not null default '{}',
  off_kinds   text[] not null default '{}',
  updated_at  timestamptz not null default now()
);
alter table public.staff_alert_prefs enable row level security;
revoke all on public.staff_alert_prefs from public, anon, authenticated;
grant select, insert, update on public.staff_alert_prefs to authenticated;
drop policy if exists mine on public.staff_alert_prefs;
create policy mine on public.staff_alert_prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── who did it (from the login; the website and the system have none) ───────
create or replace function private.alert_actor() returns text
language sql stable set search_path = '' as $$
  select nullif(left(coalesce(auth.jwt() -> 'app_metadata' ->> 'name', auth.jwt() -> 'app_metadata' ->> 'username', ''), 80), '')
$$;

create or replace function private.add_staff_alert(p_source text, p_booking text, p_payload jsonb, p_dedupe text default null, p_targets uuid[] default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.staff_alerts (source, booking_id, payload, actor_id, actor_name, dedupe, target_ids)
  values (p_source, p_booking, p_payload, auth.uid(), private.alert_actor(), p_dedupe, p_targets)
  on conflict (dedupe) do nothing;
$$;
revoke all on function private.add_staff_alert(text, text, jsonb, text, uuid[]) from public, anon, authenticated;

-- ── bookings: new, each new History line, each new payment report, deleted ──
create or replace function private.alert_bookings() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  e jsonb;
begin
  begin
    if tg_op = 'INSERT' then
      perform private.add_staff_alert('booking_insert', new.id, null, 'raw-new:' || new.id);
    elsif tg_op = 'DELETE' then
      perform private.add_staff_alert('booking_delete', old.id, jsonb_build_object(
        'id', old.id, 'customer_name', old.customer_name, 'vehicle_id', old.vehicle_id, 'start_date', old.start_date,
        'end_date', old.end_date, 'created_at', old.created_at, 'status', old.status));
    else
      if jsonb_typeof(n -> 'activity') = 'array' then
        for e in select x from jsonb_array_elements(n -> 'activity') x loop
          if not coalesce(o -> 'activity' @> jsonb_build_array(e), false) then
            perform private.add_staff_alert('activity', new.id, e);
          end if;
        end loop;
      end if;
      if jsonb_typeof(n -> 'payment_reports') = 'array' then
        for e in select x from jsonb_array_elements(n -> 'payment_reports') x where x ->> 'status' = 'reported' loop
          if not coalesce(o -> 'payment_reports' @> jsonb_build_array(jsonb_build_object('id', e ->> 'id')), false) then
            perform private.add_staff_alert('payment_report', new.id, e, 'raw-report:' || new.id || ':' || coalesce(e ->> 'id', ''));
          end if;
        end loop;
      end if;
    end if;
  exception when others then
    raise warning 'staff alert skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.alert_bookings() from public, anon, authenticated;
drop trigger if exists staff_alerts on public.bookings;
create trigger staff_alerts after insert or update or delete on public.bookings for each row execute function private.alert_bookings();

-- ── cars put out of use, or back ────────────────────────────────────────────
create or replace function private.alert_vehicles() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.status is distinct from old.status
       and (old.status in ('Maintenance', 'Service', 'Not available') or new.status in ('Maintenance', 'Service', 'Not available')) then
      perform private.add_staff_alert('vehicle_status', null, jsonb_build_object('vehicle_id', new.id, 'from', old.status, 'to', new.status));
    end if;
  exception when others then raise warning 'staff alert skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.alert_vehicles() from public, anon, authenticated;
drop trigger if exists staff_alerts on public.vehicles;
create trigger staff_alerts after update on public.vehicles for each row execute function private.alert_vehicles();

-- ── new inquiries, breakdowns, undone changes (when those tables exist) ─────
create or replace function private.alert_new_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r jsonb := to_jsonb(new);
begin
  begin
    if tg_argv[0] = 'undo' then
      if (r ->> 'undo_of') is not null then
        perform private.add_staff_alert('undo', null,
          jsonb_build_object('table', r ->> 'table_name', 'label', r ->> 'label', 'by', r ->> 'by_name'), null,
          (select array_remove(array[c.by_id], null) from public.change_log c where c.id = (r ->> 'undo_of')::bigint));
      end if;
    else
      perform private.add_staff_alert(tg_argv[0], r ->> 'booking_id', r - 'notes' - 'checklist' - 'quote', 'raw-' || tg_argv[0] || ':' || (r ->> 'id'));
    end if;
  exception when others then raise warning 'staff alert skipped: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.alert_new_row() from public, anon, authenticated;
do $$
begin
  if to_regclass('public.inquiries') is not null then
    drop trigger if exists staff_alerts on public.inquiries;
    create trigger staff_alerts after insert on public.inquiries for each row execute function private.alert_new_row('inquiry');
  end if;
  if to_regclass('public.breakdown_incidents') is not null then
    drop trigger if exists staff_alerts on public.breakdown_incidents;
    create trigger staff_alerts after insert on public.breakdown_incidents for each row execute function private.alert_new_row('breakdown');
  end if;
  if to_regclass('public.change_log') is not null then
    drop trigger if exists staff_alerts on public.change_log;
    create trigger staff_alerts after insert on public.change_log for each row execute function private.alert_new_row('undo');
  end if;
end $$;

-- old lines go after 90 days
create or replace function private.prune_staff_alerts() returns void
language sql security definer set search_path = '' as $$
  delete from public.staff_alerts where at < now() - interval '90 days';
$$;
revoke all on function private.prune_staff_alerts() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- SCHEDULE (run once, after `supabase functions deploy staff-alerts --no-verify-jwt`).
-- Replace <PROJECT_REF> and <CRON_SECRET> (the same CRON_SECRET as the SMS reminders). Every minute it sends
-- what is waiting; every 5 minutes it also checks the times (late returns, the 7 am / 7 pm lists…).
-- =============================================================================
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule('crc-staff-alerts', '* * * * *', $$
--   select net.http_post(
--     url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/staff-alerts?key=<CRON_SECRET>',
--     headers := '{"Content-Type": "application/json"}'::jsonb,
--     body    := '{}'::jsonb);
-- $$);
-- select cron.schedule('crc-staff-alerts-prune', '30 20 * * *', $$ select private.prune_staff_alerts(); $$);
