# Restores a dump made by backup-db.ps1. REPLACES the current database contents.
param([Parameter(Mandatory = $true)][string]$DumpFile)

. "$PSScriptRoot\common.ps1"
Assert-Admin

if (-not (Test-Path -LiteralPath $DumpFile)) { throw "File not found: $DumpFile" }
$envValues = Read-PomsEnv

$answer = Read-Host "This will REPLACE all current POMS data with '$DumpFile'. Type YES to continue"
if ($answer -ne 'YES') { Write-Host 'Cancelled.'; exit 1 }

Write-Step 'Taking a safety backup of the current database first'
& (Join-Path $PSScriptRoot 'backup-db.ps1')

Stop-ServiceSafe $AppServiceName
$env:PGPASSWORD = $envValues['SQL_PASSWORD']
try {
    Write-Step 'Restoring'
    Invoke-Native (Join-Path $PgBin 'pg_restore.exe') @(
        '-w', '-h', $envValues['SQL_HOST'], '-p', $envValues['SQL_PORT'], '-U', $envValues['SQL_USER'],
        '-d', $envValues['SQL_DB_NAME'], '--clean', '--if-exists', '--no-owner', $DumpFile)
} finally {
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
    Start-Service $AppServiceName
}
Write-Host 'Restore complete.' -ForegroundColor Green
