// The mods on the Options → Mods panel (ui/modsPanel.ts): their order, who wins a file two of them
// have, and the call that keeps both on the disk. The files themselves are the desktop shell's
// (electron/modStore.mjs); a page without one has no mods.

import type { DownloadProgress } from "../assets/nativeInstall";
import { modNameFrom, plain } from "./links";

export interface Mod {
  id: string;
  name: string;
  /** The site it was fetched from, or "" for a file off this computer. */
  from: string;
  /** Its readme, when it has one. */
  about: string;
  /** Unpacked megabytes, and how many files. */
  mb: number;
  files: number;
  enabled: boolean;
  /** Files this mod has in common with another, by that mod's id. Read both ways round. */
  shares: Record<string, number>;
  /** A whole game: chosen on the main menu, not laid over the others. */
  game: boolean;
  /** An archive in it is locked by its author, so nothing in that can be read. */
  locked: boolean;
}

/** One mod as the shell lists it. */
export interface ModRow {
  id: string; title: string; file: string; from: string; about: string;
  bytes: number; files: number; enabled: boolean; shares: Record<string, number>;
  /** Absent on a shell older than them. */
  game?: boolean; locked?: boolean;
}

/** `window.ow3native.mods` (electron/preload.cjs). An import resolves to the new mod's id, or null when it was cancelled. */
export interface ModsBridge {
  list(): Promise<ModRow[]>;
  /** The switched-on mods and their files, for the game to read. Absent on a shell older than it. */
  started?(): Promise<Array<{ id: string; title: string; paths: string[]; archives?: Array<{ path: string; size: number }>; game?: boolean }>>;
  arrange(rows: Array<{ id: string; enabled: boolean }>): Promise<void>;
  remove(id: string): Promise<boolean>;
  reveal(id: string): Promise<void>;
  importLink(request: { link: string; title: string; from: string; browse: boolean; cursor: string }): Promise<string | null>;
  pick(): Promise<string[]>;
  importFiles(which: number[], title: string): Promise<string | null>;
  cancel(): void;
  onProgress(fn: (p: DownloadProgress) => void): () => void;
}

/** Absent in a browser, in the Android app and on an older shell. */
export const modsBridge = (): ModsBridge | null =>
  (window as unknown as { ow3native?: { mods?: ModsBridge } }).ow3native?.mods ?? null;

export const modFromRow = (r: ModRow): Mod => ({
  id: r.id, name: plain(r.title || modNameFrom(r.file) || r.file) || "Mod", from: plain(r.from), about: plain(r.about),
  mb: r.bytes / (1024 * 1024), files: r.files, enabled: r.enabled, shares: r.shares,
  game: r.game === true, locked: r.locked === true,
});

export interface Conflicts { wins: Array<{ mod: Mod; files: number }>; loses: Array<{ mod: Mod; files: number }> }

/** The list, highest priority first. */
export class ModList {
  mods: Mod[] = [];

  index(id: string): number { return this.mods.findIndex((m) => m.id === id); }
  get(id: string | null): Mod | undefined { return this.mods.find((m) => m.id === id); }

  /** Put a mod at `to`, counted in the list as it stands without it. */
  move(id: string, to: number): void {
    const at = this.index(id);
    if (at < 0) return;
    const [m] = this.mods.splice(at, 1);
    this.mods.splice(Math.max(0, Math.min(this.mods.length, to)), 0, m);
  }

  /** Whom this mod overrides and who overrides it: the higher of two switched-on mods wins a file
   *  they both have. A mod that is off changes nothing, so it conflicts with nobody. */
  conflicts(m: Mod): Conflicts {
    const out: Conflicts = { wins: [], loses: [] };
    if (!m.enabled) return out;
    const at = this.index(m.id);
    this.mods.forEach((o, i) => {
      const files = m.shares[o.id] ?? o.shares[m.id] ?? 0;
      if (o.id !== m.id && o.enabled && o.game === m.game && files) (at < i ? out.wins : out.loses).push({ mod: o, files });
    });
    return out;
  }
}

export function sizeText(mb: number): string {
  return mb >= 1000 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`;
}
