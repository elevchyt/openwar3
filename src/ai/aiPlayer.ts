import { ParkMillerStream } from "../sim/streams";
import type { Command } from "../game/commands";
import type { AbilityRegistry } from "../data/abilities";
import type { ItemRegistry } from "../data/items";
import type { UnitDef, UnitRegistry } from "../data/units";
import type { TechRegistry } from "../data/techtree";
import type { UpgradeRegistry } from "../data/upgrades";
import { HALL_MINE_DISTANCE, isOffField, type SimMine, type SimTree, type SimUnit, type SimWorld } from "../sim/world";
import { footprintBuildable, footprintCellsAt, footprintRadius, type Footprint } from "../sim/destructibles";
import { PATHING_CELL } from "../sim/pathing";
import { heroReviveCost, upgradeCost } from "../data/gameplayConstants";
import { isRoc } from "../data/edition";
import {
  BUILD_EXPAND, BUILD_UNIT, BUILD_UPGRADE, ELF_MINE, FORM_EQUIVALENTS, MELEE_INSANE, MELEE_NEWBIE, TOWN_COUNT_EQUIVALENTS,
} from "./ids";

// The melee AI engine: `Scripts\common.ai`'s library, plus the ~150 AI natives that library
// stands on (issue #119; see docs/melee-ai.md for the shape of the whole thing).
//
// **What this is a port of.** WC3's melee AI is TWO layers. The four race scripts
// (`human.ai`, `orc.ai`, `elf.ai`, `undead.ai`) are strategy — build orders, upgrade
// priorities, harvest splits, when to attack — and they are ported line-for-line in the four
// files beside this one. `common.ai` is the library they call, and BELOW it sit the engine's
// own natives (`SetProduce`, `HarvestGold`, `CaptainAttack`, `GetCreepCamp`…) which are C++
// in the original. Both of those lower layers live here, because the seam between them is
// Blizzard's, not ours: `SetBuildUnit` is one line that pushes a row onto an array, and the
// interesting behaviour is in `OneBuildLoop` reading it back.
//
// **What is faithful and what is ours.** Everything with a name out of common.ai does what
// common.ai's own source says, including the parts that look odd:
//
//  · `OneBuildLoop` walks the build array IN ORDER and STOPS at the first row it cannot
//    afford, having already deducted the full cost of every row it passed from a running
//    `total_gold`. That is the whole priority mechanism — a build order is a list of things
//    you want in the order you want them, and gold is reserved down the list.
//  · `SetBuildUnit(n, X)` means "have at least n of X" (counting ones under construction and
//    in queues), NOT "make n more". `SetBuildNext(n, X)` is the relative form.
//  · `TownCount` folds upgraded forms into their base (a Castle is a Town Hall) — see
//    TOWN_COUNT_EQUIVALENTS.
//
// What the original engine does that we approximate rather than reproduce is called out at
// each site: the captain's pathing and formation logic, `GetEnemyPower`/`GetMegaTarget`,
// ally coordination (`SetAllianceTarget`), zeppelins, and `SetPeonsRepair`.
//
// **Where it runs.** Authority-side only — `RtsController.tick` drives it inside the branch a
// frozen LAN client never enters, and every decision leaves as a `Command` through
// `RtsController.execute`, so the AI is gated by exactly the same ownership, cost, tech and
// food rules a human player's click is. It cannot cheat because it has no route that would
// let it.

/** What one AI player needs from the world around it. Injected rather than imported so this
 *  file never reaches into the renderer — the AI is sim-side, and a headless host runs it. */
export interface AiHost {
  world: SimWorld;
  registry: UnitRegistry;
  /** Every ability's row — what `AiCaster` reads a spell's reach, area, targets and buffs
   *  off (src/ai/casting.ts). The sim keeps its own copy privately, so the caster is handed
   *  the registry rather than digging for it. */
  abilities: AbilityRegistry;
  /** Every ITEM's row — cost, charges, and the ability ids it grants. Handed in for the same
   *  reason `abilities` is: an item's behaviour is not in the item, it is the ability in its
   *  `abilList` (docs/items.md), so shopping and pressing both need this and the ability
   *  registry together. Only Computer+ reads it (src/ai/plus/items.ts). */
  items: ItemRegistry;
  tech: TechRegistry;
  upgrades: UpgradeRegistry;
  /** The one door out: every AI decision is a player command, judged by the authority. */
  execute(player: number, cmd: Command): boolean;
  /** A building's pathing footprint, for placement (`RtsController.setFootprintReader`). */
  footprintOf(pathTex: string): Footprint | null;
  coAllied(a: number, b: number): boolean;
  /** The clustered creep camps — `GetCreepCamp`'s haystack. */
  creepCamps(): ReadonlyArray<{ x: number; y: number; level: number; members: number[] }>;
  /** Is that spot under this player's side's eyes RIGHT NOW — the fog of war, asked of the
   *  computer's own viewpoint (game/viewpoint.ts) rather than the local one. What
   *  `AiPlayer.knows` is built on. */
  visible(player: number, x: number, y: number): boolean;
  /** `GetPlayerState(p, PLAYER_STATE_FOOD_CAP_CEILING)` — the most food this player's buildings
   *  can make (100 in melee). `FoodCap()` never reads past it (Authority.foodFor). */
  foodCeiling(player: number): number;
  /** Has this player still got the melee opening's FREE hero to spend (Authority.hasFreeHero)?
   *  Optional so a test host need not answer; absent means "no". */
  hasFreeHero?(player: number): boolean;
}

/**
 * A fourth kind of build-array row, and OURS — common.ai has three (`ids.ts`). A RESERVE row
 * builds nothing: it takes `qty` gold off the running budget at its place in the ladder and
 * never halts, so every row BELOW it sees that much less and every row above it is untouched.
 * It is how Computer+ saves for something the build array cannot name — a Scroll of Town
 * Portal is bought at a shop, not trained (`AiPlayer.reserveGold`).
 */
const BUILD_RESERVE = 4;

/** One row of the build array — `build_qty`/`build_type`/`build_item`/`build_town`. */
interface BuildRow {
  type: number; // BUILD_UNIT | BUILD_UPGRADE | BUILD_EXPAND | BUILD_RESERVE
  qty: number;
  item: string;
  town: number; // -1 = "anywhere", else a town index (SecondaryTown)
  /** A research row that SAVES for itself (`setBuildUpgrSaved`) rather than waiting for spare
   *  change. Ours — common.ai's research rows never reserve. */
  save?: boolean;
  /** …and the LUMBER a `BUILD_RESERVE` row holds back beside its gold (`reserveGold`). */
  wood?: number;
}

/** One row of the assault group — `harass_qty`/`harass_max`/`harass_units`. */
interface AssaultRow {
  qty: number; // the minimum that makes a wave
  max: number; // how many the captain will take if it has them
  item: string;
}

/**
 * A TOWN, which in the AI's vocabulary is a gold mine and the base around it.
 *
 * Town 0 is the start location. Every other town is a mine the AI has decided to expand to,
 * in the order `GetNextExpansion` picked them — which is what makes `HarvestGold(T+1, 5)` and
 * `GuardSecondary(1, 2, WATCH_TOWER)` mean anything: the scripts address towns by index.
 */
interface Town {
  x: number;
  y: number;
  mineId: number;
}

/** Per-pass census of one unit type, the shape `set_vars` caches its `c_*` globals in. */
interface Census {
  all: number; // GetUnitCount — built, building, queued and ordered
  done: number; // GetUnitCountDone — standing and finished
  allAt: Map<number, number>; // per town, for GetTownUnitCount
  doneAt: Map<number, number>;
}

/** How far from a town's mine the base around it reaches. WC3's AI keeps a town's buildings
 *  in a cluster around its hall; this is the radius `TownHasHall`, the per-town census and
 *  the placement search all read "this town" as. */
const TOWN_RADIUS = 1600;

/** Nothing may be founded closer than this to a gold mine's centre — the mine's own mouth and
 *  the lane its miners walk. The mine's footprint is already unbuildable, but a Farm flush
 *  against it still wedges the queue. */
const MINE_CLEAR = 320;

/**
 * How far out an expansion hall may stand from its mine.
 *
 * Bounded from BELOW by the game: a hall inside `HALL_MINE_DISTANCE` (768, centre to centre)
 * of a mine is refused at placement — for a computer by the authority, exactly as for a
 * player's click — so the search starts ON that ring and never spends a pass on a nearer spot.
 *
 * Bounded from ABOVE by the NIGHT ELF and by nothing else: `Aent` Entangle has `Rng1` = 500
 * (`ENTANGLE_RANGE`), measured hull to hull (SimWorld.entangleBody) — the mine's 128 and the
 * tree's own body (the larger of its collision radius, 144, and its footprint's blocked
 * radius, 128) come off the centre distance first — so a Tree of Life can reach the rock from
 * 772 out and no further (docs/night-elf.md). That ceiling is computed in `siteFor` off the
 * tree's real row rather than typed here, and it leaves the elf a band of FOUR units above
 * the floor — twenty spots of the 64-unit build lattice round a mine, at 768 and 770.7 — which
 * is why a hall's rings are walked a PATHING CELL apart rather than
 * the base's `SITE_RING_STEP` (768, 800, …): one ring is easily blocked outright, and a blocked
 * expansion hall is silent — `startUnit` has already reserved its gold by the time placement
 * fails, so the AI pays for a hall it never founds, every pass, and starves everything below
 * it in the build order.
 *
 * The other three races have no such ceiling — their hall only needs its miners' walk to be
 * short — and holding them to the elf's band is that same cost for nothing. Give them a wider
 * search; 300 past the floor is still a shorter haul than the width of a base.
 */
const EXPANSION_HALL_RANGE_WIDE = HALL_MINE_DISTANCE + 300;

/** Placement search: rings this far apart, out to this far from the town centre. */
const SITE_RING_STEP = 96;
const SITE_MAX_RADIUS = 1800;

/**
 * How many workers a gold mine takes at once — the number every "is that mine crewed" question
 * in the game is asked against, and the one the idle-worker fallback fills up to
 * (`workIdleWorkers`). Five is the mine's own capacity in WC3, which is why every race's
 * harvest plan is written in fives (plus/plan.ts `MINE_CREW`, and human.ai's own 4+1).
 */
const MINE_SEATS = 5;
/** Seconds a crewed mine may hold the same gold before its crew is sent back in — see
 *  `AiPlayer.kickStalledMines`. Ours: longer than any honest gap between two loads. */
const MINE_STALL = 40;
/** How long a Tavern errand (`hireAtTavern`) holds its worker off the economy after the last pass
 *  that asked for the hire — long enough to cross a melee map, short enough that an abandoned
 *  errand is a minute's lost mining at most. OURS. */
const TAVERN_ERRAND = 60;

/** A guard tower goes at the FRONT of a town — between its hall and the enemy — rather than
 *  wherever the spiral first fits. This is how far from the hall it aims. */
const TOWER_RADIUS = 640;

/** `CaptainReadinessHP` — the group turns for home below this share of its hit points, and
 *  `CaptainRetreating` stays true until it is back. */
const RETREAT_HP_FRACTION = 0.35;
/** …and comes back out once it has healed to this. */
const REGROUP_HP_FRACTION = 0.7;

/**
 * Build passes a halted row may spend WITHOUT once getting nearer to its price before the
 * ladder is let past it for a single pass — see `AiPlayer.releaseStall`.
 *
 * Twenty, which is forty seconds for a Normal Computer+ and twenty for an Insane one
 * (`PlusProfile.buildPeriod`) and about a minute for the classic AI. Long enough that a player
 * genuinely saving up for a Keep is never interrupted — a saving row beats its own best on
 * nearly every pass, which resets the count — and short enough that a computer which has
 * walked into a corner is out of it before the corner decides the match.
 */
const STALL_PASSES = 20;

// SetPeonsRepair — how far both AIs go about it (`AiPlayer.applyRepairs`). Every number below
// is OURS: the FLAG is Blizzard's (common.ai 792, `SetPeonsRepair(true)` inside `StandardAI`),
// and what the engine's C++ does once it is set is described in no file in the install. They are
// one rule seen from three sides — the hall must not fall, mending is worth a worker's walk only
// once something is actually hurt, and the economy is never dismantled to do it.

/** A finished building under this share of its life is worth a worker's walk. Not "any damage
 *  at all": a stray arrow at 99 % would pull a miner off the gold for two seconds of mending. */
const REPAIR_AT = 0.9;
/**
 * THE MOST WORKERS THAT MAY EVER BE MENDING AT ONCE — two, whatever is damaged and however
 * badly. The developer's own ceiling, and the reason for it is what a raid looks like from the
 * inside: a base that has just been hit is damaged EVERYWHERE, so a per-building crew with no
 * cap over it walks the whole economy off the mine and into the rubble, and a computer that has
 * stopped earning cannot pay for the repairs it has ordered (`tickRepair` charges gold and
 * lumber per hit point restored and abandons the job when the bank empties).
 */
const REPAIR_MAX = 2;
/** `resumeOrphans`: how long a site must have stood with nobody building it before a worker is
 *  sent, and how close something hostile may be before the site is left until the fight is over.
 *  OURS. */
const ORPHAN_GRACE = 3;
const ORPHAN_DANGER = 700;
/** Workers put on one damaged building… */
const REPAIR_CREW = 1;
/** …and on the HALL, which is the one building whose loss ends the game: it may have BOTH of
 *  them, which is why `applyRepairs` sorts by "is it the hall" before it sorts by how hurt
 *  anything is. Nothing else in the base is worth the whole allowance. */
const REPAIR_HALL_CREW = REPAIR_MAX;
/** Gold under which only the HALL is worth mending. Repair is not free — it is charged per hit
 *  point restored, off the target's own `goldRep`/`lumberRep` (`SimWorld.repairRates`) — and a
 *  computer down to its last hundred gold needs it for a worker, not for a Farm's paintwork. */
const REPAIR_GOLD = 100;
/**
 * …and the floor under even the hall: a worker is only sent at a building the bank can pay to
 * mend for this many SECONDS (gold and lumber both, at the worker's own `repairRates`).
 * `tickRepair` charges per tick and stands the worker down the tick the bank cannot cover, so a
 * hire the bank cannot fund is a worker that kneels for ONE frame and stands up again — and
 * this pass, which runs every couple of seconds, hired it again every time. That was the
 * Computer+ Acolyte "jittering" at its hall: a computer spends every coin it has, its bank sits
 * at a few gold, and the hall alone was exempt from `REPAIR_GOLD`. OURS, like the rest.
 */
const REPAIR_FUND_SECS = 3;

export class AiPlayer {
  /** `hero_id`/`hero_id2`/`hero_id3` — PickMeleeHero's three picks, in order. */
  heroId = "";
  heroId2 = "";
  heroId3 = "";
  /** `SetSkillArray` — hero type → the ten levels' abilities (index 0 is level 1). */
  readonly skills = new Map<string, string[]>();
  /** `basic_opening` — every race script's opening latch. */
  basicOpening = true;
  /** `take_exp` — StartExpansion sets it when an expansion is wanted. */
  takeExp = false;
  /** `min_creeps`/`max_creeps`/`allow_air_creeps` — CreepAttackEx's filter. */
  minCreeps = -1;
  maxCreeps = 0;
  allowAirCreeps = false;
  /** `exp_seen` — how many attack decisions have gone by with an enemy expansion in view. */
  expSeen = 0;
  /** The handful of race-script globals that are genuinely per-player STATE rather than a
   *  count derived from the world: undead.ai's `AG`/`WG` ghoul split and elf.ai's `wave` and
   *  `archer_opening`. They live here because a `MeleeScript` is one shared object serving
   *  every computer slot on the map — a module-level global would be all of them at once. */
  readonly vars: Record<string, number> = {};

  /**
   * The unit ids the CAPTAIN is holding — assigned once by `MeleeAi` and mutated in place, so
   * this is a live view of the attack group rather than a copy.
   *
   * Read by `applyHarvest`, and it is the other half of the Ghoul: `HarvestWood(0, WG)` asks
   * for the ghouls the wave did NOT take, so without this the harvest plan would walk every
   * ghoul in the attack group straight back into the forest a second after the captain
   * mustered it.
   */
  captainHeld: ReadonlySet<number> = new Set();
  /** The worker walking to a Tavern to stand at its door while a hero is hired, or 0 — see
   *  `hireAtTavern`. Spoken for like `captainHeld`, or the harvest plan walks it straight back. */
  tavernRunner = 0;
  /** …and the game clock at which the errand lapses unless a hire pass renews it: a row that
   *  stops asking (the plan moved on, the hero came some other way) must hand the worker back. */
  private tavernRunnerUntil = 0;
  /** …and the shop it is walking to (`hireFromShop`), so a second errand can tell it is taken. */
  private runnerShop = 0;
  /** Building id → when it was first seen going up with nobody building it (`resumeOrphans`). */
  private orphanSince = new Map<number, number>();
  /** Is this unit the army's, the scout, or on the Tavern errand — anything but the economy's? */
  private spokenFor(id: number): boolean {
    if (this.captainHeld.has(id)) return true;
    return id === this.tavernRunner && this.host.world.elapsed < this.tavernRunnerUntil;
  }

  /** This computer's own stream, as STATE (sim/streams.ts) — a saved game writes its position. */
  private readonly stream: ParkMillerStream;
  private rng(): number {
    return this.stream.next();
  }
  private buildList: BuildRow[] = [];
  private assault: AssaultRow[] = [];
  private towns: Town[] = [];
  /** The running census, rebuilt once per build pass (what `set_vars` does once a second). */
  private census = new Map<string, Census>();
  private censusStamp = -1;
  private pass = 0;
  /** `total_gold`/`total_wood` — OneBuildLoop's running reservation. */
  private totalGold = 0;
  private totalWood = 0;
  /** The harvest plan `ClearHarvestAI`/`HarvestGold`/`HarvestWood` build up, in call order. */
  private harvestPlan: Array<{ res: "gold" | "lumber"; town: number; count: number }> = [];
  /** Per mine we crew: the gold it held when it was last seen PAYING, and when that was. What
   *  `kickStalledMines` measures a crew against — see it for why the mine's own gold is the
   *  reading and not our bank. */
  private mineWatch = new Map<number, { gold: number; since: number }>();
  /** Buildings this pass means to UPGRADE, and which `trainUnits` therefore leaves alone —
   *  rebuilt at the top of every `runBuildLoop`. See `holdForUpgrades`. */
  private upgradeHold: ReadonlySet<number> = new Set();

  constructor(
    readonly player: number,
    readonly race: string,
    readonly difficulty: number,
    private readonly host: AiHost,
    startX: number,
    startY: number,
    seed: number,
  ) {
    // The AI's own stream, NOT `SimWorld.random()`. The sim's stream is part of the match's
    // identity (a client replays it), and an AI that drew from it would advance it on the host
    // and nowhere else. Seeded off the match seed and the slot so two computers on one map
    // still pick different heroes.
    //
    // The seed is MIXED before it reaches the generator. Park–Miller's first draw is
    // `seed × 16807 / (2³¹ − 1)`, so a SMALL seed always opens near zero: a dev boot's `?seed=`
    // is in the thousands, and over 48 observed matches on seeds 2001–2048 every Computer+ seat
    // rolled the FIRST build in its race's table — one build per race, every match. A lobby's seed
    // is drawn up to 2³¹ (fdfSkirmish.ts) and never showed it, but nothing about the stream should
    // depend on that. `mixSeed` spreads neighbouring seeds across the whole range.
    this.stream = new ParkMillerStream(mixSeed(seed + player * 7919 + 1));
    this.bypassFog = difficulty === MELEE_INSANE;
    const mine = host.world.nearestMine(startX, startY, 3000);
    this.towns.push({ x: startX, y: startY, mineId: mine?.id ?? 0 });
  }

  // ======================================================================================
  //  Trace helpers — the numbers the scripts read (GetGold, FoodUsed, GetUnitCount…)
  // ======================================================================================

  /** `GetGold()` — PLAYER_STATE_RESOURCE_GOLD. */
  gold(): number {
    return this.host.world.stashOf(this.player).gold;
  }

  /** `GetWood()` — PLAYER_STATE_RESOURCE_LUMBER. */
  wood(): number {
    return this.host.world.stashOf(this.player).lumber;
  }

  /** `MeleeDifficulty()`. */
  meleeDifficulty(): number {
    return this.difficulty;
  }

  /**
   * Does this computer KNOW about that enemy thing?
   *
   * The one advantage an INSANE computer has that is not a number: it is told everything, fog
   * or no fog — "completely bypassing the fog of war to always know your base location and
   * unit movements" is how the difficulty has been described for as long as it has existed.
   * An easy or a normal computer has to have laid eyes on it.
   *
   * **What this deliberately does NOT gate**, because none of it is fog knowledge in WC3
   * either: the enemy's MAIN base (every melee player is handed the start locations — that is
   * what a melee map's start locations ARE, and the AI's waves have always walked to them),
   * the CREEP CAMPS (map data too, which is why every computer creeps from the first minute),
   * and the AI's own towns. What is gated is what you can only learn by looking: a hall that
   * went up somewhere the map never promised one, and whether it has towers around it.
   */
  knows(u: SimUnit): boolean {
    return this.detects(u) && (this.bypassFog || this.host.visible(this.player, u.x, u.y));
  }

  /**
   * Is this body one our side can SEE at all — not invisible, or under our True Sight?
   *
   * The half of `knows` the fog grid cannot answer: a melded Murloc Nightcrawler (`[Ashm]`) or a
   * Wind Walking Blademaster stands on ground we have in plain view and is still not there for
   * us. It is asked before `bypassFog`, because it is not fog: the sim drops an attack on a unit
   * the attacker's team does not detect (`SimWorld.teamDetects`, `tickAttack`'s "it vanished"),
   * so an AI that aims at one — whatever it is told about the map — is an army ordered at nothing
   * every few seconds. Same rule as the casters' `seenFoes` (issue #378). Detection is a TEAM's,
   * and the team is read off any body of ours: a player with none has no eyes either.
   */
  detects(u: SimUnit): boolean {
    if (!u.invisible || u.owner === this.player) return true;
    for (const own of this.host.world.units.values()) {
      if (own.owner !== this.player) continue;
      return own.team === u.team || this.host.world.teamDetects(own.team, u.x, u.y, u);
    }
    return false;
  }

  /**
   * Is this player told everything, fog or no fog?
   *
   * Defaults to "insane, and only insane", which is the classic computer's own rule (above).
   * It is a FIELD rather than the test itself because Computer+ turns it off at every
   * difficulty: an improved AI that plays better by seeing through walls is not an improved
   * AI, and issue #124 asks for meaningful difficulties rather than bigger advantages. See
   * src/ai/plus/ and docs/computer-plus.md. (Assigned in the constructor rather than here:
   * `difficulty` is a parameter property and is not written until the constructor runs.)
   */
  bypassFog = false;

  /**
   * `SetPeonsRepair(state)` — a common.ai native, and the switch under `applyRepairs`.
   *
   * **On for every melee computer, at every difficulty.** `StandardAI` sets it unconditionally
   * (common.ai 792) in the same block as `SetGroupsFlee`/`SetHeroesFlee`/`SetIgnoreInjured`, so
   * a melee computer mending its buildings is not a Hard-and-above behaviour — both AIs turn it
   * on at seat time. The flag is GRADED in campaigns instead, which is why it exists at all:
   * `CampaignAI` asks for it only at `MAP_DIFFICULTY_HARD` (common.ai 2414), and a chapter's own
   * `.ai` script turns it on for itself where the mission wants it (`u08x05.ai`, `n07_red.ai`…).
   *
   * A FIELD rather than a hard-coded `true` for exactly that reason: a campaign AI is entitled
   * to leave it off.
   */
  peonsRepair = false;

  /** `GetRandomInt(low, high)`, off the AI's own stream. */
  randomInt(low: number, high: number): number {
    return low + Math.floor(this.rng() * (high - low + 1));
  }

  /**
   * `GetUnitCount(id)` — everything of this type the player has SPOKEN FOR: standing units,
   * structures under construction, jobs in production queues, units finished but not yet
   * born, and build orders a worker is still walking to.
   *
   * That last clause is the one that matters and has no direct WC3 analogue to copy: the
   * original engine reserves a production request inside `SetProduce` itself, so a Farm it
   * has decided on already counts. Ours counts the worker's `buildPending`/queued `buildnew`
   * instead, which is the same fact read off the world rather than off a private table —
   * without it, `SetBuildUnit(1, HOUSE)` re-orders a Farm every pass and the AI carpets its
   * base in half-built Farms while never finishing one.
   */
  count(id: string): number {
    return this.censusOf(id).all;
  }

  /** `GetUnitCountDone(id)` — standing and finished only. */
  countDone(id: string): number {
    return this.censusOf(id).done;
  }

  /** `GetTownUnitCount(id, town, done)`. */
  countAt(id: string, town: number, done: boolean): number {
    const c = this.censusOf(id);
    return (done ? c.doneAt : c.allAt).get(town) ?? 0;
  }

  /** `TownCountEx(id, only_done, town)` — the count with upgraded forms folded in. */
  townCountEx(id: string, onlyDone: boolean, town: number): number {
    const self = town === -1
      ? (onlyDone ? this.countDone(id) : this.count(id))
      : this.countAt(id, town, onlyDone);
    let n = self;
    // The equivalents are counted with `only_done` FALSE whatever was asked, exactly as
    // TownCountEx does: a Keep going up over your Town Hall still means you have a hall.
    for (const other of TOWN_COUNT_EQUIVALENTS[id] ?? []) {
      n += town === -1 ? this.count(other) : this.countAt(other, town, false);
    }
    return n;
  }

  /** `TownCount(id)`. */
  townCount(id: string): number {
    return this.townCountEx(id, false, -1);
  }

  /** `TownCountDone(id)`. */
  townCountDone(id: string): number {
    return this.townCountEx(id, true, -1);
  }

  /** `TownCountTown(id, town)`. */
  townCountTown(id: string, town: number): number {
    return this.townCountEx(id, false, town);
  }

  /** `HallsCompleted(id)` — nothing of this type is still going up. */
  hallsCompleted(id: string): boolean {
    return this.townCount(id) === this.townCountDone(id);
  }

  /**
   * Could this player buy `heroId` as its NEXT hero right now — its requirement TIER, indexed by
   * how many heroes it already has (`Requires1=TWN2,…`: a second hero waits on the tier-2 hall,
   * a third on the tier-3 one), the same index the authority's `train` uses. Living and fallen
   * heroes both count, as they do there.
   */
  heroLegal(heroId: string): boolean {
    const world = this.host.world;
    let heroes = world.fallenHeroesOf(this.player).length;
    for (const u of world.units.values()) if (u.owner === this.player && u.hp > 0 && u.isHero && !u.isIllusion) heroes++;
    return world.canMake(this.player, heroId, heroes);
  }

  /** Does this player meet a tech id's own `Requires` — the sim's answer (`SimWorld.techMeets`),
   *  read off the same data the authority refuses an order against. A build row that cannot be
   *  LEGAL is worse than useless: `startUnit` prices it and reserves its gold off the running
   *  budget before `setProduce` is refused, so an unmet row taxes every row under it, every
   *  pass, and buys nothing. Ask this before emitting one that has a requirement. */
  techMeets(id: string): boolean {
    return this.host.world.techMeets(this.player, id);
  }

  /** `GetUpgradeLevel(id)`. */
  upgradeLevel(id: string): number {
    return this.host.world.tech?.researchLevel(this.player, id) ?? 0;
  }

  /** Has research `id` BEGUN — researched already, or in one of our buildings' queues? */
  researchBegun(id: string): boolean {
    if (this.upgradeLevel(id) > 0) return true;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.building) continue;
      if (u.building.queue.some((job) => job.kind === "research" && job.unitId === id)) return true;
    }
    return false;
  }

  /** `FoodUsed()` / `FoodCap()`. Food made is the LIVE cap, so a Farm still going up
   *  doesn't count — which is why the scripts compare against their own `c_food_made`
   *  (halls × GetFoodMade(hall) + farms × GetFoodMade(farm)) instead. */
  foodUsed(): number {
    return this.foodOf().used;
  }

  foodCap(): number {
    // Clamped to the ceiling like the real state is: past 100 another Farm makes nothing, so a
    // computer reading 106 would be told it has room for units the authority refuses.
    return Math.min(this.foodOf().made, this.host.foodCeiling(this.player));
  }

  /** `GetPlayerState(PLAYER_STATE_FOOD_CAP_CEILING)`. */
  foodCeiling(): number {
    return this.host.foodCeiling(this.player);
  }

  /** `GetFoodMade(id)` — a type's supply contribution, off its own registry row. */
  foodMade(id: string): number {
    return this.host.registry.get(id)?.foodMade ?? 0;
  }

  /** `GetMinesOwned()` — towns whose mine still has gold and whose hall is standing. */
  minesOwned(): number {
    let n = 0;
    for (let t = 0; t < this.towns.length; t++) if (this.townHasMine(t) && this.townHasHall(t)) n++;
    return n;
  }

  /** `GetGoldOwned()` — the gold left in those mines. This is the number every race script
   *  expands on (`c_gold_owned < 2000`), so it must count the ORE, not the purse. */
  goldOwned(): number {
    let n = 0;
    for (let t = 0; t < this.towns.length; t++) {
      if (!this.townHasHall(t)) continue;
      const mine = this.host.world.mines.get(this.towns[t].mineId);
      if (mine) n += mine.gold;
    }
    return n;
  }

  /** `TownHasMine(town)`. */
  townHasMine(town: number): boolean {
    const t = this.towns[town];
    if (!t) return false;
    const mine = this.host.world.mines.get(t.mineId);
    return !!mine && mine.gold > 0 && !this.mineTaken(mine);
  }

  /**
   * `TownHasHall(town)` — a FINISHED depot inside the town.
   *
   * "Depot" and not "town hall", because for two races the thing that makes a mine YOURS is
   * not a hall at all: a Haunted Gold Mine pays its Acolytes where they kneel and an
   * Entangled Gold Mine pays the wisps inside it, and neither needs a Necropolis or a Tree
   * standing over it to be a working mine (docs/undead.md, docs/night-elf.md). So a building
   * of ours ON this town's mine counts, and that is what keeps `GetMinesOwned` honest for
   * the two races whose expansion is the mine building itself.
   */
  townHasHall(town: number): boolean {
    const t = this.towns[town];
    if (!t) return false;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.building) continue;
      if (u.building.constructionLeft > 0) continue;
      if (u.mineId === t.mineId && t.mineId > 0) return true; // an Entangled Gold Mine
      if (this.host.world.hauntsMines(u.typeId) && Math.hypot(u.x - t.x, u.y - t.y) <= MINE_CLEAR) return true;
      if (!u.depotGold) continue;
      if (Math.hypot(u.x - t.x, u.y - t.y) <= TOWN_RADIUS) return true;
    }
    return false;
  }

  /** `TownWithMine()` — the first town still worth mining. */
  townWithMine(): number {
    for (let t = 0; t < this.towns.length; t++) if (this.townHasMine(t)) return t;
    return 0;
  }

  /** The town a world point belongs to (-1 if none) — how the per-town census is bucketed. */
  private townAt(x: number, y: number): number {
    let best = -1;
    let bestD = TOWN_RADIUS;
    for (let t = 0; t < this.towns.length; t++) {
      const d = Math.hypot(this.towns[t].x - x, this.towns[t].y - y);
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  // ======================================================================================
  //  The build array — SetBuildUnit and friends (common.ai 977–1045)
  // ======================================================================================

  /** `InitBuildArray()`. */
  initBuildArray(): void {
    this.buildList = [];
  }

  /** `SetBuildAll(t, qty, id, town)` — the one push every setter below goes through.
   *
   *  …and the one place a row for something this EDITION does not have is dropped (`makeable`),
   *  so no setter above it and no race file has to know which game it is playing. */
  private setBuildAll(type: number, qty: number, item: string, town: number): void {
    if (qty > 0 && this.makeable(item)) this.buildList.push({ type, qty, item, town });
  }

  /** `SetBuildAll` as a SCRIPT wrote it — a map's own `.ai` (src/ai/scriptAi.ts) fills
   *  common.ai's `build_*` arrays in JASS, and each pass hands the rows over through here
   *  exactly as they stand, type and town included. */
  setBuildRow(type: number, qty: number, item: string, town: number): void {
    this.setBuildAll(type, qty, item, town);
  }

  /**
   * Does the loaded tech tree have this id AT ALL — a unit, a building or an upgrade this
   * edition's data declares?
   *
   * Both AIs' build orders are written against The Frozen Throne: `human.ai`/`orc.ai`/… are the
   * expansion's scripts, and plus/races.ts was measured on the expansion's tables. Reign of Chaos
   * reads its object tables out of `Melee_V0\Units\` (src/vfs/edition.ts), and those have no
   * section at all for anything the expansion added — no `[hvlt]`/`[ovln]`/`[utom]`/`[eden]` in
   * any `Melee_V0\Units\*UnitFunc.txt`, no fourth hero (`Hblm`/`Oshd`/`Ucrl`/`Ewar`), no
   * `hspt`/`hdhw`/`otbr`/`ospw`/`uobs`/`emtg`/`efdr`, no `hatw`/`uzg2` tower upgrade, and none
   * of `Rhss`/`Rhfc`/`Rhfs`/`Rhrt`/`Rhcd`/`Robk`/`Rolf`/`Rorb`/`Rowt`/`Rubu`/`Rusm`/`Rusp`/
   * `Reeb`/`Reec`/`Rehs`/`Rers`/`Rews` in the `*UpgradeFunc.txt`. (`UnitData.slk` still carries
   * a row for the units — the World Editor lists them — but `UnitBalance.slk` has no price for
   * them and no building `Trains` or `Builds` them.)
   *
   * A row for such an id is not harmless. `startUnit` read a missing BALANCE row as a free unit
   * and went on to `SetProduce` it every pass, and a Computer+ hero row naming a Blood Mage never
   * produced the first hero at all — which the rows under it wait on.
   *
   * The question is `TechRegistry.produces` — does anything TRAIN, BUILD, RESEARCH, UPGRADE INTO
   * or SELL this id — and not `has`, which only says whether the id has a node of its own. The
   * difference is a whole race's supply: RoC's Orc Burrow and Moon Well research nothing and so
   * have no node, while `[opeo] Builds=…,otrb` and `[ewsp] Builds=…,emow` build them all game.
   * Read through `has`, both AIs dropped their supply row and sat food-blocked at 10/10 with
   * thousands of gold banked (see `produces` in data/techtree.ts). It is the DATA that decides
   * either way, including a custom map's object overlay. A host with no registry (the headless
   * stub hosts in tools/) is taken at its word, as before.
   */
  makeable(id: string): boolean {
    if (!id) return false;
    const tech = this.host.tech as Partial<TechRegistry> | undefined;
    return typeof tech?.produces !== "function" || tech.produces(id);
  }

  /** `SetBuildUnit(qty, id)` — "have at least qty of these". */
  setBuildUnit(qty: number, item: string): void {
    this.setBuildAll(BUILD_UNIT, qty, item, -1);
  }

  /** `SetBuildNext(qty, id)` — the RELATIVE form: while short of qty, ask for one more than
   *  is finished. (Note it reads `GetUnitCount` for the test and `GetUnitCountDone`+1 for the
   *  ask, which is what keeps it from queueing the whole shortfall at once.)
   *
   *  Both counts are common.ai's PLAIN ones, except for a UNIT with another FORM
   *  (`FORM_EQUIVALENTS`), which folds as `TownCount` does. The row's ask is answered by
   *  `startUnit`, which folds — so a plain test and a folded answer disagreed for every soldier
   *  that changes form: four Head Hunters turned Berserkers by `Robk` read as NONE here, asked
   *  for "one", and `startUnit` found four and called it met, so not one more Berserker was
   *  ever trained (and the same for a Druid of the Claw living in Bear Form, and a Gargoyle in
   *  Stone Form — undead.ai's `SetBuildNext(4, GARGOYLE)`). A STRUCTURE TIER is not folded:
   *  undead.ai asks this row for `NECROPOLIS_2`, and counting a Black Citadel as a Halls made a
   *  Citadel main upgrade its Necropolis expansion where Blizzard's does nothing (#381). */
  setBuildNext(qty: number, item: string): void {
    const form = FORM_EQUIVALENTS.has(item);
    if ((form ? this.townCount(item) : this.count(item)) >= qty) return;
    this.setBuildAll(BUILD_UNIT, (form ? this.townCountDone(item) : this.countDone(item)) + 1, item, -1);
  }

  /** `SecondaryTown(town, qty, id)` / `SecTown`. */
  secondaryTown(town: number, qty: number, item: string): void {
    this.setBuildAll(BUILD_UNIT, qty, item, town);
  }

  /** `SetBuildUpgr(qty, id)` — qty is the LEVEL wanted. An easy computer researches level 1
   *  of anything and no more, which is the file's own rule and not a simplification. */
  setBuildUpgr(level: number, item: string): void {
    if (this.difficulty !== MELEE_NEWBIE || level === 1) this.setBuildAll(BUILD_UPGRADE, level, item, -1);
  }

  /**
   * A research row that SAVES for itself — ours, beside `setBuildUpgr`.
   *
   * An ordinary research row neither reserves nor halts: it is bought out of whatever the rows
   * above it left, and only if a building that researches it is IDLE (`setUpgrade`). For the
   * unit-ability unlocks that is never: Defend is researched at the Barracks, Web and Ghoul Frenzy
   * at the Crypt, the Berserker Upgrade at the orc Barracks — buildings the army rows keep busy
   * for the whole match — and Web's 150 LUMBER is the undead's scarcest thing. Measured live: an
   * Insane human that had scouted twelve enemy ranged units had no Defend at fourteen minutes, and
   * an Insane undead with both of Web's requirements standing never bought it at all.
   *
   * So this row, once the research is LEGAL (its own `Requires`, and a building that researches
   * it standing), does what a unit row does: it keeps its price back from every row below until
   * it is paid (`runBuildLoop`), and once it is paid it holds one of its buildings out of
   * `trainUnits` for the pass so the research can actually start (`holdForUpgrades` — the
   * tier-up's own trick). It never HALTS the loop: the rows below simply see less.
   */
  setBuildUpgrSaved(level: number, item: string): void {
    this.buildList.push({ type: BUILD_UPGRADE, qty: level, item, town: -1, save: true });
  }

  /** Is this research row one the loop should save for right now — not yet at `level`, its own
   *  requirements met, and a building of ours that researches it standing? */
  private researchDue(level: number, id: string): boolean {
    // The NEXT rank's requirements, not the first's: `[Redc] Requires=` is empty and
    // `Requires1=etoe`, so asked of rank 1 a Druid Training row aimed at rank 2 saved its price
    // at tier 2 for a research no building could start until the Tree of Eternity.
    const next = this.upgradeLevelOrQueued(id);
    if (next >= level || !this.techMeets(id)) return false;
    if (next > 0 && this.host.world.tech && !this.host.world.tech.meets(this.player, id, next)) return false;
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building || b.building.constructionLeft > 0) continue;
      if (this.host.tech.researches(b.typeId).includes(id)) return true;
    }
    return false;
  }

  /**
   * Hold `gold` (and `wood`) back from every row BELOW this point in the ladder (`BUILD_RESERVE`). Not a
   * Blizzard setter — the race scripts never save for anything the build array does not
   * produce — but it is the build array's own mechanism: a row's price is reserved off
   * `total_gold` whether or not it started, and this is a row with a price and nothing to start.
   *
   * It can never be the row that halts the loop. The rows under it may halt for want of the
   * gold it holds, and that is the saving; but their shortfall SHRINKS with every coin mined,
   * so `releaseStall` reads it as a player saving up rather than as a dead end.
   */
  reserveGold(gold: number, wood = 0): void {
    if (gold > 0 || wood > 0) this.buildList.push({ type: BUILD_RESERVE, qty: gold, item: "", town: -1, wood });
  }

  /** `SetBuildExpa(qty, id)`. */
  setBuildExpa(qty: number, item: string): void {
    this.setBuildAll(BUILD_EXPAND, qty, item, -1);
  }

  /** `BasicExpansion(build_it, hall)`. */
  basicExpansion(buildIt: boolean, hall: string): void {
    if (buildIt && this.hallsCompleted(hall)) this.setBuildExpa(this.townCount(hall) + 1, hall);
  }

  /** `MeleeTownHall(town, hall)` — put a hall on a mine we hold but haven't built on. */
  meleeTownHall(town: number, hall: string): void {
    if (this.townHasMine(town) && !this.townHasHall(town)) this.secondaryTown(town, 1, hall);
  }

  /** `GuardSecondary(town, qty, id)` — towers (and burrows) for an expansion, and only for
   *  one that is actually a base: a mine with a hall on it. */
  guardSecondary(town: number, qty: number, item: string): void {
    if (this.townHasMine(town) && this.townHasHall(town)) this.secondaryTown(town, qty, item);
  }

  /** `BuildFactory(id)` — a second production building once the purse is deep. */
  buildFactory(item: string): void {
    this.setBuildUnit(this.gold() > 1000 && this.wood() > 500 ? 2 : 1, item);
  }

  /** `UpgradeAll(base, new)` — common.ai 1181: as many of the next tier as there are of the
   *  base standing (folded, so a hall already upgraded still counts as one to upgrade). */
  upgradeAll(base: string, next: string): void {
    this.setBuildUnit(this.townCountDone(base), next);
  }

  /**
   * `FoodPool(food, weak, id1, use1, strong, id2, use2)` — common.ai 1193: spend a pool of
   * `food` on two unit types, the STRONG one when it is allowed and the weak one otherwise,
   * each row asking for what is left of the pool once the other type's share (`TownCount`,
   * folded) is taken out. JASS integer division truncates toward zero, and a row asking for
   * none or fewer is dropped by `SetBuildAll`. Only Reign of Chaos's race scripts call it
   * (`Melee_V0\Scripts\*.ai`, src/ai/roc/).
   */
  foodPool(food: number, weak: boolean, id1: string, use1: number, strong: boolean, id2: string, use2: number): void {
    if (strong) this.setBuildUnit(Math.trunc((food - use1 * this.townCount(id1)) / use2), id2);
    else if (weak) this.setBuildUnit(Math.trunc((food - use2 * this.townCount(id2)) / use1), id1);
  }

  /** common.ai's `two_heroes` — `AwaitMeleeHeroes` latches it once the second hero has stood. */
  private twoHeroes = false;

  /**
   * `AwaitMeleeHeroes()` — common.ai 2510, as a test the captain POLLS rather than a loop that
   * sleeps: true once the first hero stands and, if a second hero has ever stood (`two_heroes`),
   * that one is standing too — unless an expansion is wanted (`take_exp`), which goes without it.
   * Called only by Reign of Chaos's `setup_force` (src/ai/roc/); the expansion's ports never
   * carried it.
   */
  awaitMeleeHeroes(): boolean {
    if (this.countDone(this.heroId2) > 0) this.twoHeroes = true;
    return this.countDone(this.heroId) > 0 && (this.takeExp || !this.twoHeroes || this.countDone(this.heroId2) > 0);
  }

  /** `FoodAvail(base)`. */
  foodAvail(farm: string, base: string): number {
    return this.foodMade(farm) * this.townCount(farm) + this.foodMade(base) * this.townCount(base);
  }

  // ======================================================================================
  //  OneBuildLoop — the build array read back (common.ai 1344–1380)
  // ======================================================================================

  /**
   * Walk the build array in order, spending a RUNNING budget.
   *
   * The two things that make this the whole strategy layer, both straight out of the file:
   * the cost of every row is deducted from `total_gold`/`total_wood` whether or not it was
   * actually started (so a row further down cannot spend the gold an earlier one is saving
   * for), and the loop RETURNS at the first unit row it cannot afford (so nothing below a
   * Barracks you are saving for gets bought first). An upgrade row that can't be afforded is
   * skipped rather than halting — `StartUpgrade`'s false return is discarded by the caller,
   * and that asymmetry is deliberate in the original.
   */
  runBuildLoop(): void {
    this.totalGold = this.gold();
    this.totalWood = this.wood();
    this.upgradeHold = this.holdForUpgrades();
    let released = false;
    for (const row of this.buildList) {
      if (row.type === BUILD_UPGRADE) {
        // A SAVING row that could not start keeps its price back from everything below it —
        // see `setBuildUpgrSaved`. May run the budget negative, exactly as a reserve row does.
        if (!this.startUpgrade(row.qty, row.item) && row.save && this.researchDue(row.qty, row.item)) {
          const cost = this.host.upgrades.cost(row.item, this.upgradeLevelOrQueued(row.item) + 1);
          this.totalGold -= cost.gold;
          this.totalWood -= cost.lumber;
        }
        continue;
      }
      if (row.type === BUILD_RESERVE) {
        // May run the budget below zero, which is the point: the next row that costs gold
        // then halts until the bank has covered the reserve AND it — see `reserveGold`.
        this.totalGold -= row.qty;
        this.totalWood -= row.wood ?? 0;
        continue;
      }
      const ok = row.type === BUILD_UNIT
        ? this.startUnit(row.qty, row.item, row.town)
        : this.startExpansion(row.qty, row.item);
      if (ok) continue;
      // …and the one exception to "the loop RETURNS": a row that has held the ladder for a
      // long time and is getting no CLOSER to being paid for lets one pass through. See
      // `releaseStall`. Only ever the first halt of a pass — once something has been let past,
      // the next row that cannot pay stops the list as it always did.
      if (released || !this.releaseStall(row.item)) return;
      released = true;
    }
    this.clearStall();
  }

  /** The row the loop last stopped on, the smallest shortfall seen while it has been stopped
   *  there, and how many passes it has failed to beat that. See `releaseStall`. */
  private stallItem = "";
  private stallBest = Infinity;
  private stallPasses = 0;
  /** What the row that just refused was short by, gold and lumber summed — a progress signal
   *  rather than a price, which is all `releaseStall` needs of it. */
  private stallShort = 0;

  /**
   * THE RELEASE VALVE: is this halt a player saving up, or is it a dead end?
   *
   * `OneBuildLoop` returning at the first row it cannot afford is the file's own rule and it is
   * what makes a build order an order — but it quietly assumes the shortfall SHRINKS. It does
   * not always. A row short of LUMBER on a player with nobody in the trees is short of it for
   * ever, and everything below that row never runs again — including the rows that would have
   * hired a lumberjack, put up a farm or trained the soldier that pays for itself. The same
   * shape closes over a computer that cannot reach the food to train what a row asks for: the
   * ladder stops at the row, and the farm that would have lifted the cap is underneath it.
   *
   * So the halt is allowed to stand for as long as it is EARNING. `stallBest` ratchets down
   * with every pass that gets nearer the price; only a row that has spent `STALL_PASSES`
   * passes without once beating its own best is let past, and only for that single pass, and
   * only for the first such row in the list. Nothing is abandoned — the row is asked for again
   * on the very next pass, and the ordinary rule applies again from there.
   *
   * `harvestPlan`'s minimum forest crew (plus/plan.ts `LUMBER_MIN`) makes the commonest way
   * into a dead end unreachable; this is the belt to that brace, and it is what keeps ANY such
   * state from being permanent whatever produced it.
   */
  private releaseStall(item: string): boolean {
    if (item !== this.stallItem) {
      this.stallItem = item;
      this.stallBest = this.stallShort;
      this.stallPasses = 0;
      return false;
    }
    if (this.stallShort < this.stallBest) {
      this.stallBest = this.stallShort; // still earning: the rule holds
      this.stallPasses = 0;
      return false;
    }
    if (++this.stallPasses < STALL_PASSES) return false;
    this.stallPasses = 0;
    this.stallBest = Infinity;
    return true;
  }

  private clearStall(): void {
    this.stallItem = "";
    this.stallBest = Infinity;
    this.stallPasses = 0;
  }

  /**
   * The buildings this pass intends to UPGRADE, held out of the training pool.
   *
   * A tier is an UPGRADE of the hall you already own (`setProduce`), and `upgradeExisting`
   * needs that hall IDLE — but the worker rows sit above the tier row in every build order
   * there is, and they re-fill the hall's queue on every pass. So the hall was never idle at
   * the moment the tier row was read: `upgradeExisting` found no candidate, `placeStructure`
   * was refused (no worker in the game builds a Stronghold), and the computer sat at tier 1
   * for as long as it still wanted workers — which, with `PlusProfile.workers` counted per
   * MINE, is most of a match that expands. Holding the candidate out of `trainUnits` for the
   * pass costs one worker a few seconds and is the whole of the fix.
   *
   * Only for a row that can actually be PAID for, so no hall is ever held hostage to a tier-up
   * the player is still saving for.
   */
  private holdForUpgrades(): Set<number> {
    const held = new Set<number>();
    // Gold a RESERVE row above this one is holding back (`reserveGold`): a tier row under it
    // cannot be paid for out of that, so its hall must not be held idle for it.
    let saved = 0;
    let savedWood = 0;
    for (const row of this.buildList) {
      if (row.type === BUILD_RESERVE) { saved += row.qty; savedWood += row.wood ?? 0; }
      // A SAVING research row that can be paid for holds ONE building that researches it, so the
      // research can start (`setBuildUpgrSaved`). One, not all: the rest keep producing.
      if (row.type === BUILD_UPGRADE && row.save && this.researchDue(row.qty, row.item)) {
        const cost = this.host.upgrades.cost(row.item, this.upgradeLevelOrQueued(row.item) + 1);
        if (this.gold() - saved < cost.gold || this.wood() - savedWood < cost.lumber) continue;
        for (const b of this.host.world.units.values()) {
          if (b.owner !== this.player || b.hp <= 0 || !b.building || b.building.constructionLeft > 0) continue;
          if (!this.host.tech.researches(b.typeId).includes(row.item)) continue;
          held.add(b.id);
          break;
        }
        continue;
      }
      if (row.type !== BUILD_UNIT) continue;
      const def = this.host.registry.get(row.item);
      if (!def?.isBuilding) continue;
      const have = row.town === -1 ? this.townCount(row.item) : this.townCountTown(row.item, row.town);
      if (have >= row.qty) continue;
      const sources = [...this.upgradeSources(row.item, row.town)];
      if (sources.length === 0) continue;
      const cost = this.rowCost(def, row.item, row.town);
      if (this.gold() - saved < cost.gold || this.wood() - savedWood < cost.lumber) continue;
      for (const b of sources) held.add(b.id);
    }
    return held;
  }

  /** `StartUnit(ask_qty, id, town)`. */
  private startUnit(askQty: number, id: string, town: number): boolean {
    const have = town === -1 ? this.townCount(id) : this.townCountTown(id, town);
    if (have >= askQty) return true;
    const need = askQty - have;

    const def = this.host.registry.get(id);
    if (!def) return true; // an id this install doesn't have is not a reason to stall the list
    const { gold: goldCost, lumber: woodCost } = this.rowCost(def, id, town);

    let affordQty = goldCost === 0 ? need : Math.floor(this.totalGold / goldCost);
    if (affordQty > need) affordQty = need;
    const affordWood = woodCost === 0 ? need : Math.floor(this.totalWood / woodCost);
    if (affordWood < affordQty) affordQty = affordWood;

    if (affordQty < 1) {
      // Waiting on resources: hold everything below this row — but record BY HOW MUCH, which is
      // what tells a player saving up from a dead end. See `releaseStall`.
      this.stallShort = Math.max(0, goldCost * need - this.totalGold)
        + Math.max(0, woodCost * need - this.totalWood);
      return false;
    }

    this.totalGold = Math.max(0, this.totalGold - goldCost * need);
    this.totalWood = Math.max(0, this.totalWood - woodCost * need);

    this.setProduce(affordQty, id, town);
    return true;
  }

  /** `StartUpgrade(level, id)`. The level compared against counts what is already IN a
   *  building's queue as well as what is researched, across ALL of our buildings: an upgrade
   *  is the player's, so a second Barracks is refused Defend while the first is on it
   *  (Authority `research`), and a row that asked again every pass would stall the ladder
   *  behind a purchase that can never happen. */
  private startUpgrade(level: number, id: string): boolean {
    const have = this.upgradeLevelOrQueued(id);
    if (have >= level) return true;
    const next = have + 1;
    const cost = this.host.upgrades.cost(id, next);
    if (this.totalGold < cost.gold || this.totalWood < cost.lumber) return false;
    if (!this.setUpgrade(id)) return false;
    // An upgrade that STARTED has spent its gold, so the rows under it must not be told they
    // still have it. Every other row in the loop reserves (`startUnit`, `startExpansion`) and
    // this one did not — which let a pass buy an upgrade and then commit the same gold to a
    // soldier, and the pass after it find the bank empty and stall.
    this.totalGold = Math.max(0, this.totalGold - cost.gold);
    this.totalWood = Math.max(0, this.totalWood - cost.lumber);
    return true;
  }

  /** The research level counting jobs in progress — `GetUpgradeLevel` plus the queues. */
  private upgradeLevelOrQueued(id: string): number {
    let level = this.upgradeLevel(id);
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      for (const job of b.building.queue) {
        if (job.kind === "research" && job.unitId === id) level = Math.max(level, job.level);
      }
    }
    return level;
  }

  /** `StartExpansion(qty, hall)`. */
  private startExpansion(qty: number, hall: string): boolean {
    if (this.townCount(hall) >= qty) return true;
    const town = this.nextExpansion();
    if (town < 0) return true;
    this.takeExp = true;

    const def = this.host.registry.get(hall);
    if (!def) return true;
    // Priced in BOTH resources, like every other row (`startUnit`). It used to ask about gold
    // alone, which is harmless while an expansion is always a Town Hall — a Necropolis, a Great
    // Hall and a Tree of Life are all bought with gold and lumber the player has long since
    // banked — and wrong for the one race whose expansion is a HAUNTED GOLD MINE: 225 gold and
    // **210 lumber** (UnitBalance.slk), so the row declared itself affordable on gold, the
    // authority then refused the build for want of the wood, and `setProduce` reported the
    // failure as a halt with a stale shortfall behind it. See `expand` in plus/plan.ts.
    if (def.goldCost > this.totalGold || def.lumberCost > this.totalWood) {
      this.stallShort = Math.max(0, def.goldCost - this.totalGold)
        + Math.max(0, def.lumberCost - this.totalWood);
      return false;
    }
    this.totalGold -= def.goldCost;
    this.totalWood -= def.lumberCost;

    // `GetExpansionFoe()` — creeps camped on the next expansion. The hall waits; the attack
    // sequence is what clears them (SingleMeleeAttack's `needs_exp` branch).
    if (this.expansionFoe()) return true;

    return this.setProduce(1, hall, town);
  }

  // ======================================================================================
  //  The producer — `SetProduce` / `SetUpgrade` / `SetExpansion`
  // ======================================================================================

  /**
   * `SetProduce(qty, id, town)` — make `qty` of this, wherever it comes from.
   *
   * Three different things wear this one name in WC3 and the id alone says which:
   *   · a UNIT is trained at a building that lists it in `Trains`;
   *   · a STRUCTURE is placed by a worker that lists it in `Builds`;
   *   · a TIER (Keep, Stronghold, Tree of Ages, Spirit Tower, Guard Tower) is an UPGRADE of a
   *     building you already own, and the scripts ask for it exactly like any other structure
   *     — `SetBuildUnit(1, KEEP)`. Reading that as "found a Keep" is the classic way to get an
   *     AI that never leaves tier 1, so the upgrade route is tried first.
   */
  private setProduce(qty: number, id: string, town: number): boolean {
    const def = this.host.registry.get(id);
    if (!def) return false;
    // A hero this player has lying DEAD is not trained again, it is brought back — which is
    // what every race script's "always rebuild heroes for defense" branch has always meant.
    // `GetUnitCountDone(hero_id)` reads 0 for a corpse, so the script asks for the hero by id
    // exactly as it would for a fresh one, and the engine turns that request into a revival.
    // Without this the AI would ask forever and be refused forever: the authority counts a
    // fallen hero as one you already have.
    if (def.isHero && this.reviveFallen(id)) return true;
    // A unit an upgrade has WITHDRAWN is made as the unit that replaced it — see `replacedBy`.
    if (!def.isBuilding) id = this.replacedBy(id);
    const made = !def.isBuilding ? this.trainUnits(qty, id)
      : this.upgradeExisting(id, town) || this.placeStructure(qty, id, town);
    // …and drop this type's cached count, so the REST of this same pass sees what was just
    // spoken for. Every route above lands synchronously in the world the census reads — a
    // train pushes onto the building's queue, a build sets the worker's `buildPending` — so a
    // re-count is honest rather than a guess at a reservation. Without it a build order that
    // asks for the same thing twice (undead.ai's `MeleeTownHall(0, …)` followed by
    // `SetBuildUnit(1, NECROPOLIS_1)`) starts it twice, in one pass, and pays for both.
    if (made) this.census.delete(id);
    return made;
  }

  /**
   * The unit to train when `id` is asked for: `id` itself, or — when an `rtma` upgrade has taken
   * it off the shelf (`maxAllowed` 0) — the form that upgrade put there instead, out of the same
   * fold `TownCount` uses. The Berserker Upgrade is the case: `[Robk]` withdraws `ohun` and
   * enables `otbk` (`TechTree.unitSwapForUpgrade`, which also morphs the ones standing), so a
   * build order that names Head Hunters asked the Barracks for a unit it no longer trains, was
   * refused every pass, and fielded no Berserkers past the ones the upgrade converted.
   */
  private replacedBy(id: string): string {
    const tech = this.host.world.tech;
    if (!tech || tech.maxAllowed(this.player, id) !== 0) return id;
    for (const alt of TOWN_COUNT_EQUIVALENTS[id] ?? []) {
      if (tech.maxAllowed(this.player, alt) !== 0 && !this.buildingsThatTrain(alt).next().done) return alt;
    }
    return id;
  }

  /** Train `qty` of a unit, spreading across every building that makes it. */
  private trainUnits(qty: number, id: string): boolean {
    let made = 0;
    for (const b of this.buildingsThatTrain(id)) {
      if (made >= qty) break;
      // One job at a time per building: WC3's AI does not stack five Grunts in one Barracks
      // while a second stands empty, and a deep queue is gold it cannot take back.
      if (b.building!.queue.length > 0) continue;
      // …and a building this pass means to UPGRADE is not a building to put a worker in. See
      // `holdForUpgrades` for the tier-up that could otherwise never start.
      if (this.upgradeHold.has(b.id)) continue;
      if (this.host.execute(this.player, { c: "train", buildingId: b.id, unitId: id })) made++;
    }
    // A hero none of our buildings trains is a TAVERN hero (Computer+'s hero pairings name them —
    // plus/races.ts `HeroCombo`), hired off a neutral shelf rather than out of an altar.
    if (made === 0 && qty > 0 && this.host.registry.get(id)?.isHero) return this.hireAtTavern(id);
    return made > 0;
  }

  /**
   * Hire a hero off a Tavern's shelf — and send somebody to stand at its door first.
   *
   * A Tavern belongs to Neutral Passive and sells to anybody, but only to a buyer with a unit at
   * the counter: its interact ability is `Ane2` "Select Unit" with a 450 reach (world.ts
   * `shopInteract`), which is the range `hasUnitAtShop` reads. A player walks a worker over; so
   * does this. The worker is `tavernRunner` until the hire lands, which keeps the harvest plan
   * off it, and then it is idle and the economy takes it back (`workIdleWorkers`).
   *
   * Not before the hero is LEGAL: a second hero waits on the tier-2 hall at a Tavern exactly as
   * at an altar (`SimWorld.soldUnitNeedsTech`), and a worker parked at the door for three minutes
   * waiting on a Keep is a worker not mining. Returns false while the errand is still walking,
   * which leaves the row's gold reserved — the build loop has already priced it.
   */
  private hireAtTavern(id: string): boolean {
    const world = this.host.world;
    const home = this.home();
    let tavern: SimUnit | null = null;
    let best = Infinity;
    for (const u of world.units.values()) {
      if (u.hp <= 0 || !u.building || u.building.constructionLeft > 0) continue;
      if (!this.host.tech.get(u.typeId).sellunits.includes(id)) continue;
      if (!world.canUseShop(u.id, this.player)) continue;
      const d = Math.hypot(u.x - home.x, u.y - home.y);
      if (d < best) { best = d; tavern = u; }
    }
    if (!tavern) return false;
    if (!this.heroLegal(id)) return false;
    return this.hireFromShop(tavern.id, id);
  }

  /**
   * Buy `id` off a neutral shelf, sending a worker to stand at the counter first — the half of
   * `hireAtTavern` that is not about Taverns. Computer+'s mercenaries on an ALTERED MELEE map
   * come through here too (plus/index.ts `mercSupplyPass`), and so share ONE runner with the
   * hero hire: the two never pull one worker two ways, and an errand the caller stops renewing
   * lapses after `TAVERN_ERRAND` either way. True only when the purchase was made.
   */
  /** Is the shop runner out on an errand to some OTHER shop? The hero hire is a build-ladder row
   *  and goes first; a mercenary errand waits for it rather than turning the worker round. */
  runnerBusyElsewhere(shopId: number): boolean {
    return this.tavernRunner !== 0 && this.host.world.elapsed < this.tavernRunnerUntil && this.runnerShop !== shopId;
  }

  hireFromShop(shopId: number, id: string): boolean {
    const world = this.host.world;
    const tavern = world.units.get(shopId);
    if (!tavern || tavern.hp <= 0) return false;
    if (world.hasUnitAtShop(tavern.id, this.player)) {
      if (!this.host.execute(this.player, { c: "train", buildingId: tavern.id, unitId: id })) return false;
      this.tavernRunner = 0;
      return true;
    }
    let runner = this.tavernRunner ? world.units.get(this.tavernRunner) : undefined;
    if (!runner || runner.hp <= 0 || runner.owner !== this.player) {
      runner = undefined;
      let near = Infinity;
      for (const u of world.units.values()) {
        // A PEON, not merely a worker: a Ghoul harvests lumber and is a soldier too, and the
        // army's own orders walked one picked here away from the counter for good.
        if (u.owner !== this.player || u.hp <= 0 || !u.worker || !u.isPeon || u.repair) continue;
        if (isOffField(u) || u.buildPending || u.insideBuild || u.constructing) continue;
        if (this.captainHeld.has(u.id)) continue;
        const d = Math.hypot(u.x - tavern.x, u.y - tavern.y);
        if (d < near) { near = d; runner = u; }
      }
      if (!runner) return false;
      this.tavernRunner = runner.id;
    }
    this.runnerShop = tavern.id;
    this.tavernRunnerUntil = world.elapsed + TAVERN_ERRAND;
    if (runner.order !== "move") {
      this.order({ c: "order", unitId: runner.id, order: { kind: "move", x: tavern.x, y: tavern.y }, queued: false });
    }
    return false;
  }

  /** Bring this hero type back, if we have one of it dead and an altar to do it at. */
  private reviveFallen(typeId: string): boolean {
    const fallen = this.host.world.fallenHeroesOf(this.player).find((f) => f.typeId === typeId && !f.revivingAt);
    if (!fallen) return false;
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft > 0 || b.building.queue.length > 0) continue;
      // An altar of ours — any altar revives any of our heroes, a Tavern hero included, the
      // same rule the authority applies. The AI never uses a Tavern for this: its scripts ask
      // for a hero by id and the altar is where their build order puts it.
      const t = this.host.tech.get(b.typeId);
      if (!t.revive) continue;
      if (this.host.execute(this.player, { c: "revive", buildingId: b.id, heroId: fallen.id })) return true;
    }
    return false;
  }

  /** Is a hero of this type lying DEAD and waiting for an altar — not already on its way back?
   *  What Computer+'s revive row asks (plus/plan.ts `reviveFirst`). */
  heroFallen(typeId: string): boolean {
    return !!typeId && this.fallenFor(typeId) !== null;
  }

  /** The corpse this row would bring back, or null — the same one `reviveFallen` would pick.
   *  A hero already on its way back (`revivingAt`) is not one this row still has to pay for. */
  private fallenFor(typeId: string): { level: number } | null {
    return this.host.world.fallenHeroesOf(this.player).find((f) => f.typeId === typeId && !f.revivingAt) ?? null;
  }

  /** The tier route: a building of ours whose `Upgrade` list names `id`. */
  private upgradeExisting(id: string, town: number): boolean {
    for (const b of this.upgradeCandidates(id, town)) {
      if (this.host.execute(this.player, { c: "upgradebuilding", buildingId: b.id, toTypeId: id })) return true;
    }
    return false;
  }

  /** Our own standing buildings that this row would UPGRADE rather than found — a Town Hall
   *  under a `SetBuildUnit(1, KEEP)`, a Ziggurat under a Spirit Tower. Whether they are BUSY or
   *  not: this answers "is this row an upgrade at all", which is the question `rowCost` and
   *  `holdForUpgrades` ask and which a job in a queue cannot change. */
  private *upgradeSources(id: string, town: number): Generator<SimUnit> {
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft > 0) continue;
      if (town >= 0 && this.townAt(b.x, b.y) !== town) continue;
      if (!this.host.tech.get(b.typeId).upgrade.includes(id)) continue;
      yield b;
    }
  }

  /** …and the ones that could take the order RIGHT NOW: idle only, since a building with
   *  anything in its queue refuses it (authority.ts `queueFull`). */
  private *upgradeCandidates(id: string, town: number): Generator<SimUnit> {
    for (const b of this.upgradeSources(id, town)) {
      if (b.building!.queue.length === 0) yield b;
    }
  }

  /**
   * What a build row would actually COST — which for a TIER-UP is not what its own unit costs.
   *
   * **A structure upgrade is charged the DIFFERENCE**, in WC3 and in our authority
   * (`authority.ts` "upgradebuilding": a Stronghold at 700/375 over a Great Hall at 385/185 is
   * 315/190). The build loop priced it at the new building's whole row instead — 705 gold and
   * 415 lumber for a Keep against the 320/210 the player is actually charged — so every
   * computer in the game, classic and Computer+ alike, sat at tier 1 waiting to bank rather
   * more than twice the money the tier-up costs. And because a unit row HALTS the loop while it
   * cannot afford itself (`runBuildLoop`), it was not only late: everything below it in the
   * ladder starved for the whole of that wait. This is the whole of the developer's "Computer+
   * is staying at Tier 1 for way too long for all races".
   *
   * Asked of the same scan that will actually place the order (`upgradeCandidates`), so the
   * price and the order can never disagree: with nothing of ours standing that upgrades into
   * `id`, `setProduce` will FOUND the building and the full row is the right price.
   */
  private rowCost(def: UnitDef, id: string, town: number): { gold: number; lumber: number } {
    // A HERO WE HAVE LYING DEAD IS NOT PRICED AT WHAT A HERO COSTS. `setProduce` turns this row
    // into a REVIVAL (`reviveFallen`), and a revival is priced off the hero's LEVEL:
    // `originalCost × (ReviveBaseFactor + ReviveLevelFactor × (level−1))`, which for a 425-gold
    // hero is 170 at level 1, 255 at level 3, 425 at level 7 and 552 at level 10 (capped at
    // `HeroMaxReviveCostGold`). So the base cost is wrong in BOTH directions and each way costs
    // the same behaviour — "the AI doesn't seem to want to revive their heroes":
    //
    //  · BELOW level 7 it over-reserves. A row the loop cannot afford HALTS it, so the whole
    //    build ladder waited for 425 gold to buy something that costs 170 — and everything
    //    under the hero row starved for the whole of that wait.
    //  · ABOVE it, it under-reserves. The row is declared affordable, the rows below spend the
    //    difference, the `revive` command is then refused by the authority for want of the real
    //    price (`stash.gold < cost.gold`), and `startUnit` reports success either way — so the
    //    altar stands empty and the ladder never notices.
    //
    // Priced honestly, the loop saves for a revival exactly as it saves for anything else.
    // …AND THE FIRST HERO OF A MELEE GAME COSTS NOTHING AT ALL. The authority charges it 0/0
    // (`hasFreeHero` — the opening's hero token, authority.ts `train`) and food is its only
    // price, but this row priced it at the full 425 gold and 100 lumber. A row the loop cannot
    // afford HALTS it, so an Insane computer whose altar was standing sat saving for a hero it
    // would never be charged for — reported as "takes about a minute to start training its first
    // hero even though it has food available" — with every row beneath it starved for as long.
    if (def.isHero && this.host.hasFreeHero?.(this.player)) return { gold: 0, lumber: 0 };
    const fallen = def.isHero ? this.fallenFor(id) : null;
    if (fallen) {
      const c = heroReviveCost("altar", def.goldCost, def.lumberCost, def.buildTime || 1, fallen.level);
      return { gold: c.gold, lumber: c.lumber };
    }
    if (def.isBuilding) {
      // `upgradeSources`, NOT `upgradeCandidates`: what this row COSTS cannot depend on whether
      // the hall happens to be busy this second. Priced off the idle-only scan it was, and a
      // hall training workers — which is a hall for most of the first three minutes, because the
      // worker rows sit above the tier row in the ladder — priced a Stronghold at its whole
      // 700/375 rather than the 315/190 the upgrade is charged. A row the loop cannot afford
      // HALTS it, so the ladder spent most of the opening stopped at a price it would never
      // actually have been asked for, with the Barracks, the upgrades and the army rows all
      // underneath it. Measured headless (tools/tests/ai-plus-ladder-test.cjs): a Normal computer of
      // every race halted on the tier row for four passes in five over the first two minutes.
      for (const b of this.upgradeSources(id, town)) {
        const from = this.host.registry.get(b.typeId);
        if (!from) break;
        return upgradeCost(from, def);
      }
    }
    return { gold: def.goldCost, lumber: def.lumberCost };
  }

  /** Place a structure: pick a worker, pick a site, order the build. */
  private placeStructure(qty: number, id: string, town: number): boolean {
    // Night elf gold is not a building order at all — an Entangled Gold Mine is what a Tree of
    // Life's `Aent` MAKES, so nothing may ever try to found one. See docs/night-elf.md.
    if (id === ELF_MINE) return false;
    const site = this.siteFor(id, town);
    if (!site) return false;
    const worker = this.freeWorker(id, site[0], site[1]);
    if (!worker) return false;
    void qty; // one at a time: the next pass places the next, once this one is spoken for
    return this.host.execute(this.player, {
      c: "build", unitId: worker.id, defId: id, x: site[0], y: site[1], queued: false,
    });
  }

  /** `SetProduce(qty, id, town)` called by a SCRIPT rather than by the loop above — common.ai's
   *  `StartUnit` outside `OneBuildLoop` (a campaign's `BuildAttackers` and its farms), and the
   *  few campaign files that call it by hand (src/ai/scriptAi.ts). */
  produce(qty: number, id: string, town: number): boolean {
    return this.setProduce(qty, id, town);
  }

  /** `SetUpgrade(id)` called by a script (src/ai/scriptAi.ts). */
  research(id: string): boolean {
    return this.setUpgrade(id);
  }

  /** What the last `runBuildLoop` pass left unspent — common.ai's `total_gold`/`total_wood`,
   *  which every OTHER thread's `StartUnit` prices itself against (src/ai/scriptAi.ts). */
  budgetLeft(): { gold: number; wood: number } {
    return { gold: Math.max(0, this.totalGold), wood: Math.max(0, this.totalWood) };
  }

  /** `ShiftTownSpot(x, y)` — move where the main town's buildings go (its centre), keeping
   *  its mine. */
  shiftTownSpot(x: number, y: number): void {
    if (this.towns[0]) this.towns[0] = { ...this.towns[0], x, y };
  }

  /** `SetUpgrade(id)` — research it at whichever building can. */
  private setUpgrade(id: string): boolean {
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft > 0 || b.building.queue.length > 0) continue;
      if (!this.host.tech.researches(b.typeId).includes(id)) continue;
      if (this.host.execute(this.player, { c: "research", buildingId: b.id, upgradeId: id })) return true;
    }
    return false;
  }

  private *buildingsThatTrain(id: string): Generator<SimUnit> {
    for (const b of this.host.world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft > 0) continue;
      if (!this.host.tech.trains(b.typeId).includes(id)) continue;
      yield b;
    }
  }

  // ======================================================================================
  //  Placement
  // ======================================================================================

  /**
   * Where a structure of this type goes.
   *
   * A mine-standing building (the undead Haunted Gold Mine) goes on the mine and nowhere
   * else. A hall for an EXPANSION goes beside that town's mine, close enough to be its depot.
   * A tower goes at the town's front, between its hall and the map's centre of gravity.
   * Everything else spirals out from the town centre until its footprint fits.
   */
  private siteFor(id: string, town: number): [number, number] | null {
    const world = this.host.world;
    const t = this.towns[Math.max(0, town)] ?? this.towns[0];
    if (!t) return null;

    if (world.hauntsMines(id)) {
      const mine = world.mines.get(t.mineId);
      if (!mine) return null;
      return world.hauntTarget(id, mine.x, mine.y, this.player) ? [mine.x, mine.y] : null;
    }

    const def = this.host.registry.get(id);
    if (!def) return null;

    // A hall placed for a town that has none yet is that town's DEPOT: it has to be within
    // haul range of the mine, so its ring is anchored on the mine rather than the town centre.
    // `townhall` is UnitData's own classification, and the same column `depotRoleFor` falls
    // back to for the campaign halls whose `Artn` row says nothing.
    if (def.classification.includes("townhall") && town >= 0 && !this.townHasHall(town)) {
      // The night elf's hall has to end up inside Entangle's reach; everyone else's only has to
      // be near. See EXPANSION_HALL_RANGE_WIDE.
      const mine = world.mines.get(t.mineId);
      if (mine) {
        // The elf's ceiling is Entangle's reach from the planted tree, hull to hull: the
        // mine's radius and the tree's own BODY on top of `Rng1`. See
        // EXPANSION_HALL_RANGE_WIDE for the band and why a hall walks its rings a cell apart.
        //
        // The body is the sim's own measure, `SimWorld.entangleBody`: the LARGER of the tree's
        // collision radius and its footprint's blocked radius — and it has to be that one,
        // because this ceiling is only worth anything if a tree planted under it then passes
        // `entangleTarget`. It used to be the footprint alone, and on a Tree of Life the two
        // differ where it matters: `12x12TreeOfLife` blocks an 8-cell span (radius 128) while
        // `[etol] collision` is 144. So the ceiling read 500 + 128 + 128 = 756, BELOW the 768
        // the hall rule starts at (`HALL_MINE_DISTANCE`) — the band was EMPTY, `siteFor`
        // answered null for every mine on the map, and a night elf computer never founded an
        // expansion at all (measured live on Echo Isles, both expansion mines: no site at 756,
        // a site at 768 and 771 once the ceiling is the sim's 772). The band is a few units wide
        // even so — the 64-unit build lattice puts 20 candidate spots in it round a mine — which
        // is why a hall's rings are walked a pathing cell apart and every one of them is tried.
        const fp = def.pathTex ? this.host.footprintOf(def.pathTex) : null;
        const body = Math.max(def.collision || 0, fp ? footprintRadius(fp) : 0);
        const reach = this.race === "nightelf"
          ? ENTANGLE_RANGE + mine.radius + body
          : EXPANSION_HALL_RANGE_WIDE;
        return this.spiral(def, mine.x, mine.y, HALL_MINE_DISTANCE, reach, t, PATHING_CELL);
      }
    }

    // A tower belongs at the town's threat-facing edge.
    if (this.isTower(def)) {
      const [fx, fy] = this.townFront(t);
      return this.spiral(def, fx, fy, 0, TOWER_RADIUS, t);
    }

    return this.spiral(def, t.x, t.y, MINE_CLEAR, SITE_MAX_RADIUS, t);
  }

  /**
   * A structure that shoots and does nothing else — the thing `GuardSecondary` asks for, and
   * the only kind that belongs at a town's threat-facing edge rather than in the cluster.
   *
   * `foodMade` is the clause that earns its place: three of the four races defend with a
   * building that ALSO feeds them (an Orc Burrow, a Ziggurat, a Moon Well), and those are
   * base furniture that happens to have a weapon, not a picket line. Without the test the
   * scripts' own `SetBuildUnit(c_burrow_done + 1, BURROW)` — a supply order — would march
   * the AI's farms out toward the enemy.
   */
  private isTower(def: UnitDef): boolean {
    return def.isBuilding && def.weapons.length > 0 && def.foodMade === 0
      && this.host.tech.get(def.id).trains.length === 0;
  }

  /** Where a town faces: away from its own hall, toward the nearest enemy town (or, with no
   *  enemy found yet, toward the map's other start locations by way of the world's centre). */
  private townFront(t: Town): [number, number] {
    const enemy = this.nearestEnemyBuilding(t.x, t.y);
    const tx = enemy ? enemy.x : this.host.world.grid.width * PATHING_CELL / 2 + this.host.world.grid.origin[0];
    const ty = enemy ? enemy.y : this.host.world.grid.height * PATHING_CELL / 2 + this.host.world.grid.origin[1];
    const d = Math.hypot(tx - t.x, ty - t.y) || 1;
    return [t.x + ((tx - t.x) / d) * TOWER_RADIUS, t.y + ((ty - t.y) / d) * TOWER_RADIUS];
  }

  /**
   * Spiral out from (cx, cy) for a spot this footprint fits on.
   *
   * The footprint is INFLATED by a cell on each side before it is tested, which is the whole
   * of "the AI leaves lanes to walk down": a building tested at its own size can be founded
   * flush against its neighbour, and a base built that way seals its own workers in. WC3's
   * pathing textures already carry a walkable blue border for the same reason; this widens it
   * by one more cell so two neighbours are always two cells apart rather than zero.
   */
  private spiral(def: UnitDef, cx: number, cy: number, minR: number, maxR: number, t: Town, step = SITE_RING_STEP): [number, number] | null {
    const world = this.host.world;
    const grid = world.grid;
    const fp = def.pathTex ? this.host.footprintOf(def.pathTex) : null;
    if (!fp) return [cx, cy]; // no footprint: it reserves nothing and can go anywhere
    const padded = inflate(fp);
    const reserved = this.pendingBuildCells();
    const mine = world.mines.get(t.mineId);
    // A per-player phase so two computers on one map don't build identical-looking bases, and
    // a per-ring one so successive rings don't line every building up on the same spokes.
    const phase = this.rng() * Math.PI * 2;
    for (let r = Math.max(minR, step); r <= maxR; r += step) {
      const steps = Math.max(8, Math.round((2 * Math.PI * r) / 160));
      for (let i = 0; i < steps; i++) {
        const a = phase + (i / steps) * Math.PI * 2 + r * 0.01;
        const [sx, sy] = grid.snapForBuildingRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, fp.w, fp.h);
        if (mine && Math.hypot(sx - mine.x, sy - mine.y) < MINE_CLEAR) continue;
        // The snap moves a candidate by up to half a build cell, and a ceiling is a ceiling
        // AFTER it: a Tree of Life snapped a hair past Entangle's reach never wraps its mine.
        if (Math.hypot(sx - cx, sy - cy) > maxR) continue;
        // The authority's own refusal, asked of ANY mine and not only this town's, so a hall
        // is never ordered onto a spot the click would have been refused (HALL_MINE_DISTANCE).
        if (world.tooCloseToMine(def.id, sx, sy)) continue;
        if (!footprintBuildable(grid, padded, sx, sy, reserved)) continue;
        if (!this.groundSuits(def, sx, sy, fp)) continue;
        return [sx, sy];
      }
    }
    return null;
  }

  /** `UnitBalance.requirePlace` — the undead's "must be on blight" rule (docs/undead.md).
   *  The same second half of "may this go here" the placement ghost asks. */
  private groundSuits(def: UnitDef, x: number, y: number, fp: Footprint): boolean {
    if (def.requirePlace !== "blighted") return true;
    return this.host.world.footprintBlighted(x, y, fp.w, fp.h);
  }

  /** Cells our own un-raised build orders have already spoken for. */
  private pendingBuildCells(): Set<number> {
    const cells = new Set<number>();
    const grid = this.host.world.grid;
    const add = (defId: string, x: number, y: number): void => {
      const tex = this.host.registry.get(defId)?.pathTex;
      const fp = tex ? this.host.footprintOf(tex) : null;
      if (fp) footprintCellsAt(grid, inflate(fp), x, y, cells);
    };
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player) continue;
      if (u.buildPending) add(u.buildPending.defId, u.buildPending.x, u.buildPending.y);
      for (const o of u.orderQueue) if (o.kind === "buildnew") add(o.defId, o.x, o.y);
    }
    return cells;
  }

  /** The nearest worker that can build this and isn't already committed to something. */
  /**
   * Who builds it: the nearest worker that can, and that is NOT already down a hole.
   *
   * The second half is the whole method, and leaving it out cost a real bug. A worker that is
   * off the field — a Wisp inside an Entangled Gold Mine, a Peasant in a shaft, a Peon in a
   * Burrow — is standing at its HOST's own coordinates, which for a gold mine is the middle of
   * the base and therefore nearer almost any build site than the workers actually available.
   * So it won the distance test every single time, and every structure the plan placed pulled a
   * miner out of the mine while free workers stood in the trees beside it. `applyHarvest` sent
   * it straight back on the next pass, the next row pulled the next one out, and a night elf
   * computer spent the whole match putting wisps in and out of its mine.
   *
   * They are still eligible, because a player with every worker down the mine must still be
   * able to build — but only once nothing on the surface can do it. Two passes rather than a
   * distance penalty, so "on the field" strictly beats "closer", which is the actual rule.
   *
   * A THIRD TIER under both of them: a worker `captainHeld` is SPOKEN FOR — it is the scout, or
   * it is standing in the wave. `applyHarvest` has always honoured that set and this did not,
   * which is a hole with a shape: the one race whose spare worker is BOTH the builder and the
   * scout is the undead (`SPARE_WORKERS`, plus/plan.ts — an Acolyte cannot chop, so the sixth
   * one is the only body not on a mine), so the moment Computer+ started scouting with the
   * spare rather than with a miner, the build loop took the scout straight back off the map and
   * walked it home to put up a Ziggurat. Observed as "the Acolyte came home before it had
   * finished scouting". Still a preference and not a ban, for the same reason the sunk tier is
   * one: a player whose every worker is spoken for must still be able to build.
   *
   * A FOURTH, between the sunk and the spoken: a worker that is MENDING. It looks like the
   * best body on the field — it is standing still, in the base, and therefore nearer almost
   * any new site than the crew in the mine or the trees — so the build loop took the repair
   * crew off a damaged building every pass it had something to place, `applyRepairs` hired a
   * replacement at the top of the NEXT pass, and the loop took that one too: two workers
   * walking a few steps at a hall and turning round again, which is what "the peasants jitter
   * instead of standing there hammering" looks like from the outside. A miner is pulled out
   * before them, because a repair is the shorter job and usually the more urgent one.
   */
  private freeWorker(defId: string, x: number, y: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = Infinity;
    let sunk: SimUnit | null = null;
    let sunkD = Infinity;
    let mending: SimUnit | null = null;
    let mendingD = Infinity;
    let spoken: SimUnit | null = null;
    let spokenD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker) continue;
      if (u.buildPending || u.insideBuild || u.constructing) continue;
      if (!this.host.tech.builds(u.typeId).includes(defId)) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (this.spokenFor(u.id)) {
        if (d < spokenD) { spokenD = d; spoken = u; }
      } else if (isOffField(u)) {
        if (d < sunkD) { sunkD = d; sunk = u; }
      } else if (u.repair) {
        if (d < mendingD) { mendingD = d; mending = u; }
      } else if (d < bestD) { bestD = d; best = u; }
    }
    return best ?? sunk ?? mending ?? spoken;
  }

  // ======================================================================================
  //  Expansions
  // ======================================================================================

  /**
   * `GetNextExpansion()` — the town index of the next mine worth taking, or -1.
   *
   * Registers the mine as a TOWN the first time it is picked, which is what gives the race
   * scripts their `HarvestGold(T+1, 5)` and `GuardSecondary(1, …)` something to address.
   */
  nextExpansion(): number {
    for (let t = 0; t < this.towns.length; t++) {
      if (this.townHasMine(t) && !this.townHasHall(t)) return t; // one already chosen, unbuilt
    }
    const home = this.towns[0];
    let best: SimMine | null = null;
    let bestD = Infinity;
    for (const m of this.host.world.mines.values()) {
      if (m.gold <= 0) continue;
      if (this.towns.some((t) => t.mineId === m.id)) continue;
      if (this.mineTaken(m)) continue;
      const d = Math.hypot(m.x - home.x, m.y - home.y);
      if (d < bestD) { bestD = d; best = m; }
    }
    if (!best) return -1;
    this.towns.push({ x: best.x, y: best.y, mineId: best.id });
    return this.towns.length - 1;
  }

  /**
   * `GetExpansionX()` / `GetExpansionY()` — where the expansion `GetNextExpansion` chose
   * stands: its mine, the first town with a mine and no hall yet. Null — the scripts' `-1` —
   * when none is chosen. common.ai's `ExpansionAttack` reads it to attack-move onto an
   * expansion site with nobody on it (`if x != -1 then call AttackMoveXYA(x, GetExpansionY())`).
   * Asks; registers nothing (that is `nextExpansion`'s job, and StartExpansion has run it).
   */
  expansionSite(): { x: number; y: number } | null {
    for (let t = 1; t < this.towns.length; t++) {
      if (this.townHasMine(t) && !this.townHasHall(t)) return { x: this.towns[t].x, y: this.towns[t].y };
    }
    return null;
  }

  /**
   * `GetExpansionPeon()` — a worker to send to that site: the one of ours nearest it that is
   * not putting anything up, or null when there is no site or no worker. Like
   * `expansionFoe`, a C++ native the scripts only call, so "nearest free worker" is ours.
   */
  expansionPeon(): SimUnit | null {
    const site = this.expansionSite();
    if (!site) return null;
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker) continue;
      if (u.buildPending || u.insideBuild || u.constructing) continue;
      const d = Math.hypot(u.x - site.x, u.y - site.y);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best;
  }

  /**
   * `SetExpansion(peon, id)` — put hall `id` up at the chosen expansion. Goes through
   * `setProduce` like the native StartExpansion above, so placement and the worker are chosen
   * the one way they always are (the worker `placeStructure` picks is the nearest free one,
   * which is what `expansionPeon` handed the script too). False when there is no site.
   */
  setExpansion(id: string): boolean {
    const town = this.nextExpansion();
    if (town < 0) return false;
    return this.setProduce(1, id, town);
  }

  /**
   * `GetExpansionFoe()` — whoever is sitting on the expansion we want.
   *
   * The whole point of the answer is that it holds the hall back: `startExpansion` returns
   * before `setProduce` while this is non-null, so nothing is placed and no worker walks. It
   * is also what the classic attack ladder aims at (`SingleMeleeAttack`'s `needs_exp` branch),
   * so the same reading both stops the expansion and starts the clearing.
   *
   * TWO QUESTIONS, because a guarded mine is guarded by a CAMP and not by a radius. Reported:
   * the AI *"seems to be sending a worker to their nearest expansion gold mine constantly in
   * order to expand, but the camp guarding it has not been cleared!"* — and the reason the
   * original single test missed it is that it measured from the MINE to each individual body.
   * A melee map's expansion guards do not stand on the rock: they are a cluster spread over
   * their camp, they wander to the ends of their leash, and only the nearest of them was ever
   * inside the 900 this used to ask for. One ogre a thousand units off its rock read as an
   * unguarded mine, and the peon was sent into the camp.
   *
   *  1. **Anything hostile standing on the site**, at `EXPANSION_FOE_RANGE` — an enemy army
   *     camped on the rock, a tower, a creep that happens to be near. Unchanged.
   *  2. **The CAMP that owns the mine**, whatever its members have wandered to. Asked of the
   *     clustered camp table (`CreepCamps`, linked at `CAMP_LINK` = 600 — MiscGame
   *     CreepCallForHelp) rather than of loose bodies, so the answer is "is this mine still
   *     somebody's camp" and not "is a creep standing here this second". Any live member of it
   *     is the foe, because clearing a camp means clearing the camp.
   *
   * Both bounds are ours: `GetExpansionFoe` is a C++ native and appears in none of the scripts.
   */
  expansionFoe(): SimUnit | null {
    for (let t = 1; t < this.towns.length; t++) {
      if (this.townHasHall(t)) continue;
      const foe = this.townGuarded(t);
      if (foe) return foe;
    }
    return null;
  }

  /**
   * Is the site of town `t` still HELD, and by whom — the one question `expansionFoe` and
   * plus/plan.ts's `mineBuildings` both ask.
   *
   * It is public because the two of them are the two ways a worker is sent to an expansion and
   * they have to agree: `startExpansion` puts the HALL up and asks this through `expansionFoe`,
   * while the undead's expansion is the HAUNTED GOLD MINE and goes up through `secondaryTown`
   * on a town `expand` has merely CLAIMED (see `mineBuildings`) — which asked nobody at all, so
   * an Acolyte walked into the camp the Necropolis was being held back from.
   *
   * Never asked of town 0. Our own start location is ours by definition, and on a map whose
   * near camp happens to sit inside `EXPANSION_CAMP_RANGE` of it this would refuse the main
   * base its own mine.
   */
  townGuarded(t: number): SimUnit | null {
    const town = this.towns[t];
    if (!town || t < 1) return null;
    // 1. Anything hostile standing ON the site.
    let best: SimUnit | null = null;
    let bestD = EXPANSION_FOE_RANGE;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === this.player) continue;
      if (!u.isCreep && !this.hostileTo(u)) continue;
      const d = Math.hypot(u.x - town.x, u.y - town.y);
      if (d < bestD) { bestD = d; best = u; }
    }
    if (best) return best;
    // 2. …and the CAMP that owns the mine, matched on its CENTRE — fixed map data, so it does
    //    not move as its guards are pulled about — with any member of it that is still standing
    //    as the answer, since a camp with one ogre left in it is a camp that has not been
    //    cleared.
    for (const camp of this.host.creepCamps()) {
      if (Math.hypot(camp.x - town.x, camp.y - town.y) > EXPANSION_CAMP_RANGE) continue;
      for (const id of camp.members) {
        const u = this.host.world.units.get(id);
        if (u && u.hp > 0) return u;
      }
    }
    return null;
  }

  /**
   * IS SOMEBODY ELSE ALREADY ON THIS MINE? — the one question that turns a rock into an
   * expansion or not, asked by `nextExpansion` (do not pick it) and by `townHasMine` (a town
   * whose mine somebody else took is not a town any more).
   *
   * **Somebody else, not an enemy.** It used to ask `hostileTo`, and the seat that reading let
   * through is the one that hurts most: an ALLY. Reported, of the undead — *"sometimes it
   * haunts a gold mine where an ally is expanding on, which is very bad"* — and it is very bad
   * twice over. A Haunted Gold Mine is 225 gold and 210 lumber, the most lumber of any undead
   * building (docs/undead.md), spent on a rock a teammate's Peasants are already standing in;
   * and because the row that pays for it sits high on the ladder (`mineBuildings` in
   * plus/plan.ts), an undead stuck on a mine it can never take is an undead that builds nothing
   * underneath it either — which is the other half of the same report, *"sometimes the Undead
   * AI is NOT haunting the gold mine to expand to"*. Both halves are this one word.
   *
   * Three ways a mine is somebody's, and the last is the developer's own phrasing — *"allow the
   * haunted gold mine to be built only on gold mines that are not occupied by workers"*:
   *
   *  · it is WRAPPED. `SimMine.entangledBy` carries the building standing on the rock for both
   *    races that raise one — an Entangled Gold Mine and a Haunted Gold Mine alike
   *    (`SimWorld.hauntedMine` reads the same field) — so this is the whole answer for a mine
   *    that is already an expansion, whoever owns it.
   *  · there is a DEPOT on it: anybody else's hall inside `EXPANSION_HALL_RANGE_WIDE`.
   *  · somebody else's WORKERS are digging in it — in the shaft (`inMine`) or walking their
   *    gold out of it (`resKind`/`resId`), which is the same pair `SimWorld.mineClaimable`
   *    reads for the night elf's own right-click.
   *
   * OURS WINS OUTRIGHT, and that clause is not decoration: an enemy worker sneaking into the
   * mine our own hall is standing on must not make our own town read as somebody else's.
   */
  private mineTaken(mine: SimMine): boolean {
    let taken = false;
    if (mine.entangledBy > 0) {
      const wrap = this.host.world.units.get(mine.entangledBy);
      if (wrap && wrap.hp > 0) {
        if (wrap.owner === this.player) return false;
        taken = true;
      }
    }
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner < 0) continue;
      if (u.building) {
        // Under construction counts, on both sides of the question: a hall going up on the rock
        // is somebody taking that rock, and one of OURS going up is us taking it.
        if (!u.depotGold && !this.host.world.hauntsMines(u.typeId)) continue;
        // …as far out as any race founds one (the wide band, since a hall cannot be nearer).
        if (Math.hypot(u.x - mine.x, u.y - mine.y) > EXPANSION_HALL_RANGE_WIDE) continue;
        if (u.owner === this.player) return false; // ours: the mine is settled, and it is ours
        taken = true;
        continue;
      }
      if (!u.worker || u.owner === this.player) continue;
      if ((u.inMine && u.inMineId === mine.id) || (u.resKind === "gold" && u.resId === mine.id)) taken = true;
    }
    return taken;
  }

  hostileTo(u: SimUnit): boolean {
    return hostileToPlayer(this.host, this.player, u);
  }

  // ======================================================================================
  //  Harvesting — ClearHarvestAI / HarvestGold / HarvestWood (common.ai natives)
  // ======================================================================================

  /** `ClearHarvestAI()`. */
  clearHarvestAI(): void {
    this.harvestPlan = [];
  }

  /** `HarvestGold(town, peons)` — CUMULATIVE, in call order. The race scripts lean on that:
   *  human.ai asks for 4 on gold, then 1 on wood, then 1 more on gold, so the fifth miner is
   *  worth less than the first lumberjack and the plan says so by its ORDER. */
  harvestGold(town: number, peons: number): void {
    if (peons > 0) this.harvestPlan.push({ res: "gold", town, count: peons });
  }

  /** `HarvestWood(town, peons)`. */
  harvestWood(town: number, peons: number): void {
    if (peons > 0) this.harvestPlan.push({ res: "lumber", town, count: peons });
  }

  /**
   * Hand the plan to the workers.
   *
   * Walked in the order it was declared, each slice taking the nearest unassigned worker that
   * can do that job. A worker already doing the right thing keeps doing it — the plan is a
   * TARGET, not an order, and re-issuing it every second would reset every miner's trip.
   */
  applyHarvest(): void {
    const world = this.host.world;
    const free: SimUnit[] = [];
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker) continue;
      if (u.buildPending || u.insideBuild || u.constructing || u.order === "repair") continue;
      if (this.spokenFor(u.id)) continue; // in the wave — see captainHeld
      free.push(u);
    }
    free.sort((a, b) => a.id - b.id); // stable, so a re-plan doesn't shuffle the crews

    const taken = new Set<number>();
    for (const slice of this.harvestPlan) {
      const town = this.towns[slice.town];
      if (!town) continue;
      const anchor = slice.res === "gold" ? world.mines.get(town.mineId) : null;
      if (slice.res === "gold" && !anchor) continue;
      const ax = anchor ? anchor.x : town.x;
      const ay = anchor ? anchor.y : town.y;

      // Whoever is ALREADY on this job counts against the slice before anybody is moved.
      let assigned = 0;
      for (const u of free) {
        if (taken.has(u.id) || assigned >= slice.count) continue;
        if (!this.alreadyHarvesting(u, slice.res, town.mineId)) continue;
        taken.add(u.id);
        assigned++;
      }
      if (assigned >= slice.count) continue;

      const pool = free
        .filter((u) => !taken.has(u.id) && (slice.res === "gold" ? u.worker!.gold : u.worker!.lumber))
        // A MINER IS NEVER TAKEN OFF ANOTHER MINE. This is the whole of "when an orc expands it
        // takes ALL its peons to the expansion": a new town's gold slice found five workers
        // already crewing the main mine, they were the nearest able bodies, and it moved every
        // one of them — the main base's income stopped dead so the expansion's could start.
        //
        // A player never does that. They send ONE worker to put the hall up (that is
        // `freeWorker`, and it is a different question), and the new mine is crewed by workers
        // TRAINED AT IT — which happens by itself, because `plan.ts`'s `mineCrew` asks for five
        // per mine owned and a new town raises that target the moment its hall lands.
        //
        // Lumberjacks and idle workers are still fair game: they are not income that is already
        // flowing, and walking one over is exactly what a player does while the hall goes up.
        .filter((u) => !(slice.res === "gold" && this.onAnotherMine(u, town.mineId)))
        .sort((a, b) => Math.hypot(a.x - ax, a.y - ay) - Math.hypot(b.x - ax, b.y - ay));
      for (const u of pool) {
        if (assigned >= slice.count) break;
        if (slice.res === "gold" ? this.sendToGold(u, town.mineId) : this.sendToWood(u, town)) {
          taken.add(u.id);
          assigned++;
        }
      }
    }
  }

  /**
   * NOBODY STANDS ABOUT — the fallback UNDER the harvest plan.
   *
   * `applyHarvest` is a plan and a plan is a list of slices: five on the main mine, an axe, the
   * fifth miner, another axe, five on every other mine, and forty in the trees. A worker that no
   * slice reached is a worker with no job at all, and there are four ordinary ways to be one:
   *
   *  · **it CANNOT CHOP.** The last slice is `HarvestWood(0, 40)` and it catches everybody who
   *    can hold an axe — which for the undead is nobody. An Acolyte past the mine's fifth mark
   *    is a worker the plan has no row for at all, and it stands where it was trained for the
   *    rest of the match.
   *  · **there is no tree** within `sendToWood`'s reach of the town it was assigned to, so the
   *    order was never issued (a base backing onto water, a forest already chopped out).
   *  · **it just finished something** — a building, a repair, a walk — on a pass where every
   *    slice was already full, and nothing asks again until a slice empties.
   *  · **the plan itself was short**, because the mine it was going to crew is dead, blighted,
   *    or held by somebody else (`mineWorkable`).
   *
   * The fallback is the developer's own and it is the order a player uses: **fill a mine that
   * is not yet at its five, otherwise go and chop.** Gold first because gold is what every row
   * on the build ladder is bought with, and because "it doesn't have 5 workers inside it
   * already" is the one question a mine answers by itself.
   *
   * It runs BELOW the plan rather than instead of it, so it can only ever hand work to somebody
   * the plan left with none: anything harvesting, hauling, building, repairing, walking or held
   * by the army (`captainHeld` — the scout and the wave) is passed over untouched, and the only
   * unit it can see is one whose order is literally `"idle"`.
   */
  workIdleWorkers(): void {
    const world = this.host.world;
    const idle: SimUnit[] = [];
    // Who is already paying into which mine — the crew count the fill below is measured against,
    // taken over the same walk so the two readings cannot disagree.
    const crew = new Map<number, number>();
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker) continue;
      const mine = this.mineWorkedBy(u);
      if (mine) {
        crew.set(mine, (crew.get(mine) ?? 0) + 1);
        continue;
      }
      if (isOffField(u) || u.buildPending || u.insideBuild || u.constructing) continue;
      if (this.spokenFor(u.id)) continue; // the scout, or standing in the wave
      // ONE order means idle and it is the sim's own word for it. Everything else — a walk, a
      // haul home, a repair, a chop, a garrison — is a worker with something to do, and a plan
      // that re-tasked those would be `applyHarvest` written twice.
      if (u.order !== "idle") continue;
      idle.push(u);
    }
    if (!idle.length) return;
    idle.sort((a, b) => a.id - b.id); // stable, so a pass cannot shuffle what the last one placed

    for (const u of idle) {
      // A MINE THAT IS SHORT OF ITS FIVE, nearest first. Whether this race may work THAT mine
      // yet is not asked here and does not need to be: `sendToGold` goes through the command
      // funnel, and the sim refuses a gold order at a mine that is not haunted yet ([Errors]
      // `Blightminefirst`, docs/undead.md). A refusal simply falls through to the trees below,
      // which is the right answer for an Acolyte that would otherwise kneel at nothing.
      let best: Town | null = null;
      let bestGap = Infinity;
      for (const town of this.towns) {
        if (!town.mineId || !world.mines.get(town.mineId)) continue;
        if ((crew.get(town.mineId) ?? 0) >= MINE_SEATS) continue;
        const gap = Math.hypot(u.x - town.x, u.y - town.y);
        if (gap < bestGap) { best = town; bestGap = gap; }
      }
      if (best && u.worker!.gold && this.sendToGold(u, best.mineId)) {
        crew.set(best.mineId, (crew.get(best.mineId) ?? 0) + 1);
        continue;
      }
      // …OTHERWISE THE TREES, and every town is tried rather than only town 0: "there is no
      // wood near the hall it happens to be standing at" is one of the four ways it got here.
      if (!u.worker!.lumber) continue;
      for (const town of [...this.towns].sort(
        (a, b) => Math.hypot(u.x - a.x, u.y - a.y) - Math.hypot(u.x - b.x, u.y - b.y),
      )) {
        if (this.sendToWood(u, town)) break;
      }
    }
  }

  /**
   * A CREW THAT HAS STOPPED PAYING IS SENT BACK IN — the watchdog under the harvest plan.
   *
   * Reported from a real match: a Computer+ human's gold crew *"had stopped gathering gold
   * altogether and were chillin in the worker line"* — five peasants standing in the mine→hall
   * line, each holding a harvest order, banking nothing, for the rest of the game. A worker
   * with an order is invisible to everything above this: `applyHarvest` counts it as already on
   * the job (rightly — re-issuing a live crew every pass is the collision bug in
   * `alreadyHarvesting`), and `workIdleWorkers` can only see a worker whose order is literally
   * `"idle"`. So whatever wedged them — a mine latch held by nobody (SimWorld.mineLatchStale),
   * a parked walk that never resumed — nothing in the AI would ever have re-asked.
   *
   * The reading is the MINE's own gold, not our bank: `SimMine.gold` goes down by exactly one
   * load every time a worker of anybody's comes out of the shaft, and a bank goes up and down
   * with every purchase. A mine of ours that has held the same gold for `MINE_STALL` seconds
   * while we have a crew assigned to it is a crew that is not mining, whatever its orders say.
   * The response is the plan's own order re-issued through the funnel (`sendToGold` →
   * `issueOrder`), which is the reset a player's click is: it pops a worker out of the shaft,
   * clears its parked wait and its arrival latch, and paths it afresh. Only the workers ON THE
   * FIELD can be told anything (the authority refuses an order naming one down the shaft, and
   * the sim frees a stale latch by itself). Then the clock restarts, so a crew that genuinely
   * cannot mine — the way to the mine cut by a wall of buildings — is nudged once a period
   * rather than every pass.
   *
   * `MINE_STALL` is ours. It only has to be longer than the longest honest gap between two
   * loads: one worker on the farthest expansion a melee map has, a round trip on foot, is well
   * under half of it.
   */
  kickStalledMines(now: number): void {
    const world = this.host.world;
    const crews = new Map<number, SimUnit[]>();
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker) continue;
      const mine = this.mineWorkedBy(u);
      if (!mine) continue;
      const crew = crews.get(mine);
      if (crew) crew.push(u);
      else crews.set(mine, [u]);
    }
    for (const id of this.mineWatch.keys()) if (!crews.has(id)) this.mineWatch.delete(id);
    for (const [mineId, crew] of crews) {
      const mine = world.mines.get(mineId);
      if (!mine) continue;
      const seen = this.mineWatch.get(mineId);
      if (!seen || seen.gold !== mine.gold) {
        this.mineWatch.set(mineId, { gold: mine.gold, since: now });
        continue;
      }
      if (now - seen.since < MINE_STALL) continue;
      seen.since = now;
      for (const u of crew) {
        if (isOffField(u) || u.buildPending || u.insideBuild || u.constructing || u.repair) continue;
        if (this.spokenFor(u.id)) continue;
        this.sendToGold(u, mineId);
      }
    }
  }

  /** Which mine is this worker paying into, or 0 — asked four ways, because a mine's crew is a
   *  different shape in three of the four races: down the shaft (`inMineId`), inside an
   *  Entangled Gold Mine (a garrison — docs/night-elf.md), kneeling in a Haunted one's ring
   *  (`ringSlot`, docs/undead.md), or simply on its way there under a harvest order. */
  private mineWorkedBy(u: SimUnit): number {
    if (u.inMineId) return u.inMineId;
    if (u.garrisonHost) {
      const host = this.host.world.units.get(u.garrisonHost);
      if (host && host.mineId > 0) return host.mineId;
    }
    if (u.ringSlot > 0 && u.resId) return u.resId;
    if ((u.order === "harvest" || u.order === "return") && u.resKind === "gold" && u.resId) return u.resId;
    return 0;
  }

  /** Is this worker currently paying into a DIFFERENT mine from the one being crewed? See the
   *  filter in `applyHarvest` for why that makes it untouchable. */
  private onAnotherMine(u: SimUnit, mineId: number): boolean {
    if (u.inMineId && u.inMineId !== mineId) return true;
    // Hauling its gold home from the other mine is still working the other mine.
    if ((u.order === "harvest" || u.order === "return") && u.resKind === "gold" && u.resId && u.resId !== mineId) return true;
    // A wisp inside an Entangled Gold Mine shows no harvest order at all — its whole crew is
    // cargo (`Aegm` Car1 = 5, docs/night-elf.md) — so its host is the only thing that says so.
    if (u.garrisonHost) {
      const host = this.host.world.units.get(u.garrisonHost);
      if (host && host.mineId > 0 && host.mineId !== mineId) return true;
    }
    return false;
  }

  private alreadyHarvesting(u: SimUnit, res: "gold" | "lumber", mineId: number): boolean {
    // A haul HOME is the same job walked the other way: a worker carrying its gold to the hall
    // is on that mine. Read as free, it was re-sent to the mine on every pass of the plan —
    // and `issueHarvest` is a MANUAL order, which restores the collision the automatic round
    // trip drops (SimWorld.tickHarvest: a miner ghosts through the crowd from the moment it
    // emerges until somebody takes control). So every pass put one SOLID body back into a
    // crew of ghosts, walking to the hall and then back to the mine against the others — the
    // whole of "workers returning to the mine collide with the ones carrying gold".
    if ((u.order === "harvest" || u.order === "return") && u.resKind === res) return res === "lumber" || u.resId === mineId;
    if (u.inMine || u.inMineId) return res === "gold";
    // A wisp inside an Entangled Gold Mine is "on gold" while showing no harvest order at all
    // — its whole crew is cargo (`Aegm` Car1 = 5). See docs/night-elf.md.
    if (res === "gold" && u.garrisonHost) {
      const host = this.host.world.units.get(u.garrisonHost);
      if (host && host.mineId > 0) return true;
    }
    return false;
  }

  /**
   * "Go and work that mine" — which is a DIFFERENT ORDER for each race, and the mine says
   * which: three races walk into the shaft, the night elf climbs inside an Entangled Gold
   * Mine (a garrison), the undead kneels in a Haunted one's ring. Mirrors
   * `SimWorld.issueGoldWork`, but through the command funnel so the authority still judges it.
   */
  private sendToGold(u: SimUnit, mineId: number): boolean {
    const world = this.host.world;
    const mine = world.mines.get(mineId);
    if (!mine) return false;
    const host = mine.entangledBy > 0 ? world.units.get(mine.entangledBy) : undefined;
    if (host && host.garrisonCap > 0) {
      return this.host.execute(this.player, { c: "garrison", unitId: u.id, buildingId: host.id });
    }
    return this.host.execute(this.player, {
      c: "order", unitId: u.id, order: { kind: "harvest", res: "gold", nodeId: mineId }, queued: false,
    });
  }

  private sendToWood(u: SimUnit, town: Town): boolean {
    const tree = this.safeTree(town);
    if (!tree) return false;
    return this.host.execute(this.player, {
      c: "order", unitId: u.id, order: { kind: "harvest", res: "lumber", nodeId: tree.id }, queued: false,
    });
  }

  /**
   * THE TREE A LUMBERJACK IS SENT TO IS NEVER ONE A CREEP CAMP IS STANDING IN.
   *
   * The slice under every race's harvest plan is `HarvestWood(0, 10..40)` — everybody the gold
   * slices did not take goes to the forest — and the forest at a base runs out. The nearest tree
   * then walks outward, camp by camp, and the plan cheerfully sent the WHOLE worker force to
   * stand inside one: watched in a real match on Lost Temple (both editions), an orc's fourteen
   * peons chopped their way to 4,400 units from their hall, were eaten by the ogres and forest
   * trolls out there, and the seat sat at 0 food with 22 gold and no way to train a replacement
   * for the rest of the match. Its hero died with them.
   *
   * So a candidate is skipped while anything HOSTILE and able to fight is within `WOOD_CREEP_CLEAR`
   * of it. That is the tree's own neighbourhood rather than the route to it, because a creep only
   * pulls what comes inside its own acquisition ring (docs/creeps.md: "Camp (200)") — a worker
   * that walks past one and keeps going is not what killed these.
   *
   * Two deliberate softenings, because starving the forest is its own deadlock (`LUMBER_DRY` —
   * a lumber shortfall with no lumber income never shrinks):
   *  · trees are considered nearest-first out to the same reach as before, so the cheap
   *    uncontested tree next door is still the one that is picked;
   *  · and if EVERY tree in reach has a creep in it, the nearest is taken anyway. A base ringed
   *    by camps has to chop somewhere, and that is the AI's own problem to survive — the same
   *    answer a player gives.
   */
  private safeTree(town: Town): SimTree | null {
    const world = this.host.world;
    const trees = world.nearestTrees(town.x, town.y, WOOD_REACH, WOOD_CANDIDATES);
    if (!trees.length) return null;
    const threats: SimUnit[] = [];
    for (const u of world.units.values()) {
      if (u.hp <= 0 || u.building || u.owner === this.player) continue;
      if (!u.weapons.length || !this.hostileTo(u)) continue;
      threats.push(u);
    }
    for (const tree of trees) {
      if (!threats.some((t) => Math.hypot(t.x - tree.x, t.y - tree.y) < WOOD_CREEP_CLEAR)) return tree;
    }
    return trees[0];
  }

  /** "Go back to the trees" — a single worker, at whichever of our towns has one within reach,
   *  nearest first. The same walk `workIdleWorkers` ends on, offered on its own so a caller that
   *  already knows this worker is a LUMBERJACK does not have to go through the fallback's
   *  gold-first preference (`ComputerPlusAi.backToTrees`, the Orc Burrow's stand down). */
  sendToTrees(u: SimUnit): boolean {
    if (!u.worker?.lumber) return false;
    for (const town of [...this.towns].sort(
      (a, b) => Math.hypot(u.x - a.x, u.y - a.y) - Math.hypot(u.x - b.x, u.y - b.y),
    )) {
      if (this.sendToWood(u, town)) return true;
    }
    return false;
  }

  // ======================================================================================
  //  Repair — SetPeonsRepair (a common.ai native)
  // ======================================================================================

  /**
   * Send workers at damaged buildings. The pass `peonsRepair` switches on.
   *
   * The FLAG is Blizzard's and is set for every melee computer (see `peonsRepair`); what the
   * engine does behind it is C++ and in no file, so the policy below is ours. It is three
   * decisions and nothing else:
   *
   *  · **WHAT.** Anything of ours that is FINISHED and under `REPAIR_AT` of its life. A
   *    building still going up is BUILT rather than repaired — the site already has a worker on
   *    it, and a structure hurt on the way up finishes hurt and is mended afterwards like any
   *    other (`SimWorld.addConstructionHp`).
   *  · **IN WHAT ORDER. The hall first, always** — sorted on "is it the hall" BEFORE "how hurt
   *    is it", so a Farm at a tenth of its life never outranks a Town Hall at four fifths. No
   *    race list says which building that is: `UnitBalance` `type` carries **`TownHall`** on all
   *    twelve of them (`htow`/`hkee`/`hcas`, `ogre`/`ostr`/`ofrt`, `etol`/`etoa`/`etoe`,
   *    `unpl`/`unp1`/`unp2`), which is the same column `siteFor` already picks a hall's spot by.
   *  · **WITH WHOM. Two workers, ever** (`REPAIR_MAX`) — and an IDLE one before a lumberjack
   *    before a miner, because gold is what every other row on the ladder is bought with. A
   *    worker already on a repair job is never re-tasked here: the sim ends the job itself when
   *    the building is whole or the bank runs dry, and re-issuing it every pass would restart
   *    the walk.
   *
   * Whether this worker may mend that building at all is the SIM's question, not a race rule
   * here: every repair row lists `nonancient` except the Wisp's Renew, so only a Wisp mends a
   * Tree of Life (`SimWorld.repairRefusal`, docs/night-elf.md), and a Ghoul — which is a worker
   * and a lumberjack — carries no repair row at all, so the undead mends with Acolytes or not
   * at all. Both fall out of `repairRefusal` refusing the order.
   *
   * Runs BEFORE `applyHarvest` in both AIs' build passes, so the crew it hires is already
   * spoken for when the harvest slices are filled (`applyHarvest` skips a worker on a repair
   * job) and the rest of the workers are redistributed around them.
   */
  applyRepairs(): void {
    if (!this.peonsRepair) return;
    const world = this.host.world;

    // Who is mending what already, and how much of the allowance that has spent.
    const crew = new Map<number, number>();
    let working = 0;
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.repair) continue;
      crew.set(u.repair.targetId, (crew.get(u.repair.targetId) ?? 0) + 1);
      working++;
    }
    if (working >= REPAIR_MAX) return;

    const poor = this.gold() < REPAIR_GOLD;
    const hurt: Array<{ b: SimUnit; hall: boolean; share: number }> = [];
    for (const b of world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft > 0) continue; // a site is built, not repaired
      if (b.hp >= b.maxHp * REPAIR_AT) continue;
      const hall = !!this.host.registry.get(b.typeId)?.classification.includes("townhall");
      if (poor && !hall) continue;
      hurt.push({ b, hall, share: b.hp / Math.max(1, b.maxHp) });
    }
    if (!hurt.length) return;
    // The hall, and then whatever is nearest to falling.
    hurt.sort((x, y) => (x.hall === y.hall ? x.share - y.share : x.hall ? -1 : 1));

    // The bodies this may spend, WORST-PAID FIRST: an idle worker costs nothing, a lumberjack
    // costs wood, a miner costs the gold everything else is bought with. Off-field workers are
    // not addressable at all (a peon down the shaft, a wisp inside an Entangled Gold Mine — the
    // authority refuses an order naming one), and a builder, a scout or a worker already in the
    // wave is spoken for.
    const free: SimUnit[] = [];
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker || u.repair) continue;
      if (isOffField(u) || u.buildPending || u.insideBuild || u.constructing) continue;
      if (this.spokenFor(u.id)) continue;
      free.push(u);
    }
    if (!free.length) return;
    const cost = (u: SimUnit): number => (this.onGold(u) ? 2 : u.resKind === "lumber" ? 1 : 0);

    const taken = new Set<number>();
    for (const h of hurt) {
      if (working >= REPAIR_MAX) return;
      const want = Math.min(h.hall ? REPAIR_HALL_CREW : REPAIR_CREW, REPAIR_MAX - working + (crew.get(h.b.id) ?? 0));
      let on = crew.get(h.b.id) ?? 0;
      if (on >= want) continue;
      const pool = free
        .filter((u) => !taken.has(u.id))
        .sort((a, b) => cost(a) - cost(b)
          || Math.hypot(a.x - h.b.x, a.y - h.b.y) - Math.hypot(b.x - h.b.x, b.y - h.b.y));
      for (const u of pool) {
        if (on >= want || working >= REPAIR_MAX) break;
        if (world.repairRefusal(u.id, h.b.id) !== null) continue; // wrong worker for this building
        if (!this.canFundRepair(u, h.b)) continue; // a hire the bank cannot pay for — see REPAIR_FUND_SECS
        if (!this.host.execute(this.player, { c: "repair", unitId: u.id, buildingId: h.b.id, queued: false })) continue;
        taken.add(u.id);
        on++;
        working++;
      }
    }
  }

  /**
   * FINISH WHAT WAS STARTED. A structure whose builder died, was pulled off it or wandered away
   * stops going up and stays a scaffold (SimWorld `tickBuildings`: "construction halts if the
   * worker wanders off" — the human's and the orc's buildings both need a worker present; an
   * undead or Entangled site `selfBuilds`). Reported of the human Computer+: it "DOESN'T finish
   * buildings whose peasant that was building them died, left etc." — the build array counts a
   * scaffold as the building (`count` includes it), so no row ever asked for it again and the
   * money already spent sat in a half-built Barracks for the rest of the match.
   *
   * A site nobody is building (no worker of ours holds `constructing` on it) for `ORPHAN_GRACE`
   * gets ONE worker sent with the player's own right-click, `buildresume` (SimWorld
   * `assignBuilder`) — chosen the way a repair crew is: idle before a lumberjack before a miner,
   * then nearest. Not while something hostile is standing at it (`ORPHAN_DANGER`): the worker
   * would only die there too, and the site waits for the fight to end.
   */
  resumeOrphans(): void {
    const world = this.host.world;
    const now = world.elapsed;
    const building = new Set<number>();
    for (const u of world.units.values()) {
      if (u.owner === this.player && u.hp > 0 && u.constructing) building.add(u.constructing);
    }
    const sites: SimUnit[] = [];
    const seen = new Set<number>();
    for (const b of world.units.values()) {
      if (b.owner !== this.player || b.hp <= 0 || !b.building) continue;
      if (b.building.constructionLeft <= 0 || b.building.selfBuilds || building.has(b.id)) continue;
      seen.add(b.id);
      const since = this.orphanSince.get(b.id) ?? now;
      this.orphanSince.set(b.id, since);
      if (now - since < ORPHAN_GRACE) continue;
      let danger = false;
      for (const t of world.units.values()) {
        if (t.hp <= 0 || t.building || !t.weapons.length || !this.hostileTo(t)) continue;
        if (Math.hypot(t.x - b.x, t.y - b.y) <= ORPHAN_DANGER) { danger = true; break; }
      }
      if (!danger) sites.push(b);
    }
    for (const id of [...this.orphanSince.keys()]) if (!seen.has(id)) this.orphanSince.delete(id);
    if (!sites.length) return;
    const free: SimUnit[] = [];
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.worker || u.repair) continue;
      if (isOffField(u) || u.buildPending || u.insideBuild || u.constructing) continue;
      if (this.spokenFor(u.id)) continue;
      free.push(u);
    }
    const cost = (u: SimUnit): number => (this.onGold(u) ? 2 : u.resKind === "lumber" ? 1 : 0);
    for (const site of sites) {
      const pick = free
        .filter((u) => u.hp > 0 && !u.constructing)
        .sort((a, b) => cost(a) - cost(b)
          || Math.hypot(a.x - site.x, a.y - site.y) - Math.hypot(b.x - site.x, b.y - site.y))[0];
      if (!pick) return;
      if (this.host.execute(this.player, { c: "order", unitId: pick.id, order: { kind: "buildresume", buildingId: site.id }, queued: false })) {
        free.splice(free.indexOf(pick), 1);
        this.orphanSince.set(site.id, now); // given its grace again, should this worker be lost too
      }
    }
  }

  /** Can the bank pay for `REPAIR_FUND_SECS` of `worker` mending `building`? Asked of the sim's
   *  own rates, so the price is the one `tickRepair` will charge. A world that cannot quote a
   *  rate (no ability registry) is not second-guessed. */
  private canFundRepair(worker: SimUnit, building: SimUnit): boolean {
    const rates = this.host.world.repairRates?.(worker.id, building.id);
    if (!rates) return true;
    const hp = rates.hpPerSec * REPAIR_FUND_SECS;
    return this.gold() >= hp * rates.goldPerHp && this.wood() >= hp * rates.lumberPerHp;
  }

  /** Is this worker's trip a GOLD trip — kneeling in a haunted mine's ring, or walking a load of
   *  it home? The one thing `applyRepairs` will not spend cheaply.
   *
   *  The two workers that are INSIDE their gold (a peon down the shaft, a wisp in an Entangled
   *  Gold Mine — which garrisons, so `inBurrow`) never reach this: `isOffField` has already taken
   *  them out of the pool, because nothing can be ordered while it is off the field at all. */
  private onGold(u: SimUnit): boolean {
    if (u.inMineId) return true;
    return u.resKind === "gold" && (u.order === "harvest" || u.order === "return");
  }

  // ======================================================================================
  //  Heroes — PickMeleeHero, SkillArrays
  // ======================================================================================

  /**
   * `PickMeleeHero(race)` — three of the race's heroes, in a random order, drawn exactly as
   * common.ai draws them: pick one of `last`, swap the last into its slot, pick one of
   * `last-1`, and so on.
   *
   * `last` is the EDITION's, and common.ai says so itself (2565–2569):
   * `if VersionCompatible(VERSION_FROZEN_THRONE) then set last = 4 else set last = 3`. The
   * array is filled in the same order for both (common.ai 2533–2560, the fourth hero last), so
   * under Reign of Chaos the draw simply never reaches it — which is also the only hero
   * `Melee_V0\Scripts\*.ai` (RoC's own race scripts) never names in their `set_skills`. With
   * three in the pool the third pick is `GetRandomInt(1, 1)`: whichever hero the two swaps left
   * in slot one.
   */
  pickMeleeHero(heroes: readonly string[]): void {
    const pool = [...heroes];
    const last = Math.min(pool.length, isRoc() ? 3 : 4);
    const first = this.randomInt(1, last);
    const second = this.randomInt(1, last - 1);
    const third = this.randomInt(1, last - 2);
    this.heroId = pool[first - 1];
    pool[first - 1] = pool[last - 1];
    this.heroId2 = pool[second - 1];
    pool[second - 1] = pool[last - 2];
    this.heroId3 = pool[third - 1];
  }

  /** `SetSkillArray(index, id)` — record a hero's ten levels, but only under the hero this
   *  player actually drew for that slot (the scripts call it once per slot per hero type and
   *  the mismatched ones return without writing). */
  setSkillArray(index: number, heroType: string, skills: readonly string[]): void {
    const want = index === 1 ? this.heroId : index === 2 ? this.heroId2 : this.heroId3;
    if (want !== heroType) return;
    this.skills.set(heroType, [...skills]);
  }

  /**
   * `SetHeroLevels(SkillArrays)` — spend every hero's points down its own list.
   *
   * The list is what the script wrote; anything it names that this hero does not actually
   * carry (a renamed ability on a custom map, a mis-transcribed rawcode) falls through to the
   * first thing the hero CAN learn, so a hero never sits on unspent points.
   */
  spendSkillPoints(): void {
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || !u.isHero || u.skillPoints <= 0) continue;
      const list = this.skills.get(u.typeId) ?? [];
      const want = list[u.level - 1];
      if (want && this.host.execute(this.player, { c: "learnskill", unitId: u.id, abilityId: want })) continue;
      for (const ab of u.abilities) {
        if (this.host.execute(this.player, { c: "learnskill", unitId: u.id, abilityId: ab.id })) break;
      }
    }
  }

  // ======================================================================================
  //  The captain — the attack group (common.ai's Captain* natives)
  // ======================================================================================

  /** `InitAssaultGroup()` / `InitMeleeGroup()`. */
  initMeleeGroup(): void {
    this.assault = [];
  }

  /** `SetAssaultGroup(qty, max, id)`. */
  setAssaultGroup(qty: number, max: number, item: string): void {
    if (qty <= 0 && this.townCountDone(item) === 0) return;
    this.assault.push({ qty, max, item });
  }

  /** `SetMeleeGroup(id)` — take three quarters of what you have of this type, and the hero
   *  whatever happens. */
  setMeleeGroup(item: string): void {
    if (!item) return;
    if (item === this.heroId) this.setAssaultGroup(1, 9, item);
    else this.setAssaultGroup(Math.floor((this.townCountDone(item) * 3) / 4), 20, item);
  }

  /** The types (and counts) the current wave wants — read by the captain. */
  assaultRows(): readonly AssaultRow[] {
    return this.assault;
  }

  // ======================================================================================
  //  Bookkeeping
  // ======================================================================================

  /** Invalidate the per-pass census. Called at the top of each build/harvest pass, which is
   *  what `set_vars`' one-second loop does for the `c_*` globals. */
  refresh(): void {
    this.pass++;
    this.census.clear();
    this.censusStamp = this.pass;
    this.pruneTowns();
  }

  /** A town whose mine is dry (or has been taken) stops being a town — otherwise
   *  `TownWithMine` keeps sending miners at a hole in the ground. Town 0 is never dropped:
   *  it is the start location, and the scripts address it by index. */
  private pruneTowns(): void {
    for (let t = this.towns.length - 1; t >= 1; t--) {
      const mine = this.host.world.mines.get(this.towns[t].mineId);
      if (!mine || mine.gold <= 0) this.towns.splice(t, 1);
    }
  }

  townCountTotal(): number {
    return this.towns.length;
  }

  townAtIndex(i: number): { x: number; y: number } | null {
    return this.towns[i] ?? null;
  }

  /** Where the army musters and where it runs home to — the main base. */
  home(): { x: number; y: number } {
    return this.towns[0];
  }

  private foodCache: { used: number; made: number } | null = null;
  private foodStamp = -1;

  private foodOf(): { used: number; made: number } {
    if (this.foodStamp === this.pass && this.foodCache) return this.foodCache;
    let used = 0;
    let made = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0 || u.isIllusion) continue; // an illusion eats no food (GameAuthority.foodFor)
      const def = this.host.registry.get(u.typeId);
      if (!def) continue;
      // …nor a charmed/possessed/reborn unit (SimUnit.foodFree), nor a Wisp merged into a
      // growing Ancient (SimWorld.mergedIntoAncient — the same reading GameAuthority.foodFor takes).
      if (!u.foodFree && !this.host.world.mergedIntoAncient(u)) used += def.foodUsed;
      if (!u.building || u.building.constructionLeft <= 0) made += def.foodMade;
      // Every QUEUED unit counts here, and deliberately not the same reading as
      // GameAuthority.foodFor, which counts only what a queue has actually PAID for (food is
      // taken at the head of the queue — SimWorld.payJobFood). This is the COMMITTED number:
      // a computer deciding whether to put up another Farm wants to know what it has already
      // ordered, not only what is training this second, or it would order the supply a pass
      // too late every time and stall its own line at the head.
      for (const job of u.building?.queue ?? []) {
        if (job.kind === "unit") used += this.host.registry.get(job.unitId)?.foodUsed ?? 0;
      }
    }
    this.foodCache = { used, made };
    this.foodStamp = this.pass;
    return this.foodCache;
  }

  /** The census, built lazily per type and thrown away by `refresh`. */
  private censusOf(id: string): Census {
    if (this.censusStamp !== this.pass) {
      this.census.clear();
      this.censusStamp = this.pass;
    }
    const hit = this.census.get(id);
    if (hit) return hit;
    const c: Census = { all: 0, done: 0, allAt: new Map(), doneAt: new Map() };
    const bump = (map: Map<number, number>, town: number): void => {
      if (town >= 0) map.set(town, (map.get(town) ?? 0) + 1);
    };
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0) continue;
      const town = this.townAt(u.x, u.y);
      // A HERO counts under its normal form (SimWorld.normalFormOf), or a Demon Hunter in
      // Metamorphosis reads as no Demon Hunter and the hero row asks the altar for another.
      if (u.owner === this.player && (u.typeId === id || (u.isHero && this.host.world.normalFormOf(u) === id))) {
        c.all++;
        bump(c.allAt, town);
        if (!u.building || u.building.constructionLeft <= 0) {
          c.done++;
          bump(c.doneAt, town);
        }
      }
      if (u.owner !== this.player) continue;
      // Jobs in this building's queue, and the structure this worker is on its way to raise:
      // both are already spoken for and must not be ordered a second time.
      for (const job of u.building?.queue ?? []) {
        // A REVIVAL counts too, and it has to: `job.unitId` on a revive job is the hero's own
        // type id, so without this clause `GetUnitCount(hero)` reads 0 for the whole minute an
        // altar is bringing one back — and the build ladder's hero row therefore asks for it
        // again on every pass. `reviveFallen` then refuses (the corpse is already spoken for,
        // and the altar's queue is full), `trainUnits` refuses as well, and the row spends the
        // whole revival reserving gold for a hero that is already on its way. That is the
        // classic "the AI never revives": it does, and then starves everything below the row
        // while it happens.
        if (job.unitId === id && (job.kind === "unit" || job.kind === "upgrade" || job.kind === "revive")) {
          c.all++;
          bump(c.allAt, town);
        }
      }
      if (u.buildPending?.defId === id) {
        c.all++;
        bump(c.allAt, this.townAt(u.buildPending.x, u.buildPending.y));
      }
      for (const o of u.orderQueue) {
        if (o.kind === "buildnew" && o.defId === id) {
          c.all++;
          bump(c.allAt, this.townAt(o.x, o.y));
        }
      }
    }
    for (const t of this.host.world.pendingTrained()) {
      if (t.owner === this.player && t.unitId === id) c.all++;
    }
    this.census.set(id, c);
    return c;
  }

  // ======================================================================================
  //  Targeting — SingleMeleeAttack's ladder
  // ======================================================================================

  /** `TownThreatened()` — an enemy fighting unit standing in one of our towns. */
  townThreatened(): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === this.player || !this.hostileTo(u)) continue;
      if (u.building || u.worker) continue;
      for (const t of this.towns) if (Math.hypot(u.x - t.x, u.y - t.y) <= TOWN_RADIUS) return true;
    }
    return false;
  }

  /** `GetEnemyBase()` — the nearest enemy hall (or, failing that, any enemy structure). */
  enemyBase(): SimUnit | null {
    const home = this.towns[0];
    let hall: SimUnit | null = null;
    let hallD = Infinity;
    let any: SimUnit | null = null;
    let anyD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner === this.player || u.owner < 0) continue;
      if (!this.hostileTo(u)) continue;
      const d = Math.hypot(u.x - home.x, u.y - home.y);
      if (u.depotGold && d < hallD) { hallD = d; hall = u; }
      if (d < anyD) { anyD = d; any = u; }
    }
    return hall ?? any;
  }

  /** `GetEnemyExpansion()` — an enemy hall that is NOT their nearest-to-home main: the one
   *  the scripts try to deny before committing to a base assault. */
  enemyExpansion(): SimUnit | null {
    const halls: Array<{ u: SimUnit; d: number }> = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || !u.depotGold || u.owner === this.player || u.owner < 0) continue;
      if (!this.hostileTo(u) || !this.knows(u)) continue;
      halls.push({ u, d: Math.hypot(u.x - this.towns[0].x, u.y - this.towns[0].y) });
    }
    if (halls.length < 2) return null;
    halls.sort((a, b) => a.d - b.d);
    // The FURTHEST from its owner's own start is the expansion; approximated here as "not the
    // one closest to us", which is the same hall on every symmetric melee map.
    return halls[0].u;
  }

  /** `IsTowered(target)` — is that hall under a tower's guns? */
  isTowered(target: SimUnit): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner === this.player) continue;
      if (!this.hostileTo(u) || u.weapons.length === 0 || !this.knows(u)) continue;
      if (Math.hypot(u.x - target.x, u.y - target.y) <= 900) return true;
    }
    return false;
  }

  /**
   * `GetCreepCamp(min, max, flyers_ok)` — the nearest camp whose total level is in range.
   *
   * `from` is where the walk STARTS, and it is home for everything the classic scripts do —
   * they only ever creep out of a base and back. Computer+ chains camp to camp and asks from
   * where the PARTY is standing (`ComputerPlusAi.creepTarget`), because "nearest" measured from
   * a base the party left five minutes ago is what walked it home across the map between every
   * camp. `skip` is that caller's shun list: a camp it could not get to is left alone for a
   * while rather than picked again the moment the wave ends (`CAMP_SHUN`).
   */
  creepCamp(
    min: number,
    max: number,
    flyersOk: boolean,
    maxDist = Infinity,
    from: { x: number; y: number } = this.towns[0],
    skip?: (camp: { x: number; y: number }) => boolean,
  ): { x: number; y: number; level: number } | null {
    let best: { x: number; y: number; level: number } | null = null;
    let bestD = maxDist;
    for (const camp of this.host.creepCamps()) {
      const alive = camp.members.filter((id) => {
        const u = this.host.world.units.get(id);
        return u && u.hp > 0;
      });
      if (!alive.length) continue;
      if (camp.level < min || camp.level > max) continue;
      if (!flyersOk && alive.some((id) => this.host.world.units.get(id)!.flying)) continue;
      if (skip?.(camp)) continue;
      const d = Math.hypot(camp.x - from.x, camp.y - from.y);
      // The camp's own combined LEVEL travels with it: it is the one number that says how hard
      // the camp is (green 1-9 / orange 10-19 / red 20+, the colours the minimap paints — see
      // game/minimapView.ts), and Computer+ prices its party against it both when it sets off
      // and while it is fighting (plus/power.ts). It is fixed map data and never re-derived.
      // Nearest first, and never further than `maxDist` — the classic scripts pass Infinity and
      // get the behaviour they always had; Computer+ walks its search outwards from `from` so a
      // camp beside the party is always taken before one across the map (`creepTarget`).
      if (d < bestD) { bestD = d; best = { x: camp.x, y: camp.y, level: camp.level }; }
    }
    return best;
  }

  /**
   * How much of the creep camp AT this spot is still standing, as a fraction of its hit points
   * (1 = untouched, 0 = cleared or no camp there).
   *
   * The camp is the clustered one whose centre is nearest the point — the same table
   * `creepCamp` picks out of, which is fixed map data — so this is asked of where the party was
   * SENT rather than of what it happens to be swinging at. Hit points rather than bodies:
   * "the camp is nearly dead" is a statement about how much fight is left in it, and a
   * three-creep camp with one creep on 5 % left is nearly dead in a way "two of three alive"
   * cannot say.
   *
   * Used by Computer+ to decide whether a run that has gone badly is worth finishing — see
   * `ComputerPlusAi.creepLost`, which is a DIFFERENT question from whether to start one.
   */
  campHealthAt(x: number, y: number, radius = CAMP_MATCH): number {
    let best: { members: number[] } | null = null;
    let bestD = radius;
    for (const camp of this.host.creepCamps()) {
      const d = Math.hypot(camp.x - x, camp.y - y);
      if (d < bestD) { bestD = d; best = camp; }
    }
    if (!best) return 0;
    let hp = 0;
    let maxHp = 0;
    for (const id of best.members) {
      const u = this.host.world.units.get(id);
      if (!u) continue; // a corpse that has decayed away is simply gone from the world
      maxHp += Math.max(1, u.maxHp);
      hp += Math.max(0, u.hp);
    }
    return maxHp > 0 ? hp / maxHp : 0;
  }

  /**
   * What is left of the camp AT this spot (`campAt`): its living bodies, and the fraction of
   * its hit points still standing with the dead counted at zero — or null when there is no camp
   * there.
   *
   * `campHealthAt`'s reading with one difference, which is why it is a second method: a creep
   * whose corpse has DECAYED is gone from the world, and `campHealthAt` drops it from the
   * denominator too, so a camp whose first kills have rotted away reads healthier the longer the
   * fight goes on. Here a missing member still counts, at the mean maximum of the ones that are
   * left — the roster is fixed map data, so it is known to have been there. Asked by Computer+'s
   * caster of whether a camp is worth another summon (plus/casting.ts `campSpent`).
   */
  campStanding(x: number, y: number, radius = CAMP_MATCH): { alive: number; health: number } | null {
    const camp = this.campAt(x, y, radius);
    if (!camp || !camp.members.length) return null;
    let alive = 0;
    let hp = 0;
    let maxHp = 0;
    let known = 0;
    for (const id of camp.members) {
      const u = this.host.world.units.get(id);
      if (!u) continue;
      known++;
      maxHp += Math.max(1, u.maxHp);
      if (u.hp > 0) { alive++; hp += u.hp; }
    }
    if (!known) return { alive: 0, health: 0 };
    maxHp += (camp.members.length - known) * (maxHp / known);
    return { alive, health: hp / maxHp };
  }

  /**
   * The camp AT this spot — the one whose centre is nearest, within `radius` — or null. The same
   * match `campHealthAt` makes, so the two always mean the same camp.
   */
  campAt(x: number, y: number, radius = CAMP_MATCH): { x: number; y: number; level: number; members: number[] } | null {
    let best: { x: number; y: number; level: number; members: number[] } | null = null;
    let bestD = radius;
    for (const camp of this.host.creepCamps()) {
      const d = Math.hypot(camp.x - x, camp.y - y);
      if (d < bestD) { bestD = d; best = camp; }
    }
    return best;
  }

  /**
   * Is everything still alive in the camp at this spot HIDDEN from us (`detects`)? Then there is
   * nothing here to fight until daylight or a detector, however full the camp reads. False for a
   * camp with nobody left: that one is cleared, which is a different end.
   */
  campHidden(x: number, y: number, radius = CAMP_MATCH): boolean {
    const alive = this.campCreepsAt(x, y, radius);
    return alive.length > 0 && alive.every((u) => !this.detects(u));
  }

  /**
   * The living creeps of the camp AT this spot (`campAt`).
   *
   * A camp's centre is the MEAN of its guard posts, and nothing puts that mean on open ground: a
   * camp gathered round a building stands with its centre inside the building. The Kobold camp
   * guarding each Echo Isles Mercenary Camp is exactly that — its centre is 50–77 units from the
   * camp building, in its footprint — so a party has to be aimed at the CREEPS
   * (`ComputerPlusAi.campAim`), which is where the fight actually is.
   */
  campCreepsAt(x: number, y: number, radius = CAMP_MATCH): SimUnit[] {
    const out: SimUnit[] = [];
    for (const id of this.campAt(x, y, radius)?.members ?? []) {
      const u = this.host.world.units.get(id);
      if (u && u.hp > 0) out.push(u);
    }
    return out;
  }

  private nearestEnemyBuilding(x: number, y: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner === this.player || u.owner < 0) continue;
      if (!this.hostileTo(u)) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best;
  }

  /**
   * Every unit of ours that could be commanded somewhere — alive, not a building, able to
   * move.
   *
   * **Workers are NOT excluded, and that is the Ghoul.** `undead.ai` names GHOUL in its
   * assault group and splits its ghouls between the wave and the forest by hand (`AG`/`WG`),
   * because a Ghoul is a lumberjack and a front-line melee unit in the same body. A filter
   * that dropped every `worker` therefore emptied the undead's wave down to its hero, and
   * left the one race whose opening IS six ghouls unable to field them. The captain only ever
   * takes what the assault rows asked for, so nothing else a worker could be gets swept up.
   */
  *army(): Generator<SimUnit> {
    for (const u of this.host.world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0) continue;
      if (u.building || u.speed <= 0) continue;
      yield u;
    }
  }

  /**
   * The one production step that is not a build order: a rooted Tree of Life beside a free
   * gold mine wraps it (`Aent`).
   *
   * Night elf gold begins with Entangle and there is no "build an Entangled Gold Mine"
   * anywhere — `egol` is what the ability CREATES — so a build loop on its own would leave
   * every night elf computer with five wisps standing around a bare rock. The original engine
   * does this inside its own expansion handling; here it is a pass over our own halls, which
   * is the same rule stated where it can be seen. See docs/night-elf.md.
   *
   * It lives on `AiPlayer` — the LIBRARY layer — rather than on a scheduler because it is not
   * a strategy decision at all: both the classic melee AI and Computer+ have to do it, and
   * they have to do it identically.
   */
  entangleMines(adjacent = false): void {
    const world = this.host.world;
    for (const u of world.units.values()) {
      if (u.owner !== this.player || u.hp <= 0) continue;
      // …AND A TREE THAT WAS WALKING IN IS NEVER LEFT STANDING. The errand is dropped by the sim
      // when the site is taken or the way is blocked (`tickEntangleAt`), which leaves an
      // uprooted Tree of Life idle on the grass — and nothing else here plants a tree, so it
      // would be a hall that never works again. It goes for the mine again, or roots where it
      // stands if there is no mine left to go for. Nothing in Computer+ uproots a tree for any
      // other reason, so an idle uprooted tree is always this.
      if (adjacent && u.uprooted && u.abilities.some((a) => a.code === "Aent")) {
        if (u.entanglePending || u.rootPending || u.moving || u.order !== "idle") continue;
        const mine = world.entangleTarget(u);
        this.order(mine && mine.gold > 0
          ? { c: "order", unitId: u.id, order: { kind: "entangleat", mineId: mine.id, adjacent: true }, queued: false }
          : { c: "order", unitId: u.id, order: { kind: "rootat", x: u.x, y: u.y }, queued: false });
        continue;
      }
      if (!u.building || u.uprooted) continue;
      if (u.building.constructionLeft > 0) continue;
      if (!u.abilities.some((a) => a.code === "Aent")) continue;
      if (u.order === "cast") continue; // already throwing its roots — a re-issue restarts it
      // `Aent` is a no-target cast that takes the nearest un-entangled mine inside its own
      // Rng1 — so the only question here is whether there is one, and it is the SIM's question
      // (hull to hull, SimWorld.entangleTarget): asked of the centre distance against a bare
      // 500, a tree standing where the hall rule first allows it was never near its own mine.
      const mine = world.entangleTarget(u);
      if (!mine || mine.gold <= 0) continue;
      // Computer+ walks the tree in first and roots ADJACENT to the rock, where the melee
      // opening's own tree stands (SimWorld `ENTANGLE_ADJACENT`): a hall may only be BUILT
      // `HALL_MINE_DISTANCE` out, so an expansion tree that entangled from where it was built
      // stood ~180 further from its mine than the one at home. The order roots in place when
      // it is already adjacent or there is nowhere closer to go.
      if (adjacent) {
        this.order({ c: "order", unitId: u.id, order: { kind: "entangleat", mineId: mine.id, adjacent: true }, queued: false });
        continue;
      }
      this.order({ c: "cast", unitId: u.id, code: "Aent", targetId: 0, x: 0, y: 0, queued: false });
    }
  }

  order(cmd: Command): boolean {
    return this.host.execute(this.player, cmd);
  }
}

/** Is `u` an enemy of computer `player`? Creeps are, a Goblin Merchant or a critter is not, and
 *  between players it is the alliance matrix. */
export function hostileToPlayer(host: AiHost, player: number, u: SimUnit): boolean {
  if (u.owner < 0 || u.isCreep) return !u.neutralPassive;
  if (u.neutralPassive) return false;
  return !host.coAllied(player, u.owner);
}

/** How near a point has to be to a camp's centre to be "that camp" — `campHealthAt`. The
 *  clustering's own `CAMP_LINK` is 600 (MiscGame CreepCallForHelp), so this is one camp's
 *  radius plus the slack a party's objective is allowed to have drifted by. */
const CAMP_MATCH = 900;

/** How far from a town the harvest plan will look for a tree — the reach `sendToWood` has
 *  always had. */
const WOOD_REACH = 3000;
/** How many of them to consider before giving up on finding an uncontested one (nearest-first,
 *  so this is depth of search rather than a choice among equals). */
const WOOD_CANDIDATES = 40;
/** A hostile body this close to a tree makes it somebody else's tree (see `safeTree`). Wider
 *  than a camp's own 200-unit acquisition ring, because a worker chops from outside the trunk
 *  and a camp answers a call from its whole body (docs/creeps.md `campFightAnchor`). */
const WOOD_CREEP_CLEAR = 700;

/** How close a loose hostile body has to be to an expansion site to be sitting ON it —
 *  `expansionFoe`'s first question. Ours. */
const EXPANSION_FOE_RANGE = 900;
/** …and how near a CREEP CAMP's centre has to be to that site to be the camp GUARDING it —
 *  `expansionFoe`'s second. `CAMP_MATCH` (one camp's own radius plus slack) plus one more
 *  `CAMP_LINK`, because a camp's members stand up to a link out from its centre and the mine is
 *  guarded by whichever of them the worker would walk into. Ours, like the bound above. */
const EXPANSION_CAMP_RANGE = CAMP_MATCH + 600;

/** `Aent` Entangle Gold Mine's own `Rng1` — the night elf expansion hall's ceiling is built on
 *  it in `siteFor`, hull to hull (see EXPANSION_HALL_RANGE_WIDE). Whether a planted tree can
 *  actually reach its mine is the sim's question, not this number's (SimWorld.entangleTarget). */
const ENTANGLE_RANGE = 500;

/** A footprint one cell bigger on every side, with the whole border unbuildable. See
 *  `AiPlayer.spiral` for why placement is asked of this rather than of the real thing. */
function inflate(fp: Footprint): Footprint {
  const w = fp.w + 2;
  const h = fp.h + 2;
  const buildBlocked = new Array<boolean>(w * h).fill(true);
  return { w, h, blocked: buildBlocked, buildBlocked };
}

/** A 32-bit integer hash (MurmurHash3's finaliser), so that seeds 1, 2, 3… start the AI's
 *  stream far apart — see the constructor. */
function mixSeed(seed: number): number {
  let h = Math.floor(seed) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export { RETREAT_HP_FRACTION, REGROUP_HP_FRACTION, TOWN_RADIUS };
