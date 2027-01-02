import type { ModFiles } from "../mods/files";
import { classicModel, isHdModel, SKIN_FOLDER, type HdSkin } from "../mods/hdModel";
import { BUILDING_SIDE, skinLook, skinTexture, UNIT_SIDE } from "../mods/hdSkin";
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
 * the end of either (`Cliff0Legacy_diffuse` where the path is still the old one). Mods come in every
 * spelling: Classic Remastered in the first, its terrain pack in the second, Vision Mod in the last two. By tileset letter, as Terrain.slk pairs them with a folder.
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
    return [`${later}.blp`, `${later}_diffuse.blp`, key.replace(/\.blp$/, "legacy_diffuse.blp")];
  }
  return /^terrainart\\.*(?<!_diffuse)\.blp$/.test(key) ? [key.replace(/\.blp$/, "_diffuse.blp")] : [];
}

/** Where the importer puts the files of a pack with no game folders (electron/modStore.mjs). */
const LOOSE = "_loose/";
const ART = /\.(mdx|blp|dds|tga|wav|mp3|flac|ogg)$/i;
const ROOT_ART = /\.(mdx|blp|dds|tga)$/i;
const IMAGE = /\.(blp|dds|tga)$/i;
const STRAY = /^(?!replaceabletextures\\|ui\\|[a-z]\.mpq:).*\.(blp|dds|tga)$/;
const baseName = (key: string): string => key.slice(key.lastIndexOf("\\") + 1);

/** How much of what HD models are made from is kept at hand (`lately`). */
const LATELY = 48e6;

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
  // Beside the folders: a texture its models name with no folder (Rebirth's Bandit_Skin.blp, a hundred
  // more), which the game looks for at its own root. Anything else there is a readme.
  if (parts.length < 2) return ROOT_ART.test(path) ? path : null;
  if (!parts.some((p) => /\.w3mod$/i.test(p))) return parts.join("\\");
  let name = "";
  for (const [i, p] of parts.entries()) name += p + (i === parts.length - 1 ? "" : /\.w3mod$/i.test(p) ? ":" : "/");
  const root = legacyRootName(/^war3\.w3mod:/i.test(name) ? name : `War3.w3mod:${name}`)?.split("|")[0];
  return root ? normalizeMpqPath(root.slice(root.indexOf(":") + 1)) : null;
}

/** `_game\\<path>`: that file as it is with no mod over it, for what a mod's own cannot be used for. */
export const GAME_FOLDER = "_game\\";

export class ModsDataSource implements DataSource {
  /** Lower-cased game path → who has it, highest priority first. */
  private readonly hits = new Map<string, Hit[]>();
  /**
   * Files known by name alone. Hive's model packs are made for a map's Import Manager: `TownHall.mdx`
   * beside its textures, with a list of where the textures go and nothing said of the model (Classic HD is
   * seventeen of them). Such a file stands for whatever the game, or a model of the pack's, calls by that name.
   */
  private readonly loose = new Map<string, Hit[]>();
  /** Game paths only a mod has. */
  private readonly added: string[] = [];
  private readonly merged = new Map<string, Uint8Array | null>();
  /** Each mod's MPQs as one, opened the first time anything is asked for. */
  private packed: Map<ModFiles, MpqEraDataSource> | null = null;

  /** `mods` is highest priority first. `whole`: they are a game of their own (vfs/gameMod.ts, `ROWS`). */
  constructor(private readonly base: DataSource, private readonly mods: readonly ModFiles[], private readonly whole = false) {
    for (const mod of mods) {
      for (const path of mod.paths) {
        const hit: Hit = { mod, read: () => mod.read(path).catch(() => null), readSync: () => mod.readSync(path) };
        if (path.startsWith(LOOSE)) {
          if (!ART.test(path)) continue;
          const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
          this.loose.set(name, [...(this.loose.get(name) ?? []), hit]);
          continue;
        }
        const game = modGamePath(path);
        if (!game) continue;
        const key = game.toLowerCase();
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
    if (!kind) return [key];
    const twins = (name: string): string[] => [name, ...kind.map((e) => name.slice(0, name.lastIndexOf(".") + 1) + e).filter((n) => n !== name)];
    return [key, ...groundNames(key)].flatMap(twins);
  }

  /** An HD tree's leaves, which the game asks for by the classic name: a mod's own `_diffuse`, when the trees
   *  they were painted for are in it. On a classic tree they would be the wrong picture. */
  private leavesIn(mod: ModFiles, key: string): Hit | undefined {
    const set = /^replaceabletextures\\(\w+tree)\\\w+(?<!_diffuse)\.blp$/.exec(key)?.[1];
    if (!set || !this.inMod(mod, `doodads\\terrain\\${set}\\${set}0.mdx`)) return undefined;
    return this.inMod(mod, key.replace(/\.blp$/, "_diffuse.dds"));
  }

  /** What `mod` has under one of these names alone (`loose`). A tileset's own copy of a file is told by its
   *  letter there, `W_HumanCastleUberSplat.blp`; one with no letter is the game's default, never a tileset's. */
  private looseIn(mod: ModFiles, names: readonly string[]): Hit | undefined {
    const letter = /^([a-z])\.mpq:/.exec(names[0])?.[1];
    for (const n of names) {
      const hit = this.loose.get((letter ? `${letter}_` : "") + baseName(n))?.find((h) => h.mod === mod);
      if (hit) return hit;
    }
    return undefined;
  }

  /** Each mod's pictures by file name alone, made the first time one is missing. */
  private readonly pictures = new Map<ModFiles, Map<string, string>>();

  /**
   * A picture its model names where neither a mod nor the game has one: with no folder, or in another
   * than it is in. Rebirth's Ancient of Wonders, its Juggernaut and seventy-five particle clouds do,
   * and each picture is in the mod under that name. The game's own folders of icons and skins are left
   * out: there, a file that is missing is an answer.
   */
  private strayIn(mod: ModFiles, key: string): Hit | undefined {
    let named = this.pictures.get(mod);
    if (!named) {
      this.pictures.set(mod, (named = new Map()));
      for (const path of mod.paths) {
        const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
        if (IMAGE.test(name) && !path.startsWith(LOOSE) && !named.has(name)) named.set(name, path);
      }
    }
    const stem = baseName(key).replace(IMAGE, "");
    const path = [baseName(key), ...[".blp", ".dds", ".tga"].map((e) => stem + e)].map((n) => named.get(n)).find((p) => p);
    return path ? { mod, read: () => mod.read(path).catch(() => null), readSync: () => mod.readSync(path) } : undefined;
  }

  /** Who answers for `path`, highest priority first. */
  private find(path: string): Hit[] {
    const key = normalizeMpqPath(path).toLowerCase();
    const names = this.names(key);
    if (names.length > 1 || ART.test(key)) {
      // The higher mod wins whatever it calls the file; one mod with both means each by its name.
      const own = this.mods.flatMap((mod) => {
        for (const n of names) {
          const hit = this.inMod(mod, n);
          if (hit) return [hit];
        }
        return this.leavesIn(mod, key) ?? (this.loose.size ? this.looseIn(mod, names) : undefined) ?? [];
      });
      return own.length || !STRAY.test(key) || this.base.exists(path) ? own : this.mods.flatMap((mod) => this.strayIn(mod, key) ?? []);
    }
    const all = (k: string): Hit[] => this.mods.flatMap((mod) => this.inMod(mod, k) ?? []);
    const own = all(key);
    if (own.length) return own;
    return DATA_SET.test(key) && WORDING.test(key) && this.base.exists(path) ? all(key.replace(DATA_SET, "")) : own;
  }

  /** The last few skins a model's triangles were sorted by: a unit and its portrait share theirs. */
  private readonly looks = new Map<string, HdSkin | null>();

  /** A mod's file as the game can use it: an HD model turned classic (mods/hdModel.ts), and null for one whose
   *  skins nobody has, so that the next mod's or the game's own stands there instead. */
  private usable(path: string, bytes: Uint8Array | null): Uint8Array | null {
    if (!bytes || !/\.mdx$/i.test(path) || !isHdModel(bytes)) return bytes;
    return this.lately(`model|${path}|${bytes.length}`, () => this.turned(path, bytes));
  }

  /** What was made or read lately: a model is asked for by its body, its shape and its sounds, and the
   *  pictures of a unit by its model, its portrait and then the card. The oldest goes past `LATELY` bytes. */
  private readonly recent = new Map<string, Uint8Array | null>();
  private recentBytes = 0;
  private lately(key: string, make: () => Uint8Array | null): Uint8Array | null {
    const had = this.recent.get(key);
    if (had !== undefined) return had;
    const made = make();
    this.recent.set(key, made);
    this.recentBytes += made?.length ?? 0;
    for (const [old, bytes] of this.recent) {
      if (this.recentBytes <= LATELY || old === key) break;
      this.recent.delete(old);
      this.recentBytes -= bytes?.length ?? 0;
    }
    return made;
  }
  private picture(path: string): Uint8Array | null {
    return this.lately(path.toLowerCase(), () => this.rawBytes(path));
  }

  private turned(path: string, bytes: Uint8Array): Uint8Array | null {
    try {
      return classicModel(bytes, {
        find: (texture) => {
          const name = normalizeMpqPath(texture.replace(/\.(tif|tga|dds|blp)$/i, "") + ".blp");
          return this.exists(name) ? name : null;
        },
        skin: (...paths) => {
          const key = paths.join("|");
          let look = this.looks.get(key);
          if (look === undefined) {
            const [diffuse, orm, emissive] = paths.map((p) => (p ? this.picture(p) : null));
            this.looks.set(key, (look = skinLook(diffuse, orm, emissive)));
            if (this.looks.size > 24) this.looks.delete(this.looks.keys().next().value!);
          }
          return look;
        },
      });
    } catch (err) {
      console.warn(`[mods] ${path} could not be read:`, err);
      return null;
    }
  }

  /** The skin made for such a model, by the two pictures it is made of. */
  private skin(path: string): Uint8Array | null {
    const [diffuse, orm] = path.slice(SKIN_FOLDER.length).split("|");
    if (!orm) return null;
    return skinTexture(this.picture(diffuse), this.picture(orm), /^units\\/i.test(diffuse) ? UNIT_SIDE : BUILDING_SIDE) ?? this.picture(diffuse);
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
    if (path.startsWith(GAME_FOLDER)) return this.base.exists(path.slice(GAME_FOLDER.length));
    return this.base.exists(path) || this.find(path).length > 0 || path.startsWith(SKIN_FOLDER);
  }

  async read(path: string): Promise<Uint8Array> {
    if (path.startsWith(GAME_FOLDER)) return this.base.read(path.slice(GAME_FOLDER.length));
    const made = path.startsWith(SKIN_FOLDER) ? this.skin(path) : this.table(path);
    if (made) return made;
    for (const h of this.find(path)) {
      const bytes = this.usable(path, await h.read());
      if (bytes) return bytes;
    }
    return this.base.read(path);
  }

  rawBytes(path: string): Uint8Array | null {
    if (path.startsWith(GAME_FOLDER)) return this.base.rawBytes(path.slice(GAME_FOLDER.length));
    const made = path.startsWith(SKIN_FOLDER) ? this.skin(path) : this.table(path);
    if (made) return made;
    for (const h of this.find(path)) {
      const bytes = this.usable(path, h.readSync());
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
