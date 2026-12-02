# End-to-end test of the POMS V4 Windows installer on a clean Windows machine (GitHub Actions windows runner).
# Run elevated with PowerShell 7 from the repository root. Each stage throws on failure.
$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path '.\POMS-V4-Setup-x64.exe').Path
$Root = 'C:\POMS'
$Data = 'C:\POMS-Data'
$ShortcutName = 'نظام مكتب النائب محمد كليب.lnk'
$Port = 3000

function Stage([string]$Name) { Write-Host "`n========== $Name ==========" -ForegroundColor Cyan }
function Assert([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw "ASSERTION FAILED: $Message" }
    Write-Host "  ok: $Message" -ForegroundColor Green
}
function Wait-Healthy([string]$BaseUrl, [int]$Seconds = 120) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $r = Invoke-RestMethod -Uri "$BaseUrl/api/health" -TimeoutSec 10
            if ($r.status -eq 'ok') { return $true }
        } catch { Start-Sleep -Seconds 3 }
    }
    return $false
}
# Shortcut files have Arabic names; read a copy under an ASCII name (the WScript COM reader is unreliable otherwise).
function Read-Lnk([string]$Path) {
    $tmp = Join-Path $env:TEMP ("lnk-{0}.lnk" -f [guid]::NewGuid())
    Copy-Item -LiteralPath $Path -Destination $tmp
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($tmp)
    $raw = [Text.Encoding]::Unicode.GetString([IO.File]::ReadAllBytes($tmp))
    Remove-Item $tmp -Force
    Write-Host "  shortcut: target=[$($s.TargetPath)] args=[$($s.Arguments)] icon=[$($s.IconLocation)]"
    return [pscustomobject]@{ Target = $s.TargetPath; Arguments = $s.Arguments; Icon = $s.IconLocation; Raw = $raw }
}
function Run-Installer([string[]]$Arguments) {
    $p = Start-Process -FilePath $Installer -ArgumentList $Arguments -Wait -PassThru
    return $p.ExitCode
}
function Run-PS51([string]$Script, [string[]]$Arguments = @()) {
    # The installer and shortcuts use Windows PowerShell 5.1, so test the scripts with it too.
    $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $Script @Arguments 2>&1 | Out-String
    $code = $LASTEXITCODE
    Write-Host $out
    return @{ Code = $code; Output = $out }
}

$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
        $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -First 1).IPAddress
Assert ([bool]$ip) "runner has a LAN-style IPv4 address ($ip)"
$Lan = "http://${ip}:$Port"
$Local = "http://127.0.0.1:$Port"
$AjaxHeaders = @{ 'X-Requested-With' = 'XMLHttpRequest'; 'Origin' = $Lan }
$Json = 'application/json; charset=utf-8'
$AdminUser = 'ci_admin'
$AdminPw = -join ((1..20) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
$NationalId = '29001011234567'

# ---------------------------------------------------------------------------------------------
Stage '1. Fresh silent install'
$code = Run-Installer @('/S')
Assert ($code -eq 0) "installer exit code is 0 (got $code)"
foreach ($svc in 'POMS-PostgreSQL', 'POMS-App') {
    $s = Get-Service $svc -ErrorAction SilentlyContinue
    Assert ($s -and $s.Status -eq 'Running') "service $svc is Running"
    Assert ($s.StartType -eq 'Automatic') "service $svc starts automatically"
}
Assert (Wait-Healthy $Local) 'GET /api/health on localhost returns ok'
Assert (Test-Path "$Root\config\poms.env") 'config\poms.env created'
Assert ([bool](Get-NetFirewallRule -DisplayName 'POMS V4 (LAN)' -ErrorAction SilentlyContinue)) 'LAN firewall rule created'
Assert ([bool](Get-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -ErrorAction SilentlyContinue)) 'daily backup task registered'
Assert (((Get-Content "$Root\config\data-dir.txt" -Raw).Trim()) -eq $Data) "data folder recorded as $Data"
Assert (Test-Path "$Data\pgdata\PG_VERSION") 'database lives in the separate data folder'
Assert (-not (Test-Path "$Root\data")) 'no data inside the program folder'
Assert (Test-Path "$env:PUBLIC\Desktop\$ShortcutName") 'desktop shortcut created'
$lnk = Read-Lnk "$env:PUBLIC\Desktop\$ShortcutName"
Assert ($lnk.Target -like '*msedge.exe' -and $lnk.Arguments -eq '--app=http://localhost:3000') "shortcut opens its own app window ($($lnk.Target) $($lnk.Arguments))"
Assert ($lnk.Icon -like "$Root\poms.ico*") 'shortcut uses the MP photo icon'
Assert (Test-Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\POMS V4\$ShortcutName") 'Start menu shortcut created'
$reg = Get-ItemProperty 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\POMS-V4'
Assert ($reg.DisplayName -eq 'نظام إدارة مكتب النائب محمد كليب — POMS V4 Enterprise') "Programs list shows the full name ($($reg.DisplayName))"
$info = Get-Content "$Root\connection-info.html" -Raw -Encoding UTF8
Assert ($info.Contains('data:image/png') -and $info.Contains(':3000')) 'connection page with LAN address and QR code generated'

# ---------------------------------------------------------------------------------------------
Stage '2. First admin, login and data write from a LAN-style origin'
Assert (Wait-Healthy $Lan 30) "server reachable on LAN address $Lan"
$boot = Invoke-RestMethod "$Lan/api/auth/bootstrap-status"
Assert ($boot.needsSetup -eq $true) 'fresh install asks for first admin setup'

$setupBody = @{ username = $AdminUser; password = $AdminPw; fullName = 'CI Admin' } | ConvertTo-Json
$r = Invoke-WebRequest "$Lan/api/auth/setup-admin" -Method Post -Headers $AjaxHeaders -ContentType $Json -Body $setupBody -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 403) "first admin cannot be created from another device (got $($r.StatusCode))"
$r = Invoke-WebRequest "$Local/api/auth/setup-admin" -Method Post -Headers @{ 'X-Requested-With' = 'XMLHttpRequest' } -ContentType $Json -Body $setupBody -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) "setup-admin on the server machine returns 200 (got $($r.StatusCode): $($r.Content))"

$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$loginBody = @{ username = $AdminUser; password = $AdminPw } | ConvertTo-Json
$r = Invoke-WebRequest "$Lan/api/auth/login" -Method Post -Headers $AjaxHeaders -ContentType $Json -Body $loginBody -WebSession $session -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) "login from LAN origin returns 200 (got $($r.StatusCode))"
$token = ($r.Content | ConvertFrom-Json).token
Assert ([bool]$token) 'login returned a token'

$r = Invoke-WebRequest "$Lan/api/auth/session" -Method Post -Headers $AjaxHeaders -WebSession $session -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200 -and ($r.Content | ConvertFrom-Json).authenticated) 'session restore via cookie works (page reload)'

$bad = Invoke-WebRequest "$Lan/api/auth/login" -Method Post -Headers @{ 'X-Requested-With' = 'XMLHttpRequest'; 'Origin' = 'http://evil.example' } -ContentType $Json -Body $loginBody -SkipHttpErrorCheck
Assert ($bad.StatusCode -eq 403) "foreign origin is rejected (got $($bad.StatusCode))"

$auth = @{ Authorization = "Bearer $token"; 'X-Requested-With' = 'XMLHttpRequest'; 'Origin' = $Lan }
$citizen = @{ fullName = 'مواطن تجريبي'; nationalId = $NationalId; phone = '01000000000'; governorate = 'القاهرة'; district = 'الهرم'; address = 'CI test' } | ConvertTo-Json
$r = Invoke-WebRequest "$Lan/api/citizens" -Method Post -Headers $auth -ContentType $Json -Body ([Text.Encoding]::UTF8.GetBytes($citizen)) -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) "create citizen returns 200 (got $($r.StatusCode): $($r.Content))"
$CitizenId = ($r.Content | ConvertFrom-Json).citizen.id
Assert ([bool]$CitizenId) "created citizen has an id ($CitizenId)"
$r = Invoke-WebRequest "$Local/fonts/fonts.css" -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) 'self-hosted fonts are served (offline UI)'
$r = Invoke-WebRequest "$Lan/api/dashboard/executive" -Headers $auth -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200 -and ($r.Content | ConvertFrom-Json).citizens.total -ge 1) 'executive dashboard answers with live data'
$r = Invoke-WebRequest "$Lan/api/chat/bootstrap" -Headers $auth -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200 -and ($r.Content | ConvertFrom-Json).canUse) 'internal messenger enabled for the admin'

# Real WebSocket over the LAN address: authenticate and receive "ready".
$ws = [System.Net.WebSockets.ClientWebSocket]::new()
$ws.Options.SetRequestHeader('Origin', $Lan)
$ws.ConnectAsync([Uri]"ws://${ip}:$Port/api/chat/ws", [Threading.CancellationToken]::None).Wait()
$msg = [Text.Encoding]::UTF8.GetBytes((@{ type = 'auth'; token = $token } | ConvertTo-Json -Compress))
$ws.SendAsync([ArraySegment[byte]]::new($msg), 'Text', $true, [Threading.CancellationToken]::None).Wait()
$buf = [byte[]]::new(65536)
$res = $ws.ReceiveAsync([ArraySegment[byte]]::new($buf), [Threading.CancellationToken]::None)
Assert ($res.Wait(15000)) 'websocket answered'
$text = [Text.Encoding]::UTF8.GetString($buf, 0, $res.Result.Count)
Assert ($text.Contains('"ready"')) "websocket authenticated over the LAN ($text)"
$ws.Dispose()

# ---------------------------------------------------------------------------------------------
Stage '3. Database backup script'
$res = Run-PS51 "$Root\scripts\backup-db.ps1"
Assert ($res.Code -eq 0) 'backup-db.ps1 exits 0'
$dump = Get-ChildItem "$Data\db-backups" -Filter 'poms-*.dump' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Assert ($dump -and $dump.Length -gt 1000) "a database dump was written ($($dump.Name), $($dump.Length) bytes)"

# ---------------------------------------------------------------------------------------------
Stage '4. Internet access via Cloudflare quick tunnel'
$res = Run-PS51 "$Root\scripts\online.ps1" @('-Quick')
Assert ($res.Code -eq 0) 'online.ps1 -Quick exits 0'
$publicUrl = [regex]::Match($res.Output, 'https://[a-z0-9-]+\.trycloudflare\.com').Value
Assert ([bool]$publicUrl) "quick tunnel printed a public URL ($publicUrl)"
Assert ((Get-Service 'POMS-Tunnel').Status -eq 'Running') 'POMS-Tunnel service is Running'
Assert (Wait-Healthy $publicUrl 180) "public URL answers /api/health"
$r = Invoke-WebRequest "$publicUrl/api/auth/login" -Method Post -Headers @{ 'X-Requested-With' = 'XMLHttpRequest'; 'Origin' = $publicUrl } -ContentType $Json -Body $loginBody -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) "login through the internet link returns 200 (got $($r.StatusCode))"
$res = Run-PS51 "$Root\scripts\online.ps1" @('-Disable')
Assert ($res.Code -eq 0 -and -not (Get-Service 'POMS-Tunnel' -ErrorAction SilentlyContinue)) 'online.ps1 -Disable removes the tunnel service'
Assert (Wait-Healthy $Local) 'POMS healthy after disabling internet access'

# ---------------------------------------------------------------------------------------------
Stage '5. Service restart'
Restart-Service 'POMS-App'
Assert (Wait-Healthy $Local) 'POMS healthy after Restart-Service POMS-App'

# ---------------------------------------------------------------------------------------------
Stage '6. Upgrade over an existing install keeps data'
$envBefore = Get-Content "$Root\config\poms.env" -Raw
$code = Run-Installer @('/S')
Assert ($code -eq 0) "upgrade installer exit code is 0 (got $code)"
Assert (Wait-Healthy $Local) 'POMS healthy after upgrade'
Assert ((Get-Content "$Root\config\poms.env" -Raw) -eq $envBefore) 'config and secrets unchanged by upgrade'
$r = Invoke-WebRequest "$Lan/api/auth/login" -Method Post -Headers $AjaxHeaders -ContentType $Json -Body $loginBody -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200) 'admin can still log in after upgrade'
$token = ($r.Content | ConvertFrom-Json).token
$auth.Authorization = "Bearer $token"
$r = Invoke-WebRequest "$Lan/api/citizens" -Headers $auth -SkipHttpErrorCheck
Assert ($r.StatusCode -eq 200 -and $r.Content.Contains($CitizenId)) 'citizen created before the upgrade still exists'

# ---------------------------------------------------------------------------------------------
Stage '6b. Staff computer (Client mode) install'
$code = Run-Installer @('/S', '/MODE=client', "/SERVER=$ip", '/D=C:\POMS-Client')
Assert ($code -eq 0) "client installer exit code is 0 (got $code)"
Assert (((Get-Content 'C:\POMS-Client\client-mode.txt' -Raw).Trim()) -eq $Lan) "client points to the server ($Lan)"
$clnk = Read-Lnk "$env:PUBLIC\Desktop\$ShortcutName"
Assert ($clnk.Arguments -eq "--app=$Lan") "client shortcut opens the server address ($($clnk.Arguments))"
Assert (-not (Test-Path 'C:\POMS-Client\runtime')) 'client install has no database / server files'
Assert (Test-Path 'C:\POMS-Client\connect.html') 'connection test page installed on the client'
$p = Start-Process -FilePath 'C:\POMS-Client\uninstall.exe' -ArgumentList '/S', '_?=C:\POMS-Client' -Wait -PassThru
Assert ($p.ExitCode -eq 0) 'client uninstall exits 0'
Assert (Wait-Healthy $Local) 'server untouched by the client install / uninstall'

# ---------------------------------------------------------------------------------------------
Stage '7. Uninstall keeps data'
$p = Start-Process -FilePath "$Root\uninstall.exe" -ArgumentList '/S', "_?=$Root" -Wait -PassThru
Assert ($p.ExitCode -eq 0) "uninstaller exit code is 0 (got $($p.ExitCode))"
foreach ($svc in 'POMS-PostgreSQL', 'POMS-App', 'POMS-Tunnel') {
    Assert (-not (Get-Service $svc -ErrorAction SilentlyContinue)) "service $svc removed"
}
Assert (-not (Get-NetFirewallRule -DisplayName 'POMS V4 (LAN)' -ErrorAction SilentlyContinue)) 'firewall rule removed'
Assert (Test-Path "$Data\pgdata\PG_VERSION") 'database files kept after uninstall'
Assert (Test-Path "$Root\config\poms.env") 'config kept after uninstall'
Assert (-not (Test-Path "$Root\app")) 'application files removed'

Write-Host "`nALL WINDOWS INSTALLER TESTS PASSED" -ForegroundColor Green
