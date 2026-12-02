import { isDesktopApp } from "../assets/nativeInstall";
import type { FdfScreen } from "./fdf/render";
import { virtualMouse, type Mods } from "./gamepad";
import { setGameTip } from "./gameTip";

// THE CURSOR STAYS IN THE GAME during a fullscreen match in the desktop app.
//
// Warcraft III confines the cursor to its screen while it is fullscreen (Win32 `ClipCursor`,
// which Wine carries onto Wayland as a confined pointer). Edge-scrolling depends on that: you
// flick the mouse at the edge and it STOPS there, inside the 6-pixel band that pans
// (`MapViewerScene.EDGE_MARGIN`). A page cannot confine the OS pointer. Reported on
// CachyOS/Hyprland: in a fullscreen OpenWar3 the flick carried the pointer straight out of the
// window and onto the desktop (another monitor, or a compositor whose "fullscreen" leaves
// room), the page was told the pointer had LEFT (`pointerleave`), and the pan stopped dead.
//
// What a page CAN do is lock the pointer (the Pointer Lock API: on Wayland that is
// `zwp_locked_pointer_v1`, on X11 a grab, on Windows a clip). A locked pointer does not move at
// all and is not drawn; the page gets every mouse event at the locked element with only a
// movement delta. So the cursor the player sees during a locked match is the GAMEPAD'S drawn
// one (ui/gamepad.ts `virtualMouse`), moved by those deltas and stopped at the window's edge,
// and every trusted mouse event is stopped here on its way down and replayed through it as the
// same event at the drawn cursor's point — the same machinery the pad's clicks already use, so
// every handler in the game sees an ordinary mouse.
//
// WHEN: only in the desktop app (a browser tab answers a lock with its own "press Esc" banner,
// and Escape is the game's cancel key), only while the window fills the screen (a windowed WC3
// does not clip either), and only in a MATCH (`setMouseConfine`, MapViewerScene) — the menus
// have no edge to scroll. The lock is asked for when the match starts and again on every
// trusted pointer RELEASE while it is wanted and not held, which is how it comes back after an
// Alt+Tab took it away. Asked on the release, not the press, so the click that re-locks happens
// entirely on the unlocked mouse and no half of it is replayed.
//
// It is an OPTION, off by default (Options → Gameplay → "Confine Mouse", on the "Disable Mouse
// Scroll" row; `setConfineOption`). The price is the cursor itself: the OS draws its pointer the
// instant the mouse moves, while a cursor the page draws moves only when the game draws its next
// frame, so it trails the hand by a frame or two — more whenever the frame rate drops — and on
// the developer's 144 Hz machine that read as the whole game running slower. The row's tooltip
// says so (`bindConfineRow`).
//
// OURS, the way it is done — the behaviour is the game's.

let wanted = false;
/** Options → Gameplay → "Confine Mouse" (data/options.ts `confineMouse`, off by default). */
let optionOn = false;
let installed = false;
/** We are the ones releasing the lock (`exitPointerLock`), so its loss is not the player's Esc. */
let selfRelease = false;
/** When the lock last went away by something other than us, and whether a trusted Escape
 *  keydown has reached the page since the last Escape keyup (`replayEscape`). */
let lostAt = -Infinity;
let escapeDown = false;
/** How long after a lost lock an orphan Escape keyup still explains it. Ours. */
const ESC_WINDOW_MS = 1500;
/** Where the OS pointer last was, unlocked: where the drawn cursor starts when the lock takes. */
let lastX = -1;
let lastY = -1;

/** The window fills its screen (the desktop app's native fullscreen, Alt+Enter's other half). */
function fullscreen(): boolean {
  return Math.abs(window.innerWidth - screen.width) <= 1 && Math.abs(window.innerHeight - screen.height) <= 1;
}

function locked(): boolean {
  return !!document.pointerLockElement;
}

/** `?dev&confine` on the dev server: confine in a browser tab too, whatever its size — how the
 *  replay of a locked mouse is tested without the desktop app (Chrome over CDP). */
const FORCED = import.meta.env.DEV && typeof location !== "undefined" && /[?&]dev\b/.test(location.search) && /[?&]confine\b/.test(location.search);

function shouldLock(): boolean {
  return wanted && (FORCED || (optionOn && isDesktopApp() && fullscreen())) && document.hasFocus();
}

function requestLock(): void {
  if (locked() || !shouldLock()) return;
  try {
    // A Promise in current Chromium, undefined in the i386 AppImage's (Chromium 100). A refusal —
    // no user activation yet at the match's first frame — is answered by the next release.
    const p = document.body.requestPointerLock() as unknown;
    if (p instanceof Promise) p.catch(() => {});
  } catch {
    /* refused: the next pointer release asks again */
  }
}

function release(): void {
  selfRelease = true;
  document.exitPointerLock();
}

const modsOf = (e: MouseEvent): Mods => ({ shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey });

/** Install the listeners. Idempotent; called once from main.ts, BEFORE the gamepad and before any
 *  scene, so these capture-phase listeners are the first on the window to see a locked event. */
export function startMouseConfine(): void {
  if (installed || typeof window === "undefined" || !("pointerLockElement" in document)) return;
  installed = true;
  // Pointer CAPTURE is refused under a lock: the Pointer Events spec has `setPointerCapture`
  // throw InvalidStateError while the document has a pointer-lock element, and the world canvas,
  // the HUD's portrait and minimap and the replay bar all capture on press — a throw there ends
  // their pointerdown handler half way (no selection box). Under the lock the drawn cursor IS
  // the capture (a held left button sends its moves to the element it went down on, gamepad.ts
  // `captureEl`), so the call has nothing left to do and is answered as done.
  const setCapture = Element.prototype.setPointerCapture;
  const releaseCapture = Element.prototype.releasePointerCapture;
  Element.prototype.setPointerCapture = function (this: Element, id: number): void {
    if (!locked()) setCapture.call(this, id);
  };
  Element.prototype.releasePointerCapture = function (this: Element, id: number): void {
    if (!locked()) releaseCapture.call(this, id);
  };
  const capture = { capture: true };
  /** Stop a trusted event that arrived under the lock before any handler sees it. */
  const take = (e: Event): boolean => {
    if (!e.isTrusted || !locked()) return false;
    e.stopImmediatePropagation();
    return true;
  };
  // Everything the drawn cursor produces for itself (the boundary events from its own hit test,
  // the clicks its release makes) is dropped when the browser sends it about the locked element.
  for (const type of [
    "pointerdown", "pointerup", "pointermove", "pointercancel", "pointerover", "pointerout", "pointerenter", "pointerleave",
    "gotpointercapture", "lostpointercapture", "mouseover", "mouseout", "mouseenter", "mouseleave", "click", "auxclick", "dblclick",
  ] as const) {
    window.addEventListener(type, (e) => void take(e), capture);
  }
  window.addEventListener("mousemove", (e) => {
    if (e.isTrusted && !locked()) {
      lastX = e.clientX;
      lastY = e.clientY;
    }
    if (take(e)) virtualMouse.moveBy(e.movementX, e.movementY, modsOf(e));
  }, capture);
  window.addEventListener("mousedown", (e) => {
    if (!take(e)) return;
    e.preventDefault(); // no text selection or focus change off the locked body
    virtualMouse.press(e.button, modsOf(e), e.detail);
  }, capture);
  window.addEventListener("mouseup", (e) => {
    if (take(e)) virtualMouse.release(e.button, modsOf(e), e.detail);
  }, capture);
  // The right button's `contextmenu` is replayed when the BROWSER raises it — on the press on
  // Linux, on the release on Windows — so the order of events is the platform's own.
  window.addEventListener("contextmenu", (e) => {
    if (!take(e)) return;
    e.preventDefault();
    virtualMouse.contextMenu(modsOf(e));
  }, capture);
  window.addEventListener("wheel", (e) => {
    if (!take(e)) return;
    e.preventDefault();
    virtualMouse.wheel(e);
  }, { capture: true, passive: false });
  // (Re)ask on a release: this one ran on the free pointer and was a whole click already.
  window.addEventListener("pointerup", (e) => {
    if (!e.isTrusted || locked()) return;
    lastX = e.clientX;
    lastY = e.clientY;
    requestLock();
  }, capture);
  // ESCAPE. Electron hands every key to Chromium's exclusive-access manager before the page, and
  // there an Escape under a pointer lock RELEASES the lock and is reported handled — so the
  // keydown never reaches the game, where Escape is the cancel key (an armed spell, a queued
  // unit, a menu, a cinematic). Its KEYUP does arrive, because by then nothing is locked: a
  // trusted Escape keyup with no keydown before it, just after a lock we did not release
  // ourselves, is exactly that press, and its keydown is replayed to the page before the keyup
  // goes on. Where Escape is NOT taken (a browser under `?dev&confine`, any Electron that leaves
  // it alone), the keydown arrives itself and nothing is replayed. The drawn cursor goes with the
  // lock; the next click takes the pointer back.
  window.addEventListener("keydown", (e) => {
    if (e.isTrusted && e.key === "Escape") escapeDown = true;
  }, capture);
  window.addEventListener("keyup", (e) => {
    if (!e.isTrusted || e.key !== "Escape") return;
    const orphan = !escapeDown && wanted && performance.now() - lostAt < ESC_WINDOW_MS;
    escapeDown = false;
    lostAt = -Infinity;
    if (!orphan) return;
    const target = document.activeElement ?? document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true, composed: true }));
  }, capture);
  document.addEventListener("pointerlockchange", () => {
    if (!locked()) {
      lostAt = selfRelease ? -Infinity : performance.now();
      selfRelease = false;
    }
    if (locked()) {
      const x = lastX >= 0 ? lastX : window.innerWidth / 2;
      const y = lastY >= 0 ? lastY : window.innerHeight / 2;
      virtualMouse.show(x, y);
    } else if (virtualMouse.shown()) {
      // Lost (Alt+Tab, a compositor's own grab, the match ending): the OS pointer is back, so the
      // drawn one goes, letting go of whatever it held.
      virtualMouse.hide();
    }
  });
  // Leaving fullscreen (Alt+Enter) gives the pointer back; entering it asks for the lock.
  window.addEventListener("resize", () => {
    if (locked() && !fullscreen() && !FORCED) release();
  });
}

/** A match is on (true) or over (false). The lock is asked for at once — granted if the click
 *  or key that lifted the loading screen is still a fresh user activation — and on every
 *  release after. */
export function setMouseConfine(on: boolean, x = -1, y = -1): void {
  wanted = on;
  // Where the drawn cursor starts when the lock takes — the match puts it in the middle of the
  // frame, as it does every other notion of where the pointer is at the first frame.
  if (x >= 0) {
    lastX = x;
    lastY = y;
  }
  if (on) requestLock();
  else if (locked()) release();
}

/** The "Confine Mouse" checkbox's value, pushed by `applyScrollOptions` (render/scrollOptions.ts)
 *  at boot and on every change of either Options panel. Unticked mid-match, the lock goes at
 *  once; ticked, it is taken on the next click, since a lock wants a user activation. */
export function setConfineOption(on: boolean): void {
  optionOn = on;
  if (!on && locked() && !FORCED) release();
}

/** What the row explains on hover — the cost first, since it is the reason the box is off. In
 *  the game's tooltip markup: gold for the name, red for the warning. */
const TIP =
  "|cffffcc00Confine Mouse|r|n" +
  "Keeps the cursor inside the game during a fullscreen match, as Warcraft III does,|n" +
  "so a flick at the edge of the screen stops there and scrolls the map — for a|n" +
  "second monitor, or a desktop that lets the pointer leave a fullscreen window.|n|n" +
  "|cffff3030Can make the game feel slower.|r The game has to draw this cursor itself,|n" +
  "so it moves only when a frame is drawn: it trails the mouse slightly, and|n" +
  "more whenever the frame rate drops.";
const TIP_BROWSER = `${TIP}|n|nDesktop app only — a browser tab cannot keep the cursor.`;

/** Dress the row on either Options panel (each one's `bind`, after its rows are bound): the
 *  hover slab, and in a browser tab a greyed box, as "Vertical Sync" is there. */
export function bindConfineRow(screen: FdfScreen): void {
  const desktop = isDesktopApp() || FORCED;
  // On the BOX: a TEXT frame takes no pointer (every FDF frame is pointer-events: none).
  const box = screen.frame("ConfineMouseCheckBox");
  if (box) setGameTip(box, desktop ? TIP : TIP_BROWSER);
  if (!desktop) screen.checkBox("ConfineMouseCheckBox")?.setEnabled(false);
}
