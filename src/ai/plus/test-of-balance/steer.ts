import { dist, type Pt } from "./map";

// Computer+ on Test of Balance — WHERE TO RUN. One flight, not a fresh guess four times a second.
//
// The step back used to be chosen from nothing every pass: sixteen directions, one step out, the one
// farthest from the nearest monster. Between two monsters the best direction turned round as the hero
// moved, so it ran back and forth between them; and a step that ENDED on open ground was taken even
// with a cliff in the way, so it ran on the spot against one (the developer, 2026-12-24). So a flight
// now REMEMBERS: it keeps a goal until it gets there, turning round costs something, the whole way
// there is asked and not only the end of it, a direction it made no ground in is dropped, and a hero
// that can get out nowhere stops trying and fights.
//
// Plain functions of what they are told, so the rules can be pinned headless
// (tools/tests/ai-plus-balance-test.cjs). Every number is OURS.

/** What a flight remembers. Plain data on the seat's brain, so a saved game keeps it. */
export interface Flight {
  /** When it was last asked: a flight not asked about for `FORGET` is over. */
  at: number;
  /** The bearing it is on, and the spot it is running for. */
  angle: number | null;
  goal: Pt | null;
  goalAt: number;
  /** Where the hero was at the last look at its progress. */
  mark: Pt;
  markAt: number;
  /** Bearings it made no ground in, and until when they are out. */
  bad: Array<{ angle: number; until: number }>;
  /** Looks in a row that showed no progress. */
  misses: number;
  /** Until when it has given up running (`CORNERED`). */
  corneredUntil: number;
}

export const newFlight = (): Flight => ({
  at: -Infinity, angle: null, goal: null, goalAt: 0, mark: { x: 0, y: 0 }, markAt: 0, bad: [], misses: 0, corneredUntil: -Infinity,
});

/** A monster to run from; `reach`: how near it has to be to hit. */
export type Chaser = Pt & { reach: number };

const DIRS = 16;
/** How far ahead a flight looks, how often along the way, and the least open ground worth taking. */
const LOOK = 620;
const SAMPLE = 62;
const LEAST = 150;
const FORGET = 1.5;
/** A goal is kept this long, unless it is reached or a monster gets to it first. */
const KEEP = 1.2;
const ARRIVED = 110;
/** What turning costs: this much each way, so a full reversal is twice it. */
const COMMIT = 190;
/** No progress: less than this in this long. The bearing is out for a while. */
const STUCK_LOOK = 0.75;
const STUCK_MOVE = 55;
const BAD_FOR = 2.5;
const BAD_ARC = Math.PI / 4;
/** This many looks in a row without progress and it is CORNERED: it fights for this long. */
const GIVE_UP = 3;
const CORNERED = 1.5;

const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** The nearest `p` comes to the way from `a` to `b`, and how far along that is (0..1). */
function pass(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { d: dist(p, { x: a.x + dx * t, y: a.y + dy * t }), t };
}

/**
 * THE NEXT SPOT to run for, or null when there is nowhere (cornered, or walled in).
 *
 * `open` says whether ground can be stood on; `worth` is what the map adds to a spot and the way
 * there (the pillar's heal, the wall, a trap).
 */
export function flee(f: Flight, clock: number, hero: Pt, foes: readonly Chaser[], open: (x: number, y: number) => boolean, worth: (end: Pt, mid: Pt) => number): Pt | null {
  if (clock < f.corneredUntil) return null;
  if (clock - f.at > FORGET) Object.assign(f, newFlight());
  // A gap in the asking (it stood to shoot, or cast) is not a hero that could not move.
  if (clock - f.at > 0.4) {
    f.mark = { x: hero.x, y: hero.y };
    f.markAt = clock;
  }
  f.at = clock;
  f.bad = f.bad.filter((b) => b.until > clock);
  if (clock - f.markAt >= STUCK_LOOK) {
    if (f.angle !== null && dist(hero, f.mark) < STUCK_MOVE) {
      f.bad.push({ angle: f.angle, until: clock + BAD_FOR });
      f.angle = null;
      f.goal = null;
      if (++f.misses >= GIVE_UP) {
        f.misses = 0;
        f.bad = [];
        f.corneredUntil = clock + CORNERED;
        return null;
      }
    } else f.misses = 0;
    f.mark = { x: hero.x, y: hero.y };
    f.markAt = clock;
  }
  const goal = f.goal;
  if (goal && clock - f.goalAt < KEEP && dist(hero, goal) > ARRIVED
    && !foes.some((m) => dist(m, goal) < m.reach + 150 && dist(m, goal) < dist(hero, goal))) return goal;

  let best: { p: Pt; a: number } | null = null;
  let bestV = -Infinity;
  for (let i = 0; i < DIRS; i++) {
    const a = (i / DIRS) * Math.PI * 2;
    const ux = Math.cos(a), uy = Math.sin(a);
    let reach = 0;
    for (let d = SAMPLE; d <= LOOK && open(hero.x + ux * d, hero.y + uy * d); d += SAMPLE) reach = d;
    if (reach < LEAST) continue;
    const p = { x: hero.x + ux * reach, y: hero.y + uy * reach };
    let nearest = 900;
    let v = reach * 0.35;
    for (const m of foes) {
      nearest = Math.min(nearest, dist(m, p));
      // Running PAST one: the way there comes nearer to it than the hero is now, inside its reach.
      const by = pass(m, hero, p);
      const berth = m.reach + 120;
      if (by.t > 0.1 && by.d < berth) v -= (berth - by.d) * 2.5;
    }
    v += nearest + worth(p, { x: (hero.x + p.x) / 2, y: (hero.y + p.y) / 2 });
    if (f.angle !== null) v += COMMIT * Math.cos(a - f.angle);
    if (f.bad.some((b) => turn(a, b.angle) < BAD_ARC)) v -= 900;
    if (v > bestV) {
      bestV = v;
      best = { p, a };
    }
  }
  if (!best) return null;
  f.goal = best.p;
  f.goalAt = clock;
  f.angle = best.a;
  return best.p;
}
