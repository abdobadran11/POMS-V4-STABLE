# Change the server this client connects to. Shows what the server says about itself and asks the user to confirm the certificate fingerprint before anything is trusted.
Add-Type -AssemblyName System.Windows.Forms; Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$ConfigFile = Join-Path $env:ProgramData 'POMS-Client\client.json'; $helper = Join-Path $PSScriptRoot 'client-setup.ps1'
$cfg = if (Test-Path $ConfigFile) { Get-Content $ConfigFile -Raw | ConvertFrom-Json } else { $null }
$f = New-Object Windows.Forms.Form; $f.Text = 'إعدادات اتصال POMS'; $f.RightToLeft = 'Yes'; $f.RightToLeftLayout = $true; $f.Width = 560; $f.Height = 330; $f.StartPosition = 'CenterScreen'
$l1 = New-Object Windows.Forms.Label; $l1.Text = 'عنوان الكمبيوتر الرئيسي (مثال 192.168.1.10):'; $l1.Left = 20; $l1.Top = 20; $l1.Width = 500; $f.Controls.Add($l1)
$tb = New-Object Windows.Forms.TextBox; $tb.Left = 20; $tb.Top = 45; $tb.Width = 500; $tb.Text = $(if ($cfg) { $cfg.httpServer } else { '' }); $f.Controls.Add($tb)
$out = New-Object Windows.Forms.TextBox; $out.Left = 20; $out.Top = 130; $out.Width = 500; $out.Height = 90; $out.Multiline = $true; $out.ReadOnly = $true; $f.Controls.Add($out)
$chk = New-Object Windows.Forms.CheckBox; $chk.Left = 20; $chk.Top = 228; $chk.Width = 500; $chk.Text = 'البصمة أعلاه تطابق البصمة المعروضة على الكمبيوتر الرئيسي (مركز النظام / عناوين الاتصال)'; $chk.Enabled = $false; $f.Controls.Add($chk)
$probe = New-Object Windows.Forms.Button; $probe.Text = 'فحص الخادم'; $probe.Left = 20; $probe.Top = 80; $probe.Width = 120; $f.Controls.Add($probe)
$save = New-Object Windows.Forms.Button; $save.Text = 'حفظ'; $save.Left = 20; $save.Top = 258; $save.Width = 100; $save.Enabled = $false; $f.Controls.Add($save)
$state = @{}
$probe.Add_Click({
    $tmp = Join-Path $env:TEMP "poms-probe-$([guid]::NewGuid()).txt"
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $helper -Action Probe -Server $tb.Text -OutFile $tmp | Out-Null
    $kv = @{}; if (Test-Path $tmp) { foreach ($line in Get-Content $tmp -Encoding UTF8) { $i = $line.IndexOf('='); if ($i -gt 0) { $kv[$line.Substring(0, $i)] = $line.Substring($i + 1) } }; Remove-Item $tmp -Force }
    if ($kv.ok -eq '1') { $state = $kv; $out.Text = "المكتب: $($kv.office)`r`nالإصدار: $($kv.version)`r`nمعرّف الخادم: $($kv.serverId)`r`nبصمة شهادة المكتب (SHA-256):`r`n$($kv.caSha256)"; $chk.Enabled = [bool]$kv.caSha256; $chk.Checked = $false } else { $state = @{}; $out.Text = "تعذر الاتصال: $($kv.error)"; $chk.Enabled = $false }
})
$chk.Add_CheckedChanged({ $save.Enabled = $chk.Checked })
$save.Add_Click({ try { $r = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $helper -Action Install -Server $state.normalized -ServerId $state.serverId -CaSha256 $state.caSha256 -Version ([string]$cfg.installedVersion); [void][Windows.Forms.MessageBox]::Show("تم الحفظ.`n$r", 'POMS', 'OK', 'Information'); $f.Close() } catch { [void][Windows.Forms.MessageBox]::Show($_.Exception.Message, 'POMS', 'OK', 'Error') } })
[void]$f.ShowDialog()
