# Test aid for the rc.2 update test (NOT part of the installer). Takes a "fingerprint" of the data of a POMS TEST installation so that you can prove,
# before and after an update / reinstall, that nothing was lost or changed: row counts + a hash of every row of the main tables + a SHA-256 of every archive file.
# It only READS. It never prints passwords. Run as Administrator on the TEST machine, with the POMS services running:
#   powershell -ExecutionPolicy Bypass -File data-fingerprint.ps1 -Out D:\fp-before.txt
#   ... update ...
#   powershell -ExecutionPolicy Bypass -File data-fingerprint.ps1 -Out D:\fp-after.txt
#   Compare-Object (Get-Content D:\fp-before.txt) (Get-Content D:\fp-after.txt)      # prints nothing = identical
# Expected differences after an update: the "version" line, and the "setting update.repo" line when rc.1 pointed at the old repository (migration 0012 moves it).
param([Parameter(Mandatory = $true)][string]$Out)

. 'C:\POMS\scripts\common.ps1'
$e = Read-PomsEnv
$psql = Join-Path $PgBin 'psql.exe'
$lines = New-Object System.Collections.Generic.List[string]

try { $v = Get-Content -LiteralPath (Join-Path $PomsApp 'version.json') -Raw | ConvertFrom-Json; $lines.Add("version $($v.version)") } catch { $lines.Add('version unknown') }

$env:PGPASSWORD = $e['SQL_PASSWORD']
try {
    # employees: count only (a login changes last-login fields, so a row hash would differ after you sign in)
    $sql = @"
select 'employees count', count(*)::text from employees
union all select 'citizens count', count(*)::text from citizens
union all select 'citizens hash', md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from citizens t
union all select 'requests count', count(*)::text from requests
union all select 'requests hash', md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from requests t
union all select 'ministries count', count(*)::text from ministries
union all select 'ministries hash', md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from ministries t
union all select 'archive documents count', count(*)::text from dms_documents
union all select 'archive documents hash', md5(coalesce(string_agg(t::text, '|' order by t::text), '')) from dms_documents t
union all select 'trash count', count(*)::text from trash_items
union all select 'setting update.repo', coalesce((select value->>'repo' from sys_settings where key = 'update'), '(none)')
"@
    $rows = & $psql -w -h $e['SQL_HOST'] -p $e['SQL_PORT'] -U $e['SQL_USER'] -d $e['SQL_DB_NAME'] -At -F ' = ' -c $sql
    if ($LASTEXITCODE -ne 0) { throw 'psql failed: are the POMS services running?' }
    foreach ($r in $rows) { $lines.Add([string]$r) }
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
}

# archive / attachment files: SHA-256 of each, by relative path
$root = $PomsOffice
if (Test-Path -LiteralPath $root) {
    foreach ($f in (Get-ChildItem -LiteralPath $root -Recurse -File -Force | Sort-Object FullName)) {
        $rel = $f.FullName.Substring($root.Length).TrimStart('\')
        $lines.Add(('file {0} {1}' -f (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLower(), $rel))
    }
}
# backups already taken: names and sizes (the update must never remove one)
if (Test-Path -LiteralPath $PomsBackups) {
    foreach ($f in (Get-ChildItem -LiteralPath $PomsBackups -Recurse -File -Filter *.dump | Sort-Object FullName)) { $lines.Add(('backup {0} {1}' -f $f.Length, $f.Name)) }
}
[IO.File]::WriteAllLines($Out, $lines)
Write-Host "Fingerprint written: $Out ($($lines.Count) lines). Contains hashes and counts only, no personal data."
