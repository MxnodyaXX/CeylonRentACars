-- =============================================================================
-- 44 · Starting a booking with other cars ("start car") — the database follows each car's part
-- Run after 01–43 (needs 05, 08, 22 and 23). Safe to re-run.
-- Undo: rollback/44_rollback_start_car.sql
--
-- A booking can start with a stand-in car and change to the booked car later (Booking → Swap vehicle →
-- "give X for the first days", or a part "decided later"). The booking's car (vehicle_id) stays the
-- booked car; the cars before it are in bookings.exchanges (the same list as a mid-trip exchange).
--
--   1. The double-booking rule: the booked car is now held from the LAST car change, not from the
--      start of the booking. So while a customer starts in a stand-in, the booked car can finish
--      another short booking first. (A mid-trip exchange works the same way: the new car is held
--      from the exchange.) Nothing else about the rule changes.
--   2. The website calendar (vehicle_busy_dates) shows each car busy for its own part only:
--      the stand-ins until their change, the booked car from the last change.
--
-- Bookings saved before this file keep their old (longer) time until they are next saved — that only
-- ever holds a car longer, never shorter.
-- =============================================================================

-- When the booking's own car comes to the customer: the last car change (null when there is none)
create or replace function private.booking_car_from(p_exchanges jsonb) returns timestamptz
language sql stable set search_path = '' as $$
  select case when jsonb_typeof(p_exchanges) = 'array' and jsonb_array_length(p_exchanges) > 0
              then private.try_ts(p_exchanges -> -1 ->> 'at') end
$$;
revoke all on function private.booking_car_from(jsonb) from public, anon;

create or replace function private.esign_booking_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  clash record; held record;
  alloc esign.booking_allocations%rowtype;
  enforce_from timestamptz := private.try_ts(private.eag_policy() ->> 'enforce_from');
  becomes_live boolean; bill numeric; car_from timestamptz;
begin
  new.occupies := private.booking_occupies(new.status, new.start_date, new.start_time, new.end_date, new.end_time);
  -- (44) a booking that starts with other cars, or changed cars mid-trip, holds its car (vehicle_id) only from the last change
  car_from := private.booking_car_from(to_jsonb(new) -> 'exchanges');
  if new.occupies is not null and car_from is not null and car_from > lower(new.occupies) then
    new.occupies := case when car_from < upper(new.occupies) then tstzrange(car_from, upper(new.occupies), '[)') end;
  end if;
  select * into alloc from esign.booking_allocations a where a.booking_id = new.id;

  becomes_live := new.occupies is not null and (tg_op = 'INSERT' or old.occupies is null);
  if becomes_live and enforce_from is not null and now() >= enforce_from and alloc.booking_id is null
     and (tg_op = 'INSERT' or coalesce(private.try_ts(new.created_at), now()) >= enforce_from) then
    raise exception 'BOOKING_GATE: a booking can only be confirmed after the customer accepts the e-Agreement, the advance is verified by Finance and the car is allocated (Inquiry → e-Agreement → Advance).'
      using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' and alloc.booking_id is not null then
    if alloc.vehicle_id is not null and new.vehicle_id is distinct from alloc.vehicle_id then
      raise exception 'ALLOCATION_MISMATCH: this booking must be for the car in the accepted agreement' using errcode = 'P0001';
    end if;
    if alloc.expected_range is not null and new.occupies is distinct from alloc.expected_range then
      raise exception 'ALLOCATION_MISMATCH: the pickup and return must be % → % as accepted', private.esign_lk(lower(alloc.expected_range)), private.esign_lk(upper(alloc.expected_range)) using errcode = 'P0001';
    end if;
    bill := coalesce(new.total_amount, 0) + coalesce((to_jsonb(new) ->> 'extra_charges')::numeric, 0) - coalesce((to_jsonb(new) ->> 'discount')::numeric, 0);
    if alloc.expected_total is not null and abs(bill - alloc.expected_total) > 0.5 then
      raise exception 'ALLOCATION_MISMATCH: the booking total must be % as accepted (it is %)', private.esign_money(alloc.expected_total), private.esign_money(bill) using errcode = 'P0001';
    end if;
  end if;

  if new.occupies is null or new.vehicle_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.occupies is not distinct from old.occupies and new.vehicle_id is not distinct from old.vehicle_id then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('esign:vehicle:' || new.vehicle_id));

  select b.id, b.customer_name, b.start_date, b.end_date into clash
    from public.bookings b
   where b.vehicle_id = new.vehicle_id and b.id <> new.id and b.occupies && new.occupies
   limit 1;
  if found then
    raise exception 'DOUBLE_BOOKING: this car is already booked for % from % to % — choose other dates or another car.',
      clash.customer_name, clash.start_date, clash.end_date using errcode = '23P01';
  end if;

  select h.inquiry_id, h.expires_at into held
    from esign.priority_holds h
   where h.status = 'ACTIVE' and h.vehicle_id = new.vehicle_id and h.hold_range && new.occupies
     and h.inquiry_id is distinct from alloc.inquiry_id
   limit 1;
  if found then
    raise exception 'PRIORITY_HOLD: this car is held for another customer''s accepted quotation (inquiry %) until % — it can''t be booked over that time.',
      held.inquiry_id, to_char(held.expires_at at time zone 'Asia/Colombo', 'DD Mon YYYY HH24:MI') using errcode = '23P01';
  end if;
  return new;
end $$;

-- Website calendar: each car busy for its own part of a booking
create or replace view public.vehicle_busy_dates as
select b.vehicle_id,
       coalesce(to_char((private.booking_car_from(b.exchanges) at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD'), b.start_date) as start_date,
       b.end_date
from public.bookings b
where b.status in ('Confirmed', 'Ongoing') and b.vehicle_id is not null
union all
-- the cars before the booked one (stand-ins, cars exchanged mid-trip); a car not chosen yet ('') holds nothing
select e.value ->> 'fromVehicleId',
       case when e.ordinality > 1
            then to_char((private.try_ts(b.exchanges -> (e.ordinality::int - 2) ->> 'at') at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD')
            else b.start_date end,
       to_char((private.try_ts(e.value ->> 'at') at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD')
from public.bookings b
cross join lateral jsonb_array_elements(case when jsonb_typeof(b.exchanges) = 'array' then b.exchanges else '[]'::jsonb end) with ordinality e
where b.status in ('Confirmed', 'Ongoing') and coalesce(e.value ->> 'fromVehicleId', '') <> ''
union all
select s.replacement_vehicle_id, to_char((s.out_at at time zone 'Asia/Colombo')::date, 'YYYY-MM-DD'), b.end_date
from public.breakdown_vehicle_swaps s
join public.bookings b on b.id = s.booking_id
where s.status = 'active' and s.source = 'fleet' and s.replacement_vehicle_id is not null
  and b.status in ('Confirmed', 'Ongoing');
grant select on public.vehicle_busy_dates to anon, authenticated;

notify pgrst, 'reload schema';
