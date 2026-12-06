import type { AiPlayer } from "../aiPlayer";
import type { MeleeScript } from "../script";
import {
  ANCIENT_LORE, ANCIENT_PROTECT, ANCIENT_WAR, ANCIENT_WIND, ARCHER, BALLISTA, CHIMAERA,
  CHIMAERA_ROOST, DEMON_HUNTER, DRUID_CLAW, DRUID_TALON, DRYAD, ELF_ALTAR, ELF_MINE, ENT_ROOTS,
  EVASION, FORCE_NATURE, HIPPO, HIPPO_RIDER, HUNTERS_HALL, HUNTRESS, IMMOLATION, KEEPER,
  MANA_BURN, MELEE_NEWBIE, METAMORPHOSIS, MOON_CHICK, MOON_WELL, SCOUT, SEARING_ARROWS,
  STARFALL, THORNS_AURA, TRANQUILITY, TREE_AGES, TREE_ETERNITY, TREE_LIFE, TRUESHOT,
  UPG_ABOLISH, UPG_BOLT, UPG_BOWS, UPG_CHIM_ACID, UPG_DRUID_CLAW, UPG_DRUID_TALON, UPG_GLAIVE,
  UPG_HIDES, UPG_MARKSMAN, UPG_MOON_ARMOR, UPG_SCOUT, UPG_STR_MOON, UPG_STR_WILD,
  UPG_ULTRAVISION, WISP,
} from "../ids";
import { ELF_AI } from "../elf";

// Reign of Chaos's `Melee_V0\Scripts\elf.ai`, ported function for function. Its night elf
// opens on Archers bought as a food pool, turns to Huntresses behind a Tree of Ages, and grows
// into Druids of the Claw once Mark of the Claw has its second rank, with Ballistae or
// Chimaeras as its siege — the expansion's (src/ai/elf.ts) is a different build entirely.

/** `set_skills` — elf.ai 27–114. Slots 1 and 2 only. */
function setSkills(ai: AiPlayer): void {
  ai.setSkillArray(1, MOON_CHICK, [SEARING_ARROWS, TRUESHOT, SEARING_ARROWS, TRUESHOT,
    SEARING_ARROWS, STARFALL, TRUESHOT, SCOUT, SCOUT, SCOUT]);
  ai.setSkillArray(2, MOON_CHICK, [TRUESHOT, SEARING_ARROWS, TRUESHOT, SEARING_ARROWS, TRUESHOT,
    STARFALL, SEARING_ARROWS, SCOUT, SCOUT, SCOUT]);
  ai.setSkillArray(1, KEEPER, [FORCE_NATURE, ENT_ROOTS, FORCE_NATURE, THORNS_AURA, FORCE_NATURE,
    TRANQUILITY, ENT_ROOTS, ENT_ROOTS, THORNS_AURA, THORNS_AURA]);
  ai.setSkillArray(2, KEEPER, [THORNS_AURA, ENT_ROOTS, ENT_ROOTS, THORNS_AURA, ENT_ROOTS,
    TRANQUILITY, THORNS_AURA, FORCE_NATURE, FORCE_NATURE, FORCE_NATURE]);
  ai.setSkillArray(1, DEMON_HUNTER, [IMMOLATION, EVASION, EVASION, MANA_BURN, MANA_BURN,
    METAMORPHOSIS, MANA_BURN, EVASION, IMMOLATION, IMMOLATION]);
  ai.setSkillArray(2, DEMON_HUNTER, [MANA_BURN, EVASION, MANA_BURN, EVASION, MANA_BURN,
    METAMORPHOSIS, EVASION, IMMOLATION, IMMOLATION, IMMOLATION]);
}

/** `setup_force` — elf.ai 119–135. The one RoC race whose wave is `SetMeleeGroup`'s three
 *  quarters of everything, and whose only wait is for its heroes. */
function setupForce(ai: AiPlayer): void {
  ai.initMeleeGroup();
  for (const id of [ai.heroId, ai.heroId2, ARCHER, HUNTRESS, DRUID_TALON, DRUID_CLAW, DRYAD,
    HIPPO, HIPPO_RIDER, CHIMAERA]) {
    ai.setMeleeGroup(id);
  }
}

/** `init_booleans` — elf.ai 175–190. */
function initBooleans(ai: AiPlayer) {
  const lore = ai.countDone(ANCIENT_LORE) > 0;
  return {
    lore,
    wind: ai.countDone(ANCIENT_WIND) > 0,
    ages: ai.townCountDone(TREE_AGES) > 0,
    eternity: ai.townCountDone(TREE_ETERNITY) > 0,
    war: ai.countDone(ANCIENT_WAR) > 0,
    hunters: ai.countDone(HUNTERS_HALL) > 0,
    ballista: ai.count(BALLISTA) > 0,
    roost: ai.countDone(CHIMAERA_ROOST) > 0,
    useBears: lore && ai.upgradeLevel(UPG_DRUID_CLAW) >= 2,
  };
}
type Booleans = ReturnType<typeof initBooleans>;

/** `upgrade_sequence` — elf.ai 195–276. */
function upgradeSequence(ai: AiPlayer, b: Booleans): void {
  if (b.hunters) {
    ai.setBuildUpgr(1, UPG_STR_MOON);
    ai.setBuildUpgr(1, UPG_MOON_ARMOR);
    if (b.ages) {
      ai.setBuildUpgr(2, UPG_STR_MOON);
      ai.setBuildUpgr(2, UPG_MOON_ARMOR);
      if (b.eternity) {
        ai.setBuildUpgr(3, UPG_STR_MOON);
        ai.setBuildUpgr(3, UPG_MOON_ARMOR);
      }
    }

    ai.setBuildUpgr(1, UPG_STR_WILD);
    ai.setBuildUpgr(1, UPG_HIDES);
    if (b.ages) {
      ai.setBuildUpgr(2, UPG_STR_WILD);
      ai.setBuildUpgr(2, UPG_HIDES);
      if (b.eternity) {
        ai.setBuildUpgr(3, UPG_STR_WILD);
        ai.setBuildUpgr(3, UPG_HIDES);
        if (b.ballista) ai.setBuildUpgr(1, UPG_ULTRAVISION);
      }
    }
  }

  if (b.war && b.ages) {
    ai.setBuildUpgr(1, UPG_BOWS);
    if (b.hunters) {
      ai.setBuildUpgr(1, UPG_BOLT);
      if (b.eternity) {
        ai.setBuildUpgr(1, UPG_GLAIVE);
        ai.setBuildUpgr(1, UPG_MARKSMAN);
        ai.setBuildUpgr(1, UPG_SCOUT);
      }
    }
  }

  if (b.lore) {
    ai.setBuildUpgr(1, UPG_DRUID_CLAW);
    if (b.eternity) ai.setBuildUpgr(2, UPG_DRUID_CLAW);
    ai.setBuildUpgr(1, UPG_ABOLISH);
  }

  // "ANCIENT OF WIND UPGRADES" — gated on `lore` in the file, not `wind`; kept as written.
  if (b.lore) {
    ai.setBuildUpgr(1, UPG_DRUID_TALON);
    if (b.eternity) ai.setBuildUpgr(2, UPG_DRUID_TALON);
  }

  if (b.roost && ai.count(CHIMAERA) > 0) ai.setBuildUpgr(1, UPG_CHIM_ACID);
}

/** `forces_sequence` — elf.ai 281–307. */
function forcesSequence(ai: AiPlayer, b: Booleans): void {
  const farms = ai.countDone(MOON_WELL) + ai.townCountDone(TREE_LIFE);

  if (farms < 6) return;
  ai.foodPool(18, true, HUNTRESS, 3, b.lore, DRUID_CLAW, 4);

  ai.foodPool(4, b.hunters && b.ages, BALLISTA, 4, b.roost, CHIMAERA, 5);
  if (farms < 7) return;
  ai.foodPool(10, b.hunters && b.ages, BALLISTA, 4, b.roost, CHIMAERA, 5);

  if (b.wind) ai.setBuildUnit(2, DRUID_TALON);
}

/** `build_sequence` — elf.ai 312–387. */
function buildSequence(ai: AiPlayer): void {
  const mines = ai.minesOwned();
  ai.initBuildArray();
  const b = initBooleans(ai);

  ai.meleeTownHall(0, TREE_LIFE);
  ai.meleeTownHall(1, TREE_LIFE);

  ai.setBuildUnit(5, WISP);
  ai.setBuildUnit(1, ANCIENT_WAR);
  ai.setBuildUnit(1, MOON_WELL);
  ai.setBuildUnit(9, WISP);
  ai.setBuildUnit(2, MOON_WELL);
  ai.setBuildUnit(1, ARCHER);
  ai.setBuildUnit(10, WISP);
  ai.setBuildUnit(1, ELF_ALTAR);
  ai.setBuildUnit(2, ARCHER);
  ai.setBuildUnit(11, WISP);
  ai.setBuildUnit(3, ARCHER);
  ai.setBuildUnit(1, ai.heroId);

  ai.foodPool(8, true, ARCHER, 2, b.lore, DRYAD, 3);

  ai.setBuildUnit(3, MOON_WELL);
  ai.setBuildUnit(1, HUNTERS_HALL);

  ai.foodPool(12, true, ARCHER, 2, b.lore, DRYAD, 3);

  ai.setBuildUnit(1, HUNTRESS);
  ai.setBuildUpgr(1, UPG_MOON_ARMOR);
  ai.setBuildUnit(2, HUNTRESS);
  ai.setBuildUnit(1, TREE_AGES);

  ai.foodPool(9, true, HUNTRESS, 3, b.useBears, DRUID_CLAW, 4);

  ai.setBuildUpgr(1, UPG_STR_MOON);

  ai.foodPool(12, true, HUNTRESS, 3, b.useBears, DRUID_CLAW, 4);

  ai.setBuildUnit(4, MOON_WELL);
  ai.setBuildUnit(2, ANCIENT_WAR);
  ai.setBuildUpgr(2, UPG_STR_MOON);
  ai.setBuildUpgr(1, UPG_BOWS);

  if (ai.meleeDifficulty() !== MELEE_NEWBIE) ai.setBuildUnit(1, ai.heroId2);

  ai.basicExpansion(mines < 2, TREE_LIFE);

  ai.guardSecondary(1, 2, ANCIENT_PROTECT);
  ai.guardSecondary(2, 2, ANCIENT_PROTECT);

  forcesSequence(ai, b);
  upgradeSequence(ai, b);

  if (mines > 1) ai.setBuildUnit(16, WISP);

  ai.setBuildUnit(5, MOON_WELL);
  ai.setBuildUnit(1, ANCIENT_LORE);
  ai.setBuildUnit(1, ANCIENT_WIND);
  ai.setBuildUnit(1, TREE_ETERNITY);
  ai.setBuildUnit(1, CHIMAERA_ROOST);
  ai.setBuildUnit(6, MOON_WELL);

  // (GetZeppelin — not ported; see src/ai/human.ts.)

  ai.meleeTownHall(2, TREE_LIFE);

  ai.basicExpansion(mines < 3, TREE_LIFE);
}

/**
 * `peon_assignment` — elf.ai 392–413.
 *
 * Its last line is `HarvestWood(1, 20)` — the SECOND town's forest, where the expansion's
 * elf.ai and every other race file say 0. Read literally, an elf with one base has no town 1 and
 * would leave every wisp past the first three standing idle, which is not what the RoC computer
 * is seen to do; so while there is no second town that slice is asked of the first. That
 * fallback is OURS — the engine's `HarvestWood` is a native and says nothing of a missing town.
 */
function peonAssignment(ai: AiPlayer): void {
  ai.clearHarvestAI();
  const T = ai.townWithMine();
  ai.harvestGold(T, 4);
  ai.harvestWood(0, 1);
  ai.harvestGold(T, 1);
  ai.harvestWood(0, 2);
  if (ai.countDone(ELF_MINE) > 1) ai.harvestGold(T + 1, 5);
  ai.harvestWood(ai.townAtIndex(1) ? 1 : 0, 20);
}

export const ROC_ELF_AI: MeleeScript = {
  heroes: ELF_AI.heroes, // PickMeleeHero(RACE_NIGHTELF)
  setSkills,
  setupForce,
  /** `loop exitwhen GetUnitCountDone(hero_id)>0` — elf.ai 148. */
  firstWaveReady: (ai) => ai.countDone(ai.heroId) > 0,
  /** `setup_force`'s `AwaitMeleeHeroes()` — elf.ai 120. */
  waveGate: (ai) => ai.awaitMeleeHeroes(),
  /** elf.ai 161–166. */
  attackFlags(ai) {
    const majorOk = ai.countDone(HUNTRESS) >= 2;
    const airUnits = ai.countDone(HIPPO_RIDER) > 0;
    return {
      majorOk,
      needsExp: ai.takeExp && (majorOk || ai.goldOwned() < 2000),
      hasSiege: ai.countDone(BALLISTA) > 0 || ai.countDone(CHIMAERA) > 0,
      airUnits,
      allowAirCreeps: airUnits || ai.countDone(ARCHER) > 0,
    };
  },
  newbieSleeps: false,
  openingDone: () => true,
  buildSequence,
  peonAssignment,
};
