// Timer dialogs — the countdown windows (Phase 7.21 — issue #33; see docs/triggers.md).
//
// The little panel WC3 hangs top-right: "Remaining  00:01:59", "Next Level  00:00:23",
// "Hero Revives In  00:00:42". Every TD and AoS puts one up, and — the reason this is a MELEE
// leftover rather than a custom-map nicety — **blizzard.j's own melee library builds two of
// them and we were silently throwing both away**:
//
//     // MeleeInitVictoryDefeat (Scripts\Blizzard.j)
//     set bj_finishSoonTimerDialog = CreateTimerDialog(null)          // tournament "finish soon"
//     …per playing slot…
//     set bj_crippledTimer[index]       = CreateTimer()
//     set bj_crippledTimerWindows[index] = CreateTimerDialog(bj_crippledTimer[index])
//     call TimerDialogSetTitle(bj_crippledTimerWindows[index], MeleeGetCrippledTimerMessage(indexPlayer))
//
// The CRIPPLED window is a real melee rule our engine already *computes* and never showed:
// lose your last main hall while you still hold other structures and blizzard.j starts a
// 120 s timer (bj_MELEE_CRIPPLE_TIMEOUT) — build a new hall before it drains or you are
// REVEALED to every opponent. MeleeCheckForCrippledPlayers already runs here (it rides the
// death / construct-cancel / construct-finish events, and its structure counts came in with
// 7.3), so the state was correct; the player just could not see the clock ticking.
//
// Its title is set too early to show, and that is the game's own quirk: MeleeInitVictoryDefeat
// runs during MAP INITIALIZATION, where the engine drops a timer window's title and colours, so
// the window a player sees reads "Remaining" (TimerDialog.fdf's default) and never "Build Town
// Hall". Measured on the real 1.30.4 client; docs/triggers.md 7.21.
//
// Two shapes worth naming, both read off the sources:
//
//  • A timerdialog HOLDS NO TIME. It is a view onto a `timer` — the engine reads that
//    timer's remaining every frame. That is why CreateTimerDialog takes the timer, and why
//    blizzard.j can create the window at map init and only TimerStart the timer two minutes
//    into the game.
//  • A dialog over a NULL timer is legal, and blizzard.j depends on it: bj_finishSoonTimerDialog
//    is `CreateTimerDialog(null)` — "it has no timer because it is driven by real time
//    (outside of the game state to avoid desyncs)". It shows whatever
//    TimerDialogSetRealTimeRemaining last put in it, so it must not crash on the null.

import type { NativeCtx, Runtime, TimerDialogObj, TimerObj } from "../runtime";
import { asInt, asNum, asStr, jBool, jHandle, JNULL, truthy, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);
/** WRITE the window — every copy of it the caller is speaking to (jass/seatScreens.ts). */
function edit(c: NativeCtx, v: JassValue, fn: (d: TimerDialogObj) => void): JassValue {
  const d = c.rt.data<TimerDialogObj>(v);
  if (!d) return JNULL;
  for (const copy of c.rt.screens.writes(c.rt, d)) {
    fn(copy);
    copy.revision++;
  }
  return JNULL;
}

/** Pack an (r, g, b, a) quad — each 0–255, as the natives take them — into 0xAARRGGBB,
 *  the same form TextTagObj and the leaderboard already use. */
const rgba = (a: JassValue[], i: number): number =>
  (((asInt(a[i + 3]) & 0xff) << 24) | ((asInt(a[i]) & 0xff) << 16) | ((asInt(a[i + 1]) & 0xff) << 8) | (asInt(a[i + 2]) & 0xff)) >>> 0;

/** A title or colour given during map initialization is lost, like a show asked for there
 *  (Runtime.mapInitializing): the window keeps the FDF's own until a later call sets it. */
const dress = (c: NativeCtx, v: JassValue, fn: (d: TimerDialogObj) => void): JassValue =>
  c.rt.mapInitializing ? JNULL : edit(c, v, fn);

export function registerTimerDialogNatives(rt: Runtime): void {
  def(rt, "CreateTimerDialog", (c, a) => {
    // The timer may be null (see the header) — a real-time dialog, not an error.
    const t = c.rt.data<TimerObj>(a[0]);
    const d: TimerDialogObj = {
      handleId: 0,
      timerId: t?.handleId ?? 0,
      title: null, // null = keep the FDF's own text, "Remaining"
      titleColor: null, // null = keep the FDF's own font colour
      timeColor: null,
      speed: 1,
      displayed: false, // CreateTimerDialog does NOT show it — TimerDialogDisplay does
      realTimeRemaining: 0,
      revision: 0,
    };
    d.handleId = c.rt.handles.alloc(d);
    c.rt.timerDialogs.push(d);
    return jHandle(d.handleId, "timerdialog");
  });
  def(rt, "DestroyTimerDialog", (c, a) => {
    const d = c.rt.data<TimerDialogObj>(a[0]);
    if (d) {
      const i = c.rt.timerDialogs.indexOf(d);
      if (i >= 0) c.rt.timerDialogs.splice(i, 1);
      c.rt.screens.drop(d.handleId);
      c.rt.handles.free(d.handleId);
    }
    return JNULL;
  });
  def(rt, "TimerDialogSetTitle", (c, a) => dress(c, a[0], (d) => (d.title = asStr(a[1]))));
  def(rt, "TimerDialogSetTitleColor", (c, a) => dress(c, a[0], (d) => (d.titleColor = rgba(a, 1))));
  def(rt, "TimerDialogSetTimeColor", (c, a) => dress(c, a[0], (d) => (d.timeColor = rgba(a, 1))));
  // TimerDialogSetSpeed scales the DISPLAY, not the timer — a dialog can run its numbers
  // faster than the clock behind it. 0 would freeze the readout, which no script wants and
  // which would read as a bug, so it is ignored (the engine's own default is 1.0).
  def(rt, "TimerDialogSetSpeed", (c, a) => {
    const s = asNum(a[1]);
    return s > 0 ? edit(c, a[0], (d) => (d.speed = s)) : JNULL;
  });
  // A show asked for during map initialization never reaches the screen (Runtime.mapInitializing).
  def(rt, "TimerDialogDisplay", (c, a) => {
    const on = truthy(a[1]);
    if (on && c.rt.mapInitializing) return JNULL;
    // The windows stand in the order they were FIRST shown, not made: the list is the order.
    const d = c.rt.data<TimerDialogObj>(a[0]);
    if (d && on && !d.shown) {
      d.shown = true;
      const i = c.rt.timerDialogs.indexOf(d);
      if (i >= 0) c.rt.timerDialogs.push(...c.rt.timerDialogs.splice(i, 1));
    }
    return edit(c, a[0], (copy) => (copy.displayed = on));
  });
  def(rt, "IsTimerDialogDisplayed", (c, a) => {
    const d = c.rt.data<TimerDialogObj>(a[0]);
    return jBool(!!d && c.rt.screens.asked(c.rt, d).displayed);
  });
  def(rt, "TimerDialogSetRealTimeRemaining", (c, a) => edit(c, a[0], (d) => (d.realTimeRemaining = asNum(a[1]))));
  // The whole "…ForPlayer" family is blizzard.j gating on GetLocalPlayer() and then calling
  // TimerDialogDisplay, so `displayed` IS local visibility — nothing extra to implement.
}
