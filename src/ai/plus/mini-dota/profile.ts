import { MELEE_INSANE, MELEE_NEWBIE, MELEE_NORMAL } from "../../ids";

// Computer+ on Mini Dota — what a DIFFICULTY is.
//
// The same contract as every other Computer+ profile (plus/profile.ts, extreme-candy-war/profile.ts): no
// difficulty cheats, none sees through the fog, none is handed gold, and the three of them differ
// only in how often they look, what they read in what they see, and how cleanly they execute it.
// None of these numbers is Warcraft III's — nothing in the install describes a lane player.

export interface MiniDotaProfile {
  readonly difficulty: number;
  // --- reaction
  /** Seconds between decision passes — how often it LOOKS. */
  readonly think: number;

  // --- the lane
  /** Does it stand behind its creeps at the reach of its weapon, rather than walk with them? */
  readonly spacing: boolean;
  /** Does it time its blow to land the KILL on a creep? (The map's bounty — `RewardKill` — goes to
   *  whoever lands it and to nobody else.) */
  readonly lastHit: boolean;
  /** How far out its estimate of a creep's life is, as a fraction — what makes it miss. */
  readonly hitError: number;
  /** How long it holds its blow for a creep about to come into range of one, as a share of its
   *  weapon's own cooldown (0 = it just swings at what is there between two kills). */
  readonly patience: number;
  /** Does it kill its OWN dying creeps, so that the enemy is not paid for them? */
  readonly deny: boolean;

  // --- fighting heroes
  /** Enemy hero life fraction under which it commits to the kill. */
  readonly killHp: number;
  /** How far it follows a fleeing hero. */
  readonly chase: number;
  /** Does it weigh a fight — both sides' heroes, towers, what its spells can do — before it goes? */
  readonly readsFights: boolean;
  /** Does it go on the hero an ally is already on? */
  readonly focus: boolean;
  /** Does it take a free swing at an enemy hero in reach, and step back out? */
  readonly harass: boolean;
  /** Does a ranged hero walk between its shots — away from a melee one, after a fleeing one? */
  readonly kites: boolean;

  // --- together (team.ts)
  /** Does it call a STRIKE — the side's spells and swings on one enemy hero at the same moment? And
   *  how far past his life the sum has to come out. */
  readonly strikes: boolean;
  readonly strikeMargin: number;
  /** Does it take jungle camps with its side? And the share of the party's life one may cost. */
  readonly jungle: boolean;
  readonly campToll: number;

  // --- spells
  /** The share of its mana it keeps for fighting heroes: below it no spell goes on a creep. */
  readonly waveMana: number;
  /** The least creeps an area spell has to catch to be worth throwing at a wave. */
  readonly waveCatch: number;
  /** The mana share above which it throws a spell at a hero it is only trading with. */
  readonly harassMana: number;

  // --- staying alive
  readonly retreatHp: number;
  readonly returnHp: number;
  /** Mana share it goes home at, when there is nothing left to drink (0 = never goes for mana). */
  readonly retreatMana: number;
  /** Does it keep out of a tower's reach unless its creeps are in front of it? */
  readonly towerSense: boolean;
  /** Does it step back when creeps or a tower turn on it? */
  readonly shedsAggro: boolean;
  /** Does it walk somewhere SAFE before it drinks a salve or a clarity, and stay out of reach until
   *  it has finished? Both stop the moment their drinker is hit (docs/items.md `AIrg`). */
  readonly safeSip: boolean;
  /** Life and mana shares it drinks at. */
  readonly sipHp: number;
  readonly sipMana: number;

  // --- spending
  /** How exactly it picks for its hero: 1 = always the best thing on the shelf for it, 0 = any of
   *  the things that suit it. At every difficulty an item has to suit the hero (items.ts). */
  readonly shopSkill: number;
  /** Does it walk home to spend a full purse, rather than only when it is there anyway? */
  readonly shopTrips: boolean;
  /** Does it use the shops out in the jungle — and how many hired units does it keep? */
  readonly market: boolean;
  readonly hires: number;
  /** Salves and clarities it carries. */
  readonly sips: number;
}

/** Easy — knows the buttons. Walks with its creeps, swings at whatever is nearest, throws its
 *  spells on sight, fights until it is nearly dead and drinks in the middle of it. */
export const MINI_DOTA_EASY: MiniDotaProfile = {
  difficulty: MELEE_NEWBIE, think: 1.0,
  spacing: false, lastHit: false, hitError: 0.6, patience: 0, deny: false,
  killHp: 0.12, chase: 350, readsFights: false, focus: false, harass: false, kites: false,
  strikes: false, strikeMargin: 2, jungle: false, campToll: 0,
  waveMana: 0, waveCatch: 1, harassMana: 0,
  retreatHp: 0.2, returnHp: 0.6, retreatMana: 0, towerSense: false, shedsAggro: false, safeSip: false, sipHp: 0.4, sipMana: 0.15,
  shopSkill: 0, shopTrips: false, market: false, hires: 0, sips: 1,
};

/** Normal — has played the map. Stays behind its creeps, goes for last hits and gets a good part of
 *  them, denies what is put in front of it, backs off from a tower, drinks behind its line. */
export const MINI_DOTA_NORMAL: MiniDotaProfile = {
  difficulty: MELEE_NORMAL, think: 0.45,
  spacing: true, lastHit: true, hitError: 0.3, patience: 0.4, deny: true,
  killHp: 0.28, chase: 650, readsFights: true, focus: true, harass: true, kites: false,
  strikes: true, strikeMargin: 1.25, jungle: true, campToll: 0.45,
  waveMana: 0.6, waveCatch: 3, harassMana: 0.7,
  retreatHp: 0.3, returnHp: 0.85, retreatMana: 0.1, towerSense: true, shedsAggro: true, safeSip: true, sipHp: 0.6, sipMana: 0.4,
  shopSkill: 0.6, shopTrips: true, market: true, hires: 2, sips: 1,
};

/** Insane — good at it. Reads the wave a second ahead, lands last hits and denies, adds up what its
 *  spells and its friends can do before it commits, walks between its shots, and is never hit while
 *  it drinks. */
export const MINI_DOTA_INSANE: MiniDotaProfile = {
  difficulty: MELEE_INSANE, think: 0.15,
  spacing: true, lastHit: true, hitError: 0, patience: 1, deny: true,
  killHp: 0.42, chase: 1000, readsFights: true, focus: true, harass: true, kites: true,
  strikes: true, strikeMargin: 1.05, jungle: true, campToll: 0.55,
  waveMana: 0.55, waveCatch: 3, harassMana: 0.5,
  retreatHp: 0.33, returnHp: 0.88, retreatMana: 0.1, towerSense: true, shedsAggro: true, safeSip: true, sipHp: 0.65, sipMana: 0.4,
  shopSkill: 1, shopTrips: true, market: true, hires: 3, sips: 1,
};

/** The profile a lobby difficulty seats — anything unrecognised plays Normal. */
export function miniDotaProfile(difficulty: number): MiniDotaProfile {
  return difficulty === MELEE_NEWBIE ? MINI_DOTA_EASY : difficulty === MELEE_INSANE ? MINI_DOTA_INSANE : MINI_DOTA_NORMAL;
}
