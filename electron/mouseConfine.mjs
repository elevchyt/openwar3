// The mouse stays INSIDE THE WINDOW while a match is being played, and is free the moment anything
// else has the player's attention: a menu or a dialog on screen, a paused match, the main menu, the
// loading screen, another window. For a desk with two monitors, where the edge the camera scrolls at
// is otherwise a door to the next screen. OURS: a player asked for it, and the 2003 client never had it.
//
// Two halves. The PAGE says whether a match is being played (`ow3native.confineMouse`, asked every
// frame by MapViewerScene.playingNow, sent when it changes). The SHELL says whether its window has the
// focus, and holds the mouse only when both are true.
//
// A match can START RUNNING AGAIN with the mouse on the other monitor (Resume by key, another player
// unpausing a LAN game). Then, if the window has the focus, the mouse is brought to the nearest place
// inside it, INSET from the edge so that the camera does not scroll off at once. If the window does
// NOT have the focus the player is doing something else, and nothing is touched until they come back.
// A mouse resting on the window's own title bar is left there until it enters the game: it may be
// dragging the window.
//
// Electron has no call for any of this, so each system is asked itself, through koffi (MIT):
//
//   • Windows: `ClipCursor`. It is shared with every program and dropped by the system whenever it
//     likes (a change of window, a UAC prompt), so it is laid again on every beat.
//   • Linux on X11: four XFixes pointer BARRIERS round the window, which the X server enforces.
//     They go with our connection to it, so a crash leaves none behind.
//   • Wayland: nothing. A Wayland compositor lets no program hold the mouse from outside its window's
//     own protocol, and the barriers of an XWayland server hold nothing.
//   • macOS: nothing yet (docs/macos.md).
//
// Where there is nothing, or the library does not load, the game plays exactly as it did before.
// `"confineMouse": false` in settings.json turns it off.

import { createRequire } from "node:module";

/** How often the window and the mouse are looked at while a match has the mouse, in ms. */
const BEAT_MS = 100;
/** How far in from the edge a mouse that was elsewhere is put down, in the window's own pixels. Past
 *  the strip the camera scrolls in. */
const INSET = 64;
/** A title bar's height, and a border's width, allowed for round a window that is not fullscreen. */
const TITLE_BAR = 48;
const BORDER = 12;

const inside = (p, r) => p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom;
const same = (a, b) => !!a && !!b && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The nearest place to `p` in `r` that is off its edge. */
export function bringInside(p, r) {
  const ix = Math.min(INSET, Math.floor((r.right - r.left - 1) / 2));
  const iy = Math.min(INSET, Math.floor((r.bottom - r.top - 1) / 2));
  return { x: clamp(p.x, r.left + ix, r.right - 1 - ix), y: clamp(p.y, r.top + iy, r.bottom - 1 - iy) };
}

/**
 * Hold the mouse in `win` while its page asks for it. `screen` is the system's half, or null where
 * there is none: `rect()` the window's inside in screen pixels (null = not to be told), `cursor()`,
 * `move(x, y)`, `hold(rect)`, `release()`. No Electron import: the test hands it stand-ins.
 */
export function confineMouse(win, { ipc, screen, warn = () => {} }) {
  if (!screen) return;
  let playing = false; // the page's word
  let hung = false; // a page that answers nothing must not keep the mouse
  let held = null; // the rect the mouse is held in now
  let timer = null;

  const release = () => {
    if (!held) return;
    held = null;
    screen.release();
  };
  const look = () => {
    if (win.isDestroyed() || !playing || hung || !win.isFocused() || win.isMinimized()) return release();
    const rect = screen.rect();
    if (!rect || rect.right - rect.left < 2 || rect.bottom - rect.top < 2) return release();
    // Asked on every beat, held or not: a program may put the mouse outside, and an X server lets
    // one very long jump out of a corner through two barriers at once.
    const at = screen.cursor();
    if (at && !inside(at, rect)) {
      const frame = { left: rect.left - BORDER, top: rect.top - TITLE_BAR, right: rect.right + BORDER, bottom: rect.bottom + BORDER };
      if (!held && !win.isFullScreen() && inside(at, frame)) return; // on the title bar: wait for it to come in
      const to = bringInside(at, rect);
      screen.move(to.x, to.y);
    }
    screen.hold(rect, same(held, rect));
    held = rect;
  };
  // A call into the system that throws must not take the game with it, nor be tried for ever.
  const beat = () => {
    try {
      look();
    } catch (err) {
      warn(`the mouse is left free: ${err?.message ?? err}`);
      stop();
      playing = false;
      screen = { rect: () => null, release: () => {} };
    }
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
    try {
      release();
    } catch { /* the window or the display is gone, and the hold with it */ }
  };
  const ask = (on) => {
    if (playing === on) return;
    playing = on;
    if (!on) return stop();
    beat();
    if (playing) timer ??= setInterval(beat, BEAT_MS);
  };

  const fromPage = (event, on) => {
    if (event.sender === win.webContents) ask(on === true);
  };
  ipc.on("ow3:confine-mouse", fromPage);
  for (const event of ["focus", "blur", "move", "resize", "minimize", "restore", "enter-full-screen", "leave-full-screen"]) {
    win.on(event, () => playing && beat());
  }
  // A page that is reloading or dead has no match to play; the next one says so for itself.
  for (const event of ["did-start-loading", "render-process-gone"]) win.webContents.on(event, () => ask(false));
  win.on("unresponsive", () => {
    hung = true;
    if (playing) beat();
  });
  win.on("responsive", () => { hung = false; });
  win.on("close", release); // the next beat takes it back if the close is refused
  win.on("closed", () => {
    stop();
    ipc.off("ow3:confine-mouse", fromPage);
  });
}

/** This system's half for `win`, or null where there is none. */
export async function mouseScreen(win, { platform = process.platform, env = process.env, warn = () => {} } = {}) {
  const wayland = env.XDG_SESSION_TYPE === "wayland" || !!env.WAYLAND_DISPLAY;
  if (platform !== "win32" && (platform !== "linux" || wayland || !env.DISPLAY)) return null;
  try {
    // `require`, which Electron reads out of the app's archive on every version we ship (Electron 18
    // too, docs/linux.md), and only here: a launch that holds no mouse loads no native code.
    const koffi = createRequire(import.meta.url)("koffi");
    return platform === "win32" ? windowsScreen(koffi, win) : x11Screen(koffi, win);
  } catch (err) {
    warn(`the mouse is not kept in the window: ${err?.message ?? err}`);
    return null;
  }
}

function windowsScreen(koffi, win) {
  const user32 = koffi.load("user32.dll");
  koffi.struct("OW3_POINT", { x: "long", y: "long" });
  koffi.struct("OW3_RECT", { left: "long", top: "long", right: "long", bottom: "long" });
  const GetClientRect = user32.func("int __stdcall GetClientRect(intptr_t hWnd, _Out_ OW3_RECT *rect)");
  const ClientToScreen = user32.func("int __stdcall ClientToScreen(intptr_t hWnd, _Inout_ OW3_POINT *point)");
  const GetCursorPos = user32.func("int __stdcall GetCursorPos(_Out_ OW3_POINT *point)");
  const SetCursorPos = user32.func("int __stdcall SetCursorPos(int x, int y)");
  const ClipCursor = user32.func("int __stdcall ClipCursor(const OW3_RECT *rect)");
  const GetClipCursor = user32.func("int __stdcall GetClipCursor(_Out_ OW3_RECT *rect)");
  const hwnd = nativeId(win);
  let ours = null;
  return {
    rect() {
      const size = {};
      const corner = { x: 0, y: 0 };
      if (!GetClientRect(hwnd, size) || !ClientToScreen(hwnd, corner)) return null;
      return { left: corner.x, top: corner.y, right: corner.x + size.right, bottom: corner.y + size.bottom };
    },
    cursor() {
      const at = {};
      return GetCursorPos(at) ? at : null;
    },
    move: (x, y) => void SetCursorPos(x, y),
    hold(rect) {
      if (!ClipCursor(rect)) return;
      // Windows cuts the rect to the desktop, so what is OURS is what it says it is now.
      ours = {};
      if (!GetClipCursor(ours)) ours = rect;
    },
    release() {
      const now = {};
      // The window that took the focus may have laid a hold of its own by now: leave that one.
      if (!ours || !GetClipCursor(now) || same(now, ours)) ClipCursor(null);
      ours = null;
    },
  };
}

// X11/extensions/Xfixes.h: the directions a barrier lets the pointer THROUGH.
const POSITIVE_X = 1;
const POSITIVE_Y = 2;
const NEGATIVE_X = 4;
const NEGATIVE_Y = 8;

function x11Screen(koffi, win) {
  const x11 = koffi.load("libX11.so.6");
  const xfixes = koffi.load("libXfixes.so.3");
  const XOpenDisplay = x11.func("void *XOpenDisplay(const char *name)");
  const XDefaultRootWindow = x11.func("unsigned long XDefaultRootWindow(void *dpy)");
  const XSync = x11.func("int XSync(void *dpy, int discard)");
  const XGetGeometry = x11.func("int XGetGeometry(void *dpy, unsigned long w, _Out_ unsigned long *root, _Out_ int *x, _Out_ int *y, _Out_ unsigned int *width, _Out_ unsigned int *height, _Out_ unsigned int *border, _Out_ unsigned int *depth)");
  const XTranslateCoordinates = x11.func("int XTranslateCoordinates(void *dpy, unsigned long from, unsigned long to, int x, int y, _Out_ int *outX, _Out_ int *outY, _Out_ unsigned long *child)");
  const XQueryPointer = x11.func("int XQueryPointer(void *dpy, unsigned long w, _Out_ unsigned long *root, _Out_ unsigned long *child, _Out_ int *rootX, _Out_ int *rootY, _Out_ int *winX, _Out_ int *winY, _Out_ unsigned int *mask)");
  const XWarpPointer = x11.func("int XWarpPointer(void *dpy, unsigned long from, unsigned long to, int sx, int sy, unsigned int sw, unsigned int sh, int x, int y)");
  const XFixesQueryVersion = xfixes.func("int XFixesQueryVersion(void *dpy, _Inout_ int *major, _Inout_ int *minor)");
  const XFixesCreatePointerBarrier = xfixes.func("unsigned long XFixesCreatePointerBarrier(void *dpy, unsigned long w, int x1, int y1, int x2, int y2, int directions, int devices, void *list)");
  const XFixesDestroyPointerBarrier = xfixes.func("void XFixesDestroyPointerBarrier(void *dpy, unsigned long barrier)");

  // A connection of our own, so nothing here lands in the middle of Chromium's.
  const dpy = XOpenDisplay(null);
  if (!dpy) throw new Error("no X display");
  const major = [5], minor = [0];
  if (!XFixesQueryVersion(dpy, major, minor) || major[0] < 5) throw new Error("this X server has no pointer barriers");
  const root = XDefaultRootWindow(dpy);
  const window = nativeId(win);
  let barriers = [];
  const release = () => {
    for (const id of barriers) XFixesDestroyPointerBarrier(dpy, id);
    barriers = [];
    XSync(dpy, 0);
  };
  return {
    // Only ever asked while Electron still has the window: a request about a window that is gone is
    // an X error, and an X error ends the program.
    rect() {
      const w = [0], h = [0], x = [0], y = [0];
      if (!XGetGeometry(dpy, window, [0], [0], [0], w, h, [0], [0])) return null;
      if (!XTranslateCoordinates(dpy, window, root, 0, 0, x, y, [0])) return null;
      return { left: x[0], top: y[0], right: x[0] + w[0], bottom: y[0] + h[0] };
    },
    cursor() {
      const x = [0], y = [0];
      return XQueryPointer(dpy, root, [0], [0], x, y, [0], [0], [0]) ? { x: x[0], y: y[0] } : null;
    },
    move(x, y) {
      XWarpPointer(dpy, 0, root, 0, 0, 0, 0, x, y);
      XSync(dpy, 0);
    },
    /** One barrier a side, each open INWARD: a mouse that got out (a warp, a window that moved) can
     *  come back in. They stand until they are taken down, so an unchanged rect is left alone. */
    hold(rect, unchanged) {
      if (unchanged && barriers.length) return;
      release();
      const l = Math.max(0, rect.left), t = Math.max(0, rect.top), { right: r, bottom: b } = rect;
      barriers = [
        XFixesCreatePointerBarrier(dpy, root, l, t, l, b, POSITIVE_X, 0, null),
        XFixesCreatePointerBarrier(dpy, root, r, t, r, b, NEGATIVE_X, 0, null),
        XFixesCreatePointerBarrier(dpy, root, l, t, r, t, POSITIVE_Y, 0, null),
        XFixesCreatePointerBarrier(dpy, root, l, b, r, b, NEGATIVE_Y, 0, null),
      ];
      XSync(dpy, 0);
    },
    release,
  };
}

/** The window's HWND or X11 id, out of the pointer-sized buffer Electron hands it over in. */
function nativeId(win) {
  const handle = win.getNativeWindowHandle();
  return handle.length >= 8 ? Number(handle.readBigUInt64LE(0)) : handle.readUInt32LE(0);
}
