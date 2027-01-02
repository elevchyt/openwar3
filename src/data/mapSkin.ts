// `war3mapSkin.txt` — a map's own layer over the game's interface: what a 1.31+ World Editor
// writes from its "Game Interface" dialog (docs/map-compatibility.md, Test of Balance). Two
// sections, each laid over one of the install's tables:
//
//   [CustomSkin]  over UI\war3skins.txt — the SAME keys (`IdlePeon`, `SupplyIcon`,
//                 `InfoPanelIconArmorDivine`), for every race at once, above both the race's
//                 section and `[Default]`. Read by `skinValue` (data/war3skins.ts), which is the
//                 one lookup the FDF `DecorateFileNames` art, the console's own widgets and the
//                 music playlists all go through.
//   [FrameDef]    over the FrameDef STRING tables (GlobalStrings.fdf, InfoPanelStrings.fdf) —
//                 the same keys (`UPKEEP_NONE`, `COLON_FOOD`, `IDLE_PEON`), each value usually a
//                 `TRIGSTR_` into the map's war3map.wts. Read through `FdfLibrary.strings`
//                 (ui/fdf/library.ts), so every string the game's own frames and our HUD look up
//                 by key picks it up.
//   [Errors]      over the [Errors] block of Units\\CommandStrings.txt — the gold line the console
//                 flashes on a refusal (`Nomana`, `Cooldown`, `Nolumber`), keyed as that file
//                 keys them. Read by `CommandStrings.get`. Bleach vs One Piece rewords
//                 "Not enough lumber." to "Not enough Medal.", its lumber being a medal count.
//
// Test of Balance uses it to turn the food counter into "Difficulty Level:", the upkeep label into
// Balanced / Average / Not Balanced, and the idle-worker button into "Traits (F8)" with a stat-up
// icon.
//
// Both layers belong to the MAP: `setMapSkinOverlay` puts them up at the map door and the scene
// that put them up takes them down, as `setMapMiscOverlay` does for war3mapMisc.txt.

export const MAP_SKIN_FILE = "war3mapSkin.txt";

export interface MapSkin {
  /** [CustomSkin]: war3skins key → value (a texture path, usually). */
  skins: Map<string, string>;
  /** [FrameDef]: FrameDef string key → text, TRIGSTR_ already resolved. */
  strings: Map<string, string>;
  /** [Errors]: CommandStrings error key, LOWERCASED (that table is matched case-insensitively)
   *  → text, TRIGSTR_ already resolved. */
  errors: Map<string, string>;
}

/** Parse the file. `resolve` turns a `TRIGSTR_nnn` into the map's own text (the same lookup a
 *  trigger's strings take); a value that is not one passes through. Keys are kept as written
 *  (a skin key is matched whatever its case, `keyValue`; a string key exactly). Unknown sections are ignored. */
export function parseMapSkin(src: string, resolve: (s: string) => string = (s) => s): MapSkin {
  const out: MapSkin = { skins: new Map(), strings: new Map(), errors: new Map() };
  let into: Map<string, string> | null = null;
  for (const raw of src.split(/\r?\n|\r/)) {
    const line = raw.trim();
    if (!line || line.startsWith("//")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      const name = head[1].trim().toLowerCase();
      into = name === "customskin" ? out.skins : name === "framedef" ? out.strings : name === "errors" ? out.errors : null;
      continue;
    }
    const eq = line.indexOf("=");
    if (!into || eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    const key = line.slice(0, eq).trim();
    if (into === out.errors) into.set(key.toLowerCase(), resolve(value));
    else into.set(key, into === out.strings ? resolve(value) : value);
  }
  return out;
}

let overlay: MapSkin | null = null;

/** Put a map's layer up (or `null` to take it down). */
export function setMapSkinOverlay(skin: MapSkin | null): void {
  overlay = skin && (skin.skins.size || skin.strings.size || skin.errors.size) ? skin : null;
}

/** The layer that is up now — so a scene can take down only the one IT put up. */
export function mapSkinOverlay(): MapSkin | null {
  return overlay;
}

/** The map's own value for a war3skins key, or undefined. */
export function mapSkinValue(key: string): string | undefined {
  return keyValue(overlay?.skins, key);
}

/** Each section's keys folded to lower case, built the first time one is asked by another spelling. */
const folded = new WeakMap<ReadonlyMap<string, string>, Map<string, string>>();

/** One war3skins section's value for a key, WHATEVER THE CASE it is asked in. Nearly every campaign
 *  chapter opens with `ClearMapMusicBJ()` and then `SetMapMusicIndexedBJ("music", 0)`, while the file
 *  spells the key `Music_V0`. Matched by its exact letters the playlist was not found, and the chapter
 *  fell silent when its opening theme ended. */
export function keyValue(section: ReadonlyMap<string, string> | undefined, key: string): string | undefined {
  if (!section) return undefined;
  const exact = section.get(key);
  if (exact !== undefined) return exact;
  let index = folded.get(section);
  if (!index) folded.set(section, (index = new Map([...section].map(([k, v]) => [k.toLowerCase(), v]))));
  return index.get(key.toLowerCase());
}

/** The map's own wording of a CommandStrings [Errors] line, or undefined. */
export function mapErrorString(key: string): string | undefined {
  return overlay?.errors.get(key.toLowerCase());
}

/** The map's own text for a FrameDef string key, or undefined. */
export function mapFrameString(key: string): string | undefined {
  return overlay?.strings.get(key);
}

/**
 * A FrameDef string table with the map's layer on top. `FdfLibrary.strings` is one of these, so
 * the dozens of `strings.get(key)` call sites need no change: a key the running map rewrote reads
 * the map's text, and every other key (and every screen outside a match) reads the file's.
 */
export class OverlaidStrings extends Map<string, string> {
  override get(key: string): string | undefined {
    return mapFrameString(key) ?? super.get(key);
  }
  override has(key: string): boolean {
    return mapFrameString(key) !== undefined || super.has(key);
  }
}
