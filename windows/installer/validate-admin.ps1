# Validates the first-administrator values passed by the installer through environment variables (never on the command line). Prints an Arabic error, or nothing when valid.
$u = $env:POMS_ADMIN_USER; $p = $env:POMS_ADMIN_PASS; $c = $env:POMS_ADMIN_PASS2
if ($u -notmatch '^[A-Za-z][A-Za-z0-9_.-]{2,39}$') { Write-Output 'اسم المستخدم: من 3 إلى 40 حرفاً، يبدأ بحرف إنجليزي، ويحتوي أحرفاً إنجليزية وأرقاماً و ( _ . - ) فقط.'; exit 1 }
if ($p.Length -lt 8) { Write-Output 'كلمة المرور يجب ألا تقل عن 8 أحرف.'; exit 1 }
if ($p -notmatch '[A-Za-z]' -or $p -notmatch '\d') { Write-Output 'كلمة المرور يجب أن تحتوي حروفاً وأرقاماً.'; exit 1 }
if ($p -ieq $u -or $p -match '^(12345678|password|admin123|11111111)') { Write-Output 'كلمة المرور سهلة التخمين. اختر كلمة أخرى.'; exit 1 }
if ($p -cne $c) { Write-Output 'تأكيد كلمة المرور لا يطابق.'; exit 1 }
exit 0
