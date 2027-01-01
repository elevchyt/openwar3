import type { SimAbility, SimItem, SimUnit, ShopStock, SimProjectile, SimCorpse, FallenHero, HeldAbilityState } from "../sim/world";
import type { AbilityDef, AbilityWrite } from "../data/abilities";
import { decodeStockTime, type BuildingSnapshot, type UnitSnapshot, type WorldSnapshot } from "./snapshot";

/**
 * Option 2's applier (docs/multiplayer.md — Open questions, decided): a CLIENT's `SimWorld`
 * stops stepping and becomes a record store this module writes. An arriving snapshot
 * CREATES a record for an id the store has not seen, UPDATES the fields it was sent, and
 * REMOVES records absent from the payload — absence means "you cannot see it", and deleting
 * the record is precisely what closes the maphack: the enemy's base is no longer in this
 * process's memory for devtools to read. AoI filtering keeps it off the wire; this keeps it
 * out of the store.
 *
 * The field set written here is `snapshotFor`'s construction run in reverse, and the 2a
 * sizing pass (Phase G item 6) is the warrant that it is ENOUGH: every field the ~55
 * identity/permission sites and the render surfaces read off a record is either written
 * below or re-derivable from the unit def. Sim-internal scratch (pathing, stall timers,
 * `base*` baselines) is left at whatever `addSimUnit` seeded — the sim never ticks on a
 * client, so nothing reads it.
 *
 * **This file imports no renderer and no transport.** It writes records; who delivered the
 * payload is `MatchLink`'s business, and what grows a model over a created record is the
 * renderer's (item 2c).
 */

/** The slice of `SimWorld` the applier writes. Structural, so a headless test passes a stub
 *  and the standalone compile stays free of the world's import closure. */
export interface ApplyWorld {
  readonly units: Map<number, SimUnit>;
  /** Mine positions are public map furniture (ids agree from `.doo` order); only the gold
   *  reading is written, and only when the recipient has eyes on it (-1 = "no eyes"). */
  readonly mines: ReadonlyMap<number, { gold: number; entangledBy: number }>;
  readonly items: Map<number, SimItem>;
  /** `SimWorld.adoptHeldAbilityState` — a carried item's script-edited abilities, or none.
   *  Optional so the stub worlds tests pass keep compiling. */
  adoptHeldAbilityState?(itemEntity: number, state: HeldAbilityState | undefined): void;
  /** `SimWorld.abilityRowFromWrites` — a unit's own ability row rebuilt from the host's writes. */
  abilityRowFromWrites?(abilId: string, writes: readonly AbilityWrite[], prev?: AbilityDef): AbilityDef | undefined;
  /** `SimWorld.applyEngineering` — which upgraded rows a Tinker's abilities are played by. */
  applyEngineering?(u: { abilities: SimAbility[] }): void;
  /** In-flight missiles, upserted like items: present = written, absent = gone. Optional so
   *  the stub worlds tests pass keep compiling; the real `SimWorld` always has it. */
  readonly projectiles?: Map<number, SimProjectile>;
  /** Corpses, the same present/absent reconcile — the render corpse polls this map for its
   *  decay clock and the `raised` latch (`tickCorpses`), so writing it is what makes a
   *  client's bodies rot on the host's schedule and vanish when a spell consumes one. */
  readonly corpses?: Map<number, SimCorpse>;
  /** SimWorld.uprootedIds, kept in step with each unit's `uprooted` as it is written. Optional
   *  for the stub worlds tests pass. */
  readonly uprootedIds?: Set<number>;
  /** `SimWorld.followRootStamp` — an Ancient's footprint goes where the tree went. */
  followRootStamp?(u: SimUnit): void;
  timeOfDay: number;
  dawnDusk: boolean;
  eclipse?: boolean;
  /** The recipient's LIVE stash object, so the payload's figures overwrite the client's
   *  drifted local ledger in place — every reader already holds this object. */
  stashOf(owner: number): { gold: number; lumber: number };
  /** The tech ledger the payload's `research` is written into. Optional and nullable
   *  because it is `SimWorld.tech`'s own shape (null before registries load, absent on the
   *  stub worlds tests pass); `setResearchLevel` is pure bookkeeping — upgrade EFFECTS never
   *  re-derive on a client, its unit stats arrive already-upgraded in each unit's payload. */
  readonly tech?: { setResearchLevel(player: number, id: string, level: number): void } | null;
  /** The altar roster the payload's `fallen` is reconciled into. Optional so the stub worlds
   *  tests pass keep compiling; the real `SimWorld` always has it. */
  readonly fallen?: Map<number, FallenHero>;
  /** The sim's own clean removal (unstamps footprints, frees cells, queues the render-side
   *  drop) — NOT a bare `units.delete`, or a removed building would leave its collision
   *  stamped on the client's grid forever. */
  removeUnit(id: number): boolean;
}

/** Patch a live record with one unit's payload. Exported for the applier test.
 *
 *  The composite writes (weapon, building, worker) PATCH the existing sub-object where one
 *  exists rather than replacing it: `addSimUnit` built those from the unit def with the
 *  def-derived fields (costs, capacities, base ratios) the wire deliberately does not carry,
 *  and a wholesale replace would zero them. Where the record has none (a snapshot type the
 *  def disagrees with), the carried subset is seated as-is — the 2a inventory says nothing
 *  reads past it on a client. */
export function writeUnitSnapshot(u: SimUnit, s: UnitSnapshot): void {
  // Identity. `typeId` is writable on purpose: a morph (Town Hall → Keep) keeps the id and
  // rewrites the type, and the client learns of it exactly this way.
  u.owner = s.owner;
  u.team = s.team;
  u.typeId = s.typeId;
  u.race = s.race;
  u.neutralPassive = s.neutralPassive;
  u.isHero = s.isHero;
  u.properName = s.properName;
  u.isCreep = s.isCreep;
  u.hexForm = s.hexForm;
  // The authority's word over the client's own prediction — see UnitSnapshot.uprooted.
  u.uprooted = s.uprooted;
  u.morphT = s.morphT;
  u.portalLeft = s.portalLeft;
  // Only where it was sent: the recipient's own eyes (UnitSnapshot.sightDay). An enemy's record
  // keeps the def's seeded value, which nothing on a client casts.
  if (s.sightDay !== undefined) u.sightDay = s.sightDay;
  if (s.sightNight !== undefined) u.sightNight = s.sightNight;
  u.immolation = s.immolation;
  u.asleep = s.asleep;
  u.nameOverride = s.nameOverride;
  if (u.rally && s.rally) Object.assign(u.rally, s.rally, { rallyNext: s.rally.rallyNext }); // absent clears it

  // Pose. `prev*` is rolled forward first so anything reading "where was it last frame"
  // sees the previous payload's position rather than garbage.
  u.prevX = u.x;
  u.prevY = u.y;
  u.x = s.x;
  u.y = s.y;
  u.facing = u.bodyFacing = s.facing;
  u.flyHeight = s.flyHeight;
  u.speed = s.speed;
  u.radius = s.radius;
  u.flying = s.flying;
  u.order = s.order as SimUnit["order"];
  u.moving = s.moving;
  u.inCombat = s.inCombat;
  u.working = s.working;
  u.ringSlot = s.ringSlot;
  u.swingSeq = s.swingSeq;
  u.chopSeq = s.chopSeq;
  u.swingBroken = s.swingBroken;
  u.swingSlam = s.swingSlam;
  u.swingSpell = s.swingSpell;
  // The killing blow's follow-through (rts.ts `following`). It crossed the wire — it rides the
  // swing counter's top bit (snapshotWire.ts) — and was never written here, so on a client every
  // killing blow snapped straight back to a stand.
  u.swingFollowThrough = s.swingFollowThrough;
  u.altModel = s.altModel;
  u.altFormLeft = s.altFormLeft;
  u.spawning = s.spawning;
  u.constructing = s.constructing;
  // Only `.active` crosses the wire and only `.active` is read on a client (2a) — the rest
  // of RepairState is how the sim charges for a repair, and this sim never charges.
  u.repair = s.repair ? ({ active: s.repair.active } as unknown as SimUnit["repair"]) : null;

  // Hidden / faded.
  u.inMine = s.inMine;
  u.insideBuild = s.insideBuild;
  u.inBurrow = s.inBurrow;
  u.devouredBy = s.devouredBy;
  u.vanished = s.vanished;
  u.hidden = s.hidden;
  u.hideOnMinimap = s.hideOnMinimap;
  u.diving = s.diving;
  u.invisible = s.invisible;
  u.ethereal = s.ethereal;

  // Panel numbers.
  u.hp = s.hp;
  u.maxHp = s.maxHp;
  u.mana = s.mana;
  u.maxMana = s.maxMana;
  u.armor = s.armor;
  u.bonusArmor = s.bonusArmor;
  u.bonusDamage = s.bonusDamage;
  u.invulnerable = s.invulnerable;
  u.attackUpgrade = s.attackUpgrade;
  u.armorUpgrade = s.armorUpgrade;
  u.casterUpgrade = s.casterUpgrade;
  u.armorType = s.armorType;
  // Which slots are live, then the first of them, which is the one the payload describes: merged
  // onto whichever was first before, an uprooted Ancient's fists were written over its cannon.
  for (const w of u.weapons) w.enabled = (s.weaponsOn & (1 << w.slot)) !== 0;
  u.weapon = mergeWeapon(u.weapons.find((w) => w.enabled) ?? u.weapon, s.weapon);
  u.swingWeapon = mergeWeapon(u.swingWeapon, s.swingWeapon);

  // Hero block.
  u.level = s.level;
  u.xp = s.xp;
  u.skillPoints = s.skillPoints;
  u.str = s.str;
  u.agi = s.agi;
  u.int = s.int;
  u.bonusStr = s.bonusStr;
  u.bonusAgi = s.bonusAgi;
  u.bonusInt = s.bonusInt;

  // Composites.
  if (s.worker && u.worker) {
    u.worker.gold = s.worker.gold;
    u.worker.lumber = s.worker.lumber;
    u.worker.carryGold = s.worker.carryGold;
    u.worker.carryLumber = s.worker.carryLumber;
  } else if (s.worker) {
    u.worker = { ...s.worker } as unknown as SimUnit["worker"];
  } else {
    u.worker = null;
  }
  if (s.building && u.building) {
    u.building.constructionLeft = s.building.constructionLeft;
    u.building.buildTimeTotal = s.building.buildTimeTotal;
    u.building.queue = s.building.queue;
    u.building.producesUnits = s.building.producesUnits;
    u.building.selfBuilds = s.building.selfBuilds;
    u.building.stalled = s.building.stalled;
    u.building.spiked = s.building.spiked;
    u.building.rallyX = s.building.rallyX;
    u.building.rallyY = s.building.rallyY;
    u.building.rallyKind = s.building.rallyKind as NonNullable<SimUnit["building"]>["rallyKind"];
    u.building.rallyTargetId = s.building.rallyTargetId;
    u.building.rallyNext = s.building.rallyNext;
    writeStock(u, s.building.stock);
  } else if (s.building) {
    u.building = { ...s.building, stock: undefined, builderIds: [], goldCost: 0, lumberCost: 0 } as unknown as SimUnit["building"];
    writeStock(u, s.building.stock);
  } else {
    u.building = null;
  }
  if (s.shelf) (u.shelf ??= {}).stock = stockMap(s.shelf); // a walking shop's (SimUnit.shelf)
  u.mineId = s.building?.mineId ?? 0;
  u.abilities = s.abilities;
  u.buffs = s.buffs;
  u.inventory = s.inventory;
  u.garrison = s.garrison;
  u.garrisonCap = s.garrisonCap;

  // Summons and illusions arrive PRE-MASKED per recipient (snapshot.ts) — written verbatim,
  // never re-derived, which is what keeps the tells viewpoint-gated (docs/illusions.md).
  u.isSummon = s.isSummon;
  u.summonLeft = s.summonLeft;
  u.summonMax = s.summonMax;
  u.raisedBy = s.raisedBy;
  u.timedLifeBuff = s.timedLifeBuff;
  u.stunned = s.stunned;
  u.silenced = s.silenced;
  u.hexed = s.hexed;
  u.disarmed = s.disarmed;
  u.webbed = s.webbed;
  u.magicImmune = s.magicImmune;
  u.locust = s.locust;
  u.mechanical = s.mechanical;
  u.isPeon = s.isPeon;
  u.sapper = s.sapper;
  u.ancient = s.ancient;
  u.classOverrides = s.classOverrides;
  if ((u.targWritten = s.targWritten)) u.targClass = s.targWritten!;
  u.isIllusion = s.isIllusion;
  u.illusionOf = s.illusionOf;
  u.mercenary = s.mercenary;
  u.foodFree = s.foodFree;

  u.guardX = s.guardX;
  u.guardY = s.guardY;

  // Private intent: null unless this recipient owns the unit (snapshot.ts own-gates them).
  u.buildPending = s.buildPending ? ({ ...s.buildPending } as unknown as SimUnit["buildPending"]) : null;
  u.orderQueue = (s.orderQueue as SimUnit["orderQueue"] | null) ?? [];
  u.pendingCast = s.pendingCastCode ? ({ code: s.pendingCastCode, started: true, fired: false } as unknown as SimUnit["pendingCast"]) : null;
}

/** Seat a payload's shelf onto the record as the `Map` every reader (`shopStock`,
 *  `shopStockInfo`, `shopWaresOf`) expects. Rebuilt wholesale — the shelf is small and the
 *  host's reading is the whole truth: another player's purchase or a restock tick must land
 *  even though this sim never runs `tickShops`. `regen` does not cross (the client winds no
 *  timers); a null payload shelf (not a shop, or an ENEMY's — its wares are withheld like
 *  the rest of its intel) leaves the record's shelf alone rather than deleting knowledge
 *  the recipient never had. */
function writeStock(u: SimUnit, stock: BuildingSnapshot["stock"]): void {
  if (!u.building || !stock) return;
  u.building.stock = stockMap(stock);
}

function stockMap(stock: NonNullable<BuildingSnapshot["stock"]>): Map<string, ShopStock> {
  const m = new Map<string, ShopStock>();
  for (const st of stock) {
    m.set(st.id, { count: st.count, max: st.max, regen: 0, timer: decodeStockTime(st.timer), period: decodeStockTime(st.period), kind: st.kind, unlimited: st.unlimited, pending: st.pending });
  }
  return m;
}

function mergeWeapon(base: SimUnit["weapon"], s: UnitSnapshot["weapon"]): SimUnit["weapon"] {
  if (!s) return null;
  if (base) {
    base.damage = s.damage;
    base.dice = s.dice;
    base.sides = s.sides;
    base.range = s.range;
    base.cooldown = s.cooldown;
    base.damagePoint = s.damagePoint;
    base.backswing = s.backswing;
    base.baseDamagePoint = s.baseDamagePoint;
    base.baseBackswing = s.baseBackswing;
    if (s.attackType !== undefined) base.attackType = s.attackType;
    return base;
  }
  return { ...s } as unknown as SimUnit["weapon"];
}

/** What one application did — the renderer (item 2c) grows models over `created` and lets
 *  the existing removal drain retire `removed`'s entries; ground items get the same pair,
 *  because an item has a model and no entry-sync of its own. */
export interface ApplyResult {
  created: UnitSnapshot[];
  removed: number[];
  createdItems: WorldSnapshot["items"];
  removedItems: number[];
  /** Missiles that appeared this payload — the renderer plays the launch sound and streams
   *  the model in — and ones that vanished, each with its last drawn position so the impact
   *  burst plays where the arrow died. */
  createdProjectiles: WorldSnapshot["projectiles"];
  removedProjectiles: Array<{ id: number; x: number; y: number; z: number }>;
  /** Records whose TYPE changed in place — a Scout Tower that became an Arcane Tower, a Town
   *  Hall now a Keep. The sim morphs the entity and keeps the id, so the applier's update
   *  writes the new `typeId` silently; the renderer still owes it the other model. Remembered
   *  images are deliberately excluded: WC3 keeps showing what you SAW, and so do we. */
  morphed: Array<{ id: number; to: string }>;
  /** Records that changed HANDS in place — a Charm, a `SetUnitOwner`, a leaver's army shared
   *  with an ally. The write carries the new `owner` silently, and the team colour is the
   *  model's, so the renderer owes it a repaint (the host's own `drainOwnerChanges`, which on a
   *  client nothing fills). Remembered images excluded, as for `morphed`. */
  recoloured: Array<{ id: number; owner: number }>;
}

/**
 * Write one payload into the record store. Create, update, remove — in that order per
 * category, and removal is computed against the payload's id set so a record is kept iff it
 * was SENT. The maphack invariant this enforces — a client's world holds no record of a unit
 * it was not sent — has its own named check in `tools/tests/sim-apply-test.cjs`.
 *
 * `create` is a callback rather than a constructor import because building a full `SimUnit`
 * takes the unit REGISTRY (defs seed the ~90 sim-internal fields the wire does not carry),
 * and that lives with the controller. A def the registry cannot resolve leaves that unit
 * recordless this frame — same posture as the renderer's drains take (`if (!d) continue`).
 */
export function applyWorldSnapshot(world: ApplyWorld, snap: WorldSnapshot, create: (s: UnitSnapshot) => SimUnit | null): ApplyResult {
  const created: UnitSnapshot[] = [];
  const morphed: ApplyResult["morphed"] = [];
  const recoloured: ApplyResult["recoloured"] = [];
  const sent = new Set<number>();
  for (const s of snap.units) {
    sent.add(s.id);
    let u = world.units.get(s.id);
    const fresh = !u;
    if (!u) {
      u = create(s) ?? undefined;
      if (!u) continue;
      created.push(s);
    } else if ((u.typeId !== s.typeId || u.hexForm !== s.hexForm) && !s.remembered) {
      // (…or it put on or took off a Hex's critter skin, which is owed the same swap.)
      // The entity MORPHED in place (Scout Tower → Arcane Tower): the write below carries the
      // new type, but the model is the renderer's and it is owed the swap. Not for a
      // remembered image — its whole point is showing what was last SEEN.
      morphed.push({ id: s.id, to: s.typeId });
    }
    if (!fresh && u.owner !== s.owner && !s.remembered) recoloured.push({ id: s.id, owner: s.owner });
    // The rows this record rebuilt last payload, kept while the host's writes are unchanged.
    const ownRows = s.abilityWrites && world.abilityRowFromWrites ? new Map(u.abilities.filter((a) => a.def).map((a) => [a.id, a.def!])) : null;
    writeUnitSnapshot(u, s);
    world.applyEngineering?.(u); // the Tinker's upgraded rows, which the wire does not carry
    if (ownRows && s.abilityWrites) {
      for (const { id, writes } of s.abilityWrites) {
        const ab = u.abilities.find((a) => a.id === id);
        if (ab) ab.def = world.abilityRowFromWrites!(id, writes, ownRows.get(id));
      }
    }
    // Every carried item's edited abilities are the host's — or none, which forgets a state the
    // host has dropped (an ability taken back off, an item used up and its id handed on).
    if (world.adoptHeldAbilityState && !s.remembered) {
      for (const h of s.inventory) if (h) world.adoptHeldAbilityState(h.id, s.heldAbilities?.find((e) => e.item === h.id)?.state);
    }
    if (u.uprooted) world.uprootedIds?.add(u.id);
    else world.uprootedIds?.delete(u.id);
    if (u.ancient) world.followRootStamp?.(u);
  }
  const removed: number[] = [];
  for (const id of world.units.keys()) if (!sent.has(id)) removed.push(id);
  for (const id of removed) world.removeUnit(id);

  for (const m of snap.mines) {
    const rec = world.mines.get(m.id);
    if (rec && m.gold >= 0) rec.gold = m.gold; // -1 = no eyes on it: keep the last reading
  }
  // …and which building stands on each mine, the other half of `mineId` (BuildingSnapshot).
  // `hauntedMine`/`mineRingStations` ask the MINE, so the link is written from the record that
  // carries it; the release is `removeUnit`'s own (`releaseEntangled`), which already ran above
  // for a building the payload dropped.
  // A Kodo's belly is not on the wire (`devouring` never crossed) — it is the other half of the
  // prey's `devouredBy`, which is, so it is derived here off whatever this recipient was sent.
  // The command card asks it (SimWorld.bellyFull: no second Devour while one is digesting), and
  // so does the console's devoured-unit panel.
  for (const u of world.units.values()) u.devouring = 0;
  for (const u of world.units.values()) {
    if (u.devouredBy <= 0) continue;
    const eater = world.units.get(u.devouredBy);
    if (eater) eater.devouring = u.id;
  }
  for (const u of world.units.values()) {
    if (!u.mineId) continue;
    const rec = world.mines.get(u.mineId);
    if (rec && rec.entangledBy !== u.id) rec.entangledBy = u.id;
  }
  // Ground items follow the units' create/remove rule (an item in the dark is ABSENT, not
  // remembered — snapshot.ts). `charges` does not cross: pickup and pawn are host-judged, and
  // nor do its hit points — breaking one is the host's call too (SimWorld.damageItem).
  const createdItems: WorldSnapshot["items"] = [];
  const sentItems = new Set<number>();
  for (const it of snap.items) {
    sentItems.add(it.id);
    const rec = world.items.get(it.id);
    if (rec) {
      rec.x = it.x;
      rec.y = it.y;
    } else {
      world.items.set(it.id, { id: it.id, itemId: it.itemId, x: it.x, y: it.y, charges: 0, hp: 0, maxHp: 0 });
      createdItems.push(it);
    }
  }
  const removedItems: number[] = [];
  for (const id of [...world.items.keys()]) {
    if (sentItems.has(id)) continue;
    world.items.delete(id);
    removedItems.push(id);
  }

  // In-flight missiles, the items' rule again — with the flight fields the client needs to
  // ADVANCE them between payloads (rts.tickClientProjectiles). The record's damage/spill/
  // spell stay zeroed: this copy hits nothing, the host's does.
  const createdProjectiles: WorldSnapshot["projectiles"] = [];
  const removedProjectiles: ApplyResult["removedProjectiles"] = [];
  if (world.projectiles && snap.projectiles) {
    const sent = new Set<number>();
    for (const p of snap.projectiles) {
      sent.add(p.id);
      const rec = world.projectiles.get(p.id);
      if (rec) {
        rec.x = p.x;
        rec.y = p.y;
        rec.z = p.z;
        // The host dropped the target mid-flight: it went invisible to the shooter's side and
        // the missile is now bound for where it was last seen (SimProjectile.lost) — which is
        // also what the renderer points the model at.
        if (rec.targetId !== 0 && p.targetId === 0) rec.lost = { x: p.tx, y: p.ty };
        rec.targetId = p.targetId;
        rec.speed = p.speed;
        rec.startZ = p.startZ;
        rec.impactZ = p.impactZ;
        rec.startDist = p.startDist;
        rec.arc = p.arc;
      } else {
        world.projectiles.set(p.id, {
          id: p.id, x: p.x, y: p.y, z: p.z, sourceId: 0, targetId: p.targetId,
          speed: p.speed, damage: 0, art: p.art,
          startZ: p.startZ, impactZ: p.impactZ, startDist: p.startDist, arc: p.arc, ...(p.fade ? { fade: p.fade } : {}),
          sourceOwner: p.owner, // no shooter id crosses (sourceId 0), so the colour rides on its owner
        });
        createdProjectiles.push(p);
      }
    }
    for (const [id, p] of [...world.projectiles]) {
      if (sent.has(id)) continue;
      removedProjectiles.push({ id, x: p.x, y: p.y, z: p.z });
      world.projectiles.delete(id);
    }
  }

  // Corpses: the same present/absent reconcile, written whole. The render corpse the death
  // event minted polls this map (`tickCorpses`) — so the body rots on the HOST's clock and
  // hides the frame a raise spell consumes it, all without a lane of its own.
  if (world.corpses && snap.corpses) {
    const sentCorpses = new Set<number>();
    for (const c of snap.corpses) {
      sentCorpses.add(c.id);
      const rec = world.corpses.get(c.id);
      if (rec) {
        rec.decayLeft = c.decayLeft;
        rec.raised = c.raised;
        rec.heldBy = c.heldBy ?? 0; // loaded/dropped is host state, like `raised`
        rec.eatenBy = c.eatenBy ?? 0; // …and so is being eaten
        rec.fallingLeft = c.fallingLeft ?? 0; // …and so is still falling
        rec.grave = c.grave; // …and so is a Graveyard's hold on its body
        rec.x = c.x;
        rec.y = c.y; // …and a dropped body lands somewhere new
      } else {
        world.corpses.set(c.id, { ...c, heldBy: c.heldBy ?? 0, eatenBy: c.eatenBy ?? 0, fallingLeft: c.fallingLeft ?? 0 });
      }
    }
    for (const id of [...world.corpses.keys()]) if (!sentCorpses.has(id)) world.corpses.delete(id);
  }

  world.timeOfDay = snap.timeOfDay;
  world.dawnDusk = snap.dawnDusk;
  world.eclipse = snap.eclipse ?? false;
  // The recipient's gold and lumber are the AUTHORITY's figures, written wholesale. This is
  // what reconciles the client's optimistic local charge: an accepted purchase comes back as
  // the host's own deduction, a refused one comes back undone — the charge that used to leak
  // when a train was refused host-side simply stops existing (the train-cancel playtest bug).
  const stash = world.stashOf(snap.recipient);
  stash.gold = snap.stash.gold;
  stash.lumber = snap.stash.lumber;
  // The recipient's researched levels, written like the stash: the host's ledger is the only
  // real one. Levels only ever rise, so writing what was sent needs no removal pass.
  if (world.tech) {
    for (const [id, level] of Object.entries(snap.research)) world.tech.setResearchLevel(snap.recipient, id, level);
  }
  // The recipient's altar roster, reconciled WHOLESALE for that player: present = dead,
  // absent = back on its feet (or never fell). Unlike research, this one shrinks — a revived
  // hero has to leave the roster or its greyed portrait would sit in the hero bar forever
  // beside the live one — so the removal pass is not optional. Scoped to the recipient's own
  // ids: nobody else's fallen heroes are ever sent, and a blanket clear would be this client
  // deciding something about a player it is told nothing about.
  if (world.fallen) {
    const sent = new Set(snap.fallen.map((f) => f.id));
    for (const [id, f] of world.fallen) if (f.owner === snap.recipient && !sent.has(id)) world.fallen.delete(id);
    for (const f of snap.fallen) {
      const have = world.fallen.get(f.id);
      if (have) {
        have.level = f.level;
        have.revivingAt = f.revivingAt;
        have.bodyLeft = f.bodyLeft; // the host's clock, not the one this client's own tick ran
        continue;
      }
      // A client's record is the DRAWABLE half only. It never revives anything itself — the
      // command goes to the host and the hero comes back as an ordinary unit record — so the
      // saved life (abilities, inventory, base attributes) has no client-side reader and is
      // deliberately not on the wire. The empties keep the shape one type.
      world.fallen.set(f.id, {
        id: f.id, owner: snap.recipient, team: 0, typeId: f.typeId, properName: f.properName,
        level: f.level, xp: 0, skillPoints: 0, abilities: [], inventory: [],
        baseStr: 0, baseAgi: 0, baseInt: 0, baseMaxHp: 0, x: 0, y: 0, revivingAt: f.revivingAt,
        bodyLeft: f.bodyLeft,
      });
    }
  }
  return { created, removed, morphed, recoloured, createdItems, removedItems, createdProjectiles, removedProjectiles };
}
