// OpenWar3 as a desktop app — the window, and nothing else. The server is `server.mjs`.
//
// **Why a native shell at all** (docs/multiplayer.md "Running it", OpenWar3_PLAN.md §8): two
// things the browser cannot do, and both of them are what LAN play actually feels like.
//   • A page cannot LISTEN on a socket, so hosting needs a process. Here it is one, and the
//     player starts it by starting the game — no terminal, no second command.
//   • A page cannot send a UDP DATAGRAM, so games cannot announce themselves the way real WC3's
//     do. That beacon is the next step and this is the process that will carry it.
// A third, unrelated to the wire, is the native install path: no picker, no OPFS quota.
//
// The window loads over HTTP from our own server rather than from `file://`, deliberately:
//   • the renderer bundle stays byte-identical to the browser build — one artifact, no shell
//     branch inside the game;
//   • `defaultRelayUrl()` derives its address from `window.location`, which needs an origin;
//   • the port a peer connects to is the SAME port, so a second machine can join this game from
//     a plain browser. That falls out for free and is worth keeping.

import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } from "electron";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { basename, dirname, join } from "node:path";
import { existsSync, rmSync } from "node:fs";
import { startServer } from "./server.mjs";
import { installVersion, describeRefusal, looksLikeInstall, mapOnDisk, removeMap, serveInstall, serveMod, writeCustomKeys, writeDownloadedMap } from "./install.mjs";
import { detectInstall } from "./locate.mjs";
import { checkLink, downloadInstall, STAGING_PREFIX } from "./downloadInstall.mjs";
import { startBeacon } from "./beacon.mjs";
import { startUpdates } from "./updates.mjs";
import { startMacUpdates } from "./macUpdates.mjs";
import { PROTOCOL_VERSION } from "../server/rooms.mjs";
import { readSettings, useSettingsDir, writeSettings } from "./settings.mjs";
import { createLogStore } from "./logStore.mjs";
import { createReplayStore } from "./replayStore.mjs";
import { createSaveStore } from "./saveStore.mjs";
import { createMapDataStore } from "./mapDataStore.mjs";
import { arrangeDataDir } from "./dataDir.mjs";
import { holdClose } from "./windowClose.mjs";
import { confineMouse, mouseScreen } from "./mouseConfine.mjs";
import { takeOver } from "./singleInstance.mjs";
import { X11_ARG, wantsX11 } from "./linuxDisplay.mjs";
import { GRAPHICS_CARDS, cardSwitches, cardsFromInfo, cardsFromSys, startCard } from "./graphicsCard.mjs";
import { restartProgram } from "./appImage.mjs";
import { SHELL_CONTRACT, createSandbox, downloadBundle, fetchBundleManifest, removeSandbox, sweepSandboxes, withMapPath } from "./replayBundles.mjs";
import { readMapSite } from "./mapSites.mjs";
import { wireMapSiteViews } from "./mapSitesView.mjs";
import { createModStore } from "./modStore.mjs";
import { wireMods } from "./modIpc.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** OpenWar3's data folder: our settings, match logs and replays at the top, the browser engine's
 *  own files in `Chromium/` under it (electron/dataDir.mjs). Arranged before ANYTHING asks for a
 *  path, because the engine's half only moves before `ready`. */
const DATA_DIR = arrangeDataDir(app, { warn: (msg) => console.warn(`[data] ${msg}`) });
// The shell's own settings are in it, and several are read before `ready` (vsync, the renderer).
useSettingsDir(DATA_DIR);

/**
 * Start the app again with `args`; the caller then ends this process. False if it could not be.
 *
 * An AppImage is started by hand, as the file the player launched (`APPIMAGE`, set by its runtime),
 * or as our own executable where something else unpacked it (electron/appImage.mjs, NixOS).
 * `app.relaunch` cannot do it: it leaves a helper waiting for this process to end, and that helper
 * runs from the AppImage's own mount, which goes away with this process, so nothing ever started
 * (checked on a built AppImage, Electron 44). The new copy is up before this one is gone, as the
 * updater's is, and `takeOver` waits for that.
 */
function relaunchWith(args) {
  const program = restartProgram();
  if (!program) {
    app.relaunch({ args });
    return true;
  }
  const next = spawn(program, args, { detached: true, stdio: "inherit" });
  next.on("error", (err) => console.warn(`[OpenWar3] could not start again: ${err.message}`));
  next.unref();
  return next.pid !== undefined;
}

/** The HEADLESS TEST TOOL (docs/headless-tests.md, tools/headless-test-tool/): `--test-lab` opens
 *  its window, `--headless-batch <batch.json>` runs a batch with no window at all. Either way this
 *  launch is not the game: no game window, no beacon, no updater. It keeps its OWN browser-engine
 *  folder (`headless-tests/Chromium/`), so it can run beside a game that is already open — two
 *  processes on one Chromium profile fight over its databases. Read here, before `ready`, because
 *  that is the only time the engine's folder can still move. */
const TOOL_MODE = process.argv.includes("--headless-batch") ? "cli" : process.argv.includes("--test-lab") ? "lab" : null;
if (TOOL_MODE) {
  // A 32-bit process cannot hold more than one or two instances (docs/headless-tests.md), so the
  // i386 AppImage and the 32-bit Windows app leave the tool out rather than half-run it.
  if (process.arch === "ia32") {
    console.error("openwar3: the headless test tool needs the 64-bit app.");
    app.exit(2);
  }
  app.setPath("userData", join(DATA_DIR, "headless-tests", "Chromium"));
} else if (
  wantsX11({ ozone: app.commandLine.getSwitchValue("ozone-platform"), saved: readSettings() }) &&
  relaunchWith([...process.argv.slice(1), X11_ARG])
) {
  // A Wayland session plays through X11 (electron/linuxDisplay.mjs). Asked before `takeOver`, so
  // the copy already open is closed once, by the launch that is going to be the game. If it could
  // not be started again, this launch goes on as it is.
  console.log("[OpenWar3] Wayland session: starting again on X11, where the screen's edges scroll");
  app.exit(0); // nothing below runs: before `ready` this ends the process on the spot
} else if (!takeOver(app)) {
  // The game itself runs ONE copy: a launch closes the one already open (electron/singleInstance.mjs).
  dialog.showErrorBox("OpenWar3 is already running", "The copy that is already open did not close. Close it, then start OpenWar3 again.");
  app.exit(1);
}
const DIST = join(here, "..", "dist");

/** The icon the WINDOW wears, for the places Linux asks the running process for one rather than
 *  reading the .desktop entry (the task bar, the alt-tab switcher, the AppImage run straight from
 *  a download with nothing installed). Windows and macOS take theirs from the packaged bundle and
 *  ignore this. It is read out of `dist/` because that is what electron-builder packages —
 *  `build/` is build INPUT and never ships — and tools/make-icon.mjs writes both. */
const WINDOW_ICON = join(DIST, "icon-512.png");
/** …and the headless test tool's (TOOL_MODE below), the same wordmark with a flask on it. */
const TOOL_ICON = join(DIST, "headless-tests-256.png");

/** The scheme the page reads the player's install through (electron/install.mjs). It is NOT a
 *  server: it lives inside this app's session, so the bytes never touch a socket and no other
 *  machine can address them — which is what lets the desktop app read an install at all while
 *  the page it serves is LAN-facing.
 *
 *  Registered before `ready` because that is the only time Chromium accepts it. `standard` gives
 *  it an origin (so a page may fetch it), `supportFetchAPI` is the fetch itself, and `stream` is
 *  what makes a ranged read of a gigabyte file a stream rather than a buffer. */
const INSTALL_SCHEME = "ow3-install";
protocol.registerSchemesAsPrivileged([
  {
    scheme: INSTALL_SCHEME,
    // `corsEnabled` is the one that is easy to leave out and impossible to diagnose from here:
    // the page is served over http from our own port, so reaching another scheme is a
    // CROSS-ORIGIN fetch. Without it the renderer says "Failed to fetch" and the main process
    // says nothing at all, which reads exactly like a handler that was never registered.
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  },
]);

// The desktop app boots straight into the menu when it already knows where the install is —
// there is no folder picker to click, and so no click to open the autoplay gate with. On the web
// that gate is the browser's to enforce and the load button pays for it; here the shell can say
// what it is, and a game that starts silent because nobody pressed anything is not one.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

// State the renderer's V8 heap ceiling instead of inheriting one. Left to itself V8 derives
// the old-space limit from the machine's physical memory, so the same long match meets a
// different ceiling — and the collector starts working hard at a different point — on every
// box; a stated one makes an out-of-memory a reproducible bug rather than a property of the
// player's RAM. This is OUR number, not a game constant: 4 GiB is comfortably more
// than the heaviest map needs (the compressed asset store is ~290 MB, the decoded caches
// are budgeted, and the WebGL buffers live mostly in GPU memory). If a map ever crashes
// with OOM, raise it 512 MiB at a time — never delete the flag. `js-flags` is how the
// RENDERER's V8 is told; a plain `--max-old-space-size` on the command line would only
// reach the main process, which barely allocates.
//
// A 32-BIT build (the Windows installer carries one, build/installer.nsh; the i386 AppImage is
// another, docs/linux.md) cannot have that: the renderer's whole address space is 2 GiB, or 4 on
// 64-bit Windows (3 on a 32-bit Linux kernel), and a heap ceiling above what
// the process can map only moves the out-of-memory from V8's tidy report to a crash. 1536 MiB is
// also ours, the most that leaves the GPU process and the decoded textures room beside it.
const HEAP_MIB = process.arch === "ia32" ? 1536 : 4096;
app.commandLine.appendSwitch("js-flags", `--max-old-space-size=${HEAP_MIB}`);

// VSYNC — the player's choice, Options → Video → "Vertical Sync" (src/data/options.ts), ON unless
// they turned it off. It is a Chromium LAUNCH switch with no runtime twin, which is why the choice
// is kept HERE, in the shell's own settings file, rather than only in the page's localStorage:
// this has to be read before there is a page at all. A change is applied by relaunching the app,
// which the Options screen offers the moment it is saved (`ow3:relaunch` below).
//
// OFF means Chromium's own frame-rate limit goes with it. A vsynced page shows each frame at the
// display's next refresh, and everything the page draws to follow the mouse sits that much behind
// the hardware pointer. Off, requestAnimationFrame fires back to back (~6,300 Hz on an empty
// WebGL page on the dev box), so the page caps itself at MAX_FPS instead — Chromium has no switch
// for "uncapped, but no faster than N" (src/render/frameCap.ts). The price is tearing, which is
// the usual price of vsync off. OURS, not the game's: 1.30.4 has no frame-rate or vsync setting.
const VSYNC = readSettings().vsync !== false;

// THE MATCH LOGS (src/game/matchLog.ts, docs/match-log.md): every match the player plays writes a
// plain-text record of itself into `.logs/` in the data folder — OpenWar3's own data folder, beside the
// settings file — so a match can be read back afterwards, a release build's included. The size
// and age limits are the store's (electron/logStore.mjs); opening it sweeps out anything older
// than three days, so the folder is cleaned on every launch whether or not a match is played.
const matchLogs = createLogStore(join(DATA_DIR, ".logs"), {
  warn: (msg) => console.warn(`[match-log] ${msg}`),
});
matchLogs.sweep();
// THE REPLAYS (issue #158, src/game/replay.ts): `replays/` in the data folder — OpenWar3's own data
// folder, beside the settings file and the match logs, never Warcraft III's (the developer's
// call). Every match that recorded leaves `LastReplay.o3r` there and the player keeps the ones
// they name. Never swept.
const replayFiles = createReplayStore(join(DATA_DIR, "replays"), {
  warn: (msg) => console.warn(`[replays] ${msg}`),
});
// THE SAVED GAMES (issue #159, docs/save-games.md): `saves/` in the data folder, beside `replays/`
// (the developer's call). Every file in it is one the player named. Never swept.
const saveFiles = createSaveStore(join(DATA_DIR, "saves"), {
  warn: (msg) => console.warn(`[saves] ${msg}`),
});
// THE PRELOAD FILES (issue #448, src/game/preloadFiles.ts): `CustomMapData/` in the data folder —
// the game's own name for it — where a map's "-save / -load" codes are written by PreloadGenEnd
// and read back by Preloader. The map names a path below it; the store keeps it there. Never swept.
const mapDataFiles = createMapDataStore(join(DATA_DIR, "CustomMapData"), {
  warn: (msg) => console.warn(`[mapdata] ${msg}`),
});
// …and the SANDBOXES an earlier run left in the temp folder (electron/replayBundles.mjs): another
// version's replay files, unpacked to watch one replay and deleted when its window closed —
// unless the app crashed first. Swept on every launch, before anything else is drawn.
{
  const swept = sweepSandboxes(app.getPath("temp"), { warn: (msg) => console.warn(`[replays] ${msg}`) });
  if (swept.removed.length || swept.failed.length) {
    console.log(`[replays] swept ${swept.removed.length} leftover replay sandbox(es)${swept.failed.length ? `, ${swept.failed.length} could not be deleted yet` : ""}`);
  }
}
if (!VSYNC) {
  app.commandLine.appendSwitch("disable-gpu-vsync");
  app.commandLine.appendSwitch("disable-frame-rate-limit");
}
/** The page's cap with vsync off; with it on the display's refresh is the cap and there is none. */
const MAX_FPS = VSYNC ? 0 : 300;

// THE RENDERER — the player's choice, Options → Video → "Renderer" (src/data/options.ts), and
// kept here for the same reason vsync is: every rung is a Chromium LAUNCH switch. It is also the
// one option a player may have to change WITHOUT the game, because the wrong rung can leave no
// window to change it in — so it is written into settings.json by name on every launch
// (`"renderer": "webgl" | "software" | "experimental"`), where a player can find and edit it.
//
//  · webgl — Chromium's own choice: the GPU when it trusts the driver, and since Chromium 139
//    NOTHING when it does not (blink-dev "Intent to Remove: SwiftShader Fallback"; Electron 44 is
//    Chromium 152). That is what left a 2008 ThinkPad's GM45 with a menu with no 3D and a black
//    match, and why the two rungs below exist.
//  · software — SwiftShader, Chromium's CPU rasteriser, FORCED: `disable-gpu` takes the GPU out
//    and `enable-unsafe-swiftshader` permits the fallback the page then lands on (checked against
//    Chrome 158: on a working GPU that pair reports "SwiftShader driver", and `disable-gpu` alone
//    leaves no WebGL at all). It runs on any machine and slowly — a match on a Core 2 Duo is a
//    few frames a second. Opt-in rather than always permitted because the fallback also reaches
//    the map sites' web views (electron/mapSitesView.mjs), which are other people's pages — the
//    "unsafe" is about running untrusted WebGL in software.
//  · experimental — the GPU Chromium REFUSES, used anyway (`ignore-gpu-blocklist`): on the GM45
//    that is Mesa's crocus driver. Chromium blocklists such a driver for crashes and rendering
//    bugs, so it may not come up. If it does not, the page's probe fails and the no-WebGL screen
//    offers Software (src/ui/noWebgl.ts); and if it takes the whole launch down with it, the
//    launch was never CONFIRMED (`rendererTrial` below), so the next one quietly goes back to
//    webgl and the screen says why. Either way the game can always be got running again without
//    opening this file.
//
// OURS, not the game's: 1.30.4's renderer is Direct3D and either starts or does not.
const RENDERERS = ["webgl", "software", "experimental"];
/** What THIS launch draws with, and whether an unconfirmed Experimental launch was just undone. */
const { RENDERER, EXPERIMENTAL_FAILED } = (() => {
  const saved = readSettings();
  // A store from before the dropdown has only the no-WebGL screen's `softwareGl` switch.
  let renderer = RENDERERS.includes(saved.renderer) ? saved.renderer : saved.softwareGl === true ? "software" : "webgl";
  let failed = false;
  // The previous Experimental launch never reached the menu (`ow3:renderer-ok`): a GPU process
  // that hung, a driver that crashed the window, a player who gave up on a black screen. Not
  // again — this launch is webgl, and the file says so.
  if (renderer === "experimental" && saved.rendererTrial === true) {
    renderer = "webgl";
    failed = true;
  }
  // The test tool draws NOTHING (src/headlessBoot.ts), so it takes the CPU rasteriser whatever
  // the game uses: a dozen hidden WebGL contexts are a dozen GPU contexts for no picture, and the
  // game's own Experimental trial must not be started — or failed — by a launch that is not it.
  if (TOOL_MODE) return { RENDERER: "software", EXPERIMENTAL_FAILED: false };
  // `softwareGl: undefined` drops the old key: the store merges, and JSON leaves undefined out.
  const next = { renderer, rendererTrial: renderer === "experimental", softwareGl: undefined };
  if (saved.renderer !== next.renderer || saved.rendererTrial !== next.rendererTrial || "softwareGl" in saved) writeSettings(next);
  return { RENDERER: renderer, EXPERIMENTAL_FAILED: failed };
})();
if (RENDERER === "software") {
  app.commandLine.appendSwitch("disable-gpu");
  app.commandLine.appendSwitch("enable-unsafe-swiftshader");
} else if (RENDERER === "experimental") {
  app.commandLine.appendSwitch("ignore-gpu-blocklist");
}

// THE GRAPHICS CARD, on a machine with two (electron/graphicsCard.mjs says what each choice is).
// Asked only of the game drawing on a GPU: the test tool and the Software renderer use none. On
// Linux it means drawing through Vulkan, which Chromium does not do in a Wayland window, and which
// the i386 AppImage's Chromium 100 was never tried with, so neither has a card to choose.
const LINUX_CARDS = process.platform === "linux" && process.arch !== "ia32" && app.commandLine.getSwitchValue("ozone-platform") !== "wayland" ? cardsFromSys() : null;
const CARD = (() => {
  if (TOOL_MODE || RENDERER === "software" || (process.platform === "linux" && !LINUX_CARDS)) return "auto";
  const { card, save } = startCard(readSettings());
  if (save) writeSettings(save);
  return card;
})();
for (const [name, value] of cardSwitches(CARD)) app.commandLine.appendSwitch(name, value);

// SDR, always. Warcraft III draws 8-bit sRGB straight to the display (Direct3D 8, no colour
// management, no HDR path of any kind), so a compositor told this window can do more is told
// something the game never does. Reported on CachyOS/Hyprland: Chromium's Wayland backend speaks
// the colour-management protocol (`wp_color_manager_v1`, Chromium's `WaylandWpColorManagerV1`
// feature — the runtime name is the source's `kWaylandWpColorManagerV1` without its `k`, as the
// Electron 44 binary's strings show), and Hyprland answered by negotiating HDR for a fullscreen
// game whose every colour is SDR. Turning the feature off leaves the window an undescribed
// surface, which every compositor takes as sRGB; `force-color-profile=srgb` makes the
// renderer itself assume an sRGB display, so nothing is re-mapped toward a wider gamut either —
// the pixel the page writes is the pixel shown, as it was in the original. Linux only: that is
// where the report is and where the protocol lives; an unknown feature name is ignored, so the
// i386 AppImage's older Chromium takes the same line harmlessly.
if (process.platform === "linux") {
  app.commandLine.appendSwitch("disable-features", "WaylandWpColorManagerV1");
  app.commandLine.appendSwitch("force-color-profile", "srgb");
}

// Every time the GPU process went down this run. Chromium gives up on the GPU after it crashes a
// few times, which is the OTHER way a page ends up with no WebGL, and only the main process hears
// it happen — so it rides along in the GPU report (`ow3:gpu-report`).
const gpuExits = [];
app.on("child-process-gone", (_event, d) => {
  if (d.type === "GPU") gpuExits.push(`${d.reason} (exit code ${d.exitCode})`);
});

/** Point the window at a running `pnpm dev` instead of the build. In that mode we start NO
 *  server of our own: the dev server is already carrying the relay at its own origin
 *  (tools/vite-plugin-relay.ts), and a second relay on a second port would be one the page never
 *  connects to — two rooms tables, one of them invisible, which is the confusing kind of bug. */
const DEV_URL = process.env.OPENWAR3_DEV_URL || (process.env.OPENWAR3_DEV ? "http://localhost:5173" : null);

/** A game window, not a browser window: no menu (see `Menu.setApplicationMenu(null)` below), and
 *  the world's own black behind it so a slow first paint is not a white flash.
 *
 *  It opens FULLSCREEN — the whole display, not a maximized window with the taskbar and title
 *  bar still around it — as a game does. The 1600×900 is only what Alt+Enter drops it back to. */
/** The replay windows that are open, by `webContents.id`: the one replay each was opened for,
 *  and the options it was handed (electron/replayPreload.cjs). */
const replayWindows = new Map();

/**
 * Watch one replay IN THE VERSION THAT RECORDED IT (issue #158, electron/replayBundles.mjs):
 * fetch that version's bundle, check it, unpack it into a sandbox, and open it in a window of
 * its own — an in-memory session, the replay bridge and nothing else — with the main window
 * put away until it closes. The sandbox goes when the window does.
 */
async function watchInVersion(mainWin, request) {
  const name = String(request?.name ?? "");
  const version = String(request?.version ?? "");
  const options = request?.options && typeof request.options === "object" ? request.options : {};
  if (typeof fetch !== "function") throw new Error("This version of the app cannot download replay files.");
  const raw = replayFiles.read(name);
  if (!raw) throw new Error("That replay could not be read.");
  // The map as THIS build found it in the install, written into the header the window plays
  // (replayBundles.mjs `withMapPath`).
  const bytes = typeof request?.mapPath === "string" && request.mapPath ? withMapPath(raw, request.mapPath) : raw;
  const manifest = await fetchBundleManifest(version);
  if (!manifest) throw new Error(`OpenWar3 ${version} has no replay files to download.`);
  if (manifest.contract > SHELL_CONTRACT) throw new Error(`Update OpenWar3 to watch a replay from version ${version}.`);
  const zip = await downloadBundle(manifest, {
    onProgress: (received, total) => mainWin?.webContents.send("ow3:replay-bundle-progress", { received, total }),
  });
  const warn = (msg) => console.warn(`[replays] ${msg}`);
  const dir = await createSandbox(zip, version, { tmp: app.getPath("temp") });
  let srv = null;
  try {
    // Its own port, on this machine only: the page is another version's, and nothing on the
    // network has any business with it.
    srv = await startServer({ root: dir, port: 0, host: "127.0.0.1" });
    // An in-memory session (no `persist:`): nothing the page stores outlives the window, and
    // nothing of the player's own storage is in it.
    const partition = `ow3replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const ses = session.fromPartition(partition);
    // The player's install, read-only, by the scheme every OpenWar3 page reads it by.
    ses.protocol.handle(INSTALL_SCHEME, (req) => serveInstall(currentInstall().path, req));
    const win = new BrowserWindow({
      width: 1280,
      height: 720,
      fullscreen: mainWin ? mainWin.isFullScreen() : true,
      backgroundColor: "#000000",
      title: `OpenWar3 ${version} — Replay`,
      ...(existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
      show: false,
      webPreferences: {
        partition,
        spellcheck: false,
        preload: join(here, "replayPreload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
      },
    });
    const origin = new URL(srv.url).origin;
    replayWindows.set(win.webContents.id, { bytes, options, version });
    const id = win.webContents.id;
    // It stays on its own page: no link out, no second window, no navigating away.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e, target) => {
      if (new URL(target).origin !== origin) e.preventDefault();
    });
    const server = srv;
    win.on("closed", () => {
      replayWindows.delete(id);
      void server.stop().catch(() => {});
      void ses.clearStorageData().catch(() => {});
      // UNCONDITIONAL: however the window went, its files go with it. A delete that fails (a
      // file still held open) is the next launch's sweep to finish.
      removeSandbox(dir, { warn });
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.setAudioMuted(false);
        mainWin.show();
        mainWin.focus();
      }
    });
    win.once("ready-to-show", () => {
      win.show();
      // The main window is put away, and silenced, while the replay has the screen.
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.setAudioMuted(true);
        mainWin.hide();
      }
    });
    mainWin?.once("closed", () => { if (!win.isDestroyed()) win.close(); });
    await win.loadURL(srv.url);
    return { version };
  } catch (err) {
    if (srv) void srv.stop().catch(() => {});
    removeSandbox(dir, { warn });
    throw err;
  }
}

/**
 * Watch a replay of THIS version in a window of its own (the test tool's Watch replay,
 * tools/headless-test-tool/shell/tool.mjs): the same replay window `watchInVersion` opens, on
 * this app's own page rather than a downloaded bundle. In-memory session, the install by its
 * scheme, the replay bridge and nothing else.
 */
function openLocalReplay(pageUrl, bytes, parent) {
  const partition = `ow3replay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const ses = session.fromPartition(partition);
  ses.protocol.handle(INSTALL_SCHEME, (req) => serveInstall(currentInstall().path, req));
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    backgroundColor: "#000000",
    title: "OpenWar3 — Replay",
    ...(existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
    show: false,
    webPreferences: { partition, spellcheck: false, preload: join(here, "replayPreload.cjs"), nodeIntegration: false, contextIsolation: true },
  });
  win.setMenu(null);
  const id = win.webContents.id;
  const origin = new URL(pageUrl).origin;
  replayWindows.set(id, { bytes, options: {}, version: app.getVersion() });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, target) => {
    if (new URL(target).origin !== origin) e.preventDefault();
  });
  win.on("closed", () => {
    replayWindows.delete(id);
    void ses.clearStorageData().catch(() => {});
  });
  win.once("ready-to-show", () => win.show());
  parent?.once("closed", () => { if (!win.isDestroyed()) win.close(); });
  void win.loadURL(pageUrl);
  return { opened: true };
}

/** May `target` be handed to the OS's browser? Web and mail links only. */
function externalOk(target) {
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(target).protocol);
  } catch {
    return false;
  }
}

function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** The game page's origin, once it is known (below). Every `ow3:` IPC call is answered only
 *  for a frame on it: the bridge is the game's, not any page's that ends up in a window. */
let appOrigin = null;
const fromApp = (event) => appOrigin !== null && sameOrigin(event.senderFrame?.url ?? "", appOrigin);
/** `ipcMain.handle`/`.on`, refusing a sender that is not the game page. */
const appIpc = {
  handle: (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error("Refused: not the game page.");
    return fn(event, ...args);
  }),
  on: (channel, fn) => ipcMain.on(channel, (event, ...args) => {
    if (fromApp(event)) fn(event, ...args);
  }),
};

/**
 * "Open file location": the system's file manager on the file's folder, the file selected —
 * Explorer on Windows, and on Linux whichever one answers `org.freedesktop.FileManager1` (Nemo,
 * Nautilus, Dolphin, Thunar), or the folder through `xdg-open` where none does. Electron does both.
 *
 * On Linux a FULLSCREEN game steps aside for it. The file manager is another process told over
 * D-Bus, so the window manager takes its window for one nobody asked for and opens it UNDERNEATH
 * the game, where the click looks like it did nothing. Windows hands the foreground over itself.
 */
function revealFile(event, file) {
  if (!file || !existsSync(file)) throw new Error("The file is no longer there.");
  shell.showItemInFolder(file);
  const win = BrowserWindow.fromWebContents(event.sender);
  if (process.platform === "linux" && win?.isFullScreen()) win.minimize();
}

function createWindow(url) {
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    fullscreen: true,
    backgroundColor: "#000000",
    // Only when it is actually there: a missing path here is not an error Electron reports, it is
    // a window that silently wears the default Electron icon — and in `pnpm app:dev` there may be
    // no `dist/` at all, since that mode loads the page from the vite server instead.
    ...(existsSync(WINDOW_ICON) ? { icon: WINDOW_ICON } : {}),
    show: false,
    webPreferences: {
      preload: join(here, "preload.cjs"),
      // Read back by preload.cjs as `ow3native.maxFps`; argv is how a sandboxed preload is told.
      // 0 (vsync on) leaves requestAnimationFrame unpatched.
      additionalArguments: [`--ow3-max-fps=${MAX_FPS}`],
      // The renderer is a WEB PAGE and gets no privileges: it reads the player's install with
      // the same fetch it would use on the web, against this app's own scheme. What it cannot do
      // from a page — ask the OS for a folder, and remember the answer past this window — is the
      // whole of `preload.cjs`: three named calls, no node in the renderer, and deliberately no
      // general "read this file", which would make the protocol handler's path checks pointless.
      nodeIntegration: false,
      contextIsolation: true,
      // No red underline under a game's name or a chat line. index.html says the same for every
      // platform; here the checker is not started at all, and fetches no dictionary.
      spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  // Alt+Enter toggles fullscreen, answered HERE rather than in the page. `before-input-event`
  // runs before the renderer is sent the key, and cancelling it means the page never receives
  // it at all — so the Enter half cannot press a focused glue button (ui/fdf/render.ts
  // `wireButton` fires on Enter) or open the chat box in a match. Native fullscreen, not the
  // page's Fullscreen API, because the window STARTS in the native kind and the two do not
  // know about each other. The Enter's key-UP is swallowed with it, whatever became of Alt by
  // then, so no half of the chord ever reaches the game.
  let fullscreenEnter = false;
  win.webContents.on("before-input-event", (event, input) => {
    if (input.key !== "Enter") return;
    if (input.type === "keyDown" && input.alt) {
      event.preventDefault();
      fullscreenEnter = true;
      if (!input.isAutoRepeat) win.setFullScreen(!win.isFullScreen());
    } else if (input.type === "keyUp" && fullscreenEnter) {
      event.preventDefault();
      fullscreenEnter = false;
    }
  });
  // A link out of the game opens in the player's browser, never in a second game window — and
  // only a WEB link: `shell.openExternal` hands its argument to the OS, which will just as happily
  // launch a `file:` path or any registered custom scheme.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (externalOk(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  // …and the window itself never LEAVES the game. Everything the preload bridge can do — write
  // into the install, delete saves, fetch a download — is offered to whatever page this window
  // shows, so the page must stay ours; a link followed in place goes to the browser instead.
  win.webContents.on("will-navigate", (event, target) => {
    if (sameOrigin(target, url)) return;
    event.preventDefault();
    if (externalOk(target)) void shell.openExternal(target);
  });
  // A close is the page's to answer first: a match asks "Exit Program?", and a LAN player says
  // goodbye (electron/windowClose.mjs).
  holdClose(win, { ipc: ipcMain, graceMs: CLOSE_GRACE_MS, sure: () => quitting });
  // The mouse stays in the window while a match is being played (electron/mouseConfine.mjs). Not in
  // `pnpm app:lan`, whose two windows are one person's to go between.
  if (readSettings().confineMouse !== false && !process.env.OW3_LAN_TEST) {
    const warn = (msg) => console.warn(`[mouse] ${msg}`);
    void mouseScreen(win, { warn }).then((screen) => {
      if (!win.isDestroyed()) confineMouse(win, { ipc: ipcMain, screen, warn });
    });
  }
  // Holding a close cancels a QUIT that was closing it (Electron aborts `app.quit()` when a
  // window refuses to close), so a quit that met the hold is asked for again once it is through.
  win.on("closed", () => {
    if (quitting) app.quit();
  });
  void win.loadURL(url);
  return win;
}

/** The macOS menu bar (see `setApplicationMenu` below): Electron's own roles, so the items and
 *  their shortcuts are the platform's. Quit closes the window first, which holds
 *  while the page leaves its game, exactly as closing the window does. */
function macMenu() {
  return Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "editMenu" },
    { label: "Window", submenu: [{ role: "minimize" }] },
  ]);
}

/** How long a window close waits for the page's answer (ours; electron/windowClose.mjs). The page
 *  answers the moment it is done, so this is only ever reached by a page that is hung — and the
 *  goodbye now includes writing the match's replay (MapViewerScene.closeForShutdown), which on
 *  a long game is encoding and an IPC write, so a second was too tight. */
const CLOSE_GRACE_MS = 5000;
/** How long a launch waits for a busy 8787 before it takes another port (ours). The page's stored
 *  profiles belong to the port, and the copy an update replaces may still be holding it: one from
 *  before electron/singleInstance.mjs cannot be asked to leave, but it is already on its way out. */
const PORT_WAIT_MS = 4000;
/** A quit is under way (`before-quit`); see the window's `closed` handler. */
let quitting = false;

let server = null;
let beacon = null;
let updates = null;
/** The last update state pushed, so a page that starts listening late is told at once — the same
 *  rule the beacon's own list follows, and for the same reason: the check finishes long before
 *  the game is on screen. */
let updateState = null;
/** The machines heard on the network, kept here so a window that opens (or reloads) is told at
 *  once rather than at the next beat. */
let heard = [];

/** The remembered install, and whether it is still usable. A folder that has been MOVED and one
 *  that has been PATCHED to another version are both unusable and are not the same news, so the
 *  answer carries enough for the game to say which happened (src/ui/gate.ts). */
const currentInstall = () => {
  // `OPENWAR3_INSTALL` is the same variable the dev server's asset route reads
  // (tools/vite-plugin-dev-install.ts) and it is here for the same reason: so the app can be
  // driven without a human at a folder dialog, which a native dialog cannot be automated past.
  // It is a FALLBACK, under what the player actually chose, and a packaged launch has no such
  // variable — nothing about it changes what a shipped app does.
  const path = readSettings().installPath ?? process.env.OPENWAR3_INSTALL ?? null;
  return {
    path,
    valid: !!path && looksLikeInstall(path),
    /** The folder is still THERE — told apart from "there but the wrong build". */
    present: !!path && existsSync(path),
    version: path ? installVersion(path) : null,
  };
};

/** The load gate's download while it runs: its abort, and the staging folder on the disk. */
let installDownload = null;
/** Delete a download's staging folder that its own cleanup never reached: the app was quit or
 *  died in the middle, and a couple of gigabytes under a hidden name is nobody's to find. Only
 *  ever a folder of that name. */
function sweepDownload(dir) {
  if (typeof dir !== "string" || !basename(dir).startsWith(STAGING_PREFIX)) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    writeSettings({ downloadStaging: undefined });
  } catch (err) {
    console.warn(`[download] could not clear ${dir}: ${err.message}`); // the next launch tries again
  }
}

app.whenReady().then(async () => {
  if (!TOOL_MODE) sweepDownload(readSettings().downloadStaging);

  // Nothing remembered, or what was remembered is gone or patched: look for the install before
  // the page asks (electron/locate.mjs): beside the app, then where Blizzard's installers wrote
  // it down, so a player with the game installed usually never sees the picker. What it
  // finds is remembered exactly as a picked folder is, and what it cannot find is left to the
  // gate's folder picker — the fallback, never replaced.
  if (!currentInstall().valid) {
    const found = await detectInstall({ packaged: app.isPackaged }).catch(() => null);
    if (found) writeSettings({ installPath: found });
  }

  // No application menu at all. `autoHideMenuBar` only HID Electron's default File/Edit/View
  // bar, and a lone Alt brought it back over the game — Alt is the WC3 key for showing health
  // bars, so a player pressed it constantly. Removing the menu also removes its accelerators
  // (Ctrl+R reload, Ctrl+W close, Ctrl+± zoom), none of which a game window should answer.
  //
  // macOS is the exception: its menu bar is the SCREEN's, not the window's, so there is no Alt
  // to bring it back, and on a Mac the menu IS where the standard keys live — with none, Cmd+Q,
  // Cmd+H and Cmd+M do nothing and a text field (chat, the map search, a pasted room address)
  // takes no Cmd+C/Cmd+V. So the Mac gets the app menu and the Edit menu and nothing else:
  // still no reload, no Cmd+W and no zoom.
  Menu.setApplicationMenu(process.platform === "darwin" ? macMenu() : null);

  // The install, served to the page over the app's own scheme. The root is read PER REQUEST
  // rather than captured, so choosing a different folder takes effect without a relaunch.
  // The player's mods come the same way, to the game's own pages alone.
  const mods = createModStore(join(DATA_DIR, "mods"), { warn: (msg) => console.warn(`[mods] ${msg}`) });
  protocol.handle(INSTALL_SCHEME, (request) =>
    new URL(request.url).pathname === "/mod" ? serveMod(mods.locate, request) : serveInstall(currentInstall().path, request));

  // The replay windows' bridge (electron/replayPreload.cjs) — another version's, or the test
  // tool's Watch replay in this one.
  ipcMain.on("ow3replay:boot", (event) => {
    const s = replayWindows.get(event.sender.id);
    event.returnValue = s ? { options: s.options, version: s.version, contract: SHELL_CONTRACT, maxFps: MAX_FPS } : null;
  });
  ipcMain.handle("ow3replay:replay", (event) => replayWindows.get(event.sender.id)?.bytes ?? null);
  ipcMain.on("ow3replay:exit", (event) => {
    if (replayWindows.has(event.sender.id)) BrowserWindow.fromWebContents(event.sender)?.close();
  });

  if (TOOL_MODE) {
    // The page is served from this machine only: the tool has nothing to offer the network.
    if (!existsSync(join(DIST, "index.html")) && !DEV_URL) {
      console.error("openwar3: no build to serve. Run `pnpm build` first.");
      app.exit(2);
      return;
    }
    if (!DEV_URL) server = await startServer({ root: DIST, port: 0, host: "127.0.0.1" });
    const pageUrl = DEV_URL ?? server.url;
    // Loaded only in this mode, so the game's launch never reads the tool's files at all.
    const { runTool } = await import("../tools/headless-test-tool/shell/tool.mjs");
    const code = await runTool(TOOL_MODE, {
      app, BrowserWindow, session, ipcMain, dialog, shell,
      scheme: INSTALL_SCHEME,
      serveInstall: (request) => serveInstall(currentInstall().path, request),
      url: pageUrl,
      dataDir: DATA_DIR,
      // The tool wears its OWN icon (the wordmark with a flask, tools/make-icon.mjs), the one its
      // launcher exe in the install folder wears, so its windows are told apart from the game's.
      icon: existsSync(TOOL_ICON) ? TOOL_ICON : WINDOW_ICON,
      installState: currentInstall,
      openReplay: (bytes, parent) => openLocalReplay(pageUrl, bytes, parent),
    }).catch((err) => {
      console.error(`openwar3: ${err?.stack ?? err}`);
      return 2;
    });
    if (code !== null) {
      await server?.stop().catch(() => {});
      server = null;
      app.exit(code);
    }
    return;
  }

  appIpc.handle("ow3:install-get", () => currentInstall());
  appIpc.handle("ow3:install-pick", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Select your Warcraft III folder",
      properties: ["openDirectory"],
      defaultPath: readSettings().installPath || undefined,
    });
    const picked = canceled ? null : filePaths[0];
    // A folder that is not an install is refused HERE, where the disk is: the page would have to
    // mount it to find out, and "that is not a Warcraft III folder" is a better answer than a
    // mount failing three steps later. The page is told WHY, so it can say which versions it plays.
    if (!picked) return null;
    if (!looksLikeInstall(picked)) return { refused: describeRefusal(picked) };
    writeSettings({ installPath: picked });
    return { path: picked };
  });
  // "Download from a link" (issue #496, electron/downloadInstall.mjs): the archive behind a link the
  // PLAYER pasted, unpacked where they say. The link is checked first, so a wrong one is refused
  // before the folder dialog; what comes out is remembered only if the picker would take it.
  // Resolves to `{ path }` or `{ refused }` as a pick does, or null if the player cancelled.
  appIpc.handle("ow3:install-download", async (event, link) => {
    if (installDownload) throw new Error("A download is already running.");
    const abort = new AbortController();
    const mine = (installDownload = { abort, staging: null });
    // A page that is gone (its window closed, its process crashed) has nobody to download for.
    const gone = () => abort.abort();
    event.sender.once("destroyed", gone);
    event.sender.once("render-process-gone", gone);
    try {
      const first = await checkLink(String(link ?? ""), abort.signal);
      // As OPENWAR3_INSTALL above: a dialog cannot be driven, so a dev run may name the folder.
      let parent = app.isPackaged ? null : process.env.OPENWAR3_DOWNLOAD_DIR || null;
      if (!parent) {
        const { canceled, filePaths } = await dialog.showOpenDialog({
          title: "Choose where to put the Warcraft III folder",
          buttonLabel: "Download Here",
          properties: ["openDirectory", "createDirectory"],
          defaultPath: app.getPath("documents"),
        });
        parent = canceled ? null : filePaths[0];
      }
      if (!parent || abort.signal.aborted) return null;
      const result = await downloadInstall(String(link), parent, {
        first,
        signal: abort.signal,
        onProgress: (p) => { if (!event.sender.isDestroyed()) event.sender.send("ow3:install-download-progress", p); },
        // Written down as well, for the launch after a crash to clear (`sweepDownload`).
        onStaging: (dir) => { mine.staging = dir; writeSettings({ downloadStaging: dir ?? undefined }); },
      });
      if (result.path) writeSettings({ installPath: result.path });
      return result;
    } catch (err) {
      if (abort.signal.aborted) return null;
      console.warn("[download]", err);
      throw err;
    } finally {
      installDownload = null;
      if (!event.sender.isDestroyed()) {
        event.sender.off("destroyed", gone);
        event.sender.off("render-process-gone", gone);
      }
    }
  });
  appIpc.on("ow3:install-download-cancel", () => installDownload?.abort.abort());
  // The hotkey editor's Save (issue #156): the page's bytes, into the CURRENT folder's
  // CustomKeys.txt. The root is read here, never taken from the page.
  appIpc.handle("ow3:customkeys-save", (_event, bytes) => writeCustomKeys(currentInstall().path, bytes));
  // …and a map a LAN game handed us, into Maps\Download\ (src/assets/downloadedMaps.ts).
  appIpc.handle("ow3:map-save", (_event, name, bytes) => writeDownloadedMap(currentInstall().path, name, bytes));
  // The map list's right-click menu (src/assets/mapFiles.ts). The page names a map by its key on
  // the list, and only a map of the install answers (electron/install.mjs `mapOnDisk`).
  appIpc.handle("ow3:map-reveal", (event, path) => revealFile(event, mapOnDisk(currentInstall().path, path)));
  appIpc.handle("ow3:map-delete", (_event, path) => removeMap(currentInstall().path, path, (file) => shell.trashItem(file)));
  // The map list's Download Maps dialog (src/ui/mapSites.ts): EpicWar READ for the page, under
  // the allow-list in electron/mapSites.mjs — and the sites it cannot read SHOWN in a web view
  // laid over the dialog, whose map downloads land in Maps\Download\ and on the page's list.
  appIpc.handle("ow3:mapsite-fetch", (_event, url) => readMapSite(String(url)));
  wireMapSiteViews(appIpc, BrowserWindow, (name, bytes, opts) => writeDownloadedMap(currentInstall().path, name, bytes, opts));
  // Options → Mods: `mods/` in the data folder, and the imports into it (electron/modStore.mjs).
  wireMods(appIpc, mods, {
    devFiles: (!app.isPackaged && process.env.OPENWAR3_MOD_FILES?.split("|")) || null,
  });
  // Options → Video → "Vertical Sync". The SAVED choice, not the running one: a player who turns it
  // off and reopens the panel before relaunching should see the box they left, not the old state.
  // The match log (see `matchLogs` above). The page names a MAP, never a path: the file is the
  // store's to place, inside the one folder, so this is not a general write primitive either.
  appIpc.handle("ow3:log-begin", (_event, name) => matchLogs.begin(String(name ?? ""))?.id ?? null);
  appIpc.on("ow3:log-append", (_event, id, text) => { matchLogs.append(String(id), String(text ?? "")); });
  appIpc.handle("ow3:log-end", (_event, id) => matchLogs.end(String(id)));
  // Replays (see `replayFiles` above). The page names a FILE, never a path: the store reduces it
  // to a name in its one folder.
  appIpc.handle("ow3:replay-save-last", (_event, bytes, keep) => replayFiles.saveLast(Buffer.from(bytes), keep ? String(keep) : undefined));
  appIpc.handle("ow3:replay-keep", (_event, name) => replayFiles.keepLast(String(name ?? "")));
  appIpc.handle("ow3:replay-add", (_event, name, bytes) => replayFiles.add(String(name ?? ""), Buffer.from(bytes)));
  appIpc.handle("ow3:replay-list", () => replayFiles.list());
  appIpc.handle("ow3:replay-read", (_event, name) => replayFiles.read(String(name ?? "")));
  appIpc.handle("ow3:replay-reveal", (event, name) => revealFile(event, replayFiles.locate(String(name ?? ""))));
  appIpc.handle("ow3:replay-delete", (_event, name) => replayFiles.remove(String(name ?? "")));
  appIpc.handle("ow3:save-write", (_event, name, bytes) => saveFiles.write(String(name ?? ""), Buffer.from(bytes)));
  appIpc.handle("ow3:save-list", () => saveFiles.list());
  appIpc.handle("ow3:save-read", (_event, name) => saveFiles.read(String(name ?? "")));
  appIpc.handle("ow3:save-exists", (_event, name) => saveFiles.exists(String(name ?? "")));
  appIpc.handle("ow3:save-reveal", (event, name) => revealFile(event, saveFiles.locate(String(name ?? ""))));
  appIpc.handle("ow3:save-delete", (_event, name) => saveFiles.remove(String(name ?? "")));
  // Preload files (see `mapDataFiles` above): the whole folder for a game to start from, and one
  // write. The store takes the path apart again and keeps it inside the folder.
  appIpc.handle("ow3:mapdata-all", () => mapDataFiles.all());
  appIpc.handle("ow3:mapdata-write", (_event, path, bytes) => mapDataFiles.write(String(path ?? ""), Buffer.from(bytes)));
  // Another version's replay (electron/replayBundles.mjs): is there a bundle for it, and how big —
  // what the View Replay list says before the player commits to a download…
  appIpc.handle("ow3:replay-bundle-info", async (_event, version) => {
    if (typeof fetch !== "function") return null; // the 32-bit Linux shell's Node has none
    const m = await fetchBundleManifest(String(version ?? ""));
    return m ? { size: m.size, fingerprint: m.fingerprint, usable: m.contract <= SHELL_CONTRACT } : null;
  });
  // …and the watching itself. Resolves once the replay window is up.
  appIpc.handle("ow3:replay-watch-version", (event, request) => watchInVersion(BrowserWindow.fromWebContents(event.sender), request));
  appIpc.handle("ow3:vsync-get", () => readSettings().vsync !== false);
  appIpc.handle("ow3:vsync-set", (_event, on) => { writeSettings({ vsync: on === true }); });
  // …and the restart that applies it. Vsync is a launch switch (see VSYNC above), so the Options
  // screen offers to relaunch rather than make the player quit and start the game again. `quit`,
  // not `exit`, so `will-quit` still closes the relay cleanly and frees the port the new process
  // waits for.
  // The no-WebGL screen (src/ui/noWebgl.ts): what the page found and what the SHELL knows about
  // the GPU, written into `.logs/` through the one log writer (so it is swept with the rest) —
  // that file is what a player with a broken driver sends to get it looked at. Returns where it
  // went and whether software rendering is already on, which changes what the screen offers.
  appIpc.handle("ow3:gpu-report", async (_event, probe) => {
    let info;
    try {
      // `complete` carries the GL renderer and driver strings, and can take a while on Linux;
      // `basic` is the vendor and device ids, which is still enough to name the chip.
      info = await Promise.race([app.getGPUInfo("complete"), new Promise((_, no) => setTimeout(() => no(new Error("timed out")), 5000))]);
    } catch {
      info = await app.getGPUInfo("basic").catch((err) => ({ error: String(err) }));
    }
    const lines = [
      `OpenWar3 ${app.getVersion()} — no usable WebGL`,
      `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, ${process.platform} ${process.arch}`,
      `Renderer: ${RENDERER}${EXPERIMENTAL_FAILED ? " (Experimental was chosen, but its last launch never reached the menu)" : ""}`,
      `Graphics card: ${CARD}`,
      `The page found: ${String(probe ?? "")}`,
      `GPU process exits this run: ${gpuExits.length ? gpuExits.join("; ") : "none"}`,
      `Feature status: ${JSON.stringify(app.getGPUFeatureStatus(), null, 2)}`,
      `GPU info: ${JSON.stringify(info, null, 2)}`,
      "",
    ];
    const log = matchLogs.begin("no-webgl");
    if (log) {
      matchLogs.append(log.id, lines.join("\n"));
      matchLogs.end(log.id);
    }
    // No WebGL on a card the player CHOSE: the system's own choice had it, so go back to that
    // rather than offer the processor. It cannot loop, since the next launch has chosen nothing.
    if (CARD !== "auto") {
      writeSettings({ graphicsCard: "auto", graphicsCardTrial: undefined });
      relaunchWith(process.argv.slice(1));
      app.quit();
    }
    return { file: log?.file ?? null, softwareGl: RENDERER === "software", renderer: RENDERER, experimentalFailed: EXPERIMENTAL_FAILED };
  });
  // The no-WebGL screen's "Restart with Software Rendering" — and, from an older page, its old
  // name for the same thing.
  appIpc.handle("ow3:software-gl-set", (_event, on) => { writeSettings({ renderer: on === true ? "software" : "webgl", rendererTrial: false }); });
  // Options → Video → "Renderer" (see RENDERER above). `get` is the SAVED rung and what this
  // launch is actually drawing with — they differ after a change that has not been relaunched
  // yet, and after an Experimental launch that was undone. `set` saves a rung for the next launch.
  appIpc.handle("ow3:renderer-get", () => {
    const saved = readSettings().renderer;
    return { saved: RENDERERS.includes(saved) ? saved : RENDERER, running: RENDERER, experimentalFailed: EXPERIMENTAL_FAILED };
  });
  appIpc.handle("ow3:renderer-set", (_event, rung) => {
    if (RENDERERS.includes(rung)) writeSettings({ renderer: rung, rendererTrial: false });
  });
  // The page reached the main menu with the world drawing: this launch's renderer WORKS. Only
  // Experimental is on trial (RENDERER above); it is cleared here, so the next launch keeps it.
  appIpc.handle("ow3:renderer-ok", () => {
    if (CARD !== "auto" && readSettings().graphicsCardTrial === "started") writeSettings({ graphicsCardTrial: undefined });
    if (RENDERER === "experimental" && readSettings().rendererTrial === true) writeSettings({ rendererTrial: false });
  });
  // Options → Video → "Graphics Card" (see CARD above): the saved choice, and the two cards there
  // are to choose between, null on a machine with one.
  appIpc.handle("ow3:graphics-card-get", async () => {
    const cards = process.platform === "linux" ? LINUX_CARDS
      : cardsFromInfo((await app.getGPUInfo("basic").catch(() => null))?.gpuDevice);
    const saved = readSettings().graphicsCard;
    return { saved: cards && GRAPHICS_CARDS.includes(saved) ? saved : "auto", cards };
  });
  appIpc.handle("ow3:graphics-card-set", (_event, card) => {
    if (GRAPHICS_CARDS.includes(card)) writeSettings({ graphicsCard: card, graphicsCardTrial: card === "auto" ? undefined : "new" });
  });
  appIpc.handle("ow3:relaunch", () => {
    relaunchWith(process.argv.slice(1));
    app.quit();
  });
  // Asked by a page that has just started listening. The push below only fires when the SET
  // CHANGES, and the game subscribes when the LAN screen opens — long after the beacon found
  // whoever was already there — so without this a machine that has been quietly present the
  // whole time is never mentioned.
  appIpc.handle("ow3:servers-now", () => heard);

  // Updates. Both decisions are the PLAYER's — nothing downloads until they ask and nothing
  // installs until they ask again — so all three of these are things the game calls, never
  // things that happen to it.
  const onUpdate = (next) => {
    updateState = next;
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("ow3:update", next);
  };
  const fakeVersion = app.isPackaged ? null : process.env.OPENWAR3_FAKE_UPDATE || null;
  // A Mac build cannot replace itself (an ad hoc signature, electron/macUpdates.mjs), so a Mac is
  // TOLD of a new release and the player fetches the DMG; the pretend update stays the real
  // updater's, which is what it exists to exercise.
  updates = process.platform === "darwin" && !fakeVersion
    ? startMacUpdates({ currentVersion: app.getVersion(), openExternal: (u) => shell.openExternal(u), onChange: onUpdate, log: console })
    // Unpackaged only — see `startUpdates`. A shipped app has no way to be told this.
    : startUpdates({ fakeVersion, onChange: onUpdate });
  appIpc.handle("ow3:update-state", () => updateState ?? updates.state);
  appIpc.handle("ow3:update-download", () => { updates.download(); });
  appIpc.handle("ow3:update-install", () => { updates.install(); });
  // Only a PACKAGED app has a release to compare itself against; a dev run has no
  // `app-update.yml` and the updater says so at length. Checked at start, as asked, because a
  // player who is about to sit down for an hour is the one who wants to know.
  if (app.isPackaged) void updates.check();

  let url = DEV_URL;
  if (!url) {
    if (!existsSync(join(DIST, "index.html"))) {
      throw new Error("No build to serve. Run `pnpm build` first, or `pnpm app:dev` against a running dev server.");
    }
    server = await startServer({ root: DIST, waitMs: PORT_WAIT_MS });
    url = server.url;
    // The address is printed because until the beacon lands it is the number the OTHER machine
    // types, and the port is only USUALLY 8787 (server.mjs walks if it is taken). The protocol
    // version is printed beside it because that is what a mismatched build fails on, and the
    // beacon will carry it for exactly that reason.
    console.log(`[OpenWar3] serving on ${server.url} — LAN players join at http://<this machine's ip>:${server.port} (protocol ${server.protocol})`);
  }
  const install = currentInstall();
  // Three different pieces of news, said as three: it is there, it is gone, or it is there and
  // is the wrong Warcraft III (src/vfs/version.ts). The screen draws the same distinction.
  console.log(install.valid
    ? `[OpenWar3] install: ${install.path} (${install.version})`
    : !install.path
      ? "[OpenWar3] no install remembered — the game will ask for it"
      : !install.present
        ? `[OpenWar3] install: ${install.path} — NOT FOUND, the game will ask for it`
        : `[OpenWar3] install: ${install.path} is ${install.version ?? "an unknown version"}, which the game cannot read — it will ask for another`);

  // Announce this game on the subnet and listen for others (electron/beacon.mjs). This is the
  // half of LAN play a page cannot do at all, and it is why the export is native: with it,
  // nobody types an address. In DEV MODE the page is the dev server's, whose relay is on ITS
  // port — so there is nothing of ours here worth announcing, and we listen only.
  beacon = startBeacon({
    protocol: PROTOCOL_VERSION,
    port: () => server?.port ?? 0,
    onChange: (peers) => {
      heard = peers;
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("ow3:servers", peers);
    },
  });

  appOrigin = new URL(url).origin;
  createWindow(url);

});

app.on("window-all-closed", () => {
  // The command line's windows are its hidden match windows, closed and opened between runs; it
  // ends with its exit code (TOOL_MODE in whenReady), never because the last one closed.
  if (TOOL_MODE === "cli") return;
  // Quit on macOS too. Keeping the app alive without a window also kept the host's LAN
  // room and beacon alive. The relay shuts down in will-quit below, after the page leaves.
  app.quit();
});

// Closing the game closes the room: the relay's own rule is that a host's departure ends the
// room (server/rooms.mjs), and this process IS the host's relay. Stopping it here rather than
// letting the process die takes every socket down cleanly, so a client is told rather than left
// to a heartbeat.
//
// It is stopped on `will-quit`, AFTER the windows, never on `before-quit`. A quit that starts
// with the game window still open (Cmd+Q or the Mac's Quit menu, a vsync relaunch) meets
// `before-quit` first, while the page has not yet sent its `leave` — the window's close hold is
// where it does that — and the page's own socket is one of the relay's: stopping the relay there
// waited on a socket the page would only let go of once the window closed, so the quit stalled
// and took a second press (PR #487, measured on macOS). `will-quit` comes once every window has
// closed, so the order is always leave, then the room, then the process.
app.on("before-quit", () => { quitting = true; });
app.on("will-quit", async (e) => {
  if (installDownload) {
    installDownload.abort.abort();
    sweepDownload(installDownload.staging);
  }
  if (!server) return;
  const closing = server;
  server = null;
  beacon?.close();
  beacon = null;
  e.preventDefault();
  await closing.stop().catch(() => {});
  // `exit`, never a second `quit`: when the quit began with the window open (an update's restart,
  // a relaunch, a newer copy asking), Electron still counts itself as quitting here and ignores
  // the call. The process then stayed for ever with no window, holding the engine's databases, and
  // the next launch read an empty localStorage: a player's profiles gone after every update.
  // Everything a quit does has been done by now, and `exit` still closes the storage and
  // honours `app.relaunch`.
  app.exit(0);
});
