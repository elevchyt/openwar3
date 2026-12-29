// Closing the game's window: Alt+F4, the title bar's X, Exit Program, a quit of the whole app.
//
// Two things stand between a close and the window going, and both are the PAGE's to answer:
//
//  1. In a match, a close nobody has confirmed is a QUESTION: the page raises the game's own Exit
//     Program box (the F10 menu's ConfirmQuitPanel) and the window stays. Exit Program in that box
//     comes back as `ow3:exit`, which is the answer. A window manager takes Alt+F4 for itself and
//     hands the app nothing but a `close`, so the X beside it cannot be told apart from the key
//     and asks too.
//  2. A close that does go through is a CHOSEN departure, and a player in a LAN game has to say so
//     before the socket goes: a bare close reads to the relay as a DROP, and the room stops behind
//     "Waiting for players..." for somebody who is not coming back (docs/multiplayer.md "A player
//     who drops"). So it is held while the page sends its `leave` (`ow3native.onClosing`).
//
// The page has `graceMs` to answer either way, so one that is hung, or never asked to listen,
// cannot keep the window open. No Electron import: the test hands it stand-ins.

/**
 * Hold `win`'s closes for its page. `sure()` says that a close is not to be questioned whatever
 * the page is doing: the app itself is quitting (an update, a relaunch, a newer copy asking).
 */
export function holdClose(win, { ipc, graceMs, sure }) {
  /** Exit Program was pressed: the player has already said yes. */
  let confirmed = false;
  /** The page has let go, so the next `close` is the real one. */
  let through = false;
  /** What the page is being asked: nothing, whether to close at all, or only to say goodbye. */
  let asked = null;
  let timer = null;

  const fromPage = (fn) => (ev) => {
    if (ev.sender === win.webContents) fn();
  };
  const ready = fromPage(() => {
    if (!asked) return;
    clearTimeout(timer);
    through = true;
    if (!win.isDestroyed()) win.close();
  });
  // The page is showing its box. Only a close that was a question can be held: one that is sure
  // may have overtaken it, and that one is still going.
  const held = fromPage(() => {
    if (asked !== "question") return;
    clearTimeout(timer);
    asked = null;
  });
  const exit = fromPage(() => {
    confirmed = true;
    win.close();
  });

  win.on("close", (event) => {
    if (through) return;
    // Every close but the last is refused, a repeated one included: holding Alt+F4 down sends a
    // stream of them, and the second used to go straight through while the page was being asked.
    event.preventDefault();
    const next = confirmed || sure() ? "goodbye" : "question";
    if (asked === "goodbye" || asked === next) return;
    asked = next;
    clearTimeout(timer);
    timer = setTimeout(() => {
      through = true;
      if (!win.isDestroyed()) win.close();
    }, graceMs);
    win.webContents.send("ow3:closing", next === "question");
  });
  win.on("closed", () => {
    clearTimeout(timer);
    ipc.off("ow3:close-ready", ready);
    ipc.off("ow3:close-held", held);
    ipc.off("ow3:exit", exit);
  });
  ipc.on("ow3:close-ready", ready);
  ipc.on("ow3:close-held", held);
  // Exit Program asks for that same close. The page's own `window.close()` cannot stand in for it:
  // Electron destroys the page at once, with no `close` event, so a LAN player who left that way
  // never said so and the match's replay was never written.
  ipc.on("ow3:exit", exit);
}
