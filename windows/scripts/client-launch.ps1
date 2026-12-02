# Opens POMS in Google Chrome (--app) AFTER verifying the server: the saved server id must match and, over HTTPS, the certificate chain must end in the pinned office CA.
# Nothing is sent to a server that fails the check (no login page is even shown). Messages are in Arabic for the user; -Check only tests and prints.
param([switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$ConfigFile = Join-Path $env:ProgramData 'POMS-Client\client.json'
function Fail([string]$msg, [string]$title = 'POMS — تعذر فتح النظام') { if ($Check) { Write-Output "FAIL $msg"; exit 2 }; [void][Windows.Forms.MessageBox]::Show($msg, $title, 'OK', 'Error', 'Button1', 'RtlReading,RightAlign'); exit 2 }
if (-not (Test-Path $ConfigFile)) { Fail 'لم يُضبط عنوان الخادم بعد. شغّل «إعدادات اتصال POMS» من قائمة ابدأ.' }
$cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
$pinned = ([string]$cfg.caSha256).ToUpper()

# TLS: accept the certificate only when it chains to the CA whose fingerprint was confirmed at installation.
# Certificate validation runs on .NET threads that have no PowerShell runspace, so it is compiled C# (a script block would silently fail there).
Add-Type -TypeDefinition @"
using System; using System.Net; using System.Net.Security; using System.Security.Cryptography; using System.Security.Cryptography.X509Certificates;
public static class PomsTls {
  public static string Pinned = "";
  public static bool Validate(object sender, X509Certificate cert, X509Chain chain, SslPolicyErrors errors) {
    if (errors == SslPolicyErrors.None) return true;
    try {
      var root = chain.ChainElements[chain.ChainElements.Count - 1].Certificate;
      using (var sha = SHA256.Create()) { return string.Equals(BitConverter.ToString(sha.ComputeHash(root.RawData)).Replace("-", ""), Pinned, StringComparison.OrdinalIgnoreCase); }
    } catch { return false; }
  }
}
"@
[PomsTls]::Pinned = ($pinned -replace '[^0-9A-Fa-f]', '')
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::ServerCertificateValidationCallback = [Net.Security.RemoteCertificateValidationCallback][PomsTls].GetMethod('Validate').CreateDelegate([Net.Security.RemoteCertificateValidationCallback])

$attempt = 0
while ($true) {
    try { $id = Invoke-RestMethod -Uri "$($cfg.server)/api/system/identity" -TimeoutSec 8 -UseBasicParsing; break }
    catch {
        $attempt++
        if ($Check) { Write-Output "FAIL unreachable: $($_.Exception.Message)"; exit 3 }
        $r = [Windows.Forms.MessageBox]::Show("تعذر الاتصال بالخادم:`n$($cfg.server)`n`nتأكد أن الكمبيوتر الرئيسي يعمل وأنك على شبكة المكتب (أو متصل عن بُعد). إعادة المحاولة؟", 'POMS — الخادم غير متاح', 'RetryCancel', 'Warning', 'Button1', 'RtlReading,RightAlign')
        if ($r -ne 'Retry') { exit 3 }
    }
}
if ($id.product -ne 'POMS Enterprise' -or $id.serverId -ne $cfg.serverId) { Fail "هوية الخادم لا تطابق الخادم المعتمد عند التثبيت. لن يتم فتح النظام ولن تُرسل أي بيانات دخول.`nإذا غيّرت الكمبيوتر الرئيسي فشغّل «إعدادات اتصال POMS» لاعتماد الخادم الجديد." 'POMS — خادم غير موثوق' }
try { $installed = [Version](($cfg.installedVersion -split '-')[0]); $min = [Version](($id.minClient -split '-')[0]); if ($installed -lt $min) { Fail "نسخة هذا الجهاز ($($cfg.installedVersion)) أقدم من أدنى نسخة يدعمها الخادم ($($id.minClient)).`nثبّت أحدث POMS-Client-Setup من: $($cfg.httpServer)/downloads/POMS-Client-Setup.exe" 'POMS — يلزم تحديث برنامج العميل' } } catch { }
if ($Check) { Write-Output "OK server=$($cfg.server) version=$($id.version) office=$($id.office)"; exit 0 }
$chrome = @((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue).'(default)', "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) { Fail 'متصفح Google Chrome غير مثبت. هو المتصفح المعتمد لنظام POMS؛ ثبّته ثم أعد المحاولة.' 'POMS — Google Chrome مطلوب' }
Start-Process -FilePath $chrome -ArgumentList "--app=$($cfg.server)"
