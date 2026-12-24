# The Android app

OpenWar3 on Android is the same `dist/` the desktop app serves, in Android's own WebView, wrapped
by [Capacitor](https://capacitorjs.com). It is a sideloaded APK — not a store app — that finds the
player's Warcraft III folder once, keeps our files in the app's private storage, and updates itself
from the GitHub release, as the desktop app does.

Read this before touching [`android/`](../android/), [`src/platform/android.ts`](../src/platform/android.ts),
[`src/ui/touchControls.ts`](../src/ui/touchControls.ts), the touch buttons in `src/ui/hud.ts`
(`buildTouchButtons`) or [`tools/release-android.mjs`](../tools/release-android.mjs).

## The shape: a second shell behind the same bridge

Electron does not run on Android, and none of `electron/*.mjs` (Node) comes along. What makes the
port small is that the page never talks to the desktop shell directly: everything it asks for goes
through ONE object, `window.ow3native` (`electron/preload.cjs`), and the page already boots without
it in a browser. The Android app is a second implementation of that object:

| Desktop (Electron) | Android |
|---|---|
| `ow3-install://` scheme, read off disk (`electron/install.mjs`) | the Storage Access Framework tree the player picked, served at `https://localhost/_ow3install/…` by a request hook (`InstallStore.java`, `OW3WebViewClient.java`) — the same two routes and the same ranged reads, the range named in the QUERY (see "Reading the install") |
| the data folder (`electron/dataDir.mjs`): `replays/`, `saves/`, `CustomMapData/`, `.logs/` | the app's private storage (`Context.getFilesDir()`, Capacitor's `Directory.Data`), same folder names, the stores ported to TS on `@capacitor/filesystem` (`src/platform/android.ts`) |
| `electron-updater` (`electron/updates.mjs`) | `Updater.java`: the latest GitHub release's `OpenWar3-<version>-android.apk`, handed to the system installer |
| Exit Program → `window.close()` | `ow3native.exit` → `App.exitApp()` |
| Escape key | the BACK button (dispatched as Escape) |

A member with no Android meaning is LEFT OUT of the bridge, which the page already reads as "an
older shell": `vsync`, `renderer` and `gpu` (Chromium launch switches — a WebView has none), the LAN
beacon (`servers` answers nobody), `mapSites` (no embedded web view), `replays.watchVersion`.
`isDesktopApp()` is true on Android too: it means "a shell that remembers the install and keeps our
files", which is exactly what the gate and the stores ask.

## Where things are kept

- **Our files** — `/data/data/dev.elevchyt.openwar3/files/{replays,saves,CustomMapData,.logs}`.
  Private to the app: no permission, no other app can read them, and Android removes them when the
  app is uninstalled. The WebView's own localStorage/IndexedDB (options, profiles, campaign
  progress) live under the same app folder.
- **The Warcraft III folder** — wherever the player put it (copied over USB, from a PC). The app
  gets it through `ACTION_OPEN_DOCUMENT_TREE` and keeps a PERSISTABLE grant to that one tree, so it
  is asked once, as on the desktop. No storage permission is requested. The only writes there are
  the desktop's two: `CustomKeys.txt` (the hotkey editor) and `Maps\Download\` (a LAN map).
- The version check at the pick is `looksLikeInstall` again (`InstallStore.PLAYABLE_STORES` must
  agree with `electron/install.mjs` `REQUIRED_VERSION`/`NORMALIZED_STORES`).

## Touch controls

WC3 has no touch input, so the gestures are the developer's, and each one is a MOUSE gesture
replayed through the gamepad's drawn cursor (`virtualMouse`, ui/gamepad.ts) — every handler in the
game sees an ordinary mouse:

| Gesture | Mouse |
|---|---|
| one finger, tap | left click — on a GOLD MINE it only moves the cursor there (see below) |
| two fingers, tap | right click (at the first finger; between them when they land together) |
| tap, then tap and hold (and drag) | left button held — a selection box |
| tap, tap | double left click — every unit of that type on screen; on a gold mine, the one click that selects it |
| one finger, drag | middle button held — drag-pan (on a menu: scrolls the list under the finger) |
| two fingers, move | drag and zoom the map at once, each finger holding its own point of the ground (on a menu: the wheel) |
| one finger, drag on the minimap | the view follows the finger — only the view, no button goes down (a TAP there is the left click above: it moves the view, or aims an armed order there) |

**The two-finger map gesture** (`touchGrab`/`touchDrag` in render/mapViewer.ts, the arithmetic in
render/touchCamera.ts) is the one gesture NOT said as a mouse: the wheel zooms by rungs and the
middle-button pan by a rate, and neither keeps a finger on its point of the map. The ground under
each finger is taken at the grab (on the plane through the focus, which stops following the terrain
while the fingers are down), and every move solves for the camera that puts those two points back
under the fingers: the ground answer for spread and midpoint first, then fitted on the SCREEN
(Gauss-Newton over focus and distance). A twist cannot be followed — WC3's camera does not turn —
and the fit then splits the difference. The limits are the mouse's: the map's camera bounds, which a
script may have set to one room, and "Maximum Zoom" (the near end is 700 rather than the wheel's
1250). At a limit the fingers slip, and are back on their points once they return inside it. Either
finger lifting ends the gesture, and so does a cinematic, a script's camera or a pause.

Timing is read off the touches' own `timeStamp`s, never `performance.now()` or a timer: a match
drawing slowly delivers events late, and a timer racing the lift turned double taps into holds. The
browser's own reading of a touch (trusted `pointerType: "touch"` events, the compatibility mouse
events) is stopped at the window before anything sees it — `touchControls` is imported right after
`ui/fullscreen` in `main.ts` so its capture listeners run before the gamepad's, which would read a
trusted pointerdown as the real mouse taking the pointer back. Edge-scroll is off in touch mode (the
cursor stays where the last finger was).

**The cursor is always drawn** (the developer's rule: the click buttons and the gold-mine tap below
aim by it). It stands in the middle of the screen before the first touch, and `keepCursor` re-reads
it five times a second between touches, so it comes back by itself after a loading screen or a
cinematic, and turns into the reticle the moment a button arms an order. A cinematic still hides it,
as in the original.

Touch mode is on in the Android app on a device with a touch screen (`maxTouchPoints`), in a
browser whose only pointer is coarse, and with `?touch`
(test it on a desktop under Chrome's touch emulation, or by CDP `Input.dispatchTouchEvent` — give
double taps explicit `timestamp`s, a headless SwiftShader page is far slower than a hand).

**The buttons** (touch mode only, players only). Their faces are OUR drawings
(`ui/touchIcons.ts`, SVG in the command-button manner, picked by the developer from drawn
options) — never the game's art:

- **Town** (a keep), at the far left: select and centre the next of the player's buildings — main
  hall, altar, unit producers, upgrade buildings, towers, shops, then farms and the rest — the
  gamepad's L2 cycle (`rts.ts`
  `buildingRank`). Any other press or key in between starts it again at the hall
  (`cycleBuilding(restart)`).
- **Army** (three helmets), under it, level with the idle-worker button: the "-" key — select
  every army unit; a double tap also jumps the camera.
- **Left Click** and **Right Click** (a mouse with that button lit), side by side at the same
  height at the far right, half as large again as the others: a click where the cursor stood
  BEFORE the finger came down on the button (`clickBeforeTouch` — tapping the button moved the
  cursor onto it). The cursor sits where the player last touched.

**Gold mines take a double tap** (the developer's rule, the one exception): a mine's pick reaches
300 units round the rock (`rts.ts` `minePickAt`), so single taps meant for the ground beside it
kept selecting it. A single tap that would select a mine — a bare one, or the Haunted or
Entangled Gold Mine built over one (its building, or its rock inside the same 300 units); nothing
else under it, no order armed, the tap on the world rather than on the HUD (`tapSelectsMine`,
`selectsMineAt`) — only puts the cursor on it; a double tap (or the Left Click button) selects it.
- **Chat** (a speech scroll), in the console's bottom-right corner over its frame: opens or puts
  away the chat line (the gamepad's L3+R3 path). Focusing the line brings up the phone's keyboard,
  and in touch mode the line rides at the TOP of the frame, clear of it (see "The keyboard").

## Small screens

A phone's stage is ~426 CSS pixels tall. Every HUD length is a fraction of `--stage-h`, but a few
console sizes were fixed pixels, and the floors of its `clamp()`s too — invisible at 1080p, where
the proportional size is larger, and decisive on a phone: a cell's `min-height: 34px` held every
command-card row 6px taller than its cell (the third row ran off the screen), and the stat icons'
34px and the 12–17px name, "Training" label and queue digits stood at their 1080p size in a panel
40% as tall. They are written in `--hud-px` (style.css `:root`), a pixel that equals 1px at a
1080-line frame and above and shrinks with the stage below it, so the desktop is unchanged and the
phone keeps the desktop's proportions. The map list's working ring takes the same unit.

## Gamepads

A TV box such as the Super Console X has no touch screen and is played with a pad, so the Android
app PAIRS A PAD BY ITSELF (`autoPair` in ui/gamepad.ts): any pad the page can see is paired with no
START press and no Detect Gamepad window, unless the player unpaired that one (Options). The
WebView shows a page a pad only after one of its buttons is pressed; besides `gamepadconnected`
the app looks once a second (`AUTO_PAIR_LOOK_MS`) while none is paired. With no touch screen the
touch layer stays off, so such a box gets no finger buttons.

## Defaults

`ANDROID_DEFAULTS` in data/options.ts: what differs from the table on Android — the printed hotkey
on a command button (`showHotkeys`) is off, since there is no keyboard to press it on, and so is
Antialiasing (`antialias`), a multisampled world buffer being a real cost on a mobile GPU. A stored
value still wins — except one written before the row had its Android default: OK writes every
row, so such a value is the desktop's, and it is dropped once (`ANDROID_MARKS`, one store marker
per row). The weak-GPU prompt (ui/weakGpu.ts) is never asked on Android: every phone is a
mobile GPU, and its answer (720p, every row lowest) is a laptop's.

## Updating

`Updater.java` asks `api.github.com/repos/elevchyt/openwar3/releases/latest` a few seconds after
launch, and offers an update when the release's tag is newer than the app's `versionName` AND the
release carries `OpenWar3-<tag>-android.apk`. The flow is the desktop's (nothing is fetched until
the player says so): download into `cache/updates/`, check it IS OpenWar3, then hand it to the
system installer through the FileProvider. Android always asks the player to confirm an install for
a sideloaded app, and the first time it also asks them to allow OpenWar3 to install apps
(`REQUEST_INSTALL_PACKAGES`) — that screen is opened for them and the install carries on when they
come back.

`versionName` is `package.json`'s version and `versionCode` packs it (0.4.30 → 4030;
`android/app/build.gradle`), so bumping `package.json` is still the whole of a version bump.

## The signing key — the one thing that cannot be redone

Android installs an update only if it is signed by the SAME key as the installed app. A lost key
means every player must uninstall (losing their saves, which live in the app's storage) and
reinstall.

THE key was made on 2026-12-09 (RSA 4096, alias `openwar3`, a PKCS12 store with one password for
store and key; certificate SHA-256
`73:E8:EC:87:0C:CE:24:11:F9:99:13:DB:D8:CB:F3:0E:3D:7F:ED:13:29:B9:C3:AF:6F:A0:F9:E7:C1:90:E0:8C`
— `apksigner verify --print-certs` on any release APK must show it). It lives in the
repository's Actions secrets, and a release is built ON GITHUB:

| Secret | |
|---|---|
| `OW3_KEYSTORE_BASE64` | the `.jks`, base64 |
| `OW3_KEYSTORE_PASSWORD` | its password |
| `OW3_KEY_ALIAS` | `openwar3` |
| `OW3_KEY_PASSWORD` | the same password |

A secret cannot be read back out of GitHub, so the secrets are where the key is USED, not a
backup of it: keep the `.jks` and its password somewhere safe off GitHub as well.

### Releasing from GitHub

`.github/workflows/android-release.yml` runs `tools/release-android.mjs --publish` with the key
decoded from those secrets. It fires by itself when a release is PUBLISHED, and by hand from the
Actions tab (`gh workflow run android-release.yml -f tag=v0.4.31`; no tag = the latest release)
— either way it builds the TAG and uploads `OpenWar3-<version>-android.apk` onto it, replacing
one already there. GitHub runs a `release` event's workflow from the tagged commit and a manual
run from the default branch, so the workflow file has to be on `main` (and in the tag) to run.

### Releasing from a machine

`tools/release-android.mjs` refuses to build a release without the key, which it is handed as
`android/keystore.properties` (gitignored):

```
storeFile=/path/to/openwar3-release.jks
storePassword=…
keyAlias=openwar3
keyPassword=…
```

or as `OW3_KEYSTORE_FILE`/`OW3_KEYSTORE_PASSWORD`/`OW3_KEY_ALIAS`/`OW3_KEY_PASSWORD`. A DEBUG
build (`--debug`, or `gradlew assembleDebug`) is signed with the SDK's own debug key, so a phone
carrying one must uninstall it before it can take a release APK (and the other way round).

## Building

Needs a JDK 21 (`JAVA_HOME`) and the Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`).

- `pnpm android:sync` — build `dist/` and copy it into `android/`.
- `pnpm dist:android:debug` — a debug APK (SDK debug key) in `release/`, for testing on a device.
- `pnpm dist:android` — the signed release APK, `release/OpenWar3-<version>-android.apk`.
- `pnpm release:android` — that, uploaded to the `v<version>` release (`gh release upload`). This is
  what the workflow runs; on a machine it needs the key (see "Releasing from a machine").

**Every release ships an APK, and it is built by the workflow** ("Releasing from GitHub"): cut the
desktop release as always (`release`, `release:win`, `release:linux32`, publish the draft), and
publishing fires `Android release`, which uploads `OpenWar3-<version>-android.apk` onto it. Then
CHECK it: `gh run list --workflow android-release.yml` shows a green run for the tag, and the
release lists the APK. If no run started (a release published by the workflow token, or a tag cut
before the workflow was on `main`), start it by hand: `gh workflow run android-release.yml -f
tag=vX.Y.Z`. The app's updater reads only the PUBLISHED latest release, so for the minutes the
workflow takes, Android players simply see the previous version — nothing breaks.

`android/app/src/main/assets/public` is the copied `dist/` and is gitignored; `cap sync` refills it.

## Reading the install

Two traps, both found on the first phone. A slice of a `data.NNN` is asked for as
`/file?path=…&range=start-end`, never with a `Range` header: the WebView applies a request's
`Range` to an intercepted response a SECOND time (it skips `start` bytes into the stream it is
handed), so every slice that did not begin at byte 0 failed with `net::ERR_FAILED` and the load
gate said "Failed to fetch". The HEAD answer's `X-OW3-Ranges: query` is what tells
`rangedReader` (assets/remoteInstall.ts) to ask that way; the desktop shell and the dev server
still read the header. And a slice is STREAMED (`InstallStore.RangeStream`), never read into one
array: the mount's largest slice is 117 MB, which with FileChannel's temporary copy was past the
app's 256 MB heap and killed the whole app with an OutOfMemoryError.

A 1.2x install's MPQs are read ON DEMAND (assets/syncRange.ts, the MPQ parser's `ow3LoadLazy`):
the reader is synchronous, so it asks the app through a JavaScript interface
(`ow3InstallSync.read64`, InstallSyncReader.java) for 256 KB at a time — through the request hook a
synchronous slice took ~60 ms a megabyte on a Snapdragon 835, the WebView pulling the body through
its network pipeline in small pieces; the interface hands it over in one, as base64 (a string of
chars past 127 crossed far slower). The next eight chunks are asked for ahead with ordinary
requests while the page goes on decoding: a load reads an archive nearly in order.

Loading also keeps two costs off the page's thread: a BLP texture's JPEG chain is decoded in two or
three workers (render/blpDecode.ts; the texture is made at once from its smallest mipmap and gets
the whole chain a moment later; a worker that fails to load or crashes hands its textures back to
the page to decode), and the viewer is handed each asset's bytes from memory (an
`ow3mem:` url, render/assetSolver.ts) instead of a Blob and an object url per file. Mini RPG's
loading screen on that phone: ~40 s → ~25 s.

## A map's right-click menu

Two fingers tapped on a map raise it ([`context-menu.md`](context-menu.md)). "Open file location"
opens the map's FOLDER in the system's Files app (`revealMap`: a VIEW of the folder's own document —
Android has no "show this one file"), and says so when the device has no Files app. Delete goes
through the same SAF grant the install is read by (`InstallStore.deleteMap`), and is for good: there
is no trash behind a picked folder. A replay gets Delete alone, since the app's private storage is in
no Files app. Compiled, not yet tried on a device.

## The keyboard

The activity is `windowSoftInputMode="adjustNothing"`: the keyboard sits OVER the game and the
page keeps its size (touch mode moves the chat line to the top of the frame, clear of it).
Resized, the game was squashed into the strip above the keyboard, and the
menu screens rebuild their layout on every `resize` (`ui/fdf/render.ts`), which replaced the very
input being typed into, so the keyboard closed the moment it opened.

## Graphics: WebGL 2 dressed as WebGL 1

The first phone the app ran on (motorola edge 50 neo, Mali-G615 MC2, System WebView 158) has a
WebGL 1 with NO float textures — it lists `OES_texture_float_linear` but not `OES_texture_float`
— and a complete WebGL 2. The renderer is WebGL 1 throughout and throws without float textures, so
the boot probe (`render/webglSupport.ts`) now hands it WebGL 2 instead, adapted
(`render/webgl2Compat.ts`): the WebGL 1 extensions whose features are core in WebGL 2 are answered
with the core calls, and a FLOAT texture gets the sized format WebGL 2 requires — the terrain's
ALPHA / LUMINANCE_ALPHA height maps widened to RGBA as WebGL 1 samples them. A machine whose WebGL 1
works is never adapted. `?dev&webgl2` forces the adapter on a desktop to compare against the real
WebGL 1 there. The no-WebGL screen never offers Software rendering on Android: the WebView's GPU is
the system's, with no switch.

The page is laid out under the camera cutout (`viewport-fit=cover` in `index.html`, honoured by a
WebView from Chromium 140) and the system bars are hidden (`capacitor.config.ts` SystemBars,
`MainActivity`) — without that the WebView stopped short of the cutout and left a grey strip.

Debugging on a phone: a debug build's WebView is inspectable over USB — `adb forward
tcp:9444 localabstract:webview_devtools_remote_$(adb shell pidof dev.elevchyt.openwar3)`, then CDP
at `http://127.0.0.1:9444/json` (or `chrome://inspect`).

## Not on Android (yet)

- **Hosting a LAN game** — the relay is Node (`electron/server.mjs`), and so is the UDP beacon. A
  phone can join an online room or a desktop's LAN room by address.
- **Map sites' web view** — EpicWar search goes through the desktop shell or the dev server; on
  Android the dialog has neither.
- **Voice Control** — no "." key to hold, and Whisper's threads need a cross-origin-isolated page.
- **Performance** is a phone's: the Video options' lowest preset and Resolution rung are the levers.

## Performance on a phone

`render/mobilePerf.ts` holds the Android app's levers, each the desktop's behaviour when off
(`mobilePerf()` is the Android bridge, or `?mobileperf` to measure them on a desktop). Measured on
a Snapdragon 835 in a 4-player melee start (~160 units): ~30 fps before, 55–59 after.

- **The sim steps at 20 Hz** (`SIM_HZ_MOBILE`) in a game of its own (a networked match and a
  replay keep their rate; a replay records `simHz`), its per-step budgets scaled by
  `SimWorld.stepMul`; each step is **sliced** over the frames before the next one is due
  (`advanceSliced`), and bodies and missiles are drawn between the last three finished steps on a
  render clock (`RtsController.interpolate`). **Real time comes first**: a frame takes the share
  of the step's work (`sliceStepMs`, measured) that finishes it by the time the next one is due,
  and once that one IS due the step in progress is finished at once and the owed ones after it
  (three a frame, four owed at most) — the frame rate gives way, never the game's clock. (A fixed
  3 ms a frame ran Mini RPG at a third of real time on an Exynos 9611.) A sliced game records no
  replay: an input between two slices has no place in a step. A SAVE runs the step in progress to
  its end first (`finishSlicedStep`), so the file is always the world between two steps.
- **Dormant units** (`DORMANT_STRIDE`, SimWorld.dormantStride): a unit standing idle with nothing
  on it and no enemy within 1 536 units takes its turn every 4th sliced step with the time it was
  owed — ~400 of Mini RPG's ~440 forest monsters. The **autocast search** walks a per-step grid of
  512-unit cells instead of the world (a unit blinked mid-step is found on the next step).
- **The viewer**: off-screen cells are ticked in turns (`ow3HiddenStride`), map furniture keeps no
  clock off screen (`ow3Static`) and is re-posed at 15 Hz in view (`ow3StaticStride`), a finer
  culling grid (`ow3GridCell` 1024), furniture wearing the same shared skeleton is drawn
  **instanced** (`ow3Instancing`, ModelInstance.ow3BatchKey), the terrain's visible rows are one
  draw per pass (TerrainCull), cliff models with no piece in view are skipped.
- **The GL state cache** (render/glStateCache.ts) drops calls that set what is set — over half of
  all calls; the GPU command thread halved. It is on in every build now, not only here. Attribute arrays and pointers are kept per vertex array
  object (the viewer switched every array off and on at each program change).
- **Half-rate work**: the HUD's card / bag+heroes on alternate frames, the minimap's fog read every
  third redraw, the fog of war re-read at 5 Hz with its passes spread over frames, the medallion at
  15 Hz, off-camera units synced every other frame, the buttons' sparkles at 30 Hz, which buffs and
  auras are worn re-read on the frames a step landed, **DOM writes that change nothing** skipped
  (`installDomWriteGuards`).

A **profiling build** (`OW3_PERF_CONSOLE=1`): the page's per-second phase timings in logcat
(`[perf]`, src/dev/perfLog.ts), unminified, and `am broadcast -a <package>.PROFILE --ei secs N
[--es mode trace]` writes a V8 CPU profile or a Chrome trace to Android/data/<package>/files
(PerfProfiler.java — the app connects to its own DevTools socket). `--es mode set --es key <name>
--ez on <bool>` flips a named experiment flag (`perfFlag`) for A/B runs.
