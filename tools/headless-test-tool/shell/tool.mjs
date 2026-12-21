// The HEADLESS TEST TOOL's shell (docs/headless-tests.md) — what `OpenWar3 --test-lab` and
// `OpenWar3 --headless-batch` run instead of the game window. electron/main.mjs hands over here
// once the app is ready and its own server is up; nothing the game window does happens in this
// mode (no beacon, no updater, no relay announcement).
//
//   --headless-batch <batch.json> --out <folder>   the command line: no window, an exit code
//   --test-lab                                     the tool window (../ui), the bridge `ow3lab`
//
// Both run the same batch through the same runner (../runner/runner.mjs) and the same hidden
// game windows (./instances.mjs), so a batch a map maker set up in the window and saved as a
// preset runs unchanged from a terminal or a CI job.
//
// What the tool KEEPS is its own: `headless-tests/settings.json` in OpenWar3's data folder —
// the last setup (restored when the tool opens), the recent map files and the last output
// folder. Configurations are `batch.json` files wherever the user saves them.

import { existsSync, mkdirSync, readFileSync, statSync, statfsSync, writeFileSync, accessSync, constants as FS } from "node:fs";
import { availableParallelism, freemem, totalmem } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInstances } from "./instances.mjs";
import { normalizeBatch, defaultBatch, BATCH_VERSION } from "../runner/batch.mjs";
import { runBatch } from "../runner/runner.mjs";
import { runCli } from "../runner/cli.mjs";

const here = dirname(fileURLToPath(import.meta.url));

/** Which mode this launch is, if either (read before `ready`, electron/main.mjs). */
export function toolMode(argv) {
  if (argv.includes("--headless-batch")) return "cli";
  if (argv.includes("--test-lab")) return "lab";
  return null;
}

/** Recent map files remembered. Ours. */
const RECENT_MAPS = 8;
/** Free space a batch folder wants before it starts: a replay is ~100 KB and a log a few hundred
 *  KB per match-hour, so this is generous on purpose. Ours. */
const MIN_FREE_BYTES = 200 * 1024 * 1024;
/** What one hidden instance is budgeted, for the suggested instance count. MEASURED
 *  (docs/headless-tests.md "How many at once"): four Echo Isles matches of two Insane Computer+
 *  seats, eight game minutes at 10000 %, peaked at 1.32–1.36 GB resident per match renderer, and
 *  6.4 GB for the whole app — about 1.3 GB a match over a fixed 1.3 GB. A larger map or a longer
 *  match grows it; 1.4 GB leaves that a little room. */
export const INSTANCE_BYTES = 1.4 * 1024 * 1024 * 1024;

/** The tool's own small store, `headless-tests/settings.json`. */
function toolStore(dataDir) {
  const dir = join(dataDir, "headless-tests");
  const file = join(dir, "settings.json");
  const read = () => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return {};
    }
  };
  return {
    read,
    write(patch) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${JSON.stringify({ ...read(), ...patch }, null, 2)}\n`);
    },
  };
}

/** Is `dir` a folder a batch can be written into, with room? Creates it if it is not there. */
export function checkFolder(dir) {
  if (!dir || !isAbsolute(dir)) return { ok: false, reason: "Choose a folder for the results." };
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, FS.W_OK);
  } catch (err) {
    return { ok: false, reason: `That folder cannot be written to (${err?.code ?? err}).` };
  }
  let free = null;
  try {
    const s = statfsSync(dir);
    free = Number(s.bavail) * Number(s.bsize);
  } catch {
    /* no statfs on this platform: say nothing about room */
  }
  if (free !== null && free < MIN_FREE_BYTES) return { ok: false, free, reason: `That disk has only ${Math.round(free / 1048576)} MB free.` };
  return { ok: true, free };
}

/** A map the page may ask for by path: a Warcraft III map file, and only that. */
const isMapFile = (p) => typeof p === "string" && isAbsolute(p) && [".w3x", ".w3m"].includes(extname(p).toLowerCase()) && existsSync(p);

/**
 * Run the tool. `ctx` is what main.mjs knows: the Electron pieces, the page's URL, the install
 * scheme's handler, the data folder and a way to open a replay in OpenWar3 itself.
 */
export async function runTool(mode, ctx) {
  const { app, BrowserWindow, session, ipcMain, dialog, shell, scheme, serveInstall, url, dataDir, icon, openReplay, installState } = ctx;
  const version = app.getVersion();
  const instances = createInstances({ BrowserWindow, session, ipcMain, scheme, serveInstall, url, version, icon });
  const defaultOut = join(app.getPath("documents"), "OpenWar3 Tests");

  if (mode === "cli") {
    // The install must be known: the CLI has nobody to ask.
    if (!installState().valid) {
      console.error("openwar3: no Warcraft III install is set up. Open OpenWar3 once and choose the folder, or set OPENWAR3_INSTALL.");
      return 2;
    }
    return runCli(process.argv, { startInstance: instances.startInstance, defaultOut, version });
  }

  // ── the tool window ──────────────────────────────────────────────────────────────────────
  const store = toolStore(dataDir);
  let batch = null; // the running (or last) batch's controller
  let lab = null;
  const fromLab = (event) => lab && !lab.isDestroyed() && event.sender === lab.webContents;
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromLab(event)) throw new Error("Refused: not the tool window.");
    return fn(event, ...args);
  });
  const send = (channel, payload) => {
    if (lab && !lab.isDestroyed()) lab.webContents.send(channel, payload);
  };
  const rememberMap = (path) => {
    const recent = [path, ...(store.read().recentMaps ?? []).filter((p) => p !== path)].slice(0, RECENT_MAPS);
    store.write({ recentMaps: recent });
  };

  handle("ow3lab:info", () => {
    const saved = store.read();
    return {
      version,
      batchVersion: BATCH_VERSION,
      cores: availableParallelism(),
      freeMem: freemem(),
      totalMem: totalmem(),
      instanceBytes: INSTANCE_BYTES,
      install: installState(),
      defaultOut,
      outDir: saved.outDir ?? defaultOut,
      lastSetup: saved.lastSetup ?? null,
      recentMaps: (saved.recentMaps ?? []).filter(isMapFile),
      defaults: defaultBatch(),
      running: batch !== null && !batch.finished,
    };
  });
  // The setup as it stands, kept on every change and put back the next time the tool opens.
  handle("ow3lab:remember", (_e, setup) => {
    if (setup && typeof setup === "object") store.write({ lastSetup: setup });
  });
  handle("ow3lab:pick-map", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(lab, {
      title: "Choose a map",
      properties: ["openFile"],
      filters: [{ name: "Warcraft III maps", extensions: ["w3x", "w3m"] }],
    });
    if (canceled || !filePaths[0]) return null;
    rememberMap(filePaths[0]);
    return filePaths[0];
  });
  handle("ow3lab:read-map", (_e, path) => {
    if (!isMapFile(path)) return null;
    if (statSync(path).size > 512 * 1024 * 1024) return null;
    return readFileSync(path);
  });
  handle("ow3lab:pick-folder", async (_e, current) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(lab, {
      title: "Choose where the results go",
      properties: ["openDirectory", "createDirectory"],
      defaultPath: typeof current === "string" && current ? current : defaultOut,
    });
    if (canceled || !filePaths[0]) return null;
    store.write({ outDir: filePaths[0] });
    return filePaths[0];
  });
  handle("ow3lab:check-folder", (_e, dir) => checkFolder(typeof dir === "string" ? dir : ""));
  // CONFIGURATIONS (the Setup screen's Save / Load buttons): the batch file itself, wherever the
  // user keeps it, plus the results folder — "everything" on the screen. The CLI takes the same
  // file and ignores `outDir` (its `--out` is that setting).
  const withOut = (b, raw) => (typeof raw?.outDir === "string" && isAbsolute(raw.outDir) ? { ...b, outDir: raw.outDir } : b);
  handle("ow3lab:save-preset", async (_e, raw) => {
    const b = withOut(normalizeBatch(raw), raw);
    const { canceled, filePath } = await dialog.showSaveDialog(lab, {
      title: "Save configuration as",
      defaultPath: join(store.read().presetDir ?? app.getPath("documents"), `${basename(b.job.map).replace(/\.w3[xm]$/i, "") || "batch"}.json`),
      filters: [{ name: "OpenWar3 test configuration", extensions: ["json"] }],
    });
    if (canceled || !filePath) return null;
    writeFileSync(filePath, `${JSON.stringify(b, null, 2)}\n`);
    store.write({ presetDir: dirname(filePath) });
    return filePath;
  });
  handle("ow3lab:load-preset", async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(lab, {
      title: "Load configuration",
      properties: ["openFile"],
      defaultPath: store.read().presetDir ?? app.getPath("documents"),
      filters: [{ name: "OpenWar3 test configuration", extensions: ["json"] }],
    });
    if (canceled || !filePaths[0]) return null;
    store.write({ presetDir: dirname(filePaths[0]) });
    // Checked here, so a bad file is refused with the reason before the page touches it.
    const raw = JSON.parse(readFileSync(filePaths[0], "utf8"));
    const b = withOut(normalizeBatch(raw), raw);
    if (isMapFile(b.job.map)) rememberMap(b.job.map);
    return { path: filePaths[0], batch: b };
  });
  // The batch, and where its folder goes — which is not part of the batch file: the CLI's
  // `--out` is the same setting.
  handle("ow3lab:start", (_e, raw, outDir) => {
    if (batch && !batch.finished) throw new Error("A batch is already running.");
    const b = normalizeBatch(raw);
    if (!installState().valid) throw new Error("No Warcraft III install is set up. Open OpenWar3 once and choose the folder.");
    const check = checkFolder(typeof outDir === "string" ? outDir : "");
    if (!check.ok) throw new Error(check.reason);
    store.write({ outDir, lastSetup: raw });
    if (isMapFile(b.job.map)) rememberMap(b.job.map);
    const ctl = runBatch({
      batch: b,
      outRoot: outDir,
      startInstance: instances.startInstance,
      version,
      onEvent: (e) => send("ow3lab:event", e),
    });
    batch = Object.assign(ctl, { finished: false });
    void ctl.done.then((summary) => {
      ctl.finished = true;
      send("ow3lab:event", { type: "done", summary });
    });
    return { folder: ctl.folder, runs: ctl.runs(), summary: ctl.summary() };
  });
  handle("ow3lab:stop", (_e, index) => batch?.stop(typeof index === "number" ? index : undefined));
  handle("ow3lab:state", () => (batch ? { folder: batch.folder, runs: batch.runs(), summary: batch.summary(), finished: batch.finished } : null));
  // The page names a file of the CURRENT batch by name — `run-001_seed-1337/run-001_seed-1337.log`,
  // a match's folder and its file (runner/output.mjs `runFile`); the batch folder is ours to know.
  const inBatch = (name) => {
    if (!batch || typeof name !== "string") return null;
    const parts = name.split("/");
    if (parts.length > 2 || parts.some((x) => !/^[\w.-]+$/.test(x) || /^\.+$/.test(x))) return null;
    const p = join(batch.folder, ...parts);
    return existsSync(p) ? p : null;
  };
  handle("ow3lab:open-folder", () => (batch ? shell.openPath(batch.folder) : shell.openPath(store.read().outDir ?? defaultOut)));
  handle("ow3lab:open-file", (_e, name) => {
    const p = inBatch(name);
    return p ? shell.openPath(p) : "That file is not there.";
  });
  handle("ow3lab:watch-replay", (_e, name) => {
    const p = inBatch(name);
    if (!p) throw new Error("That replay is not there.");
    return openReplay(readFileSync(p), lab);
  });

  lab = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#05070f",
    title: "OpenWar3 Headless Tests",
    ...(icon && existsSync(icon) ? { icon } : {}),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, "labPreload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  lab.setMenu(null);
  const origin = new URL(url).origin;
  lab.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  lab.webContents.on("will-navigate", (e, target) => {
    if (new URL(target).origin !== origin) e.preventDefault();
  });
  lab.once("ready-to-show", () => lab.show());
  // Closing the tool stops the batch: the runs are hidden windows nobody could see or stop.
  lab.on("closed", () => {
    if (batch && !batch.finished) batch.stop();
    lab = null;
    app.quit();
  });
  await lab.loadURL(new URL("headless-tests.html", url).href);
  return null;
}

