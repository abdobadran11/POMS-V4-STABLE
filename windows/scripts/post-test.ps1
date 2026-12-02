# Post-install self test: services, database, web server, LAN/HTTPS, firewall, scheduled backup. Prints one line per check (PASS/FAIL/INFO) and exits 1 when something is broken.
. "$PSScriptRoot\common.ps1"
$ErrorActionPreference = 'Continue'
$envValues = Read-PomsEnv; $Port = [int]($envValues['PORT']); if (-not $Port) { $Port = 3000 }
$script:bad = 0
function Report([bool]$ok, [string]$name, [string]$detail = '') { if ($ok) { Write-Host "PASS  $name $detail" } else { Write-Host "FAIL  $name $detail"; $script:bad++ } }
foreach ($svc in @($PgServiceName, $AppServiceName)) { $s = Get-ServiceSafe $svc; Report ($s -and $s.Status -eq 'Running') "service $svc" $(if ($s) { "($($s.Status), start=$($s.StartType))" } else { '(missing)' }) }
$s = Get-ServiceSafe $AppServiceName; Report ($s -and $s.StartType -eq 'Automatic') 'server service starts automatically with Windows (no user logon needed)'
try { $h = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 10; Report ($h.status -eq 'ok') 'web server health' "(version $($h.version), $($h.database))" } catch { Report $false 'web server health' $_.Exception.Message }
try { $id = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/system/identity" -TimeoutSec 10; Report ($id.product -eq 'POMS Enterprise') 'server identity endpoint' "(id $($id.serverId.Substring(0,8))…)" } catch { Report $false 'server identity endpoint' $_.Exception.Message }
$pgPort = [int]($envValues['SQL_PORT']); $listeners = Get-NetTCPConnection -State Listen -LocalPort $pgPort -ErrorAction SilentlyContinue
Report ($listeners -and -not ($listeners | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' })) 'PostgreSQL listens on localhost only' "(port $pgPort)"
$fw = Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
if ($fw) { $prof = ($fw | Select-Object -First 1).Profile.ToString(); Report ($prof -notmatch 'Public' -and $prof -notmatch 'Any') 'firewall rule is for private/domain networks only' "($prof)" } else { Write-Host 'INFO  no firewall rule (standalone / LAN disabled)' }
$task = Get-ScheduledTask -TaskName 'POMS V4 Daily DB Backup' -ErrorAction SilentlyContinue; Report ($null -ne $task) 'daily database backup task'
$tlsDir = Join-Path $PomsOffice 'tls'
if ($fw) { Report (Test-Path (Join-Path $tlsDir 'server.crt')) 'local HTTPS certificate created (LAN mode)'; Report (Test-Path (Join-Path $OpensslBin 'openssl.exe')) 'bundled openssl present' }
Report (-not (Test-Path (Join-Path $PomsRoot 'runtime\cloudflared'))) 'no public tunnel component is installed'
$free = (Get-PSDrive -Name ($PomsData.Substring(0, 1)) -ErrorAction SilentlyContinue).Free; if ($free) { Report ($free -gt 2GB) 'free disk space on the data drive' ("{0:N1} GB" -f ($free / 1GB)) }
if ($script:bad -gt 0) { exit 1 } else { exit 0 }
