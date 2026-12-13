// Where REPLAY files go (issue #158, game/replay.ts) — the one browser-only piece, kept apart
// from the format as matchLogSink.ts is from the match log. Two doors, one store
// (electron/replayStore.mjs): the desktop shell's `replays/` in the data folder, and under `pnpm dev`
// the repo's own `.replays/`. A plain web build has no disk, and keeps its replays in the page's
// own IndexedDB instead (`browserReplays`), by the same rules — as saved games already did
// (game/save/saveSink.ts). It used to record nothing at all: View Replay was an empty list and
// the score screen had no Save Replay button, on the one build a visitor without the desktop app
// plays.

import { REPLAY_EXT } from "./replay";

export interface ReplayFileInfo {
  name: string;
  size: number;
  /** Last written, ms since the epoch. */
  mtime: number;
}

export interface ReplaySink {
  /** Write the match that just ended as `LastReplay` — and, given a name, keep it in
   *  `Autosaved/` under that name as well (Options → "Automatically Save Replays"). */
  saveLast(bytes: Uint8Array, keep?: string): Promise<void>;
  /** Keep the last replay under a name; resolves to the name it was kept as, or null. */
  keepLast(name: string): Promise<string | null>;
  /** Keep a replay that came from the collection (ui/replayBrowser.ts) under a name — never
   *  over one already there. Resolves to the name it was kept as, or null. Absent on a desktop
   *  shell older than the dialog. */
  add?(name: string, bytes: Uint8Array): Promise<string | null>;
  /** Every replay in the folder, newest first. */
  list(): Promise<ReplayFileInfo[]>;
  /** One replay's bytes, or null. */
  read(name: string): Promise<Uint8Array | null>;
  /** Delete one replay; true when it is gone. */
  remove(name: string): Promise<boolean>;
  /** Open the replay's folder in the system's file manager. Absent where there is no folder to
   *  open: a web page's IndexedDB, and the Android app's private storage. */
  reveal?(name: string): Promise<void>;
  /**
   * ANOTHER VERSION's replay (docs/replays.md "Versions", electron/replayBundles.mjs) — the
   * desktop app only. `bundleInfo`: did that version publish replay files, and how big are they
   * (`usable` false: this app is too old to open them). `watchVersion`: download them and watch
   * the replay in that version, in a window of its own, with `options` handed to it.
   */
  bundleInfo?(version: string): Promise<{ size: number; usable: boolean } | null>;
  watchVersion?(request: WatchVersionRequest, onProgress: (p: { received: number; total: number }) => void): Promise<void>;
}

/** What the replay window is opened with. `mapPath` is the map's path in THIS install, as the
 *  running build resolved it: the window's page is the RECORDING version's and resolves a map
 *  only the way that version did, so the shell writes this into the header it is handed — a
 *  0.3.84 replay names its map by its display name, which 0.3.84 itself could not find. */
export interface WatchVersionRequest {
  name: string;
  version: string;
  options: Record<string, string>;
  mapPath?: string;
}

interface NativeReplays {
  saveLast(bytes: Uint8Array, keep?: string): Promise<unknown>;
  keepLast(name: string): Promise<string | null>;
  add?(name: string, bytes: Uint8Array): Promise<string | null>;
  list(): Promise<ReplayFileInfo[]>;
  read(name: string): Promise<Uint8Array | null>;
  remove(name: string): Promise<boolean>;
  reveal?(name: string): Promise<void>;
  bundleInfo?(version: string): Promise<{ size: number; usable: boolean } | null>;
  watchVersion?(request: WatchVersionRequest, onProgress: (p: { received: number; total: number }) => void): Promise<unknown>;
}

/** The sink this build has: the desktop shell's, the dev server's, or the page's own. Null only
 *  where the page has no IndexedDB either (a locked-down or very old browser). */
export function replaySink(): ReplaySink | null {
  const native = (window as unknown as { ow3native?: { replays?: NativeReplays } }).ow3native?.replays;
  if (native) {
    return {
      saveLast: async (bytes, keep) => void (await native.saveLast(bytes, keep)),
      keepLast: (name) => native.keepLast(name),
      list: () => native.list(),
      read: async (name) => {
        const b = await native.read(name);
        return b ? new Uint8Array(b) : null;
      },
      remove: (name) => native.remove(name),
      ...(native.reveal ? { reveal: (name: string) => native.reveal!(name) } : {}),
      ...(native.add ? { add: (name: string, bytes: Uint8Array) => native.add!(name, bytes) } : {}),
      ...(native.bundleInfo && native.watchVersion ? {
        bundleInfo: (version: string) => native.bundleInfo!(version),
        watchVersion: async (request, onProgress) => void (await native.watchVersion!(request, onProgress)),
      } : {}),
    };
  }
  if (import.meta.env.DEV) {
    return {
      saveLast: async (bytes, keep) => {
        const r = await fetch(`/replays/last${keep ? `?keep=${encodeURIComponent(keep)}` : ""}`, { method: "POST", body: bytes as BodyInit });
        if (!r.ok) throw new Error(`dev server refused the replay (${r.status})`);
      },
      keepLast: async (name) => {
        const r = await fetch(`/replays/keep?name=${encodeURIComponent(name)}`, { method: "POST" });
        return r.ok ? ((await r.json()) as { name: string | null }).name : null;
      },
      add: async (name, bytes) => {
        const r = await fetch(`/replays/add?name=${encodeURIComponent(name)}`, { method: "POST", body: bytes as BodyInit });
        return r.ok ? ((await r.json()) as { name: string | null }).name : null;
      },
      list: async () => {
        const r = await fetch("/replays/list");
        return r.ok ? ((await r.json()) as ReplayFileInfo[]) : [];
      },
      read: async (name) => {
        const r = await fetch(`/replays/file?name=${encodeURIComponent(name)}`);
        return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
      },
      remove: async (name) => {
        const r = await fetch(`/replays/delete?name=${encodeURIComponent(name)}`, { method: "POST" });
        return r.ok && ((await r.json()) as { ok: boolean }).ok;
      },
      reveal: async (name) => {
        const r = await fetch(`/replays/reveal?name=${encodeURIComponent(name)}`, { method: "POST" });
        if (!r.ok) throw new Error((await r.text()) || `The dev server refused (${r.status}).`);
      },
    };
  }
  return (browser ??= typeof indexedDB === "undefined" ? null : browserReplays());
}
let browser: ReplaySink | null | undefined;

/** `LastReplay.o3r`, overwritten by every match that records — WC3's own `LastReplay.w3g`. */
export const LAST_REPLAY = "LastReplay" + REPLAY_EXT;
/** The game's own `replay/autosaved` folder (GlobalStrings AUTOSAVE_REPLAY_INFO). */
const AUTOSAVED = "Autosaved";

/** A file name a replay may be kept under: its last path component, with characters no file
 *  system minds, ending in the replay extension; null when nothing usable is left. The same
 *  reduction electron/replayStore.mjs `safeReplayName` makes, so a name means one file on
 *  every build. */
export function safeReplayName(name: string): string | null {
  let base = (String(name ?? "").replace(/\\/g, "/").split("/").pop() ?? "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim();
  if (!base.toLowerCase().endsWith(REPLAY_EXT)) base += REPLAY_EXT;
  if (base === REPLAY_EXT || base.startsWith(".")) return null;
  return base.slice(0, 120);
}

/** A name the page sent, as a key: a file in the folder or in its one subfolder (`Autosaved/`). */
function keyOf(name: string): string | null {
  const raw = String(name ?? "");
  const sub = raw.startsWith(AUTOSAVED + "/");
  const safe = safeReplayName(sub ? raw.slice(AUTOSAVED.length + 1) : raw);
  return safe ? (sub ? `${AUTOSAVED}/${safe}` : safe) : null;
}

/**
 * A web build's replays: IndexedDB, one object store keyed by the name the desktop shell would
 * give the FILE (`Autosaved/<name>.o3r` for an autosave), so the View Replay list, Save Replay
 * and the collection's Keep read alike on every build. The rules are replayStore.mjs's: every
 * recorded match overwrites `LastReplay`, a kept one is a copy under a name, `add` never
 * overwrites (" (2)", " (3)"…), and nothing is ever swept.
 */
export function browserReplays(): ReplaySink {
  const DB = "openwar3-replays";
  const STORE = "replays";
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const run = async <T>(mode: IDBTransactionMode, body: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = body(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  };
  type Row = { bytes: Uint8Array; mtime: number };
  const put = (key: string, bytes: Uint8Array) => run("readwrite", (s) => s.put({ bytes, mtime: Date.now() } satisfies Row, key));
  const get = async (key: string) => (await run("readonly", (s) => s.get(key))) as Row | undefined;
  const has = async (key: string) => (await run("readonly", (s) => s.count(key))) > 0;
  return {
    saveLast: async (bytes, keep) => {
      await put(LAST_REPLAY, bytes);
      const name = keep ? safeReplayName(keep) : null;
      if (name) await put(`${AUTOSAVED}/${name}`, bytes);
    },
    keepLast: async (name) => {
      const safe = safeReplayName(name);
      const last = await get(LAST_REPLAY);
      if (!safe || !last) return null;
      await put(safe, last.bytes);
      return safe;
    },
    add: async (name, bytes) => {
      const safe = safeReplayName(name);
      if (!safe || safe === LAST_REPLAY) return null;
      const stem = safe.slice(0, -REPLAY_EXT.length);
      let kept = safe;
      for (let n = 2; await has(kept); n++) kept = `${stem} (${n})${REPLAY_EXT}`;
      await put(kept, bytes);
      return kept;
    },
    list: async () => {
      const keys = (await run("readonly", (s) => s.getAllKeys())) as string[];
      const rows = (await run("readonly", (s) => s.getAll())) as Row[];
      return keys.map((name, i) => ({ name, size: rows[i].bytes.length, mtime: rows[i].mtime })).sort((a, b) => b.mtime - a.mtime);
    },
    read: async (name) => {
      const key = keyOf(name);
      return key ? ((await get(key))?.bytes ?? null) : null;
    },
    remove: async (name) => {
      const key = keyOf(name);
      if (!key) return false;
      await run("readwrite", (s) => s.delete(key));
      return true;
    },
  };
}
