/**
 * The clockwise cooldown sweep drawn over a command button, an inventory slot and a hero bar's
 * ability icons — ONE look for all of them, so it is stated once.
 *
 * What the developer measured on the real client (a Summon Hawk on cooldown, issue: "the
 * overlay is blue, a bit transparent, and it has a white edge on the line that is moving
 * clockwise"): the part still to run is a flat DARK BLUE, read off the screenshot at
 * rgb(32, 40, 101) over a dark icon with the icon's detail still faintly through it, so about
 * three quarters opaque; the part already run is clear and grows clockwise from twelve
 * o'clock; and the edge between them is a thin light line. FILL_RGBA is that colour taken back
 * out of the blend; EDGE is the line, a hard wedge of EDGE_DEG — thin enough to read as a
 * line at the rim and to vanish under the seconds count in the middle. The values are fitted
 * to the developer's screenshot, not read out of any file.
 *
 * Not the 1.30.4 install's own art: `UI\Feedback\Cooldown\UI-Cooldown-Indicator.mdx` is four
 * quadrant quads of `cooldown.blp`, which is BLACK at alpha 153 (60 %), plus `star4.blp` as an
 * additive light-blue (0.41, 0.60, 1.0) flash in its Death clip — the "ready" glint. The flat
 * 62 % black this replaces was that texture's colour; the reference client draws blue.
 */
const FILL_RGBA = "rgba(34, 44, 130, 0.76)";
const EDGE_RGBA = "rgba(235, 240, 255, 0.9)";
const EDGE_DEG = 2;

/** The CSS `background` for a sweep `elapsedDeg` of the way round (0 = just started). */
export function cooldownSweep(elapsedDeg: number): string {
  // To a quarter of a degree, finer than a button can show: a long cooldown is not repainted on
  // every frame for a move nobody can see.
  const a = Math.round(Math.max(0, Math.min(360, elapsedDeg)) * 4) / 4;
  const b = Math.min(360, a + EDGE_DEG);
  return `conic-gradient(transparent 0deg ${a}deg, ${EDGE_RGBA} ${a}deg ${b}deg, ${FILL_RGBA} ${b}deg 360deg)`;
}

/** How far ahead of the last told value a sweep may be drawn (seconds of game): two of the rules'
 *  steps (game/simRate.ts), so one telling that comes late does not stop it. Ours. */
const SWEEP_LEAD = 0.1;

/**
 * One button's cooldown as it is DRAWN. The rules count a cooldown down 20 times a second
 * (game/simRate.ts), and drawn as told a 1-second one went round in 20 jumps of 18 degrees (Test of
 * Balance's Essence of Blight). So the sweep runs on the frames' own game time and is held to what
 * it was last told: never behind it, and never more than SWEEP_LEAD ahead.
 *
 * It needs no name for what is in the slot: a value that went UP is another cooldown, and one that
 * is lower than what is drawn is caught up with at once.
 */
export class SweepClock {
  private told = 0;
  private left = 0;
  private at = 0;

  /** Seconds left to draw, for `told` seconds left on the rules' clock, at `now` on a clock of game
   *  seconds that stands still while the world does. */
  run(told: number, now: number): number {
    const ran = this.left - (now - this.at);
    this.left = told > this.told ? told : Math.max(0, told - SWEEP_LEAD, Math.min(told, ran));
    this.told = told;
    this.at = now;
    return this.left;
  }
}

/** The sweep for a cooldown with `left` of its seconds to run, `frac` of the whole, drawn by its
 *  button's own clock. */
export function runningSweep(clock: SweepClock, left: number, frac: number, now: number): string {
  return cooldownSweep((1 - frac * (clock.run(left, now) / left)) * 360);
}
