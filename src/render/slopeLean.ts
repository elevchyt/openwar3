/**
 * A BODY LEANS WITH THE SLOPE IT STANDS ON.
 *
 * `Units\UnitUI.slk` says how far: `maxPitch`, nose up or down, and `maxRoll`, side to side
 * ("Maximum Pitch Angle (degrees)", UI\WorldEditStrings.txt). A bear or a Raider's wolf has 45 and 10,
 * a crab 60 and 60, a Footman 10 and 10, a Town Hall 0 and 0. Drawn level, a long body on a hillside has
 * its feet in the hill: Misha in the first chapter of the orc campaign stood in the ground to her belly.
 *
 * The slope is read `elevRad` ("Elevation - Sample Radius", 20 to 50 for what walks) either side of
 * the body. That the lean is read with that radius is OURS: the files name it beside the height alone.
 */

import type { HeightSampler } from "../game/heightmap";

export const DEG = Math.PI / 180;
/** Steeper than any row lets a body lean: a bridge's side or a ledge, which is an edge and not a slope. */
const EDGE = Math.tan(60 * DEG) * 1.01;

/** How the floor climbs along x and along y at a point, each as rise over run. */
export function slopeUnder(floor: HeightSampler, x: number, y: number, radius: number, out: [number, number]): void {
  const r = radius > 0 ? radius : 20;
  const here = floor(x, y);
  const side = (h: number): number => (Math.abs(h - here) > EDGE * r ? 0 : h - here);
  out[0] = (side(floor(x + r, y)) - side(floor(x - r, y))) / (2 * r);
  out[1] = (side(floor(x, y + r)) - side(floor(x, y - r))) / (2 * r);
}

const within = (a: number, max: number): number => Math.max(-max, Math.min(max, a));

/** The turn of a body that faces `facing` on that slope: facing × pitch × roll, limits in radians. */
export function leanQuat(out: Float32Array, facing: number, slopeX: number, slopeY: number, maxPitch: number, maxRoll: number): void {
  const sz = Math.sin(facing / 2), cz = Math.cos(facing / 2);
  let sy = 0, cy = 1, sx = 0, cx = 1;
  if (slopeX || slopeY) {
    const c = Math.cos(facing), s = Math.sin(facing);
    // A model looks along +x with its left along +y, so nose UP is a turn about y the other way.
    const pitch = -within(Math.atan(slopeX * c + slopeY * s), maxPitch) / 2;
    const roll = within(Math.atan(slopeY * c - slopeX * s), maxRoll) / 2;
    sy = Math.sin(pitch), cy = Math.cos(pitch), sx = Math.sin(roll), cx = Math.cos(roll);
  }
  out[0] = cz * cy * sx - sz * sy * cx;
  out[1] = cz * sy * cx + sz * cy * sx;
  out[2] = sz * cy * cx - cz * sy * sx;
  out[3] = cz * cy * cx + sz * sy * sx;
}
