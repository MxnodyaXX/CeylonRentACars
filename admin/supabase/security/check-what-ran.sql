-- =============================================================================
-- Which security / feature files have been run on THIS database?
-- Read-only: it changes nothing. Paste into the Supabase SQL Editor and run.
-- Each file is checked by one thing it creates. "missing" = run that file
-- (in number order, oldest missing first), then run this again.
-- (03_remove_legacy_logins deletes rather than creates, so it isn't listed.)
-- =============================================================================
with checks(file, kind, sch, obj, col) as (values
  ('01_scoped_access',         'fn',  'private', 'jwt_role',                    null),
  ('02_public_functions',      'tbl', 'private', 'rate_limits',                 null),
  ('04_assistant_limits',      'fn',  'public',  'assistant_allow',             null),
  ('05_customer_portal',       'col', 'public',  'bookings',                    'exchanges'),
  ('06_breakdowns',            'tbl', 'public',  'breakdown_incidents',         null),
  ('07_breakdown_holds',       'col', 'public',  'breakdown_incidents',         'hold_vehicle_id'),
  ('08_breakdown_swaps',       'tbl', 'public',  'breakdown_vehicle_swaps',     null),
  ('09_payout_notes',          'col', 'public',  'commissions',                 'note'),
  ('10_swap_mileage',          'fn',  'private', 'bd_swap_readings',            null),
  ('11_vehicle_recovery',      'col', 'public',  'bookings',                    'checklists'),
  ('12_swap_trip_meters',      'col', 'public',  'breakdown_vehicle_swaps',     'meters'),
  ('13_partner_applications',  'tbl', 'public',  'partner_applications',        null),
  ('14_wedding_cars',          'col', 'public',  'vehicles',                    'web_wedding'),
  ('15_vehicle_delete_guard',  'fn',  'private', 'guard_vehicle_delete',        null),
  ('16_staff_roles',           'fn',  'private', 'is_staff',                    null),
  ('17_owner_settlements',     'col', 'public',  'commissions',                 'settlement_id'),
  ('18_company_accounts',      'tbl', 'public',  'company_accounts',            null),
  ('19_wedding_stage',         'col', 'public',  'vehicles',                    'wedding_stage'),
  ('20_wedding_vehicles',      'col', 'public',  'vehicles',                    'wedding_only'),
  ('21_owner_fixed_terms',     'col', 'public',  'vehicles',                    'owner_terms'),
  ('22_booking_eagreement',    'fn',  'private', 'eag_policy',                  null),
  ('23_eagreement_functions',  'col', 'esign',   'booking_allocations',         'vehicle_id'),
  ('24_eagreement_delivery',   'fn',  'public',  'eag_agreement_contact',       null),
  ('25_eagreement_screens',    'fn',  'public',  'my_agreement_link',           null),
  ('26_customer_shop_repair',  'col', 'public',  'breakdown_solutions',         'repair_pay_mode'),
  ('27_ready_by_team',         'fn',  'public',  'breakdown_mark_vehicle_ready', null),
  ('28_personal_bookings',     'col', 'public',  'bookings',                    'personal'),
  ('29_owner_share_terms',     'col', 'public',  'vehicles',                    'owner_share'),
  ('30_owner_entered_bookings','col', 'public',  'bookings',                    'entered_by_owner'),
  ('31_owner_privacy',         'fn',  'private', 'day_of',                      null),
  ('32_owner_amounts_switch',  'fn',  'private', 'owner_amounts_shown',         null),
  ('33_change_undo',           'tbl', 'public',  'change_log',                  null),
  ('34_agreement_editors',     'fn',  'private', 'staff_part',                  null),
  ('35_invoice_design',        'pol', 'public',  'staff_invoice_design_insert', null),
  ('36_sms_templates',         'pol', 'public',  'staff_sms_templates_insert',  null),
  ('37_app_errors',            'tbl', 'public',  'app_errors',                  null)
)
select file,
  case when case kind
      when 'fn'  then exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = sch and p.proname = obj)
      when 'tbl' then to_regclass(format('%I.%I', sch, obj)) is not null
      when 'col' then exists (select 1 from information_schema.columns c where c.table_schema = sch and c.table_name = obj and c.column_name = col)
      when 'pol' then exists (select 1 from pg_policies p where p.schemaname = sch and p.policyname = obj)
    end then 'done' else 'MISSING' end as status
from checks
order by file;
