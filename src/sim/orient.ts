import { angleDiff } from "./angles";

// HOW A UNIT'S BODY COMES ROUND (`UnitData` orientInterp, the editor's "Art - Orientation
// Interpolation").
//
// The game keeps TWO facings. The one that decides things — may it set off, may it swing — turns at
// the type's turn rate, radians per 0.03 s, with no ceiling. The one that is DRAWN, and that
// `GetUnitFacing` answers, chases the first along a curve picked by this column. So two units with
// one turn rate start walking and land a blow at the same moment, and look nothing alike doing it: a
// Footman (mode 0) whips round where a Grunt (5) swings round and settles.
//
// Nothing in the install says what the modes do. These numbers were MEASURED off the real 1.30.4
// client (2026-12-13, docs/turning.md): a map with one unit per mode logged `GetUnitFacing` every
// frame through half-turns, quarter-turns and reversals, and the rule below reproduces every logged
// frame to the 0.0005° the log was printed to. Dr Super Good's two figures (hiveworkshop 300224 —
// 381.95°/s for mode 0, half that for mode 1) are the first two rows' top speeds.

/** The engine's own frame for a turn, seconds. */
export const ORIENT_FRAME = 0.03;

/** One mode. Angles in radians, times in ORIENT_FRAMEs. */
interface OrientMode {
  /** Speed gained (or shed, turning back) per frame. */
  accel: number;
  /** Top speed, per frame. */
  top: number;
  /** Coming in: no faster than `top · (left / brake) ^ ease`… */
  ease: number;
  /** …from this far out. */
  brake: number;
}

const ORIENT_MODES: readonly OrientMode[] = [
  { accel: 0.07, top: 0.2, ease: 0.25, brake: 0.2 }, // 0
  { accel: 0.03, top: 0.1, ease: 0.25, brake: 0.2 }, // 1
  { accel: 0.015, top: 0.4, ease: 0.25, brake: 0.8 }, // 2 — `top` is a floor: a half-turn peaks at 0.285
  { accel: 0.005, top: 0.1, ease: 0.5, brake: 1.2 }, // 3
  { accel: 0.04, top: 0.15, ease: 0.6, brake: 1.2 }, // 4
  { accel: 0.05, top: 0.18, ease: 0.6, brake: 1.2 }, // 5
  { accel: 0.1, top: 0.3, ease: 0.4, brake: 0.8 }, // 6
  { accel: 0.003, top: 0.08, ease: 0.5, brake: 1.2 }, // 7
  { accel: 0.001, top: 0.05, ease: 0.5, brake: 1.4 }, // 8
];

/** Nearer than this and the body is simply there. */
const ORIENT_DONE = 0.001;

/** What a body turns with: the facing it shows, and the speed it is turning at (radians per
 *  ORIENT_FRAME, signed). */
export interface Body {
  facing: number;
  bodyFacing: number;
  bodyTurn: number;
}

/** One ORIENT_FRAME of a body coming round to its unit's facing. */
export function turnBody(u: Body, mode: number): void {
  const m = ORIENT_MODES[mode] ?? ORIENT_MODES[0];
  const left = angleDiff(u.bodyFacing, u.facing); // re-asked every frame: the short way may change sides mid-turn
  const far = Math.abs(left);
  if (far < ORIENT_DONE) {
    snapBody(u);
    return;
  }
  const way = Math.sign(left);
  let speed = Math.min(m.top, Math.max(-m.top, u.bodyTurn + way * m.accel));
  if (speed * way > 0) {
    let most = m.top * Math.min(1, (far / m.brake) ** m.ease);
    if (far < m.top) most *= far / m.top;
    if (Math.abs(speed) > most) speed = way * most;
  }
  u.bodyTurn = speed;
  u.bodyFacing += speed;
}

/** Put the body on its facing at once: a spawn, a body that was out of sight, `BlzSetUnitFacingEx`. */
export function snapBody(u: Body): void {
  u.bodyFacing = u.facing;
  u.bodyTurn = 0;
}
