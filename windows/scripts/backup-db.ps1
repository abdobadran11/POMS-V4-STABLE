# Full PostgreSQL dump of the POMS database into data\db-backups, checked right after it is written.
# It NEVER deletes a backup. What happens to older dumps is decided by config\backup-policy.json (default: keep everything), see backup-policy.ps1.

. "$PSScriptRoot\common.ps1"
. "$PSScriptRoot\backup-policy.ps1"

$envValues = Read-PomsEnv
New-Item -ItemType Directory -Force -Path $PomsBackups | Out-Null
New-Item -ItemType Directory -Force -Path $PomsLogs | Out-Null
$log = Join-Path $PomsLogs 'backup.log'
$target = Join-Path $PomsBackups ("poms-{0:yyyyMMdd-HHmmss}.dump" -f (Get-Date))

$env:PGPASSWORD = $envValues['SQL_PASSWORD']
try {
    Invoke-Native (Join-Path $PgBin 'pg_dump.exe') @(
        '-w', '-h', $envValues['SQL_HOST'], '-p', $envValues['SQL_PORT'], '-U', $envValues['SQL_USER'],
        '-d', $envValues['SQL_DB_NAME'], '-Fc', '-f', $target)
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
}
Write-Host "Database backup saved: $target"

# The dump must be readable by pg_restore (table of contents). A failed check keeps the file and fails the task, so the manager sees it.
$toc = Get-NativeOutput (Join-Path $PgBin 'pg_restore.exe') @('--list', $target)
if ($LASTEXITCODE -ne 0 -or -not $toc) {
    Write-BackupLog $log "ERROR: $target was written but pg_restore cannot read it. The file is kept; check the disk and run the backup again."
    exit 3
}
Write-BackupLog $log ("backup ok: {0} ({1:N0} bytes)" -f (Split-Path $target -Leaf), (Get-Item -LiteralPath $target).Length)

$policy = Get-BackupPolicy $PomsConfig
$res = Invoke-BackupPolicy -BackupDir $PomsBackups -Policy $policy -LogFile $log
if ($res.errors -gt 0) { exit 4 }
