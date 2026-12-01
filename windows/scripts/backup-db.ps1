# Full PostgreSQL dump of the POMS database into data\db-backups. Keeps the newest $Keep files.
param([int]$Keep = 30)

. "$PSScriptRoot\common.ps1"

$envValues = Read-PomsEnv
New-Item -ItemType Directory -Force -Path $PomsBackups | Out-Null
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

Get-ChildItem -LiteralPath $PomsBackups -Filter 'poms-*.dump' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $Keep |
    Remove-Item -Force
