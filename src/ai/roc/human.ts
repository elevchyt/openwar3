import type { AiPlayer } from "../aiPlayer";
import type { MeleeScript } from "../script";
import {
  ARCHMAGE, AVATAR, AVIARY, BARRACKS, BASH, BLACKSMITH, BLIZZARD, BRILLIANCE_AURA, CASTLE,
  COPTER, DEVOTION_AURA, DIVINE_SHIELD, FOOTMAN, FOOTMEN, GRYPHON, GUARD_TOWER, HOLY_BOLT,
  HOUSE, HUMAN_ALTAR, KEEP, KNIGHT, LUMBER_MILL, MASS_TELEPORT, MELEE_NEWBIE, MORTAR, MTN_KING,
  PALADIN, PEASANT, PRIEST, RESURRECTION, RIFLEMAN, RIFLEMEN, SANCTUM, SORCERESS, TANK,
  THUNDER_BOLT, THUNDER_CLAP, TOWN_HALL, UPG_ARMOR, UPG_BOMBS, UPG_BREEDING, UPG_DEFEND,
  UPG_GUN_RANGE, UPG_HAMMERS, UPG_LEATHER, UPG_MASONRY, UPG_MELEE, UPG_PRAYING, UPG_RANGED,
  UPG_SENTINEL, UPG_SORCERY, UPG_WOOD, WATCH_TOWER, WATER_ELEMENTAL, WORKSHOP,
} from "../ids";
import { HUMAN_AI } from "../human";

// Reign of Chaos's `Melee_V0\Scripts\human.ai`, ported function for function. A different
// strategy from the expansion's (src/ai/human.ts): Footmen massed to five before the first wave,
// the army bought as FOOD POOLS (`FoodPool`, `basic_ranged`) rather than unit counts, the tech
// gated on how many Farms stand (`forces_sequence`), and a second hero bought late, after the
// Keep, the towers and the first expansion.

/** `startup` — human.ai's one per-player latch: the opening holds at ten food of Footmen until
 *  five of them stand, and never again once it has let go. */
const STARTUP = "roc.human.startup";

/** `set_skills` — human.ai 34–121. Slots 1 and 2 only: RoC never trains a third hero. */
function setSkills(ai: AiPlayer): void {
  ai.setSkillArray(1, PALADIN, [HOLY_BOLT, DEVOTION_AURA, HOLY_BOLT, DIVINE_SHIELD, HOLY_BOLT,
    RESURRECTION, DEVOTION_AURA, DEVOTION_AURA, DIVINE_SHIELD, DIVINE_SHIELD]);
  ai.setSkillArray(2, PALADIN, [HOLY_BOLT, DIVINE_SHIELD, HOLY_BOLT, DEVOTION_AURA, HOLY_BOLT,
    RESURRECTION, DEVOTION_AURA, DEVOTION_AURA, DIVINE_SHIELD, DIVINE_SHIELD]);
  ai.setSkillArray(1, MTN_KING, [THUNDER_BOLT, BASH, THUNDER_BOLT, THUNDER_CLAP, THUNDER_BOLT,
    AVATAR, BASH, BASH, THUNDER_CLAP, THUNDER_CLAP]);
  ai.setSkillArray(2, MTN_KING, [THUNDER_BOLT, BASH, THUNDER_BOLT, THUNDER_CLAP, THUNDER_BOLT,
    AVATAR, BASH, BASH, THUNDER_BOLT, THUNDER_BOLT]);
  ai.setSkillArray(1, ARCHMAGE, [WATER_ELEMENTAL, BRILLIANCE_AURA, WATER_ELEMENTAL, BLIZZARD,
    WATER_ELEMENTAL, MASS_TELEPORT, BRILLIANCE_AURA, BRILLIANCE_AURA, BLIZZARD, BLIZZARD]);
  ai.setSkillArray(2, ARCHMAGE, [WATER_ELEMENTAL, BRILLIANCE_AURA, WATER_ELEMENTAL,
    BRILLIANCE_AURA, WATER_ELEMENTAL, MASS_TELEPORT, BRILLIANCE_AURA, BLIZZARD, BLIZZARD, BLIZZARD]);
}

/** `setup_force`'s two waiting loops — human.ai 130–140: `AwaitMeleeHeroes()`, then five
 *  Footmen, or six food of Footmen and Knights (a Knight counting two). */
function waveGate(ai: AiPlayer): boolean {
  if (!ai.awaitMeleeHeroes()) return false;
  const foot = ai.countDone(FOOTMAN);
  return foot >= 5 || foot + 2 * ai.countDone(KNIGHT) >= 6;
}

/** `setup_force` — human.ai 142–156. (`SetInitialWave(10)` is the FormGroup timeout, which the
 *  captain keeps as one flat number — see FORM_TIMEOUT.) */
function setupForce(ai: AiPlayer): void {
  ai.initMeleeGroup(); // InitAssaultGroup + RemoveInjuries
  ai.setAssaultGroup(1, 9, ai.heroId);
  ai.setAssaultGroup(0, 9, ai.heroId2);
  ai.setAssaultGroup(0, 9, FOOTMEN);
  ai.setAssaultGroup(0, 9, KNIGHT);
  ai.setAssaultGroup(0, 9, RIFLEMEN);
  ai.setAssaultGroup(0, 9, PRIEST);
  ai.setAssaultGroup(0, 9, SORCERESS);
  ai.setAssaultGroup(0, 9, GRYPHON);
  ai.setAssaultGroup(0, 9, COPTER);
  ai.setAssaultGroup(0, 9, MORTAR);
}

/** `init_booleans` — human.ai 195–235, read once per build pass. */
function initBooleans(ai: AiPlayer) {
  const castle = ai.countDone(CASTLE) > 0;
  const mill = ai.countDone(LUMBER_MILL) > 0;
  const smith = ai.countDone(BLACKSMITH) > 0;
  const barracks = ai.countDone(BARRACKS) > 0;
  const workshop = ai.countDone(WORKSHOP) > 0;
  const aviary = ai.countDone(AVIARY) > 0;
  const priest = ai.count(PRIEST);
  // Three caps on the ranged food pool, by which of the Workshop (once it has Castle or Bombs)
  // and the Aviary stand — the comments are the file's own food arithmetic.
  let maxRifle: number;
  let maxGyro: number;
  let maxGryphon: number;
  if (workshop && (castle || ai.upgradeLevel(UPG_BOMBS) > 0)) {
    if (aviary) [maxRifle, maxGyro, maxGryphon] = [0, 2, 2]; //  0 + 4 + 8 = 12
    else [maxRifle, maxGyro, maxGryphon] = [3, 1, 0]; //          9 + 2 + 0 = 11
  } else {
    if (aviary) [maxRifle, maxGyro, maxGryphon] = [1, 0, 2]; //  3 + 0 + 8 = 11
    else [maxRifle, maxGyro, maxGryphon] = [4, 0, 0]; //         12 + 0 + 0 = 12
  }
  return {
    gyro: ai.count(COPTER),
    gryphon: ai.count(GRYPHON),
    keep: ai.townCountDone(KEEP) > 0,
    castle, mill, smith, barracks, workshop, aviary,
    knights: barracks && mill && smith && castle,
    sanctum: ai.countDone(SANCTUM) > 0,
    priests: priest > 0,
    sorcery: ai.count(SORCERESS) > 0,
    maxRifle, maxGyro, maxGryphon,
  };
}
type Booleans = ReturnType<typeof initBooleans>;

/** `upgrade_sequence` — human.ai 240–320. */
function upgradeSequence(ai: AiPlayer, b: Booleans): void {
  if (b.barracks) {
    ai.setBuildUpgr(1, UPG_DEFEND);
    if (b.workshop) ai.setBuildUpgr(1, UPG_GUN_RANGE);
    if (b.knights) ai.setBuildUpgr(1, UPG_BREEDING);
  }

  if (b.smith) {
    for (const u of [UPG_MELEE, UPG_ARMOR, UPG_RANGED, UPG_LEATHER]) ai.setBuildUpgr(1, u);
    if (b.keep) {
      for (const u of [UPG_MELEE, UPG_ARMOR, UPG_RANGED, UPG_LEATHER]) ai.setBuildUpgr(2, u);
      if (b.castle) for (const u of [UPG_MELEE, UPG_ARMOR, UPG_RANGED, UPG_LEATHER]) ai.setBuildUpgr(3, u);
    }
  }

  if (b.sanctum && b.priests) {
    ai.setBuildUpgr(1, UPG_PRAYING);
    if (b.sorcery) ai.setBuildUpgr(1, UPG_SORCERY);
    if (b.castle && b.priests) {
      ai.setBuildUpgr(2, UPG_PRAYING);
      if (b.sorcery) {
        ai.setBuildUpgr(2, UPG_SORCERY);
        ai.setBuildUpgr(1, UPG_SENTINEL);
      }
    }
  }

  if (b.mill && b.keep) {
    ai.setBuildUpgr(1, UPG_WOOD);
    if (b.castle) {
      ai.setBuildUpgr(2, UPG_WOOD);
      ai.setBuildUpgr(2, UPG_MASONRY);
    }
  }

  if (b.workshop && b.gyro > 0) ai.setBuildUpgr(1, UPG_BOMBS);
  if (b.aviary && b.gryphon > 0) ai.setBuildUpgr(1, UPG_HAMMERS);
}

/**
 * `basic_ranged` — human.ai 325–354: a pool of `food` spent on Riflemen (3), Flying Machines
 * (2) and Gryphon Riders (4), each capped by `init_booleans`.
 *
 * `C_rifle` is read off `GetUnitCount(COPTER)` in the file, not off the Riflemen — a slip in
 * Blizzard's script, kept, because it is what the RoC computer actually does: the Gyrocopter
 * and Gryphon rows count Flying Machines where they meant Riflemen.
 */
function basicRanged(ai: AiPlayer, b: Booleans, food: number): void {
  const cRifle = ai.count(COPTER);
  const rifle = Math.min(Math.trunc((food - 2 * b.gyro - 4 * b.gryphon) / 3), b.maxRifle);
  const gyro = Math.min(Math.trunc((food - 3 * cRifle - 4 * b.gryphon) / 2), b.maxGyro);
  const gryphon = Math.min(Math.trunc((food - 3 * cRifle - 2 * b.gyro) / 4), b.maxGryphon);
  ai.setBuildUnit(rifle, RIFLEMAN);
  ai.setBuildUnit(gyro, COPTER);
  ai.setBuildUnit(gryphon, GRYPHON);
}

/** `forces_sequence` — human.ai 359–398: the later army, one tier per Farm. */
function forcesSequence(ai: AiPlayer, b: Booleans): void {
  const farms = ai.countDone(HOUSE) + 2 * ai.townCountDone(TOWN_HALL);

  if (farms < 9) return;
  if (b.knights) ai.setBuildUnit(Math.trunc((8 - ai.count(FOOTMAN)) / 2), KNIGHT);

  if (farms < 10) return;
  if (b.workshop) ai.setBuildUnit(2, MORTAR);

  if (farms < 11) return;
  if (b.sanctum) ai.setBuildUnit(3, PRIEST);
  if (farms < 12) return;
  if (b.sanctum) ai.setBuildUnit(ai.upgradeLevel(UPG_SORCERY) >= 2 ? 2 : 1, SORCERESS);
}

/** `basic_melee` — human.ai 403–405. */
function basicMelee(ai: AiPlayer, b: Booleans, food: number): void {
  ai.foodPool(food, true, FOOTMAN, 2, b.knights, KNIGHT, 4);
}

/** `build_sequence` — human.ai 410–507. */
function buildSequence(ai: AiPlayer): void {
  const mines = ai.minesOwned();
  ai.initBuildArray();
  const b = initBooleans(ai);

  ai.meleeTownHall(0, TOWN_HALL);
  ai.meleeTownHall(1, TOWN_HALL);

  ai.setBuildUnit(1, TOWN_HALL);
  ai.setBuildUnit(6, PEASANT);
  ai.buildFactory(BARRACKS);
  ai.setBuildUnit(8, PEASANT);
  ai.setBuildUnit(1, HOUSE);
  ai.setBuildUnit(10, PEASANT);

  basicMelee(ai, b, 2);
  ai.setBuildUnit(1, HUMAN_ALTAR);
  ai.setBuildUnit(11, PEASANT);
  ai.setBuildUnit(2, HOUSE);

  basicMelee(ai, b, 6);
  ai.setBuildUnit(1, ai.heroId);
  ai.setBuildUnit(3, HOUSE);
  basicMelee(ai, b, 10);

  if ((ai.vars[STARTUP] ?? 1) === 1) {
    if (ai.countDone(FOOTMAN) < 5) return;
    ai.vars[STARTUP] = 0;
  }

  ai.setBuildUpgr(1, UPG_DEFEND);
  ai.setBuildUnit(1, BLACKSMITH);
  ai.setBuildUnit(1, LUMBER_MILL);
  ai.setBuildUnit(4, HOUSE);

  basicMelee(ai, b, 12);
  basicRanged(ai, b, 3);
  ai.setBuildUpgr(1, UPG_ARMOR);
  ai.setBuildUnit(5, HOUSE);

  basicRanged(ai, b, 6);
  ai.setBuildUnit(1, KEEP);

  basicRanged(ai, b, 9);
  ai.setBuildUpgr(1, UPG_MELEE);

  basicRanged(ai, b, 12);
  ai.upgradeAll(WATCH_TOWER, GUARD_TOWER);

  ai.setBuildUnit(2, WATCH_TOWER);
  ai.setBuildUpgr(1, UPG_RANGED);

  ai.basicExpansion(mines < 2, TOWN_HALL);

  ai.setBuildUnit(7, HOUSE);
  ai.setBuildUnit(13, PEASANT);
  ai.setBuildUnit(8, HOUSE);

  ai.guardSecondary(1, 2, WATCH_TOWER);
  ai.guardSecondary(2, 2, WATCH_TOWER);

  ai.setBuildUpgr(1, UPG_LEATHER);
  ai.setBuildUpgr(1, UPG_WOOD);

  if (ai.meleeDifficulty() !== MELEE_NEWBIE) ai.setBuildUnit(1, ai.heroId2);

  if (mines > 1) ai.setBuildUnit(16, PEASANT);

  forcesSequence(ai, b);
  upgradeSequence(ai, b);

  ai.buildFactory(WORKSHOP);

  if (ai.count(MORTAR) < 1) return;

  ai.buildFactory(SANCTUM);

  ai.setBuildUnit(1, CASTLE);
  ai.setBuildUnit(10, HOUSE);
  ai.setBuildUnit(1, AVIARY);

  // (`if GetUnitCount(AVIARY)>0 and GetUnitCount(ZEPPELIN)<3 then GetZeppelin()` — not ported,
  //  as in the expansion's human.ts: we model neither the purchase nor the airlift.)

  ai.meleeTownHall(2, TOWN_HALL);

  ai.basicExpansion(mines < 3, TOWN_HALL);
}

/** `peon_assignment` — human.ai 512–532, harvest half only (the build half is the loop body). */
function peonAssignment(ai: AiPlayer): void {
  ai.clearHarvestAI();
  const T = ai.townWithMine();
  ai.harvestGold(T, 5);
  ai.harvestWood(0, 2);
  if (ai.townCountDone(TOWN_HALL) > 1) ai.harvestGold(T + 1, 4);
  ai.harvestWood(0, 15);
}

export const ROC_HUMAN_AI: MeleeScript = {
  heroes: HUMAN_AI.heroes, // PickMeleeHero(RACE_HUMAN) — common.ai's, three of them under RoC
  setSkills,
  setupForce,
  /** `loop exitwhen GetUnitCountDone(hero_id)>0` — human.ai 169. */
  firstWaveReady: (ai) => ai.countDone(ai.heroId) > 0,
  waveGate,
  /** human.ai 182–186. */
  attackFlags(ai) {
    const majorOk = ai.countDone(RIFLEMAN) >= 2;
    const airUnits = ai.countDone(COPTER) > 0 || ai.countDone(GRYPHON) > 0;
    return {
      majorOk,
      needsExp: ai.takeExp && majorOk,
      hasSiege: ai.countDone(MORTAR) > 0 || ai.countDone(TANK) > 0,
      airUnits,
      allowAirCreeps: airUnits || majorOk,
    };
  },
  newbieSleeps: false,
  openingDone: () => true, // RoC's scripts have no `basic_opening`
  buildSequence,
  peonAssignment,
};
