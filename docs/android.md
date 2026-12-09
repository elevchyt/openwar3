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
| one finger, tap | left click |
| two fingers, tap | right click (at the first finger; between them when they land together) |
| tap, then tap and hold (and drag) | left button held — a selection box |
| tap, tap | double left click — every unit of that type on screen |
| one finger, drag | middle button held — drag-pan (on a menu: scrolls the list under the finger) |
| pinch | wheel — zoom (ours, beyond the brief: a phone has no other zoom) |

Timing is read off the touches' own `timeStamp`s, never `performance.now()` or a timer: a match
drawing slowly delivers events late, and a timer racing the lift turned double taps into holds. The
browser's own reading of a touch (trusted `pointerType: "touch"` events, the compatibility mouse
events) is stopped at the window before anything sees it — `touchControls` is imported right after
`ui/fullscreen` in `main.ts` so its capture listeners run before the gamepad's, which would read a
trusted pointerdown as the real mouse taking the pointer back. Edge-scroll is off in touch mode (the
cursor stays where the last finger was).

Touch mode is on in the Android app, in a browser whose only pointer is coarse, and with `?touch`
(test it on a desktop under Chrome's touch emulation, or by CDP `Input.dispatchTouchEvent` — give
double taps explicit `timestamp`s, a headless SwiftShader page is far slower than a hand).

**The two buttons** down the far left of the frame (touch mode only, players only):

- **Town** (the race's main hall icon): select and centre the next of the player's buildings — main
  hall, altar, unit producers, upgrade buildings, shops — the gamepad's L2 cycle (`rts.ts`
  `buildingRank`). Any other press or key in between starts it again at the hall
  (`cycleBuilding(restart)`).
- **Army** (`BTNSelectUnit`): the "-" key — select every army unit; a double tap also jumps the
  camera.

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
reinstall. So:

1. Make it once:
   `keytool -genkeypair -v -keystore ~/openwar3-release.jks -keyalg RSA -keysize 4096 -validity 36500 -alias openwar3`
2. Back the `.jks` and its passwords up somewhere that is not this machine.
3. Point the build at it with `android/keystore.properties` (gitignored):
   ```
   storeFile=/home/<you>/openwar3-release.jks
   storePassword=…
   keyAlias=openwar3
   keyPassword=…
   ```
   or `OW3_KEYSTORE_FILE`/`OW3_KEYSTORE_PASSWORD`/`OW3_KEY_ALIAS`/`OW3_KEY_PASSWORD`.

`tools/release-android.mjs` refuses to build a release without it.

## Building

Needs a JDK 21 (`JAVA_HOME`) and the Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`).

- `pnpm android:sync` — build `dist/` and copy it into `android/`.
- `pnpm dist:android:debug` — a debug APK (SDK debug key) in `release/`, for testing on a device.
- `pnpm dist:android` — the signed release APK, `release/OpenWar3-<version>-android.apk`.
- `pnpm release:android` — that, uploaded to the `v<version>` release (`gh release upload`). Run it
  beside `release`, `release:win` and `release:linux32`; the app's updater only reads a PUBLISHED
  release, so upload before publishing the draft.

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

## The keyboard

The activity is `windowSoftInputMode="adjustNothing"`: the keyboard sits OVER the game and the
page keeps its size. Resized, the game was squashed into the strip above the keyboard, and the
menu screens rebuild their layout on every `resize` (`ui/fdf/render.ts`), which replaced the very
input being typed into, so the keyboard closed the moment it opened. A text box in the lower half
of the screen (the in-match chat line) is behind the keyboard while it is up.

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
