import type { AiPlayer } from "../aiPlayer";
import type { MeleeScript } from "../script";
import {
  BESTIARY, BLADE_MASTER, BLADE_STORM, BURROW, CATAPULT, CHAIN_LIGHTNING, CRITICAL_STRIKE,
  EARTHQUAKE, ENDURANE_AURA, FAR_SEER, FAR_SIGHT, FORGE, FORTRESS, GREAT_HALL, GRUNT,
  HEAD_HUNTER, KODO_BEAST, LODGE, MELEE_NEWBIE, MIRROR_IMAGE, ORC_ALTAR, ORC_BARRACKS,
  ORC_WATCH_TOWER, PEON, RAIDER, REINCARNATION, SHAMAN, SHOCKWAVE, SPIRIT_WOLF, STRONGHOLD,
  TAUREN, TAUREN_CHIEF, TOTEM, UPG_ORC_ARMOR, UPG_ORC_BERSERK, UPG_ORC_DOCS, UPG_ORC_ENSNARE,
  UPG_ORC_MELEE, UPG_ORC_PILLAGE, UPG_ORC_PULVERIZE, UPG_ORC_RANGED, UPG_ORC_REGEN,
  UPG_ORC_SHAMAN, UPG_ORC_SPIKES, UPG_ORC_VENOM, UPG_ORC_WAR_DRUMS, WAR_STOMP, WIND_WALK,
  WITCH_DOCTOR, WYVERN,
} from "../ids";
import { ORC_AI } from "../orc";

// Reign of Chaos's `Melee_V0\Scripts\orc.ai`, ported function for function. Unlike the
// expansion's orc (src/ai/orc.ts) it fights with Grunts that turn into Raiders once a Bestiary
// stands, buys its Head Hunters as a food pool, waits for four front-line soldiers before every
// wave, and only creeps the big camps once it has two Head Hunters or a Wind Rider.

/** `set_skills` — orc.ai 21–108. Slots 1 and 2 only. */
function setSkills(ai: AiPlayer): void {
  ai.setSkillArray(1, BLADE_MASTER, [MIRROR_IMAGE, CRITICAL_STRIKE, CRITICAL_STRIKE, WIND_WALK,
    MIRROR_IMAGE, BLADE_STORM, CRITICAL_STRIKE, MIRROR_IMAGE, WIND_WALK, WIND_WALK]);
  ai.setSkillArray(2, BLADE_MASTER, [MIRROR_IMAGE, CRITICAL_STRIKE, WIND_WALK, CRITICAL_STRIKE,
    CRITICAL_STRIKE, BLADE_STORM, MIRROR_IMAGE, MIRROR_IMAGE, WIND_WALK, WIND_WALK]);
  const farSeer = [CHAIN_LIGHTNING, SPIRIT_WOLF, CHAIN_LIGHTNING, SPIRIT_WOLF, CHAIN_LIGHTNING,
    EARTHQUAKE, SPIRIT_WOLF, FAR_SIGHT, FAR_SIGHT, FAR_SIGHT];
  ai.setSkillArray(1, FAR_SEER, farSeer);
  ai.setSkillArray(2, FAR_SEER, farSeer);
  ai.setSkillArray(1, TAUREN_CHIEF, [SHOCKWAVE, ENDURANE_AURA, SHOCKWAVE, ENDURANE_AURA, SHOCKWAVE,
    REINCARNATION, ENDURANE_AURA, WAR_STOMP, WAR_STOMP, WAR_STOMP]);
  ai.setSkillArray(2, TAUREN_CHIEF, [ENDURANE_AURA, WAR_STOMP, WAR_STOMP, ENDURANE_AURA, WAR_STOMP,
    REINCARNATION, ENDURANE_AURA, SHOCKWAVE, SHOCKWAVE, SHOCKWAVE]);
}

/** `setup_force`'s waiting loops — orc.ai 114–119: the heroes, then four Grunts, Raiders and
 *  Taurens between them. */
function waveGate(ai: AiPlayer): boolean {
  if (!ai.awaitMeleeHeroes()) return false;
  return ai.countDone(GRUNT) + ai.countDone(RAIDER) + ai.countDone(TAUREN) >= 4;
}

/** `setup_force` — orc.ai 121–135. */
function setupForce(ai: AiPlayer): void {
  ai.initMeleeGroup();
  ai.setAssaultGroup(1, 9, ai.heroId);
  ai.setAssaultGroup(0, 9, ai.heroId2);
  for (const id of [GRUNT, RAIDER, TAUREN, HEAD_HUNTER, WYVERN, WITCH_DOCTOR, SHAMAN, KODO_BEAST]) {
    ai.setAssaultGroup(0, 9, id);
  }
}

/** `init_booleans` — orc.ai 174–184. */
function initBooleans(ai: AiPlayer) {
  return {
    hunters: ai.count(HEAD_HUNTER),
    raiders: ai.count(RAIDER),
    forge: ai.countDone(FORGE) > 0,
    stronghold: ai.townCountDone(STRONGHOLD) > 0,
    fortress: ai.townCountDone(FORTRESS) > 0,
    bestiary: ai.countDone(BESTIARY) > 0,
    lodge: ai.countDone(LODGE) > 0,
    totem: ai.countDone(TOTEM) > 0,
  };
}
type Booleans = ReturnType<typeof initBooleans>;

/** `upgrade_sequence` — orc.ai 189–265. */
function upgradeSequence(ai: AiPlayer, b: Booleans): void {
  const smithy = [UPG_ORC_ARMOR, UPG_ORC_MELEE, UPG_ORC_RANGED, UPG_ORC_SPIKES];
  if (b.forge) {
    for (const u of smithy) ai.setBuildUpgr(1, u);
    if (b.hunters >= 5) ai.setBuildUpgr(1, UPG_ORC_REGEN);
    if (b.stronghold) {
      for (const u of smithy) ai.setBuildUpgr(2, u);
      if (b.fortress) {
        ai.setBuildUpgr(1, UPG_ORC_BERSERK);
        for (const u of smithy) ai.setBuildUpgr(3, u);
      }
    }
  }

  if (b.bestiary) {
    if (b.raiders > 0) {
      ai.setBuildUpgr(1, UPG_ORC_ENSNARE);
      ai.setBuildUpgr(1, UPG_ORC_PILLAGE);
    }
    if (ai.countDone(KODO_BEAST) > 0) ai.setBuildUpgr(1, UPG_ORC_WAR_DRUMS);
    if (ai.countDone(WYVERN) > 0) ai.setBuildUpgr(1, UPG_ORC_VENOM);
  }

  if (b.totem && ai.count(TAUREN) > 0) ai.setBuildUpgr(1, UPG_ORC_PULVERIZE);

  if (b.lodge) {
    const rank = b.fortress ? 3 : b.stronghold ? 2 : 1;
    if (ai.count(SHAMAN) > 0) ai.setBuildUpgr(rank, UPG_ORC_SHAMAN);
    if (ai.count(WITCH_DOCTOR) > 0) ai.setBuildUpgr(rank, UPG_ORC_DOCS);
  }
}

/** `forces_sequence` — orc.ai 270–310. */
function forcesSequence(ai: AiPlayer, b: Booleans): void {
  const farms = ai.countDone(BURROW) + ai.townCountDone(GREAT_HALL);

  if (farms < 6) return;
  ai.foodPool(12, true, HEAD_HUNTER, 2, b.forge && b.fortress, WYVERN, 4);

  if (b.forge && b.stronghold) ai.setBuildUnit(1, CATAPULT);

  if (b.lodge) ai.setBuildUnit(2, SHAMAN);
  if (farms < 7) return;
  if (b.lodge) ai.setBuildUnit(1, WITCH_DOCTOR);
  if (b.forge && b.bestiary) ai.setBuildUnit(1, KODO_BEAST);

  if (farms < 8) return;
  if (b.totem) ai.setBuildUnit(2, TAUREN);
}

/** `build_melee` / `build_ranged` — orc.ai 315–324. */
function buildMelee(ai: AiPlayer, b: Booleans, pool: number): void {
  ai.foodPool(pool, true, GRUNT, 3, b.bestiary, RAIDER, 3);
}
function buildRanged(ai: AiPlayer, b: Booleans, pool: number): void {
  ai.foodPool(pool, true, HEAD_HUNTER, 2, b.forge && b.fortress, WYVERN, 4);
}

/** `build_sequence` — orc.ai 329–402. */
function buildSequence(ai: AiPlayer): void {
  const mines = ai.minesOwned();
  ai.initBuildArray();
  const b = initBooleans(ai);

  ai.meleeTownHall(0, GREAT_HALL);
  ai.meleeTownHall(1, GREAT_HALL);

  ai.setBuildUnit(6, PEON);
  ai.buildFactory(ORC_BARRACKS);
  ai.setBuildUnit(1, BURROW);
  ai.setBuildUnit(10, PEON);
  ai.setBuildUnit(2, BURROW);
  ai.setBuildUnit(1, GRUNT);
  ai.setBuildUnit(1, ORC_ALTAR);
  ai.setBuildUnit(2, GRUNT);
  ai.setBuildUnit(1, ai.heroId);

  buildMelee(ai, b, 12);
  ai.setBuildUnit(3, BURROW);
  ai.setBuildUnit(1, FORGE);

  buildMelee(ai, b, 15);
  ai.setBuildUpgr(1, UPG_ORC_ARMOR);

  buildRanged(ai, b, 4);
  ai.setBuildUnit(1, STRONGHOLD);

  buildRanged(ai, b, 6);
  ai.setBuildUpgr(1, UPG_ORC_MELEE);

  buildRanged(ai, b, 8);
  ai.setBuildUnit(4, BURROW);

  buildRanged(ai, b, 10);
  ai.setBuildUpgr(1, UPG_ORC_RANGED);

  if (ai.meleeDifficulty() !== MELEE_NEWBIE) ai.setBuildUnit(1, ai.heroId2);

  ai.basicExpansion(mines < 2, GREAT_HALL);

  if (mines > 1) ai.setBuildUnit(15, PEON);

  forcesSequence(ai, b);
  upgradeSequence(ai, b);

  ai.guardSecondary(1, 1, BURROW);
  ai.guardSecondary(1, 1, ORC_WATCH_TOWER);

  ai.guardSecondary(2, 1, BURROW);
  ai.guardSecondary(2, 1, ORC_WATCH_TOWER);

  ai.setBuildUnit(6, BURROW);
  ai.buildFactory(LODGE);
  ai.buildFactory(BESTIARY);
  ai.setBuildUnit(1, FORTRESS);

  if (b.raiders > 0) ai.setBuildUnit(1, TOTEM);

  // (GetZeppelin — not ported; see src/ai/human.ts.)

  ai.meleeTownHall(2, GREAT_HALL);

  ai.basicExpansion(mines < 3, GREAT_HALL);
}

/** `peon_assignment` — orc.ai 407–426. */
function peonAssignment(ai: AiPlayer): void {
  ai.clearHarvestAI();
  const T = ai.townWithMine();
  ai.harvestGold(T, 5);
  ai.harvestWood(0, 5);
  if (ai.townCountDone(GREAT_HALL) > 1) ai.harvestGold(T + 1, 4);
  ai.harvestWood(0, 10);
}

export const ROC_ORC_AI: MeleeScript = {
  heroes: ORC_AI.heroes, // PickMeleeHero(RACE_ORC)
  setSkills,
  setupForce,
  /** `loop exitwhen GetUnitCountDone(hero_id)>0` — orc.ai 148. */
  firstWaveReady: (ai) => ai.countDone(ai.heroId) > 0,
  waveGate,
  /** orc.ai 161–165. */
  attackFlags(ai) {
    const airUnits = ai.countDone(WYVERN) > 0;
    const majorOk = airUnits || ai.countDone(HEAD_HUNTER) >= 2;
    return {
      majorOk,
      needsExp: ai.takeExp && majorOk,
      hasSiege: ai.countDone(CATAPULT) > 0,
      airUnits,
      allowAirCreeps: majorOk,
    };
  },
  newbieSleeps: false,
  openingDone: () => true,
  buildSequence,
  peonAssignment,
};
