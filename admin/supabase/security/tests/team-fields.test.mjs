/*
 * Tests for 38_taken_by_and_payment_reports.sql, through the real rules (16 + 38), as the real kinds of login:
 *   who took a booking is stamped by the database and can't be changed by the team;
 *   the assistant (Bookings & Customer Care) can only ADD "customer says they paid" reports, as "reported";
 *   only Finance / an admin can record or turn one down; the assistant still can't touch the payment log.
 *   cd admin/supabase/security/tests && node team-fields.test.mjs
 */
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const sql = (f) => readFileSync(join(here, '..', '..', f), 'utf8');
let passed = 0, failed = 0;
const ok = (cond, msg, extra = '') => { if (cond) { passed++; console.log('  ✓', msg); } else { failed++; console.log('  ✗', msg, extra); } };
const db = new PGlite({ extensions: { btree_gist } });

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, phone text,
                           raw_app_meta_data jsonb not null default '{}', banned_until timestamptz);
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
  create publication supabase_realtime;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`);
for (const f of ['schema.sql', 'sms-setup.sql', 'whatsapp.sql', 'website.sql', 'fix-missing-columns.sql']) await db.exec(sql(f));
for (const f of ['01_scoped_access', '16_staff_roles', '38_taken_by_and_payment_reports']) {
  try { await db.exec(sql(`security/${f}.sql`)); } catch (e) { console.log(`  ✗ loading ${f}: ${e.message}`); failed++; }
}
ok((await db.exec(sql('security/38_taken_by_and_payment_reports.sql')).then(() => true, () => false)), 'file 38 is safe to run again');

const now = new Date().toISOString();
await db.exec(`
  insert into owners (id, name, phone, email, total_earnings, pending_payout, created_at) values ('oA', 'Alice', '0771111111', 'a@x.lk', 0, 0, '${now}');
  insert into vehicles (id, vehicle_number, brand, model, year, owner_id, daily_rent, status, created_at) values ('vA', 'CAA-1111', 'Toyota', 'Aqua', 2018, 'oA', 6000, 'Available', '${now}');
`);

const staff = (name, perms) => ({ sub: crypto.randomUUID(), role: 'authenticated', app_metadata: { role: 'staff', name, permissions: perms } });
const claims = {
  admin: { sub: '00000000-0000-0000-0000-00000000000a', role: 'authenticated', app_metadata: { role: 'admin', name: 'Manodya' } },
  assistant: staff('Kavindi', { canBook: true, canViewInquiries: true, canRequestAdvance: true }),
  dinithi: staff('Dinithi', { canBook: true, canTakePayments: true, canVerifyPayments: true }),
};
async function as(who, fn) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(claims[who])]);
  await db.exec('set role authenticated');
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const one = async (q) => (await db.query(q)).rows[0];
const row = () => one(`select created_by, payment_reports, paid_amount, payments from bookings where id = 'b1'`);
const reports = async () => (await row()).payment_reports ?? [];

console.log('Who took the booking');
await as('assistant', () => db.exec(`insert into bookings (id, vehicle_id, customer_id, customer_name, customer_phone, start_date, end_date, total_days, total_amount, status, created_at, created_by)
  values ('b1', 'vA', 'c1', 'Nimal', '0711000001', '2026-12-10', '2026-12-12', 2, 12000, 'Confirmed', '${now}', 'Somebody else')`));
ok((await row()).created_by === 'Kavindi', 'stamped from the login, not what the browser sent', (await row()).created_by);
await as('dinithi', () => db.exec(`update bookings set created_by = 'Dinithi' where id = 'b1'`));
ok((await row()).created_by === 'Kavindi', 'the team cannot change it');
await as('admin', () => db.exec(`update bookings set created_by = 'Kavindi (corrected)' where id = 'b1'`));
ok((await row()).created_by === 'Kavindi (corrected)', 'an admin can correct it');
await as('admin', () => db.exec(`update bookings set created_by = 'Kavindi' where id = 'b1'`));

console.log('"Customer says they paid"');
const rep = (id, extra = {}) => JSON.stringify({ id, kind: 'Advance', amount: 5000, method: 'Bank transfer', reference: 'BOC 123', by: 'Faked', status: 'recorded', handledBy: 'Faked', paymentId: 'p-x', ...extra });
await as('assistant', () => db.query(`update bookings set payment_reports = $1::jsonb where id = 'b1'`, [`[${rep('r1')}]`]));
let r = await reports();
ok(r.length === 1 && r[0].status === 'reported', 'the assistant adds a report — always as "reported"', JSON.stringify(r));
ok(r[0].by === 'Kavindi' && !r[0].handledBy && !r[0].paymentId, 'in her own name, nothing marked as handled');
await as('assistant', () => db.query(`update bookings set payment_reports = $1::jsonb where id = 'b1'`, [`[${rep('r1', { status: 'recorded', amount: 99999 })}]`]));
r = await reports();
ok(r.length === 1 && r[0].status === 'reported' && Number(r[0].amount) === 5000, "she can't change or approve a report once made");
await as('assistant', () => db.query(`update bookings set payment_reports = '[]'::jsonb where id = 'b1'`));
ok((await reports()).length === 1, "she can't delete a report");
await as('assistant', () => db.query(`update bookings set payment_reports = $1::jsonb where id = 'b1'`, [`[${rep('r1')}, ${rep('r2', { amount: -5 })}]`]));
ok((await reports()).length === 1, 'a report without a proper amount is left out');
await as('assistant', () => db.query(`update bookings set paid_amount = 5000, payments = '[{"id":"p1","kind":"Advance","amount":5000}]'::jsonb where id = 'b1'`));
ok(Number((await row()).paid_amount) === 0 && !(await row()).payments, 'she still cannot record money in the payment log (16)');

console.log('Finance records it');
const cur = await reports();
cur[0] = { ...cur[0], status: 'recorded', handledBy: 'Dinithi', paymentId: 'p1' };
await as('dinithi', () => db.query(`update bookings set payment_reports = $1::jsonb, paid_amount = 5000, payments = '[{"id":"p1","kind":"Advance","amount":5000}]'::jsonb where id = 'b1'`, [JSON.stringify(cur)]));
r = await reports();
ok(r[0].status === 'recorded' && r[0].handledBy === 'Dinithi' && Number((await row()).paid_amount) === 5000, 'Dinithi records it as a payment and marks it handled');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
