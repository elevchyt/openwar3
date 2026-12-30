import { Mulberry32Stream } from "../sim/streams";

// WHERE EVERYBODY STARTS.
//
// A melee map does not seat player 1 at start location 1. Its config() asks for
// `MAP_PLACEMENT_TEAMS_TOGETHER`, in common.j's own words "random with allies next to each other",
// and the ENGINE deals the start locations out before the match: any player may land on any of the
// map's starts, the ones nobody's row was on included. Which starts are "next to each other" is the
// map's to say, start by start: the w3i's two ally priority masks (the World Editor's Ally Start
// Location Priorities), which config() repeats as `SetStartLocPrio(start, i, other, HIGH)`. On Lost
// Temple they are the ring 0-1-2-3, so allies never land on opposite corners.
//
// A player whose start the map FIXED (w3i "Fixed Start Position", `ForcePlayerStartLocation`) stays
// on it. A map with custom forces is left alone (mapInfo.ts): who stands where is its design.
//
// Rolled ONCE, by whoever builds the match (the Custom Game screen, a LAN host), and carried in the
// match's own config, so a LAN client and a replay start where the match did.

/** What the map says about one of its starts. Absent = this map does not deal its starts out. */
export interface StartRule {
  /** This player always starts here. */
  fixed?: boolean;
  /** Bit masks over the starts (a start's bit is its player's id): where an ally should go. */
  high: number;
  low: number;
}

export interface StartPlace {
  id: number;
  startX: number;
  startY: number;
  start?: StartRule;
}

/** Deals tried before settling for the best one seen: a team can be cut in half by the teams
 *  placed before it (three pairs round a ring of six), and a fresh deal is the way out. OURS. */
const DEALS = 200;

/** Which start each seat gets, by seat id; empty when the map keeps its players where they are. */
export function dealStarts(
  seats: ReadonlyArray<{ id: number; team: number }>,
  places: readonly StartPlace[],
  seed: number,
  together: boolean,
): Map<number, StartPlace> {
  if (!places.some((p) => p.start)) return new Map();
  const at = new Map(places.map((p) => [p.id, p]));
  const pinned = new Map<number, StartPlace>();
  for (const s of seats) {
    const own = at.get(s.id);
    if (own?.start?.fixed) pinned.set(s.id, own);
  }
  const free = places.filter((p) => !p.start?.fixed);
  const loose = seats.filter((s) => at.has(s.id) && !pinned.has(s.id));
  // Mixed, because two matches' seeds may be neighbours and a small one starts the stream alike.
  const rng = new Mulberry32Stream(Math.imul(seed ^ (seed >>> 16), 0x85ebca6b));
  const shuffled = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const near = (a: StartPlace, b: StartPlace, mask: "high" | "low"): boolean =>
    !!(((a.start?.[mask] ?? 0) >>> b.id) & 1) || !!(((b.start?.[mask] ?? 0) >>> a.id) & 1);
  const size = (team: number): number => seats.filter((s) => s.team === team).length;

  let best = new Map<number, StartPlace>();
  let bestApart = Infinity;
  for (let n = 0; n < DEALS; n++) {
    const deal = new Map(pinned);
    const left = shuffled(free);
    let apart = 0;
    // The largest team first: it is the one that needs a run of neighbours.
    const order = together ? shuffled(loose).sort((a, b) => size(b.team) - size(a.team) || a.team - b.team) : shuffled(loose);
    for (const s of order) {
      const mates = together ? seats.filter((o) => o.team === s.team && deal.has(o.id)).map((o) => deal.get(o.id)!) : [];
      let pick = left.findIndex((p) => mates.some((m) => near(m, p, "high")));
      if (pick < 0 && mates.length) {
        apart++;
        pick = left.findIndex((p) => mates.some((m) => near(m, p, "low")));
        if (pick < 0) pick = nearest(left, mates);
      }
      const [p] = left.splice(Math.max(0, pick), 1);
      if (p) deal.set(s.id, p);
    }
    if (apart < bestApart) [best, bestApart] = [deal, apart];
    if (!bestApart) break;
  }
  return best;
}

/** The free start closest to any of a team's. */
function nearest(left: readonly StartPlace[], mates: readonly StartPlace[]): number {
  let best = -1;
  let bestD = Infinity;
  left.forEach((p, i) => {
    for (const m of mates) {
      const d = Math.hypot(p.startX - m.startX, p.startY - m.startY);
      if (d < bestD) [best, bestD] = [i, d];
    }
  });
  return best;
}

/** `seats` with the dealt start written on each, and `placed` to say so (SlotConfig.placed). */
export function withDealtStarts<T extends { id: number; team: number; startX: number; startY: number }>(
  seats: readonly T[],
  places: readonly StartPlace[],
  seed: number,
  together: boolean,
): Array<T & { placed?: boolean }> {
  const deal = dealStarts(seats, places, seed, together);
  return seats.map((s) => {
    const p = deal.get(s.id);
    return p ? { ...s, startX: p.startX, startY: p.startY, placed: true } : s;
  });
}
