// Actions per minute, per player — the figure the observer HUD's resource table prints
// (issue #168) and the metrics strip's `/apm`.
//
// WHAT counts is every command the authority ACCEPTS (`Authority.execute`), whoever issued it:
// a person's click, a computer's order, a rally, a cast, an autocast toggle, a build, a train,
// a research, a cancel — AND every SELECTION the player makes (a click, a drag box, a control
// group set or recalled, Tab, the hero bar, F8), which reaches the authority as the stateless
// `select` command for exactly this reason (RtsController.selectionAction). That is the
// replay tools' definition: what a player DID, in the actions it took, not in the units it
// touched.
//
// Which is why an action is a GESTURE and not a command. A right-click with twelve units
// selected is twelve `order` commands, one per unit, issued in one go — and it is one action.
// So the meter notes at most one action per player per GESTURE KEY: the authority's is the
// step clock (`sim.elapsed`), the same for every command one click sends, a peer's included —
// they reach the host together; two separate gestures inside one sim step (1/60 s) would be
// read as one, which no hand can make. A LAN client's own meter cannot use its clock, which is
// the last snapshot's and stands still for several frames, so it keys on the synchronous run
// of code the commands were sent from (`gestureKey`).
//
// HOW it is averaged is OURS: nothing in the install defines APM. A rolling window of the last
// `WINDOW` seconds of game time reads as "how busy is this player NOW", which is what a watcher
// wants from a live table; a whole-match average flattens every fight into the opening. Before
// a full window has passed the count is scaled up to a minute from the time that HAS passed,
// with a floor of `MIN_SPAN` so the first click of the match does not read as 6000 APM.

let gestureSeq = 0;
let gestureOpen = false;

/** A number that is the SAME for every call made in one synchronous run of code — one input
 *  event's handler, which is where every command a single click or key press sends is issued —
 *  and different in the next. */
export function gestureKey(): number {
  if (!gestureOpen) {
    gestureOpen = true;
    gestureSeq++;
    queueMicrotask(() => {
      gestureOpen = false;
    });
  }
  return gestureSeq;
}

const WINDOW = 60; // seconds of game time the figure is taken over (ours)
const MIN_SPAN = 10; // the shortest span the early-match figure is scaled from (ours)

export class ApmMeter {
  /** Per player, the game time of every accepted action still inside the window, oldest
   *  first. Pruned on the way in, so a player's list never holds more than a minute. */
  private readonly times = new Map<number, number[]>();
  /** Per player, the gesture key of the last action noted — see the header. */
  private readonly lastGesture = new Map<number, number>();

  /** A command by `player` was accepted at game time `now`, as part of the gesture `gesture`
   *  (by default the game time itself). A second command of the same gesture is not a second
   *  action. */
  note(player: number, now: number, gesture: number = now): void {
    if (this.lastGesture.get(player) === gesture) return;
    this.lastGesture.set(player, gesture);
    let list = this.times.get(player);
    if (!list) this.times.set(player, (list = []));
    list.push(now);
    this.prune(list, now);
  }

  /** `player`'s actions per minute at game time `now`. */
  apm(player: number, now: number): number {
    const list = this.times.get(player);
    if (!list) return 0;
    this.prune(list, now);
    const span = Math.min(WINDOW, Math.max(MIN_SPAN, now));
    return Math.round((list.length * 60) / span);
  }

  private prune(list: number[], now: number): void {
    let drop = 0;
    while (drop < list.length && list[drop] <= now - WINDOW) drop++;
    if (drop) list.splice(0, drop);
  }
}
