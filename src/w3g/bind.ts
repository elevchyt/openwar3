// The BINDING: which OpenWar3 unit a .w3g object id means (README.md "Binding").
//
// A replay names a unit by the original engine's own handle pair, which exists nowhere else —
// our sim mints its own ids. Nothing in the file says "the Footman trained at 3:12"; it only
// ever says "this id is selected" and, through the subgroup record, "this id is a Footman"
// (timeline.ts `learnObjects`). So a binding is made the first time an id is NEEDED, to a unit
// of ours that fits:
//
//   * one of the SEAT's units, of the TYPE the file says it is, that no other id has taken —
//     the OLDEST such (lowest sim id), because both engines hand their ids out in the order
//     things come into the world, so the first Footman named is most likely the first trained;
//   * kept for as long as that unit lives — a Town Hall that becomes a Keep is still the
//     building the id was bound to, whatever the subgroup now calls it;
//   * and made again when our unit has died while the replay's lives on (the re-enactment has
//     drifted: our fight went worse), so the player's later orders still reach a body.
//
// An id the file never types binds to a unit of the type the REST of its selection is (a
// subgroup record names one unit, so the fifth Wisp of a group can go untyped for a whole
// game), and failing that to the oldest free unit of the seat that is not a building. Taking
// the oldest non-building outright bound an Archer's id to a Wisp and marched it to war.
import { objKey } from "./timeline";
import type { ObjInfo } from "./timeline";
import type { WSim, WUnit } from "./world";

export class Binder {
  /** object key → sim id */
  private readonly byKey = new Map<string, number>();
  /** sim id → object key, to keep one unit from answering to two ids */
  private readonly byUnit = new Map<number, string>();
  /** Bindings made, re-made after a death, and refused for want of a unit. */
  readonly counts = { bound: 0, rebound: 0, missing: 0 };

  constructor(
    private readonly sim: WSim,
    private readonly objects: ReadonlyMap<string, ObjInfo>,
  ) {}

  private alive(id: number): WUnit | undefined {
    const u = this.sim.units.get(id);
    return u && u.hp > 0 ? u : undefined;
  }

  /** The unit an id already stands for, if it still lives. */
  peek(key: string): WUnit | undefined {
    const id = this.byKey.get(key);
    return id === undefined ? undefined : this.alive(id);
  }

  /** The sim id `key` was last bound to, dead or alive — a revive names the hero it brings
   *  back by its file id, and by then our unit is a corpse the binding no longer answers for. */
  lastId(key: string): number | undefined {
    return this.byKey.get(key);
  }

  /** Bind `key` to `u` by hand — a target found by where it stood. */
  pin(key: string, u: WUnit): void {
    const old = this.byKey.get(key);
    if (old !== undefined) this.byUnit.delete(old);
    const prev = this.byUnit.get(u.id);
    if (prev !== undefined) this.byKey.delete(prev);
    this.byKey.set(key, u.id);
    this.byUnit.set(u.id, key);
  }

  /** The seat's unit for `key`, binding one if it has none. A binding to somebody ELSE's
   *  unit (a target pinned by where it stood) is no answer for the seat's own orders. */
  own(key: string, seat: number, hint = ""): WUnit | undefined {
    const had = this.byKey.get(key);
    const live = had === undefined ? undefined : this.alive(had);
    if (live && live.owner === seat) return live;
    const type = this.objects.get(key)?.type ?? "";
    const u = this.pick(seat, type) ?? (!type && hint ? this.pick(seat, hint) : undefined) ?? (!type ? this.pick(seat, "") : undefined);
    if (!u) {
      this.counts.missing++;
      return undefined;
    }
    if (had === undefined) this.counts.bound++;
    else this.counts.rebound++;
    this.pin(key, u);
    return u;
  }

  /** The oldest free unit of the seat that fits `type` (see the header). */
  private pick(seat: number, type: string): WUnit | undefined {
    let best: WUnit | undefined;
    for (const u of this.sim.units.values()) {
      if (u.owner !== seat || u.hp <= 0 || u.isIllusion || this.byUnitLive(u.id)) continue;
      if (type ? u.typeId !== type : u.building !== null) continue;
      if (!best || u.id < best.id) best = u;
    }
    return best;
  }

  /** The object key a unit is bound to, if any. */
  keyOf(id: number): string | undefined {
    const key = this.byUnit.get(id);
    return key !== undefined && this.byKey.get(key) === id ? key : undefined;
  }

  isBound(id: number): boolean {
    return this.byUnitLive(id);
  }

  /** Is this unit already somebody's binding? A binding whose id has gone stale does not hold it. */
  private byUnitLive(id: number): boolean {
    const key = this.byUnit.get(id);
    return key !== undefined && this.byKey.get(key) === id;
  }
}

export { objKey };
