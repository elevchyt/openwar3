// A BLOODLUSTED unit is drawn bigger, by the row's own `Blo3` (AbilityData `DataC1` = 0.3 on
// `Ablo`, `ACbl`, `ACbb` and Frenzy's `Afzy`: ×1.3), which the buff carries as `SimBuff.grow` — so
// a map's own Bloodlust grows its units by the map's number. Picture only: the sim's collision,
// range and pathing never move.
//
// The timing is the DEVELOPER's: up over half a second, and back over half a second when the buff
// runs OUT — but at once when it is taken (a dispel, a Spell Steal) or the unit dies.

/** Seconds to grow, and to shrink after the buff has run its course. */
export const BLOODLUST_GROW_TIME = 0.5;
/** How early a clock may still read when its buff is gone and it count as run out: a sim step
 *  and a snapshot's worth of not having looked. */
const EXPIRY_SLACK = 0.15;

export interface BloodGrowth {
  /** 0 = its own size … 1 = fully grown. */
  grown: number;
  /** The buff's own `grow`, kept for the way back down. */
  by: number;
  /** Seconds the buff had left when last seen, run down since by our own clock (a client's
   *  record stands still between two snapshots); null = not wearing one. */
  left: number | null;
  /** The raw `timeLeft` last read, to tell a fresh reading from a stale one. */
  read: number;
}

/** One drawn frame of it. `buffs` is the unit's own list: whether a buff that is no longer there
 *  ran out or was taken off is told by the clock it had when last seen, which a LAN client
 *  receives like everybody else, so no event has to travel. */
export function stepBloodGrowth(g: BloodGrowth | undefined, buffs: readonly { grow?: number; timeLeft: number }[], dt: number): BloodGrowth | undefined {
  let worn: { grow?: number; timeLeft: number } | undefined;
  for (const b of buffs) if (b.grow) { worn = b; break; }
  if (worn) {
    g ??= { grown: 0, by: 0, left: null, read: NaN };
    g.by = worn.grow!;
    g.left = worn.timeLeft === g.read && g.left !== null ? g.left - dt : worn.timeLeft;
    g.read = worn.timeLeft;
    g.grown = Math.min(1, g.grown + dt / BLOODLUST_GROW_TIME);
    return g;
  }
  if (!g) return undefined;
  if (g.left !== null) {
    if (g.left - dt > EXPIRY_SLACK) return undefined; // taken with time still on it: at once
    g.left = null;
  }
  g.grown -= dt / BLOODLUST_GROW_TIME;
  return g.grown > 0 ? g : undefined;
}

export const bloodScale = (g: BloodGrowth | undefined): number => (g ? 1 + g.by * g.grown : 1);
