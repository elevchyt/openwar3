import { Capacitor } from "@capacitor/core";
import { matchHost, virtualMouse } from "./gamepad";

// TOUCH CONTROLS — the Android app's hands (docs/android.md), and any touch-only screen's.
//
// Warcraft III has no touch input at all, so the GESTURES are the developer's (the Android
// port's brief) and every one of them is a MOUSE gesture said with fingers:
//
//   one finger, tap ................ left click
//   two fingers, tap ............... right click (at the first finger; at the middle of the two
//                                    when they land together)
//   tap, then tap and HOLD ......... left button held down — drag it for a selection box
//   tap, tap (quick) ............... double left click — every unit of that type on screen
//   one finger, drag ............... the middle button held — WC3's drag-pan; on a menu, a
//                                    scroll of the list under the finger
//   two fingers, move .............. in a match, drag and zoom the map at once, each finger
//                                    holding its own point of the ground; on a menu, the wheel
//   minimap, drag .................. the view follows the finger — only the view: no button
//                                    goes down (a TAP there is the left click it is anywhere)
//
// The two-finger map gesture is the one thing NOT said as a mouse: the wheel zooms in rungs and
// the middle button pans by a rate, and neither can keep a finger on its point of the map. It
// speaks to the camera directly (`touchGrab`/`touchDrag`, render/mapViewer.ts), which solves for
// the view that puts both held points back under their fingers, within the limits the mouse has.
//
// It does not invent a second input path. Every gesture is replayed through the GAMEPAD's drawn
// cursor (`virtualMouse`, ui/gamepad.ts) — the same hit test, the same pointer/mouse/click
// events, the same `cursor:`-reading image the pad and the locked mouse already use — so every
// handler in the game sees an ordinary mouse and nothing downstream knows a finger was
// involved. What this file owns is only the DECISION: which mouse gesture a touch was.
//
// The browser's own reading of a touch is stopped at the window before anything sees it: the
// trusted `pointerType: "touch"` pointer events (which would otherwise arrive as button 0 on
// every handler, a drag as a selection box) and the compatibility mouse events, and the page
// refuses the browser's pan and zoom (`touch-action: none`, style.css `.touch-controls`).

/** A tap that moved further than this was a drag. Ours. */
const TAP_SLOP = 12;
/** A second touch inside this window after a tap is the second half of a double tap. Ours. It
 *  is measured between the touches' own `timeStamp`s — when the finger moved, not when a busy
 *  frame got round to the handler — so a match drawing slowly does not shrink it. */
const DOUBLE_MS = 350;
/** …and within this distance of the first. A finger is not a mouse: the second tap lands a
 *  few pixels off the first, which is why the second click is snapped onto it. */
const DOUBLE_SLOP = 40;
/** A second touch held this long is not the quick half of a double tap. Measured between the
 *  touches' own timestamps when the finger lifts — never with a timer, which a busy frame can
 *  run AFTER the lift it was racing (the double tap then read as a hold and lost its second
 *  click). Held still and let go, it is one plain click; moved, it is the held left button. */
const HOLD_MS = 250;
/** Two fingers that land within this of each other land TOGETHER: the click goes between them. */
const TOGETHER_MS = 120;
/** How far two fingers must spread, close or slide before they are a pinch, not a tap. */
const PINCH_SLOP = 24;
/** Pixels of spread per wheel notch. */
const PINCH_NOTCH = 36;
/** How often the drawn cursor is looked after between touches (`keepCursor`). Ours. */
const KEEP_CURSOR_MS = 200;

type Mode =
  | "idle"
  | "pending" // one finger down, not yet a tap or a drag
  | "second" // a finger down inside a double-tap window, not yet a tap or a hold
  | "pan" // the middle button is held
  | "minimap" // a finger on the minimap moves the view
  | "scroll" // a drag on a menu: the list under the finger scrolls
  | "hold" // the left button is held
  | "two" // two fingers down, not yet a tap or a pinch
  | "pinch" // two fingers hold the map (the touch camera); off a match, the wheel
  | "done"; // the gesture is spent; wait for every finger to come up

const NO_MODS = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

let on = false;
let mode: Mode = "idle";
/** The finger the gesture is about, and where it started and last was. */
let first = -1;
let startX = 0;
let startY = 0;
let lastX = 0;
let lastY = 0;
let startAt = 0;
/** The second finger of a two-finger gesture. */
let second = -1;
let secondX = 0;
let secondY = 0;
let secondAt = 0;
/** Finger spread when the pinch began, and the notches already sent (the menu's wheel pinch). */
let spread0 = 0;
let notches = 0;
/** The pinch holds the map (the touch camera) rather than turning the wheel. */
let mapPinch = false;
/** The last completed single tap, for the double tap. `mine`: it was on a gold mine and
 *  clicked nothing (`onEnd`), so its double tap is the mine's ONE click. */
let lastTap: { x: number; y: number; at: number; mine?: boolean } | null = null;
/** The scrollable box a menu drag moves. */
let scrollEl: Element | null = null;
/** Where the drawn cursor stood before the latest gesture moved it — the point the HUD's Right
 *  Click button aims at, since tapping that button moved the cursor onto the button itself. */
let before: { x: number; y: number } | null = null;
/** Has the cursor been put up yet, by a finger or by `keepCursor`? */
let cursorUp = false;

/** Are the touch controls in charge? The Android app on a device with a touch screen (a TV box
 *  played with a gamepad has none, and gets no finger buttons — ui/gamepad.ts pairs its pad by
 *  itself); a browser whose ONLY pointer is a finger; and `?touch` for testing on a desktop
 *  under touch emulation. */
export function touchControlsOn(): boolean {
  return on;
}

function wanted(): boolean {
  if (Capacitor.isNativePlatform()) return navigator.maxTouchPoints > 0;
  if (new URLSearchParams(location.search).has("touch")) return true;
  return matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
}

function touchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i++) if (list[i].identifier === id) return list[i];
  return null;
}

function spread(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function click(x: number, y: number, button: 0 | 2, clicks: number): void {
  virtualMouse.moveTo(x, y, 0, 0);
  virtualMouse.press(button, NO_MODS, clicks);
  virtualMouse.release(button, NO_MODS, clicks);
  if (button === 2) virtualMouse.contextMenu(NO_MODS);
}

/** Start holding the left button at the touch's START — the box is drawn from where the finger
 *  went down, not from where it had wandered to when the hold was recognised. */
function beginHold(): void {
  mode = "hold";
  virtualMouse.moveTo(startX, startY, 0, 0);
  virtualMouse.press(0, NO_MODS, 1);
  if (lastX !== startX || lastY !== startY) virtualMouse.moveTo(lastX, lastY);
  lastTap = null;
}

/** Is the finger on the game world itself — not the console, a button or a dialog over it? */
function onWorld(x: number, y: number): boolean {
  const top = document.elementsFromPoint(x, y).find((el) => el.id !== "gamepad-veil" && !el.classList.contains("gamepad-cursor"));
  return top?.id === "map"; // the match's canvas (index.html)
}

/** The nearest box under (`x`, `y`) that can scroll vertically, or null. */
function scrollableAt(x: number, y: number): Element | null {
  for (const hit of document.elementsFromPoint(x, y)) {
    for (let el: Element | null = hit; el; el = el.parentElement) {
      if (el.id === "gamepad-veil" || el.classList.contains("gamepad-cursor")) break;
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el;
    }
  }
  return null;
}

/** One finger has moved past the tap slop: in a match it is the middle button's drag-pan, on a
 *  menu a scroll of what is under it (a middle drag does nothing there, and a list a finger
 *  cannot scroll is a list half of which cannot be reached). */
function beginDrag(): void {
  const host = matchHost();
  if (host) {
    // A drag that starts on the MINIMAP moves the view under the finger (as a held mouse drag
    // there does) and nothing else: no button goes down. A TAP there is still the left click
    // it is anywhere — the view, or an armed order aimed at that point (issue #64) — and two
    // fingers are still the right click that moves the selection there.
    const at = host.minimapAt(startX, startY) && host.minimapAt(lastX, lastY, true);
    if (at) {
      mode = "minimap";
      lastTap = null;
      host.viewTo(at[0], at[1]);
      return;
    }
    mode = "pan";
    virtualMouse.moveTo(startX, startY, 0, 0);
    virtualMouse.press(1, NO_MODS, 0);
    virtualMouse.moveTo(lastX, lastY, lastX - startX, lastY - startY);
    return;
  }
  scrollEl = scrollableAt(startX, startY);
  mode = "scroll";
  if (scrollEl) scrollEl.scrollTop -= lastY - startY;
}

function onStart(e: TouchEvent): void {
  if (!e.isTrusted) return;
  e.preventDefault();
  const now = e.timeStamp;
  for (let i = 0; i < e.changedTouches.length; i++) {
    const t = e.changedTouches[i];
    if (mode === "idle") {
      first = t.identifier;
      startX = lastX = t.clientX;
      startY = lastY = t.clientY;
      startAt = now;
      const inWindow = lastTap && now - lastTap.at < DOUBLE_MS && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < DOUBLE_SLOP;
      if (inWindow) {
        mode = "second";
      } else {
        mode = "pending";
        lastTap = null;
        if (virtualMouse.shown()) {
          const [x, y] = virtualMouse.at();
          before = { x, y };
        }
        // The cursor goes where the finger is at once, so a finger RESTING on a command button
        // raises its tooltip — the only way a touch screen can hover.
        virtualMouse.moveTo(t.clientX, t.clientY, 0, 0);
      }
    } else if ((mode === "pending" || mode === "second") && second < 0) {
      mode = "two";
      second = t.identifier;
      secondX = t.clientX;
      secondY = t.clientY;
      secondAt = now;
      const a = touchById(e.touches, first);
      spread0 = a ? spread(a, t) : 0;
      notches = 0;
      mapPinch = false;
      lastTap = null;
    }
    // A third finger, or a second one landing on a drag already under way, changes nothing.
  }
}

function onMove(e: TouchEvent): void {
  if (!e.isTrusted) return;
  e.preventDefault();
  const t = touchById(e.touches, first);
  if (mode === "two" || mode === "pinch") {
    const b = touchById(e.touches, second);
    if (!t || !b) return;
    const d = spread(t, b) - spread0;
    if (mode === "two") {
      // Two fingers that MOVE are no longer a right click: spread, closed, or slid together.
      // The pinch's own slop, not the single tap's: two fingers landing roll further than one.
      const slid = Math.hypot(t.clientX - startX, t.clientY - startY) > PINCH_SLOP || Math.hypot(b.clientX - secondX, b.clientY - secondY) > PINCH_SLOP;
      if (!slid && Math.abs(d) <= PINCH_SLOP) return;
      mode = "pinch";
      spread0 += Math.sign(d) * PINCH_SLOP;
      // In a match, both hold the map from where they went DOWN, so nothing they moved is lost.
      const host = matchHost();
      mapPinch = !!host && onWorld(startX, startY) && host.touchGrab([[startX, startY], [secondX, secondY]]);
    }
    if (mode !== "pinch") return;
    if (mapPinch) {
      matchHost()?.touchDrag([[t.clientX, t.clientY], [b.clientX, b.clientY]]);
      return;
    }
    const want = Math.trunc((spread(t, b) - spread0) / PINCH_NOTCH);
    if (want === notches) return;
    // The wheel goes where the fingers are, as a mouse's does where the cursor is.
    virtualMouse.moveTo((t.clientX + b.clientX) / 2, (t.clientY + b.clientY) / 2, 0, 0);
    while (notches !== want) {
      const out = want > notches; // fingers spreading: zoom IN, which is the wheel turned up
      notches += out ? 1 : -1;
      virtualMouse.wheel(new WheelEvent("wheel", { deltaY: out ? -100 : 100, deltaMode: WheelEvent.DOM_DELTA_PIXEL }));
    }
    return;
  }
  if (!t) return;
  if (mode === "minimap") {
    const host = matchHost();
    const at = host?.minimapAt(t.clientX, t.clientY, true);
    if (host && at) host.viewTo(at[0], at[1]);
    return;
  }
  const dx = t.clientX - lastX;
  const dy = t.clientY - lastY;
  lastX = t.clientX;
  lastY = t.clientY;
  const far = Math.hypot(lastX - startX, lastY - startY) > TAP_SLOP;
  if (mode === "pending" && far) beginDrag();
  else if (mode === "second" && far) beginHold();
  else if (mode === "pan" || mode === "hold") virtualMouse.moveTo(lastX, lastY, dx, dy);
  else if (mode === "scroll" && scrollEl) scrollEl.scrollTop -= dy;
}

function onEnd(e: TouchEvent): void {
  if (!e.isTrusted) return;
  e.preventDefault();
  const cancelled = e.type === "touchcancel";
  const now = e.timeStamp;
  const lifted = (id: number): boolean => touchById(e.changedTouches, id) !== null;

  if (mode === "pending" && lifted(first)) {
    if (!cancelled) {
      // A single tap on a GOLD MINE only puts the cursor on it (it is already there); the double
      // tap selects it. The developer's rule — a mine's pick reaches 300 units round the rock
      // and kept swallowing taps meant for the ground beside it. Only a tap that would select
      // the mine: with an order armed (Gather, a rally) the tap is that order's, as ever.
      const mine = !!matchHost()?.tapSelectsMine(lastX, lastY);
      if (!mine) click(lastX, lastY, 0, 1);
      lastTap = { x: lastX, y: lastY, at: now, mine };
    }
    mode = "done";
  } else if (mode === "second" && lifted(first)) {
    if (!cancelled && lastTap) {
      // The second click lands ON the first: a finger's second tap is a few pixels off, and a
      // double click is one point clicked twice. Held too long, it was only a click.
      if (lastTap.mine) click(lastTap.x, lastTap.y, 0, 1); // a mine: the first tap clicked nothing
      else if (now - startAt < HOLD_MS) click(lastTap.x, lastTap.y, 0, 2);
      else click(startX, startY, 0, 1);
    }
    lastTap = null;
    mode = "done";
  } else if (mode === "hold" && lifted(first)) {
    virtualMouse.release(0, NO_MODS, 1);
    mode = "done";
  } else if (mode === "pan" && lifted(first)) {
    virtualMouse.release(1, NO_MODS, 0);
    mode = "done";
  } else if (mode === "minimap" && lifted(first)) {
    mode = "done";
  } else if (mode === "two" && (lifted(first) || lifted(second))) {
    if (!cancelled) {
      // Two fingers that landed together click between them; otherwise the FIRST finger aims
      // and the second is the button.
      const together = secondAt - startAt < TOGETHER_MS;
      const x = together ? (startX + secondX) / 2 : startX;
      const y = together ? (startY + secondY) / 2 : startY;
      click(x, y, 2, 1);
    }
    mode = "done";
  } else if ((mode === "scroll" || mode === "pinch") && (lifted(first) || (second >= 0 && lifted(second)))) {
    mode = "done";
  }

  if (mapPinch && (mode !== "pinch" || e.touches.length < 2)) {
    // Either finger of the map's pinch lifting ends it: the camera stays where they left it.
    matchHost()?.touchRelease();
    mapPinch = false;
  }
  if (e.touches.length === 0) {
    mode = "idle";
    first = -1;
    second = -1;
    scrollEl = null;
  }
}

/**
 * The HUD's Left Click and Right Click buttons (ui/hud.ts, docs/android.md): a click where the
 * cursor stood before the finger came down on the button — for the right button exactly the
 * click two fingers make there. Deferred a task, because it is called from inside the button's
 * own click, which the cursor is still replaying. False when there is nowhere to click yet.
 */
export function clickBeforeTouch(button: 0 | 2): boolean {
  if (!before) return false;
  const { x, y } = before;
  setTimeout(() => click(x, y, button, 1), 0);
  return true;
}

/**
 * Keep the drawn cursor on screen while no finger is down. A touch screen has no pointer of its
 * own, so the cursor is put up once, in the middle, as soon as the game has a cursor to draw (no
 * stand-in arrow over the load gate), instead of waiting for the first touch. From then on it is
 * re-read where it stands: painted only by a moving finger, it stayed hidden after a loading
 * screen or a cinematic (`cursor: none`) had gone, and an order armed by a button showed no
 * reticle until the next touch. A real mouse still takes it down, and the next touch puts it
 * back.
 */
function keepCursor(): void {
  if (document.hidden) return;
  if (!cursorUp) {
    if (!virtualMouse.shown()) {
      if (!getComputedStyle(document.body).cursor.includes("url(")) return;
      virtualMouse.show(window.innerWidth / 2, window.innerHeight / 2);
    }
    cursorUp = true;
  }
  virtualMouse.repaint();
}

/**
 * Take the page's touches. Run at import, before any other module adds a capture listener on
 * the window — the gamepad's (ui/gamepad.ts `startGamepad`) reads a trusted pointerdown as the
 * REAL MOUSE taking the pointer back and would hide the drawn cursor on every touch.
 */
function install(): void {
  if (on || typeof window === "undefined" || !wanted()) return;
  on = true;
  document.documentElement.classList.add("touch-controls");
  const opts = { capture: true, passive: false } as const;
  window.addEventListener("touchstart", onStart, opts);
  window.addEventListener("touchmove", onMove, opts);
  window.addEventListener("touchend", onEnd, opts);
  window.addEventListener("touchcancel", onEnd, opts);
  // The browser's own reading of the same touch: a button-0 pointer, and the mouse events it
  // makes up for pages that know only the mouse. Neither may reach the game.
  const stopTouchPointer = (e: PointerEvent): void => {
    if (e.isTrusted && e.pointerType === "touch") e.stopImmediatePropagation();
  };
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerover", "pointerout", "pointerenter", "pointerleave", "gotpointercapture", "lostpointercapture"] as const) {
    window.addEventListener(type, stopTouchPointer, { capture: true });
  }
  const stopCompatMouse = (e: MouseEvent): void => {
    // Only the browser's made-up ones: `sourceCapabilities.firesTouchEvents` says a touch made
    // it. The drawn cursor's own events are untrusted and pass.
    const caps = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities;
    if (e.isTrusted && caps?.firesTouchEvents) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  };
  for (const type of ["mousedown", "mouseup", "mousemove", "click", "dblclick", "contextmenu"] as const) {
    window.addEventListener(type, stopCompatMouse, { capture: true });
  }
  window.setInterval(keepCursor, KEEP_CURSOR_MS);
}

install();
