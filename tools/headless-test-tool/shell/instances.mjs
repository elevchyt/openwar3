// HEADLESS INSTANCES (docs/headless-tests.md): the runner's `startInstance`, in the desktop app.
//
// One run is one HIDDEN WINDOW of the real game — the same page, the same sim, the same Blizzard.j
// and AIs a player gets, so a result here is a result there. What makes it headless is the page's
// (src/headlessBoot.ts: nothing drawn, art stubbed to one pixel, no sound); what the shell adds is
//   • its own IN-MEMORY session per window, so two runs share no storage and nothing a run writes
//     outlives it — the install is mounted into each by the scheme every OpenWar3 page reads it by;
//   • `backgroundThrottling: false`, or Chromium slows a hidden page's timers to a crawl — the
//     whole match runs on them (src/headless/pump.ts);
//   • muted audio, whatever the page does;
//   • the bridge (`ow3headless`, ./headlessPreload.cjs), answered per `webContents.id`;
//   • `gone` when the renderer dies under the run, which the runner calls a crash.

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The bridge shape this shell speaks (src/headless/bridge.ts `HEADLESS_CONTRACT`). */
export const HEADLESS_CONTRACT = 1;

/** A map outside the install is read whole into memory; nothing a map maker makes is near this. */
const MAX_MAP_BYTES = 512 * 1024 * 1024;

/**
 * Wire the bridge once and answer a `startInstance` for the runner.
 *
 * `url` is the game page (the app's own server). `serveInstall(request)` answers the install
 * scheme. The Electron pieces are handed in so this file has no `electron` import of its own and
 * the packaged app's copy of Electron is the one used.
 */
export function createInstances({ BrowserWindow, session, ipcMain, scheme, serveInstall, url, version, icon }) {
  /** Live instances by `webContents.id`. */
  const live = new Map();
  const of = (event) => live.get(event.sender.id) ?? null;

  ipcMain.on("ow3headless:boot", (event) => {
    const inst = of(event);
    event.returnValue = inst ? { contract: HEADLESS_CONTRACT, version, combat: !!inst.job.combatLog } : null;
  });
  ipcMain.handle("ow3headless:job", (event) => of(event)?.job ?? null);
  // A map OUTSIDE the install — a map maker's work in progress, picked with Browse… The tool
  // names it by absolute path; anything else is the install's, and the page finds it there.
  ipcMain.handle("ow3headless:map", (event) => {
    const map = of(event)?.job.map;
    if (!map || !isAbsolute(map) || !existsSync(map)) return null;
    if (statSync(map).size > MAX_MAP_BYTES) throw new Error("That map is too large to read.");
    return readFileSync(map);
  });
  ipcMain.on("ow3headless:progress", (event, p) => of(event)?.ev.progress(p));
  // ONE match log per run: the match itself. A verifying playback is a second match in the same
  // page and would begin a log of its own over the first (the runner opens the file afresh).
  ipcMain.handle("ow3headless:log-begin", (event) => {
    const inst = of(event);
    if (!inst || inst.logBegun) return null;
    inst.logBegun = true;
    return inst.ev.log.begin();
  });
  ipcMain.on("ow3headless:log-append", (event, _id, text) => of(event)?.ev.log.append(String(text ?? "")));
  ipcMain.handle("ow3headless:log-end", (event) => of(event)?.ev.log.end());
  ipcMain.on("ow3headless:finish", (event, result, replay) => {
    const inst = of(event);
    if (!inst) return;
    inst.done = true;
    inst.ev.finish(result, replay ? Buffer.from(replay) : null);
  });
  ipcMain.on("ow3headless:fail", (event, message) => {
    const inst = of(event);
    if (!inst) return;
    inst.done = true;
    inst.ev.fail(message);
  });

  let counter = 0;
  function startInstance({ index, seed, job }, ev) {
    // An in-memory session (no `persist:`), one per run: nothing is shared and nothing is kept.
    const partition = `ow3headless-${process.pid}-${++counter}-${index}`;
    const ses = session.fromPartition(partition);
    ses.protocol.handle(scheme, (req) => serveInstall(req));
    const win = new BrowserWindow({
      width: 640,
      height: 360,
      show: false,
      title: `OpenWar3 headless run ${index} (seed ${seed})`,
      ...(icon && existsSync(icon) ? { icon } : {}),
      webPreferences: {
        partition,
        preload: join(here, "headlessPreload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
        // A hidden window's timers are throttled to once a second by default, and the whole
        // match runs on them.
        backgroundThrottling: false,
      },
    });
    const id = win.webContents.id;
    const inst = { job, ev, done: false, logBegun: false };
    live.set(id, inst);
    win.webContents.setAudioMuted(true);
    const origin = new URL(url).origin;
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e, target) => {
      if (new URL(target).origin !== origin) e.preventDefault();
    });
    win.webContents.on("render-process-gone", (_e, d) => {
      if (!inst.done) {
        inst.done = true;
        ev.gone(d.reason === "oom" ? "the instance ran out of memory" : `the instance's page ${d.reason === "crashed" ? "crashed" : `stopped (${d.reason})`}`);
      }
    });
    win.webContents.on("did-fail-load", (_e, code, desc) => {
      if (!inst.done) {
        inst.done = true;
        ev.fail(`the game page did not load (${desc || code})`);
      }
    });
    const close = () => {
      live.delete(id);
      if (!win.isDestroyed()) win.destroy();
      void ses.clearStorageData().catch(() => {});
    };
    win.on("closed", () => {
      live.delete(id);
      if (!inst.done) {
        inst.done = true;
        ev.gone("the instance's window closed");
      }
    });
    void win.loadURL(url).catch(() => {});
    return {
      stop() {
        inst.done = true;
        close();
      },
    };
  }

  return { startInstance, count: () => live.size };
}
