; Uninstalling Mascot also removes its registration with the browsers (the native messaging
; host the browser extension uses), so nothing points at the removed app.
!macro customUnInstall
  DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\com.mascot.downloader"
  DeleteRegKey HKCU "Software\Chromium\NativeMessagingHosts\com.mascot.downloader"
  DeleteRegKey HKCU "Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.mascot.downloader"
  DeleteRegKey HKCU "Software\Microsoft\Edge\NativeMessagingHosts\com.mascot.downloader"
  DeleteRegKey HKCU "Software\Vivaldi\NativeMessagingHosts\com.mascot.downloader"
  DeleteRegKey HKCU "Software\Mozilla\NativeMessagingHosts\com.mascot.downloader"
!macroend

; "Run Mascot" on the last page: the installer window goes first, so it closes at once. Starting a
; just-installed program can take seconds (Windows checks it first), and the installer would show
; until then. Started directly, not through Explorer: this installer is for the current user only.
!macro customFinishPage
  Function StartApp
    HideWindow
    ${if} ${isUpdated}
      StrCpy $1 "--updated"
    ${else}
      StrCpy $1 ""
    ${endif}
    Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $1'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend
