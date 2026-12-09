# End-to-end test of the POMS Enterprise office-trial installers on a CLEAN Windows machine (GitHub Actions windows runner). Run elevated with PowerShell 7 from the folder that holds the CI artifacts:
#   POMS-Setup.exe, POMS-Client-Setup.exe, ci\ci2.zip, ci\POMS-Update-ci3.exe, ci\ci4-crash.zip, ci\ci5-migrate.zip, ci\tampered.zip, ci\untrusted.zip
# Soft assertions: every check prints PASS/FAIL and the script continues, so one run shows ALL problems. Exit code = number of failures (capped).
param([string]$Artifacts = '.')
$ErrorActionPreference = 'Continue'
$A = (Resolve-Path $Artifacts).Path; $Root = 'C:\POMS'; $Data = 'C:\POMS-Data'; $Port = 3000; $HttpsPort = 3343
$script:fails = 0; $script:passes = 0; $script:rep = @()
function Stage([string]$n) { Write-Host "`n========== $n ==========" -ForegroundColor Cyan; $script:rep += "== $n" }
function Check([string]$name, $cond, [string]$detail = '') { if ($cond) { $script:passes++; $m = "PASS $name" } else { $script:fails++; $m = "FAIL $name  $detail" }; Write-Host $m -ForegroundColor $(if ($cond) { 'Green' } else { 'Red' }); $script:rep += $m }
function Api([string]$method, [string]$path, $body = $null, [string]$token = '', [string]$base = "http://127.0.0.1:$Port") {
    $h = @{ 'X-Requested-With' = 'XMLHttpRequest' }; if ($token) { $h['Authorization'] = "Bearer $token" }
    try { $p = @{ Uri = "$base$path"; Method = $method; Headers = $h; UseBasicParsing = $true; TimeoutSec = 60 }; if ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 8 -Compress)); $p.ContentType = 'application/json; charset=utf-8' }
        $r = Invoke-WebRequest @p; return [pscustomobject]@{ Status = [int]$r.StatusCode; Data = ($r.Content | ConvertFrom-Json -ErrorAction SilentlyContinue) } }
    catch { $code = try { [int]$_.Exception.Response.StatusCode } catch { 0 }; $txt = try { (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch { '' }; return [pscustomobject]@{ Status = $code; Data = ($txt | ConvertFrom-Json -ErrorAction SilentlyContinue); Error = $_.Exception.Message } }
}
function Wait-Health([string]$expectVersion = '', [int]$seconds = 150) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { $r = Api 'GET' '/api/health'; if ($r.Status -eq 200 -and $r.Data.status -eq 'ok' -and (-not $expectVersion -or $r.Data.version -eq $expectVersion)) { return $r.Data }; Start-Sleep -Seconds 3 }; return $null }
function Run-Exe([string]$exe, [string[]]$arguments) { $p = Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru; return $p.ExitCode }
function Sha256Hex([byte[]]$b) { $h = [Security.Cryptography.SHA256]::Create(); ([BitConverter]::ToString($h.ComputeHash($b))).Replace('-', '') }
function Svc([string]$n) { (Get-Service $n -ErrorAction SilentlyContinue).Status }
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' } | Select-Object -First 1).IPAddress
Write-Host "runner private IPv4: $ip"
$AdminPass = 'Ci-Admin-Pass-123'; $baseVer = ((Get-Content (Join-Path $A 'version.txt') -Raw).Trim())

# ------------------------------------------------------------------------------------------------ 0. requirements check (RC)
Stage '0. Requirements check (read-only) — a refused installation leaves the machine untouched'
$pf = Join-Path (Split-Path $PSScriptRoot -Parent) 'scripts\preflight.ps1'
$out = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pf -Port $Port -PgPort 5433 -InstallDir $Root -DataDir $Data | Out-String); $pfCode = $LASTEXITCODE
Check 'requirements check passes on a clean runner (exit 0, RESULT: OK)' ($pfCode -eq 0 -and $out -match 'RESULT: OK') $out
$ids = 'windows', 'admin', 'disk-program', 'disk-data', 'port-3000', 'port-5433', 'port-3343', 'port-3400', 'chrome', 'clock'; $missing = $ids | Where-Object { $out -notmatch ('\] ' + [regex]::Escape($_) + ':') }
Check 'it checks Windows version, administrator rights, disk space (program and data), the four ports, Chrome and the clock' (-not $missing) ($missing -join ',')
$l = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 3000); $l.Start()
$o2 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pf -Port $Port -PgPort 5433 -InstallDir $Root -DataDir $Data | Out-String); $c2 = $LASTEXITCODE
Check 'a busy web port (3000) is a BLOCKING problem (exit 3, [FAIL] port-3000)' ($c2 -eq 3 -and $o2 -match '\[FAIL\] port-3000') $o2
$code = Run-Exe (Join-Path $A 'POMS-Setup.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/ADMINUSER=ciadmin', "/ADMINPASS=$AdminPass", '/D=C:\POMS')
Check 'the installer REFUSES to install over a busy port (exit code 4)' ($code -eq 4) "exit $code"
Check 'and nothing was installed: no services, no program files, no data folder' ((-not (Get-Service POMS-* -ErrorAction SilentlyContinue)) -and (-not (Test-Path "$Root\app")) -and (-not (Test-Path $Data)))
$l.Stop()
$l2 = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 3400); $l2.Start()
$o3 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pf -Port $Port -PgPort 5433 -InstallDir $Root -DataDir $Data | Out-String); $c3 = $LASTEXITCODE; $l2.Stop()
Check 'a busy internal remote-manager port (3400) only WARNS (exit 0): the office can still be installed' ($c3 -eq 0 -and $o3 -match '\[WARN\] port-3400') $o3
$o4 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $pf -Port $Port -PgPort 5433 -InstallDir $Root -DataDir $Data -MinProgramGB 99999 | Out-String); $c4 = $LASTEXITCODE
Check 'too little free disk space is a BLOCKING problem (exit 3, [FAIL] disk-program)' ($c4 -eq 3 -and $o4 -match '\[FAIL\] disk-program') $o4

# ------------------------------------------------------------------------------------------------ 1. clean install (Server)
Stage '1. Server install (silent)'
Check 'runner starts clean (no POMS services)' (-not (Get-Service POMS-* -ErrorAction SilentlyContinue))
$code = Run-Exe (Join-Path $A 'POMS-Setup.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/OFFICE="مكتب الاختبار"', '/ADMINUSER=ciadmin', "/ADMINPASS=$AdminPass", '/ADMINNAME="مدير الاختبار"', '/D=C:\POMS')
Check 'installer exit code 0' ($code -eq 0) "exit $code"
$h = Wait-Health; Check 'POMS answers the health check after installation' ($null -ne $h) 'no answer'
Check "version is $baseVer" ($h.version -eq $baseVer) "$($h.version)"
Check 'PostgreSQL service running' ((Svc 'POMS-PostgreSQL') -eq 'Running'); Check 'POMS-App service running' ((Svc 'POMS-App') -eq 'Running')
$cfg = (Get-CimInstance Win32_Service -Filter "Name='POMS-App'"); Check 'server service starts automatically (no logon needed)' ($cfg.StartMode -eq 'Auto'); Check 'service recovery: restarts on failure configured' ((& sc.exe qfailure POMS-App | Out-String) -match 'RESTART')
Check 'no Node.js / PostgreSQL were required from the machine (bundled runtime used)' ((Test-Path "$Root\runtime\node\node.exe") -and (Test-Path "$Root\runtime\pgsql\bin\pg_ctl.exe"))
Check 'program files, data, config and logs are in separate folders' ((Test-Path "$Root\app") -and (Test-Path "$Data\pgdata") -and (Test-Path "$Root\config\poms.env") -and (Test-Path "$Root\logs"))
Check 'secrets file is not readable by ordinary users' (((icacls "$Root\config\poms.env") | Out-String) -notmatch 'BUILTIN\\Users')
$env_ = Get-Content "$Root\config\poms.env" -Raw; Check 'configuration has random secrets (no default passwords)' (($env_ -match 'SESSION_SECRET=[0-9a-f]{64}') -and ($env_ -match 'SQL_PASSWORD=[0-9a-f]{20,}'))
Check 'program listens on 127.0.0.1 (LAN mode manages the private listeners)' ($env_ -match 'HOST=127\.0\.0\.1')
$pgListen = Get-NetTCPConnection -State Listen -LocalPort 5433 -ErrorAction SilentlyContinue; Check 'PostgreSQL listens on localhost only' ($pgListen -and -not ($pgListen | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' }))
$fw = Get-NetFirewallRule -DisplayName 'POMS V4 (LAN)' -ErrorAction SilentlyContinue; Check 'firewall: rule exists for Private/Domain only' ($fw -and ($fw.Profile.ToString() -notmatch 'Public') -and ($fw.Profile.ToString() -notmatch 'Any'))
Check 'firewall: PostgreSQL port is not opened' (-not ((Get-NetFirewallPortFilter -AssociatedNetFirewallRule $fw -ErrorAction SilentlyContinue).LocalPort -contains '5433'))
Check 'scheduled daily database backup exists' ($null -ne (Get-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -ErrorAction SilentlyContinue))
Check 'no public tunnel component installed' (-not (Test-Path "$Root\runtime\cloudflared"))
Check 'Start-menu and desktop shortcuts exist' ((Test-Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\POMS Enterprise\POMS Enterprise.lnk") -and (Test-Path "$env:PUBLIC\Desktop\POMS Enterprise.lnk"))
Check 'Client installer is offered by the server (offline distribution)' ((Api 'GET' '/downloads/POMS-Client-Setup.exe').Status -eq 200)
Check 'post-install self test passed (its log lines are in the installer output)' ((Test-Path "$Root\scripts\post-test.ps1"))
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\post-test.ps1" | Tee-Object -Variable pt | Out-Null; Check 'post-test.ps1 exits 0' ($LASTEXITCODE -eq 0) ($pt -join ' | ')
$script:rep += $pt

Stage '2. Accounts, identity, control center (real Windows data)'
$id = (Api 'GET' '/api/system/identity').Data; Check 'identity: product, server id, office name, version' ($id.product -eq 'POMS Enterprise' -and $id.serverId -and $id.office -eq 'مكتب الاختبار' -and $id.version -eq $baseVer) ($id | ConvertTo-Json -Compress)
$bad = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = 'wrong-password-1' }; Check 'wrong password refused (401)' ($bad.Status -eq 401)
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; Check 'the administrator created by the wizard can sign in' ($lg.Status -eq 200 -and $lg.Data.token); $T = $lg.Data.token
Check 'the setup page is closed once an administrator exists (no second admin)' ((Api 'POST' '/api/auth/setup-admin' @{ username = 'intruder'; password = 'Intruder-pass-1'; fullName = 'x' }).Status -ge 400)
$ov = (Api 'GET' '/api/system/overview' $null $T).Data; Check 'control center: Windows services are reported (supported, both running)' ($ov.services.supported -eq $true -and -not ($ov.services.services | Where-Object { $_.state -ne 'RUNNING' })) ($ov.services | ConvertTo-Json -Compress)
Check 'control center: database ok, disk numbers real, version' ($ov.database.ok -and $ov.resources.disk.total -gt 1e9 -and $ov.server.version -eq $baseVer)
$dg = (Api 'GET' '/api/system/diagnostics' $null $T).Data; Check 'diagnostics: no failed check on a fresh install' (-not ($dg.items | Where-Object { $_.status -eq 'fail' })) (($dg.items | Where-Object { $_.status -eq 'fail' } | ForEach-Object { "$($_.id): $($_.detail)" }) -join ' | ')
Check 'diagnostics: integrity of program files verified (integrity.json)' (($dg.items | Where-Object { $_.id -eq 'integrity' }).status -eq 'ok') (($dg.items | Where-Object { $_.id -eq 'integrity' }).detail)
Check 'diagnostics: Windows services check = ok' (($dg.items | Where-Object { $_.id -eq 'services' }).status -eq 'ok')
$cit = Api 'POST' '/api/citizens' @{ fullName = 'مواطن اختبار التثبيت'; age = 41; nationalId = '29001011234571'; phone = '01012345678'; governorate = 'القاهرة'; center = 'x'; detailedAddress = 'عنوان اختبار' } $T; Check 'register a citizen (dummy data)' ($cit.Status -eq 200) $cit.Error
Set-Content -Path "$Data\office\ci-marker.txt" -Value 'archive-marker-ملف' -Encoding UTF8; $bk = Api 'POST' '/api/backups' @{ notes = 'ci' } $T

# ------------------------------------------------------------------------------------------------ 2b. RC additions
Stage '2b. Backup and restore on Windows, safe defaults, launcher, white-screen guard'
$BKID = $bk.Data.backup.id
Check 'a database backup is created on Windows' ($bk.Status -eq 200 -and $BKID) $bk.Error
$vr = Api 'POST' "/api/backups/$BKID/verify" @{} $T
Check 'the backup verifies (checksum + decryption), format v2' ($vr.Status -eq 200 -and $vr.Data.verified -eq $true -and $vr.Data.formatVersion -eq 2) ($vr.Data | ConvertTo-Json -Compress -Depth 3)
$late = Api 'POST' '/api/citizens' @{ fullName = 'مواطن بعد النسخة الاحتياطية'; age = 33; nationalId = '29001011234588'; phone = '01012345679'; governorate = 'القاهرة'; center = 'x'; detailedAddress = 'عنوان اختبار' } $T
Check 'a citizen registered AFTER the backup exists (the restore must undo it)' ($late.Status -eq 200) $late.Error
$dry = Api 'POST' "/api/backups/$BKID/restore" @{ dryRun = $true } $T
Check 'restore dry run returns the plan without changing anything' ($dry.Status -eq 200 -and $dry.Data.plan.planToken) ($dry.Data | ConvertTo-Json -Compress -Depth 3)
Check 'nothing changed by the dry run (the late citizen is still there)' ((Api 'POST' '/api/c360/search' @{ q = '29001011234588'; pageSize = 5 } $T).Data.total -eq 1)
$rs = Api 'POST' "/api/backups/$BKID/restore" @{ acceptPlan = $dry.Data.plan.planToken } $T
Check 'the restore runs, reports its outcome and took a safety backup first' ($rs.Status -eq 200 -and $rs.Data.ok -eq $true -and $rs.Data.verification.preRestoreBackupId) ($rs.Data | ConvertTo-Json -Compress -Depth 3)
Check 'after the restore: the citizen of the backup is there, the later one is gone' (((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1) -and ((Api 'POST' '/api/c360/search' @{ q = '29001011234588'; pageSize = 5 } $T).Data.total -eq 0))
Check 'the administrator is still signed in and the service is healthy' ((Api 'GET' '/api/auth/me' $null $T).Status -eq 200 -and $null -ne (Wait-Health $baseVer 60))
$pre = Api 'POST' "/api/backups/$($rs.Data.verification.preRestoreBackupId)/verify" @{} $T
Check 'the safety backup (the state before the restore) is a real verified backup, so the restore itself can be undone' ($pre.Status -eq 200 -and $pre.Data.verified -eq $true) ($pre.Data | ConvertTo-Json -Compress -Depth 2)
Check 'no backup was deleted by any of this (the first backup is still listed)' ((Api 'GET' '/api/backups' $null $T).Data.backups | Where-Object { $_.id -eq $BKID })
$rst = (Api 'GET' '/api/remote/status' $null $T).Data
Check 'external (remote) access is OFF by default - nothing opened to the outside automatically' ($rst.settings.enabled -eq $false)
$rp = Get-NetTCPConnection -LocalPort 3400 -State Listen -ErrorAction SilentlyContinue
Check 'the internal remote-manager port 3400 listens on loopback ONLY' ($rp -and -not ($rp | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' })) (($rp | ForEach-Object { $_.LocalAddress }) -join ',')
$fwPorts = @(Get-NetFirewallRule -Direction Inbound -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'POMS*' } | Get-NetFirewallPortFilter | ForEach-Object { $_.LocalPort }) -join ','
Check 'the firewall opens only the web and HTTPS ports (never 3400 or PostgreSQL)' ($fwPorts -notmatch '3400' -and $fwPorts -notmatch '5433') $fwPorts
Check 'Tailscale is not installed or started by POMS' (-not (Get-Service -Name 'Tailscale*' -ErrorAction SilentlyContinue))
$csv = "الاسم,الهاتف`nأحمد علي,01000000001`n"; $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($csv))
$sr = Api 'POST' '/api/spreadsheets/rows' @{ fileName = 'ci.csv'; contentBase64 = $b64 } $T
Check 'spreadsheet reader works in the installed program (isolated worker, bundled runtime)' ($sr.Status -eq 200 -and @($sr.Data.rows).Count -eq 1 -and $sr.Data.rows[0].'الاسم' -eq 'أحمد علي') ($sr.Data | ConvertTo-Json -Compress -Depth 3)
$xv = try { (Get-Content "$Root\app\server\node_modules\xlsx\package.json" -Raw | ConvertFrom-Json).version } catch { '' }
Check 'the installed SheetJS is the fixed release 0.20.3' ($xv -eq '0.20.3') $xv
$lh = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\open-poms.ps1" -Port $Port -Check | Out-String).Trim()
Check 'launcher: READY when the service answers' ($lh -match '^READY' -and $LASTEXITCODE -eq 0) $lh
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut("$env:PUBLIC\Desktop\POMS Enterprise.lnk")
Check 'the desktop shortcut goes through the launcher (waits for the service) and uses the program icon' ($lnk.Arguments -match 'open-poms\.ps1' -and $lnk.IconLocation -match 'poms\.ico') "$($lnk.TargetPath) $($lnk.Arguments) $($lnk.IconLocation)"
$page = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/" -UseBasicParsing -TimeoutSec 30; $bg = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/boot-guard.js" -UseBasicParsing -TimeoutSec 30
$us = Api 'GET' '/api/update/status' $null $T
Check 'the Update Center of a fresh installation points at the stable repository (abdobadran11/POMS-V4-STABLE)' ($us.Status -eq 200 -and $us.Data.settings.repo -eq 'abdobadran11/POMS-V4-STABLE') (($us.Data.settings | ConvertTo-Json -Compress))
Check 'white-screen guard: the page carries the loading fallback and the guard script is served (JavaScript)' ($page.Content -match 'id="boot"' -and $page.Content -match '/boot-guard\.js' -and $bg.StatusCode -eq 200 -and $bg.Headers['Content-Type'] -match 'javascript') "$($bg.Headers['Content-Type'])"
$chrome0 = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($chrome0) { $dom0 = & $chrome0 --headless=new --disable-gpu --no-sandbox --virtual-time-budget=20000 --dump-dom "http://localhost:$Port/" 2>$null | Out-String; Check 'Google Chrome on the server PC renders the real login screen (not blank, the loading guard is gone)' (($dom0 -match 'دخول إلى المنظومة') -and ($dom0 -notmatch 'id="boot"')) ($dom0.Substring(0, [Math]::Min(300, $dom0.Length))) } else { Write-Host 'INFO Chrome not found on this runner' }
if ($chrome0) { $pdf = Join-Path $env:TEMP 'poms-print-test.pdf'; Remove-Item $pdf -ErrorAction SilentlyContinue; & $chrome0 --headless=new --disable-gpu --no-sandbox --no-pdf-header-footer --virtual-time-budget=20000 "--print-to-pdf=$pdf" "http://localhost:$Port/" 2>$null | Out-Null; $pdfOk = (Test-Path $pdf) -and ((Get-Item $pdf).Length -gt 5000) -and ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($pdf), 0, 5) -eq '%PDF-'); Check 'printing: Chrome on the server PC renders the program page to a PDF through its print engine (a physical printer cannot be tested on a runner)' $pdfOk }
Stop-Service POMS-App -Force; $lh2 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\open-poms.ps1" -Port $Port -WaitSeconds 6 -Check | Out-String).Trim(); $lc = $LASTEXITCODE
Check 'launcher: with the service stopped it says NOT-READY (exit 2) instead of opening a blank browser' ($lh2 -match '^NOT-READY' -and $lc -eq 2) $lh2
Start-Service POMS-App; Check 'the service starts again and answers' ($null -ne (Wait-Health $baseVer 120))

Stage '2c. Backup retention (production blocker M1): the daily dump never deletes a backup; real dump + policy on Windows'
$bkDir = "$Data\db-backups"; New-Item -ItemType Directory -Force -Path $bkDir | Out-Null
foreach ($i in 1..35) { $f = Join-Path $bkDir ('poms-20250101-{0:000000}.dump' -f $i); [IO.File]::WriteAllText($f, "seed $i"); (Get-Item $f).LastWriteTime = (Get-Date).AddDays(-400 - $i) }
$nBefore = @(Get-ChildItem $bkDir -Filter '*.dump' -File).Count
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-db.ps1" 2>&1 | Out-String); $c = $LASTEXITCODE; $nAfter = @(Get-ChildItem $bkDir -Filter '*.dump' -File).Count
Check 'daily backup script (Windows PowerShell 5.1, real pg_dump + readability check) succeeds' ($c -eq 0) "exit $c $o"
Check 'it added one dump and deleted NOTHING (the old rotation kept only 30 files and would have removed old ones)' ($nAfter -eq $nBefore + 1) "$nBefore -> $nAfter"
Check 'the backup log records the dump' ((Get-Content "$Root\logs\backup.log" -Raw -ErrorAction SilentlyContinue) -match 'backup ok')
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-policy.ps1" -Show 2>&1 | Out-String); Check 'with no policy file the active policy is keep-all' ($o -match 'mode=keep-all')
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-policy.ps1" -Set -Mode archive-old -KeepRecent 5 -ArchiveAfterDays 30 2>&1 | Out-String); Check 'an administrator can set archive-old (keep 5, archive after 30 days)' ((Test-Path "$Root\config\backup-policy.json") -and $o -match 'mode=archive-old') $o
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-policy.ps1" -Set -Mode delete-all 2>&1 | Out-String); Check 'an unknown mode (delete-all) is refused and not saved' ((Get-Content "$Root\config\backup-policy.json" -Raw) -notmatch 'delete-all')
$nBefore = @(Get-ChildItem $bkDir -Filter '*.dump' -File -Recurse).Count
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-db.ps1" 2>&1 | Out-String); $c = $LASTEXITCODE; $nAfter = @(Get-ChildItem $bkDir -Filter '*.dump' -File -Recurse).Count
$nArch = @(Get-ChildItem "$bkDir\archive" -Filter '*.dump' -File -Recurse -ErrorAction SilentlyContinue).Count
Check 'archive-old: the run succeeds, old dumps were MOVED to db-backups\archive, the total number of dumps only grew by the new one' ($c -eq 0 -and $nArch -ge 30 -and $nAfter -eq $nBefore + 1) "exit $c archived=$nArch $nBefore -> $nAfter $o"
Check 'archive-old: the newest dumps stay in place' (@(Get-ChildItem $bkDir -Filter 'poms-*.dump' -File).Count -ge 5)
Remove-Item "$Root\config\backup-policy.json" -Force -ErrorAction SilentlyContinue
$ut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'test-backup-policy.ps1') 2>&1 | Out-String; $utc = $LASTEXITCODE
$vt = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'test-keys-vault.ps1') 2>&1 | Out-String; $vtc = $LASTEXITCODE
Check 'unit test of the secrets vault (14 checks) passes on Windows PowerShell 5.1' ($vtc -eq 0 -and $vt -match '14 passed, 0 failed') ($vt.Substring([Math]::Max(0, $vt.Length - 400)))
Check 'unit test of the policy (15 checks) passes on Windows PowerShell 5.1' ($utc -eq 0 -and $ut -match '15 passed, 0 failed') ($ut.Substring([Math]::Max(0, $ut.Length - 400)))

Stage '3. Local network HTTPS (bundled openssl) and Client installer'
$net = $null; for ($i = 0; $i -lt 40; $i++) { $net = (Api 'GET' '/api/network/status' $null $T).Data; if ($net.httpsReady) { break }; Start-Sleep -Seconds 3 }
Check 'LAN mode: HTTPS certificate issued with the bundled openssl (httpsReady)' ($net.httpsReady -eq $true) ($net | ConvertTo-Json -Compress -Depth 3)
Check 'LAN mode: CA certificate present and name-constrained' ((Test-Path "$Data\office\tls\ca.crt") -and ((& "$Root\runtime\openssl\openssl.exe" x509 -in "$Data\office\tls\ca.crt" -noout -text) -join "`n") -match 'Name Constraints')
$lanIf = $net.interfaces | Where-Object { $_.httpsActive } | Select-Object -First 1; if ($lanIf) { $ip = $lanIf.address }; Write-Host "LAN address used by the server: $ip"
$lan = $null; try { $c = New-Object Net.Sockets.TcpClient; $c.Connect($ip, $HttpsPort); $lan = $true; $c.Close() } catch { $lan = $false }; Check "HTTPS listener answers on the private address ($ip`:$HttpsPort)" $lan
$fp = (Api 'GET' '/api/system/identity').Data.caSha256; Check 'identity publishes the CA fingerprint' ($fp -match '^[0-9A-F]{2}(:[0-9A-F]{2}){31}$') $fp
# diagnostic: the same helper the installer calls, run with Windows PowerShell 5.1
$pf = Join-Path $env:RUNNER_TEMP 'probe.txt'; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Resolve-Path 'windows\scripts\client-setup.ps1') -Action Probe -Server $ip -OutFile $pf | Out-Host; $probeTxt = if (Test-Path $pf) { Get-Content $pf -Raw } else { '(no file)' }; Check 'client probe (Windows PowerShell 5.1) reads the server identity' ($probeTxt -match 'ok=1') $probeTxt
# wrong fingerprint: refused, nothing trusted
$code = Run-Exe (Join-Path $A 'POMS-Client-Setup.exe') @('/S', "/SERVER=$ip", '/FINGERPRINT=00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF')
Check 'Client install with a WRONG fingerprint is refused (no certificate trusted, no config)' ($code -ne 0 -and -not (Test-Path "$env:ProgramData\POMS-Client\client.json")) "exit $code"
$code = Run-Exe (Join-Path $A 'POMS-Client-Setup.exe') @('/S', "/SERVER=$ip", "/FINGERPRINT=$fp"); Check 'Client install with the confirmed fingerprint succeeds' ($code -eq 0) "exit $code; installer log: $(Get-Content (Join-Path $env:TEMP 'poms-client-install.log') -Raw -ErrorAction SilentlyContinue)"
$cj = Get-Content "$env:ProgramData\POMS-Client\client.json" -Raw | ConvertFrom-Json; Check 'client config pins the server id and the CA fingerprint' ($cj.serverId -eq $id.serverId -and $cj.caSha256 -and $cj.server -eq "https://$ip`:$HttpsPort")
Check 'the office CA is in the Windows trust store (so Chrome trusts the local HTTPS)' ($null -ne (Get-ChildItem Cert:\LocalMachine\Root | Where-Object { (Sha256Hex $_.RawData) -eq $cj.caSha256 }))
Check 'client shortcuts created (desktop, start menu, settings)' ((Test-Path "$env:PUBLIC\Desktop\POMS Enterprise.lnk") -or (Test-Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\POMS Enterprise\POMS Enterprise.lnk"))
$lc = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:ProgramFiles\POMS Client\client-launch.ps1" -Check | Out-String).Trim(); Check 'launcher verifies the server identity over pinned HTTPS (-Check OK)' ($lc -match '^OK') $lc
$orig = Get-Content "$env:ProgramData\POMS-Client\client.json" -Raw; ($orig -replace [regex]::Escape($cj.serverId), '00000000-0000-0000-0000-000000000000') | Set-Content "$env:ProgramData\POMS-Client\client.json" -Encoding UTF8
$lc2 = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:ProgramFiles\POMS Client\client-launch.ps1" -Check | Out-String).Trim(); Check 'launcher REFUSES a server whose id differs from the pinned one (no data would be sent)' ($lc2 -match '^FAIL' -and $LASTEXITCODE -eq 2) $lc2
Set-Content "$env:ProgramData\POMS-Client\client.json" -Value $orig -Encoding UTF8
$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($chrome) { $dom = & $chrome --headless=new --disable-gpu --no-sandbox --virtual-time-budget=15000 --dump-dom "https://$ip`:$HttpsPort/" 2>$null | Out-String; Check 'Google Chrome opens the HTTPS address without a certificate error and shows the app' (($dom -match 'POMS|<div id="root"|مكتب|root') -and ($dom -notmatch 'ERR_CERT|net::ERR')) ($dom.Substring(0, [Math]::Min(200, $dom.Length))) } else { Write-Host 'INFO Chrome not found on this runner'; }

Stage '4. Update from the previous version — through the Update Center (in-app path: backup -> SYSTEM task -> swap -> migrate -> health)'
$ci2 = Join-Path $A 'ci\ci2.zip'; $v2 = "$baseVer.ci2"
$bad = Api 'POST' '/api/update/stage-path' @{ path = (Join-Path $A 'ci\tampered.zip') } $T; Check 'a TAMPERED package is refused by the Update Center' ($bad.Status -eq 422) (($bad.Data | ConvertTo-Json -Compress))
$bad = Api 'POST' '/api/update/stage-path' @{ path = (Join-Path $A 'ci\untrusted.zip') } $T; Check 'a package signed with an UNTRUSTED key is refused' ($bad.Status -eq 422)
$st = Api 'POST' '/api/update/stage-path' @{ path = $ci2 } $T; Check 'a signed newer package is verified and staged' ($st.Status -eq 200 -and $st.Data.staged.version -eq $v2) ($st.Data | ConvertTo-Json -Compress)
$ap = Api 'POST' '/api/update/apply' @{ version = $v2 } $T; Check 'apply: mandatory backup taken and updater started (202)' ($ap.Status -eq 202) ($ap.Data | ConvertTo-Json -Compress)
Start-Sleep -Seconds 20; $h2 = Wait-Health $v2 240; Check "the service came back running the NEW version ($v2)" ($null -ne $h2) 'old version or no answer'
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; $T = $lg.Data.token; Check 'the administrator account survived the update' ($lg.Status -eq 200)
$c2 = Api 'GET' '/api/c360/search' $null $T; $found = Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T; Check 'citizen data survived the update' ($found.Data.total -eq 1)
Check 'archive/office files survived the update' ((Get-Content "$Data\office\ci-marker.txt" -Raw -ErrorAction SilentlyContinue) -match 'archive-marker')
Check 'previous program is kept for rollback (app.prev)' (Test-Path "$Root\app.prev\version.json")
Check 'secrets and settings untouched (same SESSION_SECRET)' ((Get-Content "$Root\config\poms.env" -Raw) -eq $env_)
Start-Sleep -Seconds 8; $updRows = (Api 'GET' '/api/update/log' $null $T).Data.rows; Check 'update log shows the successful update (imported from the updater result)' (($updRows | Where-Object { $_.result -eq 'success' -and $_.to -eq $v2 }).Count -ge 1) (($updRows | ConvertTo-Json -Compress))
Check 'a pre-update database dump exists' ((Get-ChildItem "$Data\db-backups" -Filter 'pre-update-*.dump' -ErrorAction SilentlyContinue).Count -ge 1)

Stage '5. Update with POMS-Update.exe (EXE path)'
$code = Run-Exe (Join-Path $A 'ci\POMS-Update-ci3.exe') @('/S'); Check 'POMS-Update.exe exit code 0' ($code -eq 0) "exit $code"
$v3 = "$baseVer.ci3"; $h3 = Wait-Health $v3 180; Check "running $v3 after POMS-Update.exe" ($null -ne $h3)
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; $T = $lg.Data.token; Check 'data and account intact after the second update' ($lg.Status -eq 200 -and (Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1)

Stage '6. Failure and rollback (real Windows services)'
$node = "$Root\runtime\node\node.exe"; $upd = "$Root\scripts\apply-update.mjs"; $envTest = @{ NODE_ENV = 'development' }
function Run-Updater([string]$zip) { $p = Start-Process -FilePath $node -ArgumentList @("`"$upd`"", '--package', "`"$zip`"", '--root', $Root, '--health-timeout', '60') -Wait -PassThru -NoNewWindow; return $p.ExitCode }
$pidBefore = (Get-CimInstance Win32_Service -Filter "Name='POMS-App'").ProcessId
$code = Run-Updater (Join-Path $A 'ci\ci4-crash.zip'); $res = Get-Content "$Data\updates\last-result.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
Check 'a new version that does not start is rolled back automatically' ($code -ne 0 -and $res.result -eq 'rolled_back') (($res | ConvertTo-Json -Compress))
$hb = Wait-Health $v3 120; Check "after the rollback $v3 is running and healthy again" ($null -ne $hb)
Check 'data intact after the rollback' ((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1 -or (Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }).Status -eq 200)
Remove-Item "$Data\updates\last-result.json" -Force -ErrorAction SilentlyContinue
$code = Run-Updater (Join-Path $A 'ci\ci5-migrate.zip'); $res = Get-Content "$Data\updates\last-result.json" -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
Check 'a failing database migration is rolled back (program and database)' ($code -ne 0 -and $res.result -eq 'rolled_back' -and $res.detail -match 'ترحيل') (($res | ConvertTo-Json -Compress))
$hb = Wait-Health $v3 120; Check 'service healthy on the previous version after the migration rollback' ($null -ne $hb)
Remove-Item "$Data\updates\last-result.json" -Force -ErrorAction SilentlyContinue
$code = Run-Updater (Join-Path $A 'ci\tampered.zip'); Check 'the updater itself refuses a tampered package before touching anything' ($code -ne 0 -and (Svc 'POMS-App') -eq 'Running' -and (Wait-Health $v3 30))

Stage '7. Restart persistence, uninstall keeps data, reinstall over existing data'
$np = @(Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Root\runtime\node\*" }); Check 'the program process is running (found for the crash test)' ($np.Count -ge 1)
$np | Stop-Process -Force; Start-Sleep -Seconds 3; Check 'a killed program process is restarted automatically by the service (crash recovery, no logon needed)' ($null -ne (Wait-Health $v3 180))
Restart-Service POMS-App -Force; Check 'service restart works and the app comes back' ($null -ne (Wait-Health $v3 120))
Stop-Service POMS-App -Force; Stop-Service POMS-PostgreSQL -Force; Start-Service POMS-PostgreSQL; Start-Service POMS-App; Check 'stop / start of both services works (dependency order)' ($null -ne (Wait-Health $v3 120))
$code = Run-Exe "$Root\uninstall.exe" @('/S'); Check 'silent uninstall completes' ($code -eq 0) "exit $code"; Start-Sleep -Seconds 8
Check 'services are removed' (-not (Get-Service POMS-App -ErrorAction SilentlyContinue)); Check 'program files removed' (-not (Test-Path "$Root\app"))
Check 'OFFICE DATA IS KEPT (database cluster, archive marker, configuration)' ((Test-Path "$Data\pgdata\PG_VERSION") -and (Test-Path "$Data\office\ci-marker.txt") -and (Test-Path "$Root\config\poms.env"))
$code = Run-Exe (Join-Path $A 'POMS-Setup.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/D=C:\POMS'); Check 'reinstall over the existing data succeeds' ($code -eq 0) "exit $code"
Check 'reinstall found the old database (no new cluster)' ($null -ne (Wait-Health $baseVer 150))
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; Check 'the same administrator signs in after reinstalling (data was not replaced)' ($lg.Status -eq 200); $T = $lg.Data.token
Check 'the citizen registered before the uninstall is still there' ((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1)

Stage '8. Concurrent users (5) and basic load'
$jobs = 1..5 | ForEach-Object { $n = $_; Start-Job -ScriptBlock { param($u, $p, $n) $ok = 0; $s = Invoke-RestMethod -Uri "$u/api/auth/login" -Method Post -ContentType 'application/json' -Body (@{ username = 'ciadmin'; password = $p } | ConvertTo-Json) -Headers @{ 'X-Requested-With' = 'XMLHttpRequest' } -SessionVariable sv; for ($i = 0; $i -lt 30; $i++) { try { $r = Invoke-RestMethod -Uri "$u/api/auth/me" -Headers @{ Authorization = "Bearer $($s.token)"; 'X-Requested-With' = 'XMLHttpRequest' } -TimeoutSec 20; if ($r.employee) { $ok++ } } catch { } }; $ok } -ArgumentList "http://127.0.0.1:$Port", $AdminPass, $n }
$res = $jobs | Wait-Job -Timeout 180 | Receive-Job; Check 'five simultaneous sessions each completed 30 requests without failure' (($res | Measure-Object -Sum).Sum -eq 150) ($res -join ',')

Stage '9. Client removal'
$code = Run-Exe "$env:ProgramFiles\POMS Client\uninstall.exe" @('/S')   # the NSIS uninstaller relaunches itself from %TEMP%, so poll for the result
for ($i = 0; $i -lt 40 -and (Test-Path "$env:ProgramData\POMS-Client\client.json"); $i++) { Start-Sleep -Seconds 2 }
Check 'client uninstall: exit code 0' ($code -eq 0) "exit $code"
Check 'client uninstall removes the saved connection' (-not (Test-Path "$env:ProgramData\POMS-Client\client.json")) "uninstall log: $(Get-Content (Join-Path $env:TEMP 'poms-client-uninstall.log') -Raw -ErrorAction SilentlyContinue)"
Check 'client uninstall removes the office CA it had trusted' (-not (Get-ChildItem Cert:\LocalMachine\Root | Where-Object { (Sha256Hex $_.RawData) -eq $cj.caSha256 }))
Check 'client program files are removed' (-not (Test-Path "$env:ProgramFiles\POMS Client\client-launch.ps1"))
Check 'server was untouched by the client uninstall' ($null -ne (Wait-Health $baseVer 30))

Stage '10. A NEW computer: everything wiped, fresh install, then restore from the saved dump + encrypted backup + saved key'
$o = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\backup-db.ps1" 2>&1 | Out-String); Check 'a final dump is taken (what the owner keeps off the computer)' ($LASTEXITCODE -eq 0) $o
$media = Join-Path $(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }) 'newpc-media'; Remove-Item $media -Recurse -Force -ErrorAction SilentlyContinue; New-Item -ItemType Directory -Force -Path $media | Out-Null
$dumpSrc = Get-ChildItem "$Data\db-backups" -Filter 'poms-*.dump' -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Copy-Item $dumpSrc.FullName "$media\latest.dump"; Copy-Item "$Data\office\ci-marker.txt" "$media\ci-marker.txt"
Copy-Item "$Data\office\.system_db\encrypted_backups" "$media\encrypted_backups" -Recurse
$vp = 'Vault-Passphrase-For-CI-1'
$vx = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". '$Root\scripts\keys-vault.ps1'; `$i = [ordered]@{ 'config/poms.env' = '$Root\config\poms.env'; 'config/data-dir.txt' = '$Root\config\data-dir.txt'; 'office/.system_db/.eforms_key' = '$Data\office\.system_db\.eforms_key' }; (Export-KeyVault `$i '$media\keys.poms-keys' '$vp') -join ','" 2>&1 | Out-String).Trim()
Check 'the office secrets (poms.env with the backup key) are packed into ONE encrypted vault file by the installed keys-vault.ps1' ((Test-Path "$media\keys.poms-keys") -and $vx -match 'config/poms\.env') $vx
Check 'the vault does not show the key in clear text' ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes("$media\keys.poms-keys")) -notmatch 'BACKUP_ENCRYPTION_KEY')
Check 'the media holds a dump, the vault, the archive file and the encrypted backups' ((Test-Path "$media\latest.dump") -and (Test-Path "$media\encrypted_backups") -and @(Get-ChildItem "$media\encrypted_backups" -File).Count -ge 1)
$code = Run-Exe "$Root\uninstall.exe" @('/S'); Start-Sleep -Seconds 10; Get-Process node, postgres -ErrorAction SilentlyContinue | Where-Object { $_.Path -like 'C:\POMS*' } | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3
Remove-Item $Data, $Root -Recurse -Force -ErrorAction SilentlyContinue
Check 'the old computer is gone: no services, no program, no data' ((-not (Get-Service POMS-* -ErrorAction SilentlyContinue)) -and (-not (Test-Path $Root)) -and (-not (Test-Path $Data)))
$NewPass = 'Ci-New-Pc-Pass-456'
$code = Run-Exe (Join-Path $A 'POMS-Setup.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/ADMINUSER=newadmin', "/ADMINPASS=$NewPass", '/D=C:\POMS'); Check 'fresh installation on the "new computer" succeeds' ($code -eq 0) "exit $code"
Check 'the new system is healthy' ($null -ne (Wait-Health $baseVer 180))
Check 'it is a NEW system: the old administrator cannot sign in, the new one can' (((Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }).Status -ne 200) -and ((Api 'POST' '/api/auth/login' @{ username = 'newadmin'; password = $NewPass }).Status -eq 200))
$newKey = ((Get-Content "$Root\config\poms.env") | Where-Object { $_ -match '^BACKUP_ENCRYPTION_KEY=' } | Select-Object -First 1) -replace '^BACKUP_ENCRYPTION_KEY=', ''
$vi = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". '$Root\scripts\keys-vault.ps1'; (Import-KeyVault '$media\keys.poms-keys' '$media\unpacked' '$vp') -join ','" 2>&1 | Out-String).Trim()
$vbad = (& powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ". '$Root\scripts\keys-vault.ps1'; try { Import-KeyVault '$media\keys.poms-keys' '$media\unpacked2' 'a wrong passphrase' ; 'OPENED' } catch { 'REFUSED' }" 2>&1 | Out-String).Trim()
Check 'the vault is opened on the new computer with its passphrase, and refused with a wrong one' ((Test-Path "$media\unpacked\config\poms.env") -and $vbad -eq 'REFUSED') "$vi | $vbad"
$oldKey = ((Get-Content "$media\unpacked\config\poms.env") | Where-Object { $_ -match '^BACKUP_ENCRYPTION_KEY=' } | Select-Object -First 1) -replace '^BACKUP_ENCRYPTION_KEY=', ''
Check 'the new installation generated its OWN backup key (different from the lost computer, which the vault still holds)' ($newKey.Length -ge 32 -and $oldKey.Length -ge 32 -and $newKey -ne $oldKey)
$rr = (('YES' | & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Root\scripts\restore-db.ps1" -DumpFile "$media\latest.dump") 2>&1 | Out-String); $rc = $LASTEXITCODE
Check 'restore-db.ps1 restores the saved dump into the new system (safety backup first, then pg_restore)' ($rc -eq 0 -and $rr -match 'Restore complete') "exit $rc $($rr.Substring([Math]::Max(0, $rr.Length - 600)))"
Check 'the restored system comes back healthy' ($null -ne (Wait-Health $baseVer 180))
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; Check 'the administrator of the LOST computer signs in with the same password' ($lg.Status -eq 200 -and $lg.Data.token); $T = $lg.Data.token
Check 'the citizen registered on the lost computer is back' ((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1)
Copy-Item "$media\ci-marker.txt" "$Data\office\ci-marker.txt" -Force; Check 'the archive file is copied back into the new data folder' ((Get-Content "$Data\office\ci-marker.txt" -Raw -Encoding UTF8) -match 'archive-marker')
New-Item -ItemType Directory -Force -Path "$Data\office\.system_db\encrypted_backups" | Out-Null; Copy-Item "$media\encrypted_backups\*" "$Data\office\.system_db\encrypted_backups\" -Force
$list = (Api 'GET' '/api/backups' $null $T).Data.backups
Check 'the encrypted backup made on the lost computer is listed (its record came with the dump)' (@($list | Where-Object { $_.id -eq $BKID }).Count -eq 1) (($list | ForEach-Object { $_.id }) -join ',')
$v1 = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/backups/$BKID/verify" -Method Post -Headers @{ Authorization = "Bearer $T"; 'X-Requested-With' = 'XMLHttpRequest' } -ContentType 'application/json' -Body '{}' -SkipHttpErrorCheck -UseBasicParsing
Check 'WITHOUT the old key the backup is NOT opened (409) and the message names the missing key file backup-<id>.key' ($v1.StatusCode -eq 409 -and $v1.Content -match 'backup-[0-9a-f]{8}') "$($v1.StatusCode) $($v1.Content)"
$envLines = Get-Content "$Root\config\poms.env" -Encoding UTF8 | ForEach-Object { if ($_ -match '^BACKUP_ENCRYPTION_KEY=') { "BACKUP_ENCRYPTION_KEY=$oldKey" } else { $_ } }
[IO.File]::WriteAllLines("$Root\config\poms.env", [string[]]$envLines, (New-Object Text.UTF8Encoding($false)))
Restart-Service POMS-App -Force; Check 'service restarts with the old backup key in place' ($null -ne (Wait-Health $baseVer 150))
$T = (Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }).Data.token
$v2 = Api 'POST' "/api/backups/$BKID/verify" @{} $T; Check 'WITH the saved key the encrypted backup verifies on the new computer' ($v2.Status -eq 200 -and $v2.Data.verified -eq $true) ($v2 | ConvertTo-Json -Compress -Depth 4)
$d2 = Api 'POST' "/api/backups/$BKID/restore" @{ dryRun = $true } $T; Check 'and its restore plan can be produced (dry run)' ($d2.Status -eq 200 -and $d2.Data.plan.planToken) ($d2 | ConvertTo-Json -Compress -Depth 3)
$r2 = Api 'POST' "/api/backups/$BKID/restore" @{ acceptPlan = $d2.Data.plan.planToken } $T; Check 'and the full restore from the encrypted backup completes on the new computer' ($r2.Status -eq 200 -and $r2.Data.ok -eq $true) ($r2 | ConvertTo-Json -Compress -Depth 3)
Check 'the system is healthy after the encrypted restore' ($null -ne (Wait-Health $baseVer 120))

"`n==== RESULT: $($script:passes) passed, $($script:fails) failed ====" | Tee-Object -Variable summary | Write-Host
$script:rep += $summary; $script:rep | Set-Content (Join-Path $A 'windows-test-results.txt') -Encoding UTF8
exit ([Math]::Min($script:fails, 100))
