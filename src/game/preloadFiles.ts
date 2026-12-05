// THE PRELOAD FILES' DISK — where a map's "-save / -load" codes are kept (issue #448), the
// engine half of src/jass/natives/preload.ts.
//
// WHERE. The game writes them under `Documents\Warcraft III\CustomMapData\`, at whatever path the
// map names below it (`Save\MyRPG\Hero1.pld`). Ours is `CustomMapData/` in OpenWar3's data folder
// (electron/dataDir.mjs, electron/mapDataStore.mjs), the dev server's `.mapdata/`, and on the web
// the page's IndexedDB (game/mapDataSink.ts). The folder is SHARED by every map, as the game's is,
// and not one folder per map: a map's next version keeps writing the same path so its players'
// codes carry over, and a series of maps reads each other's — both of which a per-map folder
// would silently break. What is sandboxed is the folder itself: `mapDataPath` takes a map's path
// apart and refuses anything that could leave it (`..`, a drive letter, a device name, a control
// character), and the shell checks the resolved path again rather than trusting the page.
//
// WHEN. `Preloader` is synchronous and every one of these stores is not, so the whole folder is
// read into memory before the map's script first runs (MapViewerScene.preparePreloadFiles), and a
// write goes into that copy at once and out to the store behind it. On top of the copy sits the
// game's own rule (Hive "Game & Editor — Facts Megathread" fact 63, measured on Reforged 3.0.x):
// a path is read from "disk" ONCE per game, and every later `Preloader` of it runs what that first
// read found — even after the map rewrote the file. A write that lands BEFORE the first read is
// what that read finds, as it would be on the game's disk.
//
// REPLAYS. A read is an INPUT to the match: the file is not part of the map, and the player's
// copy will have changed by the time the replay is watched — not least because the match itself
// wrote it. So the first read of each path is recorded (`ReplayEvent` "file", with the text it
// found) and a replay answers from that record, never from the disk (`PreloadDisk.forReplay`).
// The game, for its part, rewrites the files when a single-player replay runs the map again
// (fact 65); that is deliberately NOT done here — a replay of last week's match would write last
// week's codes over this week's, and the player would lose the progress the codes are for.
//
// LAN. Each client of the game reads its own disk. Here the script runs once, on the authority
// (docs/multiplayer.md), so the files are the authority's: a host's pass for another seat's screen
// reads nothing and writes nothing (natives/preload.ts `ownMachine`), and a save made by any other
// player of a LAN game is not kept. Fetching a client's file on demand cannot be done inside a
// synchronous native, and copying every client's folder to the host would hand the host files
// that are nobody else's business; the gap is stated rather than papered over.

/** Windows device names, which are not files whatever extension follows them. */
const DEVICES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
/** The most one file may hold, in bytes. Ours: a code is a few hundred bytes, and a map that
 *  writes a whole log in Preload lines still fits many times over. */
export const MAP_DATA_MAX_FILE = 4 * 1024 * 1024;
/** The most one game may write in all, in bytes — so a map stuck saving in a loop cannot fill the
 *  player's disk. Ours, and the same budget the shell reads the folder back in. */
export const MAP_DATA_MAX_GAME = 64 * 1024 * 1024;

/**
 * A map's path as the store keeps it — components joined by `/` — or null when it is refused.
 * Both slashes separate; leading ones, empty components and `.` are dropped (still inside the
 * folder); a `..`, a `:` (a drive letter or an alternate stream), a character no Windows file
 * system takes, a control character, a device name or a component ending in a dot or a space
 * (which Windows quietly trims into ANOTHER name) refuses the whole path.
 */
export function mapDataPath(raw: string): string | null {
  const parts: string[] = [];
  for (const part of String(raw ?? "").split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    if (part === ".." || /[<>:"|?*\u0000-\u001f]/.test(part) || DEVICES.test(part) || /[. ]$/.test(part)) return null;
    parts.push(part);
  }
  if (parts.length === 0 || parts.length > 32) return null;
  const path = parts.join("/");
  return path.length <= 240 ? path : null;
}

/** The key a path is looked up by: the game's disk is a Windows one, so case does not matter. */
export const mapDataKey = (path: string): string => path.toLowerCase();

/** Where a write goes once it is in memory — the store behind the copy. */
export interface MapDataBackend {
  write(path: string, bytes: Uint8Array): Promise<boolean>;
}

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder();

/** Bytes as the text a preload file is read as: UTF-8, a byte-order mark dropped. */
export function mapDataText(bytes: Uint8Array): string {
  const text = fromUtf8.decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** One game's view of the folder — see the header. */
export class PreloadDisk {
  /** The folder as it stands: what was read before the game, plus what the game has written. */
  private readonly files = new Map<string, string>();
  /** What `Preloader` found for each path the FIRST time it asked this game (null: no file). */
  private readonly readThisGame = new Map<string, string | null>();
  /** A replay's disk (forReplay): reads answer from the record alone. */
  private replay = false;
  /** Bytes this game has written (MAP_DATA_MAX_GAME). */
  private written = 0;

  /**
   * @param files      the folder, read before the game (path → text)
   * @param backend    where writes go; null writes nothing outside this copy (a replay)
   * @param onFirstRead told the first time each path is read, with what was found — the replay
   *                   recorder's tap
   */
  constructor(
    files: Iterable<[string, string]>,
    private readonly backend: MapDataBackend | null,
    private readonly onFirstRead: ((path: string, text: string | null) => void) | null = null,
  ) {
    for (const [path, text] of files) {
      const p = mapDataPath(path);
      if (p) this.files.set(mapDataKey(p), text);
    }
  }

  /** A replay's disk: exactly what the recorded match read, and nothing it writes leaves it. */
  static forReplay(reads: Iterable<{ path: string; text: string | null }>): PreloadDisk {
    const disk = new PreloadDisk([], null);
    for (const r of reads) {
      const p = mapDataPath(r.path);
      if (p && !disk.readThisGame.has(mapDataKey(p))) disk.readThisGame.set(mapDataKey(p), r.text);
    }
    disk.replay = true;
    return disk;
  }

  /** `Preloader`: the text of `path` as this game first found it, or null. */
  read(raw: string): string | null {
    const p = mapDataPath(raw);
    if (!p) return null;
    const key = mapDataKey(p);
    const seen = this.readThisGame.get(key);
    if (seen !== undefined) return seen;
    // A replay knows every path its match read; one it does not know, that match never found.
    const text = this.replay ? null : (this.files.get(key) ?? null);
    this.readThisGame.set(key, text);
    this.onFirstRead?.(p, text);
    return text;
  }

  /** `PreloadGenEnd`: keep `text` at `path`, here at once and in the store behind. False when the
   *  path is refused, the text is over MAP_DATA_MAX_FILE, or the game is past MAP_DATA_MAX_GAME. */
  write(raw: string, text: string): boolean {
    const p = mapDataPath(raw);
    if (!p) return false;
    const bytes = utf8.encode(text);
    if (bytes.length > MAP_DATA_MAX_FILE || this.written + bytes.length > MAP_DATA_MAX_GAME) return false;
    this.written += bytes.length;
    this.files.set(mapDataKey(p), text);
    if (this.backend) {
      void this.backend.write(p, bytes).catch((err) => console.warn(`[preload] could not write ${p}:`, err));
    }
    return true;
  }
}
