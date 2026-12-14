// The match's worker (docs/sim-worker.md) runs the same scene code as the page, minus the picture.
// That code was written for a window, so a few names it reaches for at import or along the
// host's paths are given here, BEFORE anything else is imported: `window` is the worker's own
// global, and `document` (and every DOM object made from it) is a stand-in that accepts any
// call and answers with itself — the HUD, the overlays and the viewer's GL calls a host-side
// method touches on its way through do nothing, which is all a worker needs of them.

/** Anything: a call, a `new`, any property — answered with itself; a number or a string where
 *  one is asked for (0, ""), and never a promise (`then` is absent). */
export const NOTHING: any = new Proxy(function nothing() {}, {
  get(_t, p) {
    if (p === Symbol.toPrimitive) return (hint: string) => (hint === "string" ? "" : 0);
    if (p === Symbol.iterator) return function* () {};
    if (p === "then" || p === "toJSON") return undefined;
    if (p === "length" || p === "size" || p === "width" || p === "height") return 0;
    return NOTHING;
  },
  set() {
    return true;
  },
  apply() {
    return NOTHING;
  },
  construct() {
    return NOTHING;
  },
  has() {
    return false;
  },
});

/** Like NOTHING, but every call answers `undefined`: the worker's sound board, which plays
 *  nothing (the page plays the script's sounds — forward.ts), so no sound is ever "playing",
 *  pending, or of any length here. */
export const SILENT: any = new Proxy(function silent() {}, {
  get(_t, p) {
    if (p === Symbol.toPrimitive) return () => 0;
    if (p === "then" || p === "toJSON") return undefined;
    return SILENT;
  },
  set() {
    return true;
  },
  apply() {
    return undefined;
  },
});

declare const __OW3_PERF_CONSOLE__: boolean;
const g = globalThis as any;
if (typeof g.document === "undefined") {
  g.window = g;
  g.document = NOTHING;
  g.HTMLElement = class {};
  g.HTMLCanvasElement = class {};
  g.HTMLImageElement = class {};
  g.HTMLDivElement = class {};
  g.Element = class {};
  g.Node = class {};
  g.Image = class {};
  g.EventTarget = g.EventTarget ?? class {};
  class Observer {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): unknown[] {
      return [];
    }
  }
  g.ResizeObserver = Observer;
  g.MutationObserver = Observer;
  g.IntersectionObserver = Observer;
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  // The worker's "frames" (the scene's loop): every 20 ms counted from the START of the last one,
  // and at once when it ran over — a loop that waited a fixed time after a long frame fell
  // behind real time on a phone.
  let frameAt = 0;
  let requested = 0;
  let since = performance.now();
  let busy = 0;
  let frames = 0;
  g.requestAnimationFrame = (f: (t: number) => void) => {
    requested++;
    const now = performance.now();
    const wait = Math.max(0, frameAt + 20 - now);
    return setTimeout(() => {
      frameAt = performance.now();
      const asked = requested;
      try {
        f(frameAt);
      } catch (err) {
        // A frame that threw never asked for the next one: the match would stop dead. It is
        // reported (worker.ts sends uncaught errors to the page's fault reports) and goes on.
        if (requested === asked) g.requestAnimationFrame(f);
        setTimeout(() => {
          throw err;
        });
      }
      busy += performance.now() - frameAt;
      frames++;
      if ((__OW3_PERF_CONSOLE__ || import.meta.env.DEV) && frameAt - since >= 5000) {
        // How much of its thread the match takes, every 5 s (a phone's logcat, a desktop's console).
        console.info(`[sim-worker] busy ${Math.round((100 * busy) / (frameAt - since))}% over ${frames} frames`);
        since = frameAt;
        busy = 0;
        frames = 0;
      }
    }, wait);
  };
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.requestIdleCallback = (f: () => void) => setTimeout(f, 1);
  g.cancelIdleCallback = (id: number) => clearTimeout(id);
  g.addEventListener = g.addEventListener ?? (() => {});
  g.innerWidth = 1280;
  g.innerHeight = 720;
  g.devicePixelRatio = 1;
  g.screen = { width: 1280, height: 720 };
  // The page's localStorage, copied in at boot (worker.ts `adoptStorage`); writes stay here and
  // are passed back where they matter (a game cache).
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  g.sessionStorage = g.localStorage;
}
