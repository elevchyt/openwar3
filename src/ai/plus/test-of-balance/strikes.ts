import { dist, type Pt } from "./map";

// Computer+ on Test of Balance — OUT FROM UNDER A SPELL. From day 7 the bosses throw spells at the
// ground, and with `udg_SpellFactor` at 1 (v1.29; v1.24 left it at 0, so there they did nothing)
// each is 500 before the day's factor: Flame Strike in a circle of 175 after a second and a half of
// smoke, a Stampede whose lizards come fourteen a second down lanes of their own for twenty. A
// person steps aside. So does this: what is coming is on the screen — the smoke, the fire, the lizard
// running — and the nearest spot it will miss is where the hero goes.
//
// Plain functions of what they are told (tools/tests/ai-plus-balance-test.cjs). Numbers are OURS.

/** Ground about to be hurt: a circle, or the lane a body is running down (`len` ahead of it). */
export type Strike = Pt & { r: number; dirX?: number; dirY?: number; len?: number };

/** Clear of the edge by this much, a hero's own body included. */
const CLEAR = 48;
/** How far aside it will step; past this it would be hit on the way whatever it did. */
const STEP_MAX = 720;
/** How far ahead a walk is asked about: a second of it. */
const LOOK_IN = 300;
const STEP = 30;
const BEARINGS = 16;

/** Does this strike reach a body at `p`, `margin` round it? */
export function strikes(s: Strike, p: Pt, margin = CLEAR): boolean {
  if (s.len === undefined) return dist(s, p) < s.r + margin;
  const along = (p.x - s.x) * s.dirX! + (p.y - s.y) * s.dirY!;
  if (along < -s.r || along > s.len) return false; // behind it, or farther off than it matters yet
  return Math.abs((p.y - s.y) * s.dirX! - (p.x - s.x) * s.dirY!) < s.r + margin;
}

/** The nearest open ground nothing is about to land on, or null: already clear of it all, or no
 *  such spot within a step's reach. */
export function sidestep(at: Pt, all: readonly Strike[], open: (x: number, y: number) => boolean): Pt | null {
  if (!all.some((s) => strikes(s, at))) return null;
  for (let d = STEP; d <= STEP_MAX; d += STEP) {
    for (let i = 0; i < BEARINGS; i++) {
      const a = (i / BEARINGS) * Math.PI * 2;
      const p = { x: at.x + Math.cos(a) * d, y: at.y + Math.sin(a) * d };
      if (open(p.x, p.y) && open((p.x + at.x) / 2, (p.y + at.y) / 2) && !all.some((s) => strikes(s, p))) return p;
    }
  }
  return null;
}

/** Would the first steps of a straight walk from `from` to `to` end under a CIRCLE still to land?
 *  Only the ground just ahead is asked about; a lane is not (its beast is past before the hero is). */
export function intoStrike(all: readonly Strike[], from: Pt, to: Pt): boolean {
  const len = dist(from, to);
  if (len <= 0) return false;
  for (let d = Math.min(STEP, len); d <= Math.min(LOOK_IN, len); d += STEP) {
    const p = { x: from.x + ((to.x - from.x) / len) * d, y: from.y + ((to.y - from.y) / len) * d };
    if (all.some((s) => s.len === undefined && strikes(s, p))) return true;
  }
  return false;
}
