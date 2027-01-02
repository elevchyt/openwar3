import { flareLit, isOffField, switchesOff, type SimWorld, type SimUnit, type BuildJob, type QueuedOrder } from "../sim/world";
import type { UnitRegistry } from "../data/units";
import { castOrderAlias, isStance, type AbilityRegistry } from "../data/abilities";
import { isArrowOrb } from "../sim/orbs";
import { isHarvestCode } from "../data/races";
import { itemUseSlot, ORDER_IDS, orderIdToString, orderStringToId, SPECIAL_ORDERS } from "../jass/orders";
import { intToRawcode, rawcodeToInt } from "../jass/lexer";
import type { TechRegistry } from "../data/techtree";
import type { UpgradeRegistry } from "../data/upgrades";
import type { Command } from "./commands";
import { ApmMeter } from "./apm";
import { mineAsUnit } from "./jassHooks";
import { engineFoodCeiling, gameNum, heroReviveCost, upgradeCost, type ReviveMode } from "../data/gameplayConstants";

// The authority half of the bridge (docs/multiplayer.md Phase B): the questions whose
// answers are THE GAME'S, not one machine's view of it — who owns what, what a player can
// afford, how much supply they are using, which hero types they already field, and how an
// order reaches the sim.
//
// It imports `SimWorld`, the registries, the order ids and the `Command` type, and NOTHING
// else. No renderer, no DOM, no transport. That is the whole point: this is the code that has
// to keep working when the match runs on a host with no window open.
//
// `execute()` is THE choke point (docs/multiplayer.md Phase C): every player action arrives
// here, ownership is judged here, and only then does the sim hear about it. `applyOrder()` is
// `private` to this class, which is what finally makes "nothing reaches applyOrder except
// execute" a rule the compiler keeps rather than one a grep has to police.

/** A `Sellunits` ware is HIRED, not trained — no build time, it just spawns (pops next tick).
 *  This is a property of the SHELF, not of who owns the shop: a Tavern hero, a Mercenary Camp
 *  ogre and a custom map's re-skinned Farm selling Footmen all hand the unit over at once. WTii's
 *  Unit Tester is what makes the ownership reading untenable — its shops are player-owned and
 *  its Footman still keeps `buildTime` 20, yet clicking it in the real game produces a Footman
 *  on the spot. */
const SHOP_HIRE_TIME = 0;

/** The smallest integer that can be a four-character rawcode ('0000'); every engine order id
 *  (0xD0000-odd) is far below it, so the two ranges cannot be confused. */
const RAWCODE_MIN = 0x30303030;

export class Authority {
  /**
   * `PLAYER_STATE_RESOURCE_HERO_TOKENS` — how many heroes this player may still take for free.
   *
   * WC3's "first hero is free" is not a rule about heroes at all: it is a **resource**, and one
   * that **only the melee opening hands out**. Blizzard.j spends five lines on it, all inside
   * `MeleeStartingUnits*`, and all of them a SET rather than an add:
   *
   *     // Otherwise, give them a "free hero" token.
   *     call SetPlayerState(whichPlayer, PLAYER_STATE_RESOURCE_HERO_TOKENS, bj_MELEE_STARTING_HERO_TOKENS)
   *
   * A CUSTOM map never runs that path, so its players have **no tokens** and every hero costs
   * full price. We used to model this as a boolean that defaulted to "yes, you have one", which
   * made the first hero free on every map ever loaded — reported on Azure Tower Defense, where
   * the first hero out of the Altar of Summoning cost nothing and the map's own economy is the
   * entire game. Starting at zero and letting the melee path grant it is both the authentic
   * mechanic and the fix.
   *
   * Lives here, not on a client: a client that kept this count could hire a free hero a game.
   */
  private heroTokens = new Map<number, number>();
  /** Debug "add food" cheat: extra supply cap per player. */
  private cheatFoodBonus = new Map<number, number>();
  /**
   * `PLAYER_STATE_RESOURCE_FOOD_CAP` — the part of a player's supply cap that did NOT come from
   * their buildings.
   *
   * WC3 keeps the cap as an ACCUMULATOR: a finished farm adds its `Foodmade`, a razed one takes
   * it back, and a script writing the state sets the running total outright. We derive ours from
   * the live units instead (see `foodFor`) — the same number on every map that never writes the
   * state — so a script's write is stored here as an OFFSET against what the buildings were
   * making at the moment of the write. The two readings then agree from there on: a farm raised
   * afterwards still adds its 6, and one destroyed still takes it away.
   *
   * WTii's Unit Tester (issue #127) is the map that needs it. It opens with
   *
   *     call SetPlayerStateBJ( Player(0), PLAYER_STATE_FOOD_CAP_CEILING, 300 )
   *     call SetPlayerStateBJ( Player(0), PLAYER_STATE_RESOURCE_FOOD_CAP, 300 )
   *
   * for each of its four players and carries no food-producing building anywhere on it, so with
   * the write dropped every player sat at 0/300's worth of nothing — 0/0 — and could train
   * nothing at all.
   */
  private foodCapAdjust = new Map<number, number>();
  /** The same accumulator for FOOD USED: what a script's `SetPlayerState(p, FOOD_USED, n)` put
   *  on top of what the units count (see setFoodUsed). */
  private foodUsedAdjust = new Map<number, number>();
  /** `PLAYER_STATE_FOOD_CAP_CEILING` — what one player's cap is clamped to, where a script has
   *  said. Everyone else takes `defaultFoodCeiling`. */
  private foodCapCeiling = new Map<number, number>();
  /**
   * The ceiling for a player no script has spoken for: `MISC_ENGINE.FoodCeiling` (100), unless
   * THIS MAP states its own in `war3mapMisc.txt` `[Misc] FoodCeiling` — TFT's HumanX04 lowers it
   * to 30, and every mission constant in that file is a per-match value rather than a per-player
   * one. Set once at the start of a match (RtsController.setMapFoodCeiling), before a line of
   * the map's script runs, so a `SetPlayerState(…, FOOD_CAP_CEILING, …)` still wins over it.
   */
  private defaultFoodCeiling: number = engineFoodCeiling(); // 90 on Reign of Chaos (MISC_ENGINE)

  constructor(
    private sim: SimWorld,
    private registry: UnitRegistry,
    private abilities: AbilityRegistry,
    private tech: TechRegistry,
    private upgrades: UpgradeRegistry,
  ) {
    // The supply cap is THIS object's (the script's offset, WC3's ceiling, the debug cheat),
    // and a production queue has to ask it every time a job reaches its head — so the answer
    // is installed here rather than by whoever happens to build the controller. Anything that
    // owns an Authority gets the rule, a headless host and a test world included. See
    // SimWorld.foodRoom and SimWorld.payJobFood.
    this.sim.foodRoom = (owner, need) => this.hasFood(owner, need);
    // A building that leaves the world with jobs queued pays every one of them back IN FULL, to
    // whoever paid — a hard rule for all buildings (see SimWorld.onQueueLost). Not at the
    // cancel rates: nobody cancelled anything, the building was taken away from them.
    this.sim.onQueueLost = (building, jobs) => {
      for (const job of jobs) this.refundJob(building, job, 1);
    };
  }

  /**
   * What a queued job was CHARGED, read off the same tables the charge was — the one pricing
   * both a cancel and a building destroyed under its queue pay back from.
   *
   * A tier upgrade is the DIFFERENCE between the two buildings (a Stronghold over a Great Hall
   * is 315/190, `upgradebuilding`), and the building is still its old type while the job runs,
   * so the subtraction is the same one. A revival is its level's ladder, not the hero's unit
   * cost. The melee free first hero was charged nothing (`free`).
   */
  private jobCost(building: SimUnit, job: BuildJob): { gold: number; lumber: number } {
    const none = { gold: 0, lumber: 0 };
    switch (job.kind) {
      case "research":
        return this.upgrades.cost(job.unitId, job.level);
      case "revive": {
        const f = this.sim.fallen.get(job.heroId);
        const rd = this.registry.get(job.unitId);
        if (!f || !rd) return none;
        const mode: ReviveMode = this.sim.isShopUnit(building.id) ? "tavern" : "altar";
        return heroReviveCost(mode, rd.goldCost, rd.lumberCost, rd.buildTime || 1, f.level);
      }
      case "upgrade": {
        const to = this.registry.get(job.unitId);
        if (!to) return none;
        const from = this.registry.get(building.typeId);
        return upgradeCost(from, to);
      }
      case "unit": {
        if (job.free) return none;
        const d = this.registry.get(job.unitId);
        return d ? { gold: d.goldCost, lumber: d.lumberCost } : none;
      }
    }
  }

  /** Pay a job that left a queue back to the player who paid for it, at `rate` — its BUYER when
   *  it has one (a Tavern is Neutral Passive: the hero in its queue is somebody else's), else
   *  the building's owner. A free first hero hands its token back instead of gold. */
  private refundJob(building: SimUnit, job: BuildJob, rate: number): void {
    const payer = (job.kind === "unit" || job.kind === "revive") && job.buyer !== undefined ? job.buyer : building.owner;
    if (payer < 0) return;
    if (job.kind === "unit" && job.free) {
      this.restoreFreeHero(payer);
      return;
    }
    const c = this.jobCost(building, job);
    const stash = this.sim.stashOf(payer);
    stash.gold += Math.round(c.gold * rate);
    stash.lumber += Math.round(c.lumber * rate);
  }

  /**
   * Does `player` own unit `id`? The AUTHORITY's ownership question, and deliberately not
   * the same one as the controller's `controls()`.
   *
   * `controls()` asks "is this mine", where "mine" is this machine's own seat — the right
   * question for the client half (may I click it, does it get a selection circle, does the
   * command card light up). The authority must instead ask "is this the ISSUING player's",
   * because on the host it judges commands that arrived from somebody else. Conflating the
   * two is why `execute()` could not gate a remote peer: every check resolved to "does the
   * host own it", which is false for every command a client ever sends.
   */
  ownedBy(player: number, id: number): boolean {
    return this.sim.units.get(id)?.owner === player;
  }

  /**
   * SHARED CONTROL (issue #397): what `owner` has granted `player` — 0 nothing, 1 its UNITS
   * (`ALLIANCE_SHARED_CONTROL`, the Allies dialog's "Share Units" box), 2 EVERYTHING
   * (`ALLIANCE_SHARED_ADVANCED_CONTROL`: the lobby's "Full Shared Unit Control", and what
   * blizzard.j's `ShareEverythingWithTeam` hands a leaver's team-mates). Installed by whoever
   * owns the alliance matrix (RtsController); an authority with none grants nothing, so a
   * headless test world keeps the plain ownership rule.
   */
  controlGrant: (owner: number, player: number) => number = () => 0;

  /** True while `execute` is ruling on a command (`controlOf`'s tie rule). Transient. */
  private judging = false;

  /**
   * How far `player` may command unit `id`: "own", "full" (a FULL shared control grant: it may
   * build with the owner's workers, train and research in the owner's buildings and spend the
   * owner's bank — never its own), "units" (plain shared control: it may give the owner's UNITS
   * orders, but not raise a building with a worker nor run a building — "you generally cannot
   * use allied workers to construct buildings", classic.battle.net/war3/basics/teams.shtml), or
   * null.
   *
   * The OWNER'S command wins a tie: an ally's command to a unit whose owner commanded it in the
   * same step is refused, so two people giving one army orders at once never has the ally's
   * last word overrule the owner's.
   */
  controlOf(player: number, id: number): "own" | "full" | "units" | null {
    const u = this.sim.units.get(id);
    if (!u) return null;
    if (u.owner === player) return "own";
    if (u.owner < 0 || player < 0) return null;
    const grant = this.controlGrant(u.owner, player);
    if (grant <= 0) return null;
    // The tie rule is a ruling on a COMMAND, so only `execute` asks it — a card or a ring
    // asking "may I" must not blink off for the step an owner's computer gave an order in.
    if (this.judging && u.ownerCommandAt === this.sim.elapsed) return null;
    if (grant >= 2) return "full";
    // A rooted structure is the owner's to run; an uprooted Ancient is a unit like any other.
    return u.building && !u.uprooted ? null : "units";
  }

  /** May `player` give unit `id` an order (move, attack, cast, use an item…)? */
  commands(player: number, id: number): boolean {
    return this.controlOf(player, id) !== null;
  }

  /** May `player` run `id`'s ECONOMY — build with it, train or research in it, cancel its
   *  queue? Its owner, or a FULL shared control grant (`controlOf`). */
  manages(player: number, id: number): boolean {
    const c = this.controlOf(player, id);
    return c === "own" || c === "full";
  }

  /** Every unit a command acts on, for the shared-control bookkeeping in `execute`. */
  private subjectsOf(cmd: Command): number[] {
    switch (cmd.c) {
      case "order": case "cast": case "garrison": case "drink": case "getitem": case "useitem":
      case "dropitem": case "sellitem": case "giveitem": case "autocast": case "rally":
      case "swapitem": case "learnskill": case "build": case "repair": case "unloadat":
        return [cmd.unitId];
      case "load":
        return [cmd.transportId, cmd.unitId];
      case "train": case "revive": case "research": case "upgradebuilding": case "cancelbuild":
      case "canceltrain": case "battlestations": case "standdown": case "unloadone":
        return [cmd.buildingId];
      default:
        return [];
    }
  }

  /**
   * A player's gold and lumber, as a **frozen copy**. For display and for greying buttons —
   * never for spending.
   *
   * This used to hand out the sim's live stash object, and the renderer wrote to it in
   * fourteen places: it checked what you could afford, deducted the price, and paid its own
   * refunds, all before the sim was told anything. The whole economy ran client-side. Every
   * one of those sites is now a `Command` and the charging happens in `execute`, so the
   * escape hatch itself can close: a copy means a renderer CAN'T spend, and `Object.freeze`
   * means an attempt fails loudly in dev rather than mutating a throwaway in silence.
   */
  stashFor(owner: number): Readonly<{ gold: number; lumber: number }> {
    const s = this.sim.stashOf(owner);
    return Object.freeze({ gold: s.gold, lumber: s.lumber });
  }

  /**
   * Set a player's gold or lumber outright. The counterpart to `stashFor`'s frozen copy, and
   * the ONLY write to the live stash that does not go through `execute()`.
   *
   * That exception is deliberate rather than an oversight. `execute` judges a player's
   * COMMANDS — it asks "can this player afford this, do they own that" — but a map script
   * setting starting gold is not a command from a player: it is the map's own configuration,
   * arriving through the JASS `SetPlayerState` native, and the interpreter runs on the
   * authority. There is nobody to judge. Routing it through `execute` would mean inventing a
   * command that no client may ever send, which is worse than naming the exception.
   *
   * It takes a resource NAME, not JASS's `PLAYER_STATE` number: the 1=gold/2=lumber encoding
   * is the interpreter's, and the authority should not have to learn it to do its job. The
   * mapping lives at the seam, in `authorityHooks` (src/game/jassHooks.ts).
   */
  setPlayerResource(player: number, resource: "gold" | "lumber", value: number): void {
    this.sim.stashOf(player)[resource] = value;
  }

  /** JASS IssueXOrder → the sim (Phase 7 — issue #33). Maps a generic order id + target
   *  kind to the matching sim command so a trigger-issued unit actually marches/attacks/
   *  casts, then records the ISSUED-order event. Unlike the player `order()` path this
   *  does NOT gate on ownership — a trigger can command any unit. Returns whether the
   *  order took. `order` is the order string; an ABILITY order (the GUI's "Order <unit>
   *  to <ability>" → `IssueTargetOrder(u, "holybolt", t)`) is matched by name against the
   *  unit's own abilities — the engine's numeric ids for ability orders live in no data
   *  file, so the STRING is the reliable key (7.17).
   *
   *  NOT A COMMAND, and not a hole in the funnel — do not "fix" it into one.
   *  `order()` gates what a CLIENT originates, because a client must not be trusted to
   *  command units it does not own. This is reached only from the JASS natives
   *  (jass/natives/world.ts, groups.ts) through `EngineHooks`, and the interpreter runs on
   *  the AUTHORITY, once (docs/multiplayer.md "JASS"). So a trigger order is an *effect of*
   *  the authoritative sim, never an input to it: gating it on ownership would break every
   *  map script, and putting it on the wire would have clients issuing orders nobody asked
   *  for. Host-only is the correct behaviour here, not the bug it is for the player paths.
   *  It needs no recording for replays either — same seed + same script + same state
   *  re-derives it (seeded PRNG in jass/runtime.ts, game-time timers in interpreter.ts). */
  issueUnitOrder(unitId: number, orderId: number, order: string, kind: "immediate" | "point" | "target", x: number, y: number, targetId: number): boolean {
    const s = order || orderIdToString(orderId);
    // An order with no string at all is one of two things. 852008–852013 USE the item in
    // inventory slot 0–5 (jass/orders.ts SPECIAL_ORDERS) — the only spelling a script has for
    // "use whatever is in that slot". And an id up in rawcode range IS an object id: ordering a
    // Barracks to 'hfoo' trains a Footman, a hall to 'Rhme' researches, a shop to an item sells
    // it (blizzard.j's own String2OrderIdBJ falls back on `UnitId` for this reason).
    if (!s) {
      const slot = itemUseSlot(orderId);
      if (slot >= 0) {
        const ok = this.sim.useItem(unitId, slot, kind === "target" ? targetId : 0, x, y);
        if (ok) this.sim.noteOrder(unitId, orderId, kind, x, y, targetId);
        return ok;
      }
      if (kind === "immediate" && orderId >= RAWCODE_MIN) {
        const u = this.sim.units.get(unitId);
        return !!u && this.objectOrder(u.owner, unitId, intToRawcode(orderId));
      }
      // …and at a POINT it is a structure for a builder to raise there. Its ISSUED-order event is
      // the build command's own (notePlayerOrder).
      if (kind === "point" && orderId >= RAWCODE_MIN) {
        const typeId = intToRawcode(orderId);
        if (this.registry.get(typeId)) return this.issueBuildOrder(unitId, typeId, x, y);
      }
    }
    // A cargo order first, BEFORE castOrder: the carrier's own Load/Unload are abilities with
    // exactly these order strings (Slo3/Sdro), so a ship told to "load" would otherwise be
    // asked to cast a spell it has no handler for and the order would die there.
    const cargo = this.cargoOrder(unitId, s, targetId, kind, x, y);
    if (cargo !== null) {
      if (cargo) this.sim.noteOrder(unitId, orderId, kind, x, y, targetId);
      return cargo;
    }
    // Ability order? Find the ability on this unit whose Order/Orderon/Orderoff string
    // matches, and cast it (autocast toggles flip the autocast instead of casting).
    const cast = this.castOrder(unitId, s, targetId, x, y);
    if (cast !== null) {
      if (cast) {
        this.sim.dropStaleQueue(unitId);
        this.sim.noteOrder(unitId, orderId, kind, x, y, targetId);
        this.sim.castAtOnce(unitId); // a dummy's cast is over before the call returns
      }
      return cast;
    }
    // CANCEL is its id alone (851976; `OrderId("cancel")` is 0), and it undoes what the building is
    // at — 75 % of an upgrade or a structure under construction, all of training or research, and
    // "in a training queue it removes the last entry first" (Hive "Game & Editor — Facts
    // Megathread" fact 71, in the 108-fact numbering of 2026-12-19, measured on Reforged 3.0.1).
    // The player's two buttons, refunds and all.
    if (orderId === SPECIAL_ORDERS.cancel) {
      const b = this.sim.units.get(unitId);
      if (kind !== "immediate" || !b?.building) return false;
      const done = b.building.constructionLeft > 0
        ? this.dispatch(b.owner, { c: "cancelbuild", buildingId: unitId })
        : this.dispatch(b.owner, { c: "canceltrain", buildingId: unitId, index: -1 });
      if (done) this.sim.noteOrder(unitId, orderId, kind, x, y, targetId);
      return done;
    }
    // It is no spell, so it ends the one the unit is winding up, as a player's order does.
    if (!this.isForeignAbilityOrder(s, orderId)) this.sim.breakWindUp(unitId);
    let ok = false;
    if (kind === "point") {
      if (s === "attack") ok = this.sim.issueAttackMove(unitId, x, y);
      // Attack Ground is its own order (SimWorld.issueAttackGround), and a unit with no
      // artillery slot does not have it: the call fails, as IssuePointOrder does in the game.
      else if (s === "attackground") ok = this.sim.issueAttackGround(unitId, x, y);
      else if (s === "patrol") ok = this.sim.issuePatrol(unitId, x, y);
      // An ABILITY's order the unit has no ability for is REFUSED, as the game refuses it —
      // `IssuePointOrderById(u, 852089, x, y)` answers false for a unit with no Blizzard. It
      // used to fall through to a move, which is how a script that drives its heroes by spell
      // order (DotA's AI: "cast, and if that fails do the next thing") got heroes that walked
      // at whatever they meant to cast on and never did anything else.
      else if (this.isForeignAbilityOrder(s, orderId)) ok = false;
      else ok = this.sim.issueMove(unitId, x, y); // move / smart / unknown-point → move
    } else if (kind === "target") {
      const u = this.sim.units.get(unitId);
      const t = this.sim.units.get(targetId);
      if (s !== "attack" && this.isForeignAbilityOrder(s, orderId)) return false; // see above
      // `ordered`: a trigger order is as deliberate as a player's click — the unit commits to
      // this target and won't wander off onto whatever it passes (issue #83). And `solo`: a
      // trigger names ONE unit (`IssueTargetOrder(u, "attack", t)`), so it is the same "you,
      // personally" a solo-selected click is — an autocast doesn't get to override it
      // (SimUnit.attackSolo). A GROUP order is the JASS group loop calling this once per
      // member, which is a script pointing at each unit in turn, not a selection.
      // …and an attack a unit has no weapon for is TAKEN all the same: it walks up to the target
      // and there forgets it (a Grunt at a Flying Machine, a Shade or a banished Footman at
      // anybody; tools/abilities-lab C 669, 764, K 1967). A player's click is refused.
      if (s === "attack") ok = this.sim.issueAttack(unitId, targetId, true, true, true) || this.sim.issueIdleAttack(unitId, targetId);
      // smart on a unit: attack a hostile (incl. team -1 creeps), else follow (ally/neutral).
      // A DESTRUCTIBLE is the exception that isn't hostile and isn't followable: right-click
      // a gate or a crate and you attack it, which is how WC3 has it (the cursor even turns
      // red over one). It is never hostile — neutral-passive is exactly what keeps anything
      // from auto-acquiring it — so the order has to be FORCED. `targetKey` is the marker
      // that says "this widget is a destructable" (RtsController.addDestructible); the local
      // player's own right-click already routes this way, and this is the same rule for a
      // trigger's `IssueTargetOrder(u, "smart", …)` and for a networked command.
      // smart at a friendly HOLD boards it, as the same right-click does ("smart" IS the
      // right-click: ORDER_IDS.smart). Risk Europe's Auto-Load sends every soldier near the ship
      // that way, and a follow left them all standing beside it.
      else if (s === "smart" && u && t && t.garrisonCap > 0 && this.sim.issueGarrison(unitId, targetId)) ok = true;
      else if (u && t?.targetKey) ok = this.sim.issueAttack(unitId, targetId, true, true, true);
      else if (u && t) ok = this.sim.hostile(u, t) ? this.sim.issueAttack(unitId, targetId, false, true, true) : this.sim.issueFollow(unitId, targetId);
    } else {
      if (s === "stop") (this.sim.stop(unitId), (ok = true));
      else if (s === "holdposition") ok = this.sim.issueHold(unitId);
      else if (s === "autoharvestgold") ok = this.sim.issueAutoHarvest(unitId, "gold");
      else if (s === "autoharvestlumber") ok = this.sim.issueAutoHarvest(unitId, "lumber");
    }
    if (ok) {
      // "A normal order clears the queue" (fact 68, see queueUnitOrder), a script's as a player's.
      this.sim.dropStaleQueue(unitId, s === "stop");
      this.sim.noteOrder(unitId, orderId, kind, x, y, targetId);
    }
    return ok;
  }

  /**
   * `IssueTargetOrder` aimed at an ITEM lying on the ground (issue #294). common.j's target is
   * a `widget`, and Blizzard.j's `IssueTargetItemOrder` is that native by another name, so this
   * is the GUI's "Unit - Issue Order Targeting An Item" (`UI\TriggerData.txt` defaults it to
   * `UnitOrderSmartItem`). The two orders an item answers are the two a player has for one:
   * `smart` — a right-click, which PICKS IT UP (the "getitem" command above) — and `attack`,
   * which strikes its 75 hit points (SimWorld.issueAttackItem). Anything else is refused: no
   * ability in our tables is cast on a ground item by order string.
   *
   * Not a command, for the reasons `issueUnitOrder` gives.
   */
  issueItemOrder(unitId: number, orderId: number, order: string, itemId: number): boolean {
    const s = order || orderIdToString(orderId);
    let ok = false;
    if (s === "smart") ok = this.sim.issueGetItem(unitId, itemId);
    else if (s === "attack") ok = this.sim.issueAttackItem(unitId, itemId);
    if (ok) this.sim.noteOrder(unitId, orderId, "target", 0, 0, 0, itemId);
    return ok;
  }

  /**
   * `IssueTargetOrder` aimed at a destructable the sim keeps no UNIT for — which is a TREE
   * (`IssueTargetDestructableOrder(u, "harvest", tree)`; a gate or a crate has a stand-in unit
   * and goes through `issueUnitOrder`). A tree is known to the sim only by where it stands, so
   * the .doo record's own spot is what finds it. `smart` and `harvest` gather, as a worker's
   * right-click does; `attack` swings the weapon at it (SimWorld.issueAttackTree) or, for a
   * siege unit, shells it (SimWorld.issueAttackGround with the tree's id). Each is the sim's own
   * judgement of who may — a Footman told to harvest answers false.
   */
  issueTreeOrder(unitId: number, orderId: number, order: string, x: number, y: number): boolean {
    const s = order || orderIdToString(orderId);
    // Ours, not the game's: the slack for "the tree AT this record" — the sim plants a tree on
    // the record's exact coordinates, so anything under a pathing cell is the same tree.
    const tree = this.sim.nearestTree(x, y, 32);
    if (!tree) return false;
    let ok = false;
    if (s === "smart" || s === "harvest") ok = this.sim.issueHarvest(unitId, "lumber", tree.id);
    else if (s === "attack") {
      ok = this.sim.issueAttackTree(unitId, tree.id);
      // …or SHELLS it, as the player's Attack on a trunk does (RtsController.attackTreeAt): the
      // siege units name `tree` in their ARTILLERY slot (`[umtw] targs1 = ground,debris,tree,
      // wall,item,ward`), and a shot at a tree is Attack Ground at the trunk, over when the tree
      // is. Undead03's opening is three Meat Wagons told `IssueTargetDestructableOrder(…,
      // "attack", gg_dest_LTlt_0203)` — the tree whose death fells the rest of the wall around
      // Arthas's camp; refused, the camp stayed sealed and the chapter could not be played.
      const u = this.sim.units.get(unitId);
      if (!ok && u && this.sim.groundWeapon(u)?.targets.includes("tree")) {
        const ground = this.sim.issueAttackGround(unitId, tree.x, tree.y, tree.id);
        if (ground) this.sim.noteOrder(unitId, orderId, "target", tree.x, tree.y, 0, 0, tree.id);
        return ground;
      }
    }
    if (ok) this.sim.noteOrder(unitId, orderId, "target", tree.x, tree.y, 0, 0, tree.id);
    return ok;
  }

  /**
   * `IssueTargetOrder` aimed at a GOLD MINE — a unit to the script (MINE_ID_BASE, jassHooks.ts)
   * and a resource node to the sim, which keeps no unit for it, so the generic target branch
   * above looked the id up among the units, found nothing and answered false. `smart` and
   * `harvest` gather, as a worker's right-click on the mine does, and the sim judges who may
   * (a Footman answers false). Human04's skipped opening is the case that found it: the script
   * sends its two peasants to the mine with `IssueTargetOrderBJ(…, "harvest", gg_unit_ngol_0008)`
   * and they stood beside it for the rest of the chapter.
   *
   * Not a command, for the reasons `issueUnitOrder` gives.
   */
  issueMineOrder(unitId: number, orderId: number, order: string, mineId: number): boolean {
    const s = order || orderIdToString(orderId);
    const mine = this.sim.mines.get(mineId);
    if (!mine) return false;
    let ok = false;
    if (s === "smart" || s === "harvest") ok = this.sim.issueHarvest(unitId, "gold", mine.id);
    if (ok) this.sim.noteOrder(unitId, orderId, "target", mine.x, mine.y, mineAsUnit(mine));
    return ok;
  }

  /**
   * `IssueNeutralImmediateOrderById(player, shop, id)` and its point/target siblings: an order
   * given to a NEUTRAL building on a player's behalf — which is to say a purchase, since buying
   * is the only thing a player can ask of a unit that is not theirs. It is how a script shops
   * for a computer player (DotA's AI buys every item this way: the id is the ware's rawcode),
   * and it answers whether the sale went through, which such a script loops on.
   *
   * Through `execute`, as the buyer: the shelf, the price, the patron at the door and "does
   * this shop serve you at all" are the same judgement a click gets. The other kinds answer
   * false — a shop's point and target orders are the Goblin Laboratory's spells, which no
   * script in the corpus reaches for.
   */
  issueNeutralOrder(player: number, shopId: number, orderId: number, kind: "immediate" | "point" | "target"): boolean {
    if (kind !== "immediate" || orderId < RAWCODE_MIN) return false;
    return this.objectOrder(player, shopId, intToRawcode(orderId));
  }

  /**
   * `BlzQueue…OrderById` (1.32) — a script's queued order, which starts AT ONCE and sends what the
   * unit was doing behind it (SimWorld.interposeOrder has the measurement). So it is the plain
   * order, given over a queue that is kept: an ability's order is as good as a move.
   */
  queueUnitOrder(unitId: number, orderId: number, order: string, kind: "immediate" | "point" | "target", x: number, y: number, targetId: number): boolean {
    return this.sim.interposeOrder(unitId, () => this.issueUnitOrder(unitId, orderId, order, kind, x, y, targetId));
  }

  /** `BlzGetUnitOrderCount` — the order under way, if any, plus what is queued behind it. */
  unitOrderCount(unitId: number): number {
    const u = this.sim.units.get(unitId);
    return u ? (u.order === "idle" ? 0 : 1) + u.orderQueue.length : 0;
  }

  /** `BlzUnitClearOrders(u, onlyQueued)` / `BlzUnitForceStopOrder(u, …)`. */
  clearUnitOrders(unitId: number, onlyQueued: boolean): void {
    this.sim.clearQueue(unitId);
    if (!onlyQueued) this.sim.stop(unitId);
  }

  /**
   * `IssueBuildOrder` / `IssueBuildOrderById` — a script tells a worker to put up a structure.
   * Through the `build` command's own gates (it is a worker, it builds that, the tech is met,
   * the price is there and is taken), so a trigger founds nothing a click could not. Dispatched
   * for the worker's OWNER, as an object order is; not a command, for the reasons
   * `issueUnitOrder` gives. Placement validity is the caller's to have asked, as it is for a
   * computer player's build.
   */
  issueBuildOrder(peonId: number, typeId: string, x: number, y: number): boolean {
    const u = this.sim.units.get(peonId);
    return !!u && this.dispatch(u.owner, { c: "build", unitId: peonId, defId: typeId, x, y, queued: false });
  }

  /** An order whose id is an OBJECT's rawcode, given to `unitId` for `player`: train or hire
   *  the unit type, research the upgrade, else sell the item. */
  private objectOrder(player: number, unitId: number, code: string): boolean {
    // `dispatch`, not `execute`: the gates are wanted, the bookkeeping is not — a script's
    // purchase is an effect of the authoritative sim, not a command anybody sent (see
    // issueUnitOrder), so it is neither an action for the APM meter nor an applied input.
    if (this.registry.get(code)) {
      // A unit type a BUILDING turns into is its upgrade, and the order is the same one: 'hkee'
      // to a Town Hall. Survival Chaos gives a player who picked no bonus a random one this way.
      const from = this.sim.units.get(unitId);
      if (from && this.tech.upgradesTo(from.typeId).includes(code)) return this.dispatch(player, { c: "upgradebuilding", buildingId: unitId, toTypeId: code });
      return this.dispatch(player, { c: "train", buildingId: unitId, unitId: code });
    }
    if (this.upgrades.get(code)) return this.dispatch(player, { c: "research", buildingId: unitId, upgradeId: code });
    return this.dispatch(player, { c: "buyitem", shopId: unitId, itemId: code });
  }

  /** Every ability's order string (`Order`/`Orderon`/`Orderoff`) in the running data — what
   *  makes an order "an ability's" rather than one of the engine's own. Built on first use;
   *  a map's object data is in the registry before any script runs. */
  private abilityOrders: Set<string> | null = null;
  /** Is `order` some ability's order — one this unit was evidently not found to have (the
   *  caller asks only after `castOrder` declined)? The gathering orders are left out: a
   *  resource is not a cast target and "harvest" has always gone to the generic handling. */
  private isForeignAbilityOrder(order: string, orderId: number): boolean {
    if (!order) return orderId !== 0 && orderId < RAWCODE_MIN; // a number that names no order
    if (ORDER_IDS[order] !== undefined) return false;
    if (!this.abilityOrders) {
      this.abilityOrders = new Set(this.abilities.absentOrders);
      for (const def of this.abilities.all()) {
        if (isHarvestCode(def.code)) continue;
        for (const o of [def.order, def.orderOn, def.orderOff, def.unOrder]) if (o) this.abilityOrders.add(o);
      }
    }
    return this.abilityOrders.has(order);
  }

  /** How many of `typeId` a player owns or has in production. This picks the REQUIREMENT
   *  TIER for that unit: WC3 gates the Nth copy, not the type — hero #1 is free, #2 needs a
   *  Keep and #3 a Castle (`[Hpal] Requirescount=3, Requires1=hkee, Requires2=hcas`). Queued
   *  ones count, or you could queue three heroes at a Town Hall in one click. */
  countOwned(owner: number, typeId: string): number {
    let n = 0;
    for (const u of this.sim.units.values()) {
      if (u.hp <= 0) continue;
      if (u.owner === owner && u.typeId === typeId && !u.isIllusion) n++; // a copy is not a copy owned
      if (u.building && (u.owner === owner || u.neutralPassive)) {
        for (const job of u.building.queue) {
          if (job.kind !== "unit" || job.unitId !== typeId) continue;
          // A NEUTRAL shop's queue belongs to nobody by ownership — a Tavern is Neutral
          // Passive — so the job itself says who is buying. Without that, a hero one player is
          // hiring would count toward every other player's copy count, and so pick their
          // requirement tier for them (harmless in 1v1, wrong in an FFA).
          if (job.buyer !== undefined ? job.buyer === owner : u.owner === owner) n++;
        }
      }
    }
    // Finished but not yet born — see SimWorld.pendingTrained. The buyer is already resolved
    // into `owner` there, so a neutral shop needs no special case on this side.
    for (const t of this.sim.pendingTrained()) if (t.owner === owner && t.unitId === typeId) n++;
    return n;
  }

  /**
   * Has this player as many of `typeId` as the map allows — `SetPlayerTechMaxAllowed(p, id, N)`?
   *
   * The cap is a COUNT, not a switch, and it counts what is IN PRODUCTION as well as what is
   * standing: that is the whole of why a melee altar drops a hero's button the moment she is
   * queued, and it is not a hero rule. The all-random "ATR" maps prove it on a plain unit —
   * every altar trains a dummy `h001` ("random hero", a lowercase id and so not a hero at
   * all) capped at 1, the map's train-finish trigger swaps the dummy for a rolled hero and
   * moves the cap to the next dummy. Read as "0 = off, anything else = on", the dummy's button
   * stayed on the card while it trained and the queue took seven of them.
   *
   * A hero is measured against the ROSTER (`heroCensus`: fielded, queued, hired and DEAD — a
   * fallen hero is still one of yours); anything else against `countOwned`. -1 is no cap.
   */
  typeCapReached(player: number, typeId: string, census?: Map<string, number>): boolean {
    const limit = this.sim.tech?.maxAllowed(player, typeId) ?? -1;
    if (limit < 0) return false;
    if (limit === 0) return true;
    const have = this.registry.get(typeId)?.isHero
      ? ((census ?? this.heroCensus(player)).get(typeId) ?? 0)
      : this.countOwned(player, typeId);
    return have >= limit;
  }

  /**
   * Food used/made by a player's units — including food RESERVED for units still in
   * training (WC3 takes food when training begins, like gold/lumber). A queued unit's food
   * moves seamlessly to the live count when it spawns (no double-up).
   *
   * The per-unit figures come from the REGISTRY, keyed by the sim unit's own `typeId`.
   * They used to be read off the render `Entry`, which meant the supply cap — a rule
   * `execute()` enforces — was computed from records that only exist where there is a
   * renderer. On a headless host every player would have had infinite supply.
   *
   * The two agree for every unit a player can own, because an `Entry`'s food fields are
   * copied from this same registry entry at seed time. The one place they differ is
   * `seedNeutral`, which deliberately writes 0/0 over the def: a neutral shop or critter
   * carries no food. That cannot change a player's count here — neutrals are filtered out
   * by `u.owner === owner` — but it does mean a unit HANDED to a player by JASS
   * `SetUnitOwner` now contributes its registry food where before it contributed the
   * Entry's zero. That is the correct reading (it is a real unit the player now owns) and
   * it is the only behavioural difference in this move.
   */
  foodFor(owner: number): { used: number; made: number } {
    let used = 0;
    let made = 0;
    for (const u of this.sim.units.values()) {
      if (u.owner !== owner) continue;
      // An ILLUSION eats no food. Mirror Image and the Wand of Illusion both spawn the real
      // unit type (so the copy is indistinguishable), and that type's `fused` came along with
      // it — three Blademaster images read as 15 food on the bar and could block a Barracks
      // queue. docs/illusions.md: "it costs no food, and it is meant to die".
      if (u.isIllusion) continue;
      const def = this.registry.get(u.typeId);
      // …nor does a unit an ABILITY stood up — a Rune of Rebirth's monster (SimUnit.foodFree;
      // one taken by Charm or Possession does). It still MAKES food if it is a building that does.
      // …nor a Wisp already merged into the Ancient it is growing (SimWorld.mergedIntoAncient):
      // it is paid for from the moment the build starts, and only a cancel gives it back.
      if (!u.foodFree && !this.sim.mergedIntoAncient(u)) used += def?.foodUsed ?? 0;
      // A FOOD BUILDING PAYS WHEN IT IS FINISHED, not when it is pegged out (issue #144). A
      // Farm under construction is a foundation: WC3 shows the six it will make only once the
      // last hammer blow has landed, which is exactly why a player queues the Farm BEFORE the
      // units that need it. Counting the site let a 7/6 player train on a Farm that was still
      // going up — and then lose the units' food again if it was cancelled or killed.
      // `constructionLeft` is the one predicate for "not a building yet" (SimWorld.raising),
      // and an UPGRADE is not one: a Town Hall becoming a Keep is a queue job and keeps its 12
      // throughout, as does a Ziggurat growing into a Spirit Tower. (`AiPlayer.foodOf` has
      // always read it this way — this is the player's half catching up.)
      if (!u.building || u.building.constructionLeft <= 0) made += def?.foodMade ?? 0;
      // …and whatever this building's queue has actually PAID for. Only the job at the head
      // of a queue holds food — the ones lined up behind it cost the player nothing until
      // their turn comes, which is what lets a Barracks be loaded with seven Footmen on six
      // food and work through them as Farms go up (SimWorld.payJobFood sets the flag, and
      // `tickBuildings` stalls a head job it cannot pay for). Read off `foodPaid` rather than
      // off "is it index 0" so the two halves cannot disagree: the flag is the receipt.
      if (u.building) for (const job of u.building.queue) if ("foodPaid" in job && job.foodPaid) used += this.registry.get(job.unitId)?.foodUsed ?? 0;
    }
    // …and whatever is finished but not yet born (SimWorld.pendingTrained) — a shop hire is
    // never in a queue at all, so without this its food is free for the tick before it spawns.
    for (const t of this.sim.pendingTrained()) if (t.owner === owner) used += this.registry.get(t.unitId)?.foodUsed ?? 0;
    // …plus whatever the SCRIPT wrote food used to (see setFoodUsed)…
    used = Math.max(0, used + (this.foodUsedAdjust.get(owner) ?? 0));
    // …plus whatever the SCRIPT wrote the cap to (see foodCapAdjust), under WC3's ceiling.
    made = Math.max(0, Math.min(made + (this.foodCapAdjust.get(owner) ?? 0), this.foodCapCeilingOf(owner)));
    // The cheat sits OUTSIDE the clamp on purpose: the ceiling is the rule it exists to break
    // (WC3 spells its own version `pointbreak` — "removes food limit").
    made += this.cheatFoodBonus.get(owner) ?? 0; // debug "add food" cheat
    return { used, made };
  }

  /** What this player's own units MAKE — the half of the cap the world derives, without the
   *  script's offset, the ceiling or the cheat. Only a script write needs it (see setFoodCap),
   *  so it walks the units again rather than complicating the hot path above. Same reading as
   *  `foodFor`'s, construction included: the offset is measured against what the buildings were
   *  making at the moment of the write, so the two halves have to agree about a Farm that is
   *  still going up or the write lands six food out. */
  private unitFoodMade(owner: number): number {
    let made = 0;
    for (const u of this.sim.units.values()) {
      if (u.owner !== owner || (u.building && u.building.constructionLeft > 0)) continue;
      made += this.registry.get(u.typeId)?.foodMade ?? 0;
    }
    return made;
  }

  /** `SetPlayerState(p, PLAYER_STATE_RESOURCE_FOOD_CAP, n)` — stored as an offset on top of the
   *  buildings' own contribution, which is what makes it behave like WC3's accumulator. Read it
   *  back through `foodFor(p).made`. */
  setFoodCap(player: number, value: number): void {
    this.foodCapAdjust.set(player, Math.floor(value) - this.unitFoodMade(player));
  }

  /** `SetPlayerState(p, PLAYER_STATE_RESOURCE_FOOD_USED, n)` — the same accumulator as the cap:
   *  the write sets the number, and a unit trained or lost afterwards moves it by its own food
   *  from THERE. The write is not refused. A map that keeps a counter on the food bar depends on
   *  it — Test of Balance's whole wave difficulty is the players' food used, written by its own
   *  triggers (`current_wave × 2`, then +2 a wave) because its heroes cost none — and a unit
   *  that dies after such a write "will decrease its food from player", which a map then has
   *  to correct for (Ceday, hiveworkshop 252550). */
  setFoodUsed(player: number, value: number): void {
    this.foodUsedAdjust.delete(player);
    this.foodUsedAdjust.set(player, Math.floor(value) - this.foodFor(player).used);
  }

  /** `SetPlayerState(p, PLAYER_STATE_FOOD_CAP_CEILING, n)`. */
  setFoodCapCeiling(player: number, value: number): void {
    this.foodCapCeiling.set(player, Math.max(0, Math.floor(value)));
  }

  /** `GetPlayerState(p, PLAYER_STATE_FOOD_CAP_CEILING)` — this map's ceiling until a script
   *  says otherwise for this player. */
  foodCapCeilingOf(player: number): number {
    return this.foodCapCeiling.get(player) ?? this.defaultFoodCeiling;
  }

  /** The ceiling this MAP asks for (`war3mapMisc.txt` `[Misc] FoodCeiling`), or null for the
   *  engine's own 100. Applies to every player who has not been given one of their own. */
  setMapFoodCeiling(value: number | null): void {
    this.defaultFoodCeiling = value === null ? engineFoodCeiling() : Math.max(0, Math.floor(value));
  }

  /** What a script wrote over a player's food and hero tokens, for the page of a match whose rules
   *  are on a thread of their own (docs/rules-thread.md): the snapshots carry units, not these. */
  scriptLedgers(): Array<Array<[number, number]>> {
    return this.ledgers().map((m) => [...m]);
  }
  setScriptLedgers(told: Array<Array<[number, number]>>): void {
    this.ledgers().forEach((mine, i) => {
      mine.clear();
      for (const [player, n] of told[i]) mine.set(player, n);
    });
  }
  private ledgers(): Array<Map<number, number>> {
    return [this.foodCapAdjust, this.foodUsedAdjust, this.foodCapCeiling, this.heroTokens];
  }

  /** `pointbreak`: the players with no food limit (hasFood). The cap still reads what it is. */
  readonly noFoodLimit = new Set<number>();

  /** Is there supply for `need` more food? */
  hasFood(owner: number, need: number): boolean {
    if (need <= 0 || this.noFoodLimit.has(owner)) return true;
    const food = this.foodFor(owner);
    return food.used + need <= food.made;
  }

  /** Debug "add food" cheat — raise a player's supply cap. */
  addFoodBonus(player: number, amount: number): void {
    this.cheatFoodBonus.set(player, (this.cheatFoodBonus.get(player) ?? 0) + amount);
  }

  /** Has this player got a free hero to spend? True only where something granted a hero token —
   *  in practice the melee opening, since that is the only thing in the game that grants one. */
  hasFreeHero(player: number): boolean {
    return this.heroTokensFor(player) > 0;
  }

  /** Spend one token. */
  takeFreeHero(player: number): void {
    this.setHeroTokens(player, this.heroTokensFor(player) - 1);
  }

  /** Give it back (a cancelled hero train refunds the token along with the gold). */
  restoreFreeHero(player: number): void {
    this.setHeroTokens(player, this.heroTokensFor(player) + 1);
  }

  /** `GetPlayerState(p, PLAYER_STATE_RESOURCE_HERO_TOKENS)` — 0 unless something granted one. */
  heroTokensFor(player: number): number {
    return this.heroTokens.get(player) ?? 0;
  }

  /** `SetPlayerState(p, PLAYER_STATE_RESOURCE_HERO_TOKENS, n)`. A SET, like Blizzard.j's own
   *  calls — granting the melee token twice still leaves exactly one. Never negative. */
  setHeroTokens(player: number, value: number): void {
    this.heroTokens.set(player, Math.max(0, Math.floor(value)));
  }

  /**
   * The player's HERO ROSTER, by type: everything they field, have queued at their own altars
   * or at a neutral shop (a tavern) they are hiring from, and everything of theirs lying dead.
   *
   * A COUNT per type rather than a set of types, because "one of each" is not a law of the
   * engine — it is `SetPlayerTechMaxAllowed(p, <heroId>, 1)`, which only Blizzard.j's
   * `MeleeStartingHeroLimit` ever calls. A custom map runs none of it and may hire the same
   * hero over and over (issue #127), so the two limits are read off TechState where the script
   * put them and measured against these counts. See TechState.heroLimit.
   */
  heroCensus(player: number): Map<string, number> {
    const census = new Map<string, number>();
    const add = (typeId: string): void => void census.set(typeId, (census.get(typeId) ?? 0) + 1);
    for (const u of this.sim.units.values()) {
      // Under its NORMAL form (SimWorld.normalFormOf): a Demon Hunter in Metamorphosis is an
      // `Edmm` for 45 seconds, and counted as one the altar offered — and a computer bought —
      // a second Demon Hunter while the first was on the field in his demon body.
      // …and never an ILLUSION: a Blademaster's Mirror Image is the same TYPE as the hero it
      // copies and so read as a second hero — one image made the altar's next hero the THIRD and
      // asked for a Fortress at a Stronghold, two put a one-hero player at the three-hero cap.
      // The game's own word for it is in `IsUnitIllusion`: a copy is not a unit you own.
      if (u.owner === player && !u.isIllusion && this.registry.get(u.typeId)?.isHero) add(this.sim.normalFormOf(u));
      if (u.building && (u.owner === player || u.neutralPassive)) {
        for (const job of u.building.queue) {
          if (job.kind !== "unit" || !this.registry.get(job.unitId)?.isHero) continue;
          // A Tavern's queue belongs to NOBODY, so at a neutral shop the job's own `buyer`
          // is the only thing that says whose hero this is. Counting every shop job for
          // every player made the hero an enemy hired count against you — and struck it
          // off your own card while somebody else's gold was paying for it.
          if (u.neutralPassive && u.owner !== player && job.buyer !== player) continue;
          add(job.unitId);
        }
      }
    }
    // Finished but not yet born — see SimWorld.pendingTrained. A tavern hero is hired
    // INSTANTLY and so is never queued at all: without this, two clicks inside one tick both
    // find the hero unspoken for and the player ends up with two of her.
    for (const t of this.sim.pendingTrained()) {
      if (t.owner === player && this.registry.get(t.unitId)?.isHero) add(t.unitId);
    }
    // …and the DEAD. A hero lying on the altar roster is still yours and still one of your
    // three: WC3 offers you its revive button, never a second copy of it at full price. This
    // is what turns "train Archmage" back into "revive Archmage" on the card, and what stops
    // the hero cap being reset by dying.
    for (const f of this.sim.fallen.values()) if (f.owner === player) add(f.typeId);
    return census;
  }

  /** How many heroes this player fields, has queued, or has lying dead — the roster the
   *  'HERO' limit is measured against. */
  heroCount(player: number): number {
    let n = 0;
    for (const c of this.heroCensus(player).values()) n += c;
    return n;
  }

  /** Record a player-issued order on the sim as a generic order id, so
   *  `GetUnitCurrentOrder` and the order-event triggers see it. */
  notePlayerOrder(id: number, o: QueuedOrder): void {
    switch (o.kind) {
      case "move":
        this.sim.noteOrder(id, ORDER_IDS.move, "point", o.x, o.y, 0);
        break;
      case "attackmove":
        this.sim.noteOrder(id, ORDER_IDS.attack, "point", o.x, o.y, 0);
        break;
      case "attackground":
        this.sim.noteOrder(id, ORDER_IDS.attackground, "point", o.x, o.y, 0);
        break;
      case "patrol":
        this.sim.noteOrder(id, ORDER_IDS.patrol, "point", o.x, o.y, 0);
        break;
      // A build order's id IS the structure's rawcode, aimed at the site.
      case "buildnew":
        this.sim.noteOrder(id, rawcodeToInt(o.defId), "point", o.x, o.y, 0);
        break;
      case "attack":
        this.sim.noteOrder(id, ORDER_IDS.attack, "target", 0, 0, o.targetId);
        break;
      case "follow":
        this.sim.noteOrder(id, ORDER_IDS.smart, "target", 0, 0, o.targetId);
        break;
      case "hold":
        this.sim.noteOrder(id, ORDER_IDS.holdposition, "immediate", 0, 0, 0);
        break;
      case "stop":
        this.sim.noteOrder(id, ORDER_IDS.stop, "immediate", 0, 0, 0);
        break;
      // Gathering is `smart`, the right-click's order, aimed at the mine or the tree: the Gather
      // button's own `harvest` (852018) leaves through this same command and reads the same.
      // Never announced, a worker sent to a mine was an order no trigger heard: W3Champions'
      // worker count listens for exactly this, and never showed.
      case "harvest": {
        const mine = o.res === "gold" ? this.sim.mines.get(o.nodeId) : undefined;
        const tree = o.res === "lumber" ? this.sim.trees.get(o.nodeId) : undefined;
        if (mine) this.sim.noteOrder(id, ORDER_IDS.smart, "target", mine.x, mine.y, mineAsUnit(mine));
        else if (tree) this.sim.noteOrder(id, ORDER_IDS.smart, "target", tree.x, tree.y, 0, 0, tree.id);
        break;
      }
      case "attacktree": {
        const tree = this.sim.trees.get(o.treeId);
        if (tree) this.sim.noteOrder(id, ORDER_IDS.attack, "target", tree.x, tree.y, 0, 0, tree.id);
        break;
      }
      case "attackitem":
        this.sim.noteOrder(id, ORDER_IDS.attack, "target", 0, 0, 0, o.itemId);
        break;
      case "returnresources":
        // A right-click on a depot names it; the button names nothing.
        if (o.depotId) this.sim.noteOrder(id, ORDER_IDS.smart, "target", 0, 0, o.depotId);
        else this.sim.noteOrder(id, orderStringToId("returnresources"), "immediate", 0, 0, 0);
        break;
    }
  }

  /**
   * A cargo-hold order — a unit getting into a transport (or a burrow), or one getting out.
   * Null when `order` is not one of those, so the caller falls through to everything else.
   *
   * The strings are the game's own (NeutralAbilityFunc.txt: `Slo3`/`Sloa` Order=load,
   * `Sdro`/`Adro`/`Adri` Order=unload), plus **"board"**, which is the order the engine gives
   * the PASSENGER and which no ability row carries. Terror of the Tides' first chapter ends
   * its harbour cinematic with it:
   *
   *     call IssueTargetOrderBJ( udg_Illidan, "board", gg_unit_e000_0034 )
   *
   * and then sails the ship on `EVENT_UNIT_LOADED`. Unhandled, "board" fell through to the
   * generic target order, came out as *follow*, and Illidan walked circles round the boat
   * while the scene it belonged to never came.
   *
   * A "load" can be issued from either end and the direction is read off the units: the one
   * with the hold is the carrier. That is what the two ability rows mean — the Load button is
   * on the SHIP, aimed at a passenger — while a script that spells the same thing the other
   * way round (order the passenger to "load" the ship) still gets what it asked for.
   */
  private cargoOrder(unitId: number, order: string, targetId: number, kind: "immediate" | "point" | "target", x: number, y: number): boolean | null {
    if (order === "unload" || order === "unloadall") {
      // A TRANSPORT's "unload" is a point order (`Adro`/`Sdro`: "Unloads all carried units at
      // a target location") and a script that gives it one gets the sail-there-then-unload
      // the button does. An immediate one — and every burrow's — empties the hold here.
      const u = this.sim.units.get(unitId);
      if (u && kind === "point" && this.sim.isTransport(u)) return this.sim.issueUnloadAt(unitId, x, y);
      return this.sim.unloadBurrow(unitId);
    }
    if (order !== "board" && order !== "load") return null;
    const u = this.sim.units.get(unitId);
    const t = this.sim.units.get(targetId);
    if (!u || !t) return null;
    // "board" is always the passenger's; a "load" goes whichever way the holds point.
    const carrierIsUs = order === "load" && u.garrisonCap > 0 && t.garrisonCap === 0;
    return carrierIsUs ? this.sim.issueGarrison(targetId, unitId) : this.sim.issueGarrison(unitId, targetId);
  }

  /** A JASS order string that names one of the unit's ABILITIES (rather than a generic
   *  move/attack/stop): cast it, or flip its autocast. Null when it is not one. */
  castOrder(unitId: number, order: string, targetId: number, x: number, y: number): boolean | null {
    if (!order || ORDER_IDS[order] !== undefined) return null; // a generic order
    const u = this.sim.units.get(unitId);
    if (!u) return null;
    // LAST ADDED FIRST: "with two abilities of the same order on a unit, the one added last is
    // cast" (Hive "Game & Editor — Facts Megathread" fact 49, in the 108-fact numbering of
    // 2026-12-19, measured on Reforged 3.0.1).
    for (let i = u.abilities.length - 1; i >= 0; i--) {
      const ab = u.abilities[i];
      // GATHER is on a worker's ability list now (isHarvestCode — that is where its command
      // card button comes from), but it is not a CAST: its target is a resource node, which is
      // not a unit and is not something `issueCast` could ever be handed. Left in, a script's
      // `IssueTargetOrder(u, "harvest", …)` would be answered here with a refusal instead of
      // falling through to the generic handling below, where it has always gone.
      if (isHarvestCode(ab.code)) continue;
      const def = this.abilities.get(ab.id);
      if (!def) continue;
      // A FORM TOGGLE is one button answering two orders, and each of them names the form it
      // LEAVES the unit in: `ravenform` on a crow and `unravenform` on a druid are already
      // true and do nothing, where pressing the button would flip the unit the wrong way.
      // (`Unorder` was not matched at all before: a script could put a unit into its other
      // form and never get it out — Prologue01 lands the Prophet with "unravenform".)
      const form = def.unOrder && (def.order === order || def.unOrder === order) ? this.sim.formOf(unitId, ab.id) : null;
      if (form) {
        const want = def.order === order ? "alternate" : "normal";
        // …and is refused by a unit already in that form (tools/abilities-lab A 47, 113, 123).
        return form !== want && this.sim.issueCast(unitId, ab.id, targetId, x, y);
      }
      // A STANCE's pair and Immolation's name the state they leave the unit in the same way, and the
      // one it is already in is refused. A stance is no cast: it raises no spell event.
      const stance = isStance(def);
      if ((stance || ab.code === "AEim") && def.unOrder && (def.order === order || def.unOrder === order)) {
        const on = stance ? ab.autocastOn : switchesOff(u, ab.code);
        if (on === (def.order === order)) return false;
        return stance ? this.sim.toggleAutocast(unitId, ab.code) === !on : this.sim.issueCast(unitId, ab.id, targetId, x, y);
      }
      // By the row's ID, not its code: two Channels on one hero answer to two different orders.
      if (isArrowOrb(ab.code) && def.unOrder && !targetId && (def.order === order || def.unOrder === order)) {
        if (ab.autocastOn !== (def.order === order)) this.sim.toggleAutocast(unitId, ab.code);
        return true; // "flamingarrows" at nobody arms the arrows, "unflamingarrows" puts them away
      }
      if (def.order === order || castOrderAlias(def, order)) {
        if (ab.code === "Amfl" && flareLit(u)) return true; // "manaflareon", and it is on
        return this.sim.holdCastWhileStunned(unitId, ab.id, targetId, x, y) || this.sim.issueCast(unitId, ab.id, targetId, x, y);
      }
      // "manaflareoff" puts the flare out, and out it stays (Mana Shield's pair is below).
      if (ab.code === "Amfl" && def.unOrder === order) return flareLit(u) ? this.sim.issueCast(unitId, ab.id, targetId, x, y) : true;
      // "…on"/"…off" are the autocast toggles (Heal's "autocastoff"/"autocaston").
      if (def.orderOn === order || def.orderOff === order) {
        const want = def.orderOn === order;
        // Mana Shield's pair is its SHIELD's, not an autocast's: each order names the state it
        // leaves the unit in, as a form toggle's do above.
        if (ab.code === "ANms") return switchesOff(u, ab.code) === want ? true : this.sim.issueCast(unitId, ab.id, targetId, x, y);
        if (ab.autocastOn !== want) this.sim.toggleAutocast(unitId, ab.code);
        return true;
      }
    }
    return null; // no such ability on this unit — not an ability order we can serve
  }

  /** A player's CAST is an issued order like any other — the ability's own (`OrderId("blizzard")`),
   *  of the kind its targeting says. Scripts that veto or react to a cast before it happens
   *  listen for exactly this (`GetIssuedOrderId() == OrderId("defend")`). */
  private noteCastOrder(unitId: number, abilityId: string, targetId: number, x: number, y: number): void {
    const def = this.abilities.get(abilityId);
    if (!def?.order) return;
    const kind = def.target === "unit" && targetId ? "target" : def.target === "point" || (def.target === "unit" && !targetId) ? "point" : "immediate";
    this.sim.noteOrder(unitId, orderStringToId(def.order), kind, x, y, kind === "target" ? targetId : 0);
  }

  /** GetUnitCurrentOrder — the unit's active sim order as a generic order id (0 = none). */
  currentOrderId(unitId: number): number {
    const u = this.sim.units.get(unitId);
    if (!u) return 0;
    // A stunned or paused unit reports 851973, whatever it was doing (SPECIAL_ORDERS.stunned).
    if (u.stunned || u.paused) return SPECIAL_ORDERS.stunned;
    // …and one changing shape is under the order that began it until it is done: "burrow" for the
    // whole of a Crypt Fiend's 1.45 s (tools/abilities-lab I 1819).
    if (u.forming?.pc) {
      const def = this.abilities.get(u.forming.abil);
      return def ? orderStringToId((u.forming.back && def.unOrder) || def.order) : 0;
    }
    // A builder is under its build order from the click until the structure is done, not idle while
    // it hammers. Read off a script, not measured: The Phoenix Flames raises everything with dummy
    // Peasants and removes, every second, each one whose current order has no name.
    const raising = u.buildPending?.defId ?? (u.constructing ? this.sim.units.get(u.constructing)?.typeId : undefined);
    if (raising) return rawcodeToInt(raising);
    switch (u.order) {
      case "move":
      case "follow":
        return ORDER_IDS.move;
      case "attack":
        // A fight the unit picked up BY ITSELF is not an order, and reads 0 like the idling it
        // came out of. Wave maps are written on it: Test of Balance walks its whole enemy side
        // every 2 s and sends in whoever's current order is OrderId("") (`Trig_Order_Creeps_Obelisk`).
        // Answered "attack", an enemy that had stopped at the pillar and turned on it was skipped for
        // good. Read off that script, not measured.
        return u.attackOrdered ? ORDER_IDS.attack : 0;
      case "attackmove":
        return ORDER_IDS.attack;
      case "patrol":
        return ORDER_IDS.patrol;
      case "attackground":
        return ORDER_IDS.attackground;
      case "hold":
        // Hold Position is over as it is given: a unit holding reads 0, and never 851993 (the 1.30.4
        // client, every held unit of tools/items-lab and tools/abilities-lab).
        return 0;
      case "cast": {
        // A cast in progress reports the ABILITY's order — what `GetUnitCurrentOrder(u) ==
        // OrderId("blizzard")` and its literal twin (== 852089) ask, the standing test for "is
        // it still channelling".
        const def = u.pendingCast ? this.abilities.get(u.pendingCast.abilityId) : undefined;
        return def?.order ? orderStringToId(def.order) : 0;
      }
      default:
        return 0; // idle / harvest / repair / getitem / return → no generic id
    }
  }

  /**
   * Apply a player command. THE choke point (docs/multiplayer.md Phase C).
   *
   * Every player action arrives here, ownership is judged here, and only then does the sim
   * hear about it. That is what makes the set of things a client may ask for a closed,
   * inspectable list — and once commands go over the wire this is where a peer's command
   * lands, so a client that fakes a `unitId` it does not own is refused right here rather
   * than being trusted because it asked nicely.
   *
   * Returns whether the command took.
   */
  execute(player: number, cmd: Command): boolean {
    // The REPLAY recorder's tap (issue #158, game/replay.ts) — every command offered, judged or
    // not, BEFORE dispatch, which may write to the order it is handed. A refused command is an
    // input like any other: replayed, it is refused again, by the same rule, at the same step.
    const judged = this.onCommand?.(player, cmd);
    this.judging = true;
    let took: boolean;
    try {
      took = this.dispatch(player, cmd);
    } finally {
      this.judging = false;
    }
    // …and told how it was judged, so the recording can say which commands were REFUSED: what a
    // player wanted and could not have is as much a fact about how they play as what they got.
    judged?.(took);
    if (took) {
      // Shared control (issue #397): whose word each unit is now acting on. Its owner's clears
      // the mark and stamps the step its word was given in (`controlOf`'s tie rule); an
      // ally's leaves the mark its owner's ring is drawn dashed by.
      for (const id of this.subjectsOf(cmd)) {
        const u = this.sim.units.get(id);
        if (!u) continue;
        if (u.owner === player) {
          u.commandedBy = undefined;
          u.ownerCommandAt = this.sim.elapsed;
        } else {
          u.commandedBy = player;
        }
      }
      // A SELECTION is an action and not an input: it changes no world, so the drift detector's
      // "a command has been applied" stays where it was (see `applied`).
      if (cmd.c !== "select") this.appliedCount++;
      // The observer HUD's APM column (issue #168) — counted at the one door every seat's
      // actions pass through, so a person and a computer are measured by the same rule.
      this.actions.note(player, this.sim.elapsed);
    }
    return took;
  }

  /** Every command offered to `execute` — the replay recorder (game/replay.ts). Null when
   *  nothing records. */
  onCommand: ((player: number, cmd: Command) => ((took: boolean) => void) | undefined) | null = null;

  /** Every seat's accepted actions, for the observer HUD's APM column (game/apm.ts). */
  readonly actions = new ApmMeter();

  /**
   * How many commands this world has accepted.
   *
   * Not a statistic — the PRECONDITION of the drift detector (docs/multiplayer.md Phase F
   * item 5). A client's local sim is an uncorrected prediction that is fed only its OWN input,
   * so the moment any command has been applied to either world the two are no longer running
   * the same match and a difference between them says "different inputs", not "different
   * code". The count is what lets `MatchLink.compare` know that and stop guessing.
   */
  get applied(): number {
    return this.appliedCount;
  }
  private appliedCount = 0;

  private dispatch(player: number, cmd: Command): boolean {
    switch (cmd.c) {
      case "select":
        // Nothing to do but be counted (execute, `actions`). A selection is the client's own.
        return true;
      case "order":
        return this.applyOrder(player, cmd.unitId, cmd.order, cmd.queued, cmd.group === true);
      case "cast":
        if (!this.commands(player, cmd.unitId)) return false;
        // SHIFT-queued: through `applyOrder` with the rest of them, so a chained cast gets the
        // same off-field gate, the same trigger event and the same queue as a chained move.
        // Unqueued it still goes STRAIGHT to the sim, and deliberately: `issueOrder` clears the
        // unit's queue, and an immediate ability (Uproot, Avatar, Divine Shield) is not an order
        // at all — pressing one must not throw away what the unit was told to do next.
        if (cmd.queued) return this.applyOrder(player, cmd.unitId, { kind: "cast", code: cmd.code, targetId: cmd.targetId, x: cmd.x, y: cmd.y, itemId: cmd.itemId }, true);
        else {
          const before = this.sim.units.get(cmd.unitId)?.pendingCast;
          // A press during another spell's wind-up is KEPT for a person (SimWorld.keepCast). A
          // computer looks again in a moment and decides on what it sees then.
          const ok = this.sim.issueCast(cmd.unitId, cmd.code, cmd.targetId, cmd.x, cmd.y, false, cmd.itemId ?? 0, this.waits(player));
          if (ok) this.noteCastOrder(cmd.unitId, cmd.code, cmd.targetId, cmd.x, cmd.y);
          // An unqueued cast REPLACES what the unit was told to do next, exactly as an unqueued
          // move does — but only when it actually became the unit's order. That test is what
          // keeps an immediate ability out of it: Avatar and Uproot never touch `order`, and a
          // hero who buffs himself mid-route must not lose the rest of his route for it. A cast
          // that was already running is not this press's either: the same buff pressed in the
          // middle of a spell, or a spell kept for after it, leaves the queue as it is.
          const now = this.sim.units.get(cmd.unitId);
          if (ok && now?.order === "cast" && now.pendingCast !== before) this.sim.clearQueue(cmd.unitId);
          return ok;
        }
      case "garrison":
        // The one other right-click that re-tasks a worker, and it has no queued form — there
        // is no "board" among the `QueuedOrder` kinds for `applyOrder` to defer. So a peon
        // sealed into a structure it is raising simply refuses to climb out and man a burrow;
        // the caller falls through to an ordinary move, which does queue.
        if (this.sim.units.get(cmd.unitId)?.insideBuild) return false;
        return this.commands(player, cmd.unitId) && this.sim.issueGarrison(cmd.unitId, cmd.buildingId, true, this.waits(player));
      case "drink":
        // No ownership gate on the WELL: an ally's Moon Well is drinkable, exactly as an ally's
        // shop is shoppable. Who may drink from it is `issueDrink`'s own judgement — it checks
        // the battery, the alliance and the ability's own `targs1` (which says `organic`, so a
        // Mortar Team gets nothing from one).
        return this.commands(player, cmd.unitId)
          && ((this.waits(player) ? this.sim.keepOrder(cmd.unitId, { kind: "drink", wellId: cmd.wellId }) : null) ?? this.sim.issueDrink(cmd.unitId, cmd.wellId));
      case "getitem": {
        // A right-click on an item is `smart` aimed at it (GetOrderTargetItem).
        const ok = this.commands(player, cmd.unitId) && this.sim.issueGetItem(cmd.unitId, cmd.itemId, this.waits(player));
        if (ok) this.sim.noteOrder(cmd.unitId, ORDER_IDS.smart, "target", 0, 0, 0, cmd.itemId);
        return ok;
      }
      case "useitem": {
        if (cmd.queued) {
          // Named by its ENTITY, as a queued drop is: the pockets may be rearranged before its turn.
          const held = this.sim.units.get(cmd.unitId)?.inventory[cmd.slot];
          return !!held && this.applyOrder(player, cmd.unitId, { kind: "useitem", itemId: held.id, targetId: cmd.targetId, x: cmd.x, y: cmd.y, ...(cmd.itemId ? { itemTarget: cmd.itemId } : {}) }, true);
        }
        const ok = this.commands(player, cmd.unitId) && this.sim.useItem(cmd.unitId, cmd.slot, cmd.targetId, cmd.x, cmd.y, cmd.itemId ?? 0, false, this.waits(player));
        // Using an item is an ORDER, and it is the slot's: 852008–852013 (SPECIAL_ORDERS). A map
        // that wants to know an item is being used before its effect lands has only this to go
        // on — DotA compares GetIssuedOrderId against all six.
        if (ok && cmd.slot >= 0 && cmd.slot < 6) {
          this.sim.noteOrder(cmd.unitId, SPECIAL_ORDERS.itemUse0 + cmd.slot, cmd.targetId ? "target" : cmd.x || cmd.y ? "point" : "immediate", cmd.x, cmd.y, cmd.targetId);
        }
        return ok;
      }
      case "dropitem": {
        if (!this.commands(player, cmd.unitId)) return false;
        if (cmd.queued) {
          // Behind the unit's current order and every one queued before it (SimWorld's
          // `dropitem` QueuedOrder). The item is named by its ENTITY, so a drop queued from
          // slot 2 still drops that item if the slots are swapped before its turn.
          const held = this.sim.units.get(cmd.unitId)?.inventory[cmd.slot];
          if (!held) return false;
          return this.sim.queueOrder(cmd.unitId, { kind: "dropitem", slot: cmd.slot, itemId: held.id, x: cmd.x, y: cmd.y });
        }
        this.sim.dropItem(cmd.unitId, cmd.slot, cmd.x, cmd.y, this.waits(player));
        return true;
      }
      case "sellitem":
        return this.commands(player, cmd.unitId) && this.sim.issueSellItem(cmd.unitId, cmd.slot, cmd.shopId, this.waits(player));
      case "giveitem":
        // The GIVER must be the issuer's; the receiver need only be FRIENDLY — an ally's hero
        // takes an item dropped on it exactly as one of your own does (WC3), and the sim's
        // `issueGiveItem` is what refuses an enemy.
        return this.commands(player, cmd.unitId) && this.sim.issueGiveItem(cmd.unitId, cmd.slot, cmd.targetId, this.waits(player));
      case "shopbuyer":
        // The SHOP is deliberately not ownership-checked — a neutral Goblin Merchant belongs
        // to nobody, which is the entire point. What must be the issuer's is the unit it
        // nominates, and the buyer is recorded against the ISSUER, never against this machine.
        // Not ownership, but not nothing either: `setShopBuyer` refuses a shop that does not
        // serve the issuer at all (SimWorld.canUseShop), so no arrow is planted at an enemy's.
        return (cmd.unitId === 0 || this.commands(player, cmd.unitId))
          && this.sim.setShopBuyer(cmd.shopId, player, cmd.unitId);
      case "autocast":
        if (!this.commands(player, cmd.unitId)) return false;
        // Arming every autocast at once is the engine's AI and nobody else's (armAutocast): a
        // person's button keeps the one-at-a-time rule, so a client cannot ask for it.
        if (cmd.arm) return this.sim.computerPlayers.has(player) && this.sim.armAutocast(cmd.unitId, cmd.code);
        this.sim.toggleAutocast(cmd.unitId, cmd.code);
        return true;
      case "rally":
        // "Is it even a building that trains?" is a VALIDITY check, and so belongs to the
        // authority rather than to whichever caller happened to remember it — a client is
        // not trusted to only ever rally rally-capable buildings.
        if (!this.manages(player, cmd.unitId)) return false;
        if (!this.sim.units.get(cmd.unitId)?.building?.producesUnits && !this.sim.acceptsRally(cmd.unitId)) return false;
        return this.sim.setRally(cmd.unitId, cmd.x, cmd.y, cmd.kind, cmd.targetId, cmd.queued);
      case "swapitem":
        if (!this.commands(player, cmd.unitId)) return false;
        this.sim.swapItems(cmd.unitId, cmd.from, cmd.to);
        return true;
      case "learnskill":
        return this.commands(player, cmd.unitId) && this.sim.learnAbility(cmd.unitId, cmd.abilityId);
      case "build": {
        // Everything the renderer used to decide for itself, decided here instead: that the
        // worker is yours and is a worker, what the building costs, and whether you can
        // afford it. Placement validity stays client-side for now — it needs the footprint
        // grid the renderer owns (docs/multiplayer.md).
        // A worker is raised a building with by its owner, or under FULL shared control
        // (issue #397) — and it is the OWNER's building, on the owner's tech and paid out of
        // the owner's bank: an ally running a leaver's base spends the leaver's gold, never
        // its own. Plain shared control moves the worker but cannot build with it.
        if (!this.manages(player, cmd.unitId)) return false;
        const worker = this.sim.units.get(cmd.unitId);
        if (!worker?.worker) return false;
        const payer = worker.owner;
        const def = this.registry.get(cmd.defId);
        if (!def) return false;
        // "Does this worker even build that, and is it unlocked yet?" — the two gates
        // `train`/`research`/`upgradebuilding` already had and this one didn't, so a
        // Barracks could be raised with no Great Hall behind it (issue #98). The card
        // greys those buttons, but a card is not a check: it doesn't come over the
        // wire, and until now nothing downstream asked.
        if (!this.tech.builds(worker.typeId).includes(cmd.defId)) return false;
        if (!this.sim.canMake(payer, cmd.defId, 0)) return false;
        // …and not against a gold mine's mouth: a hall inside `HALL_MINE_DISTANCE` is refused
        // HERE, so a computer founds one no nearer than a player's click can (the ghost's red
        // grid and [Errors] `Tooclosetomine` are the same test, asked of the cursor). The
        // ground itself is not re-asked on this side — the footprint lives with the renderer.
        if (this.sim.tooCloseToMine(cmd.defId, cmd.x, cmd.y)) return false;
        // …and a Haunted Gold Mine only on a mine nobody ELSE has claimed (an ally's hall beside
        // it, or anybody's workers in it — SimWorld.mineClaimedByOther). Refused before the gold
        // leaves, so the click costs nothing — but only for a claim the payer KNOWS of. One in
        // the fog is found by the Acolyte at the mine (SimWorld.knownTo).
        if (this.sim.hauntsMines(cmd.defId) && !this.sim.hauntTarget(cmd.defId, cmd.x, cmd.y, payer, payer)) return false;
        // Every placement is paid for at the click — the SHIFT-queued ones included. WC3 never
        // lets you put a structure down you cannot afford, and a queue is no exception: each
        // silhouette a shift-click lays down takes its price out of the stash the moment it
        // appears, so a fourth tower the stash cannot cover is refused ("Not enough gold.")
        // rather than queued on the hope of gold to come. The queue is a list of buildings
        // already BOUGHT, which is what makes clearing it a refund — a move, a Stop, the
        // worker's death: every building in it whose construction has not started comes back
        // in full (SimWorld.clearQueue / refundPendingBuild / dropBlockedBuilds).
        const stash = this.sim.stashOf(payer);
        if (stash.gold < def.goldCost || stash.lumber < def.lumberCost) return false;
        // A BUILDING with a `Builds` list of its own takes the order and can never walk to the
        // site, so nothing is bought: the order is the whole of it, and the map's script raises
        // the structure from there (The Phoenix Flames' Supply Base, whose trigger hands the same
        // order to a dummy Peasant — which pays). Charged here too, the dummy could not afford it.
        if (worker.building) {
          if (worker.building.constructionLeft > 0) return false;
          this.notePlayerOrder(cmd.unitId, { kind: "buildnew", defId: cmd.defId, x: cmd.x, y: cmd.y, gold: 0, lumber: 0, paid: false });
          return true;
        }
        stash.gold -= def.goldCost;
        stash.lumber -= def.lumberCost;
        // The cost rides on the order so the sim can refund it if the build is abandoned — but
        // it is OUR figure now, not one the caller handed us. An order the unit does not take
        // (off the field, a full queue, a cast wind-up) never reached the sim, so the price
        // goes straight back.
        const taken = this.applyOrder(player, cmd.unitId, {
          kind: "buildnew", defId: cmd.defId, x: cmd.x, y: cmd.y,
          gold: def.goldCost, lumber: def.lumberCost, paid: true,
        }, cmd.queued);
        if (!taken) {
          stash.gold += def.goldCost;
          stash.lumber += def.lumberCost;
        }
        return taken;
      }
      case "repair": {
        // Everything the old call site checked CLIENT-side is re-checked here, because none of
        // it survives a trip over the wire: that it is your worker, and that the target is
        // finished and actually damaged.
        //
        // The TARGET need not be yours: Repair's rows are `mechanical,friend,nonancient,…` and
        // `friend` is an ally's too ("Renews … allied buildings", Renew's Ubertip), and it need
        // not be a building — a Siege Engine or a Glaive Thrower is "a mechanical unit", which
        // is what [Errors] `Targetrepair` names beside "a building" (issue #382). Requiring
        // both here refused every one of those before the data was asked.
        if (!this.commands(player, cmd.unitId)) return false;
        if (!this.sim.units.get(cmd.unitId)?.worker) return false;
        const target = this.sim.units.get(cmd.buildingId);
        if (!target || target.hp <= 0 || target.hp >= target.maxHp) return false;
        if (target.building && target.building.constructionLeft > 0) return false;
        // …and that this worker's own repair ability allows that target: kind (a building or a
        // mechanical unit), allegiance, and `nonancient`. The four races' repair rows differ in
        // exactly one thing and this is it: every one of them lists `nonancient` except the
        // night elf's Renew, so a Wisp may mend an Ancient of War and an allied Peasant may
        // not. See SimWorld.repairRefusal.
        if (this.sim.repairRefusal(cmd.unitId, cmd.buildingId) !== null) return false;
        // The rates come from the sim, which derives them from the target's own repair basis
        // (`goldRep`/`lumberRep`/`reptm`) and the worker's repair ABILITY (`Arep` DataA/DataB)
        // — see SimWorld.repairRates. They used to be computed here from the BUILD cost and
        // time with the two ratios written out as literals, and Renew's autocast carried a
        // second, differently-wrong copy of the same arithmetic.
        const rates = this.sim.repairRates(cmd.unitId, cmd.buildingId);
        if (!rates) return false;
        return this.applyOrder(player, cmd.unitId, {
          kind: "repair",
          buildingId: cmd.buildingId,
          hpPerSec: rates.hpPerSec,
          goldPerHp: rates.goldPerHp,
          lumberPerHp: rates.lumberPerHp,
        }, cmd.queued);
      }
      case "train": {
        const b = this.sim.units.get(cmd.buildingId);
        // …or a SHOP that is a unit rather than a building (SimWorld.enqueueTrain): it trains
        // nothing, so only a sale can reach it — `isSold` below refuses anything else.
        if (!b || b.hp <= 0 || (!b.building && !this.sim.isShopUnit(cmd.buildingId))) return false;
        // A building still going up produces nothing — the same guard `revive` makes, and for
        // the same reason. It has always been reachable over the wire, and it became reachable
        // from the card the moment a train click started going to the WHOLE selected sub-group
        // (MapViewerScene.trainUnit): a finished Barracks and a half-built one group together.
        if ((b.building?.constructionLeft ?? 0) > 0) return false;
        // A SHOP is deliberately exempt from ownership — a Tavern is Neutral Passive, so
        // nobody owns the building you hire your first hero from. Anything else must be
        // yours. (Same carve-out the command card makes for a foreign shop.) The exemption
        // is "a shop that serves YOU", never "a shop": an enemy's counter hires nobody, and
        // this is the door a forged command would come through (SimWorld.canUseShop).
        // Its owner, or an ally under FULL shared control (issue #397) — who trains in the OWNER'S
        // name, on the owner's tech, food and bank; anyone else only at a shop that serves them.
        const managed = this.manages(player, cmd.buildingId);
        if (!managed && !this.sim.canUseShop(cmd.buildingId, player)) return false;
        const payer = managed ? b.owner : player;
        const def = this.registry.get(cmd.unitId);
        if (!def) return false;
        // "Does this building even train that?" — never checked before, because the card
        // only ever offered what the building trains. The card does not come over the wire.
        // SOLD = on its `Sellunits` list, or on its shelf because a script stocked it there
        // (AddUnitToStock — SimWorld.stockedUnits), which no object-data list records.
        const isSold = this.tech.get(b.typeId).sellunits.includes(cmd.unitId) || this.sim.shopStockInfo(cmd.buildingId, cmd.unitId)?.kind === "unit";
        if (!isSold && (!b.building || !this.tech.trains(b.typeId).includes(cmd.unitId))) return false;
        if (this.sim.queueFull(cmd.buildingId)) return false; // 7-deep — before charging
        // WC3's hero rules — BOTH of which are tech caps a script sets, not engine law
        // (issue #127). Blizzard.j's MeleeStartingHeroLimit is the only thing in the game that
        // sets them: 'HERO' → 3 across altars + tavern, and each stock hero → 1 of its type. A
        // custom map runs none of it, so on WTii's Unit Tester the same hero may be hired again
        // and again — which is the map's whole point.
        let heroCount = 0;
        if (def.isHero) {
          const census = this.heroCensus(payer);
          for (const n of census.values()) heroCount += n;
          if (this.typeCapReached(payer, cmd.unitId, census)) return false;
          const rosterLimit = this.sim.tech?.heroLimit(payer) ?? -1;
          if (rosterLimit >= 0 && heroCount >= rosterLimit) return false;
        }
        // Tech gate. A hero indexes the requirement tier by how many HEROES the player has,
        // not how many of this hero — see the trainTier note in mapViewer. A unit the shop SELLS
        // skips the prerequisites unless it is a hero (SimWorld.soldUnitNeedsTech), but still
        // honours a hard `SetPlayerTechMaxAllowed(…, 0)`: a script that withdraws a unit type has
        // withdrawn it from shelves too.
        const owned = def.isHero ? heroCount : this.countOwned(payer, cmd.unitId);
        // …and the same cap on anything that is NOT a hero (`typeCapReached`): a unit type the
        // script allows N of is refused at N, counting the ones still in a queue.
        if (!def.isHero && this.typeCapReached(payer, cmd.unitId)) return false;
        if (isSold && !this.sim.soldUnitNeedsTech(cmd.unitId)) {
          if (this.sim.tech && this.sim.tech.maxAllowed(payer, cmd.unitId) === 0) return false;
        } else if (!this.sim.canMake(payer, cmd.unitId, owned)) return false;
        // The melee free FIRST hero: gold- and lumber-free, food still counts. This record
        // lives here and not on the client precisely because it is worth 425 gold.
        const freeHero = def.isHero && this.hasFreeHero(payer);
        const gold = freeHero ? 0 : def.goldCost;
        const lumber = freeHero ? 0 : def.lumberCost;
        const stash = this.sim.stashOf(payer);
        if (stash.gold < gold || stash.lumber < lumber) return false;
        // No room in the supply and NOTHING ELSE IN THE QUEUE: the click is refused ("Not
        // enough food" — the race's own `Nofood` line and voice, MapViewerScene.trainRefusal)
        // and nothing is queued. The test is against what the player is eating NOW, which is
        // what the HUD's supply readout shows.
        //
        // Behind a job that is already there, the unit is queued whatever the supply says: food
        // is TAKEN when a job reaches the head (SimWorld.payJobFood), so a job lined up behind
        // another costs nothing yet, and a Farm may well be up by its turn. If it is not, the
        // job stands at the head with its bar at 0 and the player is told then (SimWorld.
        // foodStalls). A HIRE has no later turn at all (SHOP_HIRE_TIME = 0), so for it this is
        // the only test there is, queue or no queue.
        if (isSold || !b.building?.queue.length) {
          if (!this.hasFood(payer, def.foodUsed)) return false;
        }
        // A unit the building SELLS comes off its shelf, and hiring is loud — purchaseUnit
        // both depletes the stock and shouts to the creeps. It can still refuse (sold out,
        // requirements), so it runs before anything is charged.
        if (isSold && this.sim.purchaseUnit(cmd.buildingId, cmd.unitId, payer) !== "ok") return false;
        stash.gold -= gold;
        stash.lumber -= lumber;
        if (freeHero) this.takeFreeHero(payer);
        // A purchase is instant; only real PRODUCTION takes the unit's build time (altar heroes
        // ~55s). Derived here — the client used to send it.
        const hireTime = isSold ? SHOP_HIRE_TIME : def.buildTime || 15;
        // Tagged with its BUYER: a Tavern belongs to nobody, so countOwned (which picks the
        // requirement tier) has no other way to tell whose queued hero this is.
        return this.sim.enqueueTrain(cmd.buildingId, cmd.unitId, hireTime, freeHero, payer);
      }
      case "revive": {
        // Ownership, or a SHOP you may trade at — a Tavern is Neutral Passive and nobody owns
        // the building your hero wakes up in, exactly as nobody owns the one you hired her
        // from. Same carve-out, same reason (see `train`).
        const b = this.sim.units.get(cmd.buildingId);
        if (!b?.building || b.hp <= 0) return false;
        const tavern = this.sim.isShopUnit(cmd.buildingId);
        // …and a shop you may TRADE at, never merely a shop: no hero of yours wakes up in
        // the enemy's Tavern (see `train`, same carve-out).
        // Its owner, or an ally under FULL shared control (issue #397) — who trains in the OWNER'S
        // name, on the owner's tech, food and bank; anyone else only at a shop that serves them.
        const managed = this.manages(player, cmd.buildingId);
        if (!managed && !this.sim.canUseShop(cmd.buildingId, player)) return false;
        const payer = managed ? b.owner : player;
        if (b.building.constructionLeft > 0) return false; // a half-built altar revives nothing
        const t = this.tech.get(b.typeId);
        const f = this.sim.fallen.get(cmd.heroId);
        if (!f || f.owner !== payer) return false; // not yours, or not dead
        if (f.revivingAt) return false; // already on its way back — two altars must not both pay
        // Still lying there. A hero is on the roster from the instant it falls — you can see
        // whom you lost at once — but nothing may bring it back until its body has played out
        // its death, dissipated and faded (issue #126). The card greys the button for the same
        // reason; this is the half a hotkey, a script or a computer player cannot skip.
        if (f.bodyLeft > 0) return false;
        // WHICH heroes this building may bring back. `Reviveat` is the per-hero column that
        // would say so outright and every stock hero leaves it empty, so the engine's default
        // is the rule, and it is two rules:
        //
        //   · an ALTAR (`Revive=1`) takes ANY fallen hero of yours — its own race's and the
        //     ones you hired from a Tavern alike. It used to be "only the heroes it TRAINS",
        //     which left a dead Firelord with nowhere to come back but the Tavern (reported
        //     by a tester against the real client: a Tavern hero revives at your Altar). The
        //     roster it reads is the one global `SimWorld.fallen`, never a per-altar list.
        //   · a TAVERN takes anything of yours. The classic manual is explicit that this is
        //     not limited to its own shelf: "you can also use it to instantly revive your
        //     Heroes (neutral and race specific ones)".
        //
        // …and "a Tavern" is not "a shop that sells units". A Mercenary Camp, a Goblin
        // Laboratory and a Shipyard are all `Sellunits` shops, and none of them wakes a hero:
        // the Tavern does it with an ABILITY, `Aawa` "Revive Hero Instantly"
        // (CommonAbilityStrings), which `ntav` carries (`Ane2,Avul,Aawa`) and every Mercenary
        // Camp does not (`Ane2,Avul`, Units\UnitAbilities.slk). See SimWorld.revivesInstantly.
        if (!(tavern ? this.sim.revivesInstantly(cmd.buildingId) : t.revive)) return false;
        if (this.sim.queueFull(cmd.buildingId)) return false; // before charging
        const def = this.registry.get(f.typeId);
        if (!def) return false;
        // Everything below is DERIVED, never sent: which ladder (altar or tavern), and the
        // gold/lumber/seconds that ladder puts on a hero of this level. See heroReviveCost.
        const mode: ReviveMode = tavern ? "tavern" : "altar";
        const cost = heroReviveCost(mode, def.goldCost, def.lumberCost, def.buildTime || 1, f.level);
        const stash = this.sim.stashOf(payer);
        if (stash.gold < cost.gold || stash.lumber < cost.lumber) return false;
        // A hero costs food again on the way back — it stopped costing any the moment it died.
        // Same rule as training: refused while the supply has no room for it and the queue is
        // empty, queued behind another job regardless, and the food itself taken when the job
        // reaches the head of the altar's queue (SimWorld.payJobFood).
        if (b.building.queue.length === 0) {
          if (!this.hasFood(payer, def.foodUsed)) return false;
        }
        stash.gold -= cost.gold;
        stash.lumber -= cost.lumber;
        return this.sim.enqueueRevive(cmd.buildingId, cmd.heroId, cost.time, tavern ? payer : undefined);
      }
      case "research": {
        // Ownership was never checked at this call site at all — the command card was, in
        // effect, the check, because you are only ever shown your own building's card.
        if (!this.manages(player, cmd.buildingId)) return false;
        const payer = this.sim.units.get(cmd.buildingId)!.owner; // the owner's bank, under full shared control too (#397)
        const b = this.sim.units.get(cmd.buildingId);
        if (!b?.building || b.hp <= 0) return false;
        if (b.building.constructionLeft > 0) return false; // a half-built Blacksmith researches nothing
        const state = this.sim.tech;
        const d = this.upgrades.get(cmd.upgradeId);
        if (!d || !state) return false;
        // Does this building even research that? Same gap as `train` had.
        if (!this.tech.researches(b.typeId).includes(cmd.upgradeId)) return false;
        // An upgrade is the PLAYER's, not the building's, so only one rank of a given one may
        // be in research at a time, ANYWHERE of theirs — a second Barracks does not get its
        // own Defend, and a Blacksmith does not queue Steel behind Iron: the game takes the
        // button off the card until the running rank lands (pushResearchButtons). This is
        // the gate behind it, and it is the one that matters: a command comes over the wire
        // with no card in front of it.
        if (this.sim.playerResearching(payer).has(cmd.upgradeId)) return false;
        if (this.sim.queueFull(cmd.buildingId)) return false; // before charging
        // The LEVEL is derived, not sent: an upgrade's price climbs with its level, so a
        // client naming its own level would buy level 3 at level 1's price. It is one past
        // whatever the player already has — nothing is ever queued ahead of it (above).
        const have = state.researchLevel(payer, cmd.upgradeId);
        const next = have + 1;
        if (next > d.maxLevel) return false;
        // …nor past the level the MAP stops this player at (TechState.researchCap).
        const cap = state.researchCap(payer, cmd.upgradeId);
        if (cap >= 0 && next > cap) return false;
        if (!state.meets(payer, cmd.upgradeId, next - 1)) return false;
        const cost = this.upgrades.cost(cmd.upgradeId, next);
        const stash = this.sim.stashOf(payer);
        if (stash.gold < cost.gold || stash.lumber < cost.lumber) return false;
        stash.gold -= cost.gold;
        stash.lumber -= cost.lumber;
        return this.sim.enqueueResearch(cmd.buildingId, cmd.upgradeId, next, cost.time || 1);
      }
      case "upgradebuilding": {
        if (!this.manages(player, cmd.buildingId)) return false;
        const payer = this.sim.units.get(cmd.buildingId)!.owner; // the owner's bank, under full shared control too (#397)
        const b = this.sim.units.get(cmd.buildingId);
        if (!b?.building || b.hp <= 0) return false;
        const to = this.registry.get(cmd.toTypeId);
        if (!to) return false;
        if (!this.tech.upgradesTo(b.typeId).includes(cmd.toTypeId)) return false;
        if (this.sim.queueFull(cmd.buildingId)) return false; // before charging
        // Not merely hidden on the card: without this a second click pays for the Keep twice.
        if (this.sim.isUpgrading(cmd.buildingId)) return false;
        if (!this.sim.canMake(payer, cmd.toTypeId, 0)) return false;
        // A tier upgrade costs the DIFFERENCE between the two buildings, not the full price
        // of the new one (WC3): a Stronghold (700/375) over a Great Hall (385/185) is
        // 315/190. Both halves of that subtraction are read here, from the registry.
        const from = this.registry.get(b.typeId);
        // (or, on a custom map's tables, the row as written — upgradeCost knows which).
        const { gold, lumber } = upgradeCost(from, to);
        const stash = this.sim.stashOf(payer);
        if (stash.gold < gold || stash.lumber < lumber) return false;
        stash.gold -= gold;
        stash.lumber -= lumber;
        return this.sim.enqueueUpgrade(cmd.buildingId, cmd.toTypeId, to.buildTime || 1);
      }
      case "cancelbuild": {
        if (!this.manages(player, cmd.buildingId)) return false;
        const payer = this.sim.units.get(cmd.buildingId)!.owner; // the owner's bank, under full shared control too (#397)
        const b = this.sim.units.get(cmd.buildingId);
        // Only an UNFINISHED building can be cancelled — a finished one is demolished, which
        // is not this command and pays nothing back.
        if (!b?.building || b.building.constructionLeft <= 0) return false;
        // The typeId comes off the sim unit, never off the caller. It used to ride along in
        // the call from the renderer's own selection, so cancelling a Farm while naming a
        // Castle would have refunded a Castle.
        //
        // Refund = (3/4 × Cost) × (1 − dmg%) (r/WC3 9y8939): `ConstructionRefundRate` of the
        // whole price, less the share of the building's life the enemy has already knocked off
        // it — so pulling a site that is about to fall does not hand its price back. Only
        // CANCELLING pays: a site DESTROYED under construction pays nothing at all, which is
        // why nothing on the death path refunds one (SimWorld.kill). A finished building being
        // repaired is not under construction and cannot be cancelled (the gate above).
        const def = this.registry.get(b.typeId);
        if (def) {
          const stash = this.sim.stashOf(payer);
          const rate = gameNum("ConstructionRefundRate") * (1 - this.sim.constructionDamageFrac(b.id));
          stash.gold += Math.round(def.goldCost * rate);
          stash.lumber += Math.round(def.lumberCost * rate);
        }
        return this.sim.cancelBuilding(cmd.buildingId); // frees its footprint's cells too
      }
      case "canceltrain": {
        const b = this.sim.units.get(cmd.buildingId);
        if (!b?.building) return false;
        // Both ends. Normally the building must be yours — but a hero you are hiring at a
        // Tavern sits in a queue owned by nobody, so a job's own `buyer` also entitles you to
        // cancel it. Checked against the job that is actually there, before removing it.
        const slot = cmd.index < 0 ? b.building.queue[b.building.queue.length - 1] : b.building.queue[cmd.index];
        if (!slot) return false;
        const owns = this.manages(player, cmd.buildingId)
          || ((slot.kind === "unit" || slot.kind === "revive") && slot.buyer === player);
        if (!owns) return false;
        const job = cmd.index < 0
          ? this.sim.cancelLastTrain(cmd.buildingId)
          : this.sim.cancelTrainAt(cmd.buildingId, cmd.index);
        if (!job) return false;
        // Refund the job the SIM removed, at the rate its own kind carries in MiscGame.txt:
        // training and research come back in full (Train/ResearchRefundRate = 1.0), a
        // structure upgrade only 75% (UpgradeRefundRate) — the same haircut as cancelling a
        // building mid-construction — and a revival in full (ReviveRefundRate = 1.0), off the
        // same ladder that charged it: `dropJob` only cleared its `revivingAt`, so its level is
        // still there to price. The price is what was CHARGED (`jobCost`) — an upgrade's
        // difference, never the new building's whole cost. Paid to the canceller: the owner
        // check above already made them the building's owner or the job's buyer.
        const rate = job.kind === "research" ? gameNum("ResearchRefundRate")
          : job.kind === "revive" ? gameNum("ReviveRefundRate")
          : job.kind === "upgrade" ? gameNum("UpgradeRefundRate")
          : gameNum("TrainRefundRate");
        this.refundJob(b, job, rate);
        return true;
      }
      case "battlestations":
        // The sim gathers peons belonging to the BURROW's owner, so without this an enemy
        // could have marched your workers off their gold and into your own burrow.
        return this.manages(player, cmd.buildingId) && this.sim.battleStations(cmd.buildingId);
      case "standdown":
        // …and this is the one caller that means "back to work": the button says so
        // (see SimWorld.unloadBurrow). Every internal unload leaves its passengers standing.
        return this.manages(player, cmd.buildingId) && this.sim.unloadBurrow(cmd.buildingId, true);
      case "load":
        // Both ends gated: the transport is the one being ordered, and the passenger is
        // ordered too (it walks to meet it) — an ally's Footman is not yours to send anywhere,
        // however friendly the hold's `targs` call it.
        //
        // All three are ORDERS a map's triggers hear, under the engine's own numbers: 852046
        // "load" and 852047 "unload" aimed at the passenger, 852048 "unloadall" at the point
        // (UI\TriggerData.txt: UnitOrderUnload is a unit-target order, UnitOrderUnloadAll a
        // point one). Risk Europe remembers the ship's load and unload targets from them.
        if (!this.commands(player, cmd.transportId) || !this.commands(player, cmd.unitId) || !this.sim.issueLoad(cmd.transportId, cmd.unitId, this.waits(player))) return false;
        this.sim.noteOrder(cmd.transportId, orderStringToId("load"), "target", 0, 0, cmd.unitId);
        return true;
      case "unloadone":
        if (!this.commands(player, cmd.buildingId) || !this.sim.issueUnloadOne(cmd.buildingId, cmd.unitId)) return false;
        this.sim.noteOrder(cmd.buildingId, orderStringToId("unload"), "target", 0, 0, cmd.unitId);
        return true;
      case "unloadat":
        if (!this.commands(player, cmd.unitId) || !this.sim.issueUnloadAt(cmd.unitId, cmd.x, cmd.y)) return false;
        this.sim.noteOrder(cmd.unitId, orderStringToId("unloadall"), "point", cmd.x, cmd.y, 0);
        return true;
      case "buyitem": {
        // No ownership gate ON PURPOSE — a Goblin Merchant is Neutral Passive and an ally's
        // Vault is shoppable (Aall). Who may buy is `purchaseItem`'s own judgement: it checks
        // that the shop serves this player at all (canUseShop — an ENEMY's does not), its
        // tech gate, the shelf, the patron's range and that the patron is the BUYER's unit —
        // and the patron is nominated here, by the same `shopBuyer` rule the card's overhead
        // arrow uses, never named by the wire.
        const buyer = this.sim.shopBuyer(cmd.shopId, player);
        if (!buyer) return false;
        return this.sim.purchaseItem(cmd.shopId, buyer.id, cmd.itemId, player) === "ok";
      }
      case "neutralcast":
        // No ownership gate, for the reason `buyitem` has none: the Goblin Laboratory is
        // Neutral Passive. neutralCast judges who it serves, the patron at its door and the bill.
        return this.sim.neutralCast(cmd.shopId, player, cmd.abilityId, cmd.x, cmd.y);
    }
  }


  /** Does what this player orders wait for a cast in progress (SimWorld.keepOrder, keepCast)? A
   *  person's does. A computer looks again in a moment and decides on what it sees then. */
  private waits(player: number): boolean {
    return !this.sim.computerPlayers.has(player);
  }

  /**
   * Route an order to a unit: either append it to the unit's shift-queue, or execute it
   * immediately (replacing its current order + queue). Silently ignores units the local
   * player doesn't own.
   *
   * **Call `execute({ c: "order", … })`, never this.** It is the implementation of one
   * `Command` member, not a second way in — reaching it directly is how move/attack/harvest
   * (i.e. nearly every order in the game) would end up never becoming a `Command` and so
   * never crossing the wire. That is exactly what happened between the first Phase C pass and
   * the audit that caught it: closing the direct *sim* calls is only half of it, because
   * `order()` is itself a door.
   */
  private applyOrder(player: number, id: number, o: QueuedOrder, queued: boolean, group = false): boolean {
    if (!this.commands(player, id)) return false;
    // No UI can address an OFF-FIELD unit — a worker inside a mine, a garrisoned peon, a
    // devoured sheep — because it is not in the selection to be named: the game drops it the
    // moment it leaves the field. But a LAN client's deselect is one payload-interval STALE
    // (it fires when the snapshot lands, not when the sim swallowed the unit), so a client's
    // selection CAN still name one for a beat. Refused here, same door as a forged unitId:
    // mid-mine state is not order-shaped — a re-targeted `resId` made the emerge branch clear
    // the WRONG mine's one-worker `busy` latch, and every later peon parked at the wedged
    // mine's entrance forever (the "stuck outside the gold mine" playtest).
    //
    // A peon inside the structure it is RAISING is the one exception, and the reason the test
    // cannot simply be `isOffField`: that peon deliberately stays selected, so an order naming
    // it is the player's live intent rather than a stale client's echo.
    const u = this.sim.units.get(id);
    if (!u || (isOffField(u) && !u.insideBuild)) return false;
    // A half-built structure of another race is refused before anything is dropped for it.
    if (o.kind === "buildresume" && !this.sim.mayWorkOn(id, o.buildingId)) return false;
    this.notePlayerOrder(id, o); // fire EVENT_..._ISSUED_ORDER for the trigger engine
    // …but it takes those orders WITHOUT leaving the job. Every order for a peon in the wall
    // goes into its queue, shift or no shift — an unqueued one REPLACING the queue, exactly as
    // an unqueued order replaces it everywhere else. Run immediately, a plain right-click would
    // reach `issueMove`, which detaches the builder: the peon would pop out of a half-built
    // burrow and walk off, which is not what "go there" means while it is building. Nothing
    // but the build ending — or being cancelled — puts it back on the field.
    if (u.insideBuild) {
      if (!queued) this.sim.clearQueue(id);
      // Stop is "forget the queue", and in there that is all of it: there is no current order
      // to abort, and a stop left sitting in the queue would only run as a no-op on emerge.
      // (A SHIFT-queued one takes its place behind the orders already there.)
      return (o.kind === "stop" && !queued) || this.sim.queueOrder(id, o);
    }
    if (queued) return this.sim.queueOrder(id, o);
    // An order to a unit in the middle of a cast waits until the spell has gone off.
    const kept = this.waits(player) ? this.sim.keepOrder(id, o) : null;
    if (kept !== null) return kept;
    // A GROUP order does not break a channel: the Archmage raining Blizzard among the Footmen it
    // moves keeps raining, and takes the order when the channel ends. Selected alone (or with
    // only other channellers) the order is meant for him and interrupts as it always has.
    if (group && this.sim.holdsChannel(id)) {
      this.sim.deferPastChannel(id, o);
      return true;
    }
    return this.sim.issueOrder(id, o, this.sim.computerPlayers.has(player));
  }
}
