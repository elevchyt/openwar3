import { MELEE_INSANE, MELEE_NEWBIE, MELEE_NORMAL } from "../../ids";

// Computer+ on Legion TD — what a DIFFICULTY is.
//
// The same contract as every other Computer+ profile (plus/profile.ts, mini-dota/profile.ts): no
// difficulty cheats, none is handed gold or lumber, none sees anything a person in its seat could
// not, and the three differ only in how well they read what is coming, how well they spend, and how
// well they talk. NONE of these numbers is Warcraft III's or the map's — the map describes a wave,
// not a player. Where a number comes from the community's own advice it says so: legionladder.com's
// "Legion TD Beginners Guide" (the wisp pace, the value a lane wants at each level, saving and
// sending on alternate levels) and the Team OZE replays it links to.

export interface LegionTdProfile {
  readonly difficulty: number;
  /** Seconds between decision passes — how often it LOOKS. */
  readonly think: number;

  // --- the hold
  /** How much of the guide's lane VALUE it aims for at each level (1 = the guide's own figure). */
  readonly valueScale: number;
  /** How much more it aims for after a level it LEAKED — compounding, and decaying back by half
   *  each level it holds cleanly. */
  readonly leakBoost: number;
  /** Does it price a tower against the level the script ANNOUNCED — its armour against our blows,
   *  its blow against our armour — rather than against an average wave? */
  readonly counters: boolean;
  /** How exactly it picks: 1 = always the best value for gold, 0 = any of the affordable ones. */
  readonly pickSkill: number;
  /** Does it UPGRADE a tower when that is the better value, rather than only ever buy new ones? */
  readonly upgrades: boolean;
  /** Does it put its melee fighters in FRONT and its ranged ones behind them (the guide's
   *  "frontline toward the creeps")? Without it a tower goes wherever is free. */
  readonly formation: boolean;
  /** The share of its value it wants standing in the front row as melee, when the hand allows. */
  readonly frontShare: number;

  // --- the economy
  /** Workers (wisps) it wants by the START of each level, indexed from level 1 — the guide's
   *  pace: "2/0 at level 1 → 4/1 at 2 → 5–7/1 at 3 → 9–10/2 at 4". The last entry holds after. */
  readonly wispPace: readonly number[];
  /** Lumber upgrades it wants by the start of each level, the same way. */
  readonly upgradePace: readonly number[];
  /** Does it spend on its economy only once the lane's value is where it wants it (the guide's
   *  "hold first")? Without it, eco and towers take turns. */
  readonly holdFirst: boolean;

  // --- lumber
  /** Does it keep to the team's send rhythm (send on the called level, save on the others)?
   *  Without it it sends whenever it has the lumber. */
  readonly rhythm: boolean;
  /** The share of its lumber it keeps back for the King when it sends. */
  readonly kingReserve: number;
  /** The King's life share under which it buys the King hit points by itself. */
  readonly kingHp: number;
  /** Does it CALL the sends for its team (when it is the team's caller)? */
  readonly calls: boolean;
  /** Does it answer a person's call (send, save, king)? */
  readonly obeys: boolean;
  /** How often it reports its lane and its economy, as a chance per level (0 = never). */
  readonly reports: number;
}

/** Easy — knows the buttons. Builds whatever it can afford wherever there is room, sends whenever
 *  it has lumber, and buys a few wisps when it remembers to. */
export const LEGION_TD_EASY: LegionTdProfile = {
  difficulty: MELEE_NEWBIE, think: 2.0,
  valueScale: 0.75, leakBoost: 0.05, counters: false, pickSkill: 0, upgrades: false, formation: false, frontShare: 0,
  wispPace: [1, 2, 3, 4, 5, 6], upgradePace: [0], holdFirst: false,
  rhythm: false, kingReserve: 0, kingHp: 0.3, calls: false, obeys: true, reports: 0.2,
};

/** Normal — has played the map. Holds first, keeps the guide's wisp pace a step behind, prices its
 *  towers against the announced level, sends when the team does. */
export const LEGION_TD_NORMAL: LegionTdProfile = {
  difficulty: MELEE_NORMAL, think: 1.0,
  valueScale: 0.95, leakBoost: 0.15, counters: true, pickSkill: 0.6, upgrades: true, formation: true, frontShare: 0.35,
  wispPace: [2, 3, 5, 7, 9, 10], upgradePace: [0, 1, 1, 2, 3, 4], holdFirst: true,
  rhythm: true, kingReserve: 0.15, kingHp: 0.5, calls: true, obeys: true, reports: 0.5,
};

/** Insane — good at it. The guide's own pace, the best tower for the gold against the wave it can
 *  read, a melee front and its ranged behind, greed when the lane is safe and a correction the level
 *  after a leak. */
export const LEGION_TD_INSANE: LegionTdProfile = {
  difficulty: MELEE_INSANE, think: 0.5,
  valueScale: 1.0, leakBoost: 0.25, counters: true, pickSkill: 1, upgrades: true, formation: true, frontShare: 0.4,
  wispPace: [2, 4, 6, 9, 10, 10], upgradePace: [0, 1, 1, 2, 3, 4, 5, 6], holdFirst: true,
  rhythm: true, kingReserve: 0.2, kingHp: 0.6, calls: true, obeys: true, reports: 0.7,
};

/** The profile a lobby difficulty seats — anything unrecognised plays Normal. */
export function legionTdProfile(difficulty: number): LegionTdProfile {
  return difficulty === MELEE_NEWBIE ? LEGION_TD_EASY : difficulty === MELEE_INSANE ? LEGION_TD_INSANE : LEGION_TD_NORMAL;
}

/**
 * The lane VALUE (gold in its towers) a level wants — the guide's figures for an x3 4v4 game,
 * "~650–750 at level 1, ~1000–1100 at level 2, ~1600–2000 at level 4, ~2000–2400 at level 5,
 * ~2550–2900 at level 6", taken at the middle and carried on past level 6 by the last step
 * between them, which is what the replays' later levels keep to. Scaled per difficulty; a leak
 * raises it (`LegionTdProfile.leakBoost`).
 */
const GUIDE_VALUE = [700, 1050, 1450, 1800, 2200, 2700] as const;
export function laneValueFor(level: number): number {
  if (level <= 1) return GUIDE_VALUE[0];
  if (level <= GUIDE_VALUE.length) return GUIDE_VALUE[level - 1];
  return GUIDE_VALUE[GUIDE_VALUE.length - 1] + (level - GUIDE_VALUE.length) * 450;
}

/** What a pace table asks for at a level (1-based), its last entry holding after it ends. */
export function paceAt(pace: readonly number[], level: number): number {
  if (!pace.length) return 0;
  return pace[Math.min(pace.length, Math.max(1, level)) - 1];
}

/** Is `level` one the team SENDS on, by the guide's rhythm ("send for 3, 5, 7 — save on the even
 *  ones")? Level 1 and 2 are nobody's: there is no lumber yet. */
export function isSendLevel(level: number): boolean {
  return level >= 3 && level % 2 === 1;
}
