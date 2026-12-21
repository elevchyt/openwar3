// A HEADLESS INSTANCE's frame clock (src/headless/bridge.ts, docs/headless-tests.md).
//
// The instance is a hidden window, and a hidden window's requestAnimationFrame is throttled or
// stopped outright — so a match there would load and then never step. Every loop in the page
// (the match, the loading polls, the model viewer's) asks for frames through that one function,
// so it is REPLACED here, the way render/frameCap.ts replaces it for the frame-rate cap: callbacks
// queued between two pumps run together, with one timestamp, as a display's refresh runs them.
//
// The pump is a plain timer. Nothing is drawn, so there is no refresh to wait for; and a
// boosted match spends most of each "frame" stepping (MapViewerScene's headless budget), so the
// timer's few milliseconds between frames are noise. A timer armed from a timer callback is
// clamped to 4 ms after a few nestings, which is what keeps an IDLE page (still loading) from
// spinning a core flat out.
//
// Side-effect module, imported at the top of main.ts after the frame cap: it must be in place
// before any module schedules a frame. In every window but a headless instance it does nothing.

import { headlessBridge } from "./bridge";

function installHeadlessPump(): void {
  if (!headlessBridge()) return;
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  let timer = 0;
  const run = (): void => {
    timer = 0;
    const t = performance.now();
    const batch = [...queue];
    queue.clear();
    for (const [, cb] of batch) {
      try {
        cb(t);
      } catch (err) {
        // One throwing callback must not swallow the rest of the frame (as in the real rAF).
        setTimeout(() => {
          throw err;
        });
      }
    }
  };
  window.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    const id = nextId++;
    queue.set(id, cb);
    if (!timer) timer = window.setTimeout(run, 0);
    return id;
  };
  window.cancelAnimationFrame = (id: number): void => {
    queue.delete(id);
    if (!queue.size && timer) {
      clearTimeout(timer);
      timer = 0;
    }
  };
}

installHeadlessPump();
