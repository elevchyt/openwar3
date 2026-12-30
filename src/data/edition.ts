// Which game the client is: Reign of Chaos or The Frozen Throne (docs/editions.md).
//
// 1.30.4 is ONE client that plays both. The main menu carries the switch —
// UI\FrameDef\Glue\MainMenu.fdf's `EditionButton`, the square beside Single Player, wearing
// `GlueScreen-ROC-EditionButton-*.blp` or its `-TFT-` twin — and everything the switch changes
// is data the install already keys by version:
//
//   • the object tables — `Melee_V0\Units\*`, `Melee_V0\Scripts\*.ai` and
//     `Melee_V0\UI\FrameDef\InfoPanelStrings.fdf` are Reign of Chaos's copies of the live files
//     (a 469-row UnitBalance against 837, RoC's damage table in MiscGame.txt, no fourth heroes,
//     no shops), laid over the live paths by src/vfs/edition.ts;
//   • every versioned war3skins key — `_V0` against `_V1`: the glue music, the menu's 3D scene
//     and panel chrome, the logo, the campaign file and its backdrops, the race playlists;
//   • common.j's `VersionGet()` — which is how Blizzard.j picks 750/200 starting resources and a
//     three-hero random roll over 500/150 and four.
//
// The choice is the PLAYER's and is remembered, the way the reference client reopens on the
// edition it was closed on.

export type Edition = "roc" | "tft";

const STORAGE_KEY = "openwar3.edition";

function stored(): Edition {
  try {
    return localStorage.getItem(STORAGE_KEY) === "roc" ? "roc" : "tft";
  } catch {
    return "tft"; // no storage (a headless test, a locked-down browser): the expansion, as shipped
  }
}

let current: Edition = typeof localStorage === "undefined" ? "tft" : stored();

/** A whole-game MOD the player switched to, by its id (src/mods/games.ts), or null for the game's
 *  own two editions. Such a mod is the expansion's as far as the engine is concerned, so the
 *  edition under it is always The Frozen Throne. */
const GAME_KEY = "openwar3.gameMod";
let game: string | null = null;
try {
  game = typeof localStorage === "undefined" ? null : localStorage.getItem(GAME_KEY);
} catch { /* no storage: the game as shipped */ }
export const chosenGame = (): string | null => game;

/** Switch to one of the two editions, or to a mod by its id: remembered, and told as one change. */
export function setGame(next: Edition, mod: string | null): void {
  if (next === current && mod === game) return;
  current = next;
  game = mod;
  try {
    localStorage.setItem(STORAGE_KEY, next);
    if (mod) localStorage.setItem(GAME_KEY, mod);
    else localStorage.removeItem(GAME_KEY);
  } catch { /* not remembered — still switched for this session */ }
  for (const fn of listeners) fn(next);
}
const listeners = new Set<(e: Edition) => void>();

/** The edition the client is on right now. */
export function edition(): Edition {
  return current;
}

export function isRoc(): boolean {
  return current === "roc";
}

/**
 * Whether this client has an object row at all, from the row's `version` column: 0 is both games',
 * 1 The Frozen Throne's. Reign of Chaos's own AbilityData and ItemData still LIST the expansion's
 * rows (314 of 799 abilities, 95 of 226 items), and the original leaves them out. Asked of the
 * 1.30.4 client in Reign of Chaos: none of 19 such abilities could be given to a unit, none of the
 * 95 items made, a Hippogryph Rider had no Dismount and a Rogue Wizard no Frost Armor, although
 * their cards name them; every row with a 0 was there (docs/editions.md). A map that states the other
 * game's data (StatedDataSet) keeps all of it: nobody has asked what the original does there.
 */
export function rowInEdition(version: number): boolean {
  return version < 1 || !isRoc() || dataVersion() !== 0;
}

/** Switch editions, remember it, and tell everything that caches something versioned. */
export function setEdition(next: Edition): void {
  setGame(next, null);
}

/** Subscribe to anything that moves the object tables underfoot — an edition switch, or a
 *  match whose map reads the other data set (`setMapDataSet`). Every listener is a cache that
 *  parsed a table and must drop it; both events mean the same thing to one.
 *  Returns the unsubscribe. */
export function onEditionChange(fn: (e: Edition) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The `_V<n>` suffix the engine appends to a versioned war3skins key: `_V0` is Reign of Chaos,
 *  `_V1` The Frozen Throne. (A `_V1Beta` set also ships; the engine ignores it.) */
export function skinVersionSuffix(): "_V0" | "_V1" {
  return current === "roc" ? "_V0" : "_V1";
}

/** common.j: `VERSION_REIGN_OF_CHAOS = ConvertVersion(0)`, `VERSION_FROZEN_THRONE = ConvertVersion(1)`. */
export function versionIndex(): 0 | 1 {
  return current === "roc" ? 0 : 1;
}

/**
 * Which of the install's four OBJECT-TABLE sets is underfoot — a **melee** map's or a
 * **custom** one's (docs/editions.md).
 *
 * 1.30 splits the balance two ways, not one. Beside the live `Units\*` tables the store keeps
 * three more complete copies of them, at `Melee_V0\`, `Custom_V1\` and `Custom_V0\`: the
 * VERSION is the edition (`_V0` Reign of Chaos, `_V1` The Frozen Throne — the same suffix
 * war3skins keys wear) and the WORD is whether the map is a melee map or anything else. The
 * live paths are the fourth corner, Melee/TFT, which is why there is no `Melee_V1\` folder.
 *
 * The two halves of a version are NOT the same numbers. Melee carries the balance patches
 * 1.29+ made — a Knight at 835, a Headhunter at 375, an Archer down to 260 — and Custom is
 * frozen where the expansion shipped, so a CAMPAIGN chapter (a custom map, every one of them)
 * plays on the numbers it was written for. In Reign of Chaos that is exactly how a Grunt comes
 * to have **680** hit points in Scourge of Lordaeron and 700 in a melee game: `Custom_V0`'s
 * `UnitBalance.slk` says 680 and every other set says 700.
 */
export type MapDataSet = "melee" | "custom";

/**
 * What a map's own w3i STATES about the tables it plays on, each half `null` when it states
 * nothing (src/compat/mapFormat.ts `statedDataSet` reads it):
 *
 *   • `set` — the World Editor's "Game Data Set" (Map Options), w3i v25+: Default (based on map
 *     melee status), Custom (TFT 1.07, RoC 1.01) or Melee (Latest Patch). Default is `null`.
 *   • `version` — its "Game Data Version", w3i v31+ (1.31 editors on): Reign of Chaos or The
 *     Frozen Throne.
 *
 * "Data Set + Data Version pick the balance tables": Custom + RoC reads the custom v0 set, and a
 * map that sets neither keeps the 2×2 below — Hive "Game & Editor — Facts Megathread" fact 67,
 * measured on Reforged 3.0.x.
 */
export interface StatedDataSet {
  set: MapDataSet | null;
  version: 0 | 1 | null;
}

const STATES_NOTHING: StatedDataSet = { set: null, version: null };

/** The map's KIND — its w3i melee flag. */
let kind: MapDataSet = "melee";
/** …and what it states over that (StatedDataSet). */
let stated: StatedDataSet = STATES_NOTHING;

/** Which set the next table read will come from. Set from the map's own w3i — its melee flag
 *  (world/mapKind.ts), and the data set / data version a later editor lets it state — as a match
 *  starts, before anything parses a table. */
export function setMapDataSet(mapKind: MapDataSet, mapStates: StatedDataSet = STATES_NOTHING): void {
  if (mapKind === kind && mapStates.set === stated.set && mapStates.version === stated.version) return;
  const before = dataSetFolder() + mapDataSet();
  kind = mapKind;
  stated = { set: mapStates.set, version: mapStates.version };
  if (dataSetFolder() + mapDataSet() !== before) for (const fn of listeners) fn(current);
}

/** The set the TABLES are read from: the map's stated Game Data Set, else its kind. */
export function mapDataSet(): MapDataSet {
  return stated.set ?? kind;
}

/** The map's own KIND (its w3i melee flag), whatever data set it plays on — what decides a
 *  melee ending against a custom one, which no data set changes. */
export function mapKind(): MapDataSet {
  return kind;
}

/** The VERSION of the tables underfoot — 0 Reign of Chaos, 1 The Frozen Throne: the map's stated
 *  Game Data Version when it states one, else the edition the client is on. Only the object
 *  tables (and MiscGame.txt's rows, which live with them) follow a map's word; the edition's
 *  ENGINE facts — `VersionGet()`, the food ceiling, the glue art — stay the client's. */
export function dataVersion(): 0 | 1 {
  return stated.version ?? (current === "roc" ? 0 : 1);
}

/** The folder the object tables are read out of right now, or `null` for the live paths —
 *  which ARE the fourth corner, The Frozen Throne's melee tables (src/vfs/edition.ts). */
export function dataSetFolder(): string | null {
  const v0 = dataVersion() === 0;
  if (mapDataSet() === "custom") return v0 ? "Custom_V0" : "Custom_V1";
  return v0 ? ROC_DATA_SET : null;
}

/** The data-set folder Reign of Chaos reads its MELEE object tables out of. */
export const ROC_DATA_SET = "Melee_V0";
