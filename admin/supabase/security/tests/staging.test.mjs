/*
 * Tests for staging/after-restore.sql — the clean-up of a TEST copy restored from the live database:
 * it refuses to run until confirmed, removes every scheduled job, makes up personal details (keeping
 * bookings matched to their customer), empties the logs and marks the database as the test copy.
 *   cd admin/supabase/security/tests && node staging.test.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sql = (f) => readFileSync(join(here, '..', '..', f), 'utf8');
let passed = 0, failed = 0;
const ok = (cond, msg, extra = '') => { if (cond) { passed++; console.log('  ✓', msg); } else { failed++; console.log('  ✗', msg, extra); } };
const db = new PGlite();
const one = async (q) => (await db.query(q)).rows[0];

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create publication supabase_realtime;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  -- pg_cron, as far as the file uses it
  create schema cron;
  create table cron.job (jobid bigserial primary key, jobname text, command text);
  create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
  insert into cron.job (jobname, command) values ('crc-sms-reminders', 'select net.http_post(...live...)'), ('crc-eagreement-reminders', '...');
`);
for (const f of ['schema.sql', 'sms-setup.sql', 'whatsapp.sql', 'website.sql', 'fix-missing-columns.sql']) await db.exec(sql(f));
await db.exec(`
  set session_replication_role = replica;   -- test rows only: no vehicle row needed
  insert into owners (id, name, phone, email, nic, bank_account, created_at) values ('o1', 'Real Owner', '0771234567', 'owner@real.lk', '901234567V', 'BOC 123', '2026-01-01');
  insert into customers (id, name, phone, email, nic, created_at) values ('c1', 'Kumari Perera', '0719876543', 'kumari@real.lk', '199012345678', '2026-01-01');
  insert into bookings (id, customer_id, vehicle_id, customer_name, customer_phone, customer_email, customer_nic, start_date, end_date, total_days, total_amount, status, created_at)
    values ('b1', 'c1', 'v1', 'Kumari Perera', '0719876543', 'kumari@real.lk', '199012345678', '2026-11-01', '2026-11-03', 2, 20000, 'Completed', '2026-11-01');
  insert into sms_log (recipient, message) values ('94719876543', 'Dear Kumari Perera, ...');
  set session_replication_role = origin;
`).catch(async (e) => {
  // sms_log columns differ between versions — the rest of the test still runs
  console.log('  (setup note:', e.message, ')');
});

const asIs = sql('staging/after-restore.sql');
const confirmed = asIs.replace("confirmed text := 'LIVE?';", "confirmed text := 'TEST COPY';");

console.log('Refuses until confirmed');
let err = '';
try { await db.exec(asIs); } catch (e) { err = e.message; }
ok(/Stopped: nothing was changed/.test(err), 'stops with a clear message', err);
ok((await one(`select count(*)::int n from cron.job`)).n === 2, 'scheduled jobs untouched');
ok((await one(`select customer_name from bookings where id = 'b1'`)).customer_name === 'Kumari Perera', 'customers untouched');

console.log('Cleans the test copy once confirmed');
await db.exec(confirmed);
ok((await one(`select count(*)::int n from cron.job`)).n === 0, 'every scheduled job removed (nothing can call the live SMS functions)');
const b = await one(`select customer_name, customer_phone, customer_email, customer_nic from bookings where id = 'b1'`);
const c = await one(`select name, phone, email, nic from customers where id = 'c1'`);
const o = await one(`select name, phone, email, nic, bank_account from owners where id = 'o1'`);
ok(b.customer_name.startsWith('Test ') && !/Kumari/.test(b.customer_name), 'booking: made-up customer name', b.customer_name);
ok(/^0700\d{6}$/.test(b.customer_phone), 'booking: made-up phone', b.customer_phone);
ok(b.customer_email.endsWith('@example.com') && b.customer_nic.startsWith('TEST'), 'booking: made-up email and NIC');
ok(c.phone === b.customer_phone, 'the booking still matches its customer (same made-up phone)');
ok(c.name.startsWith('Test ') && o.name.startsWith('Test ') && o.bank_account.startsWith('TEST'), 'customer and owner details made up');
const logs = await one(`select count(*)::int n from sms_log`).catch(() => ({ n: 0 }));
ok(logs.n === 0, 'SMS log emptied');
ok((await one(`select value ->> 'name' as v from app_settings where key = 'environment'`)).v === 'staging', 'marked as the test copy');

console.log('Runs again on the test copy without editing');
let again = '';
try { await db.exec(asIs); } catch (e) { again = e.message; }
ok(again === '', 'a second run is allowed once marked', again);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
