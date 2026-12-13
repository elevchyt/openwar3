import type { ArmorType, AttackType } from "../../../data/enums";
import type { AbilityLevel } from "../../../data/abilities";
import { nukeBurst } from "../casting";
import type { Pt } from "./map";

// Computer+ on Mini Dota — what a SIDE does together: kill one enemy hero at once, and take a camp of
// the jungle. The sums and the words are here, the standing orders in index.ts.
//
// The computers of a side share one board — who is going in on whom, which camp, who has gone where —
// and say on the allies channel what is on it, so that a person on the side can come along or call one
// himself. Nothing on the board is knowledge a side could not have: a strike names a hero somebody is
// looking at, a camp counts as standing until somebody of the side has seen it empty.
//
// None of the numbers are Warcraft III's: nothing in the install describes a lane player.

// --- a strike ------------------------------------------------------------------------------------

/** "Focus the Lich." Every computer near enough stops what it is at, closes in holding its spells,
 *  and lets them all go together at `goAt`. */
export interface Strike {
  readonly army: number;
  /** The seat that called it: a computer, or a person who named a hero. */
  readonly from: number;
  readonly targetId: number;
  readonly goAt: number;
  readonly until: number;
  members: number[];
  /** When somebody of the side last saw him. */
  seenAt: number;
}

/** What one hero brings to a strike. */
export interface Blow {
  /** What its ready spells take off at the press, paid for out of the bar it has. */
  readonly nukes: number;
  /** Its swings as damage a second, through his armour. */
  readonly dps: number;
  /** Seconds before it can swing at him. */
  readonly walk: number;
}

/**
 * The spells a lane hero is killed with that the shared caster has no price for: its own table
 * (casting.ts `NUKE_BURST`) answers "may this be spent on a worker" and leaves out every spell that
 * is thrown for its stun or along a line. The damage is DataA in all of them but Impale's, which is
 * DataC (`Units\AbilityMetaData.slk`: Htb1, which the Firebolt shares, Ctb1, Ucs1, which the breaths
 * share, Osh1, Htc1, Wrs1, Efk1; and Uim3).
 */
const ALSO_HURTS: Readonly<Record<string, number>> = { AHtb: 0, ANfb: 0, ACtb: 0, AUcs: 0, AOsh: 0, AHtc: 0, AOws: 0, AEfk: 0, ANbf: 0, AUim: 2 };

/** What this spell takes off a HERO at the press. Nothing, for Transmute, which the shared table has as
 *  the whole of its victim: it is refused to heroes. */
export function burstOnHero(code: string, lvl: AbilityLevel): number {
  const col = ALSO_HURTS[code];
  const dmg = col === undefined ? nukeBurst(code, lvl) : lvl.data[col];
  return Number.isFinite(dmg) ? dmg : 0;
}

/** Heroes take less than the whole of a spell. */
const SPELL_ON_HERO = 0.75;

/** What a strike takes off in its first `window` seconds. */
export function strikeDamage(blows: readonly Blow[], window: number): number {
  let sum = 0;
  for (const b of blows) sum += b.nukes * SPELL_ON_HERO + b.dps * Math.max(0, window - b.walk);
  return sum;
}

/** How long they all swing at him before he is out of reach: longer when one of them can hold him. */
export const STRIKE_WINDOW = 3;
export const STRIKE_HELD = 1.5;
/** Nobody waits longer than this for the rest to come up; and a strike that has not killed by then is over. */
export const STRIKE_GATHER = 1.8;
export const STRIKE_TIME = 8;
/** How far off a hero is still part of one; and how close it comes before the word is given. */
export const STRIKE_REACH = 1150;
export const STRIKE_CLOSE = 750;
/** Seconds between two strikes of a side; lost from sight this long, he has got away. */
export const STRIKE_GAP = 5;
export const STRIKE_LOST = 1.5;

// --- a camp --------------------------------------------------------------------------------------

/** A creep as the side remembers it. */
export interface CampCreep {
  readonly level: number;
  readonly hp: number;
  readonly dps: number;
  readonly attack: AttackType;
  readonly armorType: ArmorType;
  readonly armor: number;
  /** Out of reach of a weapon that only strikes the ground. */
  readonly flying: boolean;
}

export interface Camp extends Pt {
  roster: CampCreep[];
  /** For each army: when it first saw the camp empty. No entry is "standing, as far as we know". */
  readonly emptyAt: Record<number, number>;
}

export type HuntPhase = "gather" | "fight" | "loot";

/** A side's outing to one camp. */
export interface Hunt {
  readonly army: number;
  readonly camp: number;
  readonly from: number;
  members: number[];
  phase: HuntPhase;
  phaseAt: number;
  /** The creep they are all on. */
  focus: number;
  /** The clock the first of them arrived at, or -1. */
  firstAt: number;
  /** The clock a creep was last seen there. */
  seenAt: number;
  /** Has one of the party said it is coming? */
  answered: boolean;
}

/** Creeps whose posts are this near each other are one camp. The map's own camps spread over 500 and
 *  stand 1500 and more apart. */
export const CAMP_SPREAD = 750;
/** Where a party waits for the rest of it: out of every creep's acquisition. */
export const CAMP_MUSTER = 850;
/** A camp seen empty is taken to be back after this long. 1.4.3 puts each creep back after 120 s and
 *  the Granite Golem after 240 (`Trig_Granite_Golem_Actions`). */
export const CAMP_BACK = 180;
export const HUNT_GAP = 40;
export const GATHER_TIME = 30;
export const HUNT_TIME = 70;
export const LOOT_TIME = 12;
/** The longest fight a side leaves its lane for, as it is added up: the real one runs longer, with a
 *  shaman healing and somebody stepping back. */
export const CAMP_SECONDS = 32;

/** One hero against the camp: its life, and its swings through the creeps' armour. */
export interface Hunter { readonly hp: number; readonly dps: number }

/**
 * WHAT A CAMP WOULD COST: how long it takes, and what share of the party's life. Everybody is on one
 * creep at a time, the one with the most bite for its life first, so each creep deals its damage until
 * its turn has come.
 */
export function campCost(party: readonly Hunter[], camp: ReadonlyArray<{ readonly hp: number; readonly dps: number }>): { seconds: number; toll: number } {
  const dps = party.reduce((n, h) => n + h.dps, 0);
  const life = party.reduce((n, h) => n + h.hp, 0);
  if (dps <= 0 || life <= 0) return { seconds: Infinity, toll: Infinity };
  let t = 0;
  let taken = 0;
  for (const c of [...camp].sort((p, q) => q.dps / q.hp - p.dps / p.hp)) {
    t += c.hp / dps;
    taken += c.dps * t;
  }
  return { seconds: t, toll: taken / life };
}

/** Where a camp is, as a player says it: "top left", "bottom". */
export function placeOf(camp: Pt, lane: { readonly y: number; readonly mid: number }): string {
  const row = camp.y > lane.y ? "top" : "bottom";
  const off = camp.x - lane.mid;
  return Math.abs(off) < 800 ? `${row} middle` : `${row} ${off < 0 ? "left" : "right"}`;
}

/** What a PERSON asked about the jungle: to take a camp (`where` is whatever of "top left" he said),
 *  or to leave it. Null for anything else — a report that a camp is done included. */
export function readCampCall(text: string): { go: boolean; where: readonly string[] } | null {
  const said = ` ${text.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
  if (!/ (camps?|jungle|jungling|neutrals|creep camp|golems?) /.test(said)) return null;
  if (/ (leave|leaving|stop|dont|don t|not|no|forget|skip) /.test(said)) return { go: false, where: [] };
  if (/ (help|way|omw|brb|shops?|shopping|done|cleared|empty|dead|gone|later|was|they|enemy|im|i m) /.test(said)) return null;
  const where: string[] = [];
  if (/ (top|north|upper|up) /.test(said)) where.push("top");
  if (/ (bot|bottom|south|lower|down) /.test(said)) where.push("bottom");
  if (/ (left|west) /.test(said)) where.push("left");
  if (/ (right|east) /.test(said)) where.push("right");
  if (/ (mid|middle|center|golems?) /.test(said)) where.push("middle");
  return { go: true, where };
}
