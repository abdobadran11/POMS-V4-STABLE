# POMS pre-installation check ("فحص المتطلبات"): is this computer able to run POMS, and will the installation NOT disturb anything that is already here?
# Read-only: it changes nothing. Exit code 0 = go (warnings may exist), 3 = at least one blocking problem. Output: one line per check ([OK] / [WARN] / [FAIL]), also written to -ReportFile.
param(
    [int]$Port = 3000, [int]$PgPort = 5433,
    [string]$InstallDir = 'C:\POMS', [string]$DataDir = 'C:\POMS-Data',
    [double]$MinProgramGB = 3, [double]$MinDataGB = 2,
    [switch]$Upgrade,            # an existing POMS installation will be updated in place: its own processes may hold the ports
    [string]$ReportFile = ''
)
$ErrorActionPreference = 'Continue'
$script:lines = @(); $script:blocking = 0
function Add-Result([string]$level, [string]$id, [string]$text) {
    if ($level -eq 'FAIL') { $script:blocking++ }
    $script:lines += ('[{0}] {1}: {2}' -f $level, $id, $text)
}
function Owner([int]$p) {
    $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $c) { return $null }
    $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
    $path = try { $proc.Path } catch { '' }
    [pscustomobject]@{ Name = if ($proc) { $proc.ProcessName } else { "PID $($c.OwningProcess)" }; Path = [string]$path; Address = [string]$c.LocalAddress; Ours = [bool]($path -and $InstallDir -and $path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase)) }
}

# 1) Windows version and architecture
$os = [Environment]::OSVersion.Version
if (-not [Environment]::Is64BitOperatingSystem) { Add-Result 'FAIL' 'windows' 'البرنامج يتطلب ويندوز 64 بت (x64).' }
elseif ($os.Major -lt 10 -or ($os.Major -eq 10 -and $os.Build -lt 17763)) { Add-Result 'FAIL' 'windows' "إصدار ويندوز ($($os.Major).$($os.Minor) بناء $($os.Build)) أقدم من المطلوب: ويندوز 10 (1809) أو أحدث، أو ويندوز 11." }
else { Add-Result 'OK' 'windows' "ويندوز $($os.Major) بناء $($os.Build) 64 بت." }

# 2) administrator rights (the installer is elevated; this protects a manual run)
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($admin) { Add-Result 'OK' 'admin' 'صلاحيات المسؤول متوفرة.' } else { Add-Result 'FAIL' 'admin' 'يلزم تشغيل المثبّت بصلاحيات المسؤول (تثبيت الخدمات وقاعدة البيانات).' }

# 3) free disk space for the program and for the data folder
function Free-GB([string]$path) {
    try { $full = [IO.Path]::GetFullPath($path); $root = [IO.Path]::GetPathRoot($full); if ($root -like '\\*') { return $null }; $d = New-Object IO.DriveInfo($root); if (-not $d.IsReady) { return $null }; [math]::Round($d.AvailableFreeSpace / 1GB, 1) } catch { $null }
}
foreach ($t in @(@('program', $InstallDir, $MinProgramGB, 'قرص البرنامج'), @('data', $DataDir, $MinDataGB, 'قرص البيانات'))) {
    $gb = Free-GB $t[1]
    if ($null -eq $gb) { Add-Result 'WARN' "disk-$($t[0])" "تعذّر قياس المساحة الحرة لمسار «$($t[1])» (مسار شبكة أو قرص غير جاهز)." }
    elseif ($gb -lt $t[2]) { Add-Result 'FAIL' "disk-$($t[0])" "$($t[3]): المتبقي $gb جيجابايت فقط والمطلوب $($t[2]) جيجابايت على الأقل." }
    else { Add-Result 'OK' "disk-$($t[0])" "$($t[3]): المتبقي $gb جيجابايت." }
}

# 4) ports: the web port and the PostgreSQL port must be free (or held by POMS itself when updating); the HTTPS and remote-manager ports only warn
$ports = @(@($Port, 'منفذ البرنامج', $true), @($PgPort, 'منفذ قاعدة البيانات PostgreSQL', $true), @(($Port + 343), 'منفذ HTTPS للشبكة المحلية', $false), @(($Port + 400), 'منفذ الإدارة عن بُعد (داخلي)', $false))
foreach ($p in $ports) {
    $o = Owner $p[0]
    if (-not $o) { Add-Result 'OK' "port-$($p[0])" "$($p[1]) $($p[0]) حر." }
    elseif ($Upgrade -and $o.Ours) { Add-Result 'OK' "port-$($p[0])" "$($p[1]) $($p[0]) يستخدمه POMS الحالي وسيُحدَّث في مكانه." }
    elseif ($p[2]) { Add-Result 'FAIL' "port-$($p[0])" "$($p[1]) $($p[0]) مستخدم من برنامج آخر ($($o.Name)). أغلقه أو اختر منفذًا آخر (/PORT= أو /PGPORT=)." }
    else { Add-Result 'WARN' "port-$($p[0])" "$($p[1]) $($p[0]) مستخدم من برنامج آخر ($($o.Name)): ميزة ذات صلة لن تعمل حتى يُحرَّر المنفذ." }
}

# 5) another database server on the usual PostgreSQL port is fine (POMS uses its own port and its own bundled server) - say so, so nobody worries
$o5432 = Owner 5432; if ($o5432 -and $PgPort -ne 5432) { Add-Result 'OK' 'other-postgres' "يوجد برنامج آخر على المنفذ 5432 ($($o5432.Name)): لن يتأثر، فPOMS يستخدم خادمه الخاص على المنفذ $PgPort." }

# 6) an existing installation and Google Chrome
$svc = Get-Service -Name 'POMS-App' -ErrorAction SilentlyContinue
if ($svc -and -not $Upgrade) { Add-Result 'WARN' 'existing' 'توجد خدمة POMS-App مثبتة بالفعل: سيُحدَّث البرنامج في مكانه مع بقاء البيانات.' }
elseif ($svc) { Add-Result 'OK' 'existing' 'تثبيت POMS موجود وسيُحدَّث في مكانه (البيانات والإعدادات تبقى).' }
$chrome = @((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue).'(default)', "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if ($chrome) { Add-Result 'OK' 'chrome' 'Google Chrome مثبت.' } else { Add-Result 'WARN' 'chrome' 'Google Chrome غير مثبت: هو المتصفح المعتمد. ثبّته ليعمل اختصار البرنامج.' }

# 7) the clock (certificates for the office network are issued from it)
if ((Get-Date).Year -lt 2024) { Add-Result 'WARN' 'clock' 'تاريخ الجهاز غير صحيح (قبل 2024): صحّحه قبل المتابعة لتصدر شهادات HTTPS بتواريخ سليمة.' } else { Add-Result 'OK' 'clock' 'تاريخ الجهاز معقول.' }

$script:lines | ForEach-Object { Write-Output $_ }
if ($ReportFile) { try { New-Item -ItemType Directory -Force -Path (Split-Path $ReportFile) | Out-Null; [IO.File]::WriteAllLines($ReportFile, $script:lines, (New-Object Text.UTF8Encoding($true))) } catch { } }
if ($script:blocking -gt 0) { Write-Output "RESULT: FAIL ($($script:blocking) blocking)"; exit 3 }
Write-Output 'RESULT: OK'; exit 0
