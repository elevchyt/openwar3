; OpenWar3's Windows installer — electron-builder's ASSISTED NSIS installer (package.json
; `build.nsis`), with a welcome page of our own and one guard in the uninstaller.
;
; The installer does NOT ask for the Warcraft III folder. It installs into a folder of its own
; (`Program Files\OpenWar3` by default, or wherever the player points the directory page), and the
; game is found by the app itself on first launch: electron/locate.mjs looks where Blizzard's
; installers wrote it down, and the load gate's folder picker (src/ui/gate.ts) asks for anything it
; cannot find. An installer that refused to go on without a Warcraft III folder bought nothing the
; app does not already do itself (docs/windows.md).
;
; How this file is wired in, since none of it is visible from here (app-builder-lib
; templates/nsis/assistedInstaller.nsh):
;   • it is included into the script HEADER, before common.nsh/MUI2/multiUser and before the
;     plugin directories are registered — so a MACRO is expanded where the template inserts it and
;     may use everything the template has by then, while a top-level Function may use no plugin;
;   • the installer script is compiled TWICE, once to build the uninstaller, and a Function
;     that one of the two never calls is warning 6010, which electron-builder treats as an error.

; Stated to the player on the welcome page; `pnpm app:test` checks both against what the app
; itself says (RECOMMENDED_INSTALL and SUPPORTED_BUILDS, src/vfs/version.ts).
!define OW3_RECOMMENDED_VERSION "1.29"
!define OW3_SUPPORTED_BUILDS "1.17 to 1.27b, 1.28.5, 1.29.1, 1.29.2, 1.30.1, 1.30.4 and 1.31.1"

!include LogicLib.nsh

!ifndef BUILD_UNINSTALLER

!macro customWelcomePage
  ; Skips the welcome page on an update, like every other page electron-builder shows. Defined
  ; HERE and not at the top level: `${isUpdated}` calls the StdUtils plugin, whose directory is
  ; only registered after this file is included.
  Function ow3SkipIfUpdated
    ${If} ${isUpdated}
      Abort
    ${EndIf}
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE ow3SkipIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "Welcome to OpenWar3"
  !define MUI_WELCOMEPAGE_TEXT "OpenWar3 plays out of your own copy of Warcraft III: The Frozen Throne and ships none of its files.$\r$\n$\r$\nWe recommend Warcraft III ${OW3_RECOMMENDED_VERSION}, the $\"Warcraft III (Legacy)$\" install Battle.net offers beside Reforged. Other versions work too: ${OW3_SUPPORTED_BUILDS}. Reforged itself is not supported.$\r$\n$\r$\nYou do not need the game to install OpenWar3: the first time OpenWar3 starts, it looks for the game and asks you for its folder if it cannot find it.$\r$\n$\r$\nClick Next to continue."
  !insertmacro MUI_PAGE_WELCOME
!macroend

; The HEADLESS TEST TOOL (docs/headless-tests.md) is found in the app's OWN folder and nowhere
; else: "OpenWar3 Headless Tests.exe" beside OpenWar3.exe, wearing the tool's icon (the wordmark
; with a flask, build/headless-tests.ico from tools/make-icon.mjs). No Start Menu entry and no
; desktop shortcut, by the developer's choice. The launcher is its own small NSIS program
; (packaging/headless-tests-launcher.nsi), compiled before this script by the build's `afterPack`
; hook (packaging/after-pack.cjs) with the same makensis — so it is rebuilt with every installer and
; never kept in the repo. Only the 64-bit app gets it: the 32-bit one refuses the tool
; (electron/main.mjs), and a launcher that silently does nothing is worse than none. The
; uninstaller's `RMDir /r $INSTDIR` takes it away with the app.
!macro customInstall
  ${If} ${RunningX64}
    File "/oname=$INSTDIR\OpenWar3 Headless Tests.exe" "${PROJECT_DIR}/build/headless-tests-launcher.exe"
  ${EndIf}
!macroend

!else

; The uninstaller removes $INSTDIR whole (`RMDir /r`). An older installer put the app INSIDE the
; Warcraft III folder, and the directory page still lets a player point anywhere, so a folder that
; IS a Warcraft III install is refused here: this is the one line in the installer that could
; destroy something that is not ours.
!macro customRemoveFiles
  ${If} ${FileExists} "$INSTDIR\.build.info"
  ${OrIf} ${FileExists} "$INSTDIR\Warcraft III.exe"
    DetailPrint "Not removing $INSTDIR: it is a Warcraft III folder, not OpenWar3's."
  ${Else}
    ; electron-builder's own removal, unchanged (templates/nsis/uninstaller.nsh).
    ${if} ${isUpdated}
      CreateDirectory "$PLUGINSDIR\old-install"

      Push ""
      Call un.atomicRMDir
      Pop $R0

      ${if} $R0 != 0
        DetailPrint "File is busy, aborting: $R0"

        Push ""
        Call un.restoreFiles
        Pop $R0

        Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
      ${endif}
    ${endif}

    SetOutPath $TEMP
    RMDir /r $INSTDIR
  ${EndIf}
!macroend

!endif
