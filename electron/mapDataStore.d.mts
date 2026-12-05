// Types for electron/mapDataStore.mjs, which the dev server imports too (tools/vite-plugin-mapdata.ts).

export const MAP_DATA_MAX_FILE: number;

export function safeMapDataPath(raw: unknown): string | null;

export interface MapDataStore {
  readonly dir: string;
  /** Write one preload file under the folder; true when it is on disk. */
  write(path: string, bytes: Uint8Array): boolean;
  /** Every file in the folder, path relative and `/`-separated. */
  all(): Array<{ path: string; bytes: Uint8Array }>;
}

export function createMapDataStore(dir: string, opts?: { warn?: (msg: string) => void }): MapDataStore;
