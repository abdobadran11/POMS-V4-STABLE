# Removes POMS services, firewall rule and scheduled task. Data (data\ and config\) is kept unless -RemoveData.
param([switch]$RemoveData)

. "$PSScriptRoot\common.ps1"
Assert-Admin

foreach ($name in @($TunnelServiceName, $AppServiceName)) {
    if (Get-ServiceSafe $name) {
        Stop-ServiceSafe $name
        $exe = Join-Path $PomsServices ($(if ($name -eq $AppServiceName) { 'poms-app.exe' } else { 'poms-tunnel.exe' }))
        Get-NativeOutput $exe @('uninstall') | Out-Null
    }
}
if (Get-ServiceSafe $PgServiceName) {
    Stop-ServiceSafe $PgServiceName
    Get-NativeOutput (Join-Path $PgBin 'pg_ctl.exe') @('unregister', '-N', $PgServiceName) | Out-Null
}
Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Unregister-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -Confirm:$false -ErrorAction SilentlyContinue

if ($RemoveData) {
    Remove-Item -LiteralPath $PomsData, $PomsConfig -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host 'Services and data removed.'
} else {
    Write-Host "Services removed. Your data is kept in $PomsData"
}
