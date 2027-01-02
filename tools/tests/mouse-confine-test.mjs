// The mouse kept inside the window while a match is played (electron/mouseConfine.mjs), with
// stand-ins for the window and for the system's half. What the system itself does with a hold was
// tried by hand: a real pointer against the barriers of a real X server (docs/linux.md).
//
// Run: pnpm test mouseconfine
import { EventEmitter } from "node:events";
import { bringInside, confineMouse, mouseScreen } from "../../electron/mouseConfine.mjs";

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
const beat = () => new Promise((r) => setTimeout(r, 130)); // one and a bit of its 100 ms

const RECT = { left: 1000, top: 100, right: 2000, bottom: 900 };
function scene({ fullscreen = true, mouse = { x: 1500, y: 500 } } = {}) {
  const win = Object.assign(new EventEmitter(), {
    focused: true, minimized: false, webContents: new EventEmitter(),
    isDestroyed: () => false, isFocused: () => win.focused, isMinimized: () => win.minimized, isFullScreen: () => fullscreen,
  });
  const s = {
    win, ipc: new EventEmitter(), mouse, rect: { ...RECT }, held: null, warned: [],
    play: (on, sender = win.webContents) => s.ipc.emit("ow3:confine-mouse", { sender }, on),
    focus: (on) => { win.focused = on; win.emit(on ? "focus" : "blur"); },
  };
  s.screen = {
    rect: () => s.rect,
    cursor: () => s.mouse,
    move: (x, y) => { s.mouse = { x, y }; },
    hold: (r) => { s.held = { ...r }; },
    release: () => { s.held = null; },
  };
  confineMouse(win, { ipc: s.ipc, screen: s.screen, warn: (t) => s.warned.push(t) });
  return s;
}

{
  console.log("\nheld while a match is played, and at no other time");
  const s = scene();
  s.win.emit("focus");
  check("the main menu: nothing has been asked for, the mouse is free", s.held, null);
  s.play(true);
  check("the match runs: held to the window", s.held, RECT);
  check("…and a mouse already in it is not moved", s.mouse, { x: 1500, y: 500 });
  s.play(false);
  check("a menu or a dialog: free", s.held, null);
  s.mouse = { x: 50, y: 50 };
  await beat();
  check("…and left alone on the other monitor", [s.held, s.mouse], [null, { x: 50, y: 50 }]);
  s.play(true);
  check("the match runs again with the mouse over there: brought in, off the edge", [s.held, s.mouse], [RECT, { x: 1064, y: 164 }]);
  s.play(false, {});
  check("another window's page has no say", s.held, RECT);
  s.win.emit("closed");
  check("the window is gone: free", s.held, null);
}
{
  console.log("\nanother window has the player's attention");
  const s = scene();
  s.play(true);
  s.focus(false);
  check("free at once", s.held, null);
  s.mouse = { x: 50, y: 500 };
  s.play(false);
  s.play(true); // another player unpauses a LAN game
  await beat();
  check("unpaused meanwhile: nothing is touched", [s.held, s.mouse], [null, { x: 50, y: 500 }]);
  s.focus(true);
  check("back in the game: brought in and held", [s.held, s.mouse], [RECT, { x: 1064, y: 500 }]);
  s.win.minimized = true;
  s.win.emit("minimize");
  check("minimized: free", s.held, null);
  s.win.emit("closed");
}
{
  console.log("\na window that is not fullscreen");
  const s = scene({ fullscreen: false, mouse: { x: 1500, y: 80 } });
  s.play(true);
  check("the mouse on its title bar is left there, free", [s.held, s.mouse], [null, { x: 1500, y: 80 }]);
  s.mouse = { x: 1500, y: 130 };
  await beat();
  check("…and held once it comes in", s.held, RECT);
  s.rect = { left: 1100, top: 200, right: 2100, bottom: 1000 };
  s.win.emit("move");
  check("the window moves and the hold goes with it", [s.held, s.mouse], [s.rect, { x: 1500, y: 264 }]);
  s.mouse = { x: 1500, y: 180 };
  await beat();
  check("a mouse that got out of the hold is brought back, title bar or not", s.mouse, { x: 1500, y: 264 });
  s.win.emit("closed");
}
{
  console.log("\na page that cannot answer never keeps the mouse");
  const s = scene();
  s.play(true);
  s.win.emit("unresponsive");
  check("hung: free", s.held, null);
  s.win.emit("responsive");
  await beat();
  check("…and held again when it answers", s.held, RECT);
  s.win.webContents.emit("render-process-gone");
  check("crashed: free", s.held, null);
  s.play(true);
  s.win.webContents.emit("did-start-loading");
  check("reloading: free", s.held, null);
  await beat();
  check("…and stays so", s.held, null);

  const broken = scene();
  broken.screen.hold = () => { throw new Error("no such call"); };
  broken.play(true);
  broken.play(false);
  broken.play(true);
  check("a system call that fails is reported once and not tried again", [broken.held, broken.warned.length], [null, 1]);
}
{
  console.log("\nwhere it is put down, and where there is nothing to hold with");
  check("a corner", bringInside({ x: 5000, y: 5000 }, RECT), { x: 1935, y: 835 });
  check("a window smaller than the margin: its middle", bringInside({ x: 0, y: 0 }, { left: 10, top: 10, right: 31, bottom: 31 }), { x: 20, y: 20 });
  check("macOS has none", await mouseScreen(null, { platform: "darwin", env: {} }), null);
  check("nor has Wayland", await mouseScreen(null, { platform: "linux", env: { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" } }), null);
  const win = new EventEmitter();
  confineMouse(win, { ipc: new EventEmitter(), screen: null });
  check("…and nothing is listened for then", win.eventNames().length, 0);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
