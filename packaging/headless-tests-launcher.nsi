; "OpenWar3 Headless Tests.exe" — the HEADLESS TEST TOOL's door (docs/headless-tests.md). It sits
; beside OpenWar3.exe in the install folder and does one thing: start that exe with `--test-lab`
; and leave. There is no Start Menu entry and no desktop shortcut for the tool, by the developer's
; choice; this file in the app's own folder is the whole of how a player finds it.
;
; It is an NSIS program because NSIS is the one Windows compiler the build already has
; (electron-builder's `makensis`, which runs on Linux): a silent "installer" whose only section is an
; Exec is a launcher with no window and no console flash. It is compiled by the build's `afterPack`
; hook (packaging/after-pack.cjs) just before the installer, so the exe is never kept in the repo and
; no build script has to remember it.
;
; Defines, passed by packaging/after-pack.cjs:
;   OUT          where to write the exe
;   APP_EXE      the app's exe name beside it (electron-builder's PRODUCT_FILENAME + ".exe")
;   ICON         the tool's icon (build/headless-tests.ico, the wordmark with a flask)
;   VERSION      the app version, for the file's version resource

Unicode true
Name "OpenWar3 Headless Tests"
OutFile "${OUT}"
Icon "${ICON}"
RequestExecutionLevel user
SilentInstall silent
SetCompressor /SOLID lzma

; What Explorer's Details tab and Task Manager call it.
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "OpenWar3"
VIAddVersionKey "FileDescription" "OpenWar3 Headless Tests"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "OpenWar3"

Section
  ; The app finds its own data folder and the game by itself; the tool needs nothing else.
  ; Started from $EXEDIR, not the working directory: a double-click in Explorer and a pin to the
  ; taskbar do not agree on where that is.
  SetOutPath "$EXEDIR"
  Exec '"$EXEDIR\${APP_EXE}" --test-lab'
SectionEnd
