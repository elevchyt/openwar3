// The rest of a unit's record, for the page of a worker's match (docs/sim-worker.md).
//
// A LAN client is sent the ~60 fields of a unit the drawing and the HUD were found to read
// (game/snapshot.ts) — enough for a player at another machine, and a wire that is a bill. The
// page of a worker's match is a message away and is the player's own game, so it is sent the
// REST as well: every plain value of every unit it can see, as it changes. Then whatever on the
// page reads a record — a card asking `baseSpeed`, a panel asking a hero's base attributes, a
// tooltip asking a timer — reads the worker's value and not the one the page had at the hand-over.
//
// Only values the snapshot does not already carry with rules of its own (the pose, which the page
// glides; identity, which the applier reconciles), and not the sim's own scratch that churns every
// step for a moving unit and that nothing outside the step reads.

import type { SimUnit } from "../sim/world";
import type { WorldSnapshot } from "../game/snapshot";

const SKIP = new Set([
  "id", "x", "y", "facing", "flyHeight", "typeId", "owner", "team",
  // the step's own scratch
  "prevX", "prevY", "velX", "velY", "stuckT", "stallT", "repathT", "chaseWaitT", "waitT", "repollT", "yieldT", "acquireT",
  "blockedT", "strayT", "returnStuckT", "wedgedT", "stallAnchorX", "stallAnchorY", "stuckAnchorX", "stuckAnchorY",
  "stallGap", "gaveUpGap", "returnBestDist", "chaseX", "chaseY", "chaseHX", "chaseHY", "waypoint", "stuckRetries",
]);

const plain = (v: unknown): boolean => v === null || v === undefined || typeof v === "number" || typeof v === "string" || typeof v === "boolean";

/** One unit's changes: its id, then key, value, key, value… */
export type FieldRow = unknown[];

export class FieldLane {
  /** What the page was last told of each unit it can see. */
  private told = new Map<number, Map<string, unknown>>();

  /** The rows for the units live in `snap`; a unit the page could not see last time is told whole. */
  /** Which quarter of the units the page already knows is looked at this step: the rest of a
   *  record changes slowly (the snapshot carries what moves every step), and walking every field
   *  of every unit every step was a tenth of the worker's time in a fight. A unit the page has
   *  not been told of yet is told whole at once. */
  private turn = 0;
  static readonly SPREAD = 4;

  rows(snap: WorldSnapshot, units: ReadonlyMap<number, SimUnit>): FieldRow[] {
    const out: FieldRow[] = [];
    const seen = new Set<number>();
    const turn = this.turn++ % FieldLane.SPREAD;
    for (const s of snap.units) {
      if (s.remembered) continue;
      const u = units.get(s.id);
      if (!u) continue;
      seen.add(s.id);
      let told = this.told.get(s.id);
      if (told && s.id % FieldLane.SPREAD !== turn) continue;
      if (!told) this.told.set(s.id, (told = new Map()));
      let row: FieldRow | null = null;
      for (const k in u) {
        if (SKIP.has(k)) continue;
        const v = (u as unknown as Record<string, unknown>)[k];
        if (!plain(v)) continue;
        if (told.has(k) && Object.is(told.get(k), v)) continue;
        told.set(k, v);
        (row ??= [s.id]).push(k, v);
      }
      if (row) out.push(row);
    }
    for (const id of this.told.keys()) if (!seen.has(id)) this.told.delete(id);
    return out;
  }
}

/**
 * PAGE: the rows, kept and written into the records. Kept because a record can be made again
 * under the same id after the rows reached it (the body arriving for a unit the payload made
 * is one way), and the worker only sends what CHANGED: a fresh record gets the whole of what is
 * known of its unit, the step it appears.
 */
export class FieldMirror {
  private readonly values = new Map<number, Map<string, unknown>>();
  private readonly written = new Map<number, object>();

  take(rows: readonly FieldRow[], units: ReadonlyMap<number, SimUnit>): void {
    for (const row of rows) {
      const id = row[0] as number;
      let vals = this.values.get(id);
      if (!vals) this.values.set(id, (vals = new Map()));
      const u = units.get(id) as unknown as Record<string, unknown> | undefined;
      const fresh = !!u && this.written.get(id) !== u;
      for (let i = 1; i < row.length; i += 2) {
        vals.set(row[i] as string, row[i + 1]);
        if (u && !fresh) u[row[i] as string] = row[i + 1];
      }
      if (fresh) this.write(id, u!, vals);
    }
  }

  /** Every step: a record made since it was last written gets all that is known of its unit. */
  refresh(units: ReadonlyMap<number, SimUnit>): void {
    for (const [id, vals] of this.values) {
      const u = units.get(id) as unknown as Record<string, unknown> | undefined;
      if (!u) {
        // Out of sight: the worker tells it whole again when it comes back.
        this.values.delete(id);
        this.written.delete(id);
      } else if (this.written.get(id) !== u) this.write(id, u, vals);
    }
  }

  private write(id: number, u: Record<string, unknown>, vals: Map<string, unknown>): void {
    for (const [k, v] of vals) u[k] = v;
    this.written.set(id, u);
  }
}
