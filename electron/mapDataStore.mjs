// The PRELOAD FILES folder's one reader and writer (issue #448, src/game/preloadFiles.ts,
// src/jass/natives/preload.ts) — `CustomMapData/` in the data folder, the game's own name for the
// folder it keeps them in (`Documents\Warcraft III\CustomMapData\`). Used by the desktop shell and
// by the dev server (the repo's `.mapdata/`), so the rules live in one place, as
// electron/saveStore.mjs does for saved games.
//
// The rules:
//   · a map names a PATH below the folder (`Save\MyRPG\Hero1.pld`), and it is taken apart here
//     again whatever the page already did (`safeMapDataPath`, the same rules as the page's
//     `mapDataPath`): a `..`, a drive letter or stream (`:`), a device name, a control character
//     or a component Windows would trim into another name refuses the write; the resolved path
//     must still be inside the folder;
//   · nothing is ever deleted — the game offers no way to (Hive "Facts Megathread" fact 63);
//   · a file is written beside and then moved over, so a crash mid-write never leaves half a code
//     where a good one was;
//   · `all()` reads the folder for a game to start from, within a size budget, and never follows
//     a link out of it.

import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/** The most one file may hold (src/game/preloadFiles.ts MAP_DATA_MAX_FILE). */
export const MAP_DATA_MAX_FILE = 4 * 1024 * 1024;
/** What `all()` reads at most — files, and bytes. Ours: a folder of codes is a few kilobytes. */
const MAX_FILES = 4096;
const MAX_TOTAL = 64 * 1024 * 1024;

const DEVICES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** A path under the folder as components joined by `/`, or null when it is refused. Must agree
 *  with `mapDataPath` in src/game/preloadFiles.ts. */
export function safeMapDataPath(raw) {
  const parts = [];
  for (const part of String(raw ?? "").split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || DEVICES.test(part) || /[. ]$/.test(part)) return null;
    parts.push(part);
  }
  if (parts.length === 0 || parts.length > 32) return null;
  const path = parts.join("/");
  return path.length <= 240 ? path : null;
}

export function createMapDataStore(dir, opts = {}) {
  const warn = opts.warn ?? (() => {});
  const root = resolve(dir);
  /** The file a path names, or null — checked against the folder AFTER resolving. Each component
   *  takes the spelling already on disk when one differs only in case: the game's disk is a
   *  Windows one, where `Save\Hero.pld` and `save\hero.pld` are one file, and on a disk that
   *  minds case they would otherwise be two, of which a game reads one at random. */
  const fileOf = (raw) => {
    const path = safeMapDataPath(raw);
    if (!path) return null;
    let at = root;
    for (const part of path.split("/")) {
      let name = part;
      try {
        const names = readdirSync(at);
        const lower = part.toLowerCase();
        if (!names.includes(part)) name = names.find((n) => n.toLowerCase() === lower) ?? part;
      } catch {
        /* the folder does not exist yet: the map's spelling makes it */
      }
      at = join(at, name);
    }
    const file = resolve(at);
    return file.startsWith(root + sep) ? file : null;
  };
  return {
    dir: root,
    /** Write one file. True when it is on disk. */
    write(path, bytes) {
      const file = fileOf(path);
      if (!file || !bytes || bytes.length > MAP_DATA_MAX_FILE) return false;
      try {
        mkdirSync(resolve(file, ".."), { recursive: true });
        const tmp = file + ".part";
        writeFileSync(tmp, bytes);
        renameSync(tmp, file);
        return true;
      } catch (err) {
        warn(`cannot write ${path}: ${err}`);
        return false;
      }
    },
    /** Every file in the folder, `{ path, bytes }`, path relative and `/`-separated. Links are not
     *  followed, a `.part` left by a crash is skipped, and reading stops at the budget. */
    all() {
      const out = [];
      let total = 0;
      const walk = (folder, depth) => {
        if (depth > 32 || out.length >= MAX_FILES) return;
        let entries = [];
        try {
          entries = readdirSync(folder, { withFileTypes: true });
        } catch {
          return; // no folder yet: nothing has been saved
        }
        for (const e of entries) {
          if (out.length >= MAX_FILES || total >= MAX_TOTAL) return;
          const full = join(folder, e.name);
          if (e.isDirectory()) walk(full, depth + 1);
          else if (e.isFile() && !e.name.endsWith(".part")) {
            try {
              const size = lstatSync(full).size;
              if (size > MAP_DATA_MAX_FILE || total + size > MAX_TOTAL) continue;
              const path = relative(root, full).split(sep).join("/");
              if (!safeMapDataPath(path)) continue;
              out.push({ path, bytes: readFileSync(full) });
              total += size;
            } catch {
              /* gone between the listing and the read */
            }
          }
        }
      };
      walk(root, 0);
      return out;
    },
  };
}
