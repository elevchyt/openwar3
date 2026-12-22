import type { FdfScreen } from "./fdf/render";
import { relayingMouse } from "./inputSource";
import { anyModalOpen } from "./modal";
import {
  closeKeyboard, keyboardBackspace, keyboardEnter, keyboardHasPad, keyboardMove, keyboardOpen, keyboardPadMode,
  keyboardPress, keyboardSpace, openKeyboard, syncKeyboard, textField,
} from "./padKeyboard";

// Gamepad support (issue #162).
//
// Warcraft III has no gamepad support of any kind — nothing in the install binds a controller,
// so every mapping below is the developer's (issue #162 lists it button for button) and none of
// it is the game's. What IS the game's is everything a button does: a gamepad press is turned
// into the SAME input the mouse or the keyboard would have given, so it inherits every rule
// those already obey (a cinematic owning the mouse, a stopped match, a modal dialog, a chat line
// being typed into) instead of restating them:
//
//   · the LEFT STICK moves a virtual cursor, and X / R1 are a left / right click at it — real
//     pointer and mouse events, dispatched at the element under that point, with the boundary
//     events (`pointerover`/`enter`/`leave`/`out`) a moving mouse would have produced. So a
//     click on the world selects through `selectAt`, a click on a glue button fires its
//     handler, and a held X drags the selection box.
//   · the buttons that have a KEY are that key: O is Escape, Triangle is Tab (the next
//     subgroup of the selection), R3 is Space ("Center on last notification") — on its RELEASE,
//     like L3's jump, because the two sticks pressed TOGETHER open the chat line — R2 is "-", L1 is
//     F8, Start is F10 (Escape during a cinematic, which skips it) and Select is F9.
//   · X on a TEXT FIELD puts up an on-screen keyboard (ui/padKeyboard.ts), and while it is up
//     the D-pad walks its keys and Square / Triangle / Start / O are Delete / Space / Enter /
//     put it away.
//   · the rest are match actions with no key at all (attack-move at the cursor, a jump to the
//     selection, the building cycle, the command-card selector), and go through a
//     `GamepadMatchHost` the running match installs — `render/mapViewer.ts`.
//
// A page cannot move the OS pointer, so the virtual cursor is DRAWN: an image that wears
// whatever `cursor:` the element under it would have shown the mouse (the race gauntlet, the
// armed reticle, the tinted hover hand — read off the computed style, so every cursor rule the
// game already has applies to it without being restated). The real mouse takes over again the
// moment it moves.
//
// PAIRING. The Gamepad API exposes a controller only once one of its buttons has been pressed
// with the page focused, and a connected pad is not yet a paired one: a pad that has been seen
// but not paired puts up "press START to pair" in the notification stack above the fps strip,
// and START pairs it. Options → Gameplay → "Detect Gamepad" listens for ten seconds and pairs
// whichever pad presses ANY button in that window. One pad is paired at a time, and while one is,
// the same button reads "Unpair Gamepad" and hands the game back to the mouse and keyboard.

/** Standard Gamepad mapping (w3c "standard" layout) — the PlayStation names issue #162 uses. */
const B = {
  cross: 0, circle: 1, square: 2, triangle: 3,
  l1: 4, r1: 5, l2: 6, r2: 7,
  select: 8, start: 9, l3: 10, r3: 11,
  up: 12, down: 13, left: 14, right: 15,
} as const;

/** Stick travel ignored around the centre — a resting DualShock reads up to ~0.1 off zero. */
const DEADZONE = 0.18;
/** Cursor speed at full tilt, in window HEIGHTS per second, so it crosses the screen in the
 *  same time at any resolution. The response is squared, which keeps a small tilt precise. */
const CURSOR_SPEED = 1.15;
/** The D-pad repeats while held, the way a held arrow key does. */
const DPAD_DELAY_MS = 380;
const DPAD_REPEAT_MS = 140;
/** How long "Detect Gamepad" listens. */
const DETECT_MS = 10_000;
/** How long a passing notification stays up. */
const TOAST_MS = 4000;
/** How often the virtual cursor re-reads the `cursor:` under it. The value is a long data URL,
 *  so it is not asked every frame. */
const CURSOR_STYLE_MS = 100;

/**
 * What a running match does for the pad — the actions with no key to stand in for them. Set by
 * the match when its HUD is built and cleared when it is torn down (`setGamepadHost`).
 */
export interface GamepadMatchHost {
  /** May the player give an order right now? The same gates the HUD's own key handler asks
   *  (a hidden console, a cinematic, a stopped match, the F10 menu, any modal dialog). */
  canAct(): boolean;
  /** L3: centre the camera on the selection. */
  jumpToSelection(): void;
  /** Square: attack-move the selection to the point under the cursor — no reticle. */
  attackMoveAt(clientX: number, clientY: number): void;
  /** L2: select the next of the player's buildings and centre on it. `restart` starts the
   *  cycle again at the main hall (the touch layer's Town button after any other action). */
  cycleBuilding(restart?: boolean): void;
  /** D-pad: move the command-card selector by one slot. */
  cardMove(dx: number, dy: number): void;
  /** X while the selector is in charge: press the button under it. False when nothing was pressed. */
  cardPress(): boolean;
  /** The selector took or gave up X (the D-pad took it, the left stick took it back). */
  cardMode(on: boolean): void;
  /** Is a click now wanted in the WORLD — an armed order, or a building on the cursor? */
  targeting(): boolean;
  /** Is a cinematic up (`ShowInterface(false)`, the letterbox)? Start is Escape then — the
   *  skip — since F10 has no menu to open until the cinematic is over. */
  inCinematic(): boolean;
  /** L3+R3: open the chat line (returning its field, for the keyboard) or put it away. */
  toggleChat(): HTMLInputElement | null;
  /** Would a left click at this client point, in the world with no order armed, select a bare
   *  gold mine? The touch layer's single tap only moves the cursor there (ui/touchControls.ts). */
  tapSelectsMine(clientX: number, clientY: number): boolean;
  /** Touch: take hold of the ground under these two fingers (client points). From now
   *  until `touchRelease`, `touchDrag` moves and zooms the camera so the ground point each finger
   *  went down on stays under that finger, as far as the camera's limits let it. False when
   *  the camera is not the player's to move. */
  touchGrab(points: ReadonlyArray<readonly [number, number]>): boolean;
  /** …the same fingers, moved (in the same order as they were grabbed). */
  touchDrag(points: ReadonlyArray<readonly [number, number]>): void;
  /** …and let go. */
  touchRelease(): void;
  /** Touch: the world point under a finger on the minimap, or null off it (`clamped`: a finger
   *  that started there and slid off, held to the edge). */
  minimapAt(clientX: number, clientY: number, clamped?: boolean): [number, number] | null;
  /** Touch: centre the view on a world point (a finger dragged on the minimap). */
  viewTo(wx: number, wy: number): void;
}

let host: GamepadMatchHost | null = null;

/** The running match's side of the pad, or null on the menus. The touch layer's own buttons
 *  (ui/touchButtons.ts) speak to the match through it too. */
export function matchHost(): GamepadMatchHost | null {
  return host;
}

/** Install (or, with null, remove) the running match's side of the pad. */
export function setGamepadHost(h: GamepadMatchHost | null): void {
  if (host && host !== h) host.cardMode(false);
  host = h;
  cardMode = false;
}

// --- state ------------------------------------------------------------------------------

/** The paired pad, by its Gamepad API slot. */
let paired: number | null = null;
/** Each pad's buttons last frame, for edges. Kept for EVERY connected pad, so the press that
 *  pairs a pad is consumed by the pairing rather than also being read as a Start. */
const prevButtons = new Map<number, boolean[]>();
/** "Detect Gamepad" is listening until this `performance.now()` (0 = not listening). */
let detectUntil = 0;
/** Pads the player UNPAIRED with the Options button. The standing "press START to pair" line is
 *  not put up for them — they asked for the pad to be left alone, and a line parked over the
 *  minimap for as long as it stays switched on is not that. START still pairs one, as it pairs
 *  any pad. Forgotten when the pad disconnects or is paired again. */
const quiet = new Set<number>();
/** The D-pad owns X (the command-card selector) until the left stick moves. */
let cardMode = false;
/** The dropdown list open now, while a pad is paired (`syncDropdown`), and whether the D-pad owns
 *  X in it — the same hand-over the command card has: the D-pad walks the gold frame down the
 *  list and X picks what it is on, until the left stick takes X back for the cursor. */
let menuEl: HTMLElement | null = null;
let menuMode = false;
/** Right-stick deflection, read by the camera every frame (`gamepadPan`). */
let pan: [number, number] = [0, 0];

let started = false;
let lastTick = 0;

/** The Android app pairs a pad by itself (docs/android.md): a phone or a TV box has no keyboard
 *  to reach Options → Detect Gamepad with, and a box like the Super Console X is played with
 *  nothing BUT a pad. Asked of the bridge, which platform/android.ts installs at import. */
const autoPair = (): boolean =>
  (globalThis as { ow3native?: { platform?: string } }).ow3native?.platform === "android";
/** How often the Android app looks for a pad nobody has paired yet. The poll below sleeps with
 *  no pad in sight and wakes on `gamepadconnected`; this is the second ear, for a WebView that
 *  does not raise that event for a controller connected before the page or switched on later. */
const AUTO_PAIR_LOOK_MS = 1000;

// --- the virtual cursor -----------------------------------------------------------------

let cursorEl: HTMLDivElement | null = null;
/**
 * A transparent layer over the whole page while the pad has the pointer, wearing `cursor: none`
 * — which is how the OS pointer is hidden, since a page cannot move it out of the way.
 *
 * It is a LAYER rather than a `cursor: none` rule on everything because the drawn cursor is read
 * OFF the page's own `cursor:` values (`paintCursor`): a global rule would make every element
 * answer "none" and the pad's cursor would vanish with the OS one. The layer is hit-tested
 * PAST (`hit`), so the pad's events still reach what is under it, and nothing else in the page
 * ever learns it is there — the real mouse's first move takes it away (`hideCursor`).
 */
let veilEl: HTMLDivElement | null = null;
let cursorImg: HTMLImageElement | null = null;
/** Is the pad driving the pointer (the virtual cursor is up)? */
let cursorOn = false;
let cx = 0;
let cy = 0;
/** Where the real mouse last was, so the virtual cursor starts where the player was looking. */
let mouseX = -1;
let mouseY = -1;
/** The element the virtual cursor is over, and the chain `.pad-hover` is on. */
let hoverEl: Element | null = null;
/** The element a held button went down on — the implicit capture a real mouse press has. */
let captureEl: Element | null = null;
/** Which mouse buttons the pad is holding, as a `MouseEvent.buttons` mask. */
let heldMask = 0;
let cursorStyleAt = 0;
let cursorValue = "";

/** The two stick presses held now, and whether they have been pressed TOGETHER since they were
 *  both last up. L3 and R3 each fire on their RELEASE rather than their press, and a release
 *  that was part of the L3+R3 chord (the chat line) fires nothing — or opening the chat would
 *  also jump the camera to the selection and on to the last notification. */
const sticksDown = new Set<number>();
let stickChord = false;

/** What each held pad button started, so its release ends the same thing. */
const holds = new Map<number, () => void>();
/** D-pad auto-repeat: which direction, and when it next fires. */
let dpadHeld: { button: number; next: number } | null = null;

/** Start polling. Idempotent; called once from main.ts. */
export function startGamepad(): void {
  if (started || typeof navigator === "undefined" || !("getGamepads" in navigator)) return;
  started = true;
  window.addEventListener("gamepadconnected", () => {
    refreshPrompt();
    wake(); // a pad the page can see: start polling it
  });
  window.addEventListener("gamepaddisconnected", (e) => {
    const idx = (e as GamepadEvent).gamepad.index;
    prevButtons.delete(idx);
    quiet.delete(idx);
    if (idx === paired) unpair(true);
    refreshPrompt();
  });
  // The REAL mouse: remember where it is, and take the pointer back from the pad the moment it
  // moves. Only trusted events — the pad's own synthetic ones pass through here too. Not while
  // the pointer is LOCKED: then the mouse is driving this very cursor (ui/mouseConfine.ts, which
  // stops those events before they get here — this is the belt to its braces).
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!e.isTrusted || document.pointerLockElement) return;
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (cursorOn && (e.movementX || e.movementY)) hideCursor();
    },
    { capture: true },
  );
  // …and a real press or wheel turn is the mouse too. They land on the VEIL while the pad has the
  // pointer (it covers the page), so this one press or notch is spent taking the pointer back —
  // a player picking the mouse up moves it first anyway.
  for (const type of ["pointerdown", "wheel"] as const) {
    window.addEventListener(type, (e) => { if (e.isTrusted && cursorOn && !document.pointerLockElement) hideCursor(); }, { capture: true });
  }
  // The veil going up under a STILL mouse is a layout change under the pointer, and the browser
  // answers it with real boundary events: the element the OS pointer was over is told it has been
  // left, for the veil. The pad's cursor starts exactly where that mouse was, so that element is
  // usually the one the pad has just ENTERED — and a command button's tooltip, raised by the
  // pad's own pointerenter, was taken straight back down by the real pointerleave. While the
  // pad has the pointer those events describe nothing the player did, so they are stopped at the
  // window, before any handler sees them. (Capture runs for the non-bubbling enter/leave too.)
  // The ones the veil's REMOVAL sends are left alone: by then the mouse is moving and they are
  // true.
  for (const type of ["pointerover", "pointerout", "pointerenter", "pointerleave", "mouseover", "mouseout", "mouseenter", "mouseleave"] as const) {
    window.addEventListener(
      type,
      (e) => {
        if (e.isTrusted && cursorOn && (e.target === veilEl || e.relatedTarget === veilEl)) e.stopImmediatePropagation();
      },
      { capture: true },
    );
  }
  wake(); // one look, for a pad the page has already been shown; it sleeps again if there is none
  refreshPrompt(); // a pad the page has already been shown
  if (autoPair()) {
    window.setInterval(() => {
      if (paired !== null || ticking) return;
      try {
        if (navigator.getGamepads().some((p) => p?.connected)) wake();
      } catch {
        // a document with the permission policy off
      }
    }, AUTO_PAIR_LOOK_MS);
  }
}

/**
 * The poll runs only while there is something to poll for (issue #392): a pad the page can see,
 * a paired one, a Detect window, a toast whose stack has to keep its seat. Otherwise it SLEEPS —
 * a frame callback for the page's whole life was paid by every player who never owned a pad —
 * and `gamepadconnected`, Detect Gamepad and a toast wake it. The browser shows a pad to a page
 * only once one of its buttons is pressed, and that is exactly when `gamepadconnected` fires.
 */
let ticking = false;
let sawPad = false;
function wake(): void {
  if (ticking) return;
  ticking = true;
  lastTick = 0; // no dt across the sleep
  requestAnimationFrame(tick);
}
function keepTicking(): boolean {
  return sawPad || paired !== null || detectUntil !== 0 || holds.size > 0 || !!stackEl?.childElementCount;
}

/** Is a pad paired? The HUD shows the command-card selector only then. */
export function gamepadPaired(): boolean {
  return paired !== null;
}

/** The right stick, deadzoned, as [right, down] in −1..1 — the camera pans by it. */
export function gamepadPan(): readonly [number, number] {
  return pan;
}

/**
 * Is `el` under the pointer — the real one (`:hover`) or the pad's? The places that ASK the
 * DOM whether a slot is still hovered (rather than trusting the events) ask this instead, or a
 * tooltip raised by the virtual cursor is taken down the next frame for not being `:hover`.
 */
export function isHovered(el: Element): boolean {
  if (el.matches(":hover")) return true;
  return cursorOn && !!hoverEl && el.contains(hoverEl);
}

function tick(now: number): void {
  try {
    poll(now);
  } finally {
    if (keepTicking()) requestAnimationFrame(tick);
    else ticking = false;
  }
}

function poll(now: number): void {
  sawPad = false;
  const dt = lastTick ? Math.min(now - lastTick, 100) / 1000 : 0;
  lastTick = now;
  let pads: ReadonlyArray<Gamepad | null>;
  try {
    pads = navigator.getGamepads();
  } catch {
    return; // a document with the permission policy off
  }
  if (detectUntil && now >= detectUntil) {
    detectUntil = 0;
    if (paired === null) toast("No gamepad found.");
    paintDetect();
  }
  if (detectUntil) paintDetect();
  // The fps strip comes and goes with a match, and the stack stands on it.
  if (stackEl?.childElementCount && now - seatedAt > 250) {
    seatedAt = now;
    stack();
  }

  for (const pad of pads) {
    if (!pad || !pad.connected) continue;
    sawPad = true;
    // A pad seen for the FIRST time has just had a button pressed: the browser shows a page a
    // controller only after one of its buttons goes down, and the snapshot that first carries
    // it does not carry that press (measured with an 8BitDo SN30 Pro+ on Chromium/Linux, turned
    // on mid-session — its first frame reads no button down). So its appearance IS the press.
    const appeared = !prevButtons.has(pad.index);
    if (appeared) refreshPrompt();
    const prev = prevButtons.get(pad.index) ?? [];
    const now_ = pad.buttons.map((b) => b.pressed);
    prevButtons.set(pad.index, now_);
    const pressed = (i: number): boolean => !!now_[i] && !prev[i];
    if (pad.index !== paired) {
      // Unpaired: START pairs it, and so does any button while Detect Gamepad is listening —
      // including the press that made the pad appear, which is the one a player turning a
      // controller on for the Detect window makes first, and which no frame will ever show.
      const any = appeared || now_.some((p, i) => p && !prev[i]);
      // …and on Android ANY pad the page can see, unless the player unpaired this one.
      const auto = autoPair() && paired === null && !quiet.has(pad.index);
      if (pressed(B.start) || (detectUntil && any) || auto) pair(pad);
      else if (any) refreshPrompt();
      continue;
    }
    syncDropdown();
    syncKeyboard();
    syncFocus(now);
    drive(pad, now_, prev, dt, now);
  }
  if (paired !== null && !pads[paired]?.connected) unpair(true);
}

function pair(pad: Gamepad): void {
  if (paired !== null && paired !== pad.index) unpair(false);
  paired = pad.index;
  quiet.delete(pad.index);
  detectUntil = 0;
  paintDetect();
  refreshPrompt();
  toast("Gamepad paired.");
}

function unpair(announce: boolean): void {
  // Nothing may stay held down behind a pad that has gone: a lost release is a stuck drag box
  // or a camera riding the army for ever. The table is emptied and the pad let go of BEFORE any
  // release runs, because a release can come straight back here: X's release is a CLICK, and
  // the click on "Unpair Gamepad" unpairs — which found X still in the table and clicked again,
  // until the stack ran out.
  const releases = [...holds.values()];
  holds.clear();
  paired = null;
  for (const release of releases) release();
  dpadHeld = null;
  pan = [0, 0];
  setCardMode(false);
  closeKeyboard();
  if (menuEl) for (const it of menuItems(menuEl)) it.classList.remove("pad-sel");
  menuEl = null;
  menuMode = false;
  hideCursor();
  if (announce) toast("Gamepad disconnected.");
  paintDetect(); // "Unpair Gamepad" goes back to "Detect Gamepad"
  refreshPrompt();
}

function drive(pad: Gamepad, down: boolean[], prev: boolean[], dt: number, now: number): void {
  const [lx, ly] = stick(pad.axes[0] ?? 0, pad.axes[1] ?? 0);
  pan = stick(pad.axes[2] ?? 0, pad.axes[3] ?? 0);

  // The left stick is the mouse — and taking the mouse back is what ends the D-pad's hold on X.
  if (lx || ly) {
    if (!cursorOn) showCursor();
    // The stick is the cursor, and taking it puts the D-pad's selection away (issue #162):
    // the cursor comes back where the selection was, so the eye does not have to find it.
    if (focusOn) leaveFocus();
    setCardMode(false);
    menuMode = false;
    keyboardPadMode(false);
    const speed = CURSOR_SPEED * window.innerHeight;
    moveCursor(cx + lx * speed * dt, cy + ly * speed * dt);
  } else if (cursorOn && !focusOn && now - cursorStyleAt > CURSOR_STYLE_MS) {
    paintCursor(); // the world moves under a still cursor, and so does what it should look like
  }

  for (let i = 0; i < down.length; i++) {
    if (down[i] && !prev[i]) press(i, now);
    else if (!down[i] && prev[i]) {
      // Out of the table first, then run — see `unpair` for what a release can lead back to.
      const release = holds.get(i);
      holds.delete(i);
      release?.();
      if (dpadHeld?.button === i) dpadHeld = null;
    }
  }
  if (dpadHeld && down[dpadHeld.button] && now >= dpadHeld.next) {
    dpadHeld.next = now + DPAD_REPEAT_MS;
    dpad(dpadHeld.button);
  }
}

function press(button: number, now: number): void {
  switch (button) {
    case B.cross: {
      // An open dropdown the D-pad is walking: X picks the option the frame is on.
      if (menuMode && menuEl) {
        pickMenuItem();
        return;
      }
      // The on-screen keyboard the D-pad is walking: X types the key the frame is on.
      if (keyboardOpen() && keyboardHasPad()) {
        keyboardPress();
        return;
      }
      // The selector's X, while the D-pad has it: press the command button it is on. Leaving
      // the mode once the press armed something is what lets the NEXT X aim it in the world.
      if (cardMode && host?.canAct()) {
        host.cardPress();
        if (host.targeting()) setCardMode(false);
        return;
      }
      // X on a text field is a click into it (the focus, the caret) — and the keyboard, since
      // a pad has no other way to put a letter in it.
      const field = textField(focusOn ? focusEl : hit(cx, cy));
      // A BUTTON under the box: put the box away now, not once its screen has finished leaving.
      const pressedButton = focusOn && !!focusEl?.matches(".fdf-button, .ow3-glue-btn");
      if (pressedButton && focusBox) {
        focusPressed = true;
        focusPressedAt = 0;
        focusBox.hidden = true;
      }
      holdMouse(button, 0);
      if (pressedButton) {
        const release = holds.get(button);
        holds.set(button, () => {
          release?.();
          focusPressedAt = performance.now();
        });
      }
      if (field && document.activeElement === field) openKeyboard(field);
      return;
    }
    case B.r1:
      holdMouse(button, 2);
      return;
    case B.circle:
      // O over an open dropdown shuts the LIST and nothing else — as Escape it would also back
      // out of the panel the dropdown is on (F10's Options, the Custom Game screen).
      if (menuEl) {
        closeDropdown();
        return;
      }
      // …and over the keyboard it puts the KEYBOARD away, keeping what was typed.
      if (keyboardOpen()) {
        closeKeyboard();
        return;
      }
      holdKey(button, "Escape", "Escape");
      return;
    case B.triangle:
      if (keyboardOpen()) return keyboardSpace();
      holdKey(button, "Tab", "Tab");
      return;
    case B.l3:
    case B.r3:
      stickPress(button);
      return;
    case B.r2:
      holdKey(button, "-", "Minus");
      return;
    case B.l1:
      holdKey(button, "F8", "F8");
      return;
    case B.start:
      // Over the keyboard, Enter: what creates the profile or sends the chat line.
      if (keyboardOpen()) return keyboardEnter();
      // F10 — except during a cinematic, where it is Escape: the key that SKIPS one
      // (mapViewer's cinematic-skip, EVENT_PLAYER_END_CINEMATIC), and the thing a player
      // reaching for Start in the middle of one is asking for. F10 does nothing there anyway.
      if (host?.inCinematic()) holdKey(button, "Escape", "Escape");
      else holdKey(button, "F10", "F10");
      return;
    case B.select:
      holdKey(button, "F9", "F9");
      return;
    case B.square:
      if (keyboardOpen()) return keyboardBackspace();
      if (host?.canAct()) host.attackMoveAt(cursorPoint()[0], cursorPoint()[1]);
      return;
    case B.l2:
      if (host?.canAct()) host.cycleBuilding();
      return;
    case B.up:
    case B.down:
    case B.left:
    case B.right:
      dpadHeld = { button, next: now + DPAD_DELAY_MS };
      dpad(button);
      return;
  }
}

/**
 * A stick press. Alone it is its own button — L3 the jump to the selection, R3 Space — fired when
 * it comes back up; with the other stick already held it is the CHORD, which toggles the chat
 * line (and puts the keyboard up over it). Either stick may go first, and whichever is released
 * first does not fire its own action once the chord has happened.
 */
function stickPress(button: number): void {
  sticksDown.add(button);
  if (sticksDown.size === 2) {
    stickChord = true;
    const field = host?.toggleChat() ?? null;
    // Closing it needs nothing more: the line gives up the focus, and the keyboard follows it.
    if (field) openKeyboard(field);
  }
  holds.set(button, () => {
    sticksDown.delete(button);
    const chord = stickChord;
    if (!sticksDown.size) stickChord = false;
    if (chord || paired === null) return; // part of the chord, or the pad went away mid-press
    if (button === B.l3) {
      if (host?.canAct()) host.jumpToSelection();
    } else {
      tapKey(" ", "Space");
    }
  });
}

function dpad(button: number): void {
  // An open dropdown takes the D-pad first, on any screen — menus and a match alike.
  if (menuEl) {
    const dy = button === B.up ? -1 : button === B.down ? 1 : 0;
    if (dy) moveMenu(dy);
    return;
  }
  const dx = button === B.left ? -1 : button === B.right ? 1 : 0;
  const dy = button === B.up ? -1 : button === B.down ? 1 : 0;
  // …then the on-screen keyboard, over the field it is typing into.
  if (keyboardOpen()) {
    keyboardMove(dx, dy);
    return;
  }
  // Any menu — every glue screen, and in a match the F10 panel or a dialog over it — is walked
  // control by control; a match with nothing over it gives the D-pad to the command card.
  if (menuNavigation()) {
    focusStep(dx, dy);
    return;
  }
  if (!host?.canAct()) return;
  setCardMode(true);
  host.cardMove(dx, dy);
}

// --- the menu selection -------------------------------------------------------------------
//
// Every menu can be walked with the D-pad alone (issue #162): a gold box sits on one control at a
// time — a button, a dropdown, a checkbox, a slider, a list row, an edit box — the D-pad moves it
// to the nearest control in that direction, and X presses it. What counts as a control is read
// off the PAGE, like the dropdowns below: whatever the FDF renderer (and the load gate's kit, and
// the hotkey editor) draws as clickable, that is visible, enabled and actually on top at its own
// centre. That last test is what scopes the walk with no list of screens: a dialog's scrim covers
// the screen behind it, so only the dialog's controls pass; a panel fading out is not hit-testable,
// so nothing on it can be chosen mid-transition.
//
// The box and the cursor are one pointer in two forms. A D-pad press shows the box (the first
// press only shows it, near where the cursor was) and puts the cursor away; the left stick puts
// the box away and brings the cursor back where the box was; a real mouse move puts both away.
// While the box is up, the pad's pointer events are aimed at its centre — so X is a click on the
// control, R1 a right-click, and the control's own hover glow and tooltip come up with it.

/** What the D-pad can land on. Nested matches keep the OUTER one (a dropdown's title button is
 *  part of the dropdown; a list row's delete action is part of the row). */
const FOCUSABLE = [
  ".fdf-button", ".fdf-popup", ".fdf-checkbox", ".fdf-slider", ".fdf-list-row", ".fdf-editbox-input",
  ".ow3-glue-btn", ".hk-slot", ".load-gate-link",
].join(", ");
/** …and while a context menu is up (ui/contextMenu.ts) its rows, and nothing else. The menus
 *  themselves as a LIVE collection, because the question is asked every frame (ui/modal.ts). */
const MENU_ROWS = ".ctx-menu .ctx-row:not(.disabled)";
const contextMenus: { length: number } = typeof document === "undefined" ? [] : document.getElementsByClassName("ctx-menu");

let focusOn = false;
let focusEl: HTMLElement | null = null;
let focusBox: HTMLDivElement | null = null;
/** Where the focused control was, to pick its nearest successor when it goes (a screen swapped). */
let focusAt: [number, number] = [0, 0];
let focusCheckAt = 0;
/**
 * X went down on a BUTTON while the box was on it, and the box has been put away until the
 * press has played out. A menu button usually sends its whole screen away, and the box standing
 * on a button that has gone dead while the panel slides off reads as the pad still pointing at
 * something — so it goes the moment X does, and comes back either on the SAME button, once it is
 * plainly still live `FOCUS_SETTLE_MS` after X came up (a Create that stays on its screen), or on
 * the nearest control of the NEXT screen once that has landed and can be pressed.
 * `focusPressedAt` is X's release (0 while X is still down).
 */
let focusPressed = false;
let focusPressedAt = 0;
/** How long a pressed button must stay live after X comes up to count as having kept its screen.
 *  Ours: a glue screen goes dead on the click itself (`GlueStack.goTo` → `setAllDisabled`), so
 *  anything still pressable a few frames later is staying. */
const FOCUS_SETTLE_MS = 250;

/** Is the D-pad walking a menu rather than the command card? Any time outside a match, and in
 *  one while the F10 panel or a dialog is over it. */
function menuNavigation(): boolean {
  return !host || contextMenus.length > 0 || document.body.classList.contains("game-menu-open") || anyModalOpen();
}

function centre(r: DOMRect): [number, number] {
  return [r.left + r.width / 2, r.top + r.height / 2];
}

/** Can the D-pad land on this control right now? */
function focusable(el: HTMLElement): boolean {
  if (!el.isConnected || el.closest(".fdf-disabled, .is-disabled, [disabled], [hidden]")) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  // A list row may be scrolled out of its list: it counts while its LIST is on top, and is
  // scrolled into view when the box reaches it.
  const probe = el.classList.contains("fdf-list-row") ? el.closest<HTMLElement>(".fdf-list") ?? el : el;
  const [x, y] = centre(probe.getBoundingClientRect());
  if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;
  const top = hit(x, y);
  return !!top && probe.contains(top);
}

function focusables(): HTMLElement[] {
  if (contextMenus.length) return [...document.querySelectorAll<HTMLElement>(MENU_ROWS)].filter(focusable);
  const all = [...document.querySelectorAll<HTMLElement>(FOCUSABLE)];
  return all.filter((el) => !all.some((o) => o !== el && o.contains(el)) && focusable(el));
}

/** The control nearest a point. */
function nearest(list: HTMLElement[], x: number, y: number): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestD = Infinity;
  for (const el of list) {
    const [cx_, cy_] = centre(el.getBoundingClientRect());
    const d = Math.hypot(cx_ - x, cy_ - y);
    if (d < bestD) { bestD = d; best = el; }
  }
  return best;
}

/**
 * The control one step from `from` in direction (dx, dy): of the controls whose centre lies that
 * way, the one with the smallest gap along the direction, with a gap ACROSS it costing triple — so
 * "down" from a button prefers the button under it to one down and far to the side, and a row of
 * dropdowns is walked along the row by left/right rather than jumping lines.
 */
function neighbour(from: HTMLElement, dx: number, dy: number): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const [ax, ay] = centre(a);
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of focusables()) {
    if (el === from) continue;
    const b = el.getBoundingClientRect();
    const [bx, by] = centre(b);
    const along = dx ? (bx - ax) * dx : (by - ay) * dy;
    if (along <= 2) continue;
    // Edge gaps: along the direction, and across it (0 when the two overlap on that axis).
    const gapAlong = Math.max(0, dx ? (dx > 0 ? b.left - a.right : a.left - b.right) : (dy > 0 ? b.top - a.bottom : a.top - b.bottom));
    const gapAcross = dx ? Math.max(0, b.top - a.bottom, a.top - b.bottom) : Math.max(0, b.left - a.right, a.left - b.right);
    const score = gapAlong + gapAcross * 3 + Math.abs(dx ? by - ay : bx - ax) * 0.05;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

/** A D-pad press on a menu: the first shows the box, the rest move it (or turn a slider). */
function focusStep(dx: number, dy: number): void {
  // The box is away after a press: the D-pad brings it back where it can stand, without a step.
  if (focusPressed && focusOn) {
    focusPressed = false;
    enterFocus(focusEl && focusable(focusEl) ? focusEl : nearest(focusables(), focusAt[0], focusAt[1]));
    return;
  }
  if (!focusOn || !focusEl || !focusable(focusEl)) {
    const [x, y] = focusOn ? focusAt : cursorPoint();
    enterFocus(nearest(focusables(), x, y));
    return;
  }
  // A slider takes left/right as its own keys do (ui/fdf/widgets.ts buildSlider), a few steps a
  // press so a 0–100 volume does not take a hundred presses; up/down still leave it.
  if (dx && focusEl.classList.contains("fdf-slider")) {
    const key = dx > 0 ? "ArrowRight" : "ArrowLeft";
    for (let i = 0; i < 5; i++) focusEl.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true }));
    return;
  }
  const next = neighbour(focusEl, dx, dy);
  if (next) setFocus(next);
}

function enterFocus(el: HTMLElement | null): void {
  if (!el) return;
  if (!cursorOn) showCursor(); // the veil: the OS pointer stays hidden while the box is the pointer
  focusOn = true;
  if (cursorEl) cursorEl.hidden = true;
  if (!focusBox) {
    focusBox = document.createElement("div");
    focusBox.className = "gamepad-focus";
    document.body.appendChild(focusBox);
  }
  focusBox.hidden = false;
  setFocus(el);
}

function setFocus(el: HTMLElement): void {
  focusEl = el;
  if (el.classList.contains("fdf-list-row")) el.scrollIntoView({ block: "nearest" });
  placeFocus();
  // The pad's pointer now IS the box: its events land on the control's centre, and the control
  // hears the pointer arrive exactly as it would a mouse (glow, tooltip, hover sound).
  [cx, cy] = focusAt;
  setHover(hit(cx, cy));
}

function placeFocus(): void {
  if (!focusBox || !focusEl) return;
  const r = focusEl.getBoundingClientRect();
  focusAt = centre(r);
  // A control scaled or folded to nothing by its screen's animation is not there to be framed.
  focusBox.hidden = r.width < 2 || r.height < 2;
  focusBox.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`;
  focusBox.style.width = `${Math.round(r.width)}px`;
  focusBox.style.height = `${Math.round(r.height)}px`;
}

/** The left stick took the pointer back: the box goes, the cursor comes back where it was. */
function leaveFocus(): void {
  focusOn = false;
  focusPressed = false;
  if (focusBox) focusBox.hidden = true;
  if (cursorEl) cursorEl.hidden = false;
  cursorStyleAt = 0;
}

/** Keep the box on its control as the page moves, and on a successor when the control goes (the
 *  screen it was on swapped for the next one, a dialog closed). In a match with nothing over it,
 *  the box hands back to the cursor — the D-pad is the command card's there. */
function syncFocus(now: number): void {
  if (!focusOn) return;
  // The keyboard covers part of the screen, so the field may no longer be "on top" at its
  // centre — the box stays on the field it is typing into rather than hopping to a neighbour.
  if (keyboardOpen()) {
    placeFocus();
    return;
  }
  if (!menuNavigation()) {
    leaveFocus();
    paintCursor();
    return;
  }
  if (focusPressed) {
    if (!focusPressedAt || now - focusCheckAt < 100) return; // X still down, or checked just now
    focusCheckAt = now;
    if (focusEl && focusable(focusEl)) {
      // Still live: the press kept its screen. Back on the same button once that is certain.
      if (now - focusPressedAt < FOCUS_SETTLE_MS) return;
      focusPressed = false;
      placeFocus();
      return;
    }
    // The screen is going: wait for a control of the next one that can actually be pressed —
    // the arriving screen is inert until it has landed, so this is the moment it lands.
    const next = nearest(focusables(), focusAt[0], focusAt[1]);
    if (!next) return;
    focusPressed = false;
    focusBox!.hidden = false;
    setFocus(next);
    return;
  }
  // Between full checks the box just follows its control — unless that control's SCREEN has
  // gone dead (leaving, or not yet landed), which is a class on the screen and cheap to ask.
  if (focusEl && focusEl.isConnected && now - focusCheckAt < 200 && !focusEl.closest(".fdf-screen-disabled, .fdf-screen-inert")) {
    placeFocus();
    return;
  }
  focusCheckAt = now;
  if (focusEl && focusable(focusEl)) {
    placeFocus();
    return;
  }
  const next = nearest(focusables(), focusAt[0], focusAt[1]);
  if (next) setFocus(next);
  // Nothing to stand on yet (mid-transition): the box is put away rather than shrunk — a box
  // with no width still draws its glow, as a gold line down the middle of the screen.
  else if (focusBox) focusBox.hidden = true;
}

// --- dropdowns ------------------------------------------------------------------------------
//
// A dropdown's open list is an `.fdf-popup-menu` (ui/fdf/widgets.ts `buildPopup`), and only one
// is ever open, so the pad finds it off the page rather than being told: every pulldown in the
// game — the lobby's race, team, colour and handicap menus, the Options rows, a script's dialog
// — is the same widget. While one is open the gold frame the command card wears sits on an
// option (`.pad-sel`), starting on the one already chosen; the D-pad walks it (held, it repeats,
// so a long list scrolls), X picks it, and O shuts the list.

/** The open dropdown list, if any. */
function openDropdown(): HTMLElement | null {
  for (const m of document.querySelectorAll<HTMLElement>(".fdf-popup-menu")) if (!m.hidden) return m;
  return null;
}

/** Follow the open list: frame its chosen option when it opens, forget it when it shuts. */
function syncDropdown(): void {
  const m = openDropdown();
  if (m === menuEl) return;
  menuEl = m;
  menuMode = false;
  if (!m) return;
  const items = menuItems(m);
  const at = items.findIndex((i) => i.classList.contains("selected"));
  frameMenuItem(items, Math.max(0, at));
}

function menuItems(m: HTMLElement): HTMLElement[] {
  return [...m.querySelectorAll<HTMLElement>(".fdf-popup-item")];
}

function frameMenuItem(items: HTMLElement[], index: number): void {
  items.forEach((it, i) => it.classList.toggle("pad-sel", i === index));
  items[index]?.scrollIntoView({ block: "nearest" }); // the list scrolls past 42vh
}

/** D-pad up/down: the frame one option along, stopping at either end. */
function moveMenu(dy: number): void {
  if (!menuEl) return;
  menuMode = true;
  const items = menuItems(menuEl);
  const at = items.findIndex((i) => i.classList.contains("pad-sel"));
  frameMenuItem(items, Math.min(items.length - 1, Math.max(0, (at < 0 ? 0 : at) + dy)));
}

/** X: choose the framed option — its own click, which sets the value and shuts the list. */
function pickMenuItem(): void {
  const item = menuEl?.querySelector<HTMLElement>(".fdf-popup-item.pad-sel");
  menuMode = false;
  item?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
}

/** O: shut the list with nothing chosen — the "click anywhere else" every dropdown listens for. */
function closeDropdown(): void {
  menuMode = false;
  document.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
}

function setCardMode(on: boolean): void {
  if (cardMode === on) return;
  cardMode = on;
  host?.cardMode(on);
}

/** A stick's two axes past the deadzone, rescaled so the edge of the deadzone is 0, and
 *  squared along its own direction for a gentle start. */
function stick(x: number, y: number): [number, number] {
  const m = Math.hypot(x, y);
  if (m < DEADZONE) return [0, 0];
  const k = Math.min(1, (m - DEADZONE) / (1 - DEADZONE));
  return [(x / m) * k * k, (y / m) * k * k];
}

// --- keys -------------------------------------------------------------------------------

/** Press and release a key at once — a stick press that fires on its own release. */
function tapKey(key: string, code: string): void {
  const target = document.activeElement ?? document.body;
  const init = { key, code, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", init));
  target.dispatchEvent(new KeyboardEvent("keyup", init));
}

/** Press a key for as long as the pad button is held — so a held R2 after a double tap rides
 *  the army exactly as a held "-" does. Dispatched at the focused element, like a real key. */
function holdKey(button: number, key: string, code: string): void {
  const target = document.activeElement ?? document.body;
  const init = { key, code, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", init));
  holds.set(button, () => target.dispatchEvent(new KeyboardEvent("keyup", init)));
}

// --- the mouse --------------------------------------------------------------------------

/** Where the virtual cursor is — or, before it has ever moved, where the mouse was. */
function cursorPoint(): [number, number] {
  if (cursorOn) return [cx, cy];
  return mouseX >= 0 ? [mouseX, mouseY] : [window.innerWidth / 2, window.innerHeight / 2];
}

function showCursor(): void {
  [cx, cy] = cursorPoint();
  cursorOn = true;
  if (!cursorEl) {
    cursorEl = document.createElement("div");
    cursorEl.className = "gamepad-cursor";
    cursorImg = document.createElement("img");
    cursorImg.alt = "";
    cursorEl.appendChild(cursorImg);
    veilEl = document.createElement("div");
    veilEl.id = "gamepad-veil";
    document.body.append(veilEl, cursorEl);
  }
  cursorEl.hidden = false;
  if (veilEl) veilEl.hidden = false;
  moveCursor(cx, cy);
}

function hideCursor(): void {
  if (!cursorOn) return;
  cursorOn = false;
  focusOn = false;
  focusPressed = false;
  if (focusBox) focusBox.hidden = true;
  if (cursorEl) cursorEl.hidden = true;
  if (veilEl) veilEl.hidden = true;
  setHover(null);
}

/** The element at a point as the page would see it with no veil over it. */
function hit(x: number, y: number): Element | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el !== veilEl && el !== cursorEl && !cursorEl?.contains(el)) return el;
  }
  return null;
}

/** Put the drawn cursor at (`x`, `y`) if the pad is driving it — the match's first frame, so
 *  nothing pointed at during the loading screen carries into the game (mapViewer
 *  `forgetLoadingInput`). A real mouse's cursor is the OS's and cannot be moved. */
export function centreGamepadCursor(x: number, y: number): void {
  if (cursorOn) moveCursor(x, y);
}

/**
 * Move the drawn cursor to (`x`, `y`), clamped to the window, and tell the page it moved. The
 * events carry `movementX`/`movementY` as a real mouse's do — the middle-button drag-pan reads
 * nothing else (mapViewer `midPan`), and a synthetic event's are 0 unless given. By default
 * that is how far the drawn cursor went; a locked mouse passes the delta it REPORTED
 * (`virtualMouse.moveBy`), so a drag-pan keeps going with the cursor stopped at an edge.
 */
function moveCursor(x: number, y: number, mx?: number, my?: number): void {
  const ox = cx;
  const oy = cy;
  cx = Math.min(Math.max(x, 0), window.innerWidth - 1);
  cy = Math.min(Math.max(y, 0), window.innerHeight - 1);
  const under = hit(cx, cy);
  setHover(under);
  const target = captureEl ?? under;
  if (target) {
    movement = [mx ?? cx - ox, my ?? cy - oy];
    target.dispatchEvent(pointerEvent("pointermove", -1));
    target.dispatchEvent(mouseEvent("mousemove", 0));
    movement = [0, 0];
  }
  paintCursor();
}

/** Draw the cursor the element under it asks for. `cursor: none` hides it — which is how the
 *  edge-scroll chevron and the carried item REPLACE the pointer for the mouse, too. */
function paintCursor(): void {
  if (!cursorEl || !cursorImg) return;
  cursorEl.style.transform = `translate(${Math.round(cx)}px, ${Math.round(cy)}px)`;
  const now = performance.now();
  if (now - cursorStyleAt < CURSOR_STYLE_MS) return;
  // The page can take the element out from under a STILL cursor — X on an Options category
  // rebuilds that panel's whole tree — and a detached element's `cursor` reads "" (drawn as the
  // plain fallback arrow, over a panel that asks for the gauntlet). A real mouse is re-targeted by
  // the browser after such a change; the pad's is re-targeted here, boundary events and all.
  if (hoverEl && !hoverEl.isConnected) setHover(hit(cx, cy));
  cursorStyleAt = now;
  const value = hoverEl ? getComputedStyle(hoverEl).cursor : getComputedStyle(document.body).cursor;
  if (value === cursorValue) return;
  cursorValue = value;
  // The FIRST image of the list is the one the mouse would wear away from an edge; the ≤32 px
  // twins behind it exist only for the OS's sake (ui/cursor.ts cursorValue).
  const m = /url\("?([^")]+)"?\)\s*(-?\d+)?\s*(-?\d+)?/.exec(value);
  if (value === "none" || !m) {
    cursorImg.hidden = value === "none";
    if (!m) {
      cursorImg.removeAttribute("src");
      cursorEl.classList.toggle("plain", value !== "none");
    }
    return;
  }
  cursorEl.classList.remove("plain");
  cursorImg.hidden = false;
  cursorImg.src = m[1];
  cursorImg.style.left = `${-(Number(m[2]) || 0)}px`;
  cursorImg.style.top = `${-(Number(m[3]) || 0)}px`;
}

/** Move the hover to `next`, firing the boundary events a real pointer would have, and keep
 *  `.pad-hover` on its ancestor chain — the stylesheet's stand-in for `:hover`. */
function setHover(next: Element | null): void {
  const prev = hoverEl;
  if (prev === next) return;
  hoverEl = next;
  const chain = (el: Element | null): Element[] => {
    const out: Element[] = [];
    for (let e = el; e; e = e.parentElement) out.push(e);
    return out;
  };
  const oldChain = chain(prev);
  const newChain = chain(next);
  if (prev) {
    prev.dispatchEvent(pointerEvent("pointerout", -1, next));
    prev.dispatchEvent(mouseEvent("mouseout", 0, next));
    for (const el of oldChain) {
      if (newChain.includes(el)) break;
      el.classList.remove("pad-hover");
      el.dispatchEvent(pointerEvent("pointerleave", -1, next, false));
      el.dispatchEvent(mouseEvent("mouseleave", 0, next, false));
    }
  }
  if (next) {
    next.dispatchEvent(pointerEvent("pointerover", -1, prev));
    next.dispatchEvent(mouseEvent("mouseover", 0, prev));
    for (const el of [...newChain].reverse()) {
      if (oldChain.includes(el)) continue;
      el.classList.add("pad-hover");
      el.dispatchEvent(pointerEvent("pointerenter", -1, prev, false));
      el.dispatchEvent(mouseEvent("mouseenter", 0, prev, false));
    }
  }
  cursorStyleAt = 0; // a new element may want a new cursor
}

/** Hold mouse button `b` (0 left, 2 right) down at the cursor until the pad button comes up. */
function holdMouse(padButton: number, b: 0 | 2): void {
  if (!pressAt(b)) return;
  holds.set(padButton, () => releaseAt(b, NO_MODS, 1, true));
}

/** The `MouseEvent.buttons` bit of each `MouseEvent.button` (left, middle, right, back, forward). */
const BUTTON_BIT = [1, 4, 2, 8, 16];
/** The element each held button went down on, for the click its release makes. */
const pressedOn = new Map<number, Element>();

/** The keyboard modifiers a dispatched event carries. The pad's own presses carry none; a locked
 *  mouse's carry the trusted event's, or Shift+click would stop adding to the selection. */
export interface Mods { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }
const NO_MODS: Mods = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
let mods: Mods = NO_MODS;
/** The `movementX`/`movementY` the next dispatched event carries — non-zero only on a move. */
let movement: [number, number] = [0, 0];

/** Press mouse button `b` at the cursor: the DOWN half of a click. False if nothing is there. */
function pressAt(b: number, m: Mods = NO_MODS, clicks = 0): boolean {
  if (!cursorOn) showCursor();
  const under = hit(cx, cy);
  if (!under) return false;
  mods = m;
  setHover(under);
  heldMask |= BUTTON_BIT[b] ?? 0;
  pressedOn.set(b, under);
  // The implicit capture a real press has: the FIRST button down takes it, and it holds until
  // every button is up (the middle button's drag-pan needs it as much as the left's box).
  captureEl ??= under;
  const downOk = under.dispatchEvent(pointerEvent("pointerdown", b, null, true, clicks));
  const mouseOk = under.dispatchEvent(mouseEvent("mousedown", b, null, true, true, clicks));
  // A real press focuses what it lands on (an edit box, the chat line); a synthetic one does
  // not, unless we do it. Skipped when a handler said no, as the browser would.
  if (downOk && mouseOk && b === 0) {
    const focusable = under.closest<HTMLElement>("input, textarea, select, [tabindex], [contenteditable='true']");
    if (focusable) focusable.focus();
    else if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  mods = NO_MODS;
  return true;
}

/**
 * Let button `b` up at the cursor, and click: the UP half. `clicks` is the click count the
 * event reports (`detail`) — a second one is a double-click, which the HUD's hero portraits
 * and selection slots listen for. `contextMenu` raises the right button's `contextmenu` here, on
 * the release, as the pad does; a locked MOUSE raises it when the browser does (on Linux that
 * is the press) and passes false.
 */
function releaseAt(b: number, m: Mods, clicks: number, contextMenu: boolean): void {
  const under = pressedOn.get(b);
  if (!under) return;
  pressedOn.delete(b);
  mods = m;
  heldMask &= ~(BUTTON_BIT[b] ?? 0);
  const upAt = captureEl ?? hit(cx, cy) ?? under;
  if (heldMask === 0) captureEl = null;
  // `clicks` rides the pointerup too: a real mouse's is 0, so the world's double-click test
  // (mapViewer, "a double-click = select all on-screen units of the same type") reads a count
  // only from a click that SAID it was the second — a double TAP, whose two halves are further
  // apart in time than a mouse's (ui/touchControls.ts).
  upAt.dispatchEvent(pointerEvent("pointerup", b, null, true, clicks));
  upAt.dispatchEvent(mouseEvent("mouseup", b, null, true, true, clicks));
  // The click lands on the nearest element both ends of it share, as it does for a mouse.
  const end = hit(cx, cy);
  let common: Element | null = end;
  while (common && !common.contains(under)) common = common.parentElement;
  if (common) {
    if (b === 0) {
      common.dispatchEvent(mouseEvent("click", b, null, true, true, clicks));
      if (clicks === 2) common.dispatchEvent(mouseEvent("dblclick", b, null, true, true, clicks));
    } else if (b === 2 && contextMenu) {
      common.dispatchEvent(mouseEvent("contextmenu", b, null, true, true));
    }
  }
  mods = NO_MODS;
}

/**
 * The drawn cursor, driven by a LOCKED MOUSE rather than the stick (ui/mouseConfine.ts). Under
 * pointer lock the browser stops moving the pointer and sends every mouse event to the locked
 * element with only a movement delta, so the cursor the player sees is this one, and each trusted
 * event is replayed through it as the pad's presses are — the same events, the same hit test, the
 * same `cursor:`-reading image. Its moves stop at the window's edge, which is the whole point:
 * the cursor stays where the edge-scroll can see it.
 */
export const virtualMouse = {
  /** Put the drawn cursor up at (`x`, `y`) — where the OS pointer was when the lock took it. */
  show(x: number, y: number): void {
    mouseX = x;
    mouseY = y;
    relayingMouse(() => {
      if (!cursorOn) showCursor();
      moveCursor(x, y);
    });
  },
  /** Take it down, letting go of anything it still holds (no button stays stuck down). */
  hide(): void {
    relayingMouse(() => {
      for (const b of [...pressedOn.keys()]) releaseAt(b, NO_MODS, 0, false);
      hideCursor();
    });
  },
  /** Move the drawn cursor to (`x`, `y`) — a TOUCH lands where the finger is, not a delta away
   *  (ui/touchControls.ts). `mx`/`my` are the movement the event reports, which the middle
   *  button's drag-pan reads (`midPan`); by default how far the cursor went. */
  moveTo(x: number, y: number, mx?: number, my?: number): void {
    relayingMouse(() => {
      if (!cursorOn) showCursor();
      moveCursor(x, y, mx, my);
    });
  },
  moveBy(dx: number, dy: number, m: Mods): void {
    relayingMouse(() => {
      if (!cursorOn) showCursor();
      mods = m;
      moveCursor(cx + dx, cy + dy, dx, dy);
      mods = NO_MODS;
    });
  },
  press(b: number, m: Mods, clicks: number): void {
    relayingMouse(() => pressAt(b, m, clicks));
  },
  release(b: number, m: Mods, clicks: number): void {
    relayingMouse(() => releaseAt(b, m, clicks, false));
  },
  contextMenu(m: Mods): void {
    const at = hit(cx, cy);
    if (!at) return;
    mods = m;
    relayingMouse(() => at.dispatchEvent(mouseEvent("contextmenu", 2, null, true, true)));
    mods = NO_MODS;
  },
  /** A wheel notch at the cursor. A synthetic wheel scrolls nothing by itself, so a notch no
   *  handler took scrolls the nearest scrollable box under the cursor, as the browser's would. */
  wheel(e: WheelEvent): void {
    const at = hit(cx, cy);
    if (!at) return;
    mods = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey };
    const init: WheelEventInit = { ...pointerInit(-1, null, true), deltaX: e.deltaX, deltaY: e.deltaY, deltaZ: e.deltaZ, deltaMode: e.deltaMode };
    mods = NO_MODS;
    let ok = true;
    relayingMouse(() => (ok = at.dispatchEvent(new WheelEvent("wheel", init))));
    if (!ok) return;
    for (let el: Element | null = at; el; el = el.parentElement) {
      if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight) continue;
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? el.clientHeight : e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      el.scrollBy({ top: e.deltaY * unit, left: e.deltaX * unit });
      return;
    }
  },
  /** Read the `cursor:` under a STILL cursor again. The pad's poll does this for itself, but it
   *  sleeps with no pad about, and a finger lifts for longer than a mouse ever stops
   *  (ui/touchControls.ts `keepCursor`). */
  repaint(): void {
    if (cursorOn && !focusOn) relayingMouse(paintCursor);
  },
  /** Is the drawn cursor up (whoever is driving it)? */
  shown(): boolean {
    return cursorOn;
  },
  /** Where the drawn cursor stands, in client pixels. */
  at(): readonly [number, number] {
    return [cx, cy];
  },
};

function pointerEvent(type: string, button: number, related: Element | null = null, bubbles = true, detail = 0): PointerEvent {
  return new PointerEvent(type, {
    ...pointerInit(button, related, bubbles),
    detail,
    // The mouse's own id: Chromium treats pointer 1 as always active, so a handler's
    // `setPointerCapture(e.pointerId)` accepts it instead of throwing on an unknown pointer.
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
  });
}

function mouseEvent(type: string, button: number, related: Element | null = null, bubbles = true, cancelable = true, detail = 0): MouseEvent {
  return new MouseEvent(type, { ...pointerInit(button, related, bubbles), cancelable, detail });
}

function pointerInit(button: number, related: Element | null, bubbles: boolean): MouseEventInit {
  return {
    bubbles,
    cancelable: true,
    composed: true,
    clientX: cx,
    clientY: cy,
    screenX: cx,
    screenY: cy,
    button: Math.max(button, 0),
    buttons: heldMask,
    relatedTarget: related,
    view: window,
    movementX: movement[0],
    movementY: movement[1],
    ...mods,
  };
}

// --- notifications ----------------------------------------------------------------------

let stackEl: HTMLDivElement | null = null;
let seatedAt = 0;
let promptEl: HTMLDivElement | null = null;

/** The stack sits directly above the fps strip (ui/metrics.ts) when that is up, and in its
 *  place when it is not — the menus have none. */
function stack(): HTMLDivElement {
  if (!stackEl) {
    stackEl = document.createElement("div");
    stackEl.className = "gamepad-toasts";
    document.body.appendChild(stackEl);
  }
  const metrics = document.querySelector<HTMLElement>(".metrics");
  const lift = metrics && !metrics.hidden ? metrics.offsetHeight + 6 : 0;
  stackEl.style.bottom = `${10 + lift}px`;
  return stackEl;
}

/** A passing line: up for `TOAST_MS`, then gone. */
function toast(text: string): void {
  const el = document.createElement("div");
  el.className = "gamepad-toast";
  el.textContent = text;
  stack().appendChild(el);
  wake(); // the stack keeps its seat over the fps strip while it is up (poll)
  setTimeout(() => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 400);
  }, TOAST_MS);
}

/** "Press START to pair" stands for as long as a pad has been seen and none is paired. */
function refreshPrompt(): void {
  let seen = false;
  try {
    seen = navigator.getGamepads().some((p) => !!p?.connected && !quiet.has(p.index));
  } catch {
    // no Gamepad API in this document
  }
  const want = seen && paired === null;
  if (want && !promptEl) {
    promptEl = document.createElement("div");
    promptEl.className = "gamepad-toast prompt";
    promptEl.textContent = "Gamepad detected — press START to pair.";
    stack().appendChild(promptEl);
  } else if (!want && promptEl) {
    promptEl.remove();
    promptEl = null;
  } else if (want) {
    stack(); // re-seat above the fps strip, which may have come or gone since
  }
}

// --- Voice Control's pointer (src/voice/menu.ts) ------------------------------------------

/**
 * "Move the cursor to Single Player": the pad's own pointer — the drawn cursor and the gold box
 * around the control — put on `el`, so it glows and raises its tooltip exactly as it does for
 * the D-pad. Moving the real mouse takes it away again, as it does for the pad.
 */
export function voicePoint(el: HTMLElement): void {
  if (el.classList.contains("fdf-list-row")) el.scrollIntoView({ block: "nearest" });
  enterFocus(el);
}

/** "Click Single Player": point at `el`, then press and release on it — the pad's own A-button
 *  click, so the control hears the pointer events a mouse would send. */
export function voiceClick(el: HTMLElement): void {
  voicePoint(el);
  const VOICE_BUTTON = -100;
  holdMouse(VOICE_BUTTON, 0);
  holds.get(VOICE_BUTTON)?.();
  holds.delete(VOICE_BUTTON);
  // A pressed BUTTON usually takes its screen away: the box goes with the press, as it does for
  // the pad (`focusPressed`), rather than staying framed round where the button used to be.
  if (el.matches(".fdf-button, .ow3-glue-btn") && !el.matches(".fdf-checkbox, .fdf-popup")) hideCursor();
}

/** What Voice Control last pointed at, while its box is still up (null once the mouse moved). */
export function voicePointed(): HTMLElement | null {
  return focusOn ? focusEl : null;
}

// --- Options → Gameplay → "Detect Gamepad" / "Unpair Gamepad" ---------------------------

/** The Options panel on screen now, and the two labels its button wears. Replaced on every build
 *  (a screen rebuilds its whole tree on resize), so the countdown follows the rebuild. */
let optionsScreen: { screen: FdfScreen; detect: string; unpair: string } | null = null;

/** Wire a screen's gamepad button. Called from each Options panel's bind, with the two labels
 *  resolved through that screen's GlobalStrings (`DETECT_GAMEPAD`, `UNPAIR_GAMEPAD`). */
export function bindGamepadButton(screen: FdfScreen, labels: { detect: string; unpair: string }): void {
  optionsScreen = { screen, ...labels };
  paintDetect();
}

/** The button's click: with a pad paired, let it go; without one, listen for `DETECT_MS` for any
 *  button on any pad. */
export function gamepadButtonPressed(): void {
  if (paired !== null) {
    unpairGamepad();
    return;
  }
  if (detectUntil) return;
  detectUntil = performance.now() + DETECT_MS;
  wake();
  toast("Press any button on your gamepad…");
  paintDetect();
}

/**
 * "Unpair Gamepad": back to the mouse and keyboard. Everything the pad held is released and its
 * cursor, its veil and the command-card frame go (`unpair`) — the frame because the HUD asks
 * `gamepadPaired()` before drawing it. The pad itself stays connected and is left alone
 * (`quiet`), until START or this button pairs it again.
 */
function unpairGamepad(): void {
  if (paired === null) return;
  quiet.add(paired);
  unpair(false);
  toast("Gamepad unpaired.");
}

/** Dress the button for the state it is in: "Unpair Gamepad" while a pad is paired, "Detect
 *  Gamepad" otherwise — greyed, with the seconds counting down on it, while it listens. */
function paintDetect(): void {
  if (!optionsScreen) return;
  const { screen, detect, unpair: unpairLabel } = optionsScreen;
  if (!screen.element.isConnected) {
    optionsScreen = null;
    return;
  }
  const left = detectUntil ? Math.max(0, Math.ceil((detectUntil - performance.now()) / 1000)) : 0;
  const text = paired !== null ? unpairLabel : left ? `${detect} (${left}s)` : detect;
  if (screen.frame("GamepadButtonText")?.textContent !== text) screen.setText("GamepadButtonText", text);
  screen.setEnabled("GamepadButton", !left);
}
