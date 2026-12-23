// ONE GAME AT A TIME, and the NEWEST launch wins: a copy that is already open is closed first.
//
// Two copies cost a player their profiles. The page's options, profiles and campaign progress are
// in localStorage, which the browser engine files under the page's ORIGIN, port included, and the
// second copy finds 8787 taken and opens on 8788 (electron/server.mjs): an empty store, which
// reads as "my profile is gone". The Linux updater makes two copies by itself, since it starts
// the new AppImage before the old one has quit. On the SAME port it is no better: the first copy
// holds the storage's lock, so the second reads nothing and what it writes is not kept.
//
// Electron's single-instance lock is the messenger. A launch that is refused it has, by asking,
// raised `second-instance` in the copy that holds it; that copy quits the ordinary way (the page
// says goodbye to its LAN game and writes its replay, main.mjs `close`), and this launch goes on
// asking until the lock is free, which is when the old process, its port and its databases are.
//
// The lock belongs to the engine's folder (`userData`), so a copy started with a data folder of
// its own (`XDG_CONFIG_HOME`, `--user-data-dir`) is a different game and is left alone. The
// headless test tool never calls this at all.

/** How long a new launch waits for the old copy (ours): its close hold (CLOSE_GRACE_MS, 5 s), its
 *  relay's (STOP_GRACE_MS, 1 s) and EXIT_AFTER_MS below, with room to spare. */
const WAIT_MS = 15_000;
const RETRY_MS = 200;
/** A quit that has not ended the process by now is stuck, and is ended (ours). */
const EXIT_AFTER_MS = 9_000;

/** Block this thread. The wait is BEFORE `ready` on purpose, so the engine has not yet opened the
 *  databases the other copy is still writing. */
const sleepSync = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/**
 * Close any copy already running and take its place. Call before `ready`, once `userData` is set.
 * True when this process is the only game; false when the other copy would not go.
 */
export function takeOver(app, { sleep = sleepSync, now = Date.now, waitMs = WAIT_MS, exitAfterMs = EXIT_AFTER_MS } = {}) {
  const deadline = now() + waitMs;
  while (!app.requestSingleInstanceLock()) {
    if (now() >= deadline) return false;
    sleep(RETRY_MS);
  }
  // …and it is this copy's turn to make way for the next one. The launch that is waiting asks
  // several times a second, so only the first is acted on.
  let leaving = false;
  app.on("second-instance", () => {
    if (leaving) return;
    leaving = true;
    console.log("[OpenWar3] another copy was started: closing this one");
    setTimeout(() => app.exit(0), exitAfterMs).unref?.();
    app.quit();
  });
  return true;
}
