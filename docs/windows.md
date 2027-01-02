# Windows: the installer, and where the app finds the game

Read this before touching `packaging/windows-installer.nsh`, the `win`/`nsis` blocks of the root
`package.json`, `electron/locate.mjs`, or the Electron version the Windows build is pinned to.

## One installer, two architectures

`pnpm dist:win` (and `pnpm release:win`, which also uploads) builds **one**
`OpenWar3-Setup-<version>.exe` holding a 64-bit and a 32-bit app. electron-builder packs both
archives into the installer and extracts the one the running Windows can execute, so there is no
"which download do I want" question on the landing page. It builds on Linux, with ONE Windows
program that has to run: `makensis` ships with electron-builder and the executable's icon/version
resources are edited in JavaScript (`resedit`), but the uninstaller is made by compiling a stub
installer and RUNNING it, which on Linux is `spawn wine` — without a `wine` on `PATH` the build
fails at the very end with `wine process failed ENOENT`. Any Wine does; with no root, Flathub's
works as a shim:

```sh
flatpak install --user flathub org.winehq.Wine/x86_64/stable-25.08
printf '#!/bin/sh\nexec flatpak run --user --filesystem=home org.winehq.Wine "$@"\n' > ~/bin/wine && chmod +x ~/bin/wine
```

Under Wine the installer is only good for checking PAGES and FILES, not for trusting its "is
OpenWar3 running?" check: Wine's `powershell.exe` and `findstr.exe` stubs both answer "yes", so
every install stops on "OpenWar3 is running". Run it with
`WINEDLLOVERRIDES="findstr.exe,powershell.exe=d"` to get past that. It is a Wine artifact, not a
bug in the installer.

**The Windows build runs on Electron 43, not the 44 the rest of the project uses.** Electron 44
stopped publishing `win32-ia32` binaries (electron/docs/breaking-changes.md, "Removed: Windows
32-bit (ia32) and Linux 32-bit ARM (armv7l) support"), and 43 is the last line that has them — it
is supported until January 2027. The pin is `-c.electronVersion=43.7.0` in the two `win` scripts,
because electron-builder has no per-platform `electronVersion`. When 43 reaches end of life the
choice is to drop 32-bit (take the flag out and the `ia32` arch with it) or to stay on 43; the
renderer bundle is the same either way.

A 32-bit renderer cannot have the 4 GiB V8 heap the 64-bit one is given, so `electron/main.mjs`
states 1536 MiB for `ia32` instead.

### One native library, and only this system's

The mouse is kept in the window by `ClipCursor` ([`electron/mouseConfine.mjs`](../electron/mouseConfine.mjs),
[pause.md](pause.md)), called through `koffi`, whose prebuilt library is a package per system and
architecture. All four we use are dependencies, so every build would carry all four; the last line of
`build.files` in `package.json` leaves out the ones that are not for the build's own `${os}` and `${arch}`.
Two traps there: `${platform}` is the machine that BUILDS, so a Windows build made on Linux got the Linux
library; and a `files` list under `win` or `linux` is a second list that starts from the whole
repository, not an addition to the first.

`ClipCursor` is shared with every program and dropped by the system when it likes, so it is laid again
ten times a second while it is wanted. It was checked under Wine, 64- and 32-bit, and not yet on a real
Windows.

## The installer takes a folder of its own

`packaging/windows-installer.nsh` is an `include` into electron-builder's assisted installer. It
adds a welcome page, the headless test tool's launcher (below) and one uninstaller guard, and
nothing else: the directory page is
electron-builder's own, pre-filled with `Program Files\OpenWar3` (or the last install's folder on
a reinstall), and the installer never asks whether Warcraft III is there.

It used to. The directory page was relabelled to ask for the **Warcraft III folder**, refused
anything that was not a 1.30.4 install, and put the app in `<Warcraft III>\OpenWar3\`. That
locked out every player whose copy was elsewhere or another build, and bought nothing the app
does not already do itself: the game is
found or picked at FIRST LAUNCH (next section), so the installer has no reason to know where it
is. The welcome page names the recommended install and the supported builds
(`OW3_RECOMMENDED_VERSION`, `OW3_SUPPORTED_BUILDS`, which `pnpm app:test` checks against
`src/vfs/version.ts`).

`perMachine` is on: an install from before this change is machine-wide, and an update has to find
it where it is (electron-builder reads `InstallLocation` from HKLM), which also means an old
`<Warcraft III>\OpenWar3\` install keeps updating in place.

### The headless test tool's launcher

The 64-bit install also gets **OpenWar3 Headless Tests.exe** beside `OpenWar3.exe`
(docs/headless-tests.md). It is the tool's only door on Windows: by the developer's choice there
is no Start Menu entry and no desktop shortcut. It is a second, tiny NSIS program
(`packaging/headless-tests-launcher.nsi`, a silent "installer" whose one section is
`Exec '"$EXEDIR\OpenWar3.exe" --test-lab'`), so it needs no compiler the build does not already
have. It is compiled by the build's `afterPack` hook (`packaging/after-pack.cjs`, every Windows
build whatever the script) with electron-builder's own makensis, to
`build/headless-tests-launcher.exe` (ignored like the rest of `build/`). NOT by `!makensis` inside
the installer script, which was tried: on Linux that directive picks the compiler to run from the
shell's `$_` variable, the last program the shell started, and ran `/usr/bin/timeout` under one
wrapper and nothing at all under `pnpm dist:win`. Its icon is
`build/headless-tests.ico`, which `tools/make-icon.mjs` writes on every `dist:win`. The
uninstaller's `RMDir /r` removes it with the app. To try it without a Windows machine, put it
beside any `OpenWar3.exe` and run it under Wine: it starts that exe with `--test-lab`.

### The trap: the uninstaller removes `$INSTDIR` whole

electron-builder's uninstaller is `RMDir /r $INSTDIR`. The template appends `\OpenWar3` to a
chosen folder only when the path does not already *contain* "OpenWar3", so a Warcraft III folder
under `D:\OpenWar3 stuff\` could be installed into directly, and older installs sit inside a game
folder by design. `customRemoveFiles` therefore never removes a folder holding `.build.info` or
`Warcraft III.exe`, whatever put it in the registry — keep it.

## The app finds the game at first launch

The app never shows the folder picker when it can find the game. Before the window opens,
`electron/main.mjs` asks `detectInstall` whenever nothing valid is remembered, and remembers what
it finds exactly as a picked folder is remembered. The first place it looks is the executable's
own grandparent (`<Warcraft III>\OpenWar3\OpenWar3.exe` — where the old installer put the app,
and where a player may still choose to), then the registry list below through `reg.exe` (no native
module, which would have to be built for both architectures), then the launcher's default
folders. The same "beside the app" look works for an AppImage dropped into a game folder, where it
is the AppImage FILE's folder (`APPIMAGE`) and not its mount that counts. Nothing found means the
load gate's folder picker, unchanged.

| Where | Written by |
|---|---|
| `HKCU\Software\Blizzard Entertainment\Warcraft III` → `InstallPath` | the classic installer; the Battle.net launcher kept it |
| `HKLM\SOFTWARE\(WOW6432Node\)Blizzard Entertainment\Warcraft III` → `InstallPath` | same, machine-wide |
| `HKLM\SOFTWARE\(WOW6432Node\)Microsoft\Windows\CurrentVersion\Uninstall\Warcraft III` → `InstallLocation` | the launcher's uninstall entry |
| `Program Files (x86)\Warcraft III`, `Program Files\Warcraft III` | the launcher's default |

None of these is trusted: each candidate goes through the same version check the picker asks
(`electron/install.mjs` `looksLikeInstall`), so a stale value is just the next row.

## Unsigned

The installer is not code-signed, so SmartScreen says "Windows protected your PC" on first run
(**More info → Run anyway**). Signing is a certificate purchase, not a code change: set
`CSC_LINK`/`CSC_KEY_PASSWORD` (or `win.azureSignOptions`) and electron-builder signs both the app
and the installer.
