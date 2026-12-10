# POMS Client helper used by the installer and by the settings shortcut.
#   -Action Discover                  scans the local network (/24 of every private adapter) for POMS servers on the given port; prints one "host|name|version" line per server found
#   -Action Probe   -Server <addr>    normalises the address, reads the PUBLIC identity (product, server id, version, certificate fingerprint) and writes KEY=VALUE lines to -OutFile
#   -Action Install -Server <url> -ServerId <id> -CaSha256 <fingerprint> [-Version x]   downloads the office CA, REFUSES it unless its SHA-256 equals the fingerprint the user confirmed,
#                                      adds it to the Windows trust store (it is name-constrained to private addresses) and saves the connection settings (pinned server id + CA)
param(
    [Parameter(Mandatory)][ValidateSet('Discover', 'Probe', 'Install', 'Uninstall')][string]$Action,
    [string]$Server = '', [string]$ServerId = '', [string]$CaSha256 = '', [string]$Version = '', [string]$OutFile = '', [int]$Port = 3000, [switch]$SkipTrust
)
$ErrorActionPreference = 'Stop'
$ConfigDir = Join-Path $env:ProgramData 'POMS-Client'; $ConfigFile = Join-Path $ConfigDir 'client.json'

function Normalize-Address([string]$a) {
    $a = $a.Trim().TrimEnd('/'); if ($a -notmatch '^https?://') { $a = "http://$a" }
    $u = [Uri]$a; $p = if ($a -match '^https?://[^/]+:\d+') { $u.Port } elseif ($u.Scheme -eq 'https') { 443 } else { $Port }
    return "$($u.Scheme)://$($u.Host):$p"
}
function Sha256Hex([byte[]]$bytes) { $h = [Security.Cryptography.SHA256]::Create(); try { return ([BitConverter]::ToString($h.ComputeHash($bytes))).Replace('-', '') } finally { $h.Dispose() } }
function Get-Json([string]$url, [int]$timeout = 6) { return Invoke-RestMethod -Uri $url -TimeoutSec $timeout -UseBasicParsing }
function Write-Out([hashtable]$kv) { $lines = foreach ($k in $kv.Keys) { "$k=$($kv[$k])" }; if ($OutFile) { [IO.File]::WriteAllLines($OutFile, [string[]]$lines, (New-Object Text.UTF8Encoding($false))) } else { $lines } }

switch ($Action) {
    'Discover' {
        . (Join-Path $PSScriptRoot 'client-discovery.ps1')
        $found = @(foreach ($address in (Find-PomsLanAddress $Port)) {
            try {
                $id = Get-Json "http://${address}:$Port/api/system/identity" 2
                if ($id.product -ceq 'POMS Enterprise') { "$address|$($id.office)|$($id.version)" }
            } catch { }
        })
        if ($found.Count) { $found | Select-Object -Unique; break }
        $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.PrefixLength -ge 16 }
        foreach ($ip in $ips) {
            $base = ($ip.IPAddress -split '\.')[0..2] -join '.'
            $tasks = 1..254 | ForEach-Object { $h = "$base.$_"; $c = New-Object Net.Sockets.TcpClient; [pscustomobject]@{ Host = $h; Client = $c; Task = $c.ConnectAsync($h, $Port) } }
            Start-Sleep -Milliseconds 900
            foreach ($t in $tasks) { if ($t.Task.IsCompleted -and -not $t.Task.IsFaulted -and $t.Client.Connected) { try { $id = Get-Json "http://$($t.Host):$Port/api/system/identity" 3; if ($id.product -eq 'POMS Enterprise') { $found += "$($t.Host)|$($id.office)|$($id.version)" } } catch { } } ; $t.Client.Close() }
        }
        $found | Select-Object -Unique
    }
    'Probe' {
        $result = [ordered]@{ ok = '0' }
        try {
            $addr = Normalize-Address $Server; $result.normalized = $addr
            $id = Get-Json "$addr/api/system/identity"
            if ($id.product -ne 'POMS Enterprise') { throw 'ليس خادم POMS' }
            $result.ok = '1'; $result.serverId = $id.serverId; $result.version = $id.version; $result.minClient = $id.minClient; $result.office = $id.office; $result.caSha256 = $id.caSha256
            $u = [Uri]$addr; $result.httpsUrl = if ($u.Scheme -eq 'https') { $addr } elseif ($id.caSha256) { "https://$($u.Host):$($u.Port + 343)" } else { '' }
        } catch { $result.error = $_.Exception.Message }
        Write-Out $result
    }
    'Install' {
        if (-not $Server -or -not $ServerId -or -not $CaSha256) { throw 'Server, ServerId and CaSha256 are required.' }
        $addr = Normalize-Address $Server; $u = [Uri]$addr; $http = "http://$($u.Host):$(if ($u.Scheme -eq 'https') { $u.Port - 343 } else { $u.Port })"
        New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
        $pem = Join-Path $ConfigDir 'poms-ca.crt'
        Invoke-WebRequest -Uri "$http/poms-ca.crt" -OutFile $pem -UseBasicParsing -TimeoutSec 15
        $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $pem
        $have = (Sha256Hex $cert.RawData).ToUpper(); $want = ($CaSha256 -replace '[^0-9A-Fa-f]', '').ToUpper()
        if ($have -ne $want) { Remove-Item $pem -Force; throw "بصمة الشهادة ($have) لا تطابق البصمة المؤكدة. لم تُثبَّت الشهادة." }
        if (-not $SkipTrust) {
            # LocalMachine\Root: the certificate authority is NAME-CONSTRAINED by the server (private IP ranges / localhost only), so it cannot vouch for any internet site.
            $store = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'; $store.Open('ReadWrite'); $store.Add($cert); $store.Close()
        }
        $cfg = [ordered]@{ server = $(if ($cert -and $u.Scheme -eq 'https') { $addr } else { "https://$($u.Host):$($u.Port + 343)" }); httpServer = $http; serverId = $ServerId; caSha256 = $want; installedVersion = $Version; savedAt = (Get-Date).ToString('o') }
        [IO.File]::WriteAllText($ConfigFile, ($cfg | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        Write-Output "OK $($cfg.server)"
    }
    'Uninstall' {
        # removes the office CA that THIS client added (matched by the pinned fingerprint) and the saved connection; every step is independent so one failure never blocks the others
        $ErrorActionPreference = 'Continue'
        $fp = ''
        try { if (Test-Path $ConfigFile) { $fp = ([string](Get-Content $ConfigFile -Raw | ConvertFrom-Json).caSha256).ToUpper() } } catch { Write-Output "config unreadable: $($_.Exception.Message)" }
        if ($fp) {
            try {
                $store = New-Object Security.Cryptography.X509Certificates.X509Store 'Root', 'LocalMachine'; $store.Open('ReadWrite')
                foreach ($c in @($store.Certificates)) { if ((Sha256Hex $c.RawData) -eq $fp) { $store.Remove($c); Write-Output "removed CA $($c.Thumbprint)" } }
                $store.Close()
            } catch { Write-Output "CA removal failed: $($_.Exception.Message)" }
        }
        try { Remove-Item $ConfigDir -Recurse -Force -ErrorAction Stop; Write-Output 'removed connection settings' } catch { Write-Output "settings removal failed: $($_.Exception.Message)" }
        Write-Output 'OK'
    }
}
