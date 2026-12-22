-- Undo 45_staff_alerts.sql: no more employee notifications (the alerts, devices and switches are removed).
do $$ begin perform cron.unschedule('crc-staff-alerts'); exception when others then null; end $$;
do $$ begin perform cron.unschedule('crc-staff-alerts-prune'); exception when others then null; end $$;

drop trigger if exists staff_alerts on public.bookings;
drop trigger if exists staff_alerts on public.vehicles;
do $$
begin
  if to_regclass('public.inquiries') is not null then drop trigger if exists staff_alerts on public.inquiries; end if;
  if to_regclass('public.breakdown_incidents') is not null then drop trigger if exists staff_alerts on public.breakdown_incidents; end if;
  if to_regclass('public.change_log') is not null then drop trigger if exists staff_alerts on public.change_log; end if;
end $$;

drop function if exists private.alert_bookings();
drop function if exists private.alert_vehicles();
drop function if exists private.alert_new_row();
drop function if exists private.add_staff_alert(text, text, jsonb, text, uuid[]);
drop function if exists private.alert_actor();
drop function if exists private.prune_staff_alerts();
drop function if exists public.read_staff_alerts(bigint[]);
drop function if exists public.save_push_subscription(text, text, text, text);
drop function if exists public.remove_push_subscription(text);

drop table if exists public.staff_alerts;
drop table if exists public.push_subscriptions;
drop table if exists public.staff_alert_prefs;

notify pgrst, 'reload schema';
