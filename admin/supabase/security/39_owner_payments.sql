-- =============================================================================
-- 39 · Money paid to owners before their monthly payout
-- Run after 01–38 (needs 17_owner_settlements.sql and 18_company_accounts.sql). Safe to re-run.
-- Undo: rollback/39_rollback_owner_payments.sql
--
-- Sometimes an owner is paid before the month's payout:
--   • part of it early ("the payout is 100,000 — pay 50,000 now")
--   • one rental paid on its own, straight after the trip
-- Each one is a row here: it goes out of the company account on its own date (Company accounts), and comes off
-- the owner's next statement as an "Already paid during the month" line — the payout then pays only the rest.
-- When that statement is paid, the row is linked to it (settlement_id) and can't be changed or deleted any more.
-- =============================================================================

create table if not exists public.owner_payments (
  id            text primary key,
  owner_id      text not null references public.owners(id) on delete restrict,
  amount        numeric(12,2) not null check (amount > 0),
  paid_on       date not null,
  method        text not null,
  ref           text,
  account_id    text,                 -- the company account it was paid from (none = the method's usual account)
  booking_id    text,                 -- paid for this rental (its share) — taken off the statement with that rental
  note          text,
  created_by    text,
  created_at    timestamptz not null default now(),
  settlement_id text                  -- the statement it was taken off (set only when that statement is paid)
);
create index if not exists owner_payments_owner_idx on public.owner_payments(owner_id);
create index if not exists owner_payments_settlement_idx on public.owner_payments(settlement_id);

alter table public.owner_payments enable row level security;
revoke all on public.owner_payments from anon;
grant select, insert, update, delete on public.owner_payments to authenticated;

drop policy if exists admin_all on public.owner_payments;
create policy admin_all on public.owner_payments for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
-- Finance (the same people who prepare and pay the monthly payouts)
drop policy if exists staff_select on public.owner_payments;
drop policy if exists staff_insert on public.owner_payments;
drop policy if exists staff_delete on public.owner_payments;
create policy staff_select on public.owner_payments for select to authenticated using (private.staff_may('canViewFinance'));
create policy staff_insert on public.owner_payments for insert to authenticated with check (private.staff_may('canViewFinance'));
create policy staff_delete on public.owner_payments for delete to authenticated
  using (private.staff_may('canViewFinance') and settlement_id is null);
-- owners see what they were paid
drop policy if exists owner_select on public.owner_payments;
create policy owner_select on public.owner_payments for select to authenticated using (owner_id = private.owner_id());

-- who recorded it comes from the login; a settled one is history; settlement_id is set only by paying the statement
create or replace function private.guard_owner_payment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' or coalesce(current_setting('ceylon.settle', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'name', ''), new.created_by);
    new.created_at := now();
    new.settlement_id := null;
    if new.method <> 'Cash' and nullif(trim(coalesce(new.ref, '')), '') is null then
      raise exception 'Enter the bank transfer / receipt reference.';
    end if;
    if new.paid_on > (now() at time zone 'Asia/Colombo')::date then raise exception 'The date paid is in the future.'; end if;
    return new;
  end if;
  if old.settlement_id is not null then
    raise exception 'This payment is on a paid owner statement — it can''t be changed. Add a correction instead.';
  end if;
  if tg_op = 'DELETE' then
    -- not while it is on a statement waiting to be paid (take the statement back first)
    if exists (select 1 from public.owner_settlements s where s.owner_id = old.owner_id and s.status = 'approved'
               and s.lines @> jsonb_build_array(jsonb_build_object('kind', 'advance', 'id', old.id))) then
      raise exception 'This payment is on an approved statement — take the statement back first.';
    end if;
    return old;
  end if;
  if new.settlement_id is distinct from old.settlement_id then
    raise exception 'It is settled by recording the statement''s payment on the Owner payouts page.';
  end if;
  return new;
end $$;
drop trigger if exists guard_owner_payment on public.owner_payments;
create trigger guard_owner_payment before insert or update or delete on public.owner_payments
  for each row execute function private.guard_owner_payment();

-- ── Recording a statement's payment also settles the payments made during the month ("advance" lines) ──
create or replace function public.pay_owner_settlement(p_id text, p_method text, p_ref text, p_paid_at timestamptz default null, p_slip text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s public.owner_settlements%rowtype;
  l jsonb;
  v_by text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'name', ''), 'Admin');
  v_amt numeric; v_pending numeric := 0; n int;
begin
  if not (private.is_admin() or private.staff_may('canViewFinance')) then raise exception 'Only Finance or an admin can record owner payouts.'; end if;
  select * into s from public.owner_settlements where id = p_id for update;
  if not found then raise exception 'Settlement not found.'; end if;
  if s.status <> 'approved' then raise exception 'Only an approved settlement can be paid (this one is %).', s.status; end if;
  if nullif(trim(coalesce(p_method, '')), '') is null then raise exception 'Choose how it was paid.'; end if;
  if s.net > 0 and nullif(trim(coalesce(p_ref, '')), '') is null then raise exception 'Enter the bank transfer / receipt reference.'; end if;

  perform set_config('ceylon.settle', 'on', true);
  for l in select * from jsonb_array_elements(s.lines) loop
    v_amt := (l ->> 'amount')::numeric;
    if l ->> 'kind' in ('rental', 'deduction') then
      update public.commissions set status = 'Paid', settlement_id = s.id
       where id = l ->> 'id' and owner_id = s.owner_id and status <> 'Paid' and settlement_id is null
         and owner_payout = v_amt;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'A payout line changed after it was prepared (%). Send it back and prepare the month again.', l ->> 'label'; end if;
      v_pending := v_pending + v_amt;
    elsif l ->> 'kind' = 'expense' then
      update public.expenses e set settlement_id = s.id
       where e.id = l ->> 'id' and e.settlement_id is null and e.paid_by = 'company' and -e.amount = v_amt
         and exists (select 1 from public.vehicles v where v.id = e.vehicle_id and v.owner_id = s.owner_id);
      get diagnostics n = row_count;
      if n = 0 then raise exception 'An expense changed after it was prepared (%). Send it back and prepare the month again.', l ->> 'label'; end if;
    elsif l ->> 'kind' = 'referral' then
      update public.bookings set referral_paid = true, referral_paid_at = now()::text, referral_settlement_id = s.id
       where id = l ->> 'id' and coalesce(referral_paid, false) = false and referral_fee = v_amt;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'A referral fee changed after it was prepared (%). Send it back and prepare the month again.', l ->> 'label'; end if;
      v_pending := v_pending + v_amt;
    elsif l ->> 'kind' = 'advance' then
      -- paid to the owner during the month: now part of this statement
      update public.owner_payments set settlement_id = s.id
       where id = l ->> 'id' and owner_id = s.owner_id and settlement_id is null and -amount = v_amt;
      get diagnostics n = row_count;
      if n = 0 then raise exception 'A payment made to the owner changed after it was prepared (%). Send it back and prepare the month again.', l ->> 'label'; end if;
    end if;
  end loop;
  -- the owner's running "pending payout" drops by what was paid through it (rentals, owed-back, referral fees)
  update public.owners set pending_payout = greatest(0, pending_payout - v_pending) where id = s.owner_id;
  update public.owner_settlements set status = 'paid', paid_by = v_by, paid_at = coalesce(p_paid_at, now()),
    pay_method = trim(p_method), pay_ref = nullif(trim(coalesce(p_ref, '')), ''), slip_path = nullif(trim(coalesce(p_slip, '')), '')
  where id = p_id;
  perform set_config('ceylon.settle', '', true);
  return 'paid';
end $$;
revoke all on function public.pay_owner_settlement(text, text, text, timestamptz, text) from public, anon;
grant execute on function public.pay_owner_settlement(text, text, text, timestamptz, text) to authenticated;

-- Undo changes (33): log this table too, when that's set up
do $$ declare v_key text; begin
  if to_regprocedure('private.change_key(text)') is not null and to_regprocedure('private.log_change()') is not null then
    v_key := private.change_key('owner_payments');
    if v_key is not null then
      execute 'drop trigger if exists change_log on public.owner_payments';
      execute format('create trigger change_log after insert or update or delete on public.owner_payments for each row execute function private.log_change(%L)', v_key);
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
