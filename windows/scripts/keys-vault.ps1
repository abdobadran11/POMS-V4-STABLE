# Safe custody of the office secrets: packs config\poms.env (SESSION_SECRET and BACKUP_ENCRYPTION_KEY, without which the encrypted backups cannot be opened), config\data-dir.txt,
# the e-forms vault key and any key-ring folder into ONE passphrase-protected file (AES-256-CBC + HMAC-SHA256, PBKDF2-SHA256 250,000 rounds) that you keep OFFLINE (USB stick kept away from the PC).
#   keys-vault.ps1 -Export <file.poms-keys>                        (asks for a passphrase twice; run as Administrator on the server PC)
#   keys-vault.ps1 -Import <file.poms-keys> -Destination <empty folder>    (unpacks into a NEW folder and lists it; nothing on the PC is touched)
#   keys-vault.ps1 -Import <file> -Destination <folder> -Apply     (also puts poms.env / data-dir.txt back into C:\POMS\config; the existing ones are kept as .bak-<time>)
# The passphrase is never stored. Lose the passphrase AND the PC = the keys are gone, so keep the passphrase in a different place from the file.
param([string]$Export = '', [string]$Import = '', [string]$Destination = '', [switch]$Apply)

$script:VaultMagic = [Text.Encoding]::ASCII.GetBytes('POMSKEY1')

function New-VaultKeys([string]$Passphrase, [byte[]]$Salt) {
    $kdf = New-Object Security.Cryptography.Rfc2898DeriveBytes($Passphrase, $Salt, 250000, [Security.Cryptography.HashAlgorithmName]::SHA256)
    try { $all = $kdf.GetBytes(64) } finally { $kdf.Dispose() }
    return @{ enc = $all[0..31]; mac = $all[32..63] }
}

function Join-Bytes([byte[][]]$Parts) { $m = New-Object IO.MemoryStream; foreach ($p in $Parts) { $m.Write($p, 0, $p.Length) }; return $m.ToArray() }

function Get-HmacBytes([byte[]]$Key, [byte[]]$Data) { $h = New-Object Security.Cryptography.HMACSHA256(, $Key); try { return $h.ComputeHash($Data) } finally { $h.Dispose() } }

# $Items: ordered map  name-inside-the-bundle -> file path.  Writes the encrypted bundle to $OutFile and returns the list of names stored.
function Export-KeyVault($Items, [string]$OutFile, [string]$Passphrase) {
    if ($Passphrase.Length -lt 12) { throw 'The passphrase must be at least 12 characters.' }
    if (Test-Path -LiteralPath $OutFile) { throw "Refusing to overwrite $OutFile" }
    Add-Type -AssemblyName System.IO.Compression
    $ms = New-Object IO.MemoryStream
    $zip = New-Object IO.Compression.ZipArchive($ms, [IO.Compression.ZipArchiveMode]::Create, $true)
    $manifest = @("POMS key vault, created {0:yyyy-MM-dd HH:mm:ss} on {1}" -f (Get-Date), $env:COMPUTERNAME)
    $stored = @()
    foreach ($name in $Items.Keys) {
        $path = $Items[$name]; if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        $bytes = [IO.File]::ReadAllBytes($path)
        $entry = $zip.CreateEntry($name); $s = $entry.Open(); try { $s.Write($bytes, 0, $bytes.Length) } finally { $s.Dispose() }
        $sha = New-Object Security.Cryptography.SHA256Managed; $hex = ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLower()
        $manifest += "$hex  $name"; $stored += $name
    }
    if ($stored.Count -eq 0) { throw 'Nothing to store: none of the key files exist.' }
    $mb = [Text.Encoding]::UTF8.GetBytes(($manifest -join "`n") + "`n"); $e = $zip.CreateEntry('MANIFEST.txt'); $s = $e.Open(); try { $s.Write($mb, 0, $mb.Length) } finally { $s.Dispose() }
    $zip.Dispose(); $plain = $ms.ToArray()
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $salt = New-Object byte[] 16; $iv = New-Object byte[] 16; $rng.GetBytes($salt); $rng.GetBytes($iv)
    $k = New-VaultKeys $Passphrase $salt
    $aes = [Security.Cryptography.Aes]::Create(); $aes.KeySize = 256; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [byte[]]$k.enc; $aes.IV = $iv
    try { $cipher = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length) } finally { $aes.Dispose() }
    $body = Join-Bytes @($script:VaultMagic, $salt, $iv, $cipher)
    $mac = Get-HmacBytes ([byte[]]$k.mac) $body
    [IO.File]::WriteAllBytes($OutFile, (Join-Bytes @($body, $mac)))
    return $stored
}

# Decrypts and unpacks into the EMPTY folder $Destination. Throws on a wrong passphrase or a damaged / modified file (the MAC is checked before anything is decrypted).
function Import-KeyVault([string]$InFile, [string]$Destination, [string]$Passphrase) {
    $all = [IO.File]::ReadAllBytes($InFile)
    if ($all.Length -lt 8 + 16 + 16 + 16 + 32) { throw 'This is not a POMS key vault file.' }
    for ($i = 0; $i -lt 8; $i++) { if ($all[$i] -ne $script:VaultMagic[$i]) { throw 'This is not a POMS key vault file.' } }
    $salt = $all[8..23]; $iv = $all[24..39]; $cipher = $all[40..($all.Length - 33)]; $mac = $all[($all.Length - 32)..($all.Length - 1)]
    $k = New-VaultKeys $Passphrase ([byte[]]$salt)
    $calc = Get-HmacBytes ([byte[]]$k.mac) ([byte[]]$all[0..($all.Length - 33)])
    $diff = 0; for ($i = 0; $i -lt 32; $i++) { $diff = $diff -bor ($calc[$i] -bxor $mac[$i]) }
    if ($diff -ne 0) { throw 'Wrong passphrase, or the file is damaged or was modified.' }
    $aes = [Security.Cryptography.Aes]::Create(); $aes.KeySize = 256; $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = [byte[]]$k.enc; $aes.IV = [byte[]]$iv
    try { $plain = $aes.CreateDecryptor().TransformFinalBlock([byte[]]$cipher, 0, $cipher.Length) } finally { $aes.Dispose() }
    if ((Test-Path -LiteralPath $Destination) -and @(Get-ChildItem -LiteralPath $Destination -Force).Count -gt 0) { throw "Refusing: $Destination is not empty." }
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    Add-Type -AssemblyName System.IO.Compression
    $zip = New-Object IO.Compression.ZipArchive((New-Object IO.MemoryStream(, $plain)), [IO.Compression.ZipArchiveMode]::Read)
    $names = @()
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -match '(^|/)\.\.(/|$)' -or [IO.Path]::IsPathRooted($entry.FullName)) { throw "Unsafe path in the vault: $($entry.FullName)" }
        $target = Join-Path $Destination ($entry.FullName -replace '/', [IO.Path]::DirectorySeparatorChar)
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
        $in = $entry.Open(); $fs = [IO.File]::Create($target); try { $in.CopyTo($fs) } finally { $fs.Dispose(); $in.Dispose() }
        $names += $entry.FullName
    }
    $zip.Dispose()
    return $names
}

function Read-NewPassphrase {
    $a = Read-Host 'Passphrase (at least 12 characters)' -AsSecureString; $b = Read-Host 'Repeat the passphrase' -AsSecureString
    $pa = (New-Object Net.NetworkCredential('', $a)).Password; $pb = (New-Object Net.NetworkCredential('', $b)).Password
    if ($pa -ne $pb) { throw 'The two passphrases differ.' }
    return $pa
}

if ($Export -or $Import) {
    . "$PSScriptRoot\common.ps1"
    if ($Export) {
        Assert-Admin
        $items = [ordered]@{ 'config/poms.env' = $PomsEnvFile; 'config/data-dir.txt' = $PomsDataDirFile; 'office/.system_db/.eforms_key' = (Join-Path $PomsOffice '.system_db\.eforms_key') }
        $keyDir = Join-Path $PomsData '.poms-keys'
        if (Test-Path -LiteralPath $keyDir) { foreach ($f in Get-ChildItem -LiteralPath $keyDir -File) { $items["keyring/$($f.Name)"] = $f.FullName } }
        $names = Export-KeyVault $items $Export (Read-NewPassphrase)
        Write-Host "Written: $Export"; Write-Host ('Contains: ' + ($names -join ', '))
        Write-Host 'Next: copy this file to an offline medium kept away from this PC, and store the passphrase somewhere else. Test it now with -Import into an empty folder.'
    } else {
        if (-not $Destination) { throw '-Destination <empty folder> is required with -Import' }
        $p = (New-Object Net.NetworkCredential('', (Read-Host 'Passphrase' -AsSecureString))).Password
        $names = Import-KeyVault $Import $Destination $p
        Write-Host "Unpacked into $Destination : $($names -join ', ')"
        if ($Apply) {
            Assert-Admin
            foreach ($pair in @(@('config\poms.env', $PomsEnvFile), @('config\data-dir.txt', $PomsDataDirFile))) {
                $src = Join-Path $Destination $pair[0]; if (-not (Test-Path -LiteralPath $src)) { continue }
                if (Test-Path -LiteralPath $pair[1]) { Copy-Item -LiteralPath $pair[1] ("{0}.bak-{1:yyyyMMddHHmmss}" -f $pair[1], (Get-Date)) }
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $pair[1]) | Out-Null; Copy-Item -LiteralPath $src $pair[1] -Force; Protect-Path $pair[1]
                Write-Host "Restored $($pair[1])"
            }
            Write-Host 'Restart the POMS-App service for the restored key to take effect.'
        } else { Write-Host 'Nothing on this PC was changed (no -Apply).' }
    }
}
