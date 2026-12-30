import type { ModFiles } from "../mods/files";
import { patchableFile } from "../patches/tables";
import { legacyRootName } from "./casc";
import { mergeText } from "./mergeText";
import { MpqDataSource } from "./mpq";
import { MpqEraDataSource } from "./mpqEra";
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
//
// An MPQ inside a mod is more of the mod's files, under its loose ones. It need not say what is in
// it (an MPQ finds a file by the hash of its name), so it is ASKED for each path.

/** A file of a mod's: where it is, and the two ways to read it. */
interface Hit {
  mod: ModFiles;
  read(): Promise<Uint8Array | null>;
  readSync(): Uint8Array | null;
}

/**
 * The ground under its later names. Reforged files a tileset's two cliff faces beside its tiles
 * (`TerrainArt\Ruins\Ruins_Cliff0.blp`, by its own TerrainArt\CliffTypes.slk) where 1.30.4 has one
 * path for all and an archive per tileset (vfs/tileset.ts), and its HD graphics ask for `_diffuse` on
 * the end of either. Mods come in both spellings: Classic Remastered in the first, its terrain pack in
 * the second. By tileset letter, as Terrain.slk pairs them with a folder.
 */
const CLIFFS: Record<string, string> = {
  a: "ashenvale\\ashen_", b: "barrens\\barrens_", c: "felwood\\felwood_", d: "dungeon\\cave_", f: "lordaeronfall\\lordf_",
  g: "dungeon2\\g", i: "icecrown\\ice_", j: "dalaranruins\\druins_", k: "blackcitadel\\citadel_", l: "lordaeronsummer\\lords_",
  n: "northrend\\north_", o: "outland\\outland_", q: "villagefall\\villagefall_", v: "village\\village_", w: "lordaeronwinter\\lordw_",
  x: "dalaran\\dalaran_", y: "cityscape\\city_", z: "ruins\\ruins_",
};
function groundNames(key: string): string[] {
  const cliff = /^([a-z])\.mpq:replaceabletextures\\cliff\\(cliff[01])\.blp$/.exec(key);
  if (cliff && CLIFFS[cliff[1]]) {
    const later = `terrainart\\${CLIFFS[cliff[1]]}${cliff[2]}`;
    return [`${later}.blp`, `${later}_diffuse.blp`];
  }
  return /^terrainart\\.*(?<!_diffuse)\.blp$/.test(key) ? [key.replace(/\.blp$/, "_diffuse.blp")] : [];
}

const TWINS = [["blp", "dds"], ["wav", "mp3", "flac", "ogg"]];
const DATA_SET = /^(melee_v0|custom_v0|custom_v1)\\/;
const WORDING = /strings\.(txt|fdf)$/;
/** The tables whose ROWS are things in the game: a unit, an ability, an item, a sound. In a whole
 *  game's copy such a row is all there is to say about it; the rest (skins, commands, rules) are lists of
 *  settings, and one it does not mention is the game's. */
const ROWS = /\.slk$|^units\\(?!command|misc)[^\\]*\.txt$/;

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
  /** Each mod's MPQs as one, opened the first time anything is asked for. */
  private packed: Map<ModFiles, MpqEraDataSource> | null = null;

  /** `mods` is highest priority first. `whole`: they are a game of their own (vfs/gameMod.ts, `ROWS`). */
  constructor(private readonly base: DataSource, private readonly mods: readonly ModFiles[], private readonly whole = false) {
    for (const mod of mods) {
      for (const path of mod.paths) {
        const game = modGamePath(path);
        if (!game) continue;
        const key = game.toLowerCase();
        const hit: Hit = { mod, read: () => mod.read(path).catch(() => null), readSync: () => mod.readSync(path) };
        const had = this.hits.get(key);
        if (had) had.push(hit);
        else {
          this.hits.set(key, [hit]);
          if (!this.names(key).some((n) => base.exists(n))) this.added.push(game);
        }
      }
    }
  }

  get label(): string {
    return `${this.base.label} + ${this.mods.map((m) => m.title).join(", ")}`;
  }

  private archives(): Map<ModFiles, MpqEraDataSource> {
    if (this.packed) return this.packed;
    this.packed = new Map();
    for (const mod of this.mods) {
      const layers = mod.archives.flatMap((a) => {
        try {
          return [new MpqDataSource(`${mod.title}: ${a.path}`, mod.open(a))];
        } catch (err) {
          console.warn(`[mods] ${mod.title}: ${a.path} could not be opened:`, err);
          return [];
        }
      });
      if (layers.length) this.packed.set(mod, MpqEraDataSource.over(layers));
    }
    return this.packed;
  }

  /** What `mod` has at one path in lower case: a loose file, else one in an archive. */
  private inMod(mod: ModFiles, key: string): Hit | undefined {
    const loose = this.hits.get(key)?.find((h) => h.mod === mod);
    if (loose || !mod.archives.length) return loose;
    const pack = this.archives().get(mod);
    return pack?.exists(key) ? { mod, read: async () => pack.rawBytes(key), readSync: () => pack.rawBytes(key) } : undefined;
  }

  /** The names a file may be under: its own, then those of its kind. */
  private names(key: string): string[] {
    const dot = key.lastIndexOf(".");
    const kind = dot < 0 ? undefined : TWINS.find((t) => t.includes(key.slice(dot + 1)));
    return kind ? [key, ...kind.map((e) => key.slice(0, dot + 1) + e).filter((n) => n !== key), ...groundNames(key)] : [key];
  }

  /** Who answers for `path`, highest priority first. */
  private find(path: string): Hit[] {
    const key = normalizeMpqPath(path).toLowerCase();
    const names = this.names(key);
    if (names.length > 1) {
      // The higher mod wins whatever it calls the file; one mod with both means each by its name.
      for (const mod of this.mods) for (const n of names) {
        const hit = this.inMod(mod, n);
        if (hit) return [hit];
      }
      return [];
    }
    const all = (k: string): Hit[] => this.mods.flatMap((mod) => this.inMod(mod, k) ?? []);
    const own = all(key);
    if (own.length) return own;
    return DATA_SET.test(key) && WORDING.test(key) && this.base.exists(path) ? all(key.replace(DATA_SET, "")) : own;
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
          const over = h.readSync();
          if (over) out = out ? mergeText(path, out, over, this.whole && ROWS.test(key)) : over;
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
      const bytes = await h.read();
      if (bytes) return bytes;
    }
    return this.base.read(path);
  }

  rawBytes(path: string): Uint8Array | null {
    const table = this.table(path);
    if (table) return table;
    for (const h of this.find(path)) {
      const bytes = h.readSync();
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
