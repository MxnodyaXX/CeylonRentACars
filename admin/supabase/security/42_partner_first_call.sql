-- =============================================================================
-- 42 · Vehicle owner applications handled by the team: first call → consultation → documents
-- Run after 01–41 (needs 13_partner_applications.sql, 16_staff_roles.sql and 34_agreement_editors.sql).
-- Safe to re-run. Undo: rollback/42_rollback_partner_first_call.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run 13, 16, 34 and this file again after it.
--
-- The flow (admin app → Partner applications):
--   1. First call — the marketing manager calls the owner, explains how we work, notes how they
--      responded; "Interested" is the OK (new column first_call), "Not interested" closes it (Withdrawn).
--   2. Consultation — a team member goes through the questions with the owner (column verification)
--      and corrects the owner's / vehicle's details.
--   3. Documents — a WhatsApp message asks for the NIC, documents and photos (status Needs info, so the
--      owner can also upload them on the website); files they send on WhatsApp are uploaded by the team.
--   4. Approving or declining stays with the admin, as before.
--
-- Permissions page → Team → "Vehicle owner applications" (canHandlePartners), with two parts:
--   canPartnerFirstCall   the first call, the price agreed with the owner, and the OK
--   canPartnerConsult     the consultation, the details, the documents and photos
-- The team can never change: the decision (Approved / Rejected), the agreed price and commission,
-- the owner's signed agreement, the login phone, the inspection, or the history already written.
-- =============================================================================

alter table public.partner_applications add column if not exists first_call jsonb;   -- { calls, explained, decision, response, decidedAt, decidedBy, handTo }

-- ── The team may see and work on the applications ─────────────────────────────
drop policy if exists staff_select on public.partner_applications;
create policy staff_select on public.partner_applications for select to authenticated
  using (private.staff_may('canHandlePartners'));
drop policy if exists staff_update on public.partner_applications;
create policy staff_update on public.partner_applications for update to authenticated
  using (private.staff_may('canHandlePartners')) with check (private.staff_may('canHandlePartners'));

-- What each part may change. Anything else a team member sends is kept as it was.
create or replace function private.partner_staff_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_first   boolean;
  v_consult boolean;
begin
  if not private.is_staff() then return new; end if;     -- admins, and the website's own functions, as before
  v_first   := private.staff_part('canHandlePartners', 'canPartnerFirstCall');
  v_consult := private.staff_part('canHandlePartners', 'canPartnerConsult');

  if old.status in ('Approved', 'Rejected', 'Withdrawn') then
    raise exception 'This application is closed — only an admin can change it.';
  end if;
  if new.status is distinct from old.status then
    if new.status not in ('Pending', 'Under review', 'Needs info', 'Withdrawn') then
      raise exception 'Only an admin can approve or decline an application.';
    end if;
    if new.status = 'Withdrawn' and not v_first then
      raise exception 'Only the first call can close an application (owner not interested).';
    end if;
    if new.status = 'Needs info' and not v_consult then
      raise exception 'Asking the owner for documents needs the consultation permission.';
    end if;
  end if;

  -- never by the team
  new.id := old.id; new.applicant_type := old.applicant_type; new.phone := old.phone; new.agreement := old.agreement;
  new.asking_daily := old.asking_daily; new.asking_monthly := old.asking_monthly; new.price_notes := old.price_notes; new.notes := old.notes;
  new.applicant_reply := old.applicant_reply; new.inspection := old.inspection;
  new.agreed_daily := old.agreed_daily; new.agreed_monthly := old.agreed_monthly; new.commission_rate := old.commission_rate;
  new.decision_reason := old.decision_reason; new.owner_id := old.owner_id; new.vehicle_id := old.vehicle_id;
  new.decided_by := old.decided_by; new.decided_at := old.decided_at; new.created_at := old.created_at;

  if not v_first then new.first_call := old.first_call; end if;

  if not v_consult then
    -- the one change the first call may make to the consultation: a new agreed price clears the owner's
    -- old answer to "do you agree to this price?", so the consultation asks them again
    if not (v_first and old.verification is not null and new.verification is not distinct from
            jsonb_set(old.verification, '{answers}', coalesce(old.verification -> 'answers', '{}'::jsonb) - 'priceAgreed')) then
      new.verification := old.verification;
    end if;
    new.documents := old.documents; new.photos := old.photos; new.info_request := old.info_request;
    new.name := old.name; new.email := old.email; new.nic := old.nic; new.address := old.address; new.city := old.city;
    new.vehicle_number := old.vehicle_number; new.brand := old.brand; new.model := old.model; new.year := old.year;
    new.category := old.category; new.color := old.color; new.seats := old.seats; new.transmission := old.transmission;
    new.fuel_type := old.fuel_type; new.mileage := old.mileage; new.available_from := old.available_from;
  elsif new.verification is distinct from old.verification and old.verification is null
        and coalesce(new.first_call ->> 'decision', '') <> 'Interested' then
    raise exception 'The first call has to give the OK before the consultation starts.';
  end if;

  -- the history is only ever added to
  if jsonb_typeof(new.history) <> 'array' or jsonb_array_length(new.history) < jsonb_array_length(old.history)
     or not (new.history @> old.history) then
    new.history := old.history;
  end if;
  return new;
end $$;

drop trigger if exists partner_staff_guard on public.partner_applications;
create trigger partner_staff_guard before update on public.partner_applications
  for each row execute function private.partner_staff_guard();

-- ── Files: open the photos and documents; add the ones the owner sent on WhatsApp ──
drop policy if exists partner_files_staff_read on storage.objects;
create policy partner_files_staff_read on storage.objects for select to authenticated
  using (bucket_id = 'partner-files' and private.staff_may('canHandlePartners'));
drop policy if exists partner_files_staff_add on storage.objects;
create policy partner_files_staff_add on storage.objects for insert to authenticated
  with check (bucket_id = 'partner-files' and private.staff_part('canHandlePartners', 'canPartnerConsult'));

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select column_name from information_schema.columns where table_name = 'partner_applications' and column_name = 'first_call';  -- 1 row
--   select policyname from pg_policies where tablename = 'partner_applications' and policyname like 'staff_%';                     -- 2 rows
--   select policyname from pg_policies where policyname like 'partner_files_staff%';                                              -- 2 rows
