# Upgrade test on a CLEAN Windows machine (GitHub Actions windows runner): the PUBLISHED previous installer is installed, office data is created, then the NEW POMS-Setup.exe is run
# OVER THE LIVE INSTALLATION (no uninstall), exactly as the owner is told to do in windows\docs\guides\12. Proves the data, accounts, secrets, archive and backups survive and that
# the runtimes (Node, PostgreSQL, OpenSSL) really move to the pinned versions. Run elevated with PowerShell 7. Artifacts folder must hold:
#   POMS-Server-Setup.exe = the previous published installer (-From),   POMS-Setup-new.exe = the new installer (-Expect).
param([string]$Artifacts = '.', [string]$Expect = '4.2.0-rc.2', [string]$From = '4.2.0-rc.1', [string]$NodeVersion = '24.24.0', [string]$PgVersion = '18.7', [string]$NewSha256 = '7fc077174483f199d97e133a2b99f33573bea4b8959d8c837c0fec8fa9fa5355', [string]$Repo = $(if ($env:GITHUB_REPOSITORY) { $env:GITHUB_REPOSITORY } else { 'abdobadran11/POMS-V4-STABLE' }))
$ErrorActionPreference = 'Continue'
$A = (Resolve-Path $Artifacts).Path; $Root = 'C:\POMS'; $Data = 'C:\POMS-Data'; $Port = 3000
$script:fails = 0; $script:passes = 0; $script:rep = @()
function Stage([string]$n) { Write-Host "`n========== $n ==========" -ForegroundColor Cyan; $script:rep += "== $n" }
function Check([string]$name, $cond, [string]$detail = '') { if ($cond) { $script:passes++; $m = "PASS $name" } else { $script:fails++; $m = "FAIL $name  $detail" }; Write-Host $m -ForegroundColor $(if ($cond) { 'Green' } else { 'Red' }); $script:rep += $m }
function Info([string]$m) { Write-Host "INFO $m" -ForegroundColor Yellow; $script:rep += "INFO $m" }
function Api([string]$method, [string]$path, $body = $null, [string]$token = '') {
    $h = @{ 'X-Requested-With' = 'XMLHttpRequest' }; if ($token) { $h['Authorization'] = "Bearer $token" }
    try { $p = @{ Uri = "http://127.0.0.1:$Port$path"; Method = $method; Headers = $h; UseBasicParsing = $true; TimeoutSec = 120 }
        if ($body -is [byte[]]) { $p.Body = $body; $p.ContentType = 'application/octet-stream' } elseif ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 8 -Compress)); $p.ContentType = 'application/json; charset=utf-8' }
        $r = Invoke-WebRequest @p; return [pscustomobject]@{ Status = [int]$r.StatusCode; Data = ($r.Content | ConvertFrom-Json -ErrorAction SilentlyContinue); Bytes = $r.Content } }
    catch { $code = try { [int]$_.Exception.Response.StatusCode } catch { 0 }; $txt = try { (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch { '' }; return [pscustomobject]@{ Status = $code; Data = ($txt | ConvertFrom-Json -ErrorAction SilentlyContinue); Error = $_.Exception.Message } }
}
function Wait-Health([string]$expectVersion = '', [int]$seconds = 150) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { $r = Api 'GET' '/api/health'; if ($r.Status -eq 200 -and $r.Data.status -eq 'ok' -and (-not $expectVersion -or $r.Data.version -eq $expectVersion)) { return $r.Data }; Start-Sleep -Seconds 3 }; return $null }
function Sha256Bytes([byte[]]$b) { $h = [Security.Cryptography.SHA256]::Create(); ([BitConverter]::ToString($h.ComputeHash($b))).Replace('-', '').ToLower() }
function Run-Exe([string]$exe, [string[]]$arguments) { $p = Start-Process -FilePath $exe -ArgumentList $arguments -Wait -PassThru; return $p.ExitCode }
function Env-Line([string]$name) { (Get-Content "$Root\config\poms.env" -Encoding UTF8 | Where-Object { $_ -match "^\s*$name\s*=" } | Select-Object -First 1) }
$AdminPass = 'Ci-Admin-Pass-123'

Stage "1. Install the previous published version ($From)"
Check 'the new installer is exactly the published rc.2 file (SHA256)' ((Get-FileHash (Join-Path $A 'POMS-Setup-new.exe') -Algorithm SHA256).Hash.ToLower() -eq $NewSha256) ((Get-FileHash (Join-Path $A 'POMS-Setup-new.exe') -Algorithm SHA256).Hash)
Check 'runner starts clean (no POMS services)' (-not (Get-Service POMS-* -ErrorAction SilentlyContinue))
$code = Run-Exe (Join-Path $A 'POMS-Server-Setup.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/OFFICE="Test office"', '/ADMINUSER=ciadmin', "/ADMINPASS=$AdminPass", '/ADMINNAME="CI Admin"', '/D=C:\POMS')
Check 'previous installer exit code 0' ($code -eq 0) "exit $code"
$h = Wait-Health; Check 'previous version answers the health check' ($null -ne $h) 'no answer'; $baseVer = $h.version
Check "installed version is the published $From" ($baseVer -eq $From) "$baseVer"
$nodeBefore = (& "$Root\runtime\node\node.exe" --version); $pgBefore = (& "$Root\runtime\pgsql\bin\postgres.exe" --version)
Info "before: node $nodeBefore, $pgBefore"

Stage '2. Office data that must survive (dummy data only)'
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; Check 'administrator signs in' ($lg.Status -eq 200 -and $lg.Data.token); $T = $lg.Data.token
$cit = Api 'POST' '/api/citizens' @{ fullName = 'Upgrade Test Citizen'; age = 41; nationalId = '29001011234571'; phone = '01012345678'; governorate = 'Cairo'; center = 'x'; detailedAddress = 'test address' } $T; Check 'citizen registered' ($cit.Status -eq 200) $cit.Error
$rnd = New-Object byte[] 1500000; (New-Object Random 42).NextBytes($rnd); $docSha = Sha256Bytes $rnd
$up = Api 'POST' '/api/dms/upload?folder=root&name=upgrade-test.bin' $rnd $T; $docId = $up.Data.document.id; Check 'archive document uploaded (1.5 MB)' ($up.Status -eq 200 -and $docId) "status $($up.Status)"
Set-Content -Path "$Data\office\ci-marker.txt" -Value 'archive-marker' -Encoding UTF8
New-Item -ItemType Directory -Force -Path "$Data\db-backups" | Out-Null
foreach ($n in 1..3) { $f = "$Data\db-backups\poms-old-$n.dump"; Set-Content $f "old backup $n"; (Get-Item $f).LastWriteTime = (Get-Date).AddDays(-400 - $n) }
$envSession = Env-Line 'SESSION_SECRET'; $envBackup = Env-Line 'BACKUP_ENCRYPTION_KEY'; Check 'poms.env holds both secrets' ([bool]$envSession -and [bool]$envBackup)
$repoBefore = (Api 'GET' '/api/update/status' $null $T).Data.settings.repo; Info "update repository before: $repoBefore"
$dumpsBefore = @(Get-ChildItem "$Data\db-backups" -Filter '*.dump').Count

Stage "3. Run the NEW POMS-Setup.exe over the live installation (no uninstall) - $Expect"
$code = Run-Exe (Join-Path $A 'POMS-Setup-new.exe') @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/D=C:\POMS')
Check 'new installer over the live installation exits 0' ($code -eq 0) "exit $code"
$h2 = Wait-Health $Expect 300; Check "the service answers and runs the NEW version ($Expect)" ($null -ne $h2) 'old version or no answer'
Check 'both services are running and start automatically' (((Get-Service POMS-App).Status -eq 'Running') -and ((Get-Service POMS-PostgreSQL).Status -eq 'Running') -and ((Get-CimInstance Win32_Service -Filter "Name='POMS-App'").StartMode -eq 'Auto'))

Stage '4. Everything survived'
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; $T = $lg.Data.token; Check 'the same administrator signs in with the old password' ($lg.Status -eq 200)
Check 'citizen data survived' ((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1)
$back = Api 'GET' "/api/dms/documents/$docId/content" $null $T; $backBytes = if ($back.Bytes -is [byte[]]) { $back.Bytes } else { $null }
Check 'archive document survived and is byte-identical (SHA256)' ($back.Status -eq 200 -and $backBytes -and (Sha256Bytes $backBytes) -eq $docSha) "status $($back.Status)"
Check 'archive/office files survived' ((Get-Content "$Data\office\ci-marker.txt" -Raw -ErrorAction SilentlyContinue) -match 'archive-marker')
Check 'SESSION_SECRET and BACKUP_ENCRYPTION_KEY are unchanged (encrypted backups stay readable)' ((Env-Line 'SESSION_SECRET') -eq $envSession -and (Env-Line 'BACKUP_ENCRYPTION_KEY') -eq $envBackup)
Check 'no backup was removed' (@(Get-ChildItem "$Data\db-backups" -Filter '*.dump').Count -ge $dumpsBefore -and (Test-Path "$Data\db-backups\poms-old-1.dump") -and (Test-Path "$Data\db-backups\poms-old-3.dump"))
Check 'data folder unchanged (no second cluster or data folder was created)' ((Get-Content "$Root\config\data-dir.txt" -Raw).Trim() -eq $Data -and -not (Test-Path 'C:\POMS\data'))

Stage '5. Runtimes and settings moved to the new release'
$nodeAfter = (& "$Root\runtime\node\node.exe" --version); $pgAfter = (& "$Root\runtime\pgsql\bin\postgres.exe" --version)
Check "Node is now v$NodeVersion" ($nodeAfter -eq "v$NodeVersion") $nodeAfter
Check "PostgreSQL is now $PgVersion" ($pgAfter -match [regex]::Escape($PgVersion)) $pgAfter
Check 'WinSW is the pinned official binary' ((Get-FileHash "$Root\services\poms-app.exe" -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash.ToLower() -eq '05b82d46ad331cc16bdc00de5c6332c1ef818df8ceefcd49c726553209b3a0da') ((Get-FileHash "$Root\services\poms-app.exe" -Algorithm SHA256 -ErrorAction SilentlyContinue).Hash)
$repoAfter = (Api 'GET' '/api/update/status' $null $T).Data.settings.repo; Info "update repository after: $repoAfter"
Check 'the update repository default is the new stable repository (migration 0012), or the owner own choice was kept' ($repoAfter -eq $Repo -or ($repoBefore -and $repoBefore -ne 'abdobadran11/POMS-Enterprise' -and $repoAfter -eq $repoBefore)) $repoAfter
$dg = (Api 'GET' '/api/system/diagnostics' $null $T).Data; Check 'diagnostics: no failed check' (-not ($dg.items | Where-Object { $_.status -eq 'fail' })) (($dg.items | Where-Object { $_.status -eq 'fail' } | ForEach-Object { "$($_.id): $($_.detail)" }) -join '; ')
Check 'the daily backup task still exists' ([bool](Get-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -ErrorAction SilentlyContinue))
Start-ScheduledTask -TaskName 'POMS V4 Daily DB Backup'; Start-Sleep -Seconds 45
Check 'the daily backup runs on the new version and ADDS a dump (nothing deleted)' (@(Get-ChildItem "$Data\db-backups" -Filter '*.dump').Count -gt $dumpsBefore)
Check 'restart persistence: services come back after a restart of POMS-App' ((Restart-Service POMS-App -Force -PassThru) -and (Wait-Health $Expect 120))

Stage '6. For the report (not pass/fail): what the over-install leaves for rollback'
Info ("app.prev present: " + (Test-Path "$Root\app.prev"))
Info ("pre-update dump present: " + (@(Get-ChildItem "$Data\db-backups" -Filter 'pre-update-*.dump' -ErrorAction SilentlyContinue).Count -gt 0))
Info ("shortcuts: " + ((Get-ChildItem "$env:PUBLIC\Desktop", "$env:ProgramData\Microsoft\Windows\Start Menu\Programs" -Recurse -Filter '*POMS*.lnk' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name }) -join ', '))

"`n==== RESULT (setup over live install): $($script:passes) passed, $($script:fails) failed ====" | Tee-Object -Variable summary | Write-Host
$script:rep += $summary; $script:rep | Set-Content (Join-Path $A 'setup-over-results.txt') -Encoding UTF8
exit ([Math]::Min($script:fails, 100))
