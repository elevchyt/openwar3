import type { ModFiles } from "../mods/files";
import { patchableFile } from "../patches/tables";
import { legacyRootName } from "./casc";
import { mergeText } from "./mergeText";
import { normalizeMpqPath, type DataSource } from "./types";

// The player's MODS (Options → Mods), laid over the install. The higher mod wins a file two of them
// have, and whatever no mod has is the game's own.
//
// The same holds INSIDE a table: a mod's `HumanUnitStrings.txt` replaces the entries it has, and an
// entry it lacks keeps the game's words (vfs/mergeText.ts). A mod made for another version of the
// game is short of a few, and a missing name is a button with nothing on it.
//
// It sits on the store itself, UNDER the patches and the edition overlay: a translated tooltip gets
// the patch's new number written into it as the game's own does, and an icon we derive comes off the
// mod's art. Two things follow from the names a mod is filed by:
//
//   • Most mods are made for Reforged, which reads `.dds` where 1.30.4 has `.blp` and `.flac` where
//     it has `.wav` or `.mp3`. Every reader here goes by a file's bytes, so either name finds it.
//   • The game keeps a second and third copy of its tables for custom maps and Reign of Chaos
//     (`Custom_V1\Units\…`, vfs/edition.ts). A mod's WORDS cover those copies too, or a dub would
//     speak Czech in a melee game and English in the campaign. Its NUMBERS do not.

interface Hit {
  mod: ModFiles;
  path: string;
}

const TWINS = [["blp", "dds"], ["wav", "mp3", "flac", "ogg"]];
const DATA_SET = /^(melee_v0|custom_v0|custom_v1)\\/;
const WORDING = /strings\.(txt|fdf)$/;

/** The game path a mod's file stands for, or null for one that stands for none. A mod laid out as
 *  Reforged's own store is (`war3.w3mod/_locales/enus.w3mod/units/…`) is read as 1.31's is; its
 *  `_hd.w3mod` is for graphics we do not draw. */
export function modGamePath(path: string): string | null {
  const parts = path.split("/");
  if (parts.length < 2) return null; // a readme beside the folders
  if (!parts.some((p) => /\.w3mod$/i.test(p))) return parts.join("\\");
  let name = "";
  for (const [i, p] of parts.entries()) name += p + (i === parts.length - 1 ? "" : /\.w3mod$/i.test(p) ? ":" : "/");
  const root = legacyRootName(/^war3\.w3mod:/i.test(name) ? name : `War3.w3mod:${name}`)?.split("|")[0];
  return root ? normalizeMpqPath(root.slice(root.indexOf(":") + 1)) : null;
}

export class ModsDataSource implements DataSource {
  /** Lower-cased game path → who has it, highest priority first. */
  private readonly hits = new Map<string, Hit[]>();
  /** Game paths only a mod has. */
  private readonly added: string[] = [];
  private readonly merged = new Map<string, Uint8Array | null>();

  /** `mods` is highest priority first. */
  constructor(private readonly base: DataSource, private readonly mods: readonly ModFiles[]) {
    for (const mod of mods) {
      for (const path of mod.paths) {
        const game = modGamePath(path);
        if (!game) continue;
        const key = game.toLowerCase();
        const had = this.hits.get(key);
        if (had) had.push({ mod, path });
        else {
          this.hits.set(key, [{ mod, path }]);
          if (!this.names(key).some((n) => base.exists(n))) this.added.push(game);
        }
      }
    }
  }

  get label(): string {
    return `${this.base.label} + ${this.mods.map((m) => m.title).join(", ")}`;
  }

  /** The names a file may be under: its own, then those of its kind. */
  private names(key: string): string[] {
    const dot = key.lastIndexOf(".");
    const kind = dot < 0 ? undefined : TWINS.find((t) => t.includes(key.slice(dot + 1)));
    return kind ? [key, ...kind.map((e) => key.slice(0, dot + 1) + e).filter((n) => n !== key)] : [key];
  }

  /** Who answers for `path`, highest priority first. */
  private find(path: string): Hit[] {
    const key = normalizeMpqPath(path).toLowerCase();
    const names = this.names(key);
    const own = this.hits.get(key);
    if (names.length > 1) {
      // The higher mod wins whatever it calls the file; one mod with both means each by its name.
      for (const mod of this.mods) for (const n of names) {
        const hit = this.hits.get(n)?.find((h) => h.mod === mod);
        if (hit) return [hit];
      }
      return [];
    }
    if (own) return own;
    return DATA_SET.test(key) && WORDING.test(key) && this.base.exists(path) ? this.hits.get(key.replace(DATA_SET, "")) ?? [] : [];
  }

  /** A text table: the game's, with each mod's entries over it, the highest last. Null when it is not one. */
  private table(path: string): Uint8Array | null {
    if (!patchableFile(path) && !/\.fdf$/i.test(path)) return null;
    const key = normalizeMpqPath(path).toLowerCase();
    let out = this.merged.get(key);
    if (out === undefined) {
      out = null;
      const hits = this.find(path);
      if (hits.length) {
        out = this.base.rawBytes(path);
        for (const h of [...hits].reverse()) {
          const over = h.mod.readSync(h.path);
          if (over) out = out ? mergeText(path, out, over) : over;
        }
      }
      this.merged.set(key, out);
    }
    return out;
  }

  exists(path: string): boolean {
    return this.base.exists(path) || this.find(path).length > 0;
  }

  async read(path: string): Promise<Uint8Array> {
    const table = this.table(path);
    if (table) return table;
    for (const h of this.find(path)) {
      const bytes = await h.mod.read(h.path).catch(() => null);
      if (bytes) return bytes;
    }
    return this.base.read(path);
  }

  rawBytes(path: string): Uint8Array | null {
    const table = this.table(path);
    if (table) return table;
    for (const h of this.find(path)) {
      const bytes = h.mod.readSync(h.path);
      if (bytes) return bytes;
    }
    return this.base.rawBytes(path);
  }

  list(): string[] {
    return this.added.length ? [...this.base.list(), ...this.added] : this.base.list();
  }

  openArchive(path: string): DataSource | null {
    return this.base.openArchive?.(path) ?? null;
  }
}
