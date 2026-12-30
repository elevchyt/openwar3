// A switched-on mod's files, as the desktop shell lists and serves them (electron/modStore.mjs):
// which there are, and the two ways to read one. Laid over the install by vfs/mods.ts.

import { syncBytes, syncRangeFile, type LazyBytes } from "../assets/syncRange";

/** One mod, in a form another thread can open for itself (rules/rulesThread.ts). */
export interface ModShare {
  id: string;
  title: string;
  /** Its files, as the disk spells them, `/` between folders. */
  paths: string[];
  /** The MPQs among them, which are read for the files in them. */
  archives: Array<{ path: string; size: number }>;
  /** It is a whole GAME, played by choosing it on the main menu (mods/games.ts). */
  game: boolean;
  /** A file's address, but for its path. */
  url: string;
}

export interface ModFiles extends ModShare {
  read(path: string): Promise<Uint8Array>;
  /** Null when it cannot be read: deleted from the panel since the game started, say. */
  readSync(path: string): Uint8Array | null;
  /** One of `archives`, read as it is asked for: a whole game is a quarter of a gigabyte. */
  open(archive: { path: string; size: number }): LazyBytes;
}

export function openMod(mod: ModShare): ModFiles {
  const url = (path: string): string => mod.url + encodeURIComponent(path);
  return {
    ...mod,
    async read(path) {
      const res = await fetch(url(path));
      if (!res.ok) throw new Error(`${mod.title}: ${path}: ${res.status}`);
      return new Uint8Array(await res.arrayBuffer());
    },
    // Read as it is asked for: a texture mod is most of a gigabyte, and a match wants a few files of it.
    readSync: (path) => {
      try {
        return syncBytes(url(path));
      } catch {
        return null;
      }
    },
    open: ({ path, size }) => syncRangeFile(size, (a, b) => `${url(path)}&range=${a}-${b}`),
  };
}

/** The mods the game that is running was started with, highest priority first. */
let started: string[] = [];
export const startedMods = (): readonly string[] => started;
export const setStartedMods = (mods: readonly ModShare[]): void => { started = mods.map((m) => m.id); };
