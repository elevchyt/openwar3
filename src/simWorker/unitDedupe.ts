// A snapshot's units, sent only when they changed (docs/sim-worker.md).
//
// A LAN payload carries every unit the recipient can see, whole, every time — most of Mini RPG's
// are monsters standing in the forest, and each payload was ~150 KB of objects the page made and
// threw away twenty times a second (its heap grew ~3.5 MB a second between collections, on a
// phone's 32-bit renderer with little room). Between a page and its own worker the unchanged ones
// are named instead (`sameUnits`), and the page puts its last copy of each back before the payload
// is taken.

import type { UnitSnapshot, WorldSnapshot } from "../game/snapshot";

type Deduped = WorldSnapshot & { sameUnits?: number[] };

/** WORKER: drop the units that are as they were last sent; name them in `sameUnits`. */
export class UnitDedupe {
  private last = new Map<number, string>();

  apply(snap: WorldSnapshot): void {
    const next = new Map<number, string>();
    const changed: UnitSnapshot[] = [];
    const same: number[] = [];
    for (const u of snap.units) {
      const key = JSON.stringify(u);
      next.set(u.id, key);
      if (this.last.get(u.id) === key) same.push(u.id);
      else changed.push(u);
    }
    this.last = next;
    if (!same.length) return;
    snap.units = changed;
    (snap as Deduped).sameUnits = same;
  }
}

/** PAGE: the units a payload named as unchanged, put back from the last copy. */
export class UnitRestore {
  private last = new Map<number, UnitSnapshot>();

  apply(snap: WorldSnapshot): void {
    const same = (snap as Deduped).sameUnits;
    if (same) {
      for (const id of same) {
        const u = this.last.get(id);
        if (u) snap.units.push(u);
      }
      delete (snap as Deduped).sameUnits;
    }
    const next = new Map<number, UnitSnapshot>();
    for (const u of snap.units) next.set(u.id, u);
    this.last = next;
  }
}
