// The Android app's performance levers (docs/android.md, "Performance"): the ones that trade
// something a player could in principle notice — an off-screen clock reached a few frames late,
// a HUD readout refreshed at 30 Hz instead of every frame — for the frame time a phone needs to
// hold 60 fps. Each lever reads `mobilePerf()` and is the desktop's behaviour when it is false,
// so the desktop app is untouched.

let on: boolean | undefined;

/** The Android app (the bridge platform/android.ts installs at import), or `?mobileperf` to
 *  measure the levers on a desktop. Asked lazily — a module may load before the bridge is in —
 *  and then remembered: neither can change while the page is up. */
export function mobilePerf(): boolean {
  if (on === undefined && typeof window !== "undefined") {
    on =
      (window as unknown as { ow3native?: { platform?: string } }).ow3native?.platform === "android" ||
      (typeof location !== "undefined" && new URLSearchParams(location.search).has("mobileperf"));
  }
  // A profiling build's remote switch (`ow3MobilePerf`, PerfProfiler's eval) for A/B runs.
  const forced = (globalThis as { ow3MobilePerf?: boolean }).ow3MobilePerf;
  return forced ?? on ?? false;
}

/** How many frames apart the viewer ticks an off-screen cell (mdx-m3-viewer's Scene.update,
 *  `ow3HiddenStride`): its instances then get the time they are owed in one step. */
export const HIDDEN_STRIDE = 4;

/** The world scene's culling cell, in world units (the viewer's own is 2048, sixteen tiles): a
 *  frame's view touches six-odd of those, holding ~8× the instances actually on screen, and
 *  every one of them is tested and ticked each frame. Eight tiles measured best (vs 4 and 16). */
export const GRID_CELL = 1024;

/** How many frames apart map furniture IN VIEW is re-posed (`ow3StaticStride`): trees are most
 *  of what a frame sees (~75 poses a frame at 2, ~25 µs each on a phone), and their slow idle
 *  sway sampled at 15 Hz looks the same. Drawn every frame. */
export const STATIC_STRIDE = 4;

/** A phone's sim step rate in a game of its own (MapViewerScene.simHz). The sim is ~45% of a
 *  phone's frame budget at 60 steps a second with a hundred-odd units, and grows with the
 *  armies; at 20 it is a third of that, and the drawing interpolates between the steps
 *  (RtsController.interpolate) so motion stays 60 fps smooth. Every sim rule runs on the step's
 *  `dt`, and its per-step budgets scale with it (SimWorld.stepMul). */
export const SIM_HZ_MOBILE = 20;

/** A profiling build's experiment switch (PerfProfiler `--es key <name>`): true when set. Read
 *  only at a few measuring points; nothing in a release sets one. */
export function perfFlag(name: string): boolean {
  const f = (globalThis as { ow3Flags?: Record<string, boolean> }).ow3Flags;
  return !!f && f[name] === true;
}

/**
 * A phone's guard on DOM writes that change nothing (installed by platform/android.ts).
 *
 * Measured in a 4-player melee: the HUD re-set `hidden` on its command-card cooldowns and hero
 * slots ~750 times a second, re-set the same text ~60 times, and the cursor code called
 * `classList.add/remove` on <body> every frame. A write of the value already there changes
 * nothing on screen, but the DOM still records it — `classList.add` of a class the element has
 * re-writes the attribute by spec — and Blink then re-styles: on <body> the whole document. On a
 * desktop that is lost in the noise; on a phone removing the HUD's per-frame pass alone was
 * worth 5 fps. These setters keep their meaning exactly; they only skip the no-op.
 */
export function installDomWriteGuards(): void {
  const g = globalThis as { ow3DomGuards?: boolean };
  if (g.ow3DomGuards || typeof HTMLElement === "undefined") return;
  g.ow3DomGuards = true;
  const hidden = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidden");
  if (hidden?.get && hidden.set) {
    const get = hidden.get, set = hidden.set;
    Object.defineProperty(HTMLElement.prototype, "hidden", {
      ...hidden,
      set(this: HTMLElement, v: unknown) {
        const now = get.call(this);
        if (now === v || (typeof v !== "string" && now === !!v)) return;
        set.call(this, v);
      },
    });
  }
  const text = Object.getOwnPropertyDescriptor(Node.prototype, "textContent");
  if (text?.get && text.set) {
    const get = text.get, set = text.set;
    Object.defineProperty(Node.prototype, "textContent", {
      ...text,
      set(this: Node, v: unknown) {
        // Only a plain text change is skipped: an element holding exactly that one text node.
        const s = v === null || v === undefined ? "" : String(v);
        const only = this.firstChild;
        if (only && only === this.lastChild && only.nodeType === 3 && get.call(this) === s) return;
        set.call(this, v);
      },
    });
  }
  const add = DOMTokenList.prototype.add, remove = DOMTokenList.prototype.remove;
  DOMTokenList.prototype.add = function (this: DOMTokenList, ...tokens: string[]): void {
    for (const t of tokens) {
      if (!this.contains(t)) return add.apply(this, tokens);
    }
  };
  DOMTokenList.prototype.remove = function (this: DOMTokenList, ...tokens: string[]): void {
    for (const t of tokens) {
      if (this.contains(t)) return remove.apply(this, tokens);
    }
  };
}

/** How many frames apart a body IN VIEW that wears a shared skeleton and carries nothing is
 *  re-posed (`ow3DynamicStride`): its matrix follows it every frame, only its clip steps at 30 Hz. */
export const DYNAMIC_STRIDE = 2;

/** How many sliced steps apart a DORMANT unit takes its turn (SimWorld.dormantStride): one standing
 *  idle with nothing on it and no enemy within 1 500 units — most of a custom map's creatures. It
 *  is handed the time it was owed, so it keeps every clock; it only answers up to 0.35 s later,
 *  and an enemy walking up from beyond that reach takes seconds to arrive. 8 (it was 4): at 4,
 *  Mini RPG's ~440 sleeping monsters were still most of a phone's sim (Galaxy A51: a 50 ms step
 *  budget nearly used up). */
export const DORMANT_STRIDE = 8;

/** The HUD's sparkle canvases (ui/modalButtonFx.ts, heroLevelFx.ts, questButtonFx.ts) and the
 *  decoded icons' (render/blputil.ts): on a phone kept in memory rather than on the GPU, so
 *  redrawing one is a small texture upload rather than a raster task on the browser's GPU thread
 *  — ~100 ms of every second of it on a Galaxy A51 with a few buttons lit. Nothing on a desktop. */
export const FX_CANVAS: CanvasRenderingContext2DSettings = { get willReadFrequently() { return mobilePerf(); } } as CanvasRenderingContext2DSettings;
