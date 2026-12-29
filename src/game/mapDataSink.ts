// Where PRELOAD FILES are kept (issue #448, game/preloadFiles.ts) — the one browser-only piece,
// as save/saveSink.ts is for saved games. Three doors onto one folder layout: the desktop shell's
// `CustomMapData/` in the data folder (electron/mapDataStore.mjs), under `pnpm dev` the repo's own
// `.mapdata/` (tools/vite-plugin-mapdata.ts, the same store), and on a plain web build the page's
// IndexedDB — a code the player saved is something they expect to find next time, so a build with
// no folder still needs somewhere to keep it.
//
// The page names a PATH under the folder, never a folder: every door runs it through
// `mapDataPath` again (the shell its own copy of the rules), so nothing here can reach outside.

import { mapDataKey, mapDataPath, type MapDataBackend } from "./preloadFiles";

export interface MapDataFile {
  path: string;
  bytes: Uint8Array;
}

export interface MapDataSink extends MapDataBackend {
  /** Every file in the folder — read once, before a game's script runs. */
  all(): Promise<MapDataFile[]>;
}

interface NativeMapData {
  all(): Promise<Array<{ path: string; bytes: Uint8Array }>>;
  write(path: string, bytes: Uint8Array): Promise<boolean>;
}

let cached: MapDataSink | undefined;

/** The rules thread's: the page's folder, read before the match and written through the page. */
export function setMapDataSink(sink: MapDataSink): void {
  cached = sink;
}

/** The folder this build has: the desktop shell's, the dev server's, or the page's own. */
export function mapDataSink(): MapDataSink {
  if (cached) return cached;
  const native = (window as unknown as { ow3native?: { mapData?: NativeMapData } }).ow3native?.mapData;
  if (native) {
    return (cached = {
      all: async () => (await native.all()).map((f) => ({ path: f.path, bytes: new Uint8Array(f.bytes) })),
      write: (path, bytes) => native.write(path, bytes),
    });
  }
  if (import.meta.env.DEV) {
    return (cached = {
      all: async () => {
        const r = await fetch("/mapdata/all");
        if (!r.ok) return [];
        const rows = (await r.json()) as Array<{ path: string; b64: string }>;
        return rows.map((f) => ({ path: f.path, bytes: Uint8Array.from(atob(f.b64), (ch) => ch.charCodeAt(0)) }));
      },
      write: async (path, bytes) => {
        const r = await fetch(`/mapdata/write?path=${encodeURIComponent(path)}`, { method: "POST", body: bytes as BodyInit });
        return r.ok && ((await r.json()) as { ok: boolean }).ok;
      },
    });
  }
  return (cached = browserMapData());
}

/** A web build's folder: IndexedDB, one object store keyed by the path's case-folded form (the
 *  game's disk is a Windows one), holding the path as the map spelled it. */
function browserMapData(): MapDataSink {
  const DB = "openwar3-mapdata";
  const STORE = "files";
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
  type Row = { path: string; bytes: Uint8Array; mtime: number };
  return {
    all: async () => ((await run("readonly", (s) => s.getAll())) as Row[]).map((r) => ({ path: r.path, bytes: r.bytes })),
    write: async (raw, bytes) => {
      const path = mapDataPath(raw);
      if (!path) return false;
      await run("readwrite", (s) => s.put({ path, bytes, mtime: Date.now() } satisfies Row, mapDataKey(path)));
      return true;
    },
  };
}
