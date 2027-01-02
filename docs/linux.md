# Linux: the AppImages, and the 32-bit one

Read this before touching `electron/legacy/`, `tools/build-legacy-main.mjs`, the `linux32` scripts
in the root `package.json`, or the Electron version the 32-bit Linux build is pinned to.

## Two AppImages

| File | Arch | Electron | Updater reads |
|---|---|---|---|
| `OpenWar3-<version>.AppImage` | x86-64 | the project's (44) | `latest-linux.yml` |
| `OpenWar3-<version>-i386.AppImage` | x86 (32-bit) | **18.3.15** | `latest-linux-ia32.yml` |

`pnpm release` builds the first, `pnpm release:linux32` the second (`dist:linux32` without the
upload). They are two electron-builder runs because electron-builder has no per-arch
`electronVersion`, the same reason the Windows build carries its own `-c.electronVersion` flag
(docs/windows.md).

The updater needs nothing of its own for this. electron-builder names a non-x64 Linux update file
after its arch (`app-builder-lib` `getArchPrefixForUpdateFile`), and electron-updater asks for the
file named after the RUNNING process's arch (`Provider.getChannelFilePrefix`: `-linux` + `-ia32`
unless `x64`). So a 32-bit install reads `latest-linux-ia32.yml` and is offered the i386 AppImage,
and a 64-bit one never sees it. The one way to break this is to publish the i386 AppImage without
its yml: the 32-bit players then never hear of an update.

## A Wayland session plays through X11

Read this before touching [`electron/linuxDisplay.mjs`](../electron/linuxDisplay.mjs).

Electron 38 and later opens a native Wayland window in a Wayland session. A player on
CachyOS/Hyprland could not edge-scroll reliably in one, and `--ozone-platform=x11` (XWayland)
fixed it. So a launch that Chromium has put on Wayland starts itself again with that argument,
before there is a window. What the compositor does differently at the screen's edge was not
measured.

- **It has to be a second launch.** Chromium picks the platform before the main script runs:
  `app.commandLine.appendSwitch("ozone-platform", …)` and a changed environment were both tried
  from `main.mjs` and both ignored (Electron 44). A flag in the `.desktop` entry would miss everybody
  who runs the AppImage itself.
- **An AppImage is started again by hand** (`relaunchWith` in `main.mjs`), never with
  `app.relaunch`: its helper runs from the AppImage's mount, which is gone when the old process
  is, so the game closed and never came back. Test any change here on a BUILT AppImage.
- **What Chromium chose** is the `ozone-platform` switch as the main script finds it: `wayland` or
  `x11`. Electron 18 (the i386 build) says nothing there and uses X11 anyway.
- **It is left alone** when the command line already names a platform (the player's choice, and
  what stops a loop), when there is no local X server to use (`DISPLAY` unset, or its socket
  gone), and under the headless test tool.
- **To keep the Wayland window:** `"displayBackend": "wayland"` in `~/.config/openwar3/settings.json`,
  or `--ozone-platform=wayland`. The reason to want it is sharpness: a compositor may upscale
  XWayland windows under fractional scaling.

This replaced "Confine Mouse", an option that locked the pointer and drew the cursor in the page.
It trailed the hand by a frame or two and did not solve the player's problem.

## The mouse stays in the window while a match is played

[`electron/mouseConfine.mjs`](../electron/mouseConfine.mjs), for a desk with two monitors; when it is
held and when it is free is in [pause.md](pause.md). Electron has no call for it, so the shell asks
the X server itself through `koffi` (an FFI library, prebuilt per platform, the third runtime
dependency): four XFixes pointer BARRIERS round the window. They belong to our connection, so a crash
leaves none behind. A big enough jump of the mouse out of a corner gets past them, so the mouse's place
is read again every 100 ms and a stray one is brought back.

**Nothing on Wayland**: the barriers of an XWayland server hold nothing, and a game started there with
`"displayBackend": "wayland"` has no X server at all. The 32-bit AppImage carries the i386 library and
has not been tried; a library that will not load is a line in the log and a mouse that is free.
`"confineMouse": false` in `settings.json` turns it off. `pnpm app:lan` has it off, or its two windows
would fight over the mouse.

To try it without touching the desktop: a nested `Xephyr :77` with a window manager in it, the app
inside, and `xdotool mousemove_relative` in small steps. `xdotool mousemove` WARPS, and no barrier
stops a warp. `tools/tests/mouse-confine-test.mjs` covers the decisions with the system stubbed.

## NixOS: `appimage-run`

Read this before touching [`electron/appImage.mjs`](../electron/appImage.mjs).

`appimage-run` unpacks the AppImage into `~/.cache/appimage-run/<hash>` and runs it in a bubblewrap
sandbox, with `APPIMAGE` still naming the packed file, which cannot mount itself in there. Two
things started that file all the same, and each closed the game for good:

- **Starting again** (`relaunchWith` in `main.mjs`: the X11 launch above, a video option that needs
  a restart). Up to 0.4.83 a Wayland launch printed "starting again on X11" and was gone. A copy
  that runs from a folder that stays now starts its own executable (`restartProgram`).
- **An update** (`updates.mjs`). electron-updater swaps the file and starts the new one through its
  `spawnLog`; there it is handed to `appimage-exec.sh`, `appimage-run`'s own script and on the PATH
  in its sandbox, which unpacks the new version and runs it (`startPacked`).

To reproduce without NixOS: take `appimage-exec.sh` from nixpkgs (`pkgs/build-support/appimage`),
fill in its two `@…@` placeholders, put it on the PATH and run it on a build under
`bwrap --dev-bind / / --die-with-parent`, on an Xvfb with `XDG_SESSION_TYPE=wayland` and
`WAYLAND_DISPLAY` set. For an update, build two versions with a `generic` publish URL on localhost.

## Why Electron 18

Electron stopped publishing `linux-ia32` after **18.3.15**: its 19.0.0 release has `linux-x64`,
`linux-arm64` and `linux-armv7l` assets and no `linux-ia32`, and nothing since has one. So a 32-bit
AppImage is Electron 18 (Chromium 100, Node 16.13, out of support since 2022) or nothing. The page
is the same bundle either way: the renderer runs on Chromium 100 unchanged (es2022 target, nothing
it uses is newer — checked at the time this was added; a `:has()`, a `structuredClone`, an
`AbortSignal.timeout` would change that).

The MAIN process is where the gaps are, and they are filled in ONE place, in front of the shell
rather than inside it: `electron/legacy/compat.mjs`, bundled with `electron/main.mjs` behind it
into `electron/main-legacy.cjs` by `tools/build-legacy-main.mjs` (gitignored, rebuilt by the
scripts). The i386 build points `main` at that file with `-c.extraMetadata.main`.

- **An ES module main script** arrived in Electron 28 — so the bundle is CommonJS.
- **`protocol.handle`** (Electron 25), which `ow3-install://` is served through — adapted onto
  `registerStreamProtocol`.
- **`Response`, `Readable.toWeb`, `globalThis.crypto`** (Node 17–19) — the three web-ish globals
  `install.mjs` and the relay reach for.
- **Chromium 100 collects its own garbage too late.** The menu load leaves 1–1.6 GB of garbage in
  the renderer's Oilpan heap that Chromium only collects ~15 s later; a 64-bit process rides that
  out and a 32-bit one runs out of address space (three crashes out of three before the menu drew).
  The shell asks for a collection whenever the renderer has grown 400 MB since its last low point.
  Measured, allocator not found, and the numbers are in the file's own comment.

`pnpm dist:linux32` then `release/linux-ia32-unpacked/openwar3` is the build as shipped. Running it
on a 64-bit machine needs the i386 NSS/NSPR/sqlite libraries, which apt will download without
root (`apt-get download libnss3:i386 libnspr4:i386 libsqlite3-0:i386`, `dpkg -x` each, point
`LD_LIBRARY_PATH` at the result). The 64-bit Electron 18 from its GitHub release runs
`electron/main-legacy.cjs` directly and is the quicker way to test the shell itself — it is the
same Chromium, only with more address space, so it shows the garbage without dying of it.

## What is not solved

The peak is lowered, not removed: ~2.0 GB resident and ~2.7 GB mapped during the menu load on the
32-bit build. On a 64-bit kernel a 32-bit process has 4 GB of address space; on a 32-bit KERNEL
it has 3 GB, which is less headroom than we measured with. A crash on a real 32-bit machine is
most likely this, and the next lever is finding the Blink object behind the garbage (the
elimination so far is in `compat.mjs`) rather than a lower threshold.
