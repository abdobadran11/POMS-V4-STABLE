# Opens POMS in Google Chrome (--app) AFTER verifying the server: the saved server id must match and, over HTTPS, the certificate chain must end in the pinned office CA.
# Nothing is sent to a server that fails the check (no login page is even shown). Messages are in Arabic for the user; -Check only tests and prints.
param([switch]$Check)
$ErrorActionPreference = 'Stop'
if (-not $Check) { Add-Type -AssemblyName System.Windows.Forms }
. (Join-Path $PSScriptRoot 'client-discovery.ps1')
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
    if (errors != SslPolicyErrors.None || cert == null || chain == null || Pinned.Length != 64) return false;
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

function Get-OfficeIdentity([Uri]$address) {
    if ($address.Scheme -ne 'https') { return }
    try {
        $identity = Invoke-RestMethod -Uri ([Uri]::new($address, '/api/system/identity')) -MaximumRedirection 0 -TimeoutSec 3 -UseBasicParsing
        if ($identity.product -ceq 'POMS Enterprise' -and $identity.serverId -ceq $cfg.serverId) { return $identity }
    } catch { }
}

$original = [Uri]$cfg.server
$address = $original
while ($true) {
    # Each user's cache is only a hint. Every use still requires the enrolled certificate and identity.
    $cache = Join-Path $env:LOCALAPPDATA 'POMS-Client\last-address.txt'
    $cachedAddress = if (Test-Path $cache) { Get-Content -LiteralPath $cache -TotalCount 1 -ErrorAction SilentlyContinue }
    foreach ($candidate in (@($cachedAddress, $original.AbsoluteUri) | Select-Object -Unique)) {
        $parsed = $null
        if (-not [Uri]::TryCreate($candidate, [UriKind]::Absolute, [ref]$parsed) -or $parsed.Port -ne $original.Port) { continue }
        $id = Get-OfficeIdentity $parsed
        if ($id) { $address = $parsed; break }
    }
    if (-not $id -and $cfg.httpServer) {
        foreach ($ip in (Find-PomsLanAddress ([Uri]$cfg.httpServer).Port)) {
            $candidate = [Uri]::new("https://${ip}:$($original.Port)")
            $id = Get-OfficeIdentity $candidate
            if ($id) { $address = $candidate; break }
        }
    }
    if ($id) { break }
    if ($Check) { Write-Output 'FAIL no trusted office server reachable'; exit 3 }
    $r = [Windows.Forms.MessageBox]::Show("تعذر العثور على خادم المكتب المعتمد. تأكد أن الكمبيوتر الرئيسي يعمل وأنك على شبكة المكتب. إعادة المحاولة؟", 'POMS — الخادم غير متاح', 'RetryCancel', 'Warning', 'Button1', 'RtlReading,RightAlign')
    if ($r -ne 'Retry') { exit 3 }
}
if (-not $Check) {
    try {
        New-Item -ItemType Directory -Force (Split-Path $cache) | Out-Null
        Set-Content -LiteralPath $cache -Value $address.GetLeftPart([UriPartial]::Authority) -Encoding ASCII
    } catch { }
}
try { $installed = [Version](($cfg.installedVersion -split '-')[0]); $min = [Version](($id.minClient -split '-')[0]); if ($installed -lt $min) { Fail "نسخة هذا الجهاز ($($cfg.installedVersion)) أقدم من أدنى نسخة يدعمها الخادم ($($id.minClient)).`nثبّت أحدث POMS-Client-Setup من: $($address.GetLeftPart([UriPartial]::Authority))/downloads/POMS-Client-Setup.exe" 'POMS — يلزم تحديث برنامج العميل' } } catch { }
if ($Check) { Write-Output "OK server=$($address.GetLeftPart([UriPartial]::Authority)) version=$($id.version) office=$($id.office)"; exit 0 }
$chrome = @((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue).'(default)', "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $chrome) { Fail 'متصفح Google Chrome غير مثبت. هو المتصفح المعتمد لنظام POMS؛ ثبّته ثم أعد المحاولة.' 'POMS — Google Chrome مطلوب' }
Start-Process -FilePath $chrome -ArgumentList "--app=$($address.GetLeftPart([UriPartial]::Authority))"
