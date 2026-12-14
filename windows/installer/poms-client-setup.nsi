; POMS Enterprise — Client installer for employee / manager PCs (Windows 10/11 x64). No database, no services: a verified shortcut that opens POMS in Google Chrome.
; Silent: POMS-Client-Setup.exe /S /SERVER=192.168.1.10 /FINGERPRINT=AA:BB:... [/SKIPTRUST]     (the fingerprint is the SHA-256 of the office CA shown on the main computer)
Unicode true
ManifestDPIAware true
SetCompressor lzma
CRCCheck force

!ifndef VERSION
  !define VERSION "4.1.0"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\output\POMS-Client-Setup.exe"
!endif
!define APPNAME "POMS Enterprise — جهاز موظف"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\POMS-Client"

Name "${APPNAME}"
Caption "تثبيت ${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\POMS Client"
RequestExecutionLevel admin
BrandingText "POMS Enterprise ${VERSION} · تطوير وتنفيذ: عبده بدران"
!ifndef NUMVER
  !define NUMVER "4.1.0.0"   ; the numeric file version; windows/build-release.sh passes -DNUMVER=<x.y.z>.0 from the real version
!endif
VIProductVersion "${NUMVER}"
VIAddVersionKey /LANG=1025 "ProductName" "POMS Enterprise Client"
VIAddVersionKey /LANG=1025 "FileDescription" "POMS Enterprise Client Setup"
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
!define MUI_WELCOMEPAGE_TITLE "تثبيت POMS على جهاز موظف"
!define MUI_WELCOMEPAGE_TEXT "سيربط هذا المعالج جهازك بالكمبيوتر الرئيسي للمكتب.$\r$\n$\r$\n• لا يُثبَّت قاعدة بيانات ولا يُخزَّن أي بيانات مواطنين على هذا الجهاز: كل شيء يبقى على الخادم المركزي.$\r$\n• قبل أي اتصال يتحقق البرنامج من هوية الخادم ومن بصمة شهادة المكتب.$\r$\n• المتصفح المعتمد: Google Chrome."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchPoms
!define MUI_FINISHPAGE_RUN_TEXT "فتح POMS الآن"

Var ServerAddr
Var Fingerprint
Var ServerId
Var ServerVer
Var Office
Var Https
Var WantDesktop
Var hAddr
Var hInfo
Var hConfirm
Var hDesktop
Var hFp
Var GivenFp

!insertmacro MUI_PAGE_WELCOME
; License and copyright page (the text is the repository LICENSE, converted to UTF-16LE by build-release.sh). Silent installs (/S) skip it.
!ifdef LICENSE_FILE
  !define MUI_PAGE_HEADER_TEXT "ترخيص البرنامج وحقوق الطبع والنشر"
  !define MUI_PAGE_HEADER_SUBTEXT "© عبدالرحمن إبراهيم بدران (عبده بدران) — 01120151119. اقرأ الترخيص ثم وافق للمتابعة."
  !define MUI_LICENSEPAGE_CHECKBOX
  !define MUI_LICENSEPAGE_CHECKBOX_TEXT "قرأتُ الترخيص وأوافق عليه"
  !insertmacro MUI_PAGE_LICENSE "${LICENSE_FILE}"
!endif
Page custom ServerPage ServerPageLeave
Page custom ConfirmPage ConfirmPageLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"

!define PS 'powershell.exe -NoProfile -ExecutionPolicy Bypass'

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "هذا البرنامج يتطلب ويندوز 10 أو 11 بنظام 64 بت." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  SetRegView 64
  StrCpy $WantDesktop "1"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/SERVER=" $R1
  ${IfNot} ${Errors}
    StrCpy $ServerAddr $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "/FINGERPRINT=" $R1
  ${IfNot} ${Errors}
    StrCpy $GivenFp $R1
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\client-setup.ps1" "..\scripts\client-setup.ps1"
  File "/oname=$PLUGINSDIR\client-discovery.ps1" "..\scripts\client-discovery.ps1"
FunctionEnd

; --- probe the server (public identity only) -> $PLUGINSDIR\probe.txt
Function Probe
  Delete "$PLUGINSDIR\probe.txt"
  nsExec::ExecToStack '${PS} -File "$PLUGINSDIR\client-setup.ps1" -Action Probe -Server "$ServerAddr" -OutFile "$PLUGINSDIR\probe.txt"'
  Pop $0
  Pop $R8
  ; installer log (also for silent installs): what the probe said
  FileOpen $R7 "$TEMP\poms-client-install.log" a
  FileSeek $R7 0 END
  FileWrite $R7 "probe $ServerAddr exit=$0 output=$R8$\r$\n"
  FileClose $R7
  StrCpy $ServerId ""
  StrCpy $Fingerprint ""
  StrCpy $ServerVer ""
  StrCpy $Office ""
  StrCpy $Https ""
  StrCpy $9 "0"
  ${IfNot} ${FileExists} "$PLUGINSDIR\probe.txt"
    Return
  ${EndIf}
  FileOpen $R2 "$PLUGINSDIR\probe.txt" r
  loop:
    FileRead $R2 $R3
    ${If} $R3 == ""
      Goto done
    ${EndIf}
    StrCpy $R3 $R3 -2
    ${If} $R3 == "ok=1"
      StrCpy $9 "1"
    ${EndIf}
    StrCpy $R4 $R3 9
    ${If} $R4 == "serverId="
      StrCpy $ServerId $R3 "" 9
    ${EndIf}
    StrCpy $R4 $R3 9
    ${If} $R4 == "caSha256="
      StrCpy $Fingerprint $R3 "" 9
    ${EndIf}
    StrCpy $R4 $R3 8
    ${If} $R4 == "version="
      StrCpy $ServerVer $R3 "" 8
    ${EndIf}
    StrCpy $R4 $R3 7
    ${If} $R4 == "office="
      StrCpy $Office $R3 "" 7
    ${EndIf}
    Goto loop
  done:
  FileClose $R2
FunctionEnd

Function OnDiscover
  DetailPrint "بحث عن الخادم..."
  nsExec::ExecToStack '${PS} -File "$PLUGINSDIR\client-setup.ps1" -Action Discover'
  Pop $0
  Pop $1
  ${If} $1 == ""
    MessageBox MB_ICONINFORMATION "لم يُعثر على خادم POMS في الشبكة. اكتب عنوان الكمبيوتر الرئيسي يدوياً (يظهر في «عناوين الاتصال» عليه)."
  ${Else}
    ; first line: host|office|version
    StrCpy $2 $1 -2
    StrCpy $3 0
    scanbar:
      StrCpy $4 $2 1 $3
      ${If} $4 == "|"
        Goto found
      ${EndIf}
      ${If} $4 == ""
        Goto found
      ${EndIf}
      IntOp $3 $3 + 1
      Goto scanbar
    found:
    StrCpy $5 $2 $3
    ${NSD_SetText} $hAddr $5
    MessageBox MB_ICONINFORMATION "عُثر على خادم POMS: $5$\r$\nاضغط «التالي» ثم قارن بصمة الشهادة مع المعروضة على الكمبيوتر الرئيسي."
  ${EndIf}
FunctionEnd

Function ServerPage
  ${If} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "عنوان الكمبيوتر الرئيسي" "اكتب العنوان الظاهر في «عناوين الاتصال» على الكمبيوتر الرئيسي"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 20u "مثال: 192.168.1.10 (المنفذ 3000 يُضاف تلقائياً). يمكنك أيضاً تجربة الاكتشاف التلقائي في الشبكة."
  Pop $0
  ${NSD_CreateText} 0 24u 100% 14u $ServerAddr
  Pop $hAddr
  ${NSD_CreateButton} 0 46u 110u 16u "اكتشاف الخادم تلقائياً"
  Pop $0
  ${NSD_OnClick} $0 OnDiscover
  nsDialogs::Show
FunctionEnd
Function ServerPageLeave
  ${NSD_GetText} $hAddr $ServerAddr
  ${If} $ServerAddr == ""
    MessageBox MB_ICONEXCLAMATION "اكتب عنوان الكمبيوتر الرئيسي."
    Abort
  ${EndIf}
  Call Probe
  ${If} $9 != "1"
    MessageBox MB_ICONEXCLAMATION "تعذر الاتصال بخادم POMS على $ServerAddr$\r$\nتأكد أن الكمبيوتر الرئيسي يعمل وأن الجهازين على نفس الشبكة."
    Abort
  ${EndIf}
  ${If} $Fingerprint == ""
    MessageBox MB_ICONEXCLAMATION "هذا الخادم لم يُفعّل الشبكة المحلية الآمنة (HTTPS) بعد. فعّلها من مركز النظام على الكمبيوتر الرئيسي ثم أعد المحاولة."
    Abort
  ${EndIf}
FunctionEnd

Function ConfirmPage
  ${If} ${Silent}
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "تأكيد هوية الخادم" "لا تثق بالشهادة إلا إذا طابقت البصمة التالية المعروضة على الكمبيوتر الرئيسي"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 28u "المكتب: $Office$\r$\nالإصدار: $ServerVer"
  Pop $0
  ${NSD_CreateLabel} 0 30u 100% 12u "بصمة شهادة المكتب (SHA-256):"
  Pop $0
  ${NSD_CreateText} 0 42u 100% 26u $Fingerprint
  Pop $hFp
  SendMessage $hFp ${EM_SETREADONLY} 1 0
  ${NSD_CreateLabel} 0 74u 100% 24u "افتح «عناوين الاتصال» (أو مركز النظام) على الكمبيوتر الرئيسي وقارن البصمة حرفاً بحرف. إذا اختلفت فلا تكمل: قد يكون الاتصال بجهاز آخر."
  Pop $0
  ${NSD_CreateCheckbox} 0 104u 100% 14u "البصمة تطابق المعروضة على الكمبيوتر الرئيسي"
  Pop $hConfirm
  ${NSD_CreateCheckbox} 0 124u 100% 12u "إنشاء اختصار على سطح المكتب"
  Pop $hDesktop
  ${NSD_Check} $hDesktop
  nsDialogs::Show
FunctionEnd
Function ConfirmPageLeave
  ${NSD_GetState} $hConfirm $0
  ${If} $0 != ${BST_CHECKED}
    MessageBox MB_ICONEXCLAMATION "أكّد مطابقة البصمة أولاً."
    Abort
  ${EndIf}
  ${NSD_GetState} $hDesktop $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $WantDesktop "1"
  ${Else}
    StrCpy $WantDesktop "0"
  ${EndIf}
FunctionEnd

Function LaunchPoms
  Exec '${PS} -WindowStyle Hidden -File "$INSTDIR\client-launch.ps1"'
FunctionEnd

Section "POMS Client" SecMain
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File "poms.ico"
  File "..\scripts\client-launch.ps1"
  File "..\scripts\client-discovery.ps1"
  File "..\scripts\client-setup.ps1"
  File "..\scripts\client-settings.ps1"
  ${If} ${Silent}
    ; silent mode never trusts blindly: the fingerprint must be given on the command line and is verified against the downloaded certificate
    ${If} $GivenFp == ""
      MessageBox MB_ICONSTOP "التثبيت الصامت يتطلب /FINGERPRINT=<بصمة الشهادة> من الكمبيوتر الرئيسي." /SD IDOK
      SetErrorLevel 6
      Abort
    ${EndIf}
    Call Probe
    ${If} $9 != "1"
      MessageBox MB_ICONSTOP "تعذر الاتصال بالخادم $ServerAddr" /SD IDOK
      SetErrorLevel 4
      Abort
    ${EndIf}
    StrCpy $Fingerprint $GivenFp
  ${EndIf}
  DetailPrint "اعتماد شهادة المكتب وحفظ إعدادات الاتصال..."
  StrCpy $R5 ""
  ${GetParameters} $R0
  ${GetOptions} $R0 "/SKIPTRUST" $R6
  ${IfNot} ${Errors}
    StrCpy $R5 "-SkipTrust"
  ${EndIf}
  ClearErrors
  nsExec::ExecToLog '${PS} -File "$INSTDIR\client-setup.ps1" -Action Install -Server "$ServerAddr" -ServerId "$ServerId" -CaSha256 "$Fingerprint" -Version "${VERSION}" $R5'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_ICONSTOP "تعذر اعتماد الخادم: لم تتطابق بصمة الشهادة أو تعذر تنزيلها. لم يتم تثبيت أي شهادة." /SD IDOK
    SetErrorLevel 5
    Abort
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"
  ; Chrome is required for the official experience; the launcher explains clearly if it is missing
  CreateDirectory "$SMPROGRAMS\POMS Enterprise"
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\POMS Enterprise.lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\client-launch.ps1"' "$INSTDIR\poms.ico" 0
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\إعدادات اتصال POMS.lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\client-settings.ps1"' "$INSTDIR\poms.ico" 0
  CreateShortCut "$SMPROGRAMS\POMS Enterprise\إزالة البرنامج.lnk" "$INSTDIR\uninstall.exe"
  ${If} $WantDesktop == "1"
    CreateShortCut "$DESKTOP\POMS Enterprise.lnk" "powershell.exe" '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$INSTDIR\client-launch.ps1"' "$INSTDIR\poms.ico" 0
  ${EndIf}
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "مكتب النائب محمد كليب"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\poms.ico"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Function un.onInit
  SetRegView 64
FunctionEnd

Section "Uninstall"
  SetShellVarContext all
  ; the office CA that this client added (pinned fingerprint) and the saved connection are removed
  nsExec::ExecToStack '${PS} -File "$INSTDIR\client-setup.ps1" -Action Uninstall'
  Pop $0
  Pop $1
  FileOpen $2 "$TEMP\poms-client-uninstall.log" w
  FileWrite $2 "exit=$0 output=$1$\r$\n"
  FileClose $2
  Pop $0
  Delete "$INSTDIR\poms.ico"
  Delete "$INSTDIR\client-launch.ps1"
  Delete "$INSTDIR\client-discovery.ps1"
  Delete "$INSTDIR\client-setup.ps1"
  Delete "$INSTDIR\client-settings.ps1"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$DESKTOP\POMS Enterprise.lnk"
  RMDir /r "$SMPROGRAMS\POMS Enterprise"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINST_KEY}"
SectionEnd
