# Internet access for POMS through Cloudflare Tunnel (no port forwarding, works behind any router).
#   -Quick                          temporary https://xxxx.trycloudflare.com link, no account needed (changes on every restart)
#   -Token <token> -PublicUrl <url> permanent link from a Cloudflare Zero Trust tunnel whose public hostname points to http://localhost:<PORT>
#   -Disable                        turn internet access off
#   -Status                         show the current state and link
param(
    [switch]$Quick,
    [string]$Token,
    [string]$PublicUrl,
    [switch]$Disable,
    [switch]$Status
)

. "$PSScriptRoot\common.ps1"

$tunnelExe = Join-Path $PomsServices 'poms-tunnel.exe'
$tunnelXmlPath = Join-Path $PomsServices 'poms-tunnel.xml'
$envValues = Read-PomsEnv
$port = [int]$envValues['PORT']

function Get-QuickTunnelUrl {
    $log = Join-Path $PomsLogs 'poms-tunnel.err.log'
    if (-not (Test-Path $log)) { return $null }
    $match = Select-String -LiteralPath $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches |
        Select-Object -Last 1
    if ($match) { return $match.Matches[-1].Value }
    return $null
}

function Remove-Tunnel {
    if (Get-ServiceSafe $TunnelServiceName) {
        Stop-ServiceSafe $TunnelServiceName
        Get-NativeOutput $tunnelExe @('uninstall') | Out-Null
        Start-Sleep -Seconds 2
    }
    Remove-Item -LiteralPath $tunnelXmlPath -Force -ErrorAction SilentlyContinue
}

if ($Status) {
    $svc = Get-ServiceSafe $TunnelServiceName
    if (-not $svc) { Write-Host 'Internet access: OFF'; exit 0 }
    Write-Host "Internet access service: $($svc.Status)"
    if ($envValues['POMS_PUBLIC_URL']) { Write-Host "Link: $($envValues['POMS_PUBLIC_URL'])" }
    elseif ($url = Get-QuickTunnelUrl) { Write-Host "Temporary link: $url" }
    exit 0
}

Assert-Admin

if ($Disable) {
    Remove-Tunnel
    $envValues.Remove('POMS_PUBLIC_URL')
    $envValues['APP_URL'] = "http://localhost:$port"
    Write-PomsEnv $envValues
    Restart-Service $AppServiceName
    Write-Host 'Internet access is now OFF. POMS still works on this computer and the office network.' -ForegroundColor Green
    exit 0
}

if (-not $Quick -and -not $Token) {
    throw 'Choose -Quick, or -Token <cloudflare tunnel token> -PublicUrl <https://your.domain>, or -Disable.'
}
if ($Token -and -not $PublicUrl) {
    throw 'With -Token you must also pass -PublicUrl (the public hostname configured for the tunnel).'
}

# Never publish a fresh install: until the first admin account exists anyone could create it.
try {
    $boot = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/auth/bootstrap-status" -TimeoutSec 10
} catch {
    throw "POMS is not responding on port $port. Start it first."
}
if ($boot.needsSetup) {
    throw 'Create the administrator account first (open http://localhost:' + $port + ' on this computer), then enable internet access.'
}

Remove-Tunnel

if ($Quick) {
    $arguments = "tunnel --no-autoupdate --url http://127.0.0.1:$port"
    $envLine = ''
} else {
    $arguments = 'tunnel --no-autoupdate run'
    $safeToken = [Security.SecurityElement]::Escape($Token.Trim())
    $envLine = "  <env name=`"TUNNEL_TOKEN`" value=`"$safeToken`"/>"
}

$xml = @"
<service>
  <id>$TunnelServiceName</id>
  <name>POMS V4 - Internet access (Cloudflare Tunnel)</name>
  <description>Publishes POMS V4 to the internet through an outbound Cloudflare Tunnel.</description>
  <executable>$CloudflaredExe</executable>
  <arguments>$arguments</arguments>
$envLine
  <depend>$AppServiceName</depend>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="15 sec"/>
  <resetfailure>1 hour</resetfailure>
  <logpath>$PomsLogs</logpath>
  <log mode="roll-by-size"><sizeThreshold>5120</sizeThreshold><keepFiles>4</keepFiles></log>
</service>
"@
[IO.File]::WriteAllText($tunnelXmlPath, $xml, (New-Object Text.UTF8Encoding($false)))
Protect-Path $tunnelXmlPath
Remove-Item -LiteralPath (Join-Path $PomsLogs 'poms-tunnel.err.log') -Force -ErrorAction SilentlyContinue

if ($Token) {
    $envValues['POMS_PUBLIC_URL'] = $PublicUrl.TrimEnd('/')
    $envValues['APP_URL'] = $PublicUrl.TrimEnd('/')
} else {
    $envValues.Remove('POMS_PUBLIC_URL')
    $envValues['APP_URL'] = "http://localhost:$port"
}
Write-PomsEnv $envValues
Restart-Service $AppServiceName

Invoke-Native $tunnelExe @('install')
Start-Service $TunnelServiceName

if ($Quick) {
    Write-Host 'Waiting for the temporary link ...'
    $url = $null
    for ($i = 0; $i -lt 30 -and -not $url; $i++) { Start-Sleep -Seconds 2; $url = Get-QuickTunnelUrl }
    if ($url) {
        Write-Host "Internet link: $url" -ForegroundColor Green
        Write-Host 'Note: this link changes whenever the computer or the service restarts.'
    } else {
        Write-Host "Tunnel started but no link yet. Check $PomsLogs\poms-tunnel.err.log" -ForegroundColor Yellow
    }
} else {
    Write-Host "Internet access is ON: $($envValues['POMS_PUBLIC_URL'])" -ForegroundColor Green
}
