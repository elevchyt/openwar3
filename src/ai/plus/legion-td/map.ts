import { ArmorType, AttackType } from "../../../data/enums";

// Computer+ on Legion TD — what the MAP is, read off what it SHOWS (docs/legion-td-ai.md).
//
// Team OZE's Legion TD (11.x, and the 11.4 copies W3Champions hosts) is a LUA map whose script has
// been through an obfuscator: `war3map.lua` is two megabytes of `X[0X003d15]` with not one function,
// global or string of the game left readable in it. So nothing here is a script NAME, as it is for
// every other map Computer+ plays (extreme-candy-war/map.ts, mini-dota/map.ts). What the AI knows of the game it
// reads the way a person does:
//
//  - the MAP'S NAME, which every copy states in its w3i ("Legion TD |cffFFcc0011.5-beta5 Team OZE|r",
//    "Legion TD 11.4-hf9 pracmi W3C …") — the one thing left to tell the map by;
//  - the OBJECT DATA, which is not obfuscated: a tower is a building of class `ancient` whose
//    fighter is the `giant` unit of the same NAME (the Sentry tower `h08N` and its Sentry `h08M`);
//    a send is a unit a Barracks sells for lumber whose tooltip says "+N income";
//  - the TEXT the script prints for everybody — "LEVEL 3: 100 Scorpions (250 hp, 15.0-16.0 Normal
//    attack [0.90 as], 3 Medium armor, …)" and "You have 42 seconds to prepare for LEVEL 2" — which
//    is how a person learns what is coming, and so how this does;
//  - the TECH TREE the script drives: a tower can be placed only while the "Round In Progress"
//    token stands (its `Requires`), and the hand of a Prophet Random mode is the builds whose
//    `SetPlayerTechMaxAllowed` is not 0 — both of which `canMake` already answers.

/** The w3i name of a Legion TD map, colour codes and all. */
const LEGION_TD_NAME = /\blegion\s*td\b/i;

/** WC3's `|cAARRGGBB` / `|r` colour codes and `|n` line breaks, taken out of a game string. */
export function stripColour(text: string): string {
  return text.replace(/\|c[0-9a-f]{8}/gi, "").replace(/\|r/gi, "").replace(/\|n/gi, "\n");
}

/** Is this map — by its w3i NAME, the one thing its obfuscated script leaves to read — Legion TD? */
export function isLegionTdName(name: string): boolean {
  return LEGION_TD_NAME.test(stripColour(name));
}

/**
 * The BUILDER seats: the eight the map declares "user" (w3i player type 1), four a side — West
 * 0–3, East 4–7 (its forces "West Legion"/"East Legion"). Seats 8–15 are the map's own computers,
 * "West Legion 1" … "East Legion 4", and they are not players at all: every fighter a builder's
 * towers turn into belongs to one of them, and the script moves them. A lobby that seats
 * Computer+ there (it does — they are computer slots) seats nobody Computer+ plays.
 */
export const LEGION_TD_SEATS: ReadonlySet<number> = new Set([0, 1, 2, 3, 4, 5, 6, 7]);

// ------------------------------------------------------------------------------------------------
//  What the script prints
// ------------------------------------------------------------------------------------------------

/** One level as the script announces it. */
export interface LevelInfo {
  level: number;
  /** How many of them come down one lane. */
  count: number;
  /** "Scorpions" — the creep's name as printed (plural). */
  name: string;
  hp: number;
  /** One creep's damage a second: the middle of its printed range over its printed cooldown
   *  ("10.0-14.0 … [0.90 as]" is 12 every 0.9 s). */
  dps: number;
  /** Their blow, by the map's own words (null = a word this does not know). */
  attack: AttackType | null;
  /** Their armour, by the map's own words (null = a word this does not know). */
  armor: ArmorType | null;
  armorValue: number;
}

/**
 * The map's attack words → the damage table's rows. "Normal" is WC3's `normal` (the map's own
 * `DamageBonusNormal` row is its "90% to Light, 120% to Medium …" tip), "Piercing" is `pierce`.
 */
export function attackOfWord(word: string): AttackType | null {
  const w = word.trim().toLowerCase();
  if (w.startsWith("normal") || w === "melee") return AttackType.Normal;
  if (w.startsWith("pierc")) return AttackType.Pierce;
  if (w.startsWith("siege")) return AttackType.Siege;
  if (w.startsWith("magic")) return AttackType.Magic;
  if (w.startsWith("chaos")) return AttackType.Chaos;
  if (w.startsWith("spell") || w.startsWith("pure")) return AttackType.Spells;
  if (w.startsWith("hero") || w.startsWith("king")) return AttackType.Hero;
  return null;
}

/**
 * The map's armour words → the damage table's columns. They are the World Editor's names
 * (Unarmored = `none`, Light = `small`, Heavy = `large`) and the map's own two (`war3mapSkin.txt`
 * names `divine` "Enchanted" and `hero` "King").
 */
export function armorOfWord(word: string): ArmorType | null {
  const w = word.trim().toLowerCase();
  if (w.startsWith("unarmo") || w === "none") return ArmorType.None;
  if (w.startsWith("light") || w === "small") return ArmorType.Small;
  if (w.startsWith("medium")) return ArmorType.Medium;
  if (w.startsWith("heavy") || w === "large") return ArmorType.Large;
  if (w.startsWith("normal")) return ArmorType.Normal;
  if (w.startsWith("fort")) return ArmorType.Fort;
  if (w.startsWith("enchant") || w.startsWith("divine")) return ArmorType.Divine;
  if (w.startsWith("hero") || w.startsWith("king")) return ArmorType.Hero;
  return null;
}

const LEVEL_LINE = /LEVEL\s*(\d+)\s*:\s*(\d+)\s+([^(\n]+?)\s*\(\s*([\d.]+)\s*hp\s*,\s*([\d.]+)\s*-\s*([\d.]+)\s+([A-Za-z]+)\s+attack\s*(?:\[\s*([\d.]+)\s*as\s*\])?[^,]*,\s*(-?[\d.]+)\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+armor/i;

/**
 * "LEVEL 3: 100 Scorpions (250 hp, 15.0-16.0 Normal attack [0.90 as], 3 Medium armor, 5g per kill
 * …)" — printed as the level starts and, a level ahead, under "You have N seconds to prepare for".
 */
export function readLevelLine(text: string): LevelInfo | null {
  const m = LEVEL_LINE.exec(stripColour(text).replace(/\s+/g, " "));
  if (!m) return null;
  const cooldown = m[8] ? Number(m[8]) : 1;
  return {
    level: Number(m[1]), count: Number(m[2]), name: m[3].trim(), hp: Number(m[4]),
    dps: (Number(m[5]) + Number(m[6])) / 2 / (cooldown > 0 ? cooldown : 1),
    attack: attackOfWord(m[7]), armor: armorOfWord(m[10]), armorValue: Number(m[9]),
  };
}

/** The PREPARATION a level is announced with: "You have 42 seconds to prepare for LEVEL 2", and the
 *  first one, "You have 80 seconds until level 1 begins." → the level and the seconds left. */
export function readPrepLine(text: string): { level: number; seconds: number } | null {
  const t = stripColour(text).replace(/\s+/g, " ");
  const m = /You have\s+(\d+)\s+seconds?\s+(?:to prepare for|until)\s+level\s+(\d+)/i.exec(t);
  return m ? { level: Number(m[2]), seconds: Number(m[1]) } : null;
}

/** "Level Finished" — every lane of the level is done. */
export function isLevelFinished(text: string): boolean {
  return /\blevel\s+finished\b/i.test(stripColour(text));
}

/** "Units have been distributed" — the towers have become fighters and the level is on. */
export function isLevelStart(text: string): boolean {
  return /\bunits have been distributed\b/i.test(stripColour(text));
}

/** "+12 income" in a tooltip — what a send or a King upgrade adds to the purse paid each level. */
export function incomeOf(tooltip: string): number {
  const m = /\+\s*(\d+)\s*income/i.exec(stripColour(tooltip));
  return m ? Number(m[1]) : 0;
}

/** Is this ware one of the King's own upgrades rather than a send? Read off its NAME
 *  ("Upgrade King Hit Points", "King's Purge Upgrade", "Royal Presence"). */
export function isKingWare(name: string): boolean {
  return /\bking\b|presence/i.test(stripColour(name));
}

/** Which of the King's upgrades a ware is, by its name — and how many in one (the "x5" rows). */
export function kingWareKind(name: string): { kind: "hp" | "attack" | "regen" | "other"; times: number } {
  const n = stripColour(name).toLowerCase();
  const x = /\bx\s*(\d+)\b/.exec(n);
  const times = x ? Number(x[1]) : 1;
  if (/hit points|\bhp\b/.test(n)) return { kind: "hp", times };
  if (/attack|damage/.test(n)) return { kind: "attack", times };
  if (/regen/.test(n)) return { kind: "regen", times };
  return { kind: "other", times };
}

// ------------------------------------------------------------------------------------------------
//  Geometry
// ------------------------------------------------------------------------------------------------

export interface Pt {
  x: number;
  y: number;
}

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Where the FRONT ROW goes, relative to where the builder is put down: the builder stands at the
 * spawn end of its lane (Red's Prophet at (−7090, 4050), its column running from y 512 to 5120 and
 * its wave coming in over the top), so the front row is laid a little toward that end and the rows
 * behind it run back toward the middle of the column, where both of its lanes leave for the King.
 * Measured, not stated anywhere. The wave itself appears further out still — Level 1's Crabs came in
 * at y ≈ 5590, past the column's end — and that is measured off the first wave (`LaneFrame.spawnY`).
 */
export const SPAWN_ABOVE_BUILDER = 600;

/** How far back from the guessed spawn the front row stands (so 150 toward the spawn from where the
 *  builder was put down). Ours: inside the column, with the whole lane behind it to fight in. */
export const FRONT_GAP = 450;

/** One tower's slot on the build grid: a 4×4 pathing footprint, 128 world units a side. */
export const SLOT = 128;
