import type { SimItem, SimUnit } from "../sim/world";
import type { Command } from "./commands";
import { stockSnapshot, type BuildingSnapshot, type FallenHeroSnapshot, type GroundItemSnapshot, type UnitSnapshot, type WorldSnapshot } from "./snapshot";

/**
 * What a client's own commands changed on its records, held until the host has heard them.
 *
 * A client runs its own command on its own records the instant it is given and the host hears it
 * a trip later, so every payload already on its way was built WITHOUT it. Written as it came, such
 * a payload took the change back and the next one made it again: the rally flag jumped, a trained
 * unit's icon blinked, a learned skill unlearned. A match played alone is no different, since its
 * rules run on a thread of their own (docs/rules-thread.md).
 *
 * So every command is watched: what it changed is compared before and after, and a payload that
 * has not counted it (WorldSnapshot.ack) is AMENDED with those changes before it is written. Before
 * and not after, because the writing itself has consequences: a unit put back is a new model, an
 * item put back is another. The first payload that has counted the command is the host's answer to
 * it, a refusal included, and stands as it is.
 *
 * Which fields are held is `UNIT` and `BUILDING` below. Both name EVERY field a payload carries, so
 * a new one does not compile until it is sorted.
 */

/** `held`: the player's own choice, shown at the click and kept. `rules`: what the world does about
 *  it (a body moving, a wound closing), never guessed at: whatever the local run of the command did
 *  to it is taken back at once, and the host's word is the first the player sees of it. */
type Side = "held" | "rules";

const UNIT: Record<keyof UnitSnapshot, Side> = {
  // what it was told, and the buttons and the pockets that were pressed
  order: "held", orderQueue: "held", buildPending: "held", pendingCastCode: "held", rally: "held", building: "held",
  skillPoints: "held", abilities: "held", mana: "held", buffs: "held", inventory: "held", shelf: "held", garrison: "held",
  uprooted: "held", morphT: "held", portalLeft: "held", immolation: "held",
  // who and what it is (a new TYPE is a new model: it changes once, on the host's word)
  id: "rules", owner: "rules", team: "rules", typeId: "rules", race: "rules", neutralPassive: "rules", isHero: "rules", properName: "rules",
  isCreep: "rules", remembered: "rules", nameOverride: "rules", altModel: "rules", altFormLeft: "rules", hexForm: "rules",
  isSummon: "rules", summonLeft: "rules", summonMax: "rules", raisedBy: "rules", timedLifeBuff: "rules", stunned: "rules", silenced: "rules", hexed: "rules", disarmed: "rules",
  webbed: "rules", magicImmune: "rules", weaponsOn: "rules", locust: "rules",
  mechanical: "rules", isPeon: "rules", sapper: "rules", ancient: "rules", classOverrides: "rules", targWritten: "rules", isIllusion: "rules",
  illusionOf: "rules", mercenary: "rules", foodFree: "rules", garrisonCap: "rules", guardX: "rules", guardY: "rules",
  // its body
  x: "rules", y: "rules", facing: "rules", flyHeight: "rules", speed: "rules", radius: "rules", flying: "rules", moving: "rules",
  inCombat: "rules", working: "rules", ringSlot: "rules", swingSeq: "rules", chopSeq: "rules", swingBroken: "rules",
  swingFollowThrough: "rules", swingSlam: "rules", swingSpell: "rules", spawning: "rules", constructing: "rules", repair: "rules",
  asleep: "rules", inMine: "rules", insideBuild: "rules", inBurrow: "rules", devouredBy: "rules", vanished: "rules", hidden: "rules",
  hideOnMinimap: "rules", diving: "rules", invisible: "rules", ethereal: "rules",
  // its numbers
  hp: "rules", maxHp: "rules", maxMana: "rules", armor: "rules", bonusArmor: "rules", bonusDamage: "rules", invulnerable: "rules",
  attackUpgrade: "rules", armorUpgrade: "rules", casterUpgrade: "rules", armorType: "rules", weapon: "rules", swingWeapon: "rules",
  sightDay: "rules", sightNight: "rules", level: "rules", xp: "rules", str: "rules", agi: "rules", int: "rules", bonusStr: "rules",
  bonusAgi: "rules", bonusInt: "rules", worker: "rules", heldAbilities: "rules", abilityWrites: "rules",
};

const BUILDING: Record<keyof BuildingSnapshot, Side> = {
  queue: "held", rallyX: "held", rallyY: "held", rallyKind: "held", rallyTargetId: "held", rallyNext: "held", stock: "held",
  constructionLeft: "rules", buildTimeTotal: "rules", producesUnits: "rules", selfBuilds: "rules", stalled: "rules", spiked: "rules", mineId: "rules",
};

const keysOf = <K extends string>(table: Record<K, Side>, side: Side): K[] => (Object.keys(table) as K[]).filter((k) => table[k] === side);
const HELD = keysOf(UNIT, "held").filter((k) => k !== "building");
const HELD_BUILDING = keysOf(BUILDING, "held");
const RULES = keysOf(UNIT, "rules");

/** The fields a record keeps under another name or in another shape than a payload. */
const READ: { [K in keyof UnitSnapshot]?: (u: SimUnit) => unknown } = {
  pendingCastCode: (u) => u.pendingCast?.code ?? null,
  buildPending: (u) => u.buildPending && { defId: u.buildPending.defId, x: u.buildPending.x, y: u.buildPending.y, paid: u.buildPending.paid },
  rally: (u) => u.rally && { ...u.rally },
  shelf: (u) => u.shelf?.stock && stockSnapshot(u.shelf.stock),
};
const read = (u: SimUnit, k: keyof UnitSnapshot): unknown => (READ[k] ? READ[k](u) : (u as unknown as Record<string, unknown>)[k]);
const readBuilding = (b: NonNullable<SimUnit["building"]>, k: keyof BuildingSnapshot): unknown =>
  k === "stock" ? b.stock && stockSnapshot(b.stock) : (b as unknown as Record<string, unknown>)[k];

/** A value as something two readings of it can be compared by. An ability's data row (`def`) is the
 *  same object throughout and far larger than the rest. */
const mark = (v: unknown): unknown => (v !== null && typeof v === "object" ? JSON.stringify(v, (k, x) => (k === "def" ? undefined : x)) : v);

type Fields = Record<string, unknown>;
type Bank = { gold: number; lumber: number };

/** The slice of `SimWorld` a command is watched through. */
export interface PredictedWorld {
  readonly units: Map<number, SimUnit>;
  readonly items: Map<number, SimItem>;
  readonly fallen: Map<number, { id: number; revivingAt: number }>;
  stashOf(player: number): Bank;
  shopBuyer(shopId: number, player: number): SimUnit | null;
}

interface Prediction {
  /** The count of commands sent, this one included: heard once the host has counted as many. */
  at: number;
  units: Map<number, { fields: Fields; building: Fields }>;
  goneUnits: Set<number>;
  items: Map<number, GroundItemSnapshot>;
  goneItems: Set<number>;
  banks: Map<number, Bank>;
  fallen: Map<number, Pick<FallenHeroSnapshot, "revivingAt">>;
  /** The customer it picked for a shop ("Select User"). */
  shopBuyer?: [shopId: number, unitId: number];
}

export class Predictions {
  private waiting: Prediction[] = [];

  /** Watch one command being run on the records: call it, run the command, then call what it
   *  returned with the count of commands sent. `banks`: the players whose gold it may spend. */
  watch(world: PredictedWorld, cmd: Command, player: number, banks: Iterable<number>): (at: number) => void {
    const named = this.named(world, cmd, player);
    const before = [...named].map((id) => world.units.get(id)).filter((u) => u !== undefined).map((u) => ({
      u,
      held: HELD.map((k) => mark(read(u, k))),
      building: u.building ? HELD_BUILDING.map((k) => mark(readBuilding(u.building!, k))) : null,
      rules: RULES.map((k) => (u as unknown as Fields)[k]),
    }));
    // What a cast or an item does to whoever stands by is the rules' to say, all of it.
    const near = cmd.c === "cast" || cmd.c === "useitem"
      ? [...world.units.values()].filter((u) => !named.has(u.id)).map((u) => ({ u, buffs: [...(u.buffs ?? [])], mana: u.mana, order: u.order, rules: RULES.map((k) => (u as unknown as Fields)[k]) }))
      : [];
    const items = new Set(world.items.keys());
    const purses = [...new Set(banks)].map((p) => ({ p, ...pick(world.stashOf(p)) }));
    const roster = [...world.fallen.values()].map((f) => ({ f, was: f.revivingAt }));

    return (at) => {
      const p: Prediction = { at, units: new Map(), goneUnits: new Set(), items: new Map(), goneItems: new Set(), banks: new Map(), fallen: new Map() };
      if (cmd.c === "shopbuyer") p.shopBuyer = [cmd.shopId, cmd.unitId];
      for (const { u, held, building, rules } of before) {
        if (!world.units.has(u.id)) {
          p.goneUnits.add(u.id);
          continue;
        }
        putBack(u, rules);
        const fields: Fields = {};
        const inside: Fields = {};
        HELD.forEach((k, i) => { const v = read(u, k); if (mark(v) !== held[i]) fields[k] = v; });
        if (building && u.building) HELD_BUILDING.forEach((k, i) => { const v = readBuilding(u.building!, k); if (mark(v) !== building[i]) inside[k] = v; });
        if (Object.keys(fields).length || Object.keys(inside).length) p.units.set(u.id, { fields, building: inside });
      }
      for (const { u, buffs, mana, order, rules } of near) {
        putBack(u, rules);
        u.mana = mana;
        u.order = order;
        if (u.buffs && (u.buffs.length !== buffs.length || buffs.some((b, i) => b !== u.buffs[i]))) u.buffs = buffs;
      }
      for (const id of items) if (!world.items.has(id)) p.goneItems.add(id);
      for (const it of world.items.values()) if (!items.has(it.id)) p.items.set(it.id, { id: it.id, itemId: it.itemId, x: it.x, y: it.y });
      for (const { p: owner, gold, lumber } of purses) {
        const now = world.stashOf(owner);
        if (now.gold !== gold || now.lumber !== lumber) p.banks.set(owner, pick(now));
      }
      for (const { f, was } of roster) if (f.revivingAt !== was) p.fallen.set(f.id, { revivingAt: f.revivingAt });
      this.waiting.push(p);
    };
  }

  /** The payload as it would read had the host heard every command it has not counted. The payload
   *  itself is left alone, and is what comes back when nothing is waiting. */
  amend(snap: WorldSnapshot, acked: number): WorldSnapshot {
    this.waiting = this.waiting.filter((p) => p.at > acked);
    let out = snap;
    for (const p of this.waiting) {
      out = {
        ...out,
        units: out.units.filter((s) => !p.goneUnits.has(s.id)).map((s) => {
          const h = s.remembered ? undefined : p.units.get(s.id);
          return h ? { ...s, ...h.fields, building: s.building && { ...s.building, ...h.building } } : s;
        }),
        items: [...out.items.filter((it) => !p.goneItems.has(it.id) && !p.items.has(it.id)), ...p.items.values()],
        stash: p.banks.get(out.recipient) ?? out.stash,
        allies: out.allies?.map((a) => ({ ...a, ...p.banks.get(a.player) })),
        fallen: out.fallen.map((f) => ({ ...f, ...p.fallen.get(f.id) })),
        ...(p.shopBuyer ? { shopBuyers: [...(out.shopBuyers ?? []).filter(([shop]) => shop !== p.shopBuyer![0]), p.shopBuyer] } : {}),
      };
    }
    return out;
  }

  /** Nothing is waited for any more: a command was lost on the wire (`awaitingAck`). */
  forget(): void {
    this.waiting = [];
  }

  /** The units a command is about: every one it names, whoever takes delivery at a shop, and for a
   *  call to arms (Battle Stations, Stand Down) all of the player's own. */
  private named(world: PredictedWorld, cmd: Command, player: number): Set<number> {
    const ids = new Set<number>();
    const c = cmd as unknown as Fields;
    for (const k of ["unitId", "buildingId", "targetId", "transportId", "wellId", "shopId"]) if (typeof c[k] === "number" && c[k]) ids.add(c[k]);
    if (typeof c.shopId === "number") {
      const buyer = world.shopBuyer(c.shopId, player);
      if (buyer) ids.add(buyer.id);
    }
    if (cmd.c === "battlestations" || cmd.c === "standdown") for (const u of world.units.values()) if (u.owner === player) ids.add(u.id);
    return ids;
  }
}

const pick = (s: Bank): Bank => ({ gold: s.gold, lumber: s.lumber });

function putBack(u: SimUnit, rules: unknown[]): void {
  const rec = u as unknown as Fields;
  RULES.forEach((k, i) => { if (rec[k] !== rules[i]) rec[k] = rules[i]; });
}
