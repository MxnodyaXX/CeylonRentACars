-- Undo 38_taken_by_and_payment_reports.sql — the rule is removed; "taken by" and the reports already saved are KEPT.
-- To remove them too:  alter table public.bookings drop column created_by, drop column payment_reports;
drop trigger if exists guard_booking_team_fields on public.bookings;
drop function if exists private.guard_booking_team_fields();
drop function if exists private.login_name();
notify pgrst, 'reload schema';
