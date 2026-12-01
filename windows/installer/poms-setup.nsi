; POMS V4 Enterprise — Windows installer (Server / Standalone / Client). Built on Linux by build-installer.sh (makensis).
; Silent install: POMS-V4-Setup-x64.exe /S [/MODE=server|standalone|client] [/DATADIR=D:\POMS-Data] [/SERVER=192.168.1.10]
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!ifndef VERSION
  !define VERSION "4.0.0"
!endif
!define APPNAME "نظام إدارة مكتب النائب محمد كليب — POMS V4 Enterprise"
!define SHORTNAME "نظام مكتب النائب محمد كليب"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\POMS-V4"

Name "${APPNAME}"
Caption "تثبيت ${APPNAME}"
OutFile "..\output\POMS-V4-Setup-x64.exe"
InstallDir "C:\POMS"
RequestExecutionLevel admin
BrandingText "POMS V4 Enterprise ${VERSION} · تطوير وتنفيذ: عبده بدران"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1025 "ProductName" "POMS V4 Enterprise"
VIAddVersionKey /LANG=1025 "FileDescription" "${APPNAME}"
VIAddVersionKey /LANG=1025 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1025 "LegalCopyright" "مكتب النائب محمد كليب"

!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "poms.ico"
!define MUI_UNICON "poms.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "مرحباً بك في تثبيت نظام إدارة مكتب النائب محمد كليب"
!define MUI_WELCOMEPAGE_TEXT "سيقوم هذا البرنامج بتثبيت POMS V4 Enterprise على هذا الجهاز.$\r$\n$\r$\nكل ما يحتاجه النظام موجود داخل ملف التثبيت (قاعدة البيانات والخادم)، ولا يحتاج إنترنت.$\r$\n$\r$\nتطوير وتنفيذ: عبده بدران"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION OpenPoms
!define MUI_FINISHPAGE_RUN_TEXT "تشغيل البرنامج الآن"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION ShowConnectionInfo
!define MUI_FINISHPAGE_SHOWREADME_TEXT "عرض عناوين الاتصال وكود QR لأجهزة الموظفين"

Var Mode          ; server | standalone | client
Var DataDir
Var ServerUrl
Var WantDesktop
Var hServer
Var hStandalone
Var hClient
Var hServerText
Var hDataText
Var hDesktop

!insertmacro MUI_PAGE_WELCOME
Page custom ModePage ModePageLeave
Page custom ClientPage ClientPageLeave
!define MUI_PAGE_HEADER_TEXT "مكان تثبيت البرنامج"
!define MUI_PAGE_HEADER_SUBTEXT "ملفات البرنامج فقط؛ البيانات تُحفظ في مكان منفصل تختاره في الخطوة التالية."
!insertmacro MUI_PAGE_DIRECTORY
Page custom DataPage DataPageLeave
Page custom OptionsPage OptionsPageLeave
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
  ; Defaults, then an existing installation decides, then command-line options win.
  StrCpy $Mode "server"
  StrCpy $DataDir "C:\POMS-Data"
  StrCpy $WantDesktop "1"
  ${If} ${FileExists} "$INSTDIR\client-mode.txt"
    StrCpy $Mode "client"
    FileOpen $0 "$INSTDIR\client-mode.txt" r
    FileRead $0 $ServerUrl
    FileClose $0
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
  ${GetOptions} $R0 "/SERVER=" $R1
  ${IfNot} ${Errors}
    StrCpy $ServerUrl $R1
  ${EndIf}
  InitPluginsDir
  File "/oname=$PLUGINSDIR\test-server.ps1" "test-server.ps1"
FunctionEnd

; ------------------------------------------------------------------ installation type
Function ModePage
  !insertmacro MUI_HEADER_TEXT "نوع التثبيت" "اختر دور هذا الجهاز في المكتب"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateRadioButton} 0 0 100% 14u "الكمبيوتر الرئيسي (Server) — يشغّل قاعدة البيانات والخادم وتتصل به أجهزة الموظفين"
  Pop $hServer
  ${NSD_CreateLabel} 12u 15u -12u 18u "اختر هذا لجهاز واحد فقط في المكتب. يعمل تلقائياً مع تشغيل الويندوز وبدون إنترنت."
  Pop $0
  ${NSD_CreateRadioButton} 0 40u 100% 14u "جهاز موظف (Client) — يتصل بالكمبيوتر الرئيسي عبر الواي فاي أو الشبكة"
  Pop $hClient
  ${NSD_CreateLabel} 12u 55u -12u 18u "لا يثبّت قاعدة بيانات. يحتاج عنوان الكمبيوتر الرئيسي فقط."
  Pop $0
  ${NSD_CreateRadioButton} 0 80u 100% 14u "تشغيل مستقل (Standalone) — جهاز واحد يعمل وحده بدون أجهزة أخرى"
  Pop $hStandalone
  ${NSD_CreateLabel} 12u 95u -12u 18u "مثل الكمبيوتر الرئيسي لكن لا يسمح بالاتصال من أجهزة أخرى."
  Pop $0
  ${If} $Mode == "client"
    ${NSD_Check} $hClient
  ${ElseIf} $Mode == "standalone"
    ${NSD_Check} $hStandalone
  ${Else}
    ${NSD_Check} $hServer
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function ModePageLeave
  ${NSD_GetState} $hClient $0
  ${NSD_GetState} $hStandalone $1
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Mode "client"
  ${ElseIf} $1 == ${BST_CHECKED}
    StrCpy $Mode "standalone"
  ${Else}
    StrCpy $Mode "server"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ client: server address + connection test
Function TestServer
  ; $0 = address typed by the user -> $ServerUrl normalized; $1 = "0" when the server answered
  nsExec::ExecToStack '${PS} -File "$PLUGINSDIR\test-server.ps1" -Address "$0"'
  Pop $1
  Pop $2
  StrCpy $ServerUrl $2 -2 ; drop the trailing CR/LF
FunctionEnd

Function OnTestClick
  ${NSD_GetText} $hServerText $0
  Call TestServer
  ${If} $1 == "0"
    MessageBox MB_ICONINFORMATION "تم الاتصال بالخادم بنجاح:$\r$\n$ServerUrl"
  ${Else}
    MessageBox MB_ICONEXCLAMATION "تعذر الوصول إلى $ServerUrl$\r$\nتأكد أن الكمبيوتر الرئيسي يعمل وأن الجهازين على نفس الشبكة."
  ${EndIf}
FunctionEnd

Function ClientPage
  ${If} $Mode != "client"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "عنوان الكمبيوتر الرئيسي" "اكتب العنوان الظاهر في «عناوين الاتصال» على الكمبيوتر الرئيسي"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 20u "مثال: 192.168.1.10 (يُضاف المنفذ 3000 تلقائياً)"
  Pop $0
  ${NSD_CreateText} 0 22u 100% 14u $ServerUrl
  Pop $hServerText
  ${NSD_CreateButton} 0 42u 120u 16u "اختبار الاتصال"
  Pop $0
  ${NSD_OnClick} $0 OnTestClick
  nsDialogs::Show
FunctionEnd

Function ClientPageLeave
  ${NSD_GetText} $hServerText $0
  ${If} $0 == ""
    MessageBox MB_ICONEXCLAMATION "اكتب عنوان الكمبيوتر الرئيسي."
    Abort
  ${EndIf}
  Call TestServer
  ${If} $1 != "0"
    MessageBox MB_YESNO|MB_ICONQUESTION "تعذر الوصول إلى $ServerUrl الآن.$\r$\nهل تريد المتابعة على أي حال؟ (يمكن تغيير العنوان لاحقاً)" IDYES +2
    Abort
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ data folder (server / standalone)
Function OnBrowseData
  nsDialogs::SelectFolderDialog "اختر مجلد حفظ البيانات" $DataDir
  Pop $0
  ${If} $0 != "error"
    ${NSD_SetText} $hDataText "$0\POMS-Data"
  ${EndIf}
FunctionEnd

Function DataPage
  ${If} $Mode == "client"
    Abort
  ${EndIf}
  !insertmacro MUI_HEADER_TEXT "مكان حفظ البيانات" "قاعدة البيانات والأرشيف والمرفقات والنسخ الاحتياطية"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 30u "البيانات تُحفظ منفصلة عن ملفات البرنامج، ولا تُحذف عند التحديث أو إعادة التثبيت. إذا كان النظام مثبتاً من قبل فستُستخدم بياناته الحالية تلقائياً."
  Pop $0
  ${NSD_CreateText} 0 34u -70u 14u $DataDir
  Pop $hDataText
  ${NSD_CreateButton} -65u 33u 65u 16u "استعراض..."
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

; ------------------------------------------------------------------ options
Function OptionsPage
  !insertmacro MUI_HEADER_TEXT "خيارات إضافية" "جاهز للتثبيت"
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateCheckbox} 0 0 100% 14u "إنشاء اختصار على سطح المكتب"
  Pop $hDesktop
  ${If} $WantDesktop == "1"
    ${NSD_Check} $hDesktop
  ${EndIf}
  ${If} $Mode == "client"
    ${NSD_CreateLabel} 0 24u 100% 30u "سيتم إنشاء اختصار يفتح النظام من: $ServerUrl"
  ${Else}
    ${NSD_CreateLabel} 0 24u 100% 40u "سيتم تثبيت قاعدة البيانات والخادم كخدمات ويندوز تعمل تلقائياً. البيانات في: $DataDir$\r$\nقد يستغرق الإعداد دقيقة أو دقيقتين."
  ${EndIf}
  Pop $0
  nsDialogs::Show
FunctionEnd

Function OptionsPageLeave
  ${NSD_GetState} $hDesktop $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $WantDesktop "1"
  ${Else}
    StrCpy $WantDesktop "0"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ launching
; Google Chrome is the official browser of POMS: the program opens in its own Chrome window (--app) with its own icon.
; If Chrome is missing a clear message is shown (never blocking the installation) and the default browser is used; anyone can still open
; http://localhost:3000 by hand in another browser.
Var ChromePath
Var ChromeWarned
Function FindChrome
  StrCpy $ChromePath ""
  SetRegView 64
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  ${If} $0 == ""
    ReadRegStr $0 HKCU "SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" ""
  ${EndIf}
  SetRegView 32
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
      MessageBox MB_OK|MB_ICONINFORMATION "متصفح Google Chrome غير مثبت على هذا الجهاز.$\r$\nيُنصح بتثبيته لأنه المتصفح المعتمد لنظام POMS. سيعمل البرنامج الآن بالمتصفح الافتراضي، ويمكنك أيضاً فتح العنوان يدوياً في أي متصفح آخر."
    ${EndIf}
  ${EndIf}
FunctionEnd
!macro AppShortcut LINK URL
  Call FindChrome
  ${If} $ChromePath != ""
    CreateShortCut "${LINK}" "$ChromePath" '--app=${URL}' "$INSTDIR\poms.ico" 0
  ${Else}
    Call WarnNoChrome
    CreateShortCut "${LINK}" "$WINDIR\explorer.exe" '"${URL}"' "$INSTDIR\poms.ico" 0
  ${EndIf}
!macroend

Function AppUrl
  ${If} $Mode == "client"
    Push $ServerUrl
  ${Else}
    Push "http://localhost:3000"
  ${EndIf}
FunctionEnd

Function OpenPoms
  Call AppUrl
  Pop $0
  Call FindChrome
  ${If} $ChromePath != ""
    Exec '"$ChromePath" --app=$0'
  ${Else}
    Call WarnNoChrome
    ExecShell "open" "$0"
  ${EndIf}
FunctionEnd

Function ShowConnectionInfo
  ${If} ${FileExists} "$INSTDIR\connection-info.html"
    ExecShell "open" "$INSTDIR\connection-info.html"
  ${Else}
    ExecShell "open" "$INSTDIR\connect.html"
  ${EndIf}
FunctionEnd

; ------------------------------------------------------------------ install
Section "POMS V4" SecMain
  SetShellVarContext all
  SetOutPath "$INSTDIR"
  File "poms.ico"
  File "connect.html"

  ${If} $Mode == "client"
    StrCpy $0 $ServerUrl
    Call TestServer
    DetailPrint "تثبيت جهاز موظف متصل بـ $ServerUrl"
    FileOpen $0 "$INSTDIR\client-mode.txt" w
    FileWrite $0 $ServerUrl
    FileClose $0
  ${Else}
    ; Upgrade: stop running services before replacing their files
    ${If} ${FileExists} "$INSTDIR\scripts\stop-services.ps1"
      DetailPrint "إيقاف الخدمات الحالية للتحديث..."
      nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\stop-services.ps1"'
      Pop $0
    ${EndIf}
    File /r "..\staging\*.*"
    DetailPrint "إعداد قاعدة البيانات والخدمات (قد يستغرق دقيقة أو أكثر)..."
    StrCpy $1 ""
    ${If} $Mode == "standalone"
      StrCpy $1 "-NoLan"
    ${EndIf}
    nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\install.ps1" -DataDir "$DataDir" $1'
    Pop $0
    ${If} $0 != "0"
      MessageBox MB_ICONEXCLAMATION "حدث خطأ أثناء الإعداد. راجع ملف السجل في:$\r$\n$INSTDIR\logs" /SD IDOK
      SetErrorLevel 2
    ${EndIf}
  ${EndIf}
  WriteUninstaller "$INSTDIR\uninstall.exe"

  Call AppUrl
  Pop $R9
  CreateDirectory "$SMPROGRAMS\POMS V4"
  !insertmacro AppShortcut "$SMPROGRAMS\POMS V4\${SHORTNAME}.lnk" $R9
  ${If} $WantDesktop == "1"
    !insertmacro AppShortcut "$DESKTOP\${SHORTNAME}.lnk" $R9
  ${EndIf}
  CreateShortCut "$SMPROGRAMS\POMS V4\الاتصال بخادم آخر واختبار الاتصال.lnk" "$INSTDIR\connect.html" "" "$INSTDIR\poms.ico" 0
  ${If} $Mode != "client"
    CreateShortCut "$SMPROGRAMS\POMS V4\لوحة التحكم.lnk" "powershell.exe" \
      '-NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\control.ps1"' "$INSTDIR\poms.ico" 0
    CreateShortCut "$SMPROGRAMS\POMS V4\عناوين الاتصال للموظفين.lnk" "$INSTDIR\connection-info.html" "" "$INSTDIR\poms.ico" 0
    CreateShortCut "$SMPROGRAMS\POMS V4\دليل التشغيل.lnk" "$INSTDIR\دليل_التشغيل_ويندوز.html"
    CreateShortCut "$SMPROGRAMS\POMS V4\دليل كلمة المرور.lnk" "$INSTDIR\دليل_كلمة_المرور.html"
  ${EndIf}
  CreateShortCut "$SMPROGRAMS\POMS V4\إزالة البرنامج.lnk" "$INSTDIR\uninstall.exe"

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

Section "Uninstall"
  SetShellVarContext all
  ${IfNot} ${FileExists} "$INSTDIR\client-mode.txt"
    StrCpy $1 ""
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "هل تريد حذف كل بيانات النظام أيضاً (قاعدة البيانات والأرشيف والمرفقات)؟$\r$\nاختر (لا) للاحتفاظ بها لاستخدامها عند إعادة التثبيت." /SD IDNO IDNO keep
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "تأكيد: سيتم حذف كل البيانات نهائياً ولا يمكن استرجاعها. متابعة؟" /SD IDNO IDNO keep
      StrCpy $1 "-RemoveData"
    keep:
    nsExec::ExecToLog '${PS} -File "$INSTDIR\scripts\uninstall.ps1" $1'
    Pop $0
  ${EndIf}

  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\services"
  RMDir /r "$INSTDIR\scripts"
  Delete "$INSTDIR\poms.ico"
  Delete "$INSTDIR\connect.html"
  Delete "$INSTDIR\connection-info.html"
  Delete "$INSTDIR\client-mode.txt"
  Delete "$INSTDIR\دليل_التشغيل_ويندوز.html"
  Delete "$INSTDIR\دليل_كلمة_المرور.html"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$DESKTOP\${SHORTNAME}.lnk"
  Delete "$DESKTOP\نظام POMS V4.url"
  RMDir /r "$SMPROGRAMS\POMS V4"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINST_KEY}"
SectionEnd
