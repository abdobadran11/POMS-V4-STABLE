# POMS control panel (text menu): service status / start / stop / restart, backup now, open the Control Center, connection info.
. "$PSScriptRoot\common.ps1"
Assert-Admin
$envValues = Read-PomsEnv; $Port = [int]($envValues['PORT']); if (-not $Port) { $Port = 3000 }

function Show-Status {
    Write-Host ''; Write-Host '--- POMS services ---' -ForegroundColor Cyan
    foreach ($name in @($PgServiceName, $AppServiceName)) {
        $svc = Get-ServiceSafe $name; $state = if ($svc) { "$($svc.Status) (start: $($svc.StartType))" } else { 'not installed' }; Write-Host ("  {0,-18} {1}" -f $name, $state)
    }
    try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5; Write-Host "  Web server: OK (version $($h.version))" -ForegroundColor Green } catch { Write-Host '  Web server: NOT RESPONDING' -ForegroundColor Red }
    Write-Host "  Data folder: $PomsData"
}
function Open-App { $c = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($c) { Start-Process $c "--app=http://localhost:$Port/#system" } else { Write-Host 'Google Chrome is not installed (the official browser). Open http://localhost:' $Port '/#system manually.' -ForegroundColor Yellow } }
while ($true) {
    Show-Status
    Write-Host ''; Write-Host '1) Open the Control Center   2) Restart POMS   3) Stop POMS   4) Start POMS   5) Backup database now   6) Connection info   0) Exit'
    switch (Read-Host 'Choose') {
        '1' { Open-App }
        '2' { Stop-ServiceSafe $AppServiceName; Restart-Service $PgServiceName -Force; Start-Service $AppServiceName }
        '3' { Stop-ServiceSafe $AppServiceName }
        '4' { Start-Service $PgServiceName; Start-Service $AppServiceName }
        '5' { & (Join-Path $PSScriptRoot 'backup-db.ps1') }
        '6' { $f = Join-Path $PomsRoot 'connection-info.html'; if (Test-Path $f) { Start-Process $f } else { Write-Host 'Not available yet.' } }
        '0' { exit 0 }
        default { }
    }
}
