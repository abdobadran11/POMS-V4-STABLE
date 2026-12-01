# Used by the installer's client page: normalizes an address (adds http:// and port 3000) and checks the server.
# Prints the normalized URL; exit code 0 when the POMS server answered.
param([string]$Address = '')

$a = $Address.Trim().TrimEnd('/')
if ($a -notmatch '^https?://') { $a = "http://$a" }
try {
    $u = [Uri]$a
    $port = if ($a -match '^https?://[^/]+:\d+') { $u.Port } elseif ($u.Scheme -eq 'https') { 443 } else { 3000 }
    $a = "$($u.Scheme)://$($u.Host):$port"
} catch {
    Write-Output $a
    exit 2
}
Write-Output $a
try {
    $r = Invoke-RestMethod -Uri "$a/api/health" -TimeoutSec 5 -UseBasicParsing
    if ($r.status -eq 'ok') { exit 0 }
    exit 1
} catch {
    exit 1
}
