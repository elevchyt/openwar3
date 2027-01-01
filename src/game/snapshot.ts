import { ArmorType, type AttackType } from "../data/enums";
import type { AbilityWrite } from "../data/abilities";
import { isOffField, type SimSpellEffect, type SimUnit, type SimMine, type SimItem, type BuildJob, type SimBuff, type RallyPoint, type RallyLeg, type SimAbility, type HeldItem, type SimProjectile, type SimCorpse, type SimLightning, type CombatText, type FallenHero, type WireNotices, type AttackReveal, type DeathReveal, type ItemReveal, type SpellFieldView, type TeleportView, type HeldAbilityState, type ShopStock } from "../sim/world";

/** The owner and team a Neutral Passive unit carries — RtsController's own pair, for the
 *  Mechanical Critter an enemy is sent as one (see `snapshotFor`). */
const NEUTRAL_PASSIVE_OWNER = -1;
const NEUTRAL_PASSIVE_TEAM = -2;

/**
 * What one client is TOLD about the world (docs/multiplayer.md Phase E item 5).
 *
 * A client that does not simulate still has to draw a frame, fill the selection panel and
 * light the right command-card button. This module is the answer to "what exactly does that
 * take", and it is a SUBSET rather than a serialisation of `SimUnit`: the struct carries ~150
 * fields and the client half reads about 60 of them. The rest — every pathing scratch value,
 * every stuck/stall timer, every `base*` baseline `recomputeStats` derives from — is how the
 * sim reaches its answers, not the answers, and putting it on the wire would ship a client the
 * means to second-guess the authority.
 *
 * The field set was not guessed. It was read off the consumers (`rts.ts`'s entry sync,
 * `infoFor` and the health bars, `mapViewer.ts`'s command card and effects, `minimapView.ts`,
 * `viewpoint.ts`), which is the same discipline that kept being right in items 1c–1h: classify
 * by what the readers read, not by what the field is called.
 *
 * **This file imports no transport and no renderer**, and it must not grow either. It is the
 * authority's answer; who carries it is item 8's question and encoding is item 10's. The
 * payload is plain JSON-shaped data by decision (Open questions — "JSON first, binary when it
 * hurts"), which is why every member here is a primitive, an array or a plain object.
 *
 * ## What is per-recipient here, and what is not yet
 *
 * `snapshotFor` takes a recipient because two whole classes of field are ALREADY answerable
 * "…for whom?" without any reference to fog:
 *
 *   • **The illusion mask.** `docs/illusions.md` is explicit that to an enemy an illusion
 *     reports as an ordinary unit, and the client today gets that right by reading `isIllusion`
 *     and then throwing it away (`rts.ts` `applyFogTint`, `infoFor`). That is the correct
 *     BEHAVIOUR and the wrong ARCHITECTURE: a filter applied after the bit crossed the wire is
 *     a filter a modified client deletes. Here the bit never leaves — an enemy's snapshot
 *     carries `isIllusion: false`, `illusionOf: 0`, and the summon timer zeroed, because a
 *     ticking summon bar is itself the tell.
 *   • **Private intent.** `buildPending`, `orderQueue` and `pendingCast` are what a player is
 *     ABOUT to do. Every client read site is already owner-gated, so nothing changes on screen
 *     — but "where my opponent is about to drop a tower" is the strongest intel in the game and
 *     it has no business being sent at all.
 *
 * Both are TEAM/OWNERSHIP questions, answered by `seesFor` and a slot comparison.
 *
 * ## The GRID question (item 6), and why it is not a predicate
 *
 * `fogHides` answers *should this be drawn?*. The snapshot asks *may this be sent?*, which is
 * strictly stronger: a client must never RECEIVE what it cannot see, or the fog is a
 * client-side suggestion and we have shipped a maphack.
 *
 * The item predicted a predicate. It is **three-valued**, and the third value is not an
 * embellishment — it is the one case `fogHides` deliberately answers "draw" to. WC3 leaves the
 * last-seen image of an enemy STRUCTURE standing in the fog, so `fogHides` is false for a
 * building you saw an hour ago; but its live hp, its construction progress and its production
 * queue are things you demonstrably do not know. Sending the record whole would leak exactly
 * the intel the fog exists to withhold, and omitting it would delete a building off the
 * player's screen that WC3 keeps there. Neither is right, so `visibilityFor` returns
 * `"live" | "remembered" | "omit"` and `remembered` records are REDACTED to the identity and
 * pose a last-seen image needs.
 *
 * **The reason that redaction needs no per-viewpoint memory is worth stating**, because it
 * looks like it should. A remembered record would in general have to carry where the thing was
 * WHEN IT WAS SEEN, which is per-recipient history the authority would have to keep. It does
 * not here — because the only things WC3 remembers are BUILDINGS, and a building's last-seen
 * position is its current position. The memory case collapses into a field mask. That is the
 * whole of why this fits in one move.
 *
 * The classification falls out of the two predicates the viewpoint already has, and the pairing
 * is not a coincidence: `fogHides` false + `fogBlocksClick` true IS "drawn from memory" — the
 * distinction issue #62 exists for (you can see the Goblin Merchant across the map; you cannot
 * shop at it). So item 6 needed no new fog rule, only the observation that the existing pair
 * already spans three states rather than two.
 */

/** The slice of the world a snapshot is built from. `SimWorld` satisfies it structurally —
 *  both send sites pass the real sim, and `stashOf` is why the narrower `SimView` cannot:
 *  the recipient's own gold/lumber ride in its snapshot (Phase G item 6 — a client's local
 *  stash is otherwise a stale fork: income accrues only on the host, so the two drift and
 *  every affordability question gets two different answers). */
export interface SnapshotWorld {
  readonly units: ReadonlyMap<number, SimUnit>;
  readonly mines: ReadonlyMap<number, SimMine>;
  /** SimWorld.goneMines. Optional: a hand-built test world has no script. */
  readonly goneMines?: ReadonlySet<number>;
  /** SimWorld.shopBuyersOf. Optional, likewise. */
  shopBuyersOf?(player: number): Array<[shopId: number, unitId: number]>;
  /** `SimWorld.mineCrewFor` — the worker count a side reads off a mine. Optional because a
   *  hand-built test world has no workers to count; without it every mine floats nothing. */
  mineCrewFor?(mine: SimMine, side: (owner: number) => boolean): { count: number; cap: number } | null;
  readonly items: ReadonlyMap<number, SimItem>;
  /** In-flight missiles. Optional because hand-built test worlds have none; the real
   *  `SimWorld` always does. */
  readonly projectiles?: ReadonlyMap<number, SimProjectile>;
  /** Corpses, same deal. */
  readonly corpses?: ReadonlyMap<number, SimCorpse>;
  readonly timeOfDay: number;
  /** `SimWorld.heldAbilityState` — a carried item's script-edited abilities. Optional because a
   *  hand-built test world has no script; without it every item reads as its type. */
  heldAbilityState?(itemEntity: number): HeldAbilityState | undefined;
  readonly dawnDusk: boolean;
  /** SimWorld.eclipse — optional because a hand-built test world has no Moonstone. */
  readonly eclipse?: boolean;
  stashOf(owner: number): { gold: number; lumber: number };
  /** The recipient's researched-upgrade ledger (`TechState.researchedBy`). Optional and
   *  nullable because it is exactly `SimWorld.tech`'s shape: null before registries load,
   *  absent on the hand-built worlds tests pass. The CENSUS half of tech state needs no
   *  lane of its own — it is derived live from the unit records, which already cross. */
  readonly tech?: { researchedBy(player: number): ReadonlyMap<string, number> } | null;
  /** The altar roster (`SimWorld.fallen`). Optional for the same reason as `tech`: a
   *  hand-built test world has none. */
  readonly fallen?: ReadonlyMap<number, FallenHero>;
}

/** The per-recipient half. `Viewpoint` satisfies it; a test can pass a five-line stub.
 *  Still narrow: these are the four questions the send rule asks, not a handle on the grid. */
export interface SnapshotViewer {
  /** True for the recipient itself and for every team-mate (`Viewpoint.seesFor`). */
  seesFor(player: number): boolean;
  /** Is this unit's model hidden by fog right now? False for a SEEN building out of sight —
   *  WC3 keeps its image — which is the case that makes the send rule three-valued. */
  fogHides(u: SimUnit): boolean;
  /** Are there eyes on this unit right now? The stricter of the pair: true for that same
   *  remembered building, because the image is a memory rather than sight. */
  fogBlocksClick(u: SimUnit): boolean;
  /** Is this unit invisible to these eyes (undetected)? */
  invisHides(u: SimUnit): boolean;
  /** No eyes on this spot at all — the test for things with their own pick paths, a mine
   *  and a ground item, neither of which is remembered the way a building is. */
  fogBlocksAt(p: { x: number; y: number; blockRadius?: number }): boolean;
  /** The team whose sight this is — an effect stamped with its caster's side
   *  (SimSpellEffect.team) goes to that side's recipients whatever their fog. */
  readonly team: number;
}

/** How much of a unit this recipient is entitled to.
 *
 *  • `live` — eyes on it: the whole record.
 *  • `remembered` — a structure seen before and not currently watched. Identity and pose only;
 *    every live value is redacted, because the player's knowledge of them is an hour old.
 *  • `omit` — not in the snapshot at all. Not "sent and ignored": absent. */
export type Visibility = "live" | "remembered" | "omit";

/**
 * What may be sent about `u` to these eyes.
 *
 * Exported because it is the rule, and a rule buried inside the builder is a rule nobody can
 * test at the boundary that matters. The order of the tests is load-bearing and each one is a
 * different reason:
 *
 *  1. **Off the field entirely** (in a mine, inside a building under construction, in a burrow,
 *     swallowed, whisked away by Mirror Image). Gone for everyone — but the OWNER and its
 *     allies still need them, or a burrow could not list its garrison and a mining peasant
 *     would blink out of its owner's own world. So this is a `seesFor` gate, not a drop.
 *  2. **Undetected invisibility.** `fogHides` says nothing about it; the client currently ORs
 *     the two, which is right for drawing and far too weak for sending. A Wind Walking hero's
 *     coordinates must not be in the enemy's payload at all.
 *  3. **Fog.** Then the memory split above.
 */
export function visibilityFor(viewer: SnapshotViewer, u: SimUnit, unitOf?: (id: number) => SimUnit | undefined): Visibility {
  // A destructible's body (a crate, a gate) always crosses, unexplored ground included: it is
  // the map's own scenery, and the client's `fogHides` still keeps it out of the black mask.
  // Left out, the applier deleted the record and mapViewer's `reapDestructibles` read the
  // missing body as a DEATH — the crate broke on the client's side alone and stayed broken.
  if (u.targetKey) return "live";
  if (isOffField(u)) {
    if (viewer.seesFor(u.owner)) return "live";
    // …and a SWALLOWED unit is also the EATER's side's to know about: selecting a Kodo Beast
    // with a meal inside shows that meal in the middle of its console, icon, health and
    // tooltip (the developer's observation of the real client) — and a client's command card
    // derives the Kodo's full belly from it (applyWorldSnapshot). Only the eater's side: an
    // onlooker learns nothing about what the Kodo is carrying.
    const eater = u.devouredBy > 0 ? unitOf?.(u.devouredBy) : undefined;
    return eater && viewer.seesFor(eater.owner) ? "live" : "omit";
  }
  if (viewer.invisHides(u)) return "omit";
  // Fog omits, and that now includes the map's FURNITURE. A neutral-passive structure — a
  // shop, a tavern, a fountain — used to be promoted to "remembered" here even where fog
  // omitted a player's building, on the argument that its identity and pose were never
  // secrets (its minimap glyph paints over unexplored ground in the real client). Issue #71
  // retired that for the glyph, and `fogHides` has now retired it for the model too: a
  // fountain on ground this player has not EXPLORED is not drawn, so sending it bought nothing
  // and cost the fog its meaning. ("Discovered" is the glyph's own gate, explored rather than
  // seen, so a start-explored match hands over the furniture on both surfaces at once and the
  // minimap and the terrain cannot disagree — `Viewpoint.fogHides`.) What the promotion was
  // really load-bearing for — keeping a frozen client's copy
  // of the furniture standing instead of letting its applier delete it — is untouched: a
  // fountain the player HAS discovered still comes through the `fogBlocksClick` line below as
  // remembered, which is every fountain that was ever on screen. Its DESTRUCTION is still
  // learned by discovery (the ghost path keeps the image for every viewer that was not
  // watching, and only re-scouting the spot clears it — GhostMemory.forgetSeen).
  if (viewer.fogHides(u)) return "omit";
  return viewer.fogBlocksClick(u) ? "remembered" : "live";
}

/** A weapon, as the client reads it: the HUD's damage figures plus the two ratios
 *  `attackAnimRate` recovers the attack-speed factor from. */
export interface WeaponSnapshot {
  damage: number;
  dice: number;
  sides: number;
  range: number;
  cooldown: number;
  damagePoint: number;
  backswing: number;
  baseDamagePoint: number;
  baseBackswing: number;
  /** The damage-table row of the slot in hand — the console's attack-type icon and slab. It
   *  is the SLOT's, not the type's: a Mountain Giant swinging a War Club is Siege (SimWorld.grabTree). */
  attackType: AttackType;
}

/** Harvest load. The capacities and chop rates stay behind — the client draws the carry
 *  animation and the "Gold: 10" line, and neither needs to know how fast the trip refills. */
export interface WorkerSnapshot {
  gold: boolean;
  lumber: boolean;
  carryGold: number;
  carryLumber: number;
}

/** One shop ware's shelf state, as the card draws it: `count` greys the button, `timer`/
 *  `period` drive the restock cooldown sweep, `kind` files the ware on the right half of the
 *  card (`shopWaresOf`), and `max` is the shelf ceiling. `regen` stays behind — it is how the
 *  host winds the timer, not something the client draws.
 *
 *  `timer`/`period` are `Infinity` in the sim for a ware that never restocks — but this
 *  payload is JSON, and `JSON.stringify(Infinity)` is `null`. They cross as **-1** and the
 *  applier decodes back; encode/decode live beside the two types so they cannot drift. */
export interface StockSnapshot {
  id: string;
  count: number;
  max: number;
  timer: number;
  period: number;
  kind: "item" | "unit";
  /** `stockRegen` 0 — the shelf never empties (see ShopStock.unlimited). It crosses even
   *  though `regen` does not, because it is the client's business: it decides whether the
   *  button wears a stock badge at all. */
  unlimited: boolean;
  /** Not on the shelf YET (ShopStock.pending): "Coming soon", and not "Out of stock". */
  pending?: boolean;
}

export const encodeStockTime = (t: number): number => (Number.isFinite(t) ? t : -1);
export const decodeStockTime = (t: number): number => (t < 0 ? Infinity : t);

/** Construction progress and the production queue. `builderIds` and the speed-build costs
 *  stay behind — they are how the sim charges for a build. */
export interface BuildingSnapshot {
  constructionLeft: number;
  buildTimeTotal: number;
  queue: BuildJob[];
  producesUnits: boolean;
  /** Raises itself, with no builder (the Entangled Gold Mine). It crosses because the CLIENT
   *  decides what a right-click on it means: sending wisps into one that is still closing its
   *  roots is the crew boarding, not workers assisting a build that nobody can help with. */
  selfBuilds: boolean;
  /** Construction is halted (SimWorld BuildingState.stalled): the scaffold's model is drawn
   *  as a still picture, its dust and its global-sequence saw stopped with the clock. */
  stalled: boolean;
  /** Spiked Barricades is in force (BuildingState.spiked) — the stakes' art needs it, and a
   *  client is never sent another player's research. */
  spiked: boolean;
  rallyX: number;
  rallyY: number;
  rallyKind: string;
  rallyTargetId: number;
  /** The flags shift-queued behind that one (RallyPoint.rallyNext): the owner's side only. */
  rallyNext?: RallyLeg[];
  /** The shop shelf, for buildings this recipient may SHOP AT — a neutral shop, its own or
   *  an ally's (WC3 never shows an enemy shop's wares; you cannot even open its card, so an
   *  enemy Vault's shelf crossing the wire would be intel the game itself withholds). Null
   *  for everything else. This used to "stay behind" on the theory that `shopStock` answered
   *  from the read window — true only where the sim steps; a frozen client's shelves never
   *  restocked and never felt anybody else's purchases. */
  stock: StockSnapshot[] | null;
  /** The gold mine this building stands ON (a Haunted or Entangled Gold Mine), else 0 —
   *  `SimUnit.mineId`, and through it `SimMine.entangledBy`. The host's RENDERER forms that
   *  link when the model lands (`attachEntangled`), which a client's never does, so without it
   *  a client's Haunted Gold Mine drew no ring of marks, a right-click on it was not a harvest
   *  (`hauntedMine` answered null) and the plain gold mine stayed drawn inside it. Public: the
   *  building standing on the mine says as much to anybody who can see it. */
  mineId: number;
}

/** One unit, as a client that did not simulate it needs it. */
export interface UnitSnapshot {
  // --- identity -------------------------------------------------------------
  id: number;
  owner: number;
  team: number;
  typeId: string;
  race: string;
  neutralPassive: boolean;
  isHero: boolean;
  properName: string;
  isCreep: boolean;
  /** This record is a last-seen IMAGE, not sight (`visibilityFor` → `"remembered"`). Every
   *  live value below it is redacted to a zero, so a client must not read them — and the
   *  renderer already knows not to: it cannot be clicked (`fogBlocksClick`) and it draws
   *  dimmed (`showsFromMemory`), which is the same fact arriving as data instead of as a
   *  second derivation of the grid. */
  remembered: boolean;

  // --- pose and animation ---------------------------------------------------
  x: number;
  y: number;
  facing: number;
  flyHeight: number;
  speed: number;
  radius: number;
  flying: boolean;
  order: string;
  moving: boolean;
  inCombat: boolean;
  working: boolean;
  /** The Acolyte's station in a Haunted Gold Mine's ring — sent because the POSE hangs off it
   *  (unitAnims: "Stand Work Gold"), and a client that only knew `working` would draw a
   *  mining Acolyte standing idle. */
  ringSlot: number;
  /** Swing/chop counters. They are sent as the plain running totals they are: the renderer
   *  re-triggers a clip when the number CHANGES, so a client that missed a snapshot re-syncs
   *  on the next one instead of replaying a swing it already drew. */
  swingSeq: number;
  chopSeq: number;
  swingBroken: boolean;
  swingFollowThrough: boolean;
  swingSlam: boolean;
  swingSpell: boolean;
  altModel: boolean;
  /** Seconds left on a TIMED alternate form — a Militia's 40 (`[Amil]` HeroDur1), a raging
   *  Alchemist's 15. Rides with `altModel` (which is already "am I wearing the other half of
   *  my model"), because the two are the same fact and only a unit in an alternate form can
   *  have a clock on one. 0 for a toggle you switch off yourself — Burrow, a rooted Ancient.
   *  0 to an enemy, whose panel shows no bar.
   *  The selection panel's expiry bar is the only reader; see RtsController.timedFormOf. */
  altFormLeft: number;
  /** The critter a Hex or Polymorph has this unit DRAWN as, "" for its own body (SimUnit.hexForm).
   *  A client needs it for the model alone — the rules it implies already arrive as the buff
   *  and the speed. */
  hexForm: string;
  /** The four pieces of state a client PREDICTS for itself and then could never take back.
   *  A client runs its own commands on its own records first (RtsController.execute), so
   *  pressing Uproot or reading a Scroll of Town Portal there sets `uprooted`/`morphT` or
   *  `portalLeft` locally — and only the sim's tick counts those down, which on a client never
   *  runs. `castLocked` then refused every order to that Ancient or that hero for the rest of
   *  the match. Carried so the authority's value overwrites the guess every payload; Immolation
   *  rides with them because its button face and its price read the same kind of toggle. */
  uprooted: boolean;
  morphT: number;
  /** The unit's CURRENT sight, day and night (SimUnit.sightDay/sightNight) — what a client's
   *  own fog is cast from (Viewpoint.rebuild). Re-derived by the host's recomputeStats from
   *  the type plus Ultravision, a Goblin Night Scope, a Scout's upgrade and every other
   *  modifier, and never by a client's, which does not tick: a Night Elf client's army saw at
   *  night with its base radius and dropped from its own selection the enemies the host had
   *  every right to send it.
   *
   *  ABSENT for any unit whose eyes are not the recipient's (`seesFor`) — an enemy's sight
   *  radius tells a client where it is safe to walk, and the client's fog never casts an
   *  enemy's sight anyway (`revealsFor`). */
  sightDay?: number;
  sightNight?: number;
  portalLeft: number;
  immolation: string;
  /** A creep dozing at its post (SimUnit.asleep) — set and cleared by the host's creep AI,
   *  and the whole of what draws the Zzz over it (MapViewerScene.collectSleepFx). */
  asleep: boolean;
  /** A name a map's script gave this unit (`BlzSetUnitName`, SimUnit.nameOverride) — what the
   *  selection panel prints over the type's name. Absent for the type's own. */
  nameOverride?: string;
  /** The rally point of a unit that is not a building (SimUnit.rally — the Pocket Factory), once
   *  one is planted; only to whoever reads its owner's side. */
  rally?: RallyPoint;
  spawning: number;
  constructing: number;
  /** Whether this worker is hammering. Kept as an OBJECT rather than the flat `repairing`
   *  boolean it was until item 10c-2b: the renderer's animation picker is typed against
   *  `RenderUnit`, which `SimUnit` must satisfy too, and the sim's field is
   *  `repair: RepairState | null`. The derived shape moves so the two can share one type —
   *  flattening here would have cost an adapter allocation per unit per frame on the host,
   *  which is the path that has to stay free. The rest of `RepairState` (the target, the
   *  rates, the costs) is how the sim charges for a repair and stays behind. */
  repair: { active: boolean } | null;

  // --- hidden / faded (viewpoint-independent: gone for EVERYONE) -------------
  inMine: boolean;
  insideBuild: boolean;
  inBurrow: boolean;
  devouredBy: number;
  vanished: boolean;
  hidden: boolean;
  /** SimUnit.hideOnMinimap — a client draws its dots from the payload. Present only when set. */
  hideOnMinimap?: boolean;
  /** SimUnit.diving — a Batrider diving at his target shows nobody a health bar or a shadow. Present only when set. */
  diving?: boolean;
  invisible: boolean;
  ethereal: boolean;

  // --- the numbers the selection panel and health bars show -----------------
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  armor: number;
  bonusArmor: number;
  bonusDamage: number;
  invulnerable: boolean;
  /** The owner's attack / armour upgrade LEVELS for this unit — the corner number on the
   *  panel's two icons. Sent per-unit and NOT masked by viewpoint: reading an enemy unit's
   *  upgrade level off its info panel is how WC3 lets you scout, so unlike `research` (the
   *  recipient's own ledger, above) this one travels with whatever units you can see. */
  attackUpgrade: number;
  armorUpgrade: number;
  casterUpgrade: number; // …and the Rank card's (SimUnit.casterUpgrade)
  /** The armour CLASS the damage table reads off this unit NOW — not the type's: Reinforced
   *  Burrows / Reinforced Defenses (`rart`) make a Burrow Fortified, and an uprooted Ancient is
   *  Heavy on the walk. The info panel's armour icon and its "Armor Type:" line follow it. */
  armorType: ArmorType;
  weapon: WeaponSnapshot | null;
  swingWeapon: WeaponSnapshot | null;

  // --- hero ------------------------------------------------------------------
  level: number;
  xp: number;
  skillPoints: number;
  str: number;
  agi: number;
  int: number;
  bonusStr: number;
  bonusAgi: number;
  bonusInt: number;

  // --- composites ------------------------------------------------------------
  worker: WorkerSnapshot | null;
  building: BuildingSnapshot | null;
  /** The shelf of a shop that is NOT a building (`SimUnit.shelf`), under the same gate as a
   *  building's `stock`; absent for everything else. */
  shelf?: StockSnapshot[];
  abilities: SimAbility[];
  buffs: SimBuff[];
  inventory: (HeldItem | null)[];
  /** The carried items a SCRIPT has edited — their own ability lists, levels and rows
   *  (SimWorld.heldAbilityState) — keyed by the item's entity id. ABSENT when there are none,
   *  which is every unit on a map that never calls the item-ability natives. A client's
   *  inventory sweep, aiming and aura check read them; nothing the host computes does. */
  heldAbilities?: Array<{ item: number; state: HeldAbilityState }>;
  /** The unit's OWN abilities a script wrote fields of (`BlzSetAbility…Field` on
   *  `BlzGetUnitAbility(u, id)`), each as its write log (AbilityDef.scriptWrites), keyed by the
   *  ability id. ABSENT when there are none. A client rebuilds the row from it, so its command
   *  card's cost, cooldown, range, AoE cursor and tooltip are the ones the host plays by. */
  abilityWrites?: Array<{ id: string; writes: AbilityWrite[] }>;
  garrison: number[];
  garrisonCap: number;

  // --- summons and illusions (MASKED — see the header) ----------------------
  isSummon: boolean;
  summonLeft: number;
  summonMax: number;
  raisedBy: string;
  /** RenderUnit.timedLifeBuff. While it is set `summonLeft`/`summonMax` are its clock, on a unit
   *  that is no summon too. For the eyes that may read clocks alone, like the summon's own. */
  timedLifeBuff: string;
  /** What its buffs have taken away (SimWorld.recomputeStats, which only the authority runs):
   *  the command card and the pockets grey by them, and an order is refused by them. */
  stunned: boolean;
  silenced: boolean;
  hexed: boolean;
  disarmed: boolean;
  /** …and what the same pass made of its body and its arms, which decide what may be aimed at it
   *  and by what. An order the client refuses is never SENT, so a client that has these wrong
   *  does not misdraw, it stops the player: a hero could not shoot a flyer with his orb, nor a
   *  Grunt hit a netted Gryphon. `weaponsOn` is the enabled slots, bit for bit as `weapsOn`. */
  webbed: boolean;
  magicImmune: boolean;
  weaponsOn: number;
  /** Beyond every click (SimUnit.locust). Not a fact of its type: a script gives and takes it. */
  locust: boolean;
  /** Its classifications: its type's, until a script's `UnitAddType` says otherwise (Test of
   *  Balance's creeps shed MECHANICAL and ANCIENT), so the client cannot look them up. */
  mechanical: boolean;
  isPeon: boolean;
  sapper: boolean;
  ancient: boolean;
  /** …and the ones with no flag of their own (SimUnit.classOverrides). Absent = none changed. */
  classOverrides?: Record<number, boolean>;
  /** What a script says it is targeted as (SimUnit.targWritten): a client's own refusals ask it. */
  targWritten?: string;
  isIllusion: boolean;
  illusionOf: number;
  mercenary: boolean; // SimUnit.mercenary — the client's command card asks it (unitMeets)
  foodFree: boolean; // SimUnit.foodFree — the client derives its own food bar off the units (Authority.foodFor)

  // --- creep guard, for the minimap's camp markers ---------------------------
  guardX: number;
  guardY: number;

  // --- private intent: present ONLY on the recipient's own units -------------
  // `paid` rides along because the ghost drawn at the site is coloured by what the build
  // still OWES the stash: a paid one can never be short, an unpaid one can (issue #18).
  buildPending: { defId: string; x: number; y: number; paid: boolean } | null;
  orderQueue: unknown[] | null;
  pendingCastCode: string | null;
}

export interface MineSnapshot {
  id: number;
  x: number;
  y: number;
  radius: number;
  /** Gold remaining, or **-1 when this recipient has no eyes on the mine**. Not 0: an empty
   *  mine and an unscouted one are different facts, and a client that conflated them would
   *  route workers away from a full expansion. */
  gold: number;
  /** The worker count floated over the mine, as THIS recipient's side reads it
   *  (`SimWorld.mineCrewFor`): its own and its allies' workers only, so it is computed here
   *  per recipient like the creep-camp markers rather than re-derived on a client that was
   *  never sent the workers' harvest targets. `crewCap` > 0 is a crewed mine (`crew/crewCap`,
   *  the Entangled and Haunted Gold Mines); `crewCap` = 0 is a classic mine reading the bare
   *  `crew`; both 0 means nothing to float. */
  crew: number;
  crewCap: number;
}

export interface GroundItemSnapshot {
  id: number;
  itemId: string;
  x: number;
  y: number;
}

/**
 * The transient spell/ability PRESENTATION of one payload interval — events, not state.
 *
 * Everything here is a one-shot the sim queues for its renderer to play (a Holy Light burst
 * over the target, a Thunder Clap scorch, the cast gesture and its sound); a frozen client's
 * sim queues none, so abilities landed invisibly on a client. The host buffers each tick's
 * events (`MatchLink`) and flushes them into the next DUE broadcast, filtered per recipient
 * by eyes-on-the-spot — an expedited or catch-up send carries none, because replaying a
 * burst twice is worse than it arriving a payload late. Damage and every other CONSEQUENCE
 * still crosses as state; this is only what it looked and sounded like.
 */
export interface FxSnapshot {
  /** One-shot effect models (`drainSpellEffects`): follow `targetId`'s record when > 0, or
   *  ride one of its BONES when the effect names an `attach`. See `SimSpellEffect` — the
   *  shape is the sim's, spelled out there rather than restated here. */
  effects: SimSpellEffect[];
  /** Spell ground decals (`drainSpellSplats`) — Thunder Clap's scorch and kin. */
  splats: Array<{ splatId: string; x: number; y: number }>;
  /** Lightning bolts (`drainSpellLightnings`) — Chain Lightning, Healing Wave, the Drains
   *  (issue #97). Each end carries a unit id AND a position: a recipient re-attaches the
   *  bolt to its own records where it can see them, and falls back to the position where it
   *  cannot. The AoI test uses `sx`/`sy` (the caster's end). */
  lightnings: SimLightning[];
  /** Bolt tags cut short this frame (`drainLightningStops`) — an interrupted Drain taking
   *  its tether down. Not AoI-filtered: a stop for a bolt a recipient never got is a no-op,
   *  and withholding one would leave a beam hanging forever on that client's screen. */
  lightningStops: string[];
  /** Cast wind-ups (`drainCastStarts`): the caster's gesture, and a delayed spell's "beware"
   *  art/sound at the target point. `x`/`y` is the caster's position (the AoI test). */
  castStarts: Array<{ casterId: number; code: string; abilityId: string; hold: number; loop: boolean; tx: number; ty: number; targetId: number; warnArt: string; x: number; y: number }>;
  /** Casts whose effect fired (`drainCastFires`): the ability's cast sound. */
  castFires: Array<{ casterId: number; code: string; abilityId: string; x: number; y: number }>;
  /** Engine floating combat text (`drainCombatTexts`) — a Critical Strike's red number, a
   *  deny's "!", a gold credit's "+N". Already carries its own `x`/`y` (the AoI test), so
   *  nothing is added here. Unlike every other lane it is filtered by ADDRESS as well as by
   *  eyes: a gold credit names the player it paid and reaches no other payload (see
   *  `CombatText.forPlayer`). */
  texts: CombatText[];
  /** The noise of the fighting and the felling (`RtsController.takeNoises`). The three queues
   *  behind it — hits, swings, chops — are filled by the sim's TICK, which a client never runs:
   *  without a lane of their own every blow in a LAN game, and in a match whose rules run on their
   *  own thread, landed in silence. */
  noises: Noise[];
  /** Trees an axe has just shaken (`drainTreeHits`) — the "stand hit" wobble. */
  /** `blockRadius` is the tree's own footprint, which is what is SEEN of it (Viewpoint.fogBlocksAt). */
  treeHits: Array<{ x: number; y: number; blockRadius: number }>;
  /** Powerups just picked up (`drainPowerupPickups`): the glow on the taker and the chime. */
  pickups: Array<{ unitId: number; art: string; soundLabel: string; x: number; y: number }>;
  /** Mirror Image's missiles, flying out to where the images will stand (`drainMirrorMissiles`). */
  mirrors: Array<{ art: string; sx: number; sy: number; tx: number; ty: number; flight: number; casterId: number }>;
}

/** One noise of a fight, at the place it is heard from. The authority says WHAT sounded — it holds
 *  both ends of a blow, and either may be dead or out of a listener's sight by the time it arrives
 *  — and each machine decides how loud (its own camera) and whether (its own voices). */
export type Noise = { x: number; y: number } & (
  /** A swing: the attacker's own fire sound, an event of its MODEL (a rifle, a mortar). */
  | { k: "swing"; id: number }
  /** Weapon against armour, UnitCombatSounds' pair — an axe on a tree is one too ("Wood"). */
  | { k: "hit"; weapon: string; armor: string }
  /** A missile that landed, by its art. */
  | { k: "missile"; art: string }
);

/** No events: what every buffer of them starts as, and goes back to once it is handed on. */
export function emptyFx(): FxSnapshot {
  return { effects: [], splats: [], lightnings: [], lightningStops: [], castStarts: [], castFires: [], texts: [], noises: [], treeHits: [], pickups: [], mirrors: [] };
}

/** Put `from`'s events behind `into`'s. A lane the sender's build did not have is no events. */
export function addFx(into: FxSnapshot, from: Partial<FxSnapshot>): void {
  for (const lane of Object.keys(into) as Array<keyof FxSnapshot>) {
    const more = from[lane] as unknown[] | undefined;
    if (more?.length) (into[lane] as unknown[]).push(...more);
  }
}

/** Is there nothing in any lane? */
export function fxIsEmpty(fx: FxSnapshot): boolean {
  for (const lane of Object.keys(fx) as Array<keyof FxSnapshot>) if (fx[lane].length) return false;
  return true;
}

export const EMPTY_FX: FxSnapshot = emptyFx();

/** A corpse, whole — `SimCorpse` is already the client-safe subset (identity, pose, the
 *  decay clock, the raised latch a render corpse hides on). Crossing it as STATE is what
 *  lets a client's bodies linger and rot on the host's 88-second clock and vanish the
 *  moment a Necromancer consumes one, all through the ordinary present/absent reconcile. */
export interface CorpseSnapshot {
  id: number;
  deadId: number;
  unitId: string;
  x: number;
  y: number;
  facing: number;
  owner: number;
  isHero: boolean;
  mechanical: boolean;
  decayLeft: number;
  raised: boolean;
  /** The unit carrying it (0 = on the ground). A Meat Wagon's cargo travels with the wagon,
   *  so a client has to know which bodies are aboard to draw them off the ground — and to
   *  answer the same "is there a corpse here?" question the host does. */
  heldBy: number;
  /** The unit eating it (Cannibalize; 0 = nobody). Host state like `heldBy`: a client asks the
   *  same "is there a usable corpse here?" question, and a meal is not one. */
  eatenBy: number;
  /** Seconds the body is still falling (SimCorpse.fallingLeft) — the same question again: a
   *  unit still playing its death is not a usable corpse yet. Optional for older payloads. */
  fallingLeft?: number;
  /** It lies at a Graveyard's stone and so does not rot (SimCorpse.grave): the picture holds. */
  grave?: { yard: number; slot: number };
}

/** One in-flight missile, as a client that did not simulate it draws one: where it is, what
 *  model it wears, and enough of the flight (target, speed, the launch→impact height lerp)
 *  to ADVANCE it smoothly between payloads with the sim's own homing step. `tx`/`ty` is the
 *  target's position when the payload was built — the aim fallback for a client whose payload
 *  does not carry the target itself. Damage, spill and the spell to run on impact stay
 *  behind: the client's copy hits nothing, the host's does. */
export interface ProjectileSnapshot {
  id: number;
  x: number;
  y: number;
  z: number;
  targetId: number;
  tx: number;
  ty: number;
  speed: number;
  art: string;
  startZ: number;
  impactZ: number;
  startDist: number;
  /** `Missilearc` — the lob, so a client flies the same curve between payloads (sim/missile.ts). */
  arc: number;
  /** World units over which it fades out at the end of its run (SimProjectile.fade), or 0. */
  fade: number;
  /** The shooter's owner — the player whose colour the missile's team-coloured parts wear (a
   *  Storm Bolt's hammer glows in it), painted by the CLIENT's own Ally Color Mode. -1 for a
   *  neutral, or a shooter the host no longer knows. */
  owner: number;
}

/** One frame of world, addressed to one player. */
/** One entry of the recipient's altar roster. The hero's whole saved life is NOT sent — a
 *  client never revives anything itself, and the authority holds the real record. What crosses
 *  is exactly what the client DRAWS: which hero, at what level (the button's price), and how
 *  far along its revival is. */
/** One player, as a watcher's payload carries them (`WorldSnapshot.watched`). */
export interface WatchedPlayer {
  player: number;
  gold: number;
  lumber: number;
  /** The HOST's reading of `Authority.actions` — only the authority sees every seat's commands. */
  apm: number;
  research: Record<string, number>;
  fallen: FallenHeroSnapshot[];
}

export interface FallenHeroSnapshot {
  id: number;
  typeId: string;
  properName: string;
  level: number;
  /** The building bringing it back, or 0 while it lies dead. The BUILDING and not the clock:
   *  a client already holds its own buildings' queues (its own status is never masked — see
   *  `DisplayBuildingStatus`), and the job in there carries `heroId` and both times. Sending
   *  the id instead of the seconds means the hero bar reads a revival the same way on both
   *  sides of the wire rather than through a second, client-only path. */
  revivingAt: number;
  /** Seconds until the body has finished dissipating (`FallenHero.bodyLeft`, issue #126) —
   *  what greys the altar's revive button while the hero is still lying there. The AUTHORITY's
   *  clock: a client mints its roster records from this payload rather than from a death of
   *  its own, so without it the button would come alive on a timer that never started. */
  bodyLeft: number;
  /** What the hero LEARNED and what it CARRIES, which lie with it and come back with it — sent
   *  on a watcher's lane only (`WatchedPlayer.fallen`), so the observer HUD shows a dead hero's
   *  skills and belt as a host's does. A player's own payload leaves them out: its hero bar
   *  draws neither. */
  abilities?: Array<{ id: string; level: number }>;
  inventory?: Array<{ itemId: string; charges: number } | null>;
}

/** One unit's death, as a recipient is told it. */
export interface WireDeath {
  id: number;
  x: number;
  y: number;
  /** It blew itself up (SimWorld.diedBySpell): "Death Spell", not "Death". */
  spell?: boolean;
  /** No death at all but a building going down with its gold mine (SimWorld.takeMineCollapse):
   *  its Death clip, with no cry and no corpse. */
  collapse?: boolean;
}

/** The fog lent to one recipient (WorldSnapshot.reveals). */
export interface WireReveals {
  attack: AttackReveal[];
  death: DeathReveal[];
  item: ItemReveal[];
}

/** An item reveal as it is sent. The host's clock ends it, so its `timeLeft` says nothing here, and the
 *  Infinity of one that waits on a buff is not a number JSON can carry. */
export function wireItemReveal(r: ItemReveal): ItemReveal {
  return { ...r, timeLeft: 0 };
}

export interface WorldSnapshot {
  /** Who this was built for. Carried in the payload rather than inferred from the connection,
   *  so a mis-routed snapshot is a thing a client can NOTICE rather than silently render. */
  recipient: number;
  /** The authority's game clock at the moment it was built (seconds). Ordering and
   *  interpolation both need it; a client that receives an older one drops it. */
  time: number;
  timeOfDay: number;
  dawnDusk: boolean;
  /** A Moonstone's eclipse is holding the clock (SimWorld.eclipse). Optional: absent = none. */
  eclipse?: boolean;
  /** The RECIPIENT's own gold and lumber — the authority's figures, which are the only real
   *  ones: income (mining, pawning) happens only where the sim steps, so a client that kept
   *  its own ledger watched it drift from the truth with every trip a peon made. The drift
   *  was not cosmetic: the client's authority pre-judges every purchase against its local
   *  stash, so a figure lower than the host's refused trains the player could afford, and a
   *  figure higher let a train charge locally, be refused by the host, and look "instantly
   *  canceled" when the next snapshot wiped the queue (the July playtest bug). Nobody else's
   *  stash is ever sent — an opponent's bank balance is scouting information. */
  stash: { gold: number; lumber: number };
  /** The RECIPIENT's researched upgrades (`upgradeId → level`). Same lane and same reasoning
   *  as `stash`: research completes only where the sim steps, so a client's own `TechState`
   *  ledger sat at zero forever — its card offered Iron Forged Swords after Steel was in, a
   *  `rtma` swap (Berserker) never swapped, and every requirement gate answered from a stale
   *  world. Only the recipient's own — an enemy's research is scouting information. The
   *  census half (which buildings satisfy what) is derived from unit records and needs no
   *  lane. */
  research: Record<string, number>;
  /** The RECIPIENT's own fallen heroes — the altar roster (`SimWorld.fallen`). Same lane and
   *  same reasoning as `stash` and `research`: a hero dies only where the sim steps, so a
   *  client's roster would otherwise be empty forever and its altar would offer to sell it a
   *  second Archmage at full price. Only the recipient's own — WHICH of an opponent's heroes
   *  are dead, at what level, carrying what, is scouting information of the purest kind. */
  fallen: FallenHeroSnapshot[];
  /** Only in a WATCHER's payload (issue #168): what the observer HUD prints about every player
   *  that is not derivable from the unit records. `stash`, `research` and `fallen` above are the
   *  recipient's own for the reason each spells out — another player's bank, research and dead
   *  heroes are scouting information — and that reason is exactly what does not apply to
   *  somebody who is not in the match. Food is absent on purpose: it is DERIVED from the units
   *  (`Authority.foodFor`), and an observer's payload already carries every unit live. */
  watched?: WatchedPlayer[];
  /** Only in a PLAYER's payload: the gold and lumber of every player on the recipient's SIDE,
   *  which the info panel prints beside a team-mate's building (`SimpleInfoPanelIconAlly`).
   *  The reason `stash` gives for sending nobody else's — a bank is scouting information —
   *  is about OPPONENTS; the real client shows an ally's openly. Food is derived from the
   *  units, as on the watcher's lane. Optional: an older host sends none and the panel reads
   *  the client's own (stale) ledger. */
  allies?: Array<{ player: number; gold: number; lumber: number }>;
  /** Only in a PLAYER's payload: every player that has granted the recipient SHARED CONTROL
   *  (issue #397) — `level` 1 its units, 2 everything (`Authority.controlGrant`) — and, for a
   *  FULL grant, that player's research, because the recipient now runs that player's
   *  production and the card is priced against the owner's tech (a team-mate's research is not
   *  scouting information). A client writes these into its own alliance matrix, which is how
   *  "You have been granted control of %s's units." reaches it. Absent = nobody. */
  control?: Array<{ player: number; level: number; research?: Record<string, number> }>;
  /** Only in a PLAYER's payload: the recipient's OWN units whose last command was an ALLY's —
   *  the units its selection ring draws dashed (issue #397, `SimUnit.commandedBy`). */
  allyCommanded?: number[];
  /**
   * How many commands the host had RECEIVED from this recipient when it built the payload —
   * refused ones included, since a refusal is an answer too (`MatchLink.heard`).
   *
   * The client applies its own commands the instant they are issued and the host a round trip
   * later, so every payload already in flight at the click describes the world WITHOUT it and
   * writes the client's prediction back out: a learned skill unlearns, a queued research
   * un-queues, the gold comes back — and a payload later all of it happens again. That was the
   * command card flashing on every learn/research click at 130 ms ping. Compared against
   * `RtsController.commandsSent`, this says which payloads predate our latest command, so the
   * card and the gold readout can hold the prediction until one that does not arrives. Absent
   * from an older host, which reads as "nothing outstanding".
   */
  ack?: number;
  /** Creep-camp difficulty markers, as THIS recipient's minimap should paint them — computed
   *  on the authority with the same `CreepCamps.markers(viewpoint)` rule the host's own map
   *  uses (map-public at match start, yields to a visible member, gone once cleared). Carried
   *  rather than re-derived because the client's record store holds only what it was sent:
   *  the creeps behind the markers are exactly the units the payload omits. */
  creepCamps: Array<{ x: number; y: number; level: number }>;
  units: UnitSnapshot[];
  mines: MineSnapshot[];
  items: GroundItemSnapshot[];
  /** In-flight missiles under this recipient's eyes. Same rule as ground items — a missile
   *  in the dark is absent, not remembered — and the client both draws AND advances these
   *  (`ProjectileSnapshot`), so an arrow does not stutter at the wire's cadence. */
  projectiles: ProjectileSnapshot[];
  /** This interval's spell/ability presentation (see `FxSnapshot`). `snapshotFor` emits it
   *  EMPTY — events live on no world object to serialize; `MatchLink.tickHost` buffers the
   *  host's per-tick drains and fills this on each due broadcast, per recipient. */
  fx: FxSnapshot;
  /** Units that DIED this interval, with where they fell. Absence alone cannot say it: a
   *  record leaves the payload for fog and for death alike, and only one of those plays a
   *  collapse. Like `fx` this is filled by `MatchLink` — but flushed on EVERY send, expedited
   *  ones included, because the ABSENCE that pairs with a death rides every payload too and
   *  a silent retire cannot be un-retired; the client's handling is idempotent, so the
   *  repeat a due broadcast may carry is ignored. */
  deaths: WireDeath[];
  /** Ground items that were consumed or destroyed where they lay (SimWorld.removeGroundItem's
   *  `died`), so their Death clip plays. An item's absence alone reads as picked up or out of
   *  sight. Filled by `MatchLink` on EVERY send, for the reason `deaths` is. */
  itemDeaths?: WireDeath[];
  /** The gold mines a script REMOVED this match (SimWorld.goneMines). An unlisted mine is one
   *  that ran dry and collapses; one of these just goes. The whole list every time: it is empty
   *  or a handful, and a player who reconnects has it with nothing to replay. */
  goneMines?: number[];
  /** The shops that have taken this recipient for a customer, and which unit of theirs
   *  (SimWorld.shopBuyersOf). Absent = none. */
  shopBuyers?: Array<[shopId: number, unitId: number]>;
  /** Trees this recipient has just SEEN come down (SimWorld.fellTree), by tree id — ids agree
   *  on every machine, from the .doo's order. Filled by `MatchLink` like `deaths`, but held back
   *  per recipient until their eyes are on the spot, because a forest thinning under the fog is
   *  exactly what the fog hides: WC3 draws the last tree you saw until you look again. Optional,
   *  so a payload from before the lane (a harness's hand-fed one) reads as "none". */
  felledTrees?: number[];
  /** Trees this recipient has just seen wearing their blighted canopy (SimTree.blighted), told the
   *  same way and for the same reason as `felledTrees`: once each, when their eyes are on it. A
   *  client works out the blight of the buildings it sees, but not an undead worker's axe. */
  blightedTrees?: number[];
  /** The engine's announcements that are THIS recipient's news (SimWorld.noticeWire): alerts
   *  about their own or an ally's property — `showAlert` already speaks only to those two — and
   *  the completion cues of their own buildings and research. Filled by `MatchLink` on due
   *  broadcasts like `fx`; absent when there is nothing to say. */
  notices?: Partial<WireNotices>;
  /** The fog this recipient's side is being lent right now by the host's combat — an enemy
   *  that struck us from the dark (`AttackReveal`, for the side that was HIT) and our own dead
   *  still seeing as they fall (`DeathReveal`, for the dead unit's own side and whoever shares
   *  its vision) — and by its spells and items (`ItemReveal`: Reveal, Far Sight, a flare). State,
   *  filled by `MatchLink` on every send; absent means none. */
  reveals?: WireReveals;
  /** The spell fields and teleport channels running where this recipient has eyes
   *  (SimWorld.setClientLiveViews). State, on every send; absent means none. */
  live?: { fields: SpellFieldView[]; teleports: TeleportView[] };
  /** Corpses under this recipient's eyes (the items' rule — nothing remembered). */
  corpses: CorpseSnapshot[];
  /**
   * How many commands the world this was built from has applied (docs/multiplayer.md F5).
   *
   * Carried so a client can tell whether comparing this against its own sim means anything.
   * A client keeps simulating (sequencing B) but is fed only its OWN input — it never sees
   * another player's commands — so once either side has applied one, the two worlds are
   * running different matches and every difference between them is explained by that. Zero on
   * both sides is the only state in which a difference is a bug rather than an input.
   */
  commands: number;
}

function weaponOf(w: SimUnit["weapon"]): WeaponSnapshot | null {
  if (!w) return null;
  // The same sim weapon gives the same snapshot OBJECT for as long as its nine numbers hold
  // (issue #389): an army's weapons are config, rebuilt for every recipient on every send, and
  // the wire keeps the encoded form beside the object (snapshotWire `writeWeapon`). Exact — the
  // fields are compared each time — and safe because nothing writes into a WeaponSnapshot: the
  // client COPIES one into its own weapon (snapshotApply `mergeWeapon`).
  const kept = weaponSnaps.get(w);
  if (kept && kept.damage === w.damage && kept.dice === w.dice && kept.sides === w.sides && kept.range === w.range
    && kept.cooldown === w.cooldown && kept.damagePoint === w.damagePoint && kept.backswing === w.backswing
    && kept.baseDamagePoint === w.baseDamagePoint && kept.baseBackswing === w.baseBackswing && kept.attackType === w.attackType) return kept;
  const snap: WeaponSnapshot = {
    damage: w.damage,
    dice: w.dice,
    sides: w.sides,
    range: w.range,
    cooldown: w.cooldown,
    damagePoint: w.damagePoint,
    backswing: w.backswing,
    baseDamagePoint: w.baseDamagePoint,
    baseBackswing: w.baseBackswing,
    attackType: w.attackType,
  };
  weaponSnaps.set(w, snap);
  return snap;
}
const weaponSnaps = new WeakMap<NonNullable<SimUnit["weapon"]>, WeaponSnapshot>();

/**
 * A last-seen image: what the player is entitled to remember about a structure nobody is
 * currently looking at.
 *
 * Everything here is either immutable for the life of the building (id, owner, team, type,
 * race) or the pose of something that cannot move — which is why this needs no history. What
 * is redacted is everything that CHANGES while you are not watching: hp, mana, the
 * construction timer, the production queue, the rally point, buffs, abilities, garrison,
 * upgrades in progress. A player who could read those through the fog would know an enemy
 * expansion was being repaired, or that a Keep upgrade was 3 seconds out.
 *
 * `building` is a fixed non-null stub rather than the real one: the renderer keys "is this a
 * structure" (health-bar suppression, minimap glyph, selection-ring size) off its presence, so
 * dropping it would change the drawn shape of the memory, while passing the live one is the
 * leak. `altModel` is carried because it is which HALF of the model is showing — a rooted
 * Ancient looks different from a walking one, and you saw which.
 *
 * **Known gap, and it is pre-existing rather than introduced here.** A remembered building that
 * has since been DESTROYED simply stops appearing, because it is no longer in `world.units` to
 * be classified. WC3 keeps the ghost image until you re-see the spot. The client has the same
 * hole today for the same reason (`fogHides` reads live units), so this is not a regression —
 * but it is now a hole in a payload rather than in a render loop, which is a better place to
 * fix it from. Recorded as item 6b.
 */
export function rememberedUnit(u: SimUnit): UnitSnapshot {
  return {
    id: u.id,
    owner: u.owner,
    team: u.team,
    typeId: u.typeId,
    race: u.race,
    neutralPassive: u.neutralPassive,
    isHero: u.isHero,
    properName: "",
    isCreep: u.isCreep,
    remembered: true,

    x: u.x,
    y: u.y,
    facing: u.bodyFacing,
    flyHeight: u.flyHeight,
    speed: 0,
    radius: u.radius,
    flying: u.flying,
    order: "idle",
    moving: false,
    inCombat: false,
    working: false,
    ringSlot: 0,
    swingSeq: 0,
    chopSeq: 0,
    swingBroken: false,
    swingFollowThrough: false,
    swingSlam: false,
    swingSpell: false,
    altModel: u.altModel,
    altFormLeft: 0, // a memory has no live clock on it — the same rule the rest of this stub keeps
    hexForm: "", // …nor a critter skin: only organic units are hexed, and only buildings are remembered
    uprooted: false, // …nor anything a live unit is in the middle of
    morphT: 0,
    portalLeft: 0,
    immolation: "",
    asleep: false,
    spawning: 0,
    constructing: 0,
    repair: null,

    inMine: false,
    insideBuild: false,
    inBurrow: false,
    devouredBy: 0,
    vanished: false,
    hidden: false,
    invisible: false,
    ethereal: false,

    hp: 0,
    maxHp: 0,
    mana: 0,
    maxMana: 0,
    armor: 0,
    bonusArmor: 0,
    bonusDamage: 0,
    invulnerable: false,
    attackUpgrade: 0,
    armorUpgrade: 0,
    casterUpgrade: 0,
    armorType: ArmorType.Unknown,
    weapon: null,
    swingWeapon: null,

    level: 0,
    xp: 0,
    skillPoints: 0,
    str: 0,
    agi: 0,
    int: 0,
    bonusStr: 0,
    bonusAgi: 0,
    bonusInt: 0,

    worker: null,
    building: { constructionLeft: 0, buildTimeTotal: 0, queue: [], producesUnits: false, selfBuilds: false, stalled: false, spiked: false, rallyX: 0, rallyY: 0, rallyKind: "point", rallyTargetId: 0, stock: null, mineId: u.mineId },
    abilities: [],
    buffs: [],
    inventory: [],
    garrison: [],
    garrisonCap: 0,

    isSummon: false,
    summonLeft: 0,
    summonMax: 0,
    raisedBy: "",
    timedLifeBuff: "",
    stunned: false,
    silenced: false,
    hexed: false,
    disarmed: false,
    webbed: false,
    magicImmune: false,
    // What it IS, not what has been done to it since: a remembered tower has its guns, and
    // whether a Burrow's are manned stays in the fog.
    weaponsOn: u.weapons.reduce((m, w) => (w.baseEnabled !== false ? m | (1 << w.slot) : m), 0),
    locust: u.locust,
    mechanical: u.mechanical,
    isPeon: u.isPeon,
    sapper: u.sapper,
    ancient: u.ancient,
    isIllusion: false,
    illusionOf: 0,
    mercenary: false,
    foodFree: false,

    guardX: 0,
    guardY: 0,

    buildPending: null,
    orderQueue: null,
    pendingCastCode: null,
  };
}

/**
 * Build `player`'s view of the world.
 *
 * `own` (the recipient's own units) and `friendly` (`seesFor` — itself plus team-mates) are two
 * different gates and both are used: private intent is `own`, the illusion tell is `friendly`.
 * That difference is the reason this takes a viewer AND a recipient rather than deriving one
 * from the other — an ally may not see where you are about to build, but an ally must be able
 * to tell your illusions from you, or Mirror Image would fool your own team.
 *
 * `ghosts` are the buildings this recipient still believes are standing — structures that have
 * left the world while nobody of theirs was looking (`GhostMemory`, item 6b). They are appended
 * rather than merged: a destroyed building is not in `world.units` any more, so there is
 * nothing to merge it with. An ANCIENT's image is the exception (it walked off in the dark and
 * is alive), and it is left out as soon as the tree itself is sent.
 */
/** `UnitSnapshot.heldAbilities` for one unit: a spread-able `{}` when no carried item was edited,
 *  so an untouched unit's payload has no such key at all. */
function heldAbilitiesOf(world: SnapshotWorld, u: SimUnit): { heldAbilities?: Array<{ item: number; state: HeldAbilityState }> } {
  if (!world.heldAbilityState) return {};
  let out: Array<{ item: number; state: HeldAbilityState }> | undefined;
  for (const h of u.inventory ?? []) {
    const state = h && world.heldAbilityState(h.id);
    if (state) (out ??= []).push({ item: h.id, state });
  }
  return out ? { heldAbilities: out } : {};
}

/** `UnitSnapshot.abilityWrites` for one unit, spread-able like `heldAbilitiesOf`. */
function abilityWritesOf(u: SimUnit): { abilityWrites?: Array<{ id: string; writes: AbilityWrite[] }> } {
  let out: Array<{ id: string; writes: AbilityWrite[] }> | undefined;
  for (const a of u.abilities ?? []) if (a.def?.scriptWrites?.length) (out ??= []).push({ id: a.id, writes: a.def.scriptWrites });
  return out ? { abilityWrites: out } : {};
}

/** The buffs that carry one of the info panel's three bars: a hex, a timed form's Status row and
 *  the untouchable raise of Animate Dead, whose `timeLeft` is the summon clock over again. */
const barClock = (b: SimBuff): boolean => b.kind === "hex" || b.group === "altform" || b.group === "raised";

/** A unit's buffs as an ENEMY is sent them: every one of them, but a bar's clock reads
 *  `Infinity`, which is how a buff already says "this one has no bar". */
function maskClocks(buffs: SimBuff[]): SimBuff[] {
  if (!buffs?.some(barClock)) return buffs; // `?.`: a hand-built test unit may carry no list
  return buffs.map((b) => (barClock(b) ? { ...b, timeLeft: Infinity, total: Infinity } : b));
}

export function snapshotFor(
  world: SnapshotWorld,
  viewer: SnapshotViewer,
  recipient: number,
  time: number,
  ghosts: readonly UnitSnapshot[] = [],
  /** `Authority.applied` for the world being snapshotted. Defaults to 0, which is the honest
   *  answer for a synthetic world nobody has commanded — every test builds one of those. */
  commands = 0,
  /** This recipient's creep-camp markers (`CreepCamps.markers(viewpoint)` on the host).
   *  Defaults empty — a hand-built test world has no camps to mark. */
  creepCamps: Array<{ x: number; y: number; level: number }> = [],
  /** This recipient is a WATCHER: on nobody's team, so `seesFor` answers no for everyone, but
   *  shown every side's summon clocks (`RtsController.readsSideOf`). */
  watcher = false,
): WorldSnapshot {
  // An Ancient's image (GhostMemory.forgetSeen) gives way to the tree itself the moment it is
  // sent: one id, one record.
  const units: UnitSnapshot[] = ghosts.filter((g) => {
    const u = world.units.get(g.id);
    return !u || visibilityFor(viewer, u) === "omit";
  });
  for (const u of world.units.values()) {
    const vis = visibilityFor(viewer, u, (id) => world.units.get(id));
    if (vis === "omit") continue;
    if (vis === "remembered") {
      units.push(rememberedUnit(u));
      continue;
    }
    const own = u.owner === recipient;
    // The illusion tell, resolved HERE rather than on arrival. `seesFor` and not `own`
    // deliberately: docs/illusions.md gates the tells on the viewpoint, and a team-mate is
    // inside that viewpoint.
    const knowsIllusion = u.isIllusion && viewer.seesFor(u.owner);
    // A summon timer on an illusion IS a tell — an enemy must see an ordinary unit with no
    // expiry — so the whole summon triple is masked with it, not just the flag.
    // …and a body Animate Dead raised goes with the summons: since 1.35.0 it is none to a dispel
    // (spells.ts animateDeadSpell), and its clock, its label and its tint all ride this block.
    const showSummon = (u.isSummon || !!u.raisedBy) && (!u.isIllusion || knowsIllusion);
    // How long a summon has LEFT is its own side's to know, and a watcher's. An enemy is still
    // told it IS a summon — a client's own targeting rules ask that (Control Magic, Dispel).
    // A timed alternate form's clock (a Militia's 40 seconds) goes by the same rule.
    const readsClock = watcher || viewer.seesFor(u.owner);
    // …and a MECHANICAL CRITTER is a critter to anybody not on its owner's side (issue #194):
    // the payload names Neutral Passive as its owner, so every picture a client makes of it —
    // the ring, the bar, the hover, the minimap — is a neutral critter's, and nothing in the
    // payload says otherwise (SimUnit.critterGuise). Same `seesFor` gate as the illusion tell.
    const guised = !!u.critterGuise && !viewer.seesFor(u.owner);
    units.push({
      id: u.id,
      owner: guised ? NEUTRAL_PASSIVE_OWNER : u.owner,
      team: guised ? NEUTRAL_PASSIVE_TEAM : u.team,
      typeId: u.typeId,
      race: u.race,
      neutralPassive: guised || u.neutralPassive,
      isHero: u.isHero,
      properName: u.properName,
      isCreep: u.isCreep,
      remembered: false,

      x: u.x,
      y: u.y,
      facing: u.bodyFacing,
      flyHeight: u.flyHeight,
      speed: u.speed,
      radius: u.radius,
      flying: u.flying,
      order: u.order,
      moving: u.moving,
      inCombat: u.inCombat,
      working: u.working,
      ringSlot: u.ringSlot,
      swingSeq: u.swingSeq,
      chopSeq: u.chopSeq,
      swingBroken: u.swingBroken,
      swingFollowThrough: u.swingFollowThrough,
      swingSlam: u.swingSlam,
      swingSpell: u.swingSpell,
      altModel: u.altModel,
      altFormLeft: readsClock ? u.altFormLeft : 0,
      hexForm: u.hexForm,
      uprooted: u.uprooted,
      morphT: u.morphT,
      ...(viewer.seesFor(u.owner) ? { sightDay: u.sightDay, sightNight: u.sightNight } : {}),
      portalLeft: u.portalLeft,
      immolation: u.immolation,
      asleep: u.asleep,
      ...(u.nameOverride !== undefined ? { nameOverride: u.nameOverride } : {}),
      ...(u.rally && u.rally.rallyKind !== "none" && viewer.seesFor(u.owner) ? { rally: { ...u.rally } } : {}),
      spawning: u.spawning,
      constructing: u.constructing,
      repair: u.repair ? { active: u.repair.active } : null,

      inMine: u.inMine,
      insideBuild: u.insideBuild,
      inBurrow: u.inBurrow,
      devouredBy: u.devouredBy,
      vanished: u.vanished,
      hidden: u.hidden,
      ...(u.hideOnMinimap ? { hideOnMinimap: true } : {}),
      ...(u.diving ? { diving: true } : {}),
      invisible: u.invisible,
      ethereal: u.ethereal,

      hp: u.hp,
      maxHp: u.maxHp,
      mana: u.mana,
      maxMana: u.maxMana,
      armor: u.armor,
      bonusArmor: u.bonusArmor,
      bonusDamage: u.bonusDamage,
      invulnerable: u.invulnerable,
      attackUpgrade: u.attackUpgrade,
      armorUpgrade: u.armorUpgrade,
      casterUpgrade: u.casterUpgrade,
      armorType: u.armorType,
      weapon: weaponOf(u.weapon),
      swingWeapon: weaponOf(u.swingWeapon),

      level: u.level,
      xp: u.xp,
      skillPoints: u.skillPoints,
      str: u.str,
      agi: u.agi,
      int: u.int,
      bonusStr: u.bonusStr,
      bonusAgi: u.bonusAgi,
      bonusInt: u.bonusInt,

      worker: u.worker
        ? {
            gold: u.worker.gold,
            lumber: u.worker.lumber,
            carryGold: u.worker.carryGold,
            carryLumber: u.worker.carryLumber,
          }
        : null,
      building: u.building
        ? {
            constructionLeft: u.building.constructionLeft,
            buildTimeTotal: u.building.buildTimeTotal,
            queue: u.building.queue,
            producesUnits: u.building.producesUnits,
            selfBuilds: !!u.building.selfBuilds,
            stalled: !!u.building.stalled,
            spiked: !!u.building.spiked,
            rallyX: u.building.rallyX,
            rallyY: u.building.rallyY,
            rallyKind: u.building.rallyKind,
            rallyTargetId: u.building.rallyTargetId,
            ...(u.building.rallyNext && viewer.seesFor(u.owner) ? { rallyNext: u.building.rallyNext } : {}),
            // The shelf crosses only for shops this recipient may shop at (see the field):
            // `seesFor` is the ally gate — the same one Aall "Shop Sharing" draws in game.
            stock: u.building.stock && (u.neutralPassive || viewer.seesFor(u.owner)) ? stockSnapshot(u.building.stock) : null,
            mineId: u.mineId,
          }
        : null,
      ...(u.shelf?.stock && (u.neutralPassive || viewer.seesFor(u.owner)) ? { shelf: stockSnapshot(u.shelf.stock) } : null),
      abilities: knowsIllusion && u.cardRanks ? u.abilities.map((a) => ({ ...a, level: u.cardRanks![a.id] ?? a.level })) : u.abilities, // its card's ranks (SimUnit.cardRanks)
      buffs: readsClock ? u.buffs : maskClocks(u.buffs),
      inventory: u.inventory,
      ...heldAbilitiesOf(world, u),
      ...abilityWritesOf(u),
      garrison: u.garrison,
      garrisonCap: u.garrisonCap,

      isSummon: showSummon,
      summonLeft: (showSummon || u.timedLifeBuff) && readsClock ? u.summonLeft : 0,
      summonMax: (showSummon || u.timedLifeBuff) && readsClock ? u.summonMax : 0,
      raisedBy: showSummon ? u.raisedBy : "",
      timedLifeBuff: readsClock ? u.timedLifeBuff : "",
      stunned: u.stunned,
      silenced: u.silenced,
      hexed: u.hexed,
      disarmed: u.disarmed,
      webbed: u.webbed,
      magicImmune: u.magicImmune,
      weaponsOn: u.weapons.reduce((m, w) => (w.enabled ? m | (1 << w.slot) : m), 0),
      locust: u.locust,
      mechanical: u.mechanical,
      isPeon: u.isPeon,
      sapper: u.sapper,
      ancient: u.ancient,
      ...(u.classOverrides ? { classOverrides: { ...u.classOverrides } } : {}),
      ...(u.targWritten ? { targWritten: u.targWritten } : {}),
      isIllusion: knowsIllusion,
      illusionOf: knowsIllusion ? u.illusionOf : 0,
      mercenary: u.mercenary,
      foodFree: u.foodFree,

      guardX: u.guardX,
      guardY: u.guardY,

      buildPending: own && u.buildPending
        ? { defId: u.buildPending.defId, x: u.buildPending.x, y: u.buildPending.y, paid: u.buildPending.paid }
        : null,
      orderQueue: own ? u.orderQueue : null,
      pendingCastCode: own ? (u.pendingCast?.code ?? null) : null,
    });
  }

  // Mines are always SENT and their gold is not. A gold mine is map-placement furniture whose
  // existence the terrain itself gives away, and a client needs the record to draw the mine at
  // all once it walks up to one — issue #71 gated the minimap GLYPH on the recipient's own
  // explored layer (`minimapIcons`) rather than on the wire, so an unexplored mine is on the
  // payload and off the minimap. Redacting it from the payload as well is a separate job (it
  // means minting the record on discovery); see docs/multiplayer.md item 4. How much gold is
  // LEFT in it is the
  // opposite: it is the single most valuable scouting fact on the map, and a player with no
  // eyes on a mine does not know whether it is full or nearly dry.
  const mines: MineSnapshot[] = [];
  for (const m of world.mines.values()) {
    const seen = !viewer.fogBlocksAt(m);
    // The crew is a LIVE reading like the gold, and one of the recipient's side's own: a mine
    // nobody on the team is working floats nothing, however full the enemy has it.
    const crew = seen ? world.mineCrewFor?.(m, (o) => viewer.seesFor(o)) ?? null : null;
    mines.push({ id: m.id, x: m.x, y: m.y, radius: m.radius, gold: seen ? m.gold : -1, crew: crew?.count ?? 0, crewCap: crew?.cap ?? 0 });
  }

  // Ground items are the strict case and get no memory at all. `fogBlocksAt`'s own comment
  // says why: an item is a live widget that vanishes with the eyes on it, not a building whose
  // image persists. So an item in the dark is absent, not remembered.
  const items: GroundItemSnapshot[] = [];
  for (const it of world.items.values()) {
    if (viewer.fogBlocksAt(it)) continue;
    items.push({ id: it.id, itemId: it.itemId, x: it.x, y: it.y });
  }

  // In-flight missiles follow the items' rule: under your eyes or absent. `tx`/`ty` is the
  // TARGET's position now — the client's aim fallback when the target itself was not sent
  // (an arrow chasing something that just ducked into fog still has to fly somewhere).
  const projectiles: ProjectileSnapshot[] = [];
  for (const p of world.projectiles?.values() ?? []) {
    if (viewer.fogBlocksAt(p)) continue;
    const t = world.units.get(p.targetId);
    // A WAVE (Shock Wave, Carrion Swarm) chases nobody, so its aim is where the front is
    // headed — the end of its run. Without this the client would hold it still between
    // payloads instead of sweeping it (tickClientProjectiles).
    // A missile that LOST its target to invisibility is headed for where the target was last
    // seen — and its `targetId` is already 0, so the client cannot home on the (hidden) unit.
    // An ARTILLERY shell is headed for the SPOT it was thrown at, not the unit — which has
    // every chance of having walked away (that is the point of artillery) — and an Attack
    // Ground shell has no unit at all.
    const w = p.wave;
    const l = p.lost;
    const a = p.area;
    projectiles.push({
      id: p.id, x: p.x, y: p.y, z: p.z, targetId: a ? 0 : p.targetId,
      tx: w ? w.ox + w.dirX * w.dist : l ? l.x : a ? a.aimX : (t?.x ?? p.x),
      ty: w ? w.oy + w.dirY * w.dist : l ? l.y : a ? a.aimY : (t?.y ?? p.y),
      speed: p.speed, art: p.art, startZ: p.startZ, impactZ: p.impactZ, startDist: p.startDist,
      arc: p.arc ?? 0, fade: p.fade ?? 0,
      owner: world.units.get(p.sourceId)?.owner ?? p.sourceOwner ?? -1,
    });
  }

  // Corpses follow the items' rule — under your eyes or absent — carried whole (the struct
  // is already the client-safe subset; see CorpseSnapshot).
  const corpses: CorpseSnapshot[] = [];
  for (const c of world.corpses?.values() ?? []) {
    if (viewer.fogBlocksAt(c)) continue;
    corpses.push({ id: c.id, deadId: c.deadId, unitId: c.unitId, x: c.x, y: c.y, facing: c.facing, owner: c.owner, isHero: c.isHero, mechanical: c.mechanical, decayLeft: c.decayLeft, raised: c.raised, heldBy: c.heldBy, eatenBy: c.eatenBy, fallingLeft: c.fallingLeft, ...(c.grave ? { grave: c.grave } : {}) });
  }

  // Copied, not referenced: the payload must be a frozen reading, not a live handle the
  // sim keeps mutating while the message waits to serialize.
  const stash = world.stashOf(recipient);
  const research = Object.fromEntries(world.tech?.researchedBy(recipient) ?? []);
  // The recipient's own fallen heroes, and which building (if any) is bringing each back.
  const fallen: FallenHeroSnapshot[] = [];
  for (const f of world.fallen?.values() ?? []) {
    if (f.owner !== recipient) continue;
    fallen.push({ id: f.id, typeId: f.typeId, properName: f.properName, level: f.level, revivingAt: f.revivingAt, bodyLeft: f.bodyLeft });
  }
  const buyers = world.shopBuyersOf?.(recipient) ?? [];
  return { recipient, time, timeOfDay: world.timeOfDay, dawnDusk: world.dawnDusk, eclipse: world.eclipse, stash: { gold: stash.gold, lumber: stash.lumber }, research, fallen, creepCamps, units, mines, ...(world.goneMines?.size ? { goneMines: [...world.goneMines] } : {}), ...(buyers.length ? { shopBuyers: buyers } : {}), items, projectiles, corpses, fx: emptyFx(), deaths: [], commands };
}

/** A shelf as it crosses the wire (see StockSnapshot). */
export function stockSnapshot(stock: Map<string, ShopStock>): StockSnapshot[] {
  return [...stock].map(([id, st]) => ({ id, count: st.count, max: st.max, timer: encodeStockTime(st.timer), period: encodeStockTime(st.period), kind: st.kind, unlimited: !!st.unlimited, ...(st.pending ? { pending: true } : {}) }));
}
