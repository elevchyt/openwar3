import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { installDomWriteGuards } from "../render/mobilePerf";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { App } from "@capacitor/app";
import { installBlpDecode } from "../render/blpDecode";
import { installMemAssets } from "../render/assetSolver";

// THE ANDROID APP'S BRIDGE (docs/android.md): `window.ow3native`, the object the desktop app's
// preload script (electron/preload.cjs) hands the page, said again on Android.
//
// The page does not know which shell it is in, and must not. Everything it asks of the desktop
// app — where the install is, the folder picker, the update, the replays and saves and logs —
// arrives through that one object, so the Android app is a second implementation of it and the
// rest of the game runs as it does on a desktop. Where a member has no meaning here (the vsync
// and renderer launch switches, the LAN beacon, the map sites' web view) it is LEFT OUT, which
// is what the page already reads as "an older shell": the row greys, the button hides.
//
// Two halves:
//
//  - The INSTALL and the UPDATE are native (android/app/src/main/java/…/OpenWar3Plugin.java):
//    the Warcraft III folder is one the player picked through Android's own folder picker
//    (the Storage Access Framework — no storage permission, and the grant survives a restart),
//    and its bytes are served at `https://localhost/_ow3install/…`, the same two routes and the
//    same ranged reads `ow3-install://` answers on the desktop (electron/install.mjs).
//  - OUR FILES — replays, saves, the maps' preload data, match logs — live in the app's own
//    private storage (`Directory.Data`, Android's `Context.getFilesDir()`): no permission, no
//    other app can read it, and it goes with the app when it is uninstalled. The same folder
//    names as the desktop data folder (electron/dataDir.mjs), the same rules as its stores
//    (electron/replayStore.mjs, saveStore.mjs, mapDataStore.mjs, logStore.mjs), ported.

interface NativeInstallState {
  path: string | null;
  valid: boolean;
  present: boolean;
  version: string | null;
}

interface UpdateState {
  phase: "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";
  version: string | null;
  percent: number;
  error: string | null;
}

interface OpenWar3Plugin {
  getInstall(): Promise<NativeInstallState>;
  pickInstall(): Promise<{ path?: string; refused?: { version: string | null; reignOfChaos: boolean }; cancelled?: boolean }>;
  writeInstallFile(options: { kind: "customKeys" | "map"; name: string; data: string; overwrite?: boolean }): Promise<{ name: string }>;
  revealMap(options: { path: string }): Promise<void>;
  deleteMap(options: { path: string }): Promise<void>;
  updateState(): Promise<UpdateState>;
  checkUpdate(): Promise<UpdateState>;
  downloadUpdate(): Promise<void>;
  installUpdate(): Promise<void>;
  addListener(event: "updateState", fn: (state: UpdateState) => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<OpenWar3Plugin>("OpenWar3");

/** Where the plugin serves the install (OpenWar3Plugin.java INSTALL_PREFIX). Same origin as the
 *  page, so no CORS, and a path the app's own asset server never uses. */
const INSTALL_BASE = "/_ow3install";

// --- bytes over the bridge ---------------------------------------------------------------
// Capacitor's bridge speaks JSON, so a byte array crosses it as base64.

function toBase64(bytes: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const DATA = Directory.Data;

async function readBytes(path: string): Promise<Uint8Array | null> {
  try {
    const r = await Filesystem.readFile({ path, directory: DATA });
    return typeof r.data === "string" ? fromBase64(r.data) : new Uint8Array(await r.data.arrayBuffer());
  } catch {
    return null;
  }
}

async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  // Written beside and then moved over, as the desktop stores do, so a kill mid-write never
  // leaves half a file where the last good one was.
  const part = `${path}.part`;
  await Filesystem.writeFile({ path: part, directory: DATA, data: toBase64(bytes), recursive: true });
  await Filesystem.rename({ from: part, to: path, directory: DATA, toDirectory: DATA });
}

async function exists(path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory: DATA });
    return true;
  } catch {
    return false;
  }
}

async function remove(path: string): Promise<boolean> {
  try {
    await Filesystem.deleteFile({ path, directory: DATA });
    return true;
  } catch {
    return false;
  }
}

interface Entry { name: string; size: number; mtime: number; dir: boolean }

async function list(dir: string): Promise<Entry[]> {
  try {
    const r = await Filesystem.readdir({ path: dir, directory: DATA });
    return r.files.map((f) => ({ name: f.name, size: f.size, mtime: f.mtime, dir: f.type === "directory" }));
  } catch {
    return [];
  }
}

// --- the stores (electron/*Store.mjs, ported) ----------------------------------------------

/** A file name the page may use: its last component, characters no file system minds, ending
 *  in `ext`. Null when nothing usable is left (electron/replayStore.mjs `safeReplayName`). */
function safeName(name: string, ext: string): string | null {
  const last = String(name ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  let base = last.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim();
  if (!base.toLowerCase().endsWith(ext)) base += ext;
  if (base === ext || base.startsWith(".")) return null;
  return base.slice(0, 120);
}

const REPLAYS = "replays";
const REPLAY_EXT = ".o3r";
const LAST_REPLAY = "LastReplay" + REPLAY_EXT;
const AUTOSAVED = "Autosaved";

/** A replay the page named, as a path in `replays/` or its one subfolder `Autosaved/`. */
function replayPath(name: string): string | null {
  const raw = String(name ?? "");
  const sub = raw.startsWith(AUTOSAVED + "/");
  const safe = safeName(sub ? raw.slice(AUTOSAVED.length + 1) : raw, REPLAY_EXT);
  return safe ? `${REPLAYS}/${sub ? `${AUTOSAVED}/` : ""}${safe}` : null;
}

const replays = {
  async saveLast(bytes: Uint8Array, keep?: string): Promise<string> {
    await writeBytes(`${REPLAYS}/${LAST_REPLAY}`, bytes);
    const kept = keep ? safeName(keep, REPLAY_EXT) : null;
    if (kept) await writeBytes(`${REPLAYS}/${AUTOSAVED}/${kept}`, bytes);
    return LAST_REPLAY;
  },
  async keepLast(name: string): Promise<string | null> {
    const safe = safeName(name, REPLAY_EXT);
    const bytes = safe ? await readBytes(`${REPLAYS}/${LAST_REPLAY}`) : null;
    if (!safe || !bytes) return null;
    await writeBytes(`${REPLAYS}/${safe}`, bytes);
    return safe;
  },
  async add(name: string, bytes: Uint8Array): Promise<string | null> {
    const safe = safeName(name, REPLAY_EXT);
    if (!safe || safe === LAST_REPLAY) return null;
    const stem = safe.slice(0, -REPLAY_EXT.length);
    let kept = safe;
    for (let n = 2; await exists(`${REPLAYS}/${kept}`); n++) kept = `${stem} (${n})${REPLAY_EXT}`;
    await writeBytes(`${REPLAYS}/${kept}`, bytes);
    return kept;
  },
  async list(): Promise<Array<{ name: string; size: number; mtime: number }>> {
    const out: Array<{ name: string; size: number; mtime: number }> = [];
    for (const sub of ["", AUTOSAVED]) {
      for (const e of await list(sub ? `${REPLAYS}/${sub}` : REPLAYS)) {
        if (!e.dir && e.name.toLowerCase().endsWith(REPLAY_EXT)) out.push({ name: sub ? `${sub}/${e.name}` : e.name, size: e.size, mtime: e.mtime });
      }
    }
    return out.sort((a, b) => b.mtime - a.mtime);
  },
  async read(name: string): Promise<Uint8Array | null> {
    const path = replayPath(name);
    return path ? readBytes(path) : null;
  },
  async remove(name: string): Promise<boolean> {
    const path = replayPath(name);
    return path ? remove(path) : false;
  },
};

const SAVES = "saves";
const SAVE_EXT = ".o3s";
const savePath = (name: string): string | null => {
  const safe = safeName(name, SAVE_EXT);
  return safe ? `${SAVES}/${safe}` : null;
};

const saves = {
  async write(name: string, bytes: Uint8Array): Promise<string | null> {
    const path = savePath(name);
    if (!path) return null;
    await writeBytes(path, bytes);
    return path.slice(SAVES.length + 1);
  },
  async list(): Promise<Array<{ name: string; size: number; mtime: number }>> {
    return (await list(SAVES))
      .filter((e) => !e.dir && e.name.toLowerCase().endsWith(SAVE_EXT))
      .map(({ name, size, mtime }) => ({ name, size, mtime }))
      .sort((a, b) => b.mtime - a.mtime);
  },
  async read(name: string): Promise<Uint8Array | null> {
    const path = savePath(name);
    return path ? readBytes(path) : null;
  },
  async exists(name: string): Promise<boolean> {
    const path = savePath(name);
    return !!path && (await exists(path));
  },
  async remove(name: string): Promise<boolean> {
    const path = savePath(name);
    return path ? remove(path) : false;
  },
};

// The maps' preload files (electron/mapDataStore.mjs): the same caps, the same path rule.
const MAP_DATA = "CustomMapData";
const MAP_DATA_MAX_FILE = 4 * 1024 * 1024;
const MAP_DATA_MAX_FILES = 4096;
const MAP_DATA_MAX_TOTAL = 64 * 1024 * 1024;

function safeMapDataPath(raw: string): string | null {
  const parts: string[] = [];
  for (const part of String(raw ?? "").split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part)) return null;
    parts.push(part);
  }
  if (parts.length === 0 || parts.length > 32) return null;
  const path = parts.join("/");
  return path.length <= 240 ? path : null;
}

const mapData = {
  async all(): Promise<Array<{ path: string; bytes: Uint8Array }>> {
    const out: Array<{ path: string; bytes: Uint8Array }> = [];
    let total = 0;
    const walk = async (rel: string, depth: number): Promise<void> => {
      if (depth > 32) return;
      for (const e of await list(rel ? `${MAP_DATA}/${rel}` : MAP_DATA)) {
        if (out.length >= MAP_DATA_MAX_FILES || total >= MAP_DATA_MAX_TOTAL) return;
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (e.dir) await walk(path, depth + 1);
        else if (!e.name.endsWith(".part") && e.size <= MAP_DATA_MAX_FILE && total + e.size <= MAP_DATA_MAX_TOTAL && safeMapDataPath(path)) {
          const bytes = await readBytes(`${MAP_DATA}/${path}`);
          if (bytes) {
            out.push({ path, bytes });
            total += bytes.length;
          }
        }
      }
    };
    await walk("", 0);
    return out;
  },
  async write(path: string, bytes: Uint8Array): Promise<boolean> {
    const safe = safeMapDataPath(path);
    if (!safe || !bytes || bytes.length > MAP_DATA_MAX_FILE) return false;
    try {
      await writeBytes(`${MAP_DATA}/${safe}`, bytes);
      return true;
    } catch {
      return false;
    }
  },
};

// The match logs (electron/logStore.mjs): `.logs/`, a file per match, rolled at ~1 MB, swept
// after three days.
const LOGS = ".logs";
const LOG_MAX_BYTES = 1024 * 1024;
const LOG_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const logStamp = (d = new Date()): string => {
  const p = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};
const logSlug = (s: string): string =>
  String(s ?? "").replace(/\.[wW]3[xmn]$/, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "match";

const openLogs = new Map<string, { base: string; part: number; bytes: number; file: string; chain: Promise<void> }>();
let logSeq = 0;

const matchLog = {
  async begin(map: string): Promise<string | null> {
    try {
      const now = Date.now();
      const live = new Set([...openLogs.values()].map((s) => s.file));
      for (const e of await list(LOGS)) {
        const file = `${LOGS}/${e.name}`;
        if (!e.dir && !live.has(file) && now - e.mtime > LOG_MAX_AGE_MS) await remove(file);
      }
      const id = `m${++logSeq}-${now.toString(36)}`;
      const base = `${logStamp()}_${logSlug(map)}`;
      const file = `${LOGS}/${base}.log`;
      await Filesystem.writeFile({ path: file, directory: DATA, data: "", encoding: Encoding.UTF8, recursive: true });
      openLogs.set(id, { base, part: 1, bytes: 0, file, chain: Promise.resolve() });
      return id;
    } catch {
      return null;
    }
  },
  append(id: string, text: string): void {
    const s = openLogs.get(id);
    if (!s || !text) return;
    // Appends are queued per file, so two lines sent in one frame land in their order.
    s.chain = s.chain.then(async () => {
      const size = new TextEncoder().encode(text).length;
      if (s.bytes > 0 && s.bytes + size > LOG_MAX_BYTES) {
        s.part++;
        const prev = s.part === 2 ? `${s.base}.log` : `${s.base}.part${s.part - 1}.log`;
        s.file = `${LOGS}/${s.base}.part${s.part}.log`;
        s.bytes = 0;
        await Filesystem.writeFile({ path: s.file, directory: DATA, data: `# continued from ${prev}\n`, encoding: Encoding.UTF8 });
      }
      await Filesystem.appendFile({ path: s.file, directory: DATA, data: text, encoding: Encoding.UTF8 });
      s.bytes += size;
    }).catch(() => {});
  },
  async end(id: string): Promise<unknown> {
    const s = openLogs.get(id);
    if (!s) return null;
    await s.chain;
    openLogs.delete(id);
    return { file: s.file };
  },
};

// --- the update ---------------------------------------------------------------------------

const updateListeners = new Set<(state: UpdateState) => void>();
let updateWired = false;
function wireUpdates(): void {
  if (updateWired) return;
  updateWired = true;
  void native.addListener("updateState", (state) => {
    for (const fn of updateListeners) fn(state);
  });
}

// --- the bridge ------------------------------------------------------------------------------

function install(): void {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android") return;
  installDomWriteGuards(); // a phone's: writes that change nothing restyle nothing (render/mobilePerf.ts)
  installBlpDecode(); // a phone's textures decoded off the page's thread (render/blpDecode.ts)
  installMemAssets(); // …and its assets handed to the viewer without a blob of each (render/assetSolver.ts)
  const w = window as unknown as { ow3native?: unknown };
  if (w.ow3native) return;
  w.ow3native = {
    platform: "android",
    installBase: INSTALL_BASE,
    installPath: () => native.getInstall(),
    pickInstall: async () => {
      const r = await native.pickInstall();
      return r.cancelled ? null : r;
    },
    saveCustomKeys: async (bytes: Uint8Array) => {
      await native.writeInstallFile({ kind: "customKeys", name: "CustomKeys.txt", data: toBase64(bytes) });
    },
    saveMap: async (name: string, bytes: Uint8Array) => {
      await native.writeInstallFile({ kind: "map", name, data: toBase64(bytes) });
    },
    // The map list's right-click menu (assets/mapFiles.ts): the folder opens in Android's Files app.
    // A replay has a Delete alone — it is in the app's private storage, which no Files app shows.
    mapFiles: {
      reveal: (path: string) => native.revealMap({ path }),
      remove: (path: string) => native.deleteMap({ path }),
    },
    // A phone hears no LAN beacon (electron/beacon.mjs is a Node UDP socket): no machines found.
    servers: async () => [],
    onServers: () => () => {},
    exit: () => void App.exitApp(),
    update: {
      state: () => native.updateState(),
      download: () => native.downloadUpdate(),
      install: () => native.installUpdate(),
      onChange: (fn: (state: UpdateState) => void) => {
        wireUpdates();
        updateListeners.add(fn);
        return () => updateListeners.delete(fn);
      },
    },
    matchLog,
    replays,
    saves,
    mapData,
  };

  // The BACK button is Escape: it closes a panel, cancels an armed order, skips a cinematic —
  // what the key in the same corner of a keyboard does. Dispatched at the focused element, as
  // the gamepad's keys are (ui/gamepad.ts `tapKey`).
  void App.addListener("backButton", () => {
    const target = document.activeElement ?? document.body;
    const init = { key: "Escape", code: "Escape", bubbles: true, cancelable: true, composed: true };
    target.dispatchEvent(new KeyboardEvent("keydown", init));
    target.dispatchEvent(new KeyboardEvent("keyup", init));
  });

  // Ask GitHub once the page is up, as the desktop shell does a little after launch.
  setTimeout(() => void native.checkUpdate().catch(() => {}), 3000);
}

install();
