# Update test on a CLEAN Windows machine (GitHub Actions windows runner) with the REAL release assets and a REAL connection to api.github.com (no fake GitHub, no test signing key).
# Run elevated with PowerShell 7. The base version is installed from POMS-Server-Setup.exe in -Artifacts and updated to -Expect:
#   -Mode stage   base = the published v4.1.0-trial.1 installer; the new signed package (POMS-Update-<Expect>.zip, still a DRAFT release) is taken from a file, like a USB stick.
#                 Also proves the real GitHub connection: a bad token is refused, the read-only token reaches the private repository.
#   -Mode github  base = the published v4.1.0-trial.1 installer; the Update Center finds <Expect> on GitHub, downloads it (SHA256 + Ed25519 with the real public key) and installs it.
#   -Mode picker  base = a build of the same code with a LOWER version number; the release list / version choice (the "Update software" screen) offers <Expect> from GitHub, the chosen tag is downloaded and installed.
# Environment: GH_UPDATE_TOKEN = the workflow's read-only token (never printed). It is applied by a loopback pass-through to the real api.github.com (see gh-forward.mjs): the app's own token field cannot hold an Actions token. Soft assertions: every check prints PASS/FAIL, the exit code is the number of failures.
param([ValidateSet('stage', 'github', 'picker')][string]$Mode = 'stage', [string]$Artifacts = '.', [string]$Expect = '4.1.0-trial.2', [string]$From = '4.1.0-trial.1', [string]$Repo = $(if ($env:GITHUB_REPOSITORY) { $env:GITHUB_REPOSITORY } else { 'abdobadran11/POMS-Enterprise' }))
$ErrorActionPreference = 'Continue'
$A = (Resolve-Path $Artifacts).Path; $Root = 'C:\POMS'; $Data = 'C:\POMS-Data'; $Port = 3000
$script:fails = 0; $script:passes = 0; $script:rep = @()
function Stage([string]$n) { Write-Host "`n========== $n ==========" -ForegroundColor Cyan; $script:rep += "== $n" }
function Check([string]$name, $cond, [string]$detail = '') { if ($cond) { $script:passes++; $m = "PASS $name" } else { $script:fails++; $m = "FAIL $name  $detail" }; Write-Host $m -ForegroundColor $(if ($cond) { 'Green' } else { 'Red' }); $script:rep += $m }
function Api([string]$method, [string]$path, $body = $null, [string]$token = '') {
    $h = @{ 'X-Requested-With' = 'XMLHttpRequest' }; if ($token) { $h['Authorization'] = "Bearer $token" }
    try { $p = @{ Uri = "http://127.0.0.1:$Port$path"; Method = $method; Headers = $h; UseBasicParsing = $true; TimeoutSec = 120 }
        if ($body -is [byte[]]) { $p.Body = $body; $p.ContentType = 'application/octet-stream' } elseif ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 8 -Compress)); $p.ContentType = 'application/json; charset=utf-8' }
        $r = Invoke-WebRequest @p; return [pscustomobject]@{ Status = [int]$r.StatusCode; Data = ($r.Content | ConvertFrom-Json -ErrorAction SilentlyContinue); Bytes = $r.Content } }
    catch { $code = try { [int]$_.Exception.Response.StatusCode } catch { 0 }; $txt = try { (New-Object IO.StreamReader($_.Exception.Response.GetResponseStream())).ReadToEnd() } catch { '' }; return [pscustomobject]@{ Status = $code; Data = ($txt | ConvertFrom-Json -ErrorAction SilentlyContinue); Error = $_.Exception.Message } }
}
function Wait-Health([string]$expectVersion = '', [int]$seconds = 150) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { $r = Api 'GET' '/api/health'; if ($r.Status -eq 200 -and $r.Data.status -eq 'ok' -and (-not $expectVersion -or $r.Data.version -eq $expectVersion)) { return $r.Data }; Start-Sleep -Seconds 3 }; return $null }
function Sha256Bytes([byte[]]$b) { $h = [Security.Cryptography.SHA256]::Create(); ([BitConverter]::ToString($h.ComputeHash($b))).Replace('-', '').ToLower() }
function Tamper([string]$src, [string]$dst) { Copy-Item $src $dst -Force; Add-Type -AssemblyName System.IO.Compression.FileSystem; $z = [IO.Compression.ZipFile]::Open($dst, 'Update'); $e = $z.GetEntry('app/server/server.js'); $ms = New-Object IO.MemoryStream; $s = $e.Open(); $s.CopyTo($ms); $s.Dispose(); $e.Delete(); $n = $z.CreateEntry('app/server/server.js'); $w = $n.Open(); $ms.Position = 0; $ms.CopyTo($w); $x = [Text.Encoding]::UTF8.GetBytes("`n// tampered after signing`n"); $w.Write($x, 0, $x.Length); $w.Dispose(); $z.Dispose() }
$AdminPass = 'Ci-Admin-Pass-123'; $tmp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }; $ghToken = $env:GH_UPDATE_TOKEN
$newTag = "v$Expect"; $expectBase = if ($Mode -eq 'picker') { $null } else { $From }

Stage "1. Install the base version ($Mode)"
Check 'runner starts clean (no POMS services)' (-not (Get-Service POMS-* -ErrorAction SilentlyContinue))
$p = Start-Process -FilePath (Join-Path $A 'POMS-Server-Setup.exe') -ArgumentList @('/S', '/MODE=server', '/DATADIR=C:\POMS-Data', '/OFFICE="مكتب الاختبار"', '/ADMINUSER=ciadmin', "/ADMINPASS=$AdminPass", '/ADMINNAME="مدير الاختبار"', '/D=C:\POMS') -Wait -PassThru
Check 'base installer exit code 0' ($p.ExitCode -eq 0) "exit $($p.ExitCode)"
$h = Wait-Health; Check 'base version answers the health check' ($null -ne $h) 'no answer'; $baseVer = $h.version
if ($expectBase) { Check "installed base version is the published $expectBase" ($baseVer -eq $expectBase) "$baseVer" } else { Check "base version ($baseVer) is lower than $Expect" ($baseVer -ne $Expect) }
$envTxt = Get-Content "$Root\config\poms.env" -Raw; Check 'no GitHub API override is configured: the REAL api.github.com is used' ($envTxt -notmatch 'POMS_GITHUB_API')

Stage '2. Office data that must survive (account, citizen, archive document, files)'
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; Check 'administrator signs in' ($lg.Status -eq 200 -and $lg.Data.token); $T = $lg.Data.token
$cit = Api 'POST' '/api/citizens' @{ fullName = 'مواطن اختبار التحديث'; age = 41; nationalId = '29001011234571'; phone = '01012345678'; governorate = 'القاهرة'; center = 'x'; detailedAddress = 'عنوان اختبار' } $T; Check 'citizen registered (dummy data)' ($cit.Status -eq 200) $cit.Error
$rnd = New-Object byte[] 1500000; (New-Object Random 42).NextBytes($rnd); $pre = [Text.Encoding]::UTF8.GetBytes('وثيقة أرشيف اختبار التحديث ')
$docBytes = New-Object byte[] ($pre.Length + $rnd.Length); [Array]::Copy($pre, 0, $docBytes, 0, $pre.Length); [Array]::Copy($rnd, 0, $docBytes, $pre.Length, $rnd.Length)   # `+` on two byte[] would give object[]
$docSha = Sha256Bytes $docBytes
$up = Api 'POST' ('/api/dms/upload?folder=root&name=' + [uri]::EscapeDataString('وثيقة-التحديث.bin')) $docBytes $T; $docId = $up.Data.document.id; Check 'archive document uploaded (1.5 MB)' ($up.Status -eq 200 -and $docId) "status $($up.Status) $($up.Error) $(($up.Data | ConvertTo-Json -Compress))"
Set-Content -Path "$Data\office\ci-marker.txt" -Value 'archive-marker-ملف' -Encoding UTF8
$dumpsBefore = @(Get-ChildItem "$Data\db-backups" -Filter 'pre-update-*.dump' -ErrorAction SilentlyContinue).Count

Stage '3. Real GitHub connection (api.github.com, private repository)'
Check 'read-only token is available to the test' ([bool]$ghToken)
$bad = ('ghp_' + ('x' * 36)); $r = Api 'PUT' '/api/update/token' @{ token = $bad } $T; Check 'a wrong token can be saved (format valid)' ($r.Status -eq 200)
$r = Api 'POST' '/api/update/check' $null $T; Check 'GitHub refuses the wrong token and the app says so (no update offered)' ($r.Status -eq 200 -and $r.Data.available -eq $false -and $r.Data.error -match 'الرمز غير صالح') (($r.Data | ConvertTo-Json -Compress))
# The app's token field accepts only personal-access-token formats; the token an Actions run holds (377 chars with dots) is refused by it. So the authenticated calls go through a pass-through to the REAL
# api.github.com that adds that token (windows/ci/gh-forward.mjs, GET /repos/<repo>/releases* only); the app reaches it with its normal HTTP client through POMS_GITHUB_API.
$fwScript = Join-Path $tmp 'gh-forward.mjs'; Copy-Item (Join-Path $PSScriptRoot 'gh-forward.mjs') $fwScript -Force; $fwLog = Join-Path $tmp 'gh-forward.log'; $fwErr = Join-Path $tmp 'gh-forward.err'
$env:GH_FORWARD_TOKEN = $ghToken; $env:GH_FORWARD_REPO = $Repo
$fw = Start-Process -FilePath "$Root\runtime\node\node.exe" -ArgumentList @("`"$fwScript`"", '8899') -PassThru -WindowStyle Hidden -RedirectStandardOutput $fwLog -RedirectStandardError $fwErr
Remove-Item Env:GH_FORWARD_TOKEN -ErrorAction SilentlyContinue
$up = $false; for ($i = 0; $i -lt 20 -and -not $up; $i++) { Start-Sleep -Milliseconds 500; try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 8899); $c.Close(); $up = $true } catch { } }; Check 'GitHub pass-through is listening on loopback' $up ((Get-Content $fwErr -Raw -ErrorAction SilentlyContinue))
$gh = Invoke-WebRequest -Uri 'http://127.0.0.1:8899/repos/NOT-THIS-REPO/releases' -UseBasicParsing -SkipHttpErrorCheck; Check 'the pass-through refuses any other repository' ($gh.StatusCode -eq 403)
[IO.File]::AppendAllText("$Root\config\poms.env", "`nPOMS_GITHUB_API=http://127.0.0.1:8899`n", (New-Object Text.UTF8Encoding($false)))
Restart-Service POMS-App; $hr = Wait-Health $baseVer 150; Check 'service restarted with the pass-through configured' ($null -ne $hr)
$envTxt = Get-Content "$Root\config\poms.env" -Raw   # new baseline: only this line differs from the installed configuration
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; $T = $lg.Data.token
# The BASE version may predate the current default update repository (rc.1 defaults to the old POMS-Enterprise repository, rc.2 to POMS-V4-STABLE): point the Update Center at THIS repository explicitly, as an administrator would.
$r = Api 'PUT' '/api/update/settings' @{ repo = $Repo; channel = 'prerelease'; autoCheck = $false; windowStart = '01:00'; windowEnd = '05:00' } $T; Check "the update repository is set to $Repo" ($r.Status -eq 200) (($r | ConvertTo-Json -Compress -Depth 3))
$r = Api 'PUT' '/api/update/token' @{ token = 'poms-ci-forwarder-placeholder' } $T; Check 'a (placeholder) token is saved; the pass-through supplies the real one' ($r.Status -eq 200 -and $r.Data.tokenSet -eq $true) "status $($r.Status) $(($r.Data | ConvertTo-Json -Compress))"
$r = Api 'POST' '/api/update/check' $null $T; Check 'the private repository is reached through real GitHub (no connection / authorisation error)' ($r.Status -eq 200 -and -not $r.Data.error) (($r.Data | ConvertTo-Json -Compress))
Check 'GitHub itself answered the release list with 200 (pass-through log)' ((Get-Content $fwLog -Raw -ErrorAction SilentlyContinue) -match '/releases -> 200') ((Get-Content $fwLog -Raw -ErrorAction SilentlyContinue))
if ($Mode -eq 'github') { Check "GitHub offers $Expect as the newest approved release" ($r.Data.available -eq $true -and $r.Data.version -eq $Expect) (($r.Data | ConvertTo-Json -Compress)) }
if ($Mode -eq 'picker') {
    $rel = Api 'GET' '/api/update/releases' $null $T; $it = $rel.Data.releases | Where-Object { $_.tag -eq $newTag }
    Check "release list (Update software screen) offers $newTag from GitHub" ($rel.Status -eq 200 -and $it) (($rel.Data | ConvertTo-Json -Compress -Depth 4))
    Check 'the offered release is a pre-release with a published SHA256 file and a size' ($it.prerelease -eq $true -and $it.hasSha -eq $true -and $it.sizeBytes -gt 1000000) (($it | ConvertTo-Json -Compress))
    Check 'nothing older than the installed version is offered' (-not ($rel.Data.releases | Where-Object { $_.version -eq $From })) (($rel.Data.releases | ForEach-Object { $_.version }) -join ',')
}

Stage "4. Get the package $Expect and verify it (SHA256 + Ed25519 signature with the real public key)"
if ($Mode -eq 'stage') {
    $zip = Join-Path $A "POMS-Update-$Expect.zip"; Check 'signed package file present' (Test-Path $zip)
    $tz = Join-Path $tmp 'tampered.zip'; Tamper $zip $tz; $r = Api 'POST' '/api/update/stage-path' @{ path = $tz } $T; Check 'a TAMPERED copy of the real package is refused' ($r.Status -eq 422) (($r.Data | ConvertTo-Json -Compress))
    $r = Api 'POST' '/api/update/stage-path' @{ path = $zip } $T; Check 'the real signed package is verified and staged' ($r.Status -eq 200 -and $r.Data.staged.version -eq $Expect) (($r.Data | ConvertTo-Json -Compress))
} else {
    $body = if ($Mode -eq 'picker') { @{ tag = $newTag } } else { @{} }
    $r = Api 'POST' '/api/update/download' $body $T; Check "downloaded from GitHub, SHA256 matches the published value and the signature is valid ($Expect)" ($r.Status -eq 200 -and $r.Data.staged.version -eq $Expect -and $r.Data.staged.source -eq 'github') "status $($r.Status) $(($r.Data | ConvertTo-Json -Compress))"
    $st = Api 'GET' '/api/update/status' $null $T; $stagedFile = $st.Data.staged.file; Check 'staged file exists on disk' ($stagedFile -and (Test-Path $stagedFile)) $stagedFile
    if ($stagedFile -and (Test-Path $stagedFile)) {
        Check 'staged file SHA256 equals the recorded value' ((Get-FileHash $stagedFile -Algorithm SHA256).Hash.ToLower() -eq $st.Data.staged.sha256)
        $tz = Join-Path $tmp 'tampered.zip'; Tamper $stagedFile $tz; $r2 = Api 'POST' '/api/update/stage-path' @{ path = $tz } $T; Check 'a TAMPERED copy of the downloaded package is refused' ($r2.Status -eq 422) (($r2.Data | ConvertTo-Json -Compress))
        Check 'the verified package is still the staged one after the refusal' ((Api 'GET' '/api/update/status' $null $T).Data.staged.version -eq $Expect)
    }
}

Stage "5. Install: backup -> SYSTEM task -> swap -> migrate -> health ($baseVer -> $Expect)"
$ap = Api 'POST' '/api/update/apply' @{ version = $Expect } $T; Check 'apply: mandatory backup taken and updater started (202)' ($ap.Status -eq 202) (($ap.Data | ConvertTo-Json -Compress))
Start-Sleep -Seconds 20; $h2 = Wait-Health $Expect 300; Check "the service came back running the NEW version ($Expect)" ($null -ne $h2) 'old version or no answer'
$lg = Api 'POST' '/api/auth/login' @{ username = 'ciadmin'; password = $AdminPass }; $T = $lg.Data.token; Check 'the administrator account survived the update' ($lg.Status -eq 200)
Check 'citizen data survived the update' ((Api 'POST' '/api/c360/search' @{ q = '29001011234571'; pageSize = 5 } $T).Data.total -eq 1)
$back = Api 'GET' "/api/dms/documents/$docId/content" $null $T; $backBytes = if ($back.Bytes -is [byte[]]) { $back.Bytes } else { $null }
Check 'archive document survived the update and is byte-identical (SHA256)' ($back.Status -eq 200 -and $backBytes -and (Sha256Bytes $backBytes) -eq $docSha) "status $($back.Status)"
Check 'archive/office files survived the update' ((Get-Content "$Data\office\ci-marker.txt" -Raw -ErrorAction SilentlyContinue) -match 'archive-marker')
Check 'previous program is kept for rollback (app.prev)' (Test-Path "$Root\app.prev\version.json")
Check 'secrets and settings untouched (poms.env identical)' ((Get-Content "$Root\config\poms.env" -Raw) -eq $envTxt)
Check 'a pre-update database dump was created' (@(Get-ChildItem "$Data\db-backups" -Filter 'pre-update-*.dump' -ErrorAction SilentlyContinue).Count -gt $dumpsBefore)
Start-Sleep -Seconds 8; $rows = (Api 'GET' '/api/update/log' $null $T).Data.rows; Check 'update log shows the successful update' (($rows | Where-Object { $_.result -eq 'success' -and $_.to -eq $Expect }).Count -ge 1) (($rows | ConvertTo-Json -Compress))
$dg = (Api 'GET' '/api/system/diagnostics' $null $T).Data; Check 'diagnostics after the update: no failed check' (-not ($dg.items | Where-Object { $_.status -eq 'fail' })) (($dg.items | Where-Object { $_.status -eq 'fail' } | ForEach-Object { "$($_.id): $($_.detail)" }) -join ' | ')
Check 'diagnostics after the update: program integrity ok' (($dg.items | Where-Object { $_.id -eq 'integrity' }).status -eq 'ok') (($dg.items | Where-Object { $_.id -eq 'integrity' }).detail)

Stage "6. After the update ($Expect): the new screen's API works against real GitHub"
$stt = Api 'GET' '/api/update/status' $null $T; Check 'the saved token survived (tokenSet)' ($stt.Data.tokenSet -eq $true)
$rel = Api 'GET' '/api/update/releases' $null $T; Check 'release list answers (no error) and offers nothing newer than the installed version' ($rel.Status -eq 200 -and -not $rel.Data.error -and $rel.Data.current -eq $Expect -and @($rel.Data.releases).Count -eq 0) (($rel.Data | ConvertTo-Json -Compress -Depth 4))
$r = Api 'POST' '/api/update/check' $null $T; Check 'check for update: connected, up to date' ($r.Status -eq 200 -and -not $r.Data.error -and $r.Data.available -eq $false) (($r.Data | ConvertTo-Json -Compress))

$script:rep += "== GitHub pass-through log (real api.github.com responses)"; $script:rep += (Get-Content $fwLog -ErrorAction SilentlyContinue)
"`n==== RESULT ($Mode): $($script:passes) passed, $($script:fails) failed ====" | Tee-Object -Variable summary | Write-Host
$script:rep += $summary; $script:rep | Set-Content (Join-Path $A "update-real-results-$Mode.txt") -Encoding UTF8
exit ([Math]::Min($script:fails, 100))
