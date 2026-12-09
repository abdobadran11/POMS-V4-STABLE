# Backup retention policy for the daily database dumps (data\db-backups\poms-*.dump).
# SAFE BY DESIGN: nothing here ever deletes a database backup. The default (no policy file) keeps every dump forever.
#   mode "keep-all"    (default)  keep everything in place; the free-space watch of the System Center warns the manager before the disk fills.
#   mode "archive-old"            MOVE (never delete) dumps that are BOTH beyond the newest keepRecent AND older than archiveAfterDays into data\db-backups\archive\yyyy-MM\.
#   secondaryDir (optional)       copy every dump to another folder/disk (external drive, network share), verified by SHA-256 before it counts as copied.
# The policy lives in config\backup-policy.json. Invalid values are ignored with a warning (the safe default applies). Dumps named pre-update-*.dump are never touched.
#   backup-policy.ps1 -Show                                         print the active policy
#   backup-policy.ps1 -Set -Mode archive-old -KeepRecent 60 -ArchiveAfterDays 180 [-SecondaryDir E:\poms-backups]
# This file is also dot-sourced by backup-db.ps1 and by the policy tests (it must stay free of Windows-only calls at load time).
param([switch]$Show, [switch]$Set, [string]$Mode = '', [int]$KeepRecent = 0, [int]$ArchiveAfterDays = 0, [string]$SecondaryDir = '__unset__')

function Get-BackupPolicy([string]$ConfigDir) {
    $p = [ordered]@{ mode = 'keep-all'; keepRecent = 30; archiveAfterDays = 90; secondaryDir = ''; warnings = @() }
    $file = Join-Path $ConfigDir 'backup-policy.json'
    if (-not (Test-Path -LiteralPath $file)) { return $p }
    $j = $null
    try { $j = (Get-Content -LiteralPath $file -Raw -Encoding UTF8) | ConvertFrom-Json } catch { }
    if ($null -eq $j) { $p.warnings += 'backup-policy.json is not valid JSON: the safe default (keep-all) applies'; return $p }
    if ($null -ne $j.mode) {
        if (@('keep-all', 'archive-old') -contains [string]$j.mode) { $p.mode = [string]$j.mode }
        else { $p.warnings += "unknown mode '$($j.mode)': keep-all applies" }
    }
    foreach ($spec in @(@('keepRecent', 1, 100000), @('archiveAfterDays', 7, 36500))) {
        $name = $spec[0]; $value = $j.$name
        if ($null -eq $value) { continue }
        $n = 0
        if ([int]::TryParse([string]$value, [ref]$n) -and $n -ge $spec[1] -and $n -le $spec[2]) { $p[$name] = $n }
        else { $p.warnings += "$name must be a whole number from $($spec[1]) to $($spec[2]): the default ($($p[$name])) applies" }
    }
    if ($null -ne $j.secondaryDir -and ([string]$j.secondaryDir).Trim() -ne '') { $p.secondaryDir = ([string]$j.secondaryDir).Trim() }
    return $p
}

function Write-BackupLog([string]$LogFile, [string]$Message) {
    $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    if ($LogFile) { try { Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 } catch { } }
}

# Applies the policy. Returns @{ moved; copied; errors }. Never deletes a *.dump (the only file it ever removes is its own unfinished *.partial copy in the secondary folder).
function Invoke-BackupPolicy([string]$BackupDir, $Policy, [string]$LogFile = '', [datetime]$Now = (Get-Date)) {
    $result = @{ moved = 0; copied = 0; errors = 0 }
    foreach ($w in $Policy.warnings) { Write-BackupLog $LogFile "policy warning: $w" }
    if ($Policy.mode -eq 'archive-old') {
        $dumps = @(Get-ChildItem -LiteralPath $BackupDir -Filter 'poms-*.dump' -File | Sort-Object LastWriteTime -Descending)
        $cutoff = $Now.AddDays(-1 * [int]$Policy.archiveAfterDays)
        $candidates = @($dumps | Select-Object -Skip ([int]$Policy.keepRecent) | Where-Object { $_.LastWriteTime -lt $cutoff })
        foreach ($f in $candidates) {
            try {
                $dir = Join-Path (Join-Path $BackupDir 'archive') $f.LastWriteTime.ToString('yyyy-MM')
                New-Item -ItemType Directory -Force -Path $dir | Out-Null
                $target = Join-Path $dir $f.Name
                if (Test-Path -LiteralPath $target) { $target = Join-Path $dir ('{0}-dup{1:yyyyMMddHHmmss}{2}' -f $f.BaseName, $Now, $f.Extension) }
                $size = $f.Length
                Move-Item -LiteralPath $f.FullName -Destination $target
                if ((Test-Path -LiteralPath $target) -and (Get-Item -LiteralPath $target).Length -eq $size -and -not (Test-Path -LiteralPath $f.FullName)) { $result.moved++; Write-BackupLog $LogFile "archived (moved, not deleted): $($f.Name) -> $target" }
                else { $result.errors++; Write-BackupLog $LogFile "ERROR: could not confirm the move of $($f.Name); nothing was deleted" }
            } catch { $result.errors++; Write-BackupLog $LogFile "ERROR moving $($f.Name): $($_.Exception.Message) (nothing was deleted)" }
        }
    }
    if ($Policy.secondaryDir) {
        if (-not (Test-Path -LiteralPath $Policy.secondaryDir)) { $result.errors++; Write-BackupLog $LogFile "ERROR: secondary folder '$($Policy.secondaryDir)' is not reachable: dumps were NOT copied (they stay here)" }
        else {
            $all = @(Get-ChildItem -LiteralPath $BackupDir -Filter 'poms-*.dump' -File -Recurse | Sort-Object LastWriteTime -Descending)
            foreach ($f in $all) {
                $dest = Join-Path $Policy.secondaryDir $f.Name
                if (Test-Path -LiteralPath $dest) { continue }
                $partial = $dest + '.partial'
                try {
                    Copy-Item -LiteralPath $f.FullName -Destination $partial -Force
                    $a = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash; $b = (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash
                    if ($a -eq $b) { Move-Item -LiteralPath $partial -Destination $dest; $result.copied++; Write-BackupLog $LogFile "copied and verified (SHA-256): $($f.Name) -> $($Policy.secondaryDir)" }
                    else { $result.errors++; Write-BackupLog $LogFile "ERROR: copy of $($f.Name) failed the SHA-256 check; the original is untouched"; Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue }
                } catch { $result.errors++; Write-BackupLog $LogFile "ERROR copying $($f.Name): $($_.Exception.Message)"; Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue }
            }
        }
    }
    return $result
}

if ($Show -or $Set) {
    . "$PSScriptRoot\common.ps1"
    $file = Join-Path $PomsConfig 'backup-policy.json'
    if ($Set) {
        Assert-Admin
        $cur = Get-BackupPolicy $PomsConfig
        if ($Mode) { $cur.mode = $Mode }
        if ($KeepRecent -gt 0) { $cur.keepRecent = $KeepRecent }
        if ($ArchiveAfterDays -gt 0) { $cur.archiveAfterDays = $ArchiveAfterDays }
        if ($SecondaryDir -ne '__unset__') { $cur.secondaryDir = $SecondaryDir }
        $out = [ordered]@{ mode = $cur.mode; keepRecent = $cur.keepRecent; archiveAfterDays = $cur.archiveAfterDays; secondaryDir = $cur.secondaryDir }
        $tmp = Join-Path $env:TEMP 'poms-backup-policy-check'; New-Item -ItemType Directory -Force -Path $tmp | Out-Null
        [IO.File]::WriteAllText((Join-Path $tmp 'backup-policy.json'), ($out | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        $check = Get-BackupPolicy $tmp
        if ($check.warnings.Count -gt 0) { throw ('Not saved: ' + ($check.warnings -join '; ')) }
        [IO.File]::WriteAllText($file, ($out | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        Write-Host "Saved $file"
    }
    $pol = Get-BackupPolicy $PomsConfig
    Write-Host ("mode={0} keepRecent={1} archiveAfterDays={2} secondaryDir='{3}'" -f $pol.mode, $pol.keepRecent, $pol.archiveAfterDays, $pol.secondaryDir)
    foreach ($w in $pol.warnings) { Write-Host "warning: $w" }
    Write-Host 'No policy ever deletes a backup: "archive-old" only moves older dumps into db-backups\archive.'
}
