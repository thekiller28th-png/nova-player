; Nova installer customisations (one-click, per-user, no admin prompt)
!macro customHeader
  BrandingText "Nova"
!macroend

!macro customInit
  nsExec::Exec 'taskkill /F /IM Nova.exe'
  Sleep 300
!macroend

!macro customInstall
  WriteRegStr HKCU "Software\Nova" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "Software\Nova" "Version" "${VERSION}"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Nova"
!macroend
