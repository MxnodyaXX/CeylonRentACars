<#
  Import a backup made by backup-db.ps1 into an EMPTY Supabase project
  (a new project after a disaster, or a free project used as the test copy):
      cd C:\WebProjects\CeylonRentACars\admin
      powershell -ExecutionPolicy Bypass -File scripts\restore-db.ps1 -Backup "$HOME\Documents\CRAC-backups\crac-2026-11-27-1430"

  It asks for the target project's connection string (Supabase -> the target project -> Connect ->
  "Session pooler") and its database password, then makes you type the project's ID to confirm.
  It refuses a project that already has the app's tables, so it can never write over live data.
  Afterwards it compares every table's record count with the backup's manifest.

  Not done by the import (see supabase/BACKUP.md -> After an import):
    the scheduled jobs (cron-jobs.sql), the Edge Functions and their secrets, the uploaded files.
#>
param(
  [Parameter(Mandatory = $true)][string]$Backup,
  [switch]$TestCopy   # also run staging/after-restore.sql: made-up personal details, marked TEST COPY
)
$ErrorActionPreference = 'Stop'

function Find-PgTool([string]$name) {
  $cands = @()
  $onPath = Get-Command $name -ErrorAction SilentlyContinue
  if ($onPath) { $cands += $onPath.Source }
  $cands += Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -Filter "$name.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object FullName
  foreach ($c in $cands) { $v = & $c --version; if ($v -match '(\d+)\.' -and [int]$Matches[1] -ge 17) { return $c } }
  throw "$name 17 (or newer) not found. Install the PostgreSQL 17 command-line tools - see admin/supabase/BACKUP.md."
}

foreach ($f in 'schema.sql', 'data.sql', 'logins.sql', 'storage-rules.sql', 'manifest.txt') {
  if (-not (Test-Path (Join-Path $Backup $f))) { throw "$f is missing in $Backup - is this a backup folder from backup-db.ps1?" }
}
$psql = Find-PgTool 'psql'

$url = (Read-Host 'Target project connection string (Connect -> Session pooler; [YOUR-PASSWORD] is fine)').Trim() -replace '//([^:@/]+):[^@]*@', '//$1@'
if ($url -notmatch '^postgresql://postgres\.([a-z0-9]+)@[^/]+/postgres') { throw 'That does not look like a Supabase session pooler connection string (postgresql://postgres.<project-id>@...pooler.supabase.com:5432/postgres).' }
$ref = $Matches[1]

$here = Split-Path -Parent $PSScriptRoot
$liveFile = Join-Path $here 'supabase\.temp\project-ref'
$live = if (Test-Path $liveFile) { (Get-Content $liveFile -Raw).Trim() } else { '' }
if ($ref -eq $live) { Write-Host "WARNING: $ref is the project this admin is linked to (the LIVE one)." -ForegroundColor Red }

$sec = Read-Host "Database password of project $ref" -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$env:PGSSLMODE = 'require'

try {
  $has = & $psql $url -X -q -A -t -c "select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('bookings', 'vehicles', 'owners')"
  if ($LASTEXITCODE) { throw 'Could not connect - check the connection string and the password.' }
  if ([int]$has -gt 0) { throw "Project $ref already has the app's tables. The import only goes into an EMPTY project, so nothing is ever written over. Nothing was changed." }

  $typed = Read-Host "Type the project ID ($ref) to import $(Split-Path $Backup -Leaf) into it"
  if ($typed.Trim() -ne $ref) { throw 'Not confirmed - nothing was changed.' }

  # $strict = stop at the first error (records, logins); otherwise go on and list what didn't apply
  $run = {
    param([string]$label, [string]$file, [bool]$records, [bool]$strict)
    Write-Host "  $label..."
    # records go in without their triggers (no change-log entries, no guards) - they are already consistent
    $pre = if ($records) { 'set session_replication_role = replica;' } else { 'select 1;' }
    $errs = & $psql $url -X -q -v "ON_ERROR_STOP=$([int]$strict)" -c $pre -f $file 2>&1 | Where-Object { "$_" -match 'ERROR' }
    $code = $LASTEXITCODE
    if ($strict -and $code) {
      $errs | ForEach-Object { Write-Host "    $_" -ForegroundColor Red }
      throw "$label failed. The project may be half-imported: delete it, make a new one and run this again."
    }
    if ($errs) { Write-Host "    $(@($errs).Count) line(s) did not apply:" -ForegroundColor Yellow; $errs | Select-Object -First 15 | ForEach-Object { Write-Host "    $_" } }
  }

  Write-Host "Importing into $ref" -ForegroundColor Cyan
  & $psql $url -X -q -v ON_ERROR_STOP=1 -c "create extension if not exists btree_gist with schema extensions; create extension if not exists pg_net with schema extensions;" | Out-Null
  if ($LASTEXITCODE) { throw 'Setting up the extensions failed.' }
  & $run 'structure and security rules' (Join-Path $Backup 'schema.sql') $false $false
  & $run 'logins' (Join-Path $Backup 'logins.sql') $true $true
  & $run 'records' (Join-Path $Backup 'data.sql') $true $true
  & $run 'file buckets and rules' (Join-Path $Backup 'storage-rules.sql') $false $false
  & $psql $url -X -q -c "notify pgrst, 'reload schema';" | Out-Null

  if ($TestCopy) {
    $clean = (Get-Content (Join-Path $here 'supabase\staging\after-restore.sql') -Raw) -replace "confirmed text := 'LIVE\?';", "confirmed text := 'TEST COPY';"
    $tmp = Join-Path $env:TEMP "crac-after-restore-$ref.sql"
    Set-Content -Encoding utf8 $tmp $clean
    & $run 'making it the TEST COPY (made-up personal details)' $tmp $false $true
    Remove-Item $tmp
  }

  Write-Host '  checking record counts against the backup...'
  $now = & $psql $url -X -q -A -t -F ' ' -c @"
select n.nspname || '.' || c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and (n.nspname in ('public', 'private', 'esign') or (n.nspname, c.relname) in (('auth', 'users'), ('auth', 'identities'), ('storage', 'buckets')))
"@
  $have = @{}; foreach ($l in $now) { $p = $l -split ' '; if ($p.Count -eq 2) { $have[$p[0]] = $p[1] } }
  $diff = @()
  foreach ($l in Get-Content (Join-Path $Backup 'manifest.txt')) {
    $p = $l -split ' '
    if ($p.Count -eq 2 -and $p[0] -match '^\w+\.\w+$') {
      $expect = $p[1]; $got = $have[$p[0]]
      # a test copy empties its logs on purpose
      if ($TestCopy -and $p[0] -match '\.(sms_log|whatsapp_messages|whatsapp_chats|change_log|app_errors)$') { continue }
      if ($got -ne $expect -and -not ($p[0] -eq 'public.app_settings' -and $TestCopy)) { $diff += "  $($p[0]): backup $expect, now $got" }
    }
  }
  if ($diff.Count) { Write-Host 'Record counts that differ:' -ForegroundColor Yellow; $diff | ForEach-Object { Write-Host $_ } }
  else { Write-Host 'Every table has the same number of records as the backup.' -ForegroundColor Green }
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
Write-Host ''
Write-Host "Imported into $ref. Next: supabase/BACKUP.md -> 'After an import'." -ForegroundColor Green
