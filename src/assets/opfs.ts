import { fileReader, type CascFiles } from "../vfs/casc";
import type { CustomKeysWriter } from "../data/customKeys";
import { DOWNLOAD_FOLDER, type MapWriter } from "./downloadedMaps";
import type { MapFileOps } from "./mapFiles";
import type { ModShare } from "../mods/files";
import { decodeGameText } from "../vfs/gameText";

// Asset import + persistence (plan §1.2). Import once → read the user's own WC3
// install client-side → cache in OPFS later. Copyrighted bytes never touch a
// server (plan §0). Phase 1 delivers the picker + the MPQ files it yields; the
// OPFS copy that avoids re-picking each session lands alongside it next.

/**
 * Files from a picked install:
 *   • the top-level MPQ archives, keyed by LOWERCASED base name — "war3.mpq", "war3x.mpq"
 *   • every map under `Maps\`, keyed by its relative path AS WRITTEN —
 *     "Maps\\FrozenThrone\\(2)EchoIsles.w3x"
 *
 * The maps are here because the Custom Game screen lists them (issue #61): WC3's melee maps
 * live on DISK under `Maps\`, not inside the archives (the MPQs carry only the campaign
 * ones), so a list built from the VFS alone would come up empty. Their keys keep their case
 * because those keys are shown to the player — an archive's name never is.
 */
export type InstallFiles = Map<string, File>;

/** Prefix of a map entry's key in InstallFiles (matched case-insensitively). */
export const MAPS_PREFIX = "Maps\\";

const isMap = (name: string): boolean => /\.(w3m|w3x)$/i.test(name);
const isUnderMaps = (key: string): boolean => key.toLowerCase().startsWith(MAPS_PREFIX.toLowerCase());
/** …and the custom campaigns beside them: `Campaigns\*.w3n` (data/customCampaigns.ts), carried in
 *  the same list under that prefix and split off again by the Custom Campaign screen's caller. */
const isCampaignEntry = (key: string): boolean => /^campaigns\\[^\\]+\.w3n$/i.test(key);

/** The maps in a picked install, as `path → File` (path with WC3's `\` separators). */
export function installMaps(files: InstallFiles): Map<string, File> {
  const maps = new Map<string, File>();
  for (const [key, file] of files) if (isUnderMaps(key) || isCampaignEntry(key)) maps.set(key, file);
  return maps;
}

/**
 * The copy of the game an older build's "Download game files" unpacked into this origin's private
 * storage (OPFS folder `Warcraft III`), or null if there is none or only a partial one. That
 * button is gone and nothing writes here any more, but a player who already has a copy keeps
 * playing it: it is mounted without asking, as the desktop app's remembered folder is. The
 * marker file is written last, so a download that died halfway has none and is not read.
 */
export async function storedInstall(): Promise<PickedInstall | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("Warcraft III");
    await root.getFileHandle(".ow3-download.json");
    return readInstallDir(root as unknown as DirHandle);
  } catch {
    return null;
  }
}

/** Ask the browser to keep the OPFS cache from being evicted under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  if (!navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

// The File System Access API has spotty lib typings, so declare the slice we use.
interface DirEntry {
  kind: "file" | "directory";
  name: string;
  getFile(): Promise<File>;
  values(): AsyncIterableIterator<DirEntry>;
}
export interface DirHandle {
  name: string;
  values(): AsyncIterableIterator<DirEntry>;
  /** The write half, used only by `customKeysWriter` and `mapWriter`. */
  getFileHandle?(name: string, opts: { create: boolean }): Promise<{ createWritable(): Promise<WritableFile> }>;
  getDirectoryHandle?(name: string, opts: { create: boolean }): Promise<DirHandle>;
  /** Delete a file of this folder — `mapWriter`'s `remove`. */
  removeEntry?(name: string): Promise<void>;
  queryPermission?(opts: { mode: "readwrite" }): Promise<"granted" | "denied" | "prompt">;
  requestPermission?(opts: { mode: "readwrite" }): Promise<"granted" | "denied" | "prompt">;
}
interface WritableFile {
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/**
 * The picker's way of saving a CustomKeys.txt (issue #156): back into the folder it was read
 * from, under the name it had there — or `CustomKeys.txt` beside the exe when there was none,
 * which is the spelling `CustomKeyInfo.txt` names first.
 *
 * The pick was READ access. Writing asks the browser for more, and that prompt has to come out of
 * a user gesture — which the editor's Save click is. A player who refuses gets an error back, and
 * the editor reports it rather than pretending the keys were saved.
 */
function customKeysWriter(dir: DirHandle, name: string): CustomKeysWriter | undefined {
  if (!dir.getFileHandle) return undefined;
  return async (bytes) => {
    const allowed = (await dir.requestPermission?.({ mode: "readwrite" })) ?? "granted";
    if (allowed !== "granted") throw new Error("Permission to write to the Warcraft III folder was refused.");
    const file = await dir.getFileHandle!(name, { create: true });
    const out = await file.createWritable();
    await out.write(bytes);
    await out.close();
  };
}

/**
 * The picker's way of keeping a map a LAN game handed us (assets/downloadedMaps.ts): into
 * `Maps\Download\` of the folder it was read from, each folder made if it is not there and found
 * under whatever case it already has if it is.
 *
 * `ask` is the permission prompt, split out because it must run inside the Join click — the write
 * itself comes seconds later, when the download ends and the gesture is long spent. A handle with no
 * permission API to ask (an older build's copy in OPFS, `storedInstall`) answers granted.
 */
function mapWriter(root: DirHandle): { write: MapWriter; ask: () => Promise<boolean>; remove: MapFileOps["remove"] } | undefined {
  if (!root.getDirectoryHandle) return undefined;
  const ask = async (): Promise<boolean> => {
    if ((await root.queryPermission?.({ mode: "readwrite" })) === "granted") return true;
    return ((await root.requestPermission?.({ mode: "readwrite" })) ?? "granted") === "granted";
  };
  const child = async (dir: DirHandle, name: string): Promise<DirHandle> => {
    for await (const entry of dir.values()) {
      if (entry.kind === "directory" && entry.name.toLowerCase() === name.toLowerCase()) {
        return dir.getDirectoryHandle!(entry.name, { create: false });
      }
    }
    return dir.getDirectoryHandle!(name, { create: true });
  };
  const write: MapWriter = async (name, bytes) => {
    if (!(await ask())) throw new Error("Permission to write to the Warcraft III folder was refused.");
    const folder = await child(await child(root, "Maps"), DOWNLOAD_FOLDER);
    const file = await folder.getFileHandle!(name, { create: true });
    const out = await file.createWritable();
    await out.write(bytes);
    await out.close();
  };
  // The map list's Delete (assets/mapFiles.ts). Its Yes is the click the permission prompt needs.
  const remove = async (path: string): Promise<void> => {
    if (!(await ask())) throw new Error("Permission to write to the Warcraft III folder was refused.");
    const parts = path.split("\\");
    const name = parts.pop()!;
    try {
      let dir = root;
      for (const part of parts) dir = await dir.getDirectoryHandle!(part, { create: false });
      await dir.removeEntry!(name);
    } catch (err) {
      if ((err as DOMException).name !== "NotFoundError") throw err; // already gone is gone
    }
  };
  return { write, ask, remove };
}

const isMpq = (name: string): boolean => name.toLowerCase().endsWith(".mpq");

/**
 * A picked install, whichever storage it uses (issue #102).
 *
 * `files` is the same as it always was — the MPQ archives of an MPQ-era install, plus the maps
 * on disk, which BOTH eras keep in a plain `Maps\` folder. `casc` is filled in instead of the
 * archives when the folder is 1.30+: `.build.info` beside the exe and the `Data\` content
 * store. The two never coexist, and the loader mounts whichever it was handed.
 */
export interface PickedInstall {
  files: InstallFiles;
  casc: CascFiles | null;
  /**
   * The text of the folder's own `CustomKeys.txt`, or null when it has none (issue #142).
   *
   * A loose file beside the exe rather than an archive entry, which is why it rides here
   * instead of arriving through the VFS like everything else the game reads. It is the player's
   * to write — `CustomKeyInfo.txt` ships next to it saying how, and `CustomKeysSample.txt` is
   * the whole default set ready to edit — and it is read only when Options → Gameplay →
   * "Hotkeys:" is on Custom. See src/data/customKeys.ts.
   */
  customKeys: string | null;
  /**
   * Write a `CustomKeys.txt` back into the folder (issue #156, the hotkey editor's Save), or
   * absent when this pick cannot — see `CustomKeysWriter` in src/data/customKeys.ts.
   */
  saveCustomKeys?: CustomKeysWriter;
  /** Keep a map a LAN game handed us in `Maps\Download\` (assets/downloadedMaps.ts), or absent
   *  when this pick cannot write. */
  saveMap?: MapWriter;
  /** Ask for the write access `saveMap` needs while a click is in hand — the browser's picker
   *  only; every other door can write without asking. */
  askMapWrite?: () => Promise<boolean>;
  /** The mods that are switched on, highest priority first (src/vfs/mods.ts). The desktop app's. */
  mods?: ModShare[];
  /** What the map list's right-click menu may do with a map's file (assets/mapFiles.ts). */
  mapFiles?: MapFileOps;
}

/**
 * Where a `CustomKeys.txt` may sit inside the picked folder, in the order the two are tried.
 *
 * Blizzard's own `CustomKeyInfo.txt` names BOTH and does it in two consecutive paragraphs: the
 * first says the 1.30 user-data path, "Warcraft III user data under CustomKeyBindings", and the
 * next says "once a customization file has been created in the installed folder". The real
 * user-data folder is `Documents\Warcraft III\CustomKeyBindings\`, which is outside the
 * install and therefore outside everything a folder pick can see — so what is honoured here is
 * the installed-folder spelling, plus the same `CustomKeyBindings\` sub-folder in case the
 * player kept that shape when they moved the file where the game could be pointed at it.
 */
const CUSTOM_KEYS_PATHS = ["customkeys.txt", "customkeybindings\\customkeys.txt"];

/** One of those files as TEXT, in the game's own encoding: UTF-8, or windows-1252 when a player's
 *  editor saved it as ANSI (vfs/gameText.ts) — `File.text()` would turn that one's first accented
 *  character into a replacement char and put it on a command button. */
const readGameText = async (file: File): Promise<string> => decodeGameText(await file.arrayBuffer());

/** `.build.info` is the marker of a CASC install; an MPQ-era folder has no such file. */
const BUILD_INFO = ".build.info";
const isIdx = (name: string): boolean => /^[0-9a-f]{10}\.idx$/i.test(name);
const dataFileNumber = (name: string): number | null => {
  const m = /^data\.(\d{3})$/i.exec(name);
  return m ? Number(m[1]) : null;
};

function emptyCasc(): CascFiles {
  return { buildInfo: "", config: new Map(), idx: new Map(), data: new Map() };
}

/**
 * Pick a WC3 folder and return what it holds: MPQ archives or a CASC store, plus every map
 * under `Maps\`. Uses showDirectoryPicker on Chromium, falling back to <input webkitdirectory>
 * on Firefox/Safari. Returns null if the user cancels or nothing is selected.
 */
export async function pickInstall(): Promise<PickedInstall | null> {
  const picker = (
    window as unknown as { showDirectoryPicker?: () => Promise<DirHandle> }
  ).showDirectoryPicker;

  if (picker) {
    let handle: DirHandle;
    try {
      handle = await picker();
    } catch {
      return null; // user cancelled
    }
    return readInstallDir(handle);
  }

  return pickViaInput();
}

/**
 * What a Warcraft III folder holds, read through a directory handle — the picked folder's.
 */
export async function readInstallDir(handle: DirHandle): Promise<PickedInstall> {
  const files: InstallFiles = new Map();
  const casc = emptyCasc();
  let customKeys: string | null = null;
  /** Where the file was found, so a save goes back to the same place. */
  let keysDir: DirHandle = handle;
  let keysName = "CustomKeys.txt";
  for await (const entry of handle.values()) {
    if (entry.kind === "file" && isMpq(entry.name)) {
      files.set(entry.name.toLowerCase(), await entry.getFile());
    } else if (entry.kind === "file" && entry.name.toLowerCase() === BUILD_INFO) {
      casc.buildInfo = await (await entry.getFile()).text();
    } else if (entry.kind === "file" && entry.name.toLowerCase() === CUSTOM_KEYS_PATHS[0]) {
      customKeys = await readGameText(await entry.getFile());
      keysDir = handle;
      keysName = entry.name;
    } else if (entry.kind === "directory" && entry.name.toLowerCase() === "maps") {
      await collectMaps(entry, entry.name, files);
    } else if (entry.kind === "directory" && entry.name.toLowerCase() === "campaigns") {
      for await (const sub of entry.values()) {
        if (sub.kind === "file" && /\.w3n$/i.test(sub.name)) files.set(`Campaigns\\${sub.name}`, await sub.getFile());
      }
    } else if (entry.kind === "directory" && entry.name.toLowerCase() === "customkeybindings") {
      if (customKeys === null) {
        const found = await customKeysIn(entry);
        if (found) {
          customKeys = found.text;
          keysDir = entry as unknown as DirHandle;
          keysName = found.name;
        }
      }
    } else if (entry.kind === "directory" && entry.name.toLowerCase() === "data") {
      await collectCasc(entry, casc);
    }
  }
  const maps = mapWriter(handle);
  return {
    files,
    casc: casc.buildInfo ? casc : null,
    customKeys,
    saveCustomKeys: customKeysWriter(keysDir, keysName),
    ...(maps ? { saveMap: maps.write, askMapWrite: maps.ask, mapFiles: { remove: maps.remove } } : {}),
  };
}

/** Walk `Data\` for the pieces a CASC mount needs (vfs/casc.ts). Everything but the
 *  `data.NNN` files is small and read whole; those are kept as ranged readers. */
async function collectCasc(dir: DirEntry, into: CascFiles, depth = 0): Promise<void> {
  for await (const entry of dir.values()) {
    if (entry.kind === "directory") {
      // config/ is a two-level hash fan-out, data/ and indices/ are flat — three levels of
      // recursion covers both without walking anything deeper.
      if (depth < 3) await collectCasc(entry, into, depth + 1);
      continue;
    }
    const name = entry.name;
    if (isIdx(name)) {
      into.idx.set(name.toLowerCase(), new Uint8Array(await (await entry.getFile()).arrayBuffer()));
      continue;
    }
    const number = dataFileNumber(name);
    if (number !== null) {
      into.data.set(number, fileReader(await entry.getFile()));
      continue;
    }
    // A config file is named by its own MD5 — 32 hex characters and no extension.
    if (/^[0-9a-f]{32}$/i.test(name)) into.config.set(name.toLowerCase(), await (await entry.getFile()).text());
  }
}

/** Walk `Maps\` and add every .w3m/.w3x under it, keyed by its relative path. */
async function collectMaps(dir: DirEntry, prefix: string, into: InstallFiles): Promise<void> {
  for await (const entry of dir.values()) {
    const path = `${prefix}\\${entry.name}`;
    if (entry.kind === "file") {
      if (isMap(entry.name)) into.set(path, await entry.getFile());
    } else {
      await collectMaps(entry, path, into);
    }
  }
}

/** The `CustomKeys.txt` inside a `CustomKeyBindings\\` folder, if it holds one — the second of
 *  the two places CustomKeyInfo.txt names (see CUSTOM_KEYS_PATHS). */
async function customKeysIn(dir: DirEntry): Promise<{ text: string; name: string } | null> {
  for await (const entry of dir.values()) {
    if (entry.kind === "file" && entry.name.toLowerCase() === CUSTOM_KEYS_PATHS[0]) {
      return { text: await readGameText(await entry.getFile()), name: entry.name };
    }
  }
  return null;
}

/** Firefox/Safari fallback: a directory <input>. webkitRelativePath gives the same keys. */
function pickViaInput(): Promise<PickedInstall | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.webkitdirectory = true;
    input.onchange = () => {
      void (async () => {
        const list = input.files;
        if (!list || list.length === 0) return resolve(null);
        const files: InstallFiles = new Map();
        const casc = emptyCasc();
        let customKeys: string | null = null;
        for (const file of Array.from(list)) {
          // webkitRelativePath is "<pickedFolder>/Maps/FrozenThrone/(2)EchoIsles.w3x";
          // drop the folder the user picked, and speak WC3's separator.
          const parts = file.webkitRelativePath.split("/").slice(1);
          const top = parts[0]?.toLowerCase();
          if (parts.length === 1 && isMpq(file.name)) { files.set(file.name.toLowerCase(), file); continue; }
          if (parts.length === 1 && file.name.toLowerCase() === BUILD_INFO) { casc.buildInfo = await file.text(); continue; }
          // Either of the two places a CustomKeys.txt may be (CUSTOM_KEYS_PATHS), matched on the
          // whole relative path so the root one wins over the sub-folder's.
          const at = CUSTOM_KEYS_PATHS.indexOf(parts.join("\\").toLowerCase());
          if (at === 0 || (at === 1 && customKeys === null)) { customKeys = await readGameText(file); continue; }
          if (top === "data") {
            if (isIdx(file.name)) { casc.idx.set(file.name.toLowerCase(), new Uint8Array(await file.arrayBuffer())); continue; }
            const number = dataFileNumber(file.name);
            if (number !== null) { casc.data.set(number, fileReader(file)); continue; }
            if (/^[0-9a-f]{32}$/i.test(file.name)) casc.config.set(file.name.toLowerCase(), await file.text());
            continue;
          }
          if (top === "campaigns" && parts.length === 2 && /\.w3n$/i.test(file.name)) { files.set(`Campaigns\\${file.name}`, file); continue; }
          if (!isMap(file.name)) continue;
          const rel = parts.join("\\");
          if (isUnderMaps(rel)) files.set(rel, file);
        }
        if (!files.size && !casc.buildInfo) return resolve(null);
        resolve({ files, casc: casc.buildInfo ? casc : null, customKeys });
      })();
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
