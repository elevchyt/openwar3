// A DOODAD's scale is applied along the MAP's axes, after its rotation — not along the model's
// own axes as mdx-m3-viewer does (handlers/w3x/doodad.js: rotate, then `scale` in local space).
//
// No file states the order, so it is read off a map that depends on it. Direct Strike outlines
// its build area with `City_LowWall_ShortEndCap` (a 60 × 60 model) flattened to z 0.01. There
// are four caps at the rectangle's corners, (6560|7648, 1376|2976). Its two short edges, centred
// at x 7104, are scaled 18.5 × 0.25 and turned ±90°: 18.5 × 60 = 1110 spans the 1088 between the
// caps along WORLD X. Its two long edges, centred at y 2176, are 0.25 × 28 and also turned ±90°:
// 28 × 60 = 1680 spans the 1600 between the caps along WORLD Y. Read in the model's own axes,
// every edge was turned a quarter-turn onto the other axis, and the outline became a white cross
// through the middle of the build area. The editor's own quirk is the same rule seen from the
// other side: a stretched doodad that is rotated comes out skewed.
//
// World-axis scale after a rotation is a SHEAR, and an instance carries only location, rotation
// and scale. So this is exact at multiples of 90°, which is where a stretched doodad is almost
// always placed (the editor turns walls and fences in quarter-turns), and at any other angle it
// keeps each model axis as long as the world-axis scale would make it, without the skew.
//
// Only DOODADS (a `doodid` row). Destructables are placed through the same viewer class, but
// nothing here has shown how their scale is applied, and a bridge deck is walked on
// (walkableHeight.ts).

export interface ScaledDoodad {
  instance: { localRotation: Float32Array; localScale: Float32Array; setScale?(s: ArrayLike<number>): unknown };
  row?: { string(c: string): string | undefined };
}

/** The local scale whose model axes come out as long as a world-axis (`sx`, `sy`) scale would
 *  make them after a turn of `theta` about Z. Exact at multiples of 90°. */
export function worldAxisScale(sx: number, sy: number, theta: number): [number, number] {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [Math.hypot(sx * c, sy * s), Math.hypot(sx * s, sy * c)];
}

/** Rescales each doodad appended to `doodads` since the last call, once. */
export class DoodadScale {
  private seen: unknown[] | null = null;
  private cursor = 0;

  update(doodads: ScaledDoodad[]): void {
    if (doodads !== this.seen) {
      this.seen = doodads; // a new map, a new array
      this.cursor = 0;
    }
    for (; this.cursor < doodads.length; this.cursor++) {
      const d = doodads[this.cursor];
      if (!d?.row?.string("doodid")) continue;
      const { localRotation: q, localScale: sc } = d.instance;
      if (Math.abs(sc[0] - sc[1]) < 1e-6) continue; // even in X and Y: the order does not matter
      const theta = 2 * Math.atan2(q[2], q[3]); // a doodad turns about Z alone (.doo `angle`)
      const [x, y] = worldAxisScale(sc[0], sc[1], theta);
      const next = [x, y, sc[2]];
      if (d.instance.setScale) d.instance.setScale(next);
      else sc.set(next);
    }
  }
}
