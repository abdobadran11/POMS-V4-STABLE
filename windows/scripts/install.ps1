# POMS V4 - first install and upgrade. Safe to run again: existing data, secrets and settings are kept.
param(
    [int]$Port = 3000,
    [int]$PgPort = 5433,
    [switch]$NoLan,
    # Where the database, archive and attachments are stored (first install only; existing data is never moved).
    [string]$DataDir = ''
)
# First-run values come from the installer wizard through environment variables (never the command line): POMS_OFFICE_NAME, POMS_ADMIN_USER / POMS_ADMIN_PASS / POMS_ADMIN_NAME.

. "$PSScriptRoot\common.ps1"
Assert-Admin

New-Item -ItemType Directory -Force -Path $PomsConfig | Out-Null
$legacyData = Join-Path $PomsRoot 'data'
if ($DataDir -and -not (Test-Path -LiteralPath $PomsDataDirFile) -and -not (Test-Path (Join-Path $legacyData 'pgdata\PG_VERSION'))) {
    [IO.File]::WriteAllText($PomsDataDirFile, $DataDir.TrimEnd('\'), (New-Object Text.UTF8Encoding($false)))
    $PomsData = $DataDir.TrimEnd('\')
    $PomsPgData = Join-Path $PomsData 'pgdata'
    $PomsOffice = Join-Path $PomsData 'office'
    $PomsBackups = Join-Path $PomsData 'db-backups'
} elseif ($DataDir -and $DataDir.TrimEnd('\') -ne $PomsData) {
    Write-Host "Existing data folder kept: $PomsData"
}

New-Item -ItemType Directory -Force -Path $PomsConfig, $PomsData, $PomsOffice, $PomsBackups, $PomsLogs | Out-Null
Start-Transcript -Path (Join-Path $PomsLogs ("install-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))) -Append | Out-Null

try {
    # ------------------------------------------------------------------ VC++ runtime (needed by PostgreSQL)
    Write-Step 'Checking Microsoft Visual C++ runtime'
    if (-not (Test-Path "$env:WINDIR\System32\vcruntime140.dll") -or -not (Test-Path "$env:WINDIR\System32\vcruntime140_1.dll")) {
        $vcRedist = Join-Path $PomsRoot 'runtime\vc_redist.x64.exe'
        Write-Host 'Installing Visual C++ runtime ...'
        $proc = Start-Process -FilePath $vcRedist -ArgumentList '/install', '/quiet', '/norestart' -Wait -PassThru
        if ($proc.ExitCode -notin 0, 1638, 3010) { throw "Visual C++ runtime install failed (exit $($proc.ExitCode))." }
    } else {
        Write-Host 'Already installed.'
    }

    # ------------------------------------------------------------------ Configuration and secrets
    Write-Step 'Preparing configuration'
    $envValues = Read-PomsEnv
    $isNewConfig = $envValues.Count -eq 0
    $defaults = [ordered]@{
        PORT                  = "$Port"
        # The program listens on 127.0.0.1 only; LAN mode (Control Center / installer choice) opens listeners on PRIVATE addresses with a local HTTPS certificate.
        HOST                  = '127.0.0.1'
        POMS_ROOT             = $PomsRoot
        POMS_UPDATES_DIR      = (Join-Path $PomsData 'updates')
        NODE_ENV              = 'production'
        APP_URL               = "http://localhost:$Port"
        SESSION_SECRET        = (New-RandomSecret 48)
        BACKUP_ENCRYPTION_KEY = (New-RandomSecret 32)
        CORS_ALLOWED_ORIGINS  = ''
        FORCE_HTTPS           = 'false'
        SQL_HOST              = '127.0.0.1'
        SQL_PORT              = "$PgPort"
        SQL_USER              = 'poms_app'
        SQL_PASSWORD          = (New-RandomSecret 24)
        SQL_DB_NAME           = 'poms'
        OFFICE_STORAGE_DIR    = $PomsOffice
        # The first administrator can only be created from this machine (http://localhost).
        POMS_SETUP_LOCAL_ONLY = 'true'
    }
    foreach ($key in $defaults.Keys) {
        if (-not $envValues.Contains($key)) { $envValues[$key] = $defaults[$key] }
    }
    Write-PomsEnv $envValues
    $Port = [int]$envValues['PORT']
    $PgPort = [int]$envValues['SQL_PORT']

    $superPwFile = Join-Path $PomsConfig 'pg-superuser.txt'
    if (-not (Test-Path $superPwFile)) {
        [IO.File]::WriteAllText($superPwFile, (New-RandomSecret 24), (New-Object Text.UTF8Encoding($false)))
    }
    Protect-Path $PomsConfig
    Write-Host $(if ($isNewConfig) { "Created $PomsEnvFile" } else { "Kept existing $PomsEnvFile" })

    # ------------------------------------------------------------------ PostgreSQL cluster
    Write-Step 'Preparing PostgreSQL database'
    if (-not (Test-Path (Join-Path $PomsPgData 'PG_VERSION'))) {
        if ((Get-NetTCPConnection -LocalPort $PgPort -State Listen -ErrorAction SilentlyContinue)) {
            throw "Port $PgPort is already in use. Re-run with -PgPort <free port>."
        }
        Write-Host 'Creating a new database cluster ...'
        # initdb drops administrator rights when run elevated, so it cannot read the locked config folder;
        # hand it a short-lived copy of the password in the current user's temp folder instead.
        $tempPwFile = Join-Path $env:TEMP ("poms-pw-{0}.txt" -f [guid]::NewGuid())
        Copy-Item -LiteralPath $superPwFile -Destination $tempPwFile
        try {
            Invoke-Native (Join-Path $PgBin 'initdb.exe') @(
                '-D', $PomsPgData, '-U', 'postgres', "--pwfile=$tempPwFile",
                '-E', 'UTF8', '--locale=C', '--locale-provider=builtin', '--builtin-locale=C.UTF-8',
                '-A', 'scram-sha-256')
        } finally {
            Remove-Item -LiteralPath $tempPwFile -Force -ErrorAction SilentlyContinue
        }
        Add-Content -LiteralPath (Join-Path $PomsPgData 'postgresql.conf') -Encoding ASCII -Value @(
            '', '# POMS V4', "listen_addresses = '127.0.0.1'", "port = $PgPort",
            "log_destination = 'stderr'", 'logging_collector = on', "log_directory = 'log'", "log_filename = 'postgresql-%a.log'",
            'log_truncate_on_rotation = on', 'log_rotation_age = 1d', 'log_rotation_size = 20MB')
    } else {
        Write-Host 'Existing database cluster found; keeping it.'
    }
    # The PostgreSQL service runs as NETWORK SERVICE, which needs full control of the data folder.
    Invoke-Native 'icacls.exe' @($PomsPgData, '/grant', '*S-1-5-20:(OI)(CI)F', '/T', '/Q') | Out-Null

    if (-not (Get-ServiceSafe $PgServiceName)) {
        Invoke-Native (Join-Path $PgBin 'pg_ctl.exe') @(
            'register', '-N', $PgServiceName, '-U', 'NT AUTHORITY\NetworkService',
            '-D', $PomsPgData, '-S', 'auto', '-w')
    }
    Start-Service $PgServiceName
    (Get-Service $PgServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(60))

    $env:PGPASSWORD = (Get-Content -LiteralPath $superPwFile -Raw).Trim()
    $psql = Join-Path $PgBin 'psql.exe'
    $pgArgs = @('-w', '-h', '127.0.0.1', '-p', "$PgPort", '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc')
    for ($i = 0; $i -lt 30; $i++) {
        Get-NativeOutput (Join-Path $PgBin 'pg_isready.exe') @('-h', '127.0.0.1', '-p', "$PgPort") | Out-Null
        if ($LASTEXITCODE -eq 0) { break }
        Start-Sleep -Seconds 1
    }
    $appUser = $envValues['SQL_USER']; $appDb = $envValues['SQL_DB_NAME']; $appPw = $envValues['SQL_PASSWORD'].Replace("'", "''")
    $roleExists = Get-NativeOutput $psql ($pgArgs + "SELECT 1 FROM pg_roles WHERE rolname = '$appUser'")
    if ($roleExists -ne '1') {
        Invoke-Native $psql ($pgArgs + "CREATE ROLE `"$appUser`" LOGIN PASSWORD '$appPw'")
    } else {
        Invoke-Native $psql ($pgArgs + "ALTER ROLE `"$appUser`" WITH LOGIN PASSWORD '$appPw'")
    }
    $dbExists = Get-NativeOutput $psql ($pgArgs + "SELECT 1 FROM pg_database WHERE datname = '$appDb'")
    if ($dbExists -ne '1') {
        Invoke-Native $psql ($pgArgs + "CREATE DATABASE `"$appDb`" OWNER `"$appUser`"")
    }
    Remove-Item Env:\PGPASSWORD

    # ------------------------------------------------------------------ Schema migrations
    Write-Step 'Applying database migrations'
    $env:DOTENV_CONFIG_PATH = $PomsEnvFile
    Push-Location $PomsApp
    try { Invoke-Native $NodeExe @((Join-Path $PomsApp 'server\migrate.js')) } finally { Pop-Location }

    # ------------------------------------------------------------------ Application service
    Write-Step 'Installing the POMS application service'
    if ((Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) -and -not (Get-ServiceSafe $AppServiceName)) {
        throw "Port $Port is already in use by another program. Re-run with -Port <free port>."
    }
    $appXml = @"
<service>
  <id>$AppServiceName</id>
  <name>POMS V4 - Application</name>
  <description>POMS V4 office management system (web server on port $Port).</description>
  <executable>$NodeExe</executable>
  <arguments>"$PomsApp\server\server.js"</arguments>
  <workingdirectory>$PomsApp</workingdirectory>
  <env name="DOTENV_CONFIG_PATH" value="$PomsEnvFile"/>
  <env name="PATH" value="$PgBin;$OpensslBin;%PATH%"/>
  <env name="POMS_OPENSSL" value="$OpensslBin\openssl.exe"/>
  <env name="OPENSSL_CONF" value="$OpensslBin\openssl.cnf"/>
  <depend>$PgServiceName</depend>
  <startmode>Automatic</startmode>
  <stoptimeout>35 sec</stoptimeout>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <resetfailure>1 hour</resetfailure>
  <logpath>$PomsLogs</logpath>
  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>
</service>
"@
    $appExe = Join-Path $PomsServices 'poms-app.exe'
    if (Get-ServiceSafe $AppServiceName) {
        Stop-ServiceSafe $AppServiceName
        Get-NativeOutput $appExe @('uninstall') | Out-Null
        Start-Sleep -Seconds 2
    }
    [IO.File]::WriteAllText((Join-Path $PomsServices 'poms-app.xml'), $appXml, (New-Object Text.UTF8Encoding($false)))
    Invoke-Native $appExe @('install')
    Start-Service $AppServiceName

    # ------------------------------------------------------------------ Firewall (private / domain networks only; never the public profile)
    Write-Step 'Configuring Windows Firewall'
    Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    if (-not $NoLan) {
        $httpsPort = $Port + 343
        New-NetFirewallRule -DisplayName $FirewallRuleName -Direction Inbound -Protocol TCP -LocalPort $Port, $httpsPort `
            -Action Allow -Profile Private, Domain -RemoteAddress LocalSubnet | Out-Null
        New-NetFirewallRule -DisplayName $FirewallRuleName -Direction Inbound -Protocol UDP -LocalPort $Port `
            -Action Allow -Profile Private, Domain -RemoteAddress LocalSubnet | Out-Null
        Write-Host "Allowed inbound TCP $Port and $httpsPort on Private/Domain networks only (PostgreSQL port $PgPort is NOT opened)."
    } else {
        Write-Host 'LAN access disabled; no firewall rule added.'
    }

    # ------------------------------------------------------------------ Daily database backup task
    Write-Step 'Scheduling daily database backup'
    $backupScript = Join-Path $PSScriptRoot 'backup-db.ps1'
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$backupScript`""
    $trigger = New-ScheduledTaskTrigger -Daily -At 2:00am
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    Register-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -Action $action -Trigger $trigger -Settings $settings `
        -User 'SYSTEM' -RunLevel Highest -Force | Out-Null

    # ------------------------------------------------------------------ Verify
    Write-Step 'Waiting for POMS to start'
    if (-not (Wait-PomsHealthy $Port)) {
        throw "POMS did not respond on port $Port. See logs in $PomsLogs."
    }
    # ------------------------------------------------------------------ First-run settings (only on a NEW configuration: an upgrade never touches them)
    $psqlApp = { param($sqlText) $env:PGPASSWORD = $envValues['SQL_PASSWORD']; try { Invoke-Native $psql @('-w', '-h', '127.0.0.1', '-p', "$PgPort", '-U', $appUser, '-d', $appDb, '-v', 'ON_ERROR_STOP=1', '-Atc', $sqlText) } finally { Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue } }
    if ($isNewConfig) {
        if (-not $NoLan) { & $psqlApp "INSERT INTO network_settings (id, lan_enabled, https_enabled) VALUES (1, true, true) ON CONFLICT (id) DO UPDATE SET lan_enabled = true, https_enabled = true" }
        if ($env:POMS_OFFICE_NAME) {
            # Arabic text must NOT travel on a native command line (Windows PowerShell 5.1 converts it to the ANSI code page): write a UTF-8 SQL file and let psql read it.
            $on = $env:POMS_OFFICE_NAME.Replace("'", "''"); $sqlFile = Join-Path $env:TEMP ("poms-office-{0}.sql" -f [guid]::NewGuid())
            [IO.File]::WriteAllText($sqlFile, "INSERT INTO sys_settings (key, value) VALUES ('office', jsonb_build_object('name', '$on')) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();", (New-Object Text.UTF8Encoding($false)))
            $env:PGPASSWORD = $envValues['SQL_PASSWORD']; $env:PGCLIENTENCODING = 'UTF8'
            try { Invoke-Native $psql @('-w', '-h', '127.0.0.1', '-p', "$PgPort", '-U', $appUser, '-d', $appDb, '-v', 'ON_ERROR_STOP=1', '-q', '-f', $sqlFile) } finally { Remove-Item Env:\PGPASSWORD, Env:\PGCLIENTENCODING -ErrorAction SilentlyContinue; Remove-Item $sqlFile -Force -ErrorAction SilentlyContinue }
        }
    }
    if ($env:POMS_ADMIN_USER -and $env:POMS_ADMIN_PASS) {
        Write-Step 'Creating the first administrator account'
        try {
            $body = @{ username = $env:POMS_ADMIN_USER; password = $env:POMS_ADMIN_PASS; fullName = $(if ($env:POMS_ADMIN_NAME) { $env:POMS_ADMIN_NAME } else { $env:POMS_ADMIN_USER }); jobTitle = 'مدير النظام' } | ConvertTo-Json -Compress
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/auth/setup-admin" -Method Post -ContentType 'application/json; charset=utf-8' -Headers @{ 'X-Requested-With' = 'XMLHttpRequest' } -Body ([Text.Encoding]::UTF8.GetBytes($body)) -UseBasicParsing -TimeoutSec 30
            Write-Host "Administrator '$($env:POMS_ADMIN_USER)' created."
        } catch {
            $code = try { [int]$_.Exception.Response.StatusCode } catch { 0 }
            if ($code -in 400, 403, 409) { Write-Host 'An administrator already exists (or setup is closed); the existing account is kept.' } else { Write-Host "Could not create the administrator: $($_.Exception.Message)" -ForegroundColor Yellow }
        }
    }
    foreach ($n in 'POMS_ADMIN_PASS', 'POMS_ADMIN_USER', 'POMS_ADMIN_NAME') { Remove-Item "Env:\$n" -ErrorAction SilentlyContinue }
    Write-Host ''
    # Offline page with the office-network addresses and QR codes (opened at the end of setup).
    # wait (briefly) for the local certificate authority that LAN mode creates, so the page can show its fingerprint
    $tlsDir = Join-Path $PomsOffice 'tls'
    if (-not $NoLan) { for ($i = 0; $i -lt 40 -and -not (Test-Path (Join-Path $tlsDir 'server.crt')); $i++) { Start-Sleep -Seconds 1 } }
    Get-NativeOutput $NodeExe @((Join-Path $PomsApp 'server\lan-info.js'), "$Port", (Join-Path $PomsRoot 'connection-info.html'), $(if ($NoLan) { 'local' } else { 'lan' }), $tlsDir) | Out-Null
    Write-Host 'POMS V4 is running.' -ForegroundColor Green
    Write-Host "  This computer : http://localhost:$Port"
    if (-not $NoLan) {
        foreach ($ip in Get-LanAddresses) { Write-Host "  Office network: https://${ip}:$($Port + 343)  (or http://${ip}:$Port for the setup page)" }
    }
} catch {
    Write-Host ''
    Write-Host "INSTALL FAILED: $($_.Exception.Message)" -ForegroundColor Red
    Stop-Transcript | Out-Null
    exit 1
}
Stop-Transcript | Out-Null
exit 0
