# POMS V4 control panel (opened from the Start Menu shortcut, runs elevated).
. "$PSScriptRoot\common.ps1"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process powershell.exe -Verb RunAs -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""
    exit 0
}

function Show-Status {
    $envValues = Read-PomsEnv
    $port = $envValues['PORT']
    Write-Host ''
    foreach ($name in @($PgServiceName, $AppServiceName, $TunnelServiceName)) {
        $svc = Get-ServiceSafe $name
        $state = if ($svc) { $svc.Status } else { 'Not installed' }
        Write-Host ("  {0,-16} {1}" -f $name, $state)
    }
    Write-Host ''
    Write-Host "  This computer : http://localhost:$port"
    if ($envValues['HOST'] -eq '0.0.0.0') {
        foreach ($ip in Get-LanAddresses) { Write-Host "  Office network: http://${ip}:$port" }
    }
    & (Join-Path $PSScriptRoot 'online.ps1') -Status | ForEach-Object { Write-Host "  $_" }
}

while ($true) {
    Clear-Host
    Write-Host '==============================================' -ForegroundColor Cyan
    Write-Host '   POMS V4 - Control Panel'                      -ForegroundColor Cyan
    Write-Host '==============================================' -ForegroundColor Cyan
    Show-Status
    Write-Host ''
    Write-Host '  1) Open POMS in the browser'
    Write-Host '  2) Restart POMS'
    Write-Host '  3) Stop POMS'
    Write-Host '  4) Start POMS'
    Write-Host '  5) Back up the database now'
    Write-Host '  6) Internet access: temporary link (no account)'
    Write-Host '  7) Internet access: permanent link (Cloudflare token)'
    Write-Host '  8) Internet access: turn OFF'
    Write-Host '  9) Open logs folder'
    Write-Host '  R) Reset administrator password (emergency)'
    Write-Host '  C) Connection addresses + QR codes for staff devices'
    Write-Host '  0) Exit'
    $choice = Read-Host 'Choose'
    try {
        switch ($choice) {
            '1' { Start-Process "http://localhost:$((Read-PomsEnv)['PORT'])" }
            '2' { Restart-Service $PgServiceName -Force; Start-Service $AppServiceName; if (Get-ServiceSafe $TunnelServiceName) { Start-Service $TunnelServiceName } }
            '3' { Stop-ServiceSafe $TunnelServiceName; Stop-ServiceSafe $AppServiceName }
            '4' { Start-Service $PgServiceName; Start-Service $AppServiceName; if (Get-ServiceSafe $TunnelServiceName) { Start-Service $TunnelServiceName } }
            '5' { & (Join-Path $PSScriptRoot 'backup-db.ps1') }
            '6' { & (Join-Path $PSScriptRoot 'online.ps1') -Quick }
            '7' {
                $token = Read-Host 'Paste the Cloudflare tunnel token'
                $url = Read-Host 'Public address (e.g. https://poms.example.com)'
                & (Join-Path $PSScriptRoot 'online.ps1') -Token $token -PublicUrl $url
            }
            '8' { & (Join-Path $PSScriptRoot 'online.ps1') -Disable }
            '9' { Start-Process explorer.exe $PomsLogs }
            { $_ -in 'C', 'c' } {
                $cfg = Read-PomsEnv
                $page = Join-Path $PomsRoot 'connection-info.html'
                & $NodeExe (Join-Path $PomsApp 'server\lan-info.js') $cfg['PORT'] $page $(if ($cfg['HOST'] -eq '0.0.0.0') { 'lan' } else { 'local' })
                Start-Process $page
            }
            { $_ -in 'R', 'r' } {
                Write-Host ''
                Write-Host 'This creates a temporary password for a system administrator account.' -ForegroundColor Yellow
                $user = Read-Host 'Administrator username (leave empty if there is only one administrator)'
                $env:DOTENV_CONFIG_PATH = $PomsEnvFile
                $resetArgs = @((Join-Path $PomsApp 'server\reset-admin-password.js'))
                if ($user.Trim()) { $resetArgs += $user.Trim() }
                Push-Location $PomsApp
                try { & $NodeExe @resetArgs } finally { Pop-Location }
            }
            '0' { exit 0 }
        }
    } catch {
        Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
    }
    Read-Host 'Press Enter to continue' | Out-Null
}
