// HOW OFTEN THE RULES RUN. The sim steps MATCH_HZ times a second of game time and the screen draws
// the bodies between its steps (RtsController.interpolate), so motion is as smooth as the display
// while the world costs a third of what it did at 60. Both numbers are ours: no file of the game's
// says how often its own world steps.
//
// The one machine that still steps at 60 is a LAN CLIENT: its step runs no rules, only draws the
// host's payloads (game/poseInterp.ts), and 60 is what that clock was measured at.

/** Steps a second in a match this machine runs the rules of: single player, a LAN host, a headless
 *  match, a recording. Every rule runs on the step's own `dt`, and the allowances that are per
 *  step are scaled to it (SimWorld.stepMul). */
export const MATCH_HZ = 20;

/** Steps a second on a LAN client — and in every match before `ReplayHeader.simHz` existed, so a
 *  replay that names no rate was recorded at this one and plays at it. */
export const CLIENT_HZ = 60;

/** Seconds of game time in one step. At a match's rate it is a billionth of a second over: most of
 *  the game's clocks are whole numbers of twentieths, 0.05 is not a number a float can hold, and
 *  without it a clock of 0.5 s missed zero by a hair and ran a step more, 0.55. The rate old
 *  replays were recorded at keeps the step they were recorded with. */
export const stepSeconds = (hz: number): number => 1 / hz + (hz === CLIENT_HZ ? 0 : 1e-9);
