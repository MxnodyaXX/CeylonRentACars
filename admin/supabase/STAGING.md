# The test copy (staging)

A **free** Supabase project holding a safe copy of the live database. Try every new SQL file and every
bigger change there first; only when it works do you run it on the live project.

## Make it (once, about 20 minutes, free)

1. Make a local backup: [BACKUP.md](BACKUP.md) → *Make a backup*.
2. Make a free project and import the backup with `-TestCopy`: [BACKUP.md](BACKUP.md) → *A free test copy*.
   The import:
   - never brings the scheduled jobs (in a copy they would still call the **live** SMS functions,
     so real customers would get every reminder twice),
   - replaces customers', owners' and drivers' names, phones, NIC and emails with made-up ones,
   - empties the SMS / WhatsApp history and the change log,
   - marks the database as the test copy.
3. *(Only if you made the copy another way, e.g. Supabase's paid "Restore to new project":* run
   [`staging/after-restore.sql`](staging/after-restore.sql) in **that** project's SQL Editor, after
   changing `'LIVE?'` to `'TEST COPY'`. Run in the live project by mistake, it stops and changes nothing.)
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
  messages fail with an error there, which is expected) and only made-up phone numbers.
- **Photos and documents** (Storage) are not copied; they show as missing in the copy.
- A free project pauses after a week without use: click *Restore* in Supabase (free).
- To refresh it: delete the test project, make a new one, import the newest backup again
  (the URL and key change, so update `.env.staging.local`).

If `npm run dev:test-copy` says *"No admin/.env.staging.local"*, step 5 isn't done. It refuses to
start rather than open the live database by mistake.
