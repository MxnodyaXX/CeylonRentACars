# The test copy (staging)

A second Supabase project holding a **safe copy** of the live database. Try every new SQL file
and every bigger change there first; only when it works do you run it on the live project.

## Make it (once, about 20 minutes)

1. **Supabase → the live project → Database → Backups → "Restore to new project".**
   Pick the latest backup. Name the new project `CRAC test copy`, same region. (Pro: about $10 a month.)
2. Wait until the new project is ready. **Check the project name at the top of the screen** —
   from here on you work in the *test* project.
3. **Test project → SQL Editor**: open [`staging/after-restore.sql`](staging/after-restore.sql).
   On the line `confirmed text := 'LIVE?';` change `LIVE?` to `TEST COPY`, then **Run**.
   It ends with *"Done — this is now the TEST COPY"*. It:
   - removes the scheduled jobs (in a copy they would still call the **live** SMS functions — real
     customers would get every reminder twice),
   - replaces customers', owners' and drivers' names, phones, NIC and emails with made-up ones,
   - empties the SMS / WhatsApp history and the change log,
   - marks the database as the test copy.
   (Run in the live project by mistake, it stops at once and changes nothing.)
4. **Test project → Project Settings → API**: copy the *Project URL* and the *anon / publishable* key.
5. In `admin/`, copy `.env.staging.example` to **`.env.staging.local`** and paste the two values.
   (Never committed. The live keys stay in `.env.local`.)

## Use it

```powershell
cd C:\WebProjects\CeylonRentACars\admin
npm run dev:test-copy
```

Open the address it shows and sign in with your usual login. A **yellow "TEST COPY" bar** across
the top tells you it's the copy. No bar = you're on the live system.

- **New SQL file:** run it in the test project's SQL Editor first → check the admin with
  `npm run dev:test-copy` → then run the same file in the live project.
- **Nothing reaches real people:** the copy has no Edge Functions (SMS, WhatsApp, e-Agreement
  messages fail with an error there — that's expected) and only made-up phone numbers.
- **Photos and documents** (Storage) are not copied — they show as missing in the copy.
- The copy doesn't follow the live data. To refresh it: delete the test project and do
  steps 1–3 again (the URL and key change — update `.env.staging.local`).

If `npm run dev:test-copy` says *"No admin/.env.staging.local"*, step 5 isn't done — it refuses to
start rather than open the live database by mistake.
