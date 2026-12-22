# Security lockdown — deployment checklist

Nothing in this folder has been run against production. Do the steps **in order**, tick each one,
and stop at any step whose check fails (see **Rollback** at the end).

| File | What it does | Undo |
|---|---|---|
| `01_scoped_access.sql` | Row-level security on every table: admins see everything, each owner only their own vehicles / bookings / commissions / customers / money. Website visitors get no table access. Customer files and receipts become private. | `rollback/01_rollback_scoped_access.sql` |
| `02_public_functions.sql` | Booking, feedback and "choose an alternative" functions: rate limits, input checks, server-side price estimate, secret token on alternatives links. | `rollback/02_rollback_public_functions.sql` |
| `03_remove_legacy_logins.sql` | Deletes the old `users` table (plain-text passwords) — refuses unless every old owner login has a matching secure login. | none — **last step** |
| `verify.sql` | Read-only checks. Prints PASS / FAIL for each rule. | — |

**Why:** row-level security was off on every table, and the public key ships inside the website,
so anyone could read or change customers, bookings and the old logins table. Admin login was
checked in the browser (`admin` / `admin123`). SMS / WhatsApp functions could be called by anyone.

---

## 0. Before you start

- [ ] **Backup:** Supabase → Database → Backups (or `pg_dump`). Note the time.
- [ ] **Local tests pass:**
  ```
  cd admin/supabase/security/tests
  npm install
  npm test          # expect: 225 passed · 42 passed · 13 passed · 33 passed, 0 failed
  ```
- [ ] Pick a quiet time (about 30–45 min). Have the owners' phone numbers ready (step 7).

## 1. Admin login and Auth settings (Supabase dashboard)

- [ ] **Authentication → Users → Add user → Create new user**
  - Email `admin@staff.ceylonrentacars.com` (you sign in with username **admin**)
  - A strong **new** password (10+ characters, letters and numbers — not `admin123`)
  - Tick **Auto Confirm User**
- [ ] **SQL Editor** — make it an admin (role lives in `app_metadata`, which users can't edit):
  ```sql
  update auth.users
  set raw_app_meta_data = raw_app_meta_data
    || '{"role": "admin", "username": "admin", "name": "Ceylon Admin"}'::jsonb
  where email = 'admin@staff.ceylonrentacars.com';
  ```
- [ ] **Authentication → Sign In / Providers → Email:** turn **Allow new users to sign up** OFF.
- [ ] Same page (Email provider): **Minimum password length** 10.

## 2. Missing columns

- [ ] SQL Editor → run `admin/supabase/fix-missing-columns.sql` (only adds columns, incl. `inquiries.alt_token`; safe to re-run, and it no longer reopens anything after the lockdown).

## 3. Secrets

- [ ] Reminder cron secret — `send-reminders` now **refuses** every call without it:
  ```
  npx supabase secrets set CRON_SECRET=<long random string>
  ```
- [ ] Check the cron job URL ends in `?key=<the same string>` (see `admin/supabase/sms-cron.sql`).

## 4. Deploy the Edge Functions

From `admin/`:

```
npx supabase functions deploy staff-users --no-verify-jwt
npx supabase functions deploy send-sms --no-verify-jwt
npx supabase functions deploy whatsapp-send --no-verify-jwt
npx supabase functions deploy whatsapp-templates --no-verify-jwt
npx supabase functions deploy whatsapp-onboard --no-verify-jwt
npx supabase functions deploy send-reminders --no-verify-jwt
```

(`--no-verify-jwt` because each function checks the caller itself — staff login, or the cron secret.)

- [ ] Deployed. From now on SMS / WhatsApp only work from the **new** admin — go straight on.

## 5. Public website functions

- [ ] SQL Editor → run `02_public_functions.sql`.
- [ ] Website still works: open the site, submit a test booking request, see it in Inquiries.
- Old "alternatives" links already sent to customers stop working (no token) — resend from the inquiry if someone asks.

## 6. Deploy the admin and the website

- [ ] Commit, push to `main` (Vercel deploys both).
- [ ] Open the admin, sign in as **admin** with the password from step 1. `admin123` no longer works.
- [ ] Settings shows **My password** and **Messaging & security**.

## 7. Move the owner logins

- [ ] **Settings → Move old logins → Check old logins.** Read the list:
  - *will move* — a valid owner login
  - *skipped* — with the reason (admin rows are never moved; bad usernames, missing owners and duplicates are listed)
- [ ] **Move N logins.** Each owner gets a **new temporary password**, shown once → **Copy all**, store it safely until handed over.
- [ ] Send each owner their username + temporary password (phone / in person — not in a group chat).
- [ ] On first sign-in each owner must choose their own password before anything opens.
- [ ] Owners with no old login: **Permissions → Create Login Account**.

## 8. Lock the tables

- [ ] SQL Editor → run `01_scoped_access.sql`.

## 9. Verify

- [ ] SQL Editor → run `verify.sql`. The last result lists every check — **expect 0 FAIL**.
  (It also picks two real owners and checks that neither sees the other's data.)

## 10. Functional checks

| Who | Check | ✓ |
|---|---|---|
| Visitor (private window) | Catalog, vehicle pages and reviews load | |
| Visitor | Booking request goes through (limits: 6 per hour per network, 3 per day per phone number) | |
| Visitor | Feedback form works | |
| Visitor | A fresh alternatives link (sent from the admin after step 6) lets the customer pick a car | |
| Admin | Dashboard, bookings, customers, commissions all load | |
| Admin | Confirm a booking → receipt SMS / email link opens the PDF | |
| Admin | Upload a booking document and open it | |
| Admin | Send a test SMS (unless SMS is paused in Settings) | |
| Owner A | Sees only their vehicles, bookings, commissions, customers | |
| Owner A | Cannot change payout / commission figures | |
| Owner B | Does **not** see owner A's data | |
| Owner | Settings → My password works | |

## 11. Remove the old logins (later, separate step)

When every owner has signed in (**Permissions → Last signed in**):

- [ ] SQL Editor → run `03_remove_legacy_logins.sql`. It deletes `public.users` only if every row has a matching secure login (same username, role owner, same owner). Otherwise it stops and lists what's wrong — fix and re-run.
- [ ] Run `verify.sql` again.

---

## Rollback

Security stays **on** in every rollback.

| Problem | Do |
|---|---|
| Admin or owners can't load data after step 8 | Run `rollback/01_rollback_scoped_access.sql` — any signed-in staff sees everything again (visitors still locked out). Fix, then re-run `01`. |
| Website bookings / feedback fail after step 5 | Run `rollback/02_rollback_public_functions.sql` — previous functions back. Re-run `02` after fixing. |
| New admin can't sign in | Check step 1 SQL ran (`select raw_app_meta_data from auth.users where email like 'admin@%'`). Until fixed, **don't** run step 8. |
| Need the old admin build back | Vercel → Deployments → Promote the previous one (only before step 8 — it doesn't sign in with Supabase Auth). |

`03` can't be undone except from the backup — that's why it comes last.

Re-running an old setup script (`schema.sql`, `website.sql`, `whatsapp.sql`) turns security off again —
if you ever do, run `01`, `02` and `verify.sql` straight after.

## Known limitations

- Old alternatives links (sent before step 6) and old receipt links (public bucket) stop working.
- Receipt links last 30 days.
- A disabled owner's current session can last up to 1 hour (token lifetime) — reduce the JWT expiry in Auth settings if needed.
- Owners see bookings they referred on other owners' vehicles (read-only), but not that owner's name.
- Settling commissions is admin-only.
- "Must change password" is enforced by the admin app, not the database — the temporary password only works for its own owner's data anyway.
- An admin who creates a login through **Create User Profile** sets that password themselves (no forced change).

## Part 2 — closing the last gaps (after steps 1–10)

| Gap | Fix |
|---|---|
| `whatsapp-media` gave a customer's WhatsApp photo / document to anyone with the link | Only a signed-in **admin** gets files; the admin loads them with its login (no shareable link exists) |
| `sms-inbound` / `sms-delivery-webhook` accepted posts from anyone (fake opt-outs / delivery statuses) | Need `?key=<SMS_WEBHOOK_SECRET>` in the URL; refuse everything if the secret isn't set |
| Website AI chat limit lived in memory (reset on every restart) | Limits in the database (`04_assistant_limits.sql`): 25 per 10 min and 80 per day per visitor, **1500 per day for the whole site** |

- [ ] Run `04_assistant_limits.sql` in the SQL Editor (undo: `rollback/04_rollback_assistant_limits.sql`).
- [ ] Webhook secret (make one the same way as CRON_SECRET):
  ```
  npx supabase secrets set SMS_WEBHOOK_SECRET=<random>
  ```
- [ ] Deploy:
  ```
  npx supabase functions deploy vehicle-assistant --no-verify-jwt
  npx supabase functions deploy whatsapp-media --no-verify-jwt
  npx supabase functions deploy sms-inbound --no-verify-jwt
  npx supabase functions deploy sms-delivery-webhook --no-verify-jwt
  ```
- [ ] **Text.lk dashboard** — if inbound SMS / delivery reports are set up there, add `?key=<SMS_WEBHOOK_SECRET>` to the end of both webhook URLs (they are refused without it).
- [ ] Push the admin (the WhatsApp chat now loads photos with the admin's login).
- [ ] Check: the website AI chat answers; in Messages, a customer photo still shows (when WhatsApp is on).

## Part 3 — customer portal ("My Bookings" on the website)

Customers sign in at **/my-bookings** with their phone number + a 6-digit SMS code and see their
bookings (car, dates, status, total / paid / balance) and booking requests. Only numbers that have
booked or enquired get a code. Codes go out through Text.lk with the current sender ID
(`TEXTLK_SENDER_ID`) — changing the sender ID later needs no code change.

- [ ] SQL Editor → run `05_customer_portal.sql` (undo: `rollback/05_rollback_customer_portal.sql`).
- [ ] Deploy:
  ```
  npx supabase functions deploy portal-login --no-verify-jwt
  npx supabase functions deploy portal-sms --no-verify-jwt
  ```
- [ ] **Authentication → Sign In / Providers → Phone:** turn it **on**. Set **SMS OTP expiry** to `600` (10 min) and **OTP length** `6`.
  If it insists on an SMS provider, pick any (e.g. Twilio) with placeholder values — the hook below replaces it.
  Leave **Allow new users to sign up** OFF (portal-login creates customer logins itself).
- [ ] **Authentication → Hooks → Add hook → Send SMS hook** → type **HTTPS** →
  URL `https://oclzkjdcgjddsnkaogsc.supabase.co/functions/v1/portal-sms` → **Generate secret** → copy it → **Create**. Then:
  ```
  npx supabase secrets set PORTAL_SMS_HOOK_SECRET="v1,whsec_...the secret..."
  ```
- [ ] SMS must be **on** in admin Settings (codes aren't sent while it's paused).
- [ ] Push the website (adds the page and the header's **My Bookings** button).
- [ ] Test: open `/my-bookings`, enter a number that has a booking, get the SMS, enter the code → bookings show.
  An unknown number gets "We couldn't find any bookings" and no SMS.

**New sender ID later:** `npx supabase secrets set TEXTLK_SENDER_ID="<new id>"` — used by all SMS, including portal codes.

## Part 4 — breakdown management (Admin → Breakdowns, Booking details → Breakdowns)

Report a breakdown on a booking, run one or more solutions (on-site repair, vehicle replacement, partner
vehicle, towing & garage, alternative transport, termination & refund), record every cost, decide who is
responsible, record what was actually paid, and close the incident only when the money is settled.

- [ ] SQL Editor → run `admin/supabase/fix-missing-columns.sql` (adds `bookings.exchanges` and
      `bookings.payout_adjustments` — safe to re-run).
- [ ] SQL Editor → run `06_breakdowns.sql` (7 tables + security rules; undo: `rollback/06_rollback_breakdowns.sql`).
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin.
- [ ] Try it on a test booking: Bookings → open an ongoing booking → **Breakdowns** → Report breakdown →
      add a solution → add an expense → Expenses & payments → decide responsibility → record the payment →
      Resolution → Resolve → Close.

How money flows (nothing is double-counted; nothing is deleted — expenses are voided, payments reversed):

| Action | What happens |
|---|---|
| Expense line | Counted once in the incident cost; "Already paid" records who paid the provider |
| Responsibility | Owner / customer / company / insurance, % or Rs, with a reason; anything undecided stays "pending investigation" |
| Customer's share | **Approve & add to booking bill** → a Damage charge on the booking (once) |
| Owner's share | **Deduct from payout** → a payout adjustment kept on the booking (survives later edits; reversible) |
| Replacement price difference | Only after the customer agrees → booking charge (more) or discount (credit); the booking price is never rewritten |
| Termination | Proposal (pro rata) → admin approves → booking shortened to the used days (audited, original price kept) → refund recorded in the booking payments |

Owners can **read** incidents on their own vehicles; only admins can change anything.

## Part 5 — automatic maintenance hold & vehicle breakdown history (after Part 4)

Reporting a breakdown puts the vehicle **under maintenance** (status `Maintenance`): it disappears from the
website, can't take new bookings, and stays that way until an admin uses **Mark vehicle as ready** on the
breakdown (outcome + safety confirmation required). Finishing a repair, replacement or resolving the
incident never returns it to service. Admin → Vehicles → a vehicle → **Breakdown history** lists every incident.

- [ ] SQL Editor → run `07_breakdown_holds.sql` (after `06_breakdowns.sql`; undo: `rollback/07_rollback_breakdown_holds.sql`).
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin (`git add admin src`).
- [ ] Try it: report a breakdown on a test booking → the vehicle shows **Maintenance** and is gone from the
      website → Overview → **Mark vehicle as ready** (pick an outcome, tick the safety box, confirm) → the
      vehicle goes back to Ongoing / Reserved / Available → Vehicles → that car → Breakdown history shows it.

The database enforces this too: one active hold per vehicle; the status can't be changed away from
`Maintenance` while a hold is active (any page, any tool); the hold can only be cleared through
`breakdown_mark_vehicle_ready` (admins only).

## Part 6 — breakdown replacements & swap back (after Part 5)

A replacement given because of a breakdown is recorded in its own table, `breakdown_vehicle_swaps`
(not in the booking's "Exchange vehicle" records). The booking stays on the original car. Flow:
hand over the replacement (fleet car or partner car) → original repaired → **Mark vehicle as ready** →
**Return the original vehicle (swap back)**, or **Trip ended** if the customer finishes in the replacement.
A fleet car goes back to the fleet; a partner car goes back to the partner.

Money (fleet replacement): its owner earns its daily rent × the days it served (own payout row);
the original owner's payout is reduced for those days at the agreed booking rate (payout adjustment on
the booking, reversible). The customer's price doesn't change. Partner cars are paid through the
partner cost as before.

- [ ] SQL Editor → run `08_breakdown_swaps.sql` (after 06 and 07; undo: `rollback/08_rollback_breakdown_swaps.sql`).
      It also updates the website calendar (`vehicle_busy_dates`) so a replacement that is out shows as busy.
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin.
- [ ] Try it on a test booking that is **Ongoing**: Report breakdown → Solutions → Vehicle replacement →
      tick both checks → choose a free car → **Hand over replacement** → Overview → **Mark vehicle as ready** →
      Solutions → **Return the original vehicle** → Confirm. Check Commissions: the replacement's owner has a
      payout row for those days.

## Review notes

- **Service key:** only inside Edge Functions (`serviceClient()`); never in `src/` or `admin/src/`. Functions that use it check the caller first (`staffCaller`, admin-only actions, cron secret).
- **Privilege escalation:** roles live in `app_metadata` (server-only). `staff-users` can't create, edit or delete admins, filters permissions to known `can*` flags, and an owner can't change their own `owner_id`, payouts, commission rates or a vehicle's owner (database triggers).
- **Missing authorization:** every table has row-level security; visitors only reach the website views and three functions (`submit_booking_request`, `submit_feedback`, `choose_alternative`); all other functions are closed to visitors.

## Part 7 — payout reasons for owners (after Part 6)

A payout row can carry a reason (`commissions.note`) that the owner sees in their Commissions page —
e.g. "Breakdown replacement: CBU-0649 replaced CBU-0745 (BD-…) — 16 Oct to 18 Oct, 2 days × Rs 5,000".
Breakdown replacements also show on the Bookings calendar (purple) for admins and for that car's owner.

- [ ] SQL Editor → run `09_payout_notes.sql` (undo: `rollback/09_rollback_payout_notes.sql`).
      It fills in the reason for breakdown payouts already recorded and sends those owners one alert.
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin.

## Part 8 — mileage on every breakdown swap (after Part 7)

- [ ] SQL Editor → run `10_swap_mileage.sql` (undo: `rollback/10_rollback_swap_mileage.sql`).
      New swaps need their odometer readings; the last query lists older swaps still missing some —
      fill those in from the app (Breakdown → Vehicles → Correct).
- [ ] Run `verify.sql` → still 0 FAIL.

## Part 9 — vehicle recovery, credit and bad debt (after Part 8)

"Recover vehicle" on an ongoing booking: the company takes the car back (non-payment, fraud…).
What's still owed is kept as customer credit and/or written off as bad debt.

- [ ] SQL Editor → run `11_vehicle_recovery.sql` (undo: `rollback/11_rollback_vehicle_recovery.sql`).
      Adds `bookings.recovered` / `recovery_reason` (filled by the database), refuses negative credit or
      bad debt, lets only admins record a recovery or write money off, and adds the `vehicle_recoveries` view.
      The last query lists recoveries recorded so far (empty the first time).
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin.
- [ ] Check: Recover vehicle on a test booking → the booking shows "Recovered";
      `select * from vehicle_recoveries` shows it with its credit / bad debt.

## Part 10 — readings from trip meters (after Part 8)

A reading can come from a trip meter (Trip A / B / C) instead of the main odometer — e.g. 24,708 on
Trip A at the breakdown and 559 on Trip B going back to the customer. Each reading box has an
ODO / Trip A / B / C picker; km are only worked out between readings of the same meter.

- [ ] SQL Editor → run `12_swap_trip_meters.sql` (needs 10; undo: `rollback/12_rollback_swap_trip_meters.sql`).
      Adds `breakdown_vehicle_swaps.meters` and changes the 10 rule so "a reading can't go backwards"
      only compares readings of the same meter. The last query lists swaps with trip-meter readings.
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Push the admin. **Run 12 before** anyone picks Trip A/B on a swap — before it, saving such a
      reading fails ("column meters not found"). Pickup / return readings keep their meter in
      `checklists` and need nothing.
- [ ] Check: the CBU-0745 booking (breakdown BD-261016-6A16) → Extra mileage → phase 3 "Correct" → booked car back to the customer
      559 with **Trip B** → saves; the return reading is then entered from Trip B as well.

## Part 11 — partner applications: "List your vehicle" (after Part 3 / 05)

Vehicle owners apply on the website (`/list-your-vehicle`): they verify their phone by SMS code,
then send their details, the vehicle, their asking price, photos, documents and the signed partner
agreement. The admin reviews them on **Partner applications** (sidebar → People): inspection, notes,
ask for more info, decline, or approve with the agreed price + commission (creates the owner, the
vehicle — not on the website yet — and the owner's login). Only individuals for now; companies are
sent to WhatsApp.

- [ ] SQL Editor → run `13_partner_applications.sql` (undo: `rollback/13_rollback_partner_applications.sql` —
      keeps the applications and files). Adds `partner_applications`, the private `partner-files` bucket
      (10 MB, photos/PDF) and the applicant functions. **If 01 is ever re-run, run 13 again** (01 drops
      every storage rule).
- [ ] **Already ran 13 before the owner check call was added?** Run it again — it adds the
      `verification` column (the call's answers). Without it, saving the call fails.
- [ ] Run `verify.sql` → still 0 FAIL.
- [ ] Redeploy the sign-in function (new numbers may get a code for partner sign-up, Sri Lankan only):
      `npx supabase functions deploy portal-login --no-verify-jwt`
- [ ] Push the website and the admin.
- [ ] Check: website → List Your Vehicle → An individual → your phone → code → fill the form with 3
      photos + CR + NIC → sign → Send. Admin → Partner applications shows it; photos and documents open;
      Agreement prints with the signature. Try "Ask for more info" → the website shows the question and
      the reply comes back as Pending.
- [ ] Have the partner agreement wording reviewed (`src/data/partnerAgreement.js`; change
      `AGREEMENT_VERSION` when the text changes — each application keeps the text it was signed with).

## Part 12 — wedding cars (after Part 1 / 02)

Adds the website's **Wedding Cars** page (`/wedding-cars`). Staff tick the cars on the admin's **Website**
page. Customers see no price: they send a quote request, which arrives in **Inquiries** under the **Wedding** tab.

- [ ] Supabase → SQL Editor: run `security/14_wedding_cars.sql` (undo: `rollback/14_rollback_wedding_cars.sql`)
- [ ] Run `security/verify.sql`: no FAIL
- [ ] Push, so the website and the admin deploy
- [ ] Admin → Website → **Wedding cars**: tick your cars. Open `/wedding-cars`: they appear, with no prices
- [ ] Send a test request. Admin → Inquiries → **Wedding**: it shows the event, venue, hours and decoration

## Part 13 — vehicles with active bookings can't be deleted (after Part 1 / 01)

Deleting a car used to leave its confirmed/ongoing bookings with no vehicle ("Vehicle removed").
The admin now refuses, and so does the database.

- [ ] SQL Editor → run `security/15_vehicle_delete_guard.sql` (undo: `rollback/15_rollback_vehicle_delete_guard.sql`)
- [ ] Run `security/verify.sql`: still no FAIL
- [ ] Push the admin
- [ ] Check: Vehicles → delete a car with a confirmed booking → refused with a message
- [ ] Bookings → any "Vehicle removed" card → **Remove** (or open it → **Delete booking**). A booking with a
      breakdown or swap on record can't be deleted; cancel it instead.

## Part 14 — one login per team member: Operations / Finance / Fleet (after Part 13)

Everyone used to share the admin login. Now Brian and IT each have their own **admin** login, and
Buddhi, Dinithi and Thisaga each get a **team** login whose job decides what they can do. The database
enforces it (`16_staff_roles.sql`). Hiding buttons is not the only protection.

- [ ] SQL Editor → run `security/16_staff_roles.sql` (undo: `rollback/16_rollback_staff_roles.sql`).
      **If 01 is ever re-run, run 16 again** (01 removes every rule, including the team ones).
- [ ] Run `security/verify.sql`: still no FAIL
- [ ] Redeploy the login function (it can now make team logins): `npx supabase functions deploy staff-users --no-verify-jwt`
- [ ] Also redeploy the functions that check who is calling, so team logins can send SMS / WhatsApp:
      `npx supabase functions deploy send-sms --no-verify-jwt` (and `whatsapp-send`, `whatsapp-templates`, `whatsapp-onboard` when WhatsApp is live)
- [ ] Push the admin
- [ ] Separate **admin** logins for Brian and IT (Supabase dashboard, like Part 1 step 1). Example for Brian:
      Authentication → Users → Add user → `brian@staff.ceylonrentacars.com`, strong password, Auto Confirm, then:
  ```sql
  update auth.users set raw_app_meta_data = raw_app_meta_data
    || '{"role": "admin", "username": "brian", "name": "Brian"}'::jsonb
  where email = 'brian@staff.ceylonrentacars.com';
  ```
- [ ] Admin → **Permissions → Team → Add a team member**: Buddhi (Operations Manager), Dinithi (Finance &
      Administration), Thisaga (Fleet Operations & Maintenance). Give each one their username and temporary
      password in person. They choose their own password at first sign-in.
- [ ] Check with each login: the menu shows only their pages. Fleet's "Complete rental" has no payment part.
      Finance can record payments but has no Start/Complete. Nobody on the team sees Permissions or Website.
- [ ] Finance (Dinithi) has **Edit vehicle prices** ticked: Vehicles → ✏️ opens the car with only the daily rent,
      km terms (and wedding package) editable. A login made before this tick existed: tick it on Permissions → Team.
- [ ] Once everyone signs in with their own login: **change the old shared `admin` password** (Supabase →
      Authentication → Users → admin → Reset password / set a new one) and keep it only for emergencies,
      or switch it off. Until then anyone with the old password still has full access.
- [ ] Changing someone's job or switches takes effect when they next sign in (or within an hour).

## Part 15 — monthly owner payouts (after Part 14 / 16)

Customers pay the company. On a fixed day each month the company pays every owner for the rentals
**completed** the month before, whether or not the customer has paid in full. The payout is
their share − amounts they owe back − expenses the company paid on their cars + referral fees.
Finance prepares → Brian approves → Finance records the transfer → the owner confirms in their login.

- [ ] SQL Editor → run `security/17_owner_settlements.sql` (undo: `rollback/17_rollback_owner_settlements.sql`,
      which keeps the payout history). **If 01 is ever re-run, run 16 and then 17 again.**
- [ ] Run `security/verify.sql`: still no FAIL
- [ ] Push the admin
- [ ] Admin → **Owner payouts** (Finance menu): set the payout day (default: the 5th)
- [ ] Expenses: older expenses show "Who paid? Company / Owner". Set them, because only **Company** ones
      are taken off the owner's payout. New expenses ask when they're added.
- [ ] First run: open last month → each owner → check the lines → **Send for approval** (Dinithi) →
      **Approve** (Brian) → transfer the money → **Record payment** with the bank reference (Dinithi).
      The owner gets an SMS and confirms in their login (Commissions → Monthly payout statements).
- [ ] Payout lines that were already marked Paid by hand before this aren't included again.

## Part 16 — Company accounts: the company's books on one page (after Part 15 / 17)

Finance → **Company accounts** (admins and Finance only):
- **Overview:** whose money the company holds, profit for the period, money to come in and go out, charts and checks.
- **Ledger:** every money movement, exportable to Excel.
- **Company expenses:** running costs not tied to a car. Those above the approval limit wait for Brian.
- **Accounts:** the cash box and bank accounts with opening balances, transfers, and the usual account per payment method.
- **Month close:** a checked month is locked.

- [ ] SQL Editor → run `security/18_company_accounts.sql` (undo: `rollback/18_rollback_company_accounts.sql` keeps
      the records). **If 01 is ever re-run, run 16, 17 and then 18 again.**
- [ ] Run `security/verify.sql`: still no FAIL
- [ ] Push the admin
- [ ] Brian → Company accounts → **Accounts**: add the cash box and each bank account with its **balance on
      1 Oct 2026**. Then set the usual account for Cash and for Bank transfer (Settings box), and check the
      approval limit (default Rs 25,000).
- [ ] From now on, record company running costs (rent, electricity, ads, salaries…) under **Company
      expenses**. Tick **Private** for salaries so only admins see them. Vehicle repairs stay on the Expenses page.
- [ ] When cash is banked, record it under **Accounts → Move money between accounts**.
- [ ] Each month, once the accountant has checked it: **Month close → Close month**.

## Part 17 — Wedding stage: place each car on the podium (after Part 4 / file 14)

Website → **Wedding cars** → **Place on stage** on a ticked car: move, resize, rotate, crop and flip its
picture on the real stage, then Save. The wedding page shows it exactly like that.

- [ ] SQL Editor → run `security/19_wedding_stage.sql` (undo: `rollback/19_rollback_wedding_stage.sql`)
- [ ] Push the admin and the website
- [ ] Place each wedding car (tip: **Trim empty edges** first, so the wheels sit on the podium)

## Part 18 — Wedding cars as a kind of vehicle (after Part 12 / file 14)

Vehicles → **Add / Edit** → **What is this vehicle for?**: *Rental car*, *Wedding car* or *Rental & wedding*.
A wedding car gets a **Wedding hire** section (decoration, package price, hours, extra hour, highlights,
"show price on the website"). Wedding-only cars show only on `/wedding-cars`, never on the rental pages.

- [ ] SQL Editor → run `security/20_wedding_vehicles.sql` (undo: `rollback/20_rollback_wedding_vehicles.sql`)
- [ ] Run `security/verify.sql`: no FAIL
- [ ] Push the admin and the website
- [ ] Edit each wedding car: choose *Wedding car* or *Rental & wedding*, fill in **Wedding hire**, upload **Wedding car images** (decorated cut-out + wedding photos), Save. A new cut-out resets its stage placement — place it again on the Website page
- [ ] Open `/wedding-cars`: the decoration badge, highlights (and price, if ticked) show. A *Wedding car* is
      not on the home page, Popular Vehicles or `/vehicles`

## Part 19 — Fixed-amount cars (after Part 15 / file 17)

Vehicles → **Edit** → **How the owner is paid**: *Share of each rental* (as before) or *Fixed amount*,
paid **every month** (part months by days) or **once at the end of the term**. On a fixed-amount car:
- every booking starting in the term has no commission split, so the company keeps the whole bill
- the owner's monthly payout gets a **Fixed amounts** line, whether the car was rented or not
- each expense on the car asks who carries it: *Company — charge owner*, *Company — our own cost*, or *The vehicle owner*

- [ ] SQL Editor → run `security/21_owner_fixed_terms.sql` (undo: `rollback/21_rollback_owner_fixed_terms.sql`)
- [ ] Push the admin
- [ ] For each fixed-amount car: Edit → How the owner is paid → Fixed amount, then enter the amount and the dates. Save.
- [ ] Company accounts: if a car had bookings in the term before this was set, fix each one where it shows
      "Commission / owner share out of date" (the profit box sets the owner share to 0)

## Part 20 — Booking e-Agreement, foundation (Stage 3a, after Part 14 / file 16)

Database only — nothing changes in the admin app or website yet. Adds the private `esign` records
(quotation versions, priority holds, agreements, acceptance evidence, advance requests, payment receipts),
a **database double-booking guard**, and the booking gate (OFF until a go-live date is set).
Design: `admin/supabase/EAGREEMENT.md`.

- [ ] SQL Editor → run `security/22_booking_eagreement.sql` (undo: `rollback/22_rollback_booking_eagreement.sql` — keeps every record)
- [ ] If it printed **NOT ADDED: … pairs of existing bookings overlap**: run
      `select * from public.eagreement_booking_overlaps();`, fix each pair (wrong dates, or a booking that
      should be Cancelled/Completed), then run file 22 again until the notice is gone
- [ ] Try it: edit a booking so it overlaps another on the same car → Save is refused with "this car is already booked for …"
- [ ] Do **not** set `eagreement_policy.enforce_from` yet — that switches on the gate for every new booking, and the
      screens to pass it come in the next stages

## Part 21 — Booking e-Agreement, server functions (Stage 3b, after Part 20 / file 22)

Database only — still nothing changes for staff or customers. Adds every step of the journey as a checked server
function (quotation versions, holds and waiting list, agreements and links, customer accept / decline, advance gate,
payment reporting and Finance verification, allocation ticket, audited exceptions, expiry). Screens come in later stages.

- [ ] SQL Editor → run `security/23_eagreement_functions.sql` (undo: `rollback/23_rollback_eagreement_functions.sql`, then run 22 again)
- [ ] Run `select public.eag_run_expiry();` — it should answer `{"agreements_expired": 0, "holds_expired": 0, "requests_late": 0}`
- [ ] Still do **not** set `eagreement_policy.enforce_from`

## Part 22 — Booking e-Agreement, SMS link, PDF and timers (Stage 3c, after Part 21 / file 23)

Still nothing visible to staff or customers until the screens (Stage 4+) are pushed.

- [ ] SQL Editor → run `security/24_eagreement_delivery.sql` (undo: `rollback/24_rollback_eagreement_delivery.sql`).
      It also creates the **private** Storage bucket `agreements` (accepted PDFs; no public access)
- [ ] Deploy the two functions:
      `supabase functions deploy agreement-notify --no-verify-jwt` and `supabase functions deploy agreement-pdf --no-verify-jwt`
- [ ] Secrets (most already exist for send-sms / send-reminders): `TEXTLK_API_TOKEN`, `TEXTLK_SENDER_ID`, `CRON_SECRET`;
      optional `SITE_URL` (default `https://ceylonrentacars.lk`)
- [ ] SQL Editor → run `eagreement-cron.sql` — the 5-minute expiry job. Put your project ref + CRON_SECRET into the
      reminder job, or delete that part until Brian approves the reminder times (`eagreement_policy.reminders`)
- [ ] Check: `select * from cron.job where jobname like 'crc-eagreement%';`

## Part 23 — Booking e-Agreement: screens, rehearsal and go-live (after Part 22 / file 24)

Website: `/booking-agreement/<link>` (review, SMS-code sign-in, accept / decline / ask, advance details, "I have paid",
PDF) and **My bookings → Agreements**. Admin: **Inquiry → Booking e-Agreement** panel, **e-Agreements** page
(counts, latest, exceptions; admins: Policy and Wording), **Payment checks** (Finance), dashboard counts.

- [ ] SQL Editor → run `security/23_eagreement_functions.sql` **again** (Finance can now mark a refund as done), then
      `security/25_eagreement_screens.sql` (undo: `rollback/25_rollback_eagreement_screens.sql`)
- [ ] Run `security/verify.sql`: every **e-agreement** row PASS (policy values show INFO until Brian sets them)
- [ ] Push the website and the admin (vercel.json now routes `/booking-agreement/…` and sends no-referrer / noindex headers for it)
- [ ] Permissions page → tick the new abilities (existing logins don't get them by themselves):
      Buddhi — **Send e-Agreements**, **Request the advance** · Dinithi — **Verify payments (Finance)**
- [ ] Brian → e-Agreements → **Wording**: new version with the lawyer-approved text and acceptance statement → **Approve**
- [ ] Brian → e-Agreements → **Policy**: deadlines, turnaround buffer, advance rule, collection account, cancellation & refund
      text + version, reminder hours → Save (each change is kept on the record)
- [ ] Rehearse with a staff member's own phone as the customer: Inquiry → Send quotation → "Customer accepted" →
      Generate → Send by SMS → accept on the phone with the code → Request advance → pay a small amount → record it →
      a **different** person verifies it on Payment checks → Create the booking. Check My bookings → Agreements and the PDF.
- [ ] Turn on the reminder job in `eagreement-cron.sql` once the reminder hours are approved
- [ ] **Go-live**: e-Agreements → Policy → Go-live date. From then every new booking needs an accepted e-Agreement and a
      Finance-verified advance, or an approved exemption. Walk-ins: the customer accepts on their own phone at the counter;
      cash is recorded by one person and verified by another.
- [ ] Later, to take approvals away from the IT admin: mark Brian's login first —
      `update auth.users set raw_app_meta_data = raw_app_meta_data || '{"business_approver": true}' where email = '<Brian''s login e-mail>';`
      (he signs out and in), then tick "Only the Managing Director approves" in Policy

## Part 24 — Breakdown solution "Customer fixes it at a shop" (after Part 6 / file 06)

1. SQL Editor → run `26_customer_shop_repair.sql` (adds the solution kind and two columns; safe to re-run).
2. Push the admin app. On a breakdown → Solutions, the new card **Customer fixes it at a shop** appears.
3. Check once: open a test breakdown, add the solution, enter a shop bill and choose **Customer paid — take it off the final bill**.
   The booking shows a "Paid at a repair shop" line, the balance drops by that amount, Accounts shows no new money in,
   and no payment SMS is sent. Reversing the "Reimbursement" line on the breakdown puts the amount back on the bill.

## Part 25 — Team members can "Mark vehicle as ready" (after Part 7 / file 07 and Part 14 / file 16)

1. SQL Editor → run `27_ready_by_team.sql` (replaces one function; safe to re-run). If 07 is ever run again, run 27 again after it.
2. Push the admin app.
3. Permissions → Team → open the person (e.g. Dinithi) → Fleet → tick **Return cars to service** (it also ticks Breakdowns).
   They sign out and in once (or wait up to an hour) for it to apply.
4. Undo: run 07 again (rollback/27 says the same).

## Part 26 — Personal bookings (after Part 14 / file 16)

1. SQL Editor → run `28_personal_bookings.sql` (adds bookings.personal; only admins can change it; safe to re-run).
2. Push the admin app.
3. Open the booking (e.g. CRC-2026-QB0U) as an admin → **Personal** button → confirm. It gets a violet "Personal" badge and banner.
   It stays on the calendar with its own payment log, but leaves Company accounts, the dashboards' revenue, Commissions,
   Owner payouts and Credit. "Make it a company booking" on the banner puts it back.
4. Undo: rollback/28 (personal bookings count as company money again — check them first).

## Part 27 — The commission agreed with each owner (after Part 14 / file 16 and file 21)

1. SQL Editor → run `29_owner_share_terms.sql` (adds vehicles.owner_share; safe to re-run). It also fixes Finance not being
   able to save "How the owner is paid" without "Edit vehicle details" (the same fix is now in 16).
2. Push the admin app.
3. Vehicles → Edit a car → **How the owner is paid** → Share of each rental → **Commission agreed with this owner**
   (e.g. 15%, at least Rs 1,000 a day). Leave "Company default" where there's no special agreement.
4. New bookings on that car start with it; at **Complete rental**, option 1 is "Owner's agreed rate".
5. Undo: rollback/29 (cars go back to the company default; bookings keep what's saved on them).

## Part 28 — Owners don't get the company's customers (after Part 1 / file 01)

1. SQL Editor → run `30_owner_entered_bookings.sql` (adds bookings.entered_by_owner; safe to re-run).
2. Push the admin app.
3. Check with an owner login: bookings on their car show the customer as first name + initials ("Dushmantha N."),
   no phone, e-mail, NIC, documents or history; no Customers / Inquiries / Messages pages; only alerts addressed to them.
   Bookings the owner entered themselves, or referred, still show in full.
4. Undo: rollback/30 (then only the bookings they referred stay in full).

## Part 29 — Owner privacy in the database (after Parts 26–28 / files 28, 30, and file 21)

1. SQL Editor → run `31_owner_privacy.sql` (safe to re-run). If 01 is ever run again, run 31 again after it.
2. Push the admin app (it loads an owner's other bookings from `owner_bookings()` and saves their changes through
   `owner_update_booking()`; before 31 is run it still works the old way).
3. Run `verify.sql` — all PASS.
4. Check with an owner login: bookings show "First N." with no phone; a handover on their car still saves;
   a fixed-amount car shows no amounts; the Commissions page has no lines for fixed-amount bookings.
5. Undo: rollback/31, then run 01 again (puts back its inquiry rule for owners).

## Part 30 — Owner portal switch: full view or payouts only (after Part 29 / file 31)

1. SQL Editor → run `32_owner_amounts_switch.sql` (safe to re-run). If 31 is ever run again, run 32 again after it.
2. Push the admin app. The switch is in **Settings → Messaging & security → Show bookings and rental amounts to owners**
   (admin only). It starts **on** — nothing changes for owners until you turn it off.
3. Run `verify.sql` — all PASS.
4. Turn it off, then check with an owner login: the menu shows only Vehicles, Alerts, My payouts and Settings;
   Bookings / Handovers / Dashboard links take them to My payouts; My payouts shows Your Earnings, Pending Payout,
   the monthly statements and the pending list — no rents, bills, revenue or rent history.
5. Undo: run 31 again, then rollback/32.

## Part 31 — Employee notifications on phones and computers (after Part 14 / file 16)

Each employee gets a notification on their phone / computer (Chrome, Edge, Firefox, Android; iPhone from the Home Screen
icon) and in their bell — only the kinds for their job, never for something they did themselves.

1. Make the push keys once (any computer with Node): `npx web-push generate-vapid-keys` — it prints a Public Key and a
   Private Key. Keep the private key secret (never in git or the app).
2. Supabase → set the secrets: `supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:<company e-mail>`
   (CRON_SECRET is already set for the SMS reminders.)
3. SQL Editor → run `45_staff_alerts.sql` (safe to re-run).
4. Deploy the functions: `supabase functions deploy staff-alerts --no-verify-jwt` and `supabase functions deploy staff-users --no-verify-jwt`.
5. SQL Editor → run the SCHEDULE part at the bottom of 45 (take the `--` off those lines, put in your project ref and
   CRON_SECRET). It runs every minute; the timed checks every 5 minutes.
6. Push the admin app.
7. Each employee: **Notifications** page → **Turn on for this device** → allow → **Send a test**. Do it on each phone and
   computer they use. iPhone: Safari → Share → **Add to Home Screen**, open the admin from that icon, then turn it on there.
   **What I get** lists the kinds; each person can switch any off (or on).
8. Check: one person changes a booking's dates → the others with that job get "Dates changed · CRC-…" within seconds;
   the person who changed it gets nothing.
9. Undo: rollback/45 (the old SMS reminders keep working).
