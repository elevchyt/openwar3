import { OCCLUSION } from "../data/gameplayConstants";

// Options → Video → Occlusion: the scenery that hides a unit fades out of the way.
//
// WHAT THE GAME DOES, AND WHERE IT SAYS SO. Nothing about this row is guessed — it is all in
// `UI\MiscData.txt` [Occlusion] (`OCCLUSION`, data/gameplayConstants.ts): an occluder fades to
// `OccluderColor` = 128,255,255,255 (ARGB — white at alpha 128, so HALF transparent and its own
// colours kept) over `OccluderFadeTime` = 300 ms, and back. What occludes is a per-type HEIGHT:
// DestructableData.slk `occH` ("Occlusion Height", WESTRING_BEVAL_BOCH) — 230 on every tree wall,
// 400 on the gates, 0 on barrels, crates and stumps — and unitUI `occH` on the 88 neutral
// buildings, which `BuildingsOcclude = 0` switches off. A cinematic turns the whole thing off for
// its length (`EnableOcclusion`, from Blizzard.j's CinematicModeExBJ), and back on as it leaves.
//
// WHAT IS OURS (the developer's call, issue: "any doodads that hide units behind them"):
//
//   • Plain DOODADS occlude too. Doodads.slk has no `occH` column at all, so a rock arch or a
//     statue is measured off its MODEL — the height of its bind-pose box (`model.ow3Aabb`, the
//     viewer patch's setupgeosets.js) — where a destructible's height is its row's.
//   • The occluder is that box, TURNED and SCALED with the prop (`localRotation`/`localScale`),
//     narrowed by `FOOTPRINT_SHRINK`: a canopy is round, and the corners of its square box are
//     air. A unit is "behind" a prop when the straight line from the camera to the middle of the
//     unit's own box passes through the prop's — one ray per unit, not a silhouette test, which
//     is the "discreet" half of the brief: a tree the line only grazes stays solid.
//   • Units only, never a building (a base behind a forest is not a unit lost in it), and only a
//     unit the local player can SEE: a tree that fades over an enemy in the fog would be a scout.
//   • A WALKABLE prop never occludes — a bridge deck is under the unit standing on it, and the
//     line to that unit passes through the deck's box from above.
//
// It is purely this machine's picture: it touches `ow3Fade` on the viewer's instances (a
// multiplier the patch keeps apart from the vertex colour, which the fog pass, the harvest blink
// and a spell's target tint all rewrite) and nothing the sim, a replay or a save can see.
// The patch draws a faded prop LAST and as one pane (`Scene.ow3RenderFadedProps`): its body goes into
// the depth buffer first, so what is authored inside it does not show through.

/** What a placed prop is, as far as this pass needs it. Matches the doodad widgets of
 *  mdx-m3-viewer's w3x map (`map.doodads`), the .doo's and the script-made alike. */
export interface OccluderWidget {
  instance: OccluderInstance;
  row?: { string(c: string): string | undefined; number(c: string): number };
}

export interface OccluderInstance {
  localLocation: Float32Array;
  localRotation?: Float32Array;
  localScale?: Float32Array;
  rendered?: boolean;
  /** The patch's occlusion fade (modelinstance.js); 1 = solid. */
  ow3Fade?: number;
  model?: { ow3Aabb?: Float32Array } | unknown;
}

/** A unit to test — its drawn instance (`localLocation` is the drawn position, height included). */
export interface OccludeeInstance {
  localLocation: Float32Array;
  localScale?: Float32Array;
  model?: { ow3Aabb?: Float32Array } | unknown;
}

/** The occluder's alpha at full fade: `OccluderColor`'s A of 255. */
const FADED = OCCLUSION.OccluderColor[0] / 255;
/** Fade rate, in alpha per ms — the whole way (1 → FADED) in `OccluderFadeTime`. */
const FADE_PER_MS = (1 - FADED) / OCCLUSION.OccluderFadeTime;

/** How much of a prop's square box (on X and Y) is taken as solid. OURS: a canopy or a boulder
 *  is round, so the corners of its box are air, and the full box faded a tree a unit was only
 *  standing beside. 0.7 is roughly the circle inscribed in the square, a little generous. */
const FOOTPRINT_SHRINK = 0.7;

/** A doodad this short cannot hide anything taller than a sheep. OURS — the cut only spares the
 *  grass, flowers and pebbles the cost of being indexed at all; the ray test would pass over
 *  them anyway. */
const MIN_DOODAD_HEIGHT = 48;

/** The test is re-run this often (ms of real time); the fade between runs is per frame. OURS:
 *  20 Hz is well inside the 300 ms the fade takes, so the lag never shows. */
const TEST_EVERY_MS = 50;

/** Grid cell for the occluder index, in world units. */
const CELL = 256;

/** How far from the camera's focus a unit is tested, in camera distances. OURS: the visible
 *  ground at the default angle reaches about 0.8 of the distance to the side and 1.2 forward. */
const TEST_RADIUS = 1.6;

interface Occ {
  inst: OccluderInstance;
  /** World → occluder-local: subtract `x,y,z`, rotate by the conjugate quaternion, divide by s. */
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  sx: number; sy: number; sz: number;
  /** The local box, already narrowed and capped at the occlusion height. */
  box: Float32Array;
  /** World height of its top, for the ray's reach. */
  top: number;
  /** World radius of its footprint circle, for the grid. */
  r: number;
  /** Fade: current, and where it is going. */
  fade: number;
  hit: number;
}

export class Occlusion {
  /** The player's switch (Options → Video → Occlusion). */
  enabled = true;
  /** The map's switch (`EnableOcclusion`) — a cinematic turns it off for its length. */
  scriptEnabled = true;

  private occs: Occ[] = [];
  private grid = new Map<number, Occ[]>();
  private indexed = -1; // how many widgets the index was built from
  private maxTop = 0;
  private maxR = 0;
  /** Occluders not at rest (fading, or held faded) — the only ones touched per frame. */
  private live = new Set<Occ>();
  private sinceTest = Infinity;
  private stamp = 0;

  /** Forget everything (a new map). */
  reset(): void {
    for (const o of this.live) o.inst.ow3Fade = 1;
    this.occs = [];
    this.grid.clear();
    this.live.clear();
    this.indexed = -1;
  }

  /**
   * One frame. `widgets` is the map's whole prop list (it grows while models stream in, which is
   * what re-indexes it); `units` are this frame's drawn, visible, non-building units; `eye` the
   * camera's world position, `fx,fy` its focus and `dist` its distance to it.
   */
  update(
    dtMs: number,
    widgets: readonly OccluderWidget[],
    units: Iterable<OccludeeInstance>,
    eye: ArrayLike<number>,
    fx: number,
    fy: number,
    dist: number,
  ): void {
    const on = this.enabled && this.scriptEnabled;
    if (on && widgets.length !== this.indexed) this.index(widgets);
    this.sinceTest += dtMs;
    if (on && this.sinceTest >= TEST_EVERY_MS) {
      this.sinceTest = 0;
      this.test(units, eye, fx, fy, dist);
    } else if (!on) {
      // Off: whatever is faded comes back at the game's own rate, and nothing new is hit.
      for (const o of this.live) o.hit = -1;
    }
    this.fade(dtMs);
  }

  private index(widgets: readonly OccluderWidget[]): void {
    // Keep the fades of the props already known; a rebuild must not snap a faded tree back.
    const known = new Map<OccluderInstance, Occ>();
    for (const o of this.occs) known.set(o.inst, o);
    this.occs = [];
    this.grid.clear();
    this.maxTop = 0;
    this.maxR = 0;
    for (const w of widgets) {
      const o = known.get(w.instance) ?? this.occluderOf(w);
      if (!o) continue;
      this.occs.push(o);
      this.maxTop = Math.max(this.maxTop, o.top);
      this.maxR = Math.max(this.maxR, o.r);
      const c0x = Math.floor((o.x - o.r) / CELL), c1x = Math.floor((o.x + o.r) / CELL);
      const c0y = Math.floor((o.y - o.r) / CELL), c1y = Math.floor((o.y + o.r) / CELL);
      for (let cy = c0y; cy <= c1y; cy++) {
        for (let cx = c0x; cx <= c1x; cx++) {
          const k = cellKey(cx, cy);
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(o);
        }
      }
    }
    this.indexed = widgets.length;
  }

  /** The occluder a prop is, or null when it hides nothing. */
  private occluderOf(w: OccluderWidget): Occ | null {
    const inst = w.instance;
    const row = w.row;
    const aabb = (inst.model as { ow3Aabb?: Float32Array } | undefined)?.ow3Aabb;
    if (!row || !aabb || !inst.localLocation) return null; // a start marker, or nothing drawn
    if (row.number("walkable") === 1) return null; // a bridge deck is under its walkers
    const isDest = row.string("DestructableID") !== undefined;
    const s = inst.localScale ?? ONE3;
    const sz = s[2] || 1;
    // A destructible's height is its row's `occH` (0 = it never occludes); a doodad's is its model.
    let localTop = aabb[5];
    if (isDest) {
      const occH = row.number("occH");
      if (!(occH > 0)) return null;
      localTop = Math.min(aabb[5], occH / sz);
    } else if (aabb[5] * sz < MIN_DOODAD_HEIGHT) {
      return null;
    }
    if (localTop <= aabb[2]) return null;
    const cx = (aabb[0] + aabb[3]) / 2, cy = (aabb[1] + aabb[4]) / 2;
    const hx = ((aabb[3] - aabb[0]) / 2) * FOOTPRINT_SHRINK, hy = ((aabb[4] - aabb[1]) / 2) * FOOTPRINT_SHRINK;
    const box = new Float32Array([cx - hx, cy - hy, aabb[2], cx + hx, cy + hy, localTop]);
    const q = inst.localRotation ?? IDENTITY_Q;
    const [x, y, z] = inst.localLocation;
    const sx = s[0] || 1, sy = s[1] || 1;
    // The footprint circle in world units: the box's farthest corner from the origin, scaled.
    const r = Math.hypot(Math.max(Math.abs(box[0]), Math.abs(box[3])) * sx, Math.max(Math.abs(box[1]), Math.abs(box[4])) * sy);
    return {
      inst, x, y, z, qx: q[0], qy: q[1], qz: q[2], qw: q[3], sx, sy, sz, box,
      top: z + localTop * sz, r, fade: inst.ow3Fade ?? 1, hit: -1,
    };
  }

  private test(units: Iterable<OccludeeInstance>, eye: ArrayLike<number>, fx: number, fy: number, dist: number): void {
    const stamp = ++this.stamp;
    const ex = eye[0], ey = eye[1], ez = eye[2];
    const reach2 = (dist * TEST_RADIUS) ** 2;
    for (const u of units) {
      const loc = u.localLocation;
      const px = loc[0], py = loc[1];
      if ((px - fx) ** 2 + (py - fy) ** 2 > reach2) continue;
      // The middle of the unit's own box, as drawn — a Tauren's chest, a Wisp's glow.
      const ab = (u.model as { ow3Aabb?: Float32Array } | undefined)?.ow3Aabb;
      const us = u.localScale?.[2] ?? 1;
      const pz = loc[2] + (ab ? Math.max(16, ((ab[2] + ab[5]) / 2) * us) : 48);
      // The ray only matters while it is below the tallest occluder: past that height (t) it
      // has climbed over everything, so only the ground it crosses up to there is searched.
      const dz = ez - pz;
      if (dz <= 0 || pz >= this.maxTop) continue;
      const tReach = Math.min(1, (this.maxTop - pz) / dz);
      const qx = px + (ex - px) * tReach, qy = py + (ey - py) * tReach;
      const pad = this.maxR;
      const c0x = Math.floor((Math.min(px, qx) - pad) / CELL), c1x = Math.floor((Math.max(px, qx) + pad) / CELL);
      const c0y = Math.floor((Math.min(py, qy) - pad) / CELL), c1y = Math.floor((Math.max(py, qy) + pad) / CELL);
      for (let cy = c0y; cy <= c1y; cy++) {
        for (let cx = c0x; cx <= c1x; cx++) {
          const list = this.grid.get(cellKey(cx, cy));
          if (!list) continue;
          for (const o of list) {
            if (o.hit === stamp) continue;
            if (o.inst.rendered === false) continue; // felled, removed, or never seen
            if (pz >= o.top) continue; // the unit stands above it
            if (hits(o, px, py, pz, ex, ey, ez, tReach)) {
              o.hit = stamp;
              this.live.add(o);
            }
          }
        }
      }
    }
    // Everything faded and not hit this time heads back to solid.
    for (const o of this.live) if (o.hit !== stamp) o.hit = -1;
  }

  private fade(dtMs: number): void {
    if (!this.live.size) return;
    const step = FADE_PER_MS * dtMs;
    for (const o of this.live) {
      const to = o.hit > 0 ? FADED : 1;
      const f = o.fade < to ? Math.min(to, o.fade + step) : Math.max(to, o.fade - step);
      o.fade = f;
      o.inst.ow3Fade = f;
      if (f === 1 && o.hit <= 0) this.live.delete(o);
    }
  }
}

const ONE3 = new Float32Array([1, 1, 1]);
const IDENTITY_Q = new Float32Array([0, 0, 0, 1]);

/** A cell's key: two 16-bit halves (a map is at most 256 cells of 256 a side, plus margin). */
const cellKey = (cx: number, cy: number): number => ((cx + 0x8000) << 16) | ((cy + 0x8000) & 0xffff);

/** Does the segment from the unit (p) toward the eye (e), up to `tMax`, pass through `o`'s box?
 *  Both ends are taken into the occluder's own frame — its rotation undone, its scale divided
 *  out — and met with a slab test there. The unit's own end is excluded (t > a sliver), so a
 *  unit standing INSIDE a prop's box (under an arch) still counts, and one level with it does. */
function hits(o: Occ, px: number, py: number, pz: number, ex: number, ey: number, ez: number, tMax: number): boolean {
  unrotate(o, px - o.x, py - o.y, pz - o.z, P0);
  unrotate(o, ex - o.x, ey - o.y, ez - o.z, P1);
  let t0 = 1e-3, t1 = tMax;
  const box = o.box;
  for (let k = 0; k < 3; k++) {
    const a = P0[k], d = P1[k] - a;
    const lo = box[k], hi = box[k + 3];
    if (Math.abs(d) < 1e-9) {
      if (a < lo || a > hi) return false;
      continue;
    }
    let ta = (lo - a) / d, tb = (hi - a) / d;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  return true;
}

/** The two ends of the ray in the occluder's frame (scratch: the test runs thousands a second). */
const P0 = new Float64Array(3);
const P1 = new Float64Array(3);

/** (x, y, z) into the occluder's frame: rotated by the CONJUGATE of its quaternion, then its
 *  scale divided out. v' = v + 2w(q×v) + 2q×(q×v), with q negated. */
function unrotate(o: Occ, x: number, y: number, z: number, out: Float64Array): void {
  const qx = -o.qx, qy = -o.qy, qz = -o.qz, qw = o.qw;
  const cx = qy * z - qz * y, cy = qz * x - qx * z, cz = qx * y - qy * x;
  const ccx = qy * cz - qz * cy, ccy = qz * cx - qx * cz, ccz = qx * cy - qy * cx;
  out[0] = (x + 2 * (qw * cx + ccx)) / o.sx;
  out[1] = (y + 2 * (qw * cy + ccy)) / o.sy;
  out[2] = (z + 2 * (qw * cz + ccz)) / o.sz;
}
