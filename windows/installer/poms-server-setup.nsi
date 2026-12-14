; POMS Enterprise — Server / Standalone installer (Windows 10/11 x64). Built on Linux by windows/build-release.sh (makensis). Client PCs use POMS-Client-Setup.exe.
; Silent install: POMS-Setup.exe /S [/MODE=server|standalone] [/DATADIR=D:\POMS-Data] [/PORT=3000] [/PGPORT=5433] [/OFFICE="..."] [/ADMINUSER=x /ADMINPASS=y /ADMINNAME="..."] [/NOLAN]
; There is NO default administrator password: without /ADMINPASS the first administrator is created in the browser on this computer only (http://localhost).
Unicode true
ManifestDPIAware true
; Independent per-file compression minimizes extraction RAM and temporary disk usage.
SetCompressor zlib
CRCCheck force

!ifndef VERSION
  !define VERSION "4.1.0"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\output\POMS-Setup.exe"
!endif
!define APPNAME "POMS Enterprise — نظام إدارة مكتب النائب محمد كليب"
!define SHORTNAME "POMS Enterprise"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\POMS-V4"

Name "${APPNAME}"
Caption "تثبيت ${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "C:\POMS"
RequestExecutionLevel admin
BrandingText "POMS Enterprise ${VERSION} · تطوير وتنفيذ: عبده بدران"
!ifndef NUMVER
  !define NUMVER "4.1.0.0"   ; the numeric file version; windows/build-release.sh passes -DNUMVER=<x.y.z>.0 from the real version
!endif
VIProductVersion "${NUMVER}"
VIAddVersionKey /LANG=1025 "ProductName" "POMS Enterprise"
VIAddVersionKey /LANG=1025 "FileDescription" "POMS Enterprise Server Setup"
VIAddVersionKey /LANG=1025 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1025 "LegalCopyright" "© 2025-2026 عبدالرحمن إبراهيم بدران (عبده بدران) 01120151119 — مرخّص لمكتب النائب محمد كليب"

!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "poms.ico"
!define MUI_UNICON "poms.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "مرحباً بك في تثبيت POMS Enterprise"
!define MUI_WELCOMEPAGE_TEXT "سيقوم هذا المعالج بتثبيت نظام إدارة مكتب النائب محمد كليب على هذا الكمبيوتر.$\r$\n$\r$\nكل ما يحتاجه النظام مدمج (قاعدة البيانات وبيئة التشغيل): لا حاجة لتثبيت Node.js أو PostgreSQL أو استخدام أي أوامر. يعمل كخدمة ويندوز تلقائياً مع تشغيل الجهاز.$\r$\n$\r$\nبياناتك (قاعدة البيانات والأرشيف) تُحفظ في مجلد منفصل ولا تُحذف عند التحديث أو إعادة التثبيت."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION OpenPoms
!define MUI_FINISHPAGE_RUN_TEXT "فتح البرنامج الآن"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION ShowConnectionInfo
!define MUI_FINISHPAGE_SHOWREADME_TEXT "عرض عناوين الاتصال لأجهزة الموظفين"
!define MUI_FINISHPAGE_TITLE "اكتمل التثبيت"

Var Mode
Var DataDir
Var AppPort
Var PgPort
Var Office
Var AdminName
Var AdminUser
Var AdminPass
Var AdminPass2
Var LanOn
Var WantDesktop
Var HasConfig
Var hServer
Var hStandalone
Var hDataText
Var hAppPort
Var hPgPort
Var hOffice
Var hAdminName
Var hAdminUser
Var hAdminPass
Var hAdminPass2
Var hLan
Var hDesktop
Var TestSummary

!insertmacro MUI_PAGE_WELCOME
; License and copyright page (the text is the repository LICENSE, converted to UTF-16LE by build-release.sh). Silent installs (/S) skip it.
!ifdef LICENSE_FILE
  !define MUI_PAGE_HEADER_TEXT "ترخيص البرنامج وحقوق الطبع والنشر"
  !define MUI_PAGE_HEADER_SUBTEXT "© عبدالرحمن إبراهيم بدران (عبده بدران) — 01120151119. اقرأ الترخيص ثم وافق للمتابعة."
  !define MUI_LICENSEPAGE_CHECKBOX
  !define MUI_LICENSEPAGE_CHECKBOX_TEXT "قرأتُ الترخيص وأوافق عليه"
  !insertmacro MUI_PAGE_LICENSE "${LICENSE_FILE}"
!endif
Page custom ModePage ModePageLeave
!define MUI_PAGE_HEADER_TEXT "مكان تثبيت البرنامج"
!define MUI_PAGE_HEADER_SUBTEXT "ملفات البرنامج فقط؛ البيانات تُحفظ في مكان منفصل تختاره في الخطوة التالية."
!insertmacro MUI_PAGE_DIRECTORY
Page custom DataPage DataPageLeave
Page custom DbPage DbPageLeave
Page custom OfficePage OfficePageLeave
Page custom AdminPage AdminPageLeave
Page custom NetPage NetPageLeave
Page custom RemotePage
Page custom ReviewPage ReviewPageLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"

!define PS 'powershell.exe -NoProfile -ExecutionPolicy Bypass'

!macro SetEnv NAME VALUE
  System::Call 'Kernel32::SetEnvironmentVariableW(w "${NAME}", w "${VALUE}")'
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "هذا البرنامج يتطلب ويندوز 10 أو 11 بنظام 64 بت." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKLM "${UNINST_KEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
  StrCpy $Mode "server"
  StrCpy $DataDir "C:\POMS-Data"
  StrCpy $AppPort "3000"
  StrCpy $PgPort "5433"
  StrCpy $Office "مكتب النائب محمد كليب"
  StrCpy $LanOn "1"
  StrCpy $WantDesktop "1"
  StrCpy $HasConfig "0"
  ${If} ${FileExists} "$INSTDIR\config\poms.env"
    StrCpy $HasConfig "1"
  ${EndIf}
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/MODE=" $R1
  ${IfNot} ${Errors}
    StrCpy $Mode $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/DATADIR=" $R1
  ${IfNot} ${Errors}
    StrCpy $DataDir $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/PORT=" $R1
  ${IfNot} ${Errors}
    StrCpy $AppPort $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/PGPORT=" $R1
  ${IfNot} ${Errors}
    StrCpy $PgPort $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/OFFICE=" $R1
  ${IfNot} ${Errors}
    StrCpy $Office $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/ADMINUSER=" $R1
  ${IfNot} ${Errors}
    StrCpy $AdminUser $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/ADMINPASS=" $R1
  ${IfNot} ${Errors}
    StrCpy $AdminPass $R1
    StrCpy $AdminPass2 $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/ADMINNAME=" $R1
  ${IfNot} ${Errors}
    StrCpy $AdminName $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/NOLAN" $R1
  ${IfNot} ${Errors}
    StrCpy $LanOn "0"
  ${EndIf}
  ${If} $Mode == "standalone"
    StrCpy $LanOn "0"
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\validate-admin.ps1" "validate-admin.ps1"
FunctionEnd

; ------------------------------------------------------------------ 2. installation type
Function ModePage
  !insertmacro MUI_HEADER_TEXT "نوع التثبيت" "اختر دور هذا الجهاز في المكتب"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 0 0 100% 14u "الكمبيوتر الرئيسي (Server) — يشغّل قاعدة البيانات والخادم وتتصل به أجهزة الموظفين"
  Pop $hServer
  ${NSD_CreateLabel} 12u 15u -12u 24u "اختر هذا لجهاز واحد فقط في المكتب. يعمل تلقائياً مع تشغيل الويندوز وبدون تسجيل دخول مستخدم، ويفتح الشبكة المحلية الخاصة (HTTPS) لأجهزة الموظفين."
  Pop $0
  ${NSD_CreateRadioButton} 0 46u 100% 14u "تشغيل مستقل تجريبي (Standalone) — جهاز واحد يعمل وحده"
  Pop $hStandalone
  ${NSD_CreateLabel} 12u 61u -12u 20u "مثل الكمبيوتر الرئيسي لكن لا يسمح بالاتصال من أجهزة أخرى."
  Pop $0
  ${NSD_CreateLabel} 0 90u 100% 24u "أجهزة الموظفين تُثبَّت بمثبّت منفصل (POMS-Client-Setup.exe) وتتصل بالكمبيوتر الرئيسي؛ لا تحتاج قاعدة بيانات."
  Pop $0
  ${If} $Mode == "standalone"
    ${NSD_Check} $hStandalone
  ${Else}
    ${NSD_Check} $hServer
  ${EndIf}
  ${If} $HasConfig == "1"
    ${NSD_CreateLabel} 0 120u 100% 24u "تم العثور على تثبيت سابق: سيُحدَّث البرنامج وتبقى قاعدة البيانات والأرشيف والإعدادات وحساب المدير كما هي."
    Pop $0
  ${EndIf}
  nsDialogs::Show
FunctionEnd
Function ModePageLeave
  ${NSD_GetState} $hStandalone $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Mode "standalone"
    StrCpy $LanOn "0"
  ${Else}
    StrCpy $Mode "server"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 4. data folder
Function OnBrowseData
  nsDialogs::SelectFolderDialog "اختر مجلد حفظ البيانات والأرشيف" $DataDir
  Pop $0
  ${If} $0 != "error"
    ${NSD_SetText} $hDataText "$0\POMS-Data"
  ${EndIf}
FunctionEnd
Function DataPage
  ${If} $HasConfig == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "مكان تخزين البيانات والأرشيف" "قاعدة البيانات والأرشيف والمرفقات والنسخ الاحتياطية"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "تُحفظ البيانات منفصلة عن ملفات البرنامج ولا تُحذف عند التحديث أو إعادة التثبيت أو إزالة البرنامج (إلا بموافقتك الصريحة). اختر قرصاً به مساحة كافية للأرشيف (يُنصح بـ 50 جيجابايت فأكثر) ويفضّل قرصاً غير قرص ويندوز."
  Pop $0
  ${NSD_CreateText} 0 40u -70u 14u $DataDir
  Pop $hDataText
  ${NSD_CreateButton} -65u 39u 65u 16u "استعراض..."
  Pop $0
  ${NSD_OnClick} $0 OnBrowseData
  nsDialogs::Show
FunctionEnd
Function DataPageLeave
  ${NSD_GetText} $hDataText $DataDir
  ${If} $DataDir == ""
    StrCpy $DataDir "C:\POMS-Data"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 5. database + ports
Function DbPage
  ${If} $HasConfig == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "إعداد قاعدة البيانات والمنافذ" "PostgreSQL مدمجة، لا تُعرَّض للشبكة أبداً"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 36u "سيتم إنشاء قاعدة بيانات PostgreSQL جديدة ومعزولة (تستمع على هذا الجهاز فقط) بكلمة مرور عشوائية تُحفظ مشفّرة الصلاحيات؛ لن تحتاج لمعرفتها. لا تُستبدل أي قاعدة بيانات موجودة."
  Pop $0
  ${NSD_CreateLabel} 0 44u 40% 12u "منفذ النظام (للمتصفح):"
  Pop $0
  ${NSD_CreateText} 45% 42u 30% 14u $AppPort
  Pop $hAppPort
  ${NSD_CreateLabel} 0 66u 40% 12u "منفذ قاعدة البيانات (داخلي):"
  Pop $0
  ${NSD_CreateText} 45% 64u 30% 14u $PgPort
  Pop $hPgPort
  ${NSD_CreateLabel} 0 90u 100% 24u "إذا كان أحد المنفذين مشغولاً ببرنامج آخر سيتوقف التثبيت برسالة واضحة دون أي تغيير في جهازك؛ غيّر الرقم وأعد المحاولة."
  Pop $0
  nsDialogs::Show
FunctionEnd
Function DbPageLeave
  ${NSD_GetText} $hAppPort $AppPort
  ${NSD_GetText} $hPgPort $PgPort
  ${If} $AppPort == ""
    StrCpy $AppPort "3000"
  ${EndIf}
  ${If} $PgPort == ""
    StrCpy $PgPort "5433"
  ${EndIf}
  IntOp $0 $AppPort + 0
  IntOp $1 $PgPort + 0
  ${If} $0 < 1024
  ${OrIf} $0 > 60000
  ${OrIf} $1 < 1024
  ${OrIf} $1 > 65535
  ${OrIf} $0 == $1
    MessageBox MB_ICONEXCLAMATION "أرقام المنافذ غير صالحة (1024–60000، ولا يتساوى المنفذان)."
    Abort
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 6. office data
Function OfficePage
  ${If} $HasConfig == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "بيانات المكتب" "الاسم الذي يظهر في النظام والمراسلات"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 14u "اسم المكتب:"
  Pop $0
  ${NSD_CreateText} 0 16u 100% 14u $Office
  Pop $hOffice
  ${NSD_CreateLabel} 0 40u 100% 30u "الشعار وبيانات الترويسة والتوقيع تُضبط لاحقاً من داخل النظام (الإعدادات)."
  Pop $0
  nsDialogs::Show
FunctionEnd
Function OfficePageLeave
  ${NSD_GetText} $hOffice $Office
FunctionEnd

; ------------------------------------------------------------------ 7. first administrator
Function AdminPage
  ${If} $HasConfig == "1"
    Abort
  ${EndIf}
  ${IfNot} $AdminUser == ""
    ${IfNot} $AdminPass == ""
      Abort
    ${EndIf}
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "حساب مدير النظام الأول" "لا توجد كلمة مرور افتراضية: اختر كلمة مرور قوية"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 12u "الاسم الكامل:"
  Pop $0
  ${NSD_CreateText} 0 12u 100% 12u $AdminName
  Pop $hAdminName
  ${NSD_CreateLabel} 0 30u 100% 12u "اسم المستخدم (إنجليزي، 3 أحرف فأكثر):"
  Pop $0
  ${NSD_CreateText} 0 42u 100% 12u $AdminUser
  Pop $hAdminUser
  ${NSD_CreateLabel} 0 60u 100% 12u "كلمة المرور (8 أحرف فأكثر بحروف وأرقام):"
  Pop $0
  ${NSD_CreatePassword} 0 72u 100% 12u ""
  Pop $hAdminPass
  ${NSD_CreateLabel} 0 90u 100% 12u "تأكيد كلمة المرور:"
  Pop $0
  ${NSD_CreatePassword} 0 102u 100% 12u ""
  Pop $hAdminPass2
  ${NSD_CreateLabel} 0 120u 100% 24u "يمكنك ترك هذه الخانات فارغة وإنشاء الحساب لاحقاً من المتصفح على هذا الكمبيوتر فقط (http://localhost)."
  Pop $0
  nsDialogs::Show
FunctionEnd
Function AdminPageLeave
  ${NSD_GetText} $hAdminName $AdminName
  ${NSD_GetText} $hAdminUser $AdminUser
  ${NSD_GetText} $hAdminPass $AdminPass
  ${NSD_GetText} $hAdminPass2 $AdminPass2
  ${If} $AdminUser == ""
  ${AndIf} $AdminPass == ""
    Return
  ${EndIf}
  !insertmacro SetEnv "POMS_ADMIN_USER" "$AdminUser"
  !insertmacro SetEnv "POMS_ADMIN_PASS" "$AdminPass"
  !insertmacro SetEnv "POMS_ADMIN_PASS2" "$AdminPass2"
  nsExec::ExecToStack '${PS} -File "$PLUGINSDIR\validate-admin.ps1"'
  Pop $0
  Pop $1
  !insertmacro SetEnv "POMS_ADMIN_PASS2" ""
  ${If} $0 != "0"
    MessageBox MB_ICONEXCLAMATION "$1"
    Abort
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 8. local network
Function NetPage
  ${If} $Mode == "standalone"
    Abort
  ${EndIf}
  ${If} $HasConfig == "1"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "إعداد الشبكة المحلية" "Wi-Fi / كابل — الشبكات الخاصة فقط"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateCheckbox} 0 0 100% 14u "السماح لأجهزة الموظفين والهواتف على شبكة المكتب بالاتصال (موصى به)"
  Pop $hLan
  ${If} $LanOn == "1"
    ${NSD_Check} $hLan
  ${EndIf}
  ${NSD_CreateLabel} 0 20u 100% 70u "• يُفتح الاتصال على عناوين الشبكة الخاصة فقط (192.168.x.x / 10.x.x.x / 172.16–31.x.x)، مع HTTPS بشهادة محلية يصدرها النظام بنفسه.$\r$\n• قاعدة قواعد الجدار الناري: الشبكات الخاصة والنطاق فقط، ولا تُفتح الشبكة العامة. قاعدة البيانات لا تُفتح أبداً.$\r$\n• يُعاد اكتشاف عنوان IP تلقائياً إذا تغيّر.$\r$\n• يمكن تغيير هذا لاحقاً من مركز النظام."
  Pop $0
  nsDialogs::Show
FunctionEnd
Function NetPageLeave
  ${NSD_GetState} $hLan $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $LanOn "1"
  ${Else}
    StrCpy $LanOn "0"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ 9. remote access (information only: it is OFF until the administrator enables it)
Function RemotePage
  ${If} $Mode == "standalone"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "الدخول من خارج المكتب (اختياري)" "معطّل افتراضياً — يفعّله المدير لاحقاً"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 120u "• الوصول عن بُعد معطّل افتراضياً ولا يُفتح أي منفذ على الإنترنت.$\r$\n• عند الحاجة: مركز النظام ← «الوصول عن بُعد» يشرح الإعداد خطوة بخطوة عبر Tailscale (شبكة VPN خاصة ومشفّرة): تثبيت Tailscale على هذا الكمبيوتر، تسجيل الدخول بحساب Tailscale، ثم تفعيل الميزة.$\r$\n• يتطلب: إنترنت، وحساب Tailscale (خارجي؛ راجع خطط وأسعار Tailscale الحالية)، ومصادقة ثنائية لكل مستخدم بعيد، واعتماد كل جهاز.$\r$\n• لا يُستخدم Port Forwarding ولا أنفاق عامة، ولا تُخزَّن مفاتيح VPN داخل ملفات التثبيت.$\r$\n• لن يُنفَّذ أي شيء من هذا أثناء التثبيت."
  Pop $0
  nsDialogs::Show
FunctionEnd

; ------------------------------------------------------------------ 10. review
Function ReviewPage
  !insertmacro MUI_HEADER_TEXT "مراجعة الإعدادات" "تأكد من الاختيارات قبل بدء التثبيت"
  nsDialogs::Create 1018
  Pop $0
  ${If} $Mode == "standalone"
    StrCpy $2 "تشغيل مستقل (جهاز واحد)"
  ${Else}
    StrCpy $2 "الكمبيوتر الرئيسي (Server)"
  ${EndIf}
  ${If} $LanOn == "1"
    StrCpy $3 "مفعّلة (شبكات خاصة + HTTPS)"
  ${Else}
    StrCpy $3 "معطّلة (هذا الجهاز فقط)"
  ${EndIf}
  ${If} $HasConfig == "1"
    ${NSD_CreateLabel} 0 0 100% 80u "نوع التثبيت: $2$\r$\nمكان البرنامج: $INSTDIR$\r$\n$\r$\nتحديث لتثبيت موجود: تبقى البيانات والإعدادات وحساب المدير كما هي، وتُؤخذ نسخة احتياطية للقاعدة قبل أي تغيير."
  ${Else}
    ${If} $AdminUser == ""
      StrCpy $4 "يُنشأ لاحقاً من المتصفح على هذا الكمبيوتر"
    ${Else}
      StrCpy $4 "$AdminUser"
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 100u "نوع التثبيت: $2$\r$\nمكان البرنامج: $INSTDIR$\r$\nمكان البيانات والأرشيف: $DataDir$\r$\nاسم المكتب: $Office$\r$\nمنفذ النظام: $AppPort · منفذ قاعدة البيانات (داخلي): $PgPort$\r$\nحساب المدير الأول: $4$\r$\nالشبكة المحلية: $3$\r$\nالوصول من الخارج: معطّل (يُفعَّل لاحقاً من مركز النظام)"
  ${EndIf}
  Pop $0
  ${NSD_CreateCheckbox} 0 108u 100% 12u "إنشاء اختصار على سطح المكتب"
  Pop $hDesktop
  ${NSD_Check} $hDesktop
  nsDialogs::Show
FunctionEnd
Function ReviewPageLeave
  ${NSD_GetState} $hDesktop $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $WantDesktop "1"
  ${Else}
    StrCpy $WantDesktop "0"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ Chrome (the official browser)
Var ChromePath
Var ChromeWarned
Function FindChrome
  StrCpy $ChromePath ""
  SetRegView 64
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  ${If} $0 == ""
    ReadRegStr $0 HKCU "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  ${EndIf}
  ${If} $0 == ""
    ${If} ${FileExists} "$PROGRAMFILES64\Google\Chrome\Application\chrome.exe"
      StrCpy $0 "$PROGRAMFILES64\Google\Chrome\Application\chrome.exe"
    ${ElseIf} ${FileExists} "$PROGRAMFILES32\Google\Chrome\Application\chrome.exe"
      StrCpy $0 "$PROGRAMFILES32\Google\Chrome\Application\chrome.exe"
    ${ElseIf} ${FileExists} "$LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
      StrCpy $0 "$LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    ${EndIf}
  ${EndIf}
  ${If} $0 != ""
  ${AndIf} ${FileExists} $0
    StrCpy $ChromePath $0
  ${EndIf}
FunctionEnd
Function WarnNoChrome
  ${If} $ChromeWarned != "1"
    StrCpy $ChromeWarned "1"
    ${IfNot} ${Silent}
      MessageBox MB_OK|MB_ICONINFORMATION "متصفح Google Chrome غير مثبت على هذا الجهاز.$\r$\nهو المتصفح المعتمد لنظام POMS؛ ثبّته من موقع Google ثم افتح النظام. (يمكن فتح http://localhost:$AppPort يدوياً في أي متصفح)."
    ${EndIf}
  ${EndIf}
FunctionEnd
; The shortcuts and "open now" go through scripts\open-poms.ps1: it waits until the service answers (right after Windows starts or after an update the service needs a moment), then opens Google Chrome in
; application mode. No blank window and no error page; if the service is not up, a clear Arabic message says what to check. Google Chrome missing is reported by the script.
!macro AppShortcut LINK
  Call FindChrome
  ${If} $ChromePath == ""
    Call WarnNoChrome
  ${EndIf}
  CreateShortCut "${LINK}" "powershell.exe" '-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\open-poms.ps1" -Port $AppPort' "$INSTDIR\poms.ico" 0
!macroend
Function OpenPoms
  Exec 'powershell.exe -WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\open-poms.ps1" -Port $AppPort'
FunctionEnd
Function ShowConnectionInfo
  ExecShell "open" "$INSTDIR\connection-info.html"
FunctionEnd

; ------------------------------------------------------------------ 11-13. install, services test
Section "POMS Enterprise" SecMain
  SetShellVarContext all
  ; requirements check BEFORE anything is stopped, copied or changed: Windows version, free space, ports. A blocking problem ends the installation with nothing touched.
  InitPluginsDir
  File "/oname=$PLUGINSDIR\preflight.ps1" "..\scripts\preflight.ps1"
  StrCpy $1 ""
  ${If} $HasConfig == "1"
    StrCpy $1 "-Upgrade"
  ${EndIf}
  DetailPrint "فحص المتطلبات (إصدار ويندوز، المساحة، المنافذ)..."
  nsExec::ExecToStack '${PS} -File "$PLUGINSDIR\preflight.ps1" -Port $AppPort -PgPort $PgPort -InstallDir "$INSTDIR" -DataDir "$DataDir" -ReportFile "$TEMP\poms-preflight.txt" $1'
  Pop $0
  Pop $2
  DetailPrint "$2"
  ${If} $0 != "0"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP "لا يمكن متابعة التثبيت: المتطلبات غير مستوفاة. لم يتغير شيء على هذا الجهاز.$\r$\n$\r$\n$2$\r$\nتقرير الفحص: $TEMP\poms-preflight.txt"
    ${EndIf}
    SetErrorLevel 4
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR"
  File "poms.ico"
  ; upgrade: stop the running services before replacing their files
  ${If} ${FileExists} "$INSTDIR\scripts\stop-services.ps1"
    DetailPrint "إيقاف الخدمات الحالية للتحديث..."
    nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\stop-services.ps1"'
    Pop $0
    ${If} $0 != "0"
      MessageBox MB_ICONSTOP "تعذر إيقاف الخدمات الحالية. أعد المحاولة بعد إيقاف الخدمة." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
  DetailPrint "نسخ ملفات البرنامج..."
  ClearErrors
  File /r "..\staging\*.*"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "لم يكتمل نسخ ملفات البرنامج. راجع المساحة والصلاحيات ثم أعد التثبيت." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  DetailPrint "إعداد قاعدة البيانات والخدمات (قد يستغرق دقيقة أو أكثر)..."
  !insertmacro SetEnv "POMS_OFFICE_NAME" "$Office"
  !insertmacro SetEnv "POMS_ADMIN_NAME" "$AdminName"
  !insertmacro SetEnv "POMS_ADMIN_USER" "$AdminUser"
  !insertmacro SetEnv "POMS_ADMIN_PASS" "$AdminPass"
  StrCpy $1 ""
  ${If} $LanOn != "1"
    StrCpy $1 "-NoLan"
  ${EndIf}
  nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\install.ps1" -DataDir "$DataDir" -Port $AppPort -PgPort $PgPort $1'
  Pop $0
  !insertmacro SetEnv "POMS_ADMIN_PASS" ""
  !insertmacro SetEnv "POMS_ADMIN_USER" ""
  ${If} $0 != "0"
    MessageBox MB_ICONEXCLAMATION "حدث خطأ أثناء الإعداد. لم تُحذف أي بيانات. راجع ملف السجل في:$\r$\n$INSTDIR\logs" /SD IDOK
    SetErrorLevel 2
    Abort
  ${Else}
    DetailPrint "اختبار الخدمات بعد التثبيت..."
    nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\post-test.ps1"'
    Pop $0
    ${If} $0 != "0"
      MessageBox MB_ICONEXCLAMATION "اكتمل التثبيت لكن اختبار الخدمات وجد مشكلة. راجع تفاصيل التثبيت أعلاه أو:$\r$\n$INSTDIR\logs" /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateDirectory "$SMPROGRAMS\POMS Enterprise"
  !insertmacro AppShortcut "$SMPROGRAMS\POMS Enterprise\${SHORTNAME}.lnk"
  ${If} $WantDesktop == "1"
    !insertmacro AppShortcut "$DESKTOP\${SHORTNAME}.lnk"
  ${EndIf}
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\لوحة التحكم (خدمات النظام).lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\control.ps1"' "$INSTDIR\poms.ico" 0
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\عناوين الاتصال للموظفين.lnk" "$INSTDIR\connection-info.html" "" "$INSTDIR\poms.ico" 0
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\دليل التشغيل.lnk" "$INSTDIR\دليل_التشغيل_ويندوز.html"
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\إزالة البرنامج.lnk" "$INSTDIR\uninstall.exe"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "مكتب النائب محمد كليب"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\poms.ico"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Function un.onInit
  SetRegView 64
FunctionEnd

; Removing the program NEVER deletes office data unless the administrator confirms twice.
Section "Uninstall"
  SetShellVarContext all
  StrCpy $1 ""
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "هل تريد حذف كل بيانات النظام أيضاً (قاعدة البيانات والأرشيف والمرفقات)؟$\r$\nاختر «لا» للإبقاء عليها (الافتراضي والموصى به)." /SD IDNO IDNO keepdata
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "تأكيد: سيتم حذف كل البيانات نهائياً ولا يمكن استرجاعها. متابعة؟" /SD IDNO IDNO keepdata
    StrCpy $1 "-RemoveData"
  keepdata:
  nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\uninstall.ps1" $1'
  Pop $0
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\app.prev"
  RMDir /r "$INSTDIR\app.failed"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\services"
  RMDir /r "$INSTDIR\scripts"
  RMDir /r "$INSTDIR\downloads"
  Delete "$INSTDIR\poms.ico"
  Delete "$INSTDIR\connection-info.html"
  Delete "$INSTDIR\دليل_التشغيل_ويندوز.html"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$DESKTOP\${SHORTNAME}.lnk"
  RMDir /r "$SMPROGRAMS\POMS Enterprise"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINST_KEY}"
SectionEnd
