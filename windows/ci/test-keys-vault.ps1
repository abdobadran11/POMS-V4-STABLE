# Unit test of windows\scripts\keys-vault.ps1 (the office secrets vault). Works on Windows PowerShell 5.1, PowerShell 7 and Linux pwsh. Synthetic secrets only.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. (Join-Path $here '..\scripts\keys-vault.ps1')
function J { [IO.Path]::Combine([string[]]$args) }
$script:p = 0; $script:f = 0
function Check([string]$n, $c, [string]$d = '') { if ($c) { $script:p++; Write-Host "PASS $n" } else { $script:f++; Write-Host "FAIL $n $d" } }
function Throws([scriptblock]$b) { try { & $b; return $false } catch { return $true } }
$t = Join-Path ([IO.Path]::GetTempPath()) ('poms-vault-test-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Force -Path (J $t 'src') | Out-Null
$secret = 'BACKUP_ENCRYPTION_KEY=' + ('ab12' * 16); [IO.File]::WriteAllText((J $t 'src' 'poms.env'), "SESSION_SECRET=zzzz`n$secret`n"); [IO.File]::WriteAllText((J $t 'src' 'data-dir.txt'), 'C:\POMS-Data'); [IO.File]::WriteAllBytes((J $t 'src' 'eforms'), [byte[]](1..200))
$items = [ordered]@{ 'config/poms.env' = (J $t 'src' 'poms.env'); 'config/data-dir.txt' = (J $t 'src' 'data-dir.txt'); 'office/.system_db/.eforms_key' = (J $t 'src' 'eforms'); 'keyring/missing.key' = (J $t 'src' 'does-not-exist') }
$pass = 'correct horse battery staple'
$stored = Export-KeyVault $items (J $t 'vault.poms-keys') $pass
Check 'export stores the three existing files and skips the missing one' ($stored.Count -eq 3 -and $stored -notcontains 'keyring/missing.key') ($stored -join ',')
$raw = [IO.File]::ReadAllBytes((J $t 'vault.poms-keys')); $txt = [Text.Encoding]::ASCII.GetString($raw)
Check 'the vault file shows neither the key nor the file names in clear text' ($txt -notmatch 'ab12ab12' -and $txt -notmatch 'SESSION_SECRET' -and $txt -notmatch 'poms\.env')
Check 'the vault starts with the POMSKEY1 marker' ($txt.StartsWith('POMSKEY1'))
Check 'export refuses to overwrite an existing vault' (Throws { Export-KeyVault $items (J $t 'vault.poms-keys') $pass })
Check 'a short passphrase is refused' (Throws { Export-KeyVault $items (J $t 'short.poms-keys') 'short' })
$names = Import-KeyVault (J $t 'vault.poms-keys') (J $t 'restored') $pass
Check 'import restores every file' ((Test-Path (J $t 'restored' 'config' 'poms.env')) -and (Test-Path (J $t 'restored' 'office' '.system_db' '.eforms_key')) -and (Test-Path (J $t 'restored' 'MANIFEST.txt'))) ($names -join ',')
Check 'restored poms.env is byte-identical (the backup key survives)' ((Get-FileHash (J $t 'restored' 'config' 'poms.env')).Hash -eq (Get-FileHash (J $t 'src' 'poms.env')).Hash)
Check 'restored binary key file is identical' ((Get-FileHash (J $t 'restored' 'office' '.system_db' '.eforms_key')).Hash -eq (Get-FileHash (J $t 'src' 'eforms')).Hash)
Check 'the manifest lists SHA-256 digests only (no secret values)' ((Get-Content (J $t 'restored' 'MANIFEST.txt') -Raw) -match '[0-9a-f]{64}  config/poms.env' -and (Get-Content (J $t 'restored' 'MANIFEST.txt') -Raw) -notmatch 'ab12ab12')
Check 'a wrong passphrase is refused' (Throws { Import-KeyVault (J $t 'vault.poms-keys') (J $t 'r2') 'wrong passphrase here' })
Check 'a wrong passphrase wrote nothing' (-not (Test-Path (J $t 'r2')))
$bad = [byte[]]$raw.Clone(); $bad[60] = $bad[60] -bxor 1; [IO.File]::WriteAllBytes((J $t 'damaged.poms-keys'), $bad)
Check 'a single flipped bit in the file is detected (integrity check)' (Throws { Import-KeyVault (J $t 'damaged.poms-keys') (J $t 'r3') $pass })
[IO.File]::WriteAllText((J $t 'notvault.bin'), 'hello world, this is not a vault file at all, just text padding padding'); Check 'a random file is rejected' (Throws { Import-KeyVault (J $t 'notvault.bin') (J $t 'r4') $pass })
Check 'import refuses a non-empty destination' (Throws { Import-KeyVault (J $t 'vault.poms-keys') (J $t 'restored') $pass })
Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "`n$($script:p) passed, $($script:f) failed"; exit $script:f
