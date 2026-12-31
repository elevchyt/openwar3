import { dist, type Pt } from "./map";

// Computer+ on Test of Balance — THE SEARING BLADE'S FIRE AURA. The blade (`I028`) makes a fire
// aura 200–500 from its hero on every third blow; it burns for three seconds, and the hero that
// walks onto it hits for 10 × its Agility with the next blow (15 × in 1.57). A computer that stood
// and swung let every one of them burn out (the developer, 2026-12-31). So it goes and gets it,
// when it can be there in time and the way is clear.
//
// Plain functions of what they are told (tools/tests/ai-plus-balance-test.cjs). What the aura is and
// when it is taken is the script's (map.ts `AURA_GLOBAL`, `AURA_TAKE`); the other numbers are OURS.

/** A body standing in the way, or ground to keep off (a trap, a spell about to land). */
export type Obstacle = Pt & { r: number };

/** Walked to this far inside the script's circle, so that a rounding does not stop it on the line. */
const INSIDE = 15;
/** Kept in hand for the turn and the first step. */
const START_UP = 0.2;
/** How far to one side of a body in the way it will step, nearest first. */
const ASIDE = [90, 170, 250];
/** Two bodies pass each other a little closer than their radii say: the grid is coarser than they are. */
const SQUEEZE = 6;
const SAMPLE = 32;

/** The nearest `p` comes to the way from `a` to `b`. */
function gap(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return dist(p, { x: a.x + dx * t, y: a.y + dy * t });
}

/** Can a body of radius `r` walk straight from `a` to `b`? One it is already against (the monster it
 *  is hitting) is in the way only if the walk goes FURTHER into it. */
export function clearLine(a: Pt, b: Pt, r: number, things: readonly Obstacle[], open: (x: number, y: number) => boolean): boolean {
  const len = dist(a, b);
  for (let d = SAMPLE; d < len + SAMPLE; d += SAMPLE) {
    const t = Math.min(1, d / (len || 1));
    if (!open(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) return false;
  }
  return !things.some((o) => {
    const near = gap(o, a, b);
    return near < o.r + r - SQUEEZE && near < dist(o, a) - 1;
  });
}

/**
 * THE NEXT SPOT to walk to for the aura, or null: it cannot be reached before it burns out, or there
 * is no clear way. Straight at it, or round one side of whatever stands between.
 */
export function auraStep(
  hero: Pt & { radius: number; speed: number }, aura: Pt & { left: number }, take: number,
  things: readonly Obstacle[], open: (x: number, y: number) => boolean,
): Pt | null {
  const budget = (aura.left - START_UP) * hero.speed;
  const far = dist(hero, aura);
  const reach = take - INSIDE;
  if (budget <= 0 || far - reach > budget) return null;
  if (far <= reach) return { x: aura.x, y: aura.y };
  /** Where a walk from `p` crosses into the circle: nothing beyond that has to be clear. */
  const edge = (p: Pt): Pt => {
    const d = dist(p, aura);
    const k = d <= reach ? 0 : (d - reach) / d;
    return { x: p.x + (aura.x - p.x) * k, y: p.y + (aura.y - p.y) * k };
  };
  if (clearLine(hero, edge(hero), hero.radius, things, open)) return { x: aura.x, y: aura.y };
  const ux = (aura.x - hero.x) / far, uy = (aura.y - hero.y) / far;
  const mid = { x: (hero.x + aura.x) / 2, y: (hero.y + aura.y) / 2 };
  for (const side of ASIDE) {
    for (const s of [side, -side]) {
      const via = { x: mid.x - uy * s, y: mid.y + ux * s };
      const end = edge(via);
      if (dist(hero, via) + dist(via, end) > budget) continue;
      if (clearLine(hero, via, hero.radius, things, open) && clearLine(via, end, hero.radius, things, open)) return via;
    }
  }
  return null;
}
