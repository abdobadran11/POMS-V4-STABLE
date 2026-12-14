; POMS-Update.exe — installs a SIGNED update package on top of an existing POMS Enterprise server, without losing any data.
; The package (manifest + Ed25519 signature + files) is embedded; the program refuses anything that fails verification, takes a mandatory database dump, swaps the program files,
; migrates, health-checks and rolls back automatically on failure. Silent: POMS-Update.exe /S      (result: exit code 0 = updated, 1 = refused or rolled back)
Unicode true
SetCompressor lzma
CRCCheck force
!ifndef VERSION
  !define VERSION "4.1.0"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\output\POMS-Update.exe"
!endif
!ifndef PACKAGE
  !error "pass -DPACKAGE=<path to POMS-Update-x.y.z.zip>"
!endif
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\POMS-V4"
Name "تحديث POMS Enterprise إلى ${VERSION}"
Caption "تحديث POMS Enterprise إلى ${VERSION}"
OutFile "${OUTFILE}"
RequestExecutionLevel admin
BrandingText "POMS Enterprise ${VERSION} · تطوير وتنفيذ: عبده بدران"
!ifndef NUMVER
  !define NUMVER "4.1.0.0"   ; the numeric file version; windows/build-release.sh passes -DNUMVER=<x.y.z>.0 from the real version
!endif
VIProductVersion "${NUMVER}"
VIAddVersionKey /LANG=1025 "ProductName" "POMS Enterprise Update"
VIAddVersionKey /LANG=1025 "FileDescription" "POMS Enterprise signed update"
VIAddVersionKey /LANG=1025 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1025 "LegalCopyright" "© 2025-2026 عبدالرحمن إبراهيم بدران (عبده بدران) 01120151119 — مرخّص لمكتب النائب محمد كليب"
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define MUI_ICON "poms.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "تحديث POMS Enterprise إلى ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "سيُثبَّت هذا التحديث فوق النسخة الحالية دون إلغاء التثبيت ودون فقد أي بيانات.$\r$\n$\r$\n• يتحقق من توقيع الحزمة وسلامتها وتوافق الإصدار.$\r$\n• يأخذ نسخة احتياطية لقاعدة البيانات أولاً.$\r$\n• يوقف الخدمة لدقائق، يستبدل ملفات البرنامج، ثم يتحقق من أن النظام يعمل.$\r$\n• عند أي فشل يتراجع تلقائياً إلى النسخة السابقة.$\r$\n$\r$\nأغلق النظام على أجهزة الموظفين قبل المتابعة إن أمكن."
!define MUI_FINISHPAGE_TITLE "انتهى التحديث"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "Arabic"
!define PS 'powershell.exe -NoProfile -ExecutionPolicy Bypass'
Var Root

Section "Update"
  SetRegView 64
  ReadRegStr $Root HKLM "${UNINST_KEY}" "InstallLocation"
  ${If} $Root == ""
  ${OrIfNot} ${FileExists} "$Root\runtime\node\node.exe"
    MessageBox MB_ICONSTOP "لم يُعثر على تثبيت POMS Enterprise (الكمبيوتر الرئيسي) على هذا الجهاز.$\r$\nهذا الملف للتحديث فقط؛ ثبّت أولاً بـ POMS-Setup.exe." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=$PLUGINSDIR\POMS-Update.zip" "${PACKAGE}"
  File "/oname=$PLUGINSDIR\apply-update.mjs" "apply-update.mjs"
  DetailPrint "تشغيل منفّذ التحديث الآمن..."
  nsExec::ExecToLog '"$Root\runtime\node\node.exe" "$PLUGINSDIR\apply-update.mjs" --package "$PLUGINSDIR\POMS-Update.zip" --root "$Root"'
  Pop $0
  ${If} $0 != "0"
    MessageBox MB_ICONEXCLAMATION "لم يكتمل التحديث. إن كانت الحالة «تراجع» فقد عادت النسخة السابقة للعمل وبياناتك سليمة.$\r$\nراجع السجلات في:$\r$\n$Root\logs" /SD IDOK
    SetErrorLevel 1
  ${Else}
    DetailPrint "تم التحديث بنجاح."
    WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  ${EndIf}
SectionEnd
