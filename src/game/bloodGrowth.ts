// A BLOODLUSTED unit is drawn bigger. `[Ablo]`'s third column is `Blo3` (AbilityMetaData,
// useSpecific "Ablo,ACbl,Afzy"), the one column of the row that is neither the attack speed nor the
// movement, and Frenzy (`Afzy`), which shares the buff group, shares it too. Picture only: the
// sim's collision, range and pathing never move.
//
// The size and the timing are the DEVELOPER's: a quarter larger over half a second, and back over
// half a second when the buff runs OUT — but at once when it is taken (a dispel, a Spell Steal)
// or the unit dies. (The stock row's `DataC1` is 0.3, not 0.25.)

/** How much larger a fully grown unit is drawn: ×1.25. */
export const BLOODLUST_GROWTH = 0.25;
/** Seconds to grow, and to shrink after the buff has run its course. */
export const BLOODLUST_GROW_TIME = 0.5;
/** How early a clock may still read when its buff is gone and it count as run out: a sim step
 *  and a snapshot's worth of not having looked. */
const EXPIRY_SLACK = 0.15;

export interface BloodGrowth {
  /** 0 = its own size … 1 = fully grown. */
  grown: number;
  /** Seconds the buff had left when last seen, run down since by our own clock (a client's
   *  record stands still between two snapshots); null = not wearing one. */
  left: number | null;
  /** The raw `timeLeft` last read, to tell a fresh reading from a stale one. */
  read: number;
}

/** One drawn frame of it. `buffs` is the unit's own list: whether a buff that is no longer there
 *  ran out or was taken off is told by the clock it had when last seen, which a LAN client
 *  receives like everybody else, so no event has to travel. */
export function stepBloodGrowth(g: BloodGrowth | undefined, buffs: readonly { group: string; timeLeft: number }[], dt: number): BloodGrowth | undefined {
  let worn: { timeLeft: number } | undefined;
  for (const b of buffs) if (b.group === "bloodlust") { worn = b; break; }
  if (worn) {
    g ??= { grown: 0, left: null, read: NaN };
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

export const bloodScale = (g: BloodGrowth | undefined): number => (g ? 1 + BLOODLUST_GROWTH * g.grown : 1);
