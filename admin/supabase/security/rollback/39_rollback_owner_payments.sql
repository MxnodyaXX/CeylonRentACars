-- Undo 39_owner_payments.sql — the guard is removed; the payments already recorded are KEPT.
-- To get the old "record payment" function back, run 17_owner_settlements.sql again (safe to re-run).
-- To remove the payments too:  drop table public.owner_payments;
drop trigger if exists guard_owner_payment on public.owner_payments;
drop trigger if exists change_log on public.owner_payments;
drop function if exists private.guard_owner_payment();
notify pgrst, 'reload schema';
