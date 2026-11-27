<#
  Back up the LIVE database to this computer - run any time:
      cd C:\WebProjects\CeylonRentACars\admin
      powershell -ExecutionPolicy Bypass -File scripts\backup-db.ps1

  It saves a folder like  Documents\CRAC-backups\crac-2026-11-27-1430\  with:
    schema.sql            the tables, functions, security rules (public, private, esign)
    data.sql              every record in them
    logins.sql            staff, owner and customer-portal logins (Supabase auth)
    storage-rules.sql     the buckets and the rules for uploaded files
    cron-jobs.sql         the scheduled jobs (NOT switched on by the import - see RESTORE in supabase/BACKUP.md)
    manifest.txt          how many records each table had - the import checks against it
  Uploaded photos / documents themselves are NOT in it (they live in Storage, not the database).

  The files hold customers' personal details: keep the folder private (your computer + a private
  Google Drive / USB copy). Never put it in the project folder or on GitHub.

  Needs: PostgreSQL 17 command-line tools (see supabase/BACKUP.md), and the database password
  (Supabase -> Project Settings -> Database). The password is asked each time and never saved.
#>
param(
  [string]$OutRoot = (Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'CRAC-backups')
)
$ErrorActionPreference = 'Stop'

function Find-PgTool([string]$name) {
  $cands = @()
  $onPath = Get-Command $name -ErrorAction SilentlyContinue
  if ($onPath) { $cands += $onPath.Source }
  $cands += Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -Filter "$name.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | ForEach-Object FullName
  foreach ($c in $cands) {
    $v = & $c --version
    if ($v -match '(\d+)\.' -and [int]$Matches[1] -ge 17) { return $c }
  }
  throw "$name 17 (or newer) not found. Install the PostgreSQL 17 command-line tools - see admin/supabase/BACKUP.md."
}

# the live project's connection (user + host, no password) - written by `npx supabase link`
$here = Split-Path -Parent $PSScriptRoot
$poolerFile = Join-Path $here 'supabase\.temp\pooler-url'
if (-not (Test-Path $poolerFile)) { throw "No supabase\.temp\pooler-url - run 'npx supabase link' in the admin folder first." }
$url = (Get-Content $poolerFile -Raw).Trim() -replace '//([^:@/]+):[^@]*@', '//$1@'
if ($url -notmatch '^postgresql://[^@]+@[^/]+/postgres') { throw "Unexpected connection in $poolerFile" }

$pgDump = Find-PgTool 'pg_dump'
$psql = Find-PgTool 'psql'

$pw = $env:SUPABASE_DB_PASSWORD
if (-not $pw) {
  $sec = Read-Host 'Live database password (Supabase -> Project Settings -> Database)' -AsSecureString
  $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
$env:PGPASSWORD = $pw
$env:PGSSLMODE = 'require'

$stamp = Get-Date -Format 'yyyy-MM-dd-HHmm'
$out = Join-Path $OutRoot "crac-$stamp"
New-Item -ItemType Directory -Force -Path $out | Out-Null
Write-Host "Backing up to $out" -ForegroundColor Cyan

try {
  $schemas = @('-n', 'public', '-n', 'private', '-n', 'esign')
  Write-Host '  1/6 structure and security rules...'
  & $pgDump $url --schema-only --no-owner @schemas -f (Join-Path $out 'schema.sql')
  if ($LASTEXITCODE) { throw 'pg_dump (structure) failed' }
  # lines a new Supabase project already has / doesn't allow (as in Supabase's own migration guide)
  $schemaFile = Join-Path $out 'schema.sql'
  (Get-Content $schemaFile) | Where-Object {
    $_ -notmatch '^CREATE SCHEMA "?public"?;' -and $_ -notmatch '^ALTER DEFAULT PRIVILEGES FOR ROLE "?supabase_admin' -and $_ -notmatch '^COMMENT ON SCHEMA "?public"? '
  } | Set-Content -Encoding utf8 $schemaFile

  Write-Host '  2/6 records...'
  & $pgDump $url --data-only --no-owner @schemas -f (Join-Path $out 'data.sql')
  if ($LASTEXITCODE) { throw 'pg_dump (records) failed' }

  Write-Host '  3/6 logins...'
  & $pgDump $url --data-only --no-owner -t auth.users -t auth.identities -f (Join-Path $out 'logins.sql')
  if ($LASTEXITCODE) { throw 'pg_dump (logins) failed' }

  Write-Host '  4/6 file buckets and their rules...'
  & $pgDump $url --data-only --no-owner -t storage.buckets -f (Join-Path $out 'storage-buckets.sql')
  if ($LASTEXITCODE) { throw 'pg_dump (buckets) failed' }
  $rules = & $psql $url -X -q -A -t -v ON_ERROR_STOP=1 -c @"
select format('drop policy if exists %I on storage.objects; create policy %I on storage.objects as %s for %s to %s%s%s;',
  policyname, policyname, permissive, cmd, array_to_string(roles, ', '),
  case when qual is not null then ' using (' || qual || ')' else '' end,
  case when with_check is not null then ' with check (' || with_check || ')' else '' end)
from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;
"@
  if ($LASTEXITCODE) { throw 'reading the file rules failed' }
  (@(Get-Content (Join-Path $out 'storage-buckets.sql')) + '' + '-- rules for uploaded files' + $rules) | Set-Content -Encoding utf8 (Join-Path $out 'storage-rules.sql')
  Remove-Item (Join-Path $out 'storage-buckets.sql')

  Write-Host '  5/6 scheduled jobs...'
  $jobs = & $psql $url -X -q -A -t -c "select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command) from cron.job order by jobname;" 2>$null
  (@('-- The scheduled jobs (SMS reminders, e-Agreement). NOT run by the import: switch them on by hand,',
     '-- and ONLY on the project that is the live system - a copy running them sends every SMS twice.') + $jobs) |
    Set-Content -Encoding utf8 (Join-Path $out 'cron-jobs.sql')

  Write-Host '  6/6 record counts...'
  $counts = & $psql $url -X -q -A -t -F ' ' -v ON_ERROR_STOP=1 -c @"
select n.nspname || '.' || c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and (n.nspname in ('public', 'private', 'esign') or (n.nspname, c.relname) in (('auth', 'users'), ('auth', 'identities'), ('storage', 'buckets')))
order by 1;
"@
  if ($LASTEXITCODE) { throw 'counting records failed' }
  (@("Ceylon Rent a Cars database backup", "Taken: $(Get-Date -Format 'yyyy-MM-dd HH:mm')", "From: $($url -replace '//[^@]+@', '//')", '', 'table records') + $counts) |
    Set-Content -Encoding utf8 (Join-Path $out 'manifest.txt')
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

$size = '{0:N1} MB' -f ((Get-ChildItem $out | Measure-Object Length -Sum).Sum / 1MB)
$bk = ($counts | Where-Object { $_ -like 'public.bookings *' }) -replace 'public.bookings ', ''
Write-Host ''
Write-Host "Done: $out ($size, $bk bookings)" -ForegroundColor Green
Write-Host 'Keep a second copy somewhere else (private Google Drive folder or a USB stick).'
