# The broadcast provides candidate IPs only. The launcher verifies the pinned CA and server ID before opening Chrome.
function Find-PomsLanAddress([int]$Port) {
    $clients = @()
    $query = [Text.Encoding]::ASCII.GetBytes('POMS-DISCOVER/1')
    try {
        $adapters = Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred -ErrorAction SilentlyContinue |
            Where-Object { $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.PrefixLength -lt 31 }
        foreach ($adapter in $adapters) {
            $client = $null
            try {
                $address = [Net.IPAddress]::Parse($adapter.IPAddress)
                $bytes = $address.GetAddressBytes()
                for ($i = 0; $i -lt 4; $i++) {
                    $hostBits = [Math]::Min(8, [Math]::Max(0, 8 * ($i + 1) - $adapter.PrefixLength))
                    $bytes[$i] = $bytes[$i] -bor ((1 -shl $hostBits) - 1)
                }
                $client = New-Object Net.Sockets.UdpClient ([Net.IPEndPoint]::new($address, 0))
                $client.EnableBroadcast = $true
                $destination = [Net.IPEndPoint]::new([Net.IPAddress]::new($bytes), $Port)
                [void]$client.Send($query, $query.Length, $destination)
                $clients += $client
            } catch {
                if ($client) { $client.Dispose() }
            }
        }
        if (-not $clients.Count) { return }
        $seen = @{}
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while ($clock.ElapsedMilliseconds -lt 1200 -and $seen.Count -lt 8) {
            foreach ($client in $clients) {
                if ($client.Available -le 0) { continue }
                $source = [Net.IPEndPoint]::new([Net.IPAddress]::Any, 0)
                try {
                    $reply = $client.Receive([ref]$source)
                    $ip = $source.Address.ToString()
                    if ($source.Port -eq $Port -and $ip -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -and
                        $reply.Length -eq 12 -and [Text.Encoding]::ASCII.GetString($reply) -ceq 'POMS-REPLY/1' -and -not $seen.ContainsKey($ip)) {
                        $seen[$ip] = $true
                        $ip
                        if ($seen.Count -ge 8) { break }
                    }
                } catch { }
            }
            Start-Sleep -Milliseconds 50
        }
    } finally {
        foreach ($client in $clients) { $client.Dispose() }
    }
}
