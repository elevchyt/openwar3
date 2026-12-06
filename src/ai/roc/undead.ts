import type { AiPlayer } from "../aiPlayer";
import type { MeleeScript } from "../script";
import {
  ABOMINATION, ACOLYTE, ANIM_DEAD, BANSHEE, BONEYARD, CARRION_SWARM, CRYPT, CRYPT_FIEND,
  DAMNED_TEMPLE, DARK_RITUAL, DEATH_COIL, DEATH_DECAY, DEATH_KNIGHT, DEATH_PACT, DREAD_LORD,
  FROST_ARMOR, FROST_NOVA, FROST_WYRM, GARGOYLE, GHOUL, GRAVEYARD, INFERNO, LICH, MEAT_WAGON,
  MELEE_NEWBIE, NECRO, NECROPOLIS_1, NECROPOLIS_2, NECROPOLIS_3, SAC_PIT, SLAUGHTERHOUSE, SLEEP,
  UNDEAD_ALTAR, UNDEAD_MINE, UNHOLY_AURA, UPG_BANSHEE, UPG_CANNIBALIZE, UPG_CR_ARMOR,
  UPG_CR_ATTACK, UPG_FIEND_WEB, UPG_GHOUL_FRENZY, UPG_NECROS, UPG_PLAGUE, UPG_SKEL_LIFE,
  UPG_STONE_FORM, UPG_UNHOLY_ARMOR, UPG_UNHOLY_STR, UPG_WYRM_BREATH, VAMP_AURA, ZIGGURAT_1,
  ZIGGURAT_2,
} from "../ids";
import { UNDEAD_AI } from "../undead";

// Reign of Chaos's `Melee_V0\Scripts\undead.ai`, ported function for function. Its undead
// masses Ghouls (Abominations once a Black Citadel and a Slaughterhouse stand), sends a fixed
// four and then five of them in its first two waves and afterwards everything but the three to
// five it keeps chopping, and techs on how many Ziggurats and Necropolises stand. The
// expansion's (src/ai/undead.ts) is a different strategy.

/** undead.ai's `AG` (attacking ghouls) and `wave` — per-player globals. `AG` is never reset
 *  after a wave in this file (the expansion's puts the ghouls back): the forest keeps
 *  `GetUnitCountDone(GHOUL) - AG` until the next `setup_force` recounts. */
const AG = "roc.undead.AG";
const WAVE = "roc.undead.wave";

/** `set_skills` — undead.ai 27–114. Slots 1 and 2 only. */
function setSkills(ai: AiPlayer): void {
  const lich = [FROST_NOVA, FROST_ARMOR, FROST_NOVA, DARK_RITUAL, FROST_NOVA, DEATH_DECAY,
    DARK_RITUAL, DARK_RITUAL, FROST_ARMOR, FROST_ARMOR];
  ai.setSkillArray(1, LICH, lich);
  ai.setSkillArray(2, LICH, lich);
  ai.setSkillArray(1, DREAD_LORD, [SLEEP, VAMP_AURA, SLEEP, CARRION_SWARM, SLEEP, INFERNO,
    CARRION_SWARM, CARRION_SWARM, VAMP_AURA, VAMP_AURA]);
  ai.setSkillArray(2, DREAD_LORD, [CARRION_SWARM, SLEEP, CARRION_SWARM, VAMP_AURA, CARRION_SWARM,
    INFERNO, VAMP_AURA, VAMP_AURA, SLEEP, SLEEP]);
  const deathKnight = [DEATH_COIL, UNHOLY_AURA, DEATH_COIL, UNHOLY_AURA, DEATH_COIL, ANIM_DEAD,
    UNHOLY_AURA, DEATH_PACT, DEATH_PACT, DEATH_PACT];
  ai.setSkillArray(1, DEATH_KNIGHT, deathKnight);
  ai.setSkillArray(2, DEATH_KNIGHT, deathKnight);
}

/**
 * `setup_force`'s first half — undead.ai 120–142: the heroes, then the ghoul split. Wave one
 * takes four Ghouls and wave two five, whatever stands; from the third on it waits (polled
 * here, a `Sleep(1)` loop there) until the Ghouls past the ones it keeps in the forest — five
 * under 200 lumber, three above — and the Abominations (counting two) come to four.
 */
function waveGate(ai: AiPlayer): boolean {
  if (!ai.awaitMeleeHeroes()) return false;
  const wave = ai.vars[WAVE] ?? 1;
  if (wave === 1) {
    ai.vars[AG] = 4;
    ai.vars[WAVE] = 2;
    return true;
  }
  if (wave === 2) {
    ai.vars[AG] = 5;
    ai.vars[WAVE] = 3;
    return true;
  }
  const ag = Math.max(0, ai.countDone(GHOUL) - (ai.wood() < 200 ? 5 : 3));
  ai.vars[AG] = ag;
  return ag + 2 * ai.countDone(ABOMINATION) >= 4;
}

/** `setup_force`'s second half — undead.ai 144–158. */
function setupForce(ai: AiPlayer): void {
  const ag = ai.vars[AG] ?? 0;
  ai.initMeleeGroup();
  ai.setAssaultGroup(1, 9, ai.heroId);
  ai.setAssaultGroup(0, 9, ai.heroId2);
  ai.setAssaultGroup(ag, ag, GHOUL);
  for (const id of [CRYPT_FIEND, ABOMINATION, NECRO, BANSHEE, GARGOYLE, FROST_WYRM]) ai.setAssaultGroup(0, 9, id);
}

/** `undead_mine` — undead.ai 199–203. */
function undeadMine(ai: AiPlayer, town: number): void {
  if (ai.gold() < 1000 && ai.townHasMine(town)) ai.secondaryTown(town, 1, UNDEAD_MINE);
}

/** `init_booleans` — undead.ai 208–223. (The file reads `slaught` into `M_aboms` one line
 *  before it refreshes `slaught`, so there the Abominations lag the Slaughterhouse by one pass —
 *  three seconds; here the two are read together.) */
function initBooleans(ai: AiPlayer) {
  const citadel = ai.townCountDone(NECROPOLIS_3) > 0;
  const slaught = ai.countDone(SLAUGHTERHOUSE) > 0;
  const temple = ai.countDone(DAMNED_TEMPLE) > 0;
  const cAboms = ai.countDone(ABOMINATION) > 0;
  const fiends = ai.countDone(CRYPT_FIEND) >= 2;
  return {
    halls: ai.townCountDone(NECROPOLIS_2) > 0,
    citadel,
    grave: ai.countDone(GRAVEYARD) > 0,
    cAboms,
    mAboms: citadel && slaught && ai.wood() > 100,
    melee: cAboms || ai.countDone(GHOUL) > 0,
    ranged: fiends || ai.townCountDone(GARGOYLE) > 0,
    slaught,
    temple,
    banshees: citadel && temple,
    sacPit: ai.countDone(SAC_PIT) > 0,
    boneyard: ai.countDone(BONEYARD) > 0,
    wagons: ai.countDone(MEAT_WAGON) > 0,
  };
}
type Booleans = ReturnType<typeof initBooleans>;

/** `upgrade_sequence` — undead.ai 228–315. */
function upgradeSequence(ai: AiPlayer, b: Booleans): void {
  if (b.grave && b.halls && ai.count(CRYPT_FIEND) > 0) {
    ai.setBuildUpgr(1, UPG_FIEND_WEB);
    if (b.citadel) {
      ai.setBuildUpgr(1, UPG_GHOUL_FRENZY);
      if (ai.townCountDone(GARGOYLE) > 0) ai.setBuildUpgr(1, UPG_STONE_FORM);
    }
  }

  if (b.grave) {
    const ranks = b.halls ? (b.citadel ? 3 : 2) : 1;
    for (let rank = 1; rank <= ranks; rank++) {
      if (b.melee) {
        ai.setBuildUpgr(rank, UPG_UNHOLY_ARMOR);
        ai.setBuildUpgr(rank, UPG_UNHOLY_STR);
      }
      if (b.ranged) {
        ai.setBuildUpgr(rank, UPG_CR_ATTACK);
        ai.setBuildUpgr(rank, UPG_CR_ARMOR);
      }
    }
  }

  if (b.temple) {
    if (ai.count(NECRO) >= 3) {
      ai.setBuildUpgr(1, UPG_NECROS);
      if (b.citadel) ai.setBuildUpgr(2, UPG_NECROS);
      ai.setBuildUpgr(1, UPG_SKEL_LIFE);
    }
    if (ai.count(BANSHEE) > 0) {
      ai.setBuildUpgr(1, UPG_BANSHEE);
      if (b.citadel) ai.setBuildUpgr(2, UPG_BANSHEE);
    }
  }

  if (b.citadel && b.slaught && (b.cAboms || b.wagons)) ai.setBuildUpgr(1, UPG_PLAGUE);

  if (b.boneyard && ai.count(FROST_WYRM) > 0) ai.setBuildUpgr(1, UPG_WYRM_BREATH);
}

/** `forces_sequence` — undead.ai 320–350. */
function forcesSequence(ai: AiPlayer, b: Booleans): void {
  const farms = ai.townCountDone(ZIGGURAT_1) + ai.townCountDone(NECROPOLIS_1);

  if (farms < 4) return;
  ai.foodPool(12, b.grave, CRYPT_FIEND, 3, b.grave && b.citadel, GARGOYLE, 2);

  if (farms < 6) return;
  // (`if sac_pit then // call SetBuildUnit( 1, SHADE )` — commented out in the file.)
  ai.foodPool(8, b.slaught, MEAT_WAGON, 4, b.boneyard, FROST_WYRM, 7);

  if (farms < 7) return;
  if (b.banshees) {
    ai.setBuildUnit(3, NECRO);
    ai.setBuildUnit(2, BANSHEE);
  }
}

/** `build_melee` — undead.ai 355–357. */
function buildMelee(ai: AiPlayer, b: Booleans, pool: number): void {
  ai.foodPool(pool, true, GHOUL, 2, b.mAboms, ABOMINATION, 4);
}

/** `build_sequence` — undead.ai 362–439. */
function buildSequence(ai: AiPlayer): void {
  const mines = ai.minesOwned();
  ai.initBuildArray();
  const b = initBooleans(ai);

  ai.meleeTownHall(0, NECROPOLIS_1);

  ai.setBuildUnit(1, ACOLYTE);

  undeadMine(ai, 0);

  ai.setBuildUnit(4, ACOLYTE);
  ai.buildFactory(CRYPT);
  ai.setBuildUnit(5, ACOLYTE);
  ai.setBuildUnit(1, GHOUL);
  ai.setBuildUnit(1, ZIGGURAT_1);
  ai.setBuildUnit(2, GHOUL);
  ai.setBuildUnit(1, UNDEAD_ALTAR);
  ai.setBuildUnit(2, ZIGGURAT_1);

  buildMelee(ai, b, 8);
  ai.setBuildUnit(1, ai.heroId);

  buildMelee(ai, b, 12);
  ai.setBuildUpgr(1, UPG_CANNIBALIZE);
  ai.setBuildUnit(1, GRAVEYARD);

  buildMelee(ai, b, 14);
  ai.setBuildUnit(3, ZIGGURAT_1);
  buildMelee(ai, b, 18);
  ai.setBuildUpgr(1, UPG_UNHOLY_ARMOR);

  if (!b.citadel) ai.setBuildUnit(2, CRYPT_FIEND);

  ai.setBuildUpgr(1, UPG_UNHOLY_STR);

  ai.upgradeAll(NECROPOLIS_1, NECROPOLIS_2);

  forcesSequence(ai, b);
  upgradeSequence(ai, b);

  ai.setBuildUnit(4, ZIGGURAT_1);

  if (ai.meleeDifficulty() !== MELEE_NEWBIE) ai.setBuildUnit(1, ai.heroId2);

  undeadMine(ai, 1);
  ai.basicExpansion(mines < 2, UNDEAD_MINE);
  ai.meleeTownHall(1, NECROPOLIS_1);

  if (ai.countDone(UNDEAD_MINE) > 1) ai.setBuildUnit(11, ACOLYTE);

  ai.upgradeAll(ZIGGURAT_1, ZIGGURAT_2);

  ai.guardSecondary(1, 2, ZIGGURAT_1);

  ai.buildFactory(SLAUGHTERHOUSE);
  ai.buildFactory(DAMNED_TEMPLE);
  ai.setBuildUnit(1, NECROPOLIS_3);

  undeadMine(ai, 2);
  ai.basicExpansion(mines < 3, UNDEAD_MINE);
  ai.meleeTownHall(2, NECROPOLIS_1);
  ai.guardSecondary(2, 2, ZIGGURAT_1);

  ai.setBuildUnit(1, SAC_PIT);
  ai.setBuildUnit(1, BONEYARD);

  // (GetZeppelin — not ported; see src/ai/human.ts.)
}

/** `peon_assignment` — undead.ai 444–467 (with `harvest_gold` folded in). */
function peonAssignment(ai: AiPlayer): void {
  ai.clearHarvestAI();
  for (const t of [0, 1, 2, 3]) if (ai.townHasMine(t)) ai.harvestGold(t, 5);
  ai.harvestWood(0, ai.countDone(GHOUL) - (ai.vars[AG] ?? 0));
}

export const ROC_UNDEAD_AI: MeleeScript = {
  heroes: UNDEAD_AI.heroes, // PickMeleeHero(RACE_UNDEAD)
  setSkills,
  setupForce,
  /** `loop exitwhen GetUnitCountDone(hero_id)>0` — undead.ai 172. */
  firstWaveReady: (ai) => ai.countDone(ai.heroId) > 0,
  waveGate,
  /** undead.ai 185–190. */
  attackFlags(ai) {
    const wyrms = ai.countDone(FROST_WYRM) > 0;
    const airUnits = wyrms || ai.townCountDone(GARGOYLE) > 0;
    const majorOk = airUnits || ai.countDone(CRYPT_FIEND) > 0;
    return {
      majorOk,
      needsExp: ai.takeExp && majorOk,
      hasSiege: wyrms || ai.countDone(MEAT_WAGON) > 0,
      airUnits,
      allowAirCreeps: airUnits || (majorOk && ai.upgradeLevel(UPG_FIEND_WEB) > 0),
    };
  },
  newbieSleeps: false,
  openingDone: () => true,
  buildSequence,
  peonAssignment,
};
