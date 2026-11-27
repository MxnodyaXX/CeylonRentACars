-- =============================================================================
-- TEST COPY ONLY — run this in the NEW (test) Supabase project, right after
-- "Restore to new project". NEVER in the live project.
--
-- A restored copy is the live database, so it still has:
--   • the scheduled jobs that call the LIVE SMS functions with the live secret
--     → reminders would go to real customers twice. They are all removed here.
--   • real customers' and owners' names, phones, NIC numbers and emails
--     → replaced with made-up ones (the same real value always becomes the same
--       made-up value, so bookings still match their customer).
--   • message history and the change log, which also hold personal details → emptied.
-- It then marks the database as the TEST COPY: the admin shows a yellow
-- "TEST COPY" bar whenever it is connected to it.
--
-- STEP 1: below, change  'LIVE?'  to  'TEST COPY'  — only in the test project's SQL editor.
-- STEP 2: run the whole file. Safe to run again.
-- =============================================================================

do $$
declare
  confirmed text := 'LIVE?';   -- ← change to 'TEST COPY' in the test project only
  already boolean := false;
begin
  if to_regclass('public.app_settings') is not null then
    select exists (select 1 from public.app_settings where key = 'environment' and value ->> 'name' = 'staging') into already;
  end if;
  if confirmed <> 'TEST COPY' and not already then
    raise exception 'Stopped: nothing was changed. This file is for the TEST copy only. If this IS the test project, change ''LIVE?'' to ''TEST COPY'' on line 20 and run it again.';
  end if;
end $$;

-- 1 · No scheduled jobs: nothing here may call the live functions
do $$
declare j record;
begin
  if to_regclass('cron.job') is null then return; end if;
  for j in select jobid, jobname from cron.job loop
    perform cron.unschedule(j.jobid);
    raise notice 'Removed scheduled job %', j.jobname;
  end loop;
end $$;

-- 2 · Made-up personal details
do $$
declare
  c record;
  phones text[] := array['phone', 'customer_phone', 'customer_phone_key', 'contact_phone', 'delivery_driver_phone', 'provider_phone', 'whatsapp', 'whatsapp_number', 'emergency_phone'];
  emails text[] := array['email', 'customer_email', 'contact_email'];
  ids    text[] := array['nic', 'customer_nic', 'license_number', 'bank_account'];
  names  text[] := array['customer_name'];
  people text[] := array['owners', 'customers', 'drivers', 'partner_applications'];   -- tables whose "name" is a person
  expr text;
begin
  begin
    set local session_replication_role = replica;   -- skip the change log / guards while cleaning (if allowed)
  exception when others then null;
  end;
  for c in
    select table_schema, table_name, column_name from information_schema.columns
    where table_schema in ('public', 'esign') and data_type in ('text', 'character varying')
      and (column_name = any(phones || emails || ids || names || array['address'])
           or (column_name = 'name' and table_schema = 'public' and table_name = any(people)))
      and table_name in (select table_name from information_schema.tables where table_schema = columns.table_schema and table_type = 'BASE TABLE')
  loop
    expr := case
      when c.column_name = any(phones) then format($f$'0700' || lpad((abs(hashtext(%I)) %% 1000000)::text, 6, '0')$f$, c.column_name)
      when c.column_name = any(emails) then format($f$'test+' || substr(md5(%I), 1, 8) || '@example.com'$f$, c.column_name)
      when c.column_name = any(ids)    then format($f$'TEST' || upper(substr(md5(%I), 1, 8))$f$, c.column_name)
      when c.column_name = 'address'   then quote_literal('Test address')
      else format($f$'Test ' || initcap(substr(md5(%I), 1, 6))$f$, c.column_name)
    end;
    execute format('update %I.%I set %I = %s where %I is not null and %I <> %L', c.table_schema, c.table_name, c.column_name, expr, c.column_name, c.column_name, '');
    raise notice 'Made up %.%.%', c.table_schema, c.table_name, c.column_name;
  end loop;
  -- the extra customer details on bookings (licence, passport, emergency contact…) and uploaded files
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'customer_info') then
    execute 'update public.bookings set customer_info = null where customer_info is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'documents') then
    execute 'update public.bookings set documents = null where documents is not null';
  end if;
end $$;

-- 3 · Message history and logs (they quote names and phone numbers)
do $$
declare t text;
begin
  foreach t in array array['sms_log', 'whatsapp_messages', 'whatsapp_chats', 'change_log', 'app_errors'] loop
    if to_regclass('public.' || t) is not null then
      execute format('truncate table public.%I', t);
      raise notice 'Emptied %', t;
    end if;
  end loop;
end $$;

-- 4 · Mark it as the test copy (the admin shows a yellow TEST COPY bar)
insert into public.app_settings (key, value, updated_at)
values ('environment', '{"name": "staging"}'::jsonb, now())
on conflict (key) do update set value = excluded.value, updated_at = now();

select 'Done — this is now the TEST COPY. No scheduled jobs, made-up personal details, logs emptied.' as result;
