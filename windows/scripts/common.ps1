# Shared helpers for the POMS V4 Windows scripts. Dot-source this file: . "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Stop'

$PomsRoot      = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$PomsApp       = Join-Path $PomsRoot 'app'
$PomsConfig    = Join-Path $PomsRoot 'config'
$PomsEnvFile   = Join-Path $PomsConfig 'poms.env'
# Data (database, archive, attachments, backups) can live outside the program folder; its path is fixed at
# first install in config\data-dir.txt so updates and reinstalls always find the same data.
$PomsDataDirFile = Join-Path $PomsConfig 'data-dir.txt'
$PomsData      = if (Test-Path -LiteralPath $PomsDataDirFile) { (Get-Content -LiteralPath $PomsDataDirFile -Raw).Trim() } else { Join-Path $PomsRoot 'data' }
$PomsPgData    = Join-Path $PomsData 'pgdata'
$PomsOffice    = Join-Path $PomsData 'office'
$PomsBackups   = Join-Path $PomsData 'db-backups'
$PomsLogs      = Join-Path $PomsRoot 'logs'
$PomsServices  = Join-Path $PomsRoot 'services'
$PgBin         = Join-Path $PomsRoot 'runtime\pgsql\bin'
$NodeExe       = Join-Path $PomsRoot 'runtime\node\node.exe'
$CloudflaredExe = Join-Path $PomsRoot 'runtime\cloudflared\cloudflared.exe'

$PgServiceName     = 'POMS-PostgreSQL'
$AppServiceName    = 'POMS-App'
$TunnelServiceName = 'POMS-Tunnel'
$FirewallRuleName  = 'POMS V4 (LAN)'

function Write-Step([string]$Message) {
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Assert-Admin {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This script must be run as Administrator.'
    }
}

function New-RandomSecret([int]$Bytes = 32) {
    $buffer = New-Object byte[] $Bytes
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buffer)
    return -join ($buffer | ForEach-Object { $_.ToString('x2') })
}

function Read-PomsEnv {
    $values = [ordered]@{}
    if (Test-Path $PomsEnvFile) {
        foreach ($line in Get-Content -LiteralPath $PomsEnvFile -Encoding UTF8) {
            if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$') {
                $values[$Matches[1]] = $Matches[2].Trim()
            }
        }
    }
    return $values
}

function Write-PomsEnv($Values) {
    $lines = foreach ($key in $Values.Keys) { "$key=$($Values[$key])" }
    # UTF-8 without BOM so dotenv reads the first key correctly
    [IO.File]::WriteAllLines($PomsEnvFile, [string[]]$lines, (New-Object Text.UTF8Encoding($false)))
}

function Protect-Path([string]$Path) {
    # Only SYSTEM and Administrators may read secrets (env file, DB superuser password, tunnel token).
    # Inheritance flags are only valid on folders; on a file they leave an ACE that grants nothing.
    $flags = if (Test-Path -LiteralPath $Path -PathType Container) { '(OI)(CI)' } else { '' }
    Invoke-Native 'icacls.exe' @($Path, '/inheritance:r', '/grant:r', "*S-1-5-18:${flags}F", "*S-1-5-32-544:${flags}F") | Out-Null
}

function Get-ServiceSafe([string]$Name) {
    return Get-Service -Name $Name -ErrorAction SilentlyContinue
}

function Stop-ServiceSafe([string]$Name) {
    $svc = Get-ServiceSafe $Name
    if ($svc -and $svc.Status -ne 'Stopped') {
        Write-Host "Stopping $Name ..."
        Stop-Service -Name $Name -Force -ErrorAction SilentlyContinue
        $svc.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(60))
    }
}

function Invoke-Native([string]$Exe, [string[]]$Arguments) {
    # Windows PowerShell 5.1 turns native stderr into terminating errors when output is captured
    # (as it is under the NSIS installer), so judge success by the exit code only.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe @Arguments 2>&1 | ForEach-Object { Write-Host "$_" }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($code -ne 0) {
        throw "Command failed ($code): $Exe $($Arguments -join ' ')"
    }
}

function Get-NativeOutput([string]$Exe, [string[]]$Arguments) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $out = & $Exe @Arguments 2>$null
    } finally {
        $ErrorActionPreference = $previous
    }
    return (($out | Out-String).Trim())
}

function Wait-PomsHealthy([int]$Port, [int]$TimeoutSeconds = 90) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $res = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 5
            if ($res.status -eq 'ok') { return $true }
        } catch { Start-Sleep -Seconds 2 }
    }
    return $false
}

function Get-LanAddresses {
    Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
        Select-Object -ExpandProperty IPAddress
}
