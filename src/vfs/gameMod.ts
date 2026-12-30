import type { ModFiles } from "../mods/files";
import { playedGame } from "../mods/games";
import { mapDataSet } from "../data/edition";
import { ModsDataSource } from "./mods";
import type { DataSource } from "./types";

// The whole-GAME mod being played (mods/games.ts), laid over everything the game is made of.
//
// It sits ABOVE the patches and the edition overlay, where the ordinary mods (vfs/mods.ts) are under
// them: its balance is its author's, and Blizzard's later numbers must not be written into it. What
// it leaves out is still the game's, small mods and all.
//
// Which one is asked at every lookup, as the edition is (vfs/edition.ts), so the main menu can
// switch on a mounted install. What parsed a file before a switch is told by `onEditionChange`.

export class GameModDataSource implements DataSource {
  private at: { mod: ModFiles; set: string; files: ModsDataSource } | null = null;

  constructor(private readonly base: DataSource) {}

  /** Kept while the mod and the map's kind stay: the tables under it differ by both. */
  private get now(): DataSource {
    const mod = playedGame();
    if (!mod) return this.base;
    const set = mapDataSet();
    if (this.at?.mod !== mod || this.at.set !== set) this.at = { mod, set, files: new ModsDataSource(this.base, [mod], true) };
    return this.at.files;
  }

  get label(): string {
    return this.now.label;
  }
  exists(path: string): boolean {
    return this.now.exists(path);
  }
  read(path: string): Promise<Uint8Array> {
    return this.now.read(path);
  }
  rawBytes(path: string): Uint8Array | null {
    return this.now.rawBytes(path);
  }
  list(): string[] {
    return this.now.list();
  }
  openArchive(path: string): DataSource | null {
    return this.base.openArchive?.(path) ?? null;
  }
}
