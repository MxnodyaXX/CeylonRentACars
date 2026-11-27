# Backups on your own computer

Supabase already keeps a backup every night (Database → Backups, last 7 days). These scripts add
**your own copy**, kept on your computer, that can be imported into **any** Supabase project, even
if the live project were lost, or to make a free test copy.

## One-time setup (10 minutes)

1. **PostgreSQL 17 command-line tools.** Download the Windows installer:
   https://www.enterprisedb.com/downloads/postgres-postgresql-downloads → version **17**, Windows x86-64.
   In the installer, on *Select Components*, tick **only "Command Line Tools"** (untick the server,
   pgAdmin and Stack Builder). Nothing runs in the background.
2. **The database password.** Supabase → Project Settings → Database. If you never saved it,
   click *Reset database password* there and save the new one in your password manager.
   (The admin and the Edge Functions don't use it, so resetting breaks nothing.)

## Make a backup (2 minutes): weekly, and before running any new SQL file

```powershell
cd C:\WebProjects\CeylonRentACars\admin
powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1
```

It asks for the password, then saves `Documents\CRAC-backups\crac-<date>-<time>\` and ends with
*"Done: … (N bookings)"*. **Copy that folder to a second place**: a private Google Drive folder or a
USB stick. It holds customers' personal details: never in the project folder, GitHub or a chat.

What's in it: the tables, functions and security rules · every record · all logins (staff, owners,
customer portal) · the file buckets and their rules · the scheduled jobs · a count of records per table.
**Not** in it: the uploaded photos and documents themselves (Storage), the Edge Functions and their secrets.

## Import a backup (restore)

Only ever into an **empty** project: the script refuses a project that already has the app's
tables, so it can't write over the live data. You also type the project's ID to confirm.

1. Make the project: **supabase.com → New project** (for a test copy: in a *free* organization,
   see below). Save its database password.
2. Its connection string: the new project → **Connect → Session pooler** → copy.
3. Run it:
   ```powershell
   cd C:\WebProjects\CeylonRentACars\admin
   powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -Backup "$HOME\Documents\CRAC-backups\crac-2026-11-27-1430"
   ```
   Paste the connection string, the password, type the project ID. It finishes with
   *"Every table has the same number of records as the backup."*

### After an import: only if this project is to BECOME the live system (disaster)

- **Edge Functions:** `npx supabase link --project-ref <new-id>`, then deploy every function
  (`npx supabase functions deploy <name>` for each folder in `supabase/functions`) and set their
  secrets again (`npx supabase secrets set …`, the same values as before: Text.lk key, CRON_SECRET, …).
- **Scheduled jobs:** run `cron-jobs.sql` from the backup in the SQL Editor, after changing the
  project ID in the URLs to the new one.
- **Auth settings** (Authentication → Sign In / Providers): sign-ups off, phone login on: as in
  `security/DEPLOY-CHECKLIST.md` steps 1 and Part 3.
- **The apps:** in Vercel, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` of the admin and the
  website to the new project (Project Settings → API), then redeploy.
- **Uploaded files** aren't in the backup: they're lost with the old project unless you also kept them.

## A free test copy

Supabase gives every account **2 free projects** in a free organization: no $10.

1. supabase.com → your name (top left) → **New organization** → plan **Free** → in it,
   **New project** `CRAC test copy`.
2. Import your latest backup into it **with `-TestCopy`**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -Backup "<backup folder>" -TestCopy
   ```
   `-TestCopy` also replaces names, phones, NIC and emails with made-up ones and marks it as the
   TEST COPY (see `staging/after-restore.sql`). The scheduled jobs are never imported, so nothing
   can send an SMS.
3. Point the admin at it: [STAGING.md](STAGING.md) steps 4–5, then `npm run dev:test-copy`.

A free project pauses after a week without use: open it in Supabase and click *Restore* (free).
To refresh it with newer data: delete it, make a new one, import the newest backup again.
