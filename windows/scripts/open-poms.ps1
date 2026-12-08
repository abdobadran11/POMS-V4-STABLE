# Opens POMS on the SERVER computer in Google Chrome, but only once the service really answers.
# Why: right after Windows starts (or after an update) the service needs a moment; opening the browser at once shows an error page or an empty window. This waits (a small "starting" window is shown only if it has to
# wait), then opens Chrome in application mode; if the service does not come up, it says what to check instead of opening a blank browser.
#   open-poms.ps1 [-Port 3000] [-WaitSeconds 120] [-Check]      (-Check: only report, do not open the browser; used by the tests)
param([int]$Port = 3000, [int]$WaitSeconds = 120, [switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
function Say([string]$msg, [string]$title = 'POMS') { [void][System.Windows.Forms.MessageBox]::Show($msg, $title, 'OK', 'Warning', 'Button1', 'RtlReading, RightAlign') }
function Healthy { try { (Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/health" -TimeoutSec 3).status -eq 'ok' } catch { $false } }

$wait = $null; $end = (Get-Date).AddSeconds($WaitSeconds); $ok = Healthy
while (-not $ok -and (Get-Date) -lt $end) {
    if (-not $Check -and -not $wait) {
        $wait = New-Object System.Windows.Forms.Form; $wait.Text = 'POMS'; $wait.Width = 380; $wait.Height = 110; $wait.StartPosition = 'CenterScreen'; $wait.TopMost = $true; $wait.RightToLeft = 'Yes'; $wait.RightToLeftLayout = $true; $wait.ControlBox = $false; $wait.FormBorderStyle = 'FixedDialog'
        $lbl = New-Object System.Windows.Forms.Label; $lbl.Text = 'جارٍ تشغيل نظام POMS... يرجى الانتظار لحظات.'; $lbl.Dock = 'Fill'; $lbl.TextAlign = 'MiddleCenter'; $wait.Controls.Add($lbl); $wait.Show()
    }
    for ($i = 0; $i -lt 8; $i++) { if ($wait) { [System.Windows.Forms.Application]::DoEvents() }; Start-Sleep -Milliseconds 250 }
    $ok = Healthy
}
if ($wait) { $wait.Close() }
if (-not $ok) {
    $st = (Get-Service -Name 'POMS-PostgreSQL', 'POMS-App' -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Name): $($_.Status)" }) -join "`n"
    $m = "خدمة POMS لا تستجيب على المنفذ $Port.`n`nحالة الخدمات:`n$st`n`nما العمل:`n1) انتظر دقيقة ثم أعد فتح البرنامج.`n2) إن بقيت الحالة غير «Running» فافتح «لوحة التحكم (خدمات النظام)» من قائمة ابدأ ← POMS Enterprise وشغّل الخدمات.`n3) إن استمرت المشكلة فراجع دليل تشخيص الأعطال أو أبلغ مسؤول النظام."
    if ($Check) { Write-Output "NOT-READY $st"; exit 2 }
    Say $m 'POMS — الخدمة لا تستجيب'; exit 2
}
if ($Check) { Write-Output "READY port=$Port"; exit 0 }
$chrome = @((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue).'(default)', "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) { Say "متصفح Google Chrome غير مثبت على هذا الجهاز. هو المتصفح المعتمد لنظام POMS؛ ثبّته من موقع Google ثم أعد فتح البرنامج.`n`nيمكنك مؤقتًا فتح العنوان http://localhost:$Port في أي متصفح." 'POMS — Google Chrome مطلوب'; exit 3 }
Start-Process -FilePath $chrome -ArgumentList "--app=http://localhost:$Port"
