Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define APPNAME "Nova"
!define APPVER "1.0.0"
!define APPVERSION4 "1.0.0.0"
!define APPEXE "Nova.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nova"

Name "${APPNAME}"
OutFile "/home/sandbox/nova-work/build/dist/Nova-Setup-${APPVER}.exe"
InstallDir "$LOCALAPPDATA\Programs\Nova"
InstallDirRegKey HKCU "Software\Nova" "InstallPath"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
BrandingText "Nova ${APPVER}"

VIProductVersion "${APPVERSION4}"
VIAddVersionKey /LANG=1033 "ProductName" "Nova"
VIAddVersionKey /LANG=1033 "FileDescription" "Nova installer"
VIAddVersionKey /LANG=1033 "FileVersion" "${APPVER}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APPVER}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright 2026 Nova"
VIAddVersionKey /LANG=1033 "CompanyName" "Nova"
VIAddVersionKey /LANG=1033 "OriginalFilename" "Nova-Setup-${APPVER}.exe"

!define MUI_ICON "/home/sandbox/nova-work/build/build/icon.ico"
!define MUI_UNICON "/home/sandbox/nova-work/build/build/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Nova"
!define MUI_WELCOMEPAGE_TEXT "Nova installs for your Windows account only. No administrator rights, no background services.$\r$\n$\r$\nSetup puts a Nova shortcut on your desktop and in the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPEXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open Nova"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'
FunctionEnd

Section "Nova" SecMain
  SetOutPath "$INSTDIR"
  File /r "/home/sandbox/nova-work/build/dist/win-unpacked/*"
  WriteUninstaller "$INSTDIR\Uninstall Nova.exe"
  CreateShortCut "$DESKTOP\Nova.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
  CreateDirectory "$SMPROGRAMS\Nova"
  CreateShortCut "$SMPROGRAMS\Nova\Nova.lnk" "$INSTDIR\${APPEXE}" "" "$INSTDIR\${APPEXE}" 0
  WriteRegStr HKCU "Software\Nova" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "Software\Nova" "Version" "${APPVER}"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "Nova"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${APPVER}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${APPEXE}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Nova"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall Nova.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Nova.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /F /IM ${APPEXE}'
  Delete "$DESKTOP\Nova.lnk"
  Delete "$SMPROGRAMS\Nova\Nova.lnk"
  RMDir "$SMPROGRAMS\Nova"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Nova"
SectionEnd
