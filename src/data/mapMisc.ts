// A map's own GAMEPLAY CONSTANTS — `war3mapMisc.txt`, the per-map overlay on
// `Units\MiscGame.txt` / `Units\MiscData.txt` (issue #127).
//
// It is the smallest file in a map: one `[Misc]` section and one line per constant the author
// changed, under the SAME key names the install's files use. `Units\MiscMetaData.slk` is what
// makes that true — every row there carries the constant's `field` name (`FoodCeiling`), its
// `slk` ("Profile") and its section ("Misc") — so the World Editor's Gameplay Constants dialog
// writes a map's edits out under exactly the key the base file would have used.
//
// Twenty-one of the stock TFT maps ship one, and between them they touch seven keys:
//
//     MaxHeroLevel=15  PawnItemRate=0.25  HeroFactorXP=80,70,60,50   (the whole Orc X campaign)
//     BoneDecayTime=43.0 (OrcX03b)     DayLength=1080.0 (UndeadX05)
//     MinUnitSpeed=100.0 (HumanX03Secret)      FoodCeiling=30 (HumanX04)
//
// **Every key the engine reads is applied** (docs/map-compatibility.md pass 11): the map door
// hands `values` to `setMapMiscOverlay` (gameplayConstants.ts), which makes it the top layer of
// every `miscGame`/`miscData` read, and re-folds the hero types when the attribute constants
// move. `FoodCeiling` is the one with a path of its own, because its base value is the engine's
// (MISC_ENGINE) rather than a file row: it is the supply ceiling a player's food cap is clamped
// to, so a map lowering it to 30 is stating the whole shape of that mission's army. Custom maps
// use it the other way and say so twice over: WTii's Unit Tester (issue #127) ships `[Misc]
// FoodCeiling=300` and then writes the ceiling AGAIN from its script before setting the cap.
//
// A key the engine has no reader for (MISC_UNREAD, or no row at all) is logged at the map door
// as "no system reads", rather than being claimed as applied.
//
// The values are kept as RAW STRINGS deliberately. `HeroFactorXP` is a comma list, `DayLength`
// a real and `MaxHeroLevel` an int, and the base tables in gameplayConstants.ts already know
// which is which — a reader asks for the shape it wants (see `miscNumber`), and nothing here
// has to keep a second copy of every constant's type.

/** The file's name inside the map archive. */
export const MAP_MISC_FILE = "war3mapMisc.txt";

/** A map's parsed `[Misc]` block. */
export interface MapMisc {
  /** Every key the file states, verbatim, in file order. Empty for a map that ships none. */
  values: Map<string, string>;
  /** `FoodCeiling` — the ceiling a player's supply cap is clamped to (`fcap`,
   *  Units\MiscMetaData.slk: section "Misc", int, 1..999). Null when the map states none, in
   *  which case the engine's own default stands (MISC_ENGINE.FoodCeiling). */
  foodCeiling: number | null;
  /** The TECH EQUIVALENTS other sections state: `[TWN2] DependencyOr=hkee,ostr,…,h017`, the
   *  World Editor's "Techtree - Dependency Equivalents" constants. `Units\ItemFunc.txt` keeps the
   *  install's own rows for TWN1-TWN3, TALT and HERO under the same section names, and a map's
   *  line REPLACES the row (it restates the stock ids itself). It is how a mod's own halls count
   *  as a town hall, a tier 2 and a tier 3: Warhammer: Eternal Strife has sixteen races of them. */
  equivalents: Map<string, string[]>;
}

/** A map that ships no war3mapMisc.txt — every constant the install's. */
export const NO_MAP_MISC: MapMisc = { values: new Map(), foodCeiling: null, equivalents: new Map() };

/**
 * Parse a `war3mapMisc.txt`. Outside `[Misc]` only a section's `DependencyOr` is kept (see
 * `MapMisc.equivalents`); anything else there is ignored, as are blank lines and `//` comments.
 */
export function parseMapMisc(src: string): MapMisc {
  const values = new Map<string, string>();
  const equivalents = new Map<string, string[]>();
  let section = "";
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) { section = head[1].trim(); continue; }
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const [key, value] = [line.slice(0, eq).trim(), line.slice(eq + 1).trim()];
    if (section.toLowerCase() === "misc") values.set(key, value);
    else if (section && key.toLowerCase() === "dependencyor") {
      equivalents.set(section, value.split(",").map((id) => id.trim()).filter((id) => id && id !== "_" && id !== "-"));
    }
  }
  return { values, foodCeiling: miscNumber(values, "FoodCeiling"), equivalents };
}

/** One key as a number — the first field if it is a comma list, null if absent or unreadable. */
export function miscNumber(values: Map<string, string>, key: string): number | null {
  const raw = values.get(key);
  if (raw === undefined) return null;
  const n = Number.parseFloat(raw.split(",")[0]);
  return Number.isFinite(n) ? n : null;
}
