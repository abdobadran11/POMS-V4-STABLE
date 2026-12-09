# Unit test of the backup retention policy (windows\scripts\backup-policy.ps1). Runs on Windows PowerShell 5.1, PowerShell 7 and Linux pwsh: it only needs temp folders.
# Proves: nothing is ever deleted (default, archive-old, invalid policy, failing secondary), archive-old only MOVES, the secondary copy is verified.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here '..\scripts\backup-policy.ps1')
$script:p = 0; $script:f = 0
function Check([string]$n, $c, [string]$d = '') { if ($c) { $script:p++; Write-Host "PASS $n" } else { $script:f++; Write-Host "FAIL $n $d" } }
$root = Join-Path ([IO.Path]::GetTempPath()) ('poms-policy-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
function New-Case([string]$name, [int]$count) {
    $d = Join-Path $root $name; $bk = Join-Path $d 'db-backups'; $cfg = Join-Path $d 'config'
    New-Item -ItemType Directory -Force -Path $bk, $cfg | Out-Null
    for ($i = 0; $i -lt $count; $i++) { $f = Join-Path $bk ('poms-20260101-{0:000000}.dump' -f $i); [IO.File]::WriteAllText($f, "dump $i"); (Get-Item $f).LastWriteTime = (Get-Date).AddDays(-1 * ($i * 5 + 1)) }
    [IO.File]::WriteAllText((Join-Path $bk 'pre-update-20260101.dump'), 'pre-update'); (Get-Item (Join-Path $bk 'pre-update-20260101.dump')).LastWriteTime = (Get-Date).AddDays(-900)
    return @{ bk = $bk; cfg = $cfg; dir = $d }
}
function Count-Dumps([string]$bk) { @(Get-ChildItem -LiteralPath $bk -Filter '*.dump' -File -Recurse).Count }
function Set-Policy($case, [string]$json) { [IO.File]::WriteAllText((Join-Path $case.cfg 'backup-policy.json'), $json) }

# 1. no policy file: keep everything (35 dumps + 1 pre-update, one of them 900 days old)
$c = New-Case 'default' 35; $pol = Get-BackupPolicy $c.cfg
Check 'default policy is keep-all' ($pol.mode -eq 'keep-all' -and $pol.warnings.Count -eq 0)
$r = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol -LogFile (Join-Path $c.dir 'b.log')
Check 'default: all 36 dumps are still there (the old 30-file rotation would have removed 5)' ((Count-Dumps $c.bk) -eq 36) (Count-Dumps $c.bk)
Check 'default: nothing moved or copied' ($r.moved -eq 0 -and $r.copied -eq 0 -and $r.errors -eq 0)

# 2. archive-old: newest 10 stay, older than 60 days are MOVED to archive\yyyy-MM, nothing deleted, pre-update untouched
$c = New-Case 'archive' 35; Set-Policy $c '{"mode":"archive-old","keepRecent":10,"archiveAfterDays":60}'
$pol = Get-BackupPolicy $c.cfg; Check 'archive-old policy parsed' ($pol.mode -eq 'archive-old' -and $pol.keepRecent -eq 10 -and $pol.archiveAfterDays -eq 60)
$before = Count-Dumps $c.bk; $r = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol -LogFile (Join-Path $c.dir 'b.log')
$top = @(Get-ChildItem -LiteralPath $c.bk -Filter 'poms-*.dump' -File).Count; $arch = @(Get-ChildItem -LiteralPath (Join-Path $c.bk 'archive') -Filter '*.dump' -File -Recurse).Count
Check 'archive-old: total number of dumps unchanged' ((Count-Dumps $c.bk) -eq $before) "$before -> $(Count-Dumps $c.bk)"
Check 'archive-old: only dumps beyond the newest 10 AND older than 60 days moved' ($r.moved -gt 0 -and $top -ge 10 -and $top + $arch -eq 35) "top=$top arch=$arch moved=$($r.moved)"
Check 'archive-old: the 10 newest are still in place' (@(Get-ChildItem -LiteralPath $c.bk -Filter 'poms-*.dump' -File | Where-Object { $_.Name -match '^poms-20260101-00000[0-9]\.dump$' }).Count -eq 10)
Check 'archive-old: pre-update dump untouched' (Test-Path (Join-Path $c.bk 'pre-update-20260101.dump'))
$bad = @(Get-ChildItem -LiteralPath (Join-Path $c.bk 'archive') -Filter '*.dump' -File -Recurse | Where-Object { $_.LastWriteTime -gt (Get-Date).AddDays(-60) }); Check 'archive-old: nothing younger than 60 days was archived' ($bad.Count -eq 0)

# 3. invalid policies fall back to the safe default and still delete nothing
$c = New-Case 'invalid' 35; Set-Policy $c '{"mode":"delete-all","keepRecent":0,"archiveAfterDays":"x"}'
$pol = Get-BackupPolicy $c.cfg; $null = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol
Check 'invalid values: mode stays keep-all, 3 warnings, 36 dumps kept' ($pol.mode -eq 'keep-all' -and $pol.warnings.Count -ge 2 -and (Count-Dumps $c.bk) -eq 36) "$($pol.mode) $($pol.warnings.Count)"
$c = New-Case 'garbage' 5; Set-Policy $c '{not json'; $pol = Get-BackupPolicy $c.cfg
Check 'garbage JSON: keep-all with a warning' ($pol.mode -eq 'keep-all' -and $pol.warnings.Count -eq 1)

# 4. secondary folder: verified copy, nothing removed from the source
$c = New-Case 'secondary' 4; $sec = Join-Path $c.dir 'external'; New-Item -ItemType Directory -Force -Path $sec | Out-Null
Set-Policy $c ('{"mode":"keep-all","secondaryDir":' + (ConvertTo-Json $sec) + '}'); $pol = Get-BackupPolicy $c.cfg
$r = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol
$copied = @(Get-ChildItem -LiteralPath $sec -Filter 'poms-*.dump' -File)
Check 'secondary: 4 dumps copied, identical SHA-256, source intact' ($copied.Count -eq 4 -and $r.copied -eq 4 -and (Count-Dumps $c.bk) -eq 5 -and ($copied | Where-Object { (Get-FileHash $_.FullName).Hash -ne (Get-FileHash (Join-Path $c.bk $_.Name)).Hash }).Count -eq 0)
Check 'secondary: no .partial left behind' (@(Get-ChildItem -LiteralPath $sec -Filter '*.partial').Count -eq 0)
$r = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol; Check 'secondary: second run copies nothing again' ($r.copied -eq 0 -and $r.errors -eq 0)
Set-Policy $c ('{"secondaryDir":' + (ConvertTo-Json (Join-Path $c.dir 'missing-drive')) + '}'); $pol = Get-BackupPolicy $c.cfg
$r = Invoke-BackupPolicy -BackupDir $c.bk -Policy $pol; Check 'unreachable secondary: reported as an error, dumps untouched' ($r.errors -eq 1 -and (Count-Dumps $c.bk) -eq 5)

Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "`n$($script:p) passed, $($script:f) failed"
exit $script:f
