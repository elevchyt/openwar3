// WALKABLE DESTRUCTIBLES — the bridges, ramps and platforms a unit stands ON TOP OF.
//
// `Units\DestructableData.slk` has a `walkable` column, 1 on 106 of its 247 types: every
// bridge (`LT00`-`LT11` wood, `YT00`-`YT31` rock and stone, `DTsb`-`DTs3` the demon force
// bridge), the stone ramps, the Dalaran thrones, and the invisible platforms a mapmaker
// builds a second storey out of. It is the one column in the table that has nothing to do
// with what the thing is made of or how it dies.
//
// **It is a HEIGHT flag, not a pathing one.** Where a unit may walk is already settled by the
// type's `pathTex` (`PathTextures\CityBridgeLarge45.tga` and friends), which is stamped like
// any other footprint and is what makes the water under a bridge crossable at all. What
// `walkable` adds is that the deck, rather than the terrain, is the floor — and a bridge spans
// a gap precisely because the terrain under it is far below. Without this a unit crossing
// Strahnbrad's bridge is drawn down in the streambed, walking THROUGH the thing it is
// supposed to be on.
//
// The reference resolves the height by **casting a ray straight down at the model's own
// geometry** and taking the nearest surface it meets. Warsmash does exactly this and its shape
// is worth quoting, because it also settles what happens where two of them overlap and what
// happens off the edge of one:
//
//     ray.set(x, y, 4096, 0, 0, -8192);                 // QuadtreeIntersectorFindsWalkableRenderHeight
//     if (instance.intersectRayWithCollision(ray, out, true, true)) z = max(z, out.z);
//     …
//     final float unitZ = Math.max(getWalkableRenderHeight(unitX, unitY),
//                                  terrain.getGroundHeight(unitX, unitY));
//
// — the highest surface wins, and the GROUND is always in that max, so a unit that steps off
// the deck is back on the grass in the same breath and a map with no walkables costs nothing.
//
// We do the ray once per query against triangles transformed into world space at load, rather
// than per frame against a live instance: a destructible does not move, so its deck is a fixed
// piece of geometry, and the only thing that changes is who is standing on it.
//
// Verified against the install rather than assumed. Human01 (The Defense of Strahnbrad) places
// one `LT05` — "Long Bridge, Diagonal 1", `Doodads\Terrain\WoodBridgeLarge45` — at
// (1216, -960) with the .doo's own z of **-114**. The terrain there is -165 at the middle of
// the span and about +73 at either bank; the model's deck runs from z 195 at the ends up to
// 274 at the crown of the arch, so placed at -114 it meets the banks at +81 and rises to +160
// over the water. That is a bridge, and the numbers are the data's.

/** A model's geometry as the MDX parser hands it over — vertices as a flat XYZ array and
 *  faces as vertex indices. Structural on purpose: nothing here imports the viewer. */
export interface WalkableGeoset {
  vertices: ArrayLike<number>;
  faces: ArrayLike<number>;
}

/** Where a walkable destructible was placed, in the .doo's own terms. */
export interface WalkablePlacement {
  x: number;
  y: number;
  /** The .doo's z, which is an ABSOLUTE world height: the viewer moves the instance to
   *  `doodad.location` verbatim and adds no terrain under it. */
  z: number;
  angle: number; // radians, about world Z
  scale: [number, number, number];
}

/** A bone's translation track, frames ascending. `interpolationType` is the MDX one (0 none,
 *  1 linear, 2 Hermite, 3 Bezier); the tangents are there for the last two. Absent, linear. */
export interface LiftTrack {
  frames: ArrayLike<number>;
  values: ArrayLike<ArrayLike<number>>;
  interpolationType?: number;
  inTans?: ArrayLike<ArrayLike<number>>;
  outTans?: ArrayLike<ArrayLike<number>>;
}

/** How far up a translation track has carried its bone at `frame` of the clip `[from, to]` — only
 *  that clip's own keys count, as a model's do. Between two keys it is the track's own curve, the
 *  viewer's (`mdx/sd.js` → `common/math.js` hermite/bezier): the elevator's (`ElevatorPuzzle.mdx`,
 *  `goodWall01`) is a BEZIER that eases in and out, and read as a straight line it is up to a
 *  tenth of a level off the deck the player watches mid-ride. */
export function liftAt(track: LiftTrack, frame: number, from: number, to: number): number {
  let prev = -1, next = -1;
  for (let i = 0; i < track.frames.length; i++) {
    const f = track.frames[i];
    if (f < from || f > to) continue;
    if (f <= frame) prev = i;
    else if (next < 0) next = i;
  }
  if (prev < 0 && next < 0) return 0;
  if (prev < 0) return track.values[next][2];
  if (next < 0) return track.values[prev][2];
  const a = track.values[prev][2], d = track.values[next][2];
  const type = track.interpolationType ?? 1;
  if (type === 0) return a;
  const t = (frame - track.frames[prev]) / (track.frames[next] - track.frames[prev]);
  if (type === 1 || !track.outTans || !track.inTans) return a + (d - a) * t;
  const b = track.outTans[prev][2], c = track.inTans[next][2];
  const t2 = t * t;
  if (type === 2) return a * (t2 * (2 * t - 3) + 1) + b * (t2 * (t - 2) + t) + c * (t2 * (t - 1)) + d * (t2 * (3 - 2 * t));
  const u = 1 - t;
  return a * u * u * u + b * 3 * t * u * u + c * 3 * t2 * u + d * t2 * t;
}

/** The frame of the clip `[from, to]` at which a SINKING deck has come down to `lift` — where a cone
 *  cut off half risen joins its Death clip. The clip opens on a cone standing (Volcano.mdx's
 *  `Tube01` at 78 of its 223), so one cut a tenth of a second into its Birth, with its tip still
 *  under the ground, jumped up out of it and dropped. The first frame of a clip that opens no
 *  higher than `lift`; the last of one that never comes down to it. */
export function frameAtLift(track: LiftTrack, lift: number, from: number, to: number): number {
  for (let f = from; f < to; f += 10) if (liftAt(track, f, from, to) <= lift) return f;
  return to;
}

/** How coarse the per-surface triangle buckets are, in world units. A bridge is ~1,100 units
 *  across and a few hundred triangles, so a 128-unit bucket puts a handful in each and the
 *  query does a handful of point-in-triangle tests instead of hundreds. */
const BUCKET = 128;

/** One cliff layer, in world units — the w3e's `layerHeight` step (game/heightmap.ts CELL). */
const CLIFF_LEVEL = 128;
/** How finely a deck is walked looking for where it lands, and how close to the terrain it
 *  has to be to count as resting on it. Ours: Strahnbrad's bridge lands 8 above its bank and
 *  is 80 clear of it a third of the way along, so 40 takes the landings and not the span. */
const LANDING_STEP = 32;
const LANDING_REACH = 40;

/** One walkable destructible's deck, as world-space triangles in a flat bucket grid. */
class WalkableSurface {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  private readonly cols: number;
  private readonly rows: number;
  /** Triangle indices (into `tri`, ×9) per bucket. */
  private readonly buckets: number[][];
  /** Triangles, nine floats each: ax ay az bx by bz cx cy cz. */
  private readonly tri: Float64Array;
  /** How far an ANIMATED deck stands off its rest pose right now (`WalkableSurfaces.add`'s
   *  `lift`): an elevator's mesh hangs whole on one bone that its clips carry up and down. Null
   *  for the great majority of decks, which never move. Only `WalkableSurfaces.heightAt` adds it
   *  — `levelOn` reads the rest pose, so what level a lift "is" never changes under the vision
   *  field that was built once. */
  lift: (() => number) | null = null;

  constructor(geosets: readonly WalkableGeoset[], at: WalkablePlacement) {
    const cos = Math.cos(at.angle);
    const sin = Math.sin(at.angle);
    const [sx, sy, sz] = at.scale;
    const pts: number[] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of geosets) {
      const v = g.vertices;
      const f = g.faces;
      for (let i = 0; i + 2 < f.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const o = f[i + k] * 3;
          // Model space → world: scale, then turn about Z, then translate. The same order the
          // viewer's own Doodad does it in (move / rotateLocal / scale on one node).
          const mx = v[o] * sx, my = v[o + 1] * sy, mz = v[o + 2] * sz;
          const wx = at.x + mx * cos - my * sin;
          const wy = at.y + mx * sin + my * cos;
          pts.push(wx, wy, at.z + mz);
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wx > maxX) maxX = wx;
          if (wy > maxY) maxY = wy;
        }
      }
    }
    this.tri = new Float64Array(pts);
    this.minX = minX; this.minY = minY; this.maxX = maxX; this.maxY = maxY;
    this.cols = Math.max(1, Math.ceil((maxX - minX) / BUCKET));
    this.rows = Math.max(1, Math.ceil((maxY - minY) / BUCKET));
    this.buckets = Array.from({ length: this.cols * this.rows }, () => [] as number[]);
    for (let t = 0; t < this.tri.length; t += 9) {
      const tminX = Math.min(this.tri[t], this.tri[t + 3], this.tri[t + 6]);
      const tmaxX = Math.max(this.tri[t], this.tri[t + 3], this.tri[t + 6]);
      const tminY = Math.min(this.tri[t + 1], this.tri[t + 4], this.tri[t + 7]);
      const tmaxY = Math.max(this.tri[t + 1], this.tri[t + 4], this.tri[t + 7]);
      const c0 = this.col(tminX), c1 = this.col(tmaxX);
      const r0 = this.row(tminY), r1 = this.row(tmaxY);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.buckets[r * this.cols + c].push(t);
    }
  }

  private col(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.minX) / BUCKET)));
  }
  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor((y - this.minY) / BUCKET)));
  }

  /** The cliff level this deck is ON — see `WalkableSurfaces.levelAt`. Found once. */
  private level: number | undefined;

  /**
   * Which CLIFF LEVEL the deck belongs to: the level of the ground it LANDS on. A bridge's
   * two ends rest on its banks, so wherever the deck is within a step of the terrain under it
   * the terrain's own level is the deck's, and the commonest such reading is the answer (the
   * higher on a tie; a reading part-way up a ramp is no level and is not counted). A deck
   * that touches no ground at all — an invisible platform over a courtyard — is as many
   * whole levels above the terrain under its middle as its height says.
   */
  levelOn(ground: (x: number, y: number) => number, cliff: (x: number, y: number) => number): number {
    if (this.level !== undefined) return this.level;
    const votes = new Map<number, number>();
    for (let y = this.minY; y <= this.maxY; y += LANDING_STEP) {
      for (let x = this.minX; x <= this.maxX; x += LANDING_STEP) {
        const z = this.heightAt(x, y);
        if (z === -Infinity || Math.abs(z - ground(x, y)) > LANDING_REACH) continue;
        const c = cliff(x, y);
        const whole = Math.round(c / CLIFF_LEVEL) * CLIFF_LEVEL;
        if (Math.abs(c - whole) > CLIFF_LEVEL / 8) continue; // on a slope between two levels
        votes.set(whole, (votes.get(whole) ?? 0) + 1);
      }
    }
    let best = -Infinity, bestN = 0;
    for (const [lvl, n] of votes) if (n > bestN || (n === bestN && lvl > best)) { best = lvl; bestN = n; }
    if (bestN === 0) {
      const cx = (this.minX + this.maxX) / 2, cy = (this.minY + this.maxY) / 2;
      const z = this.heightAt(cx, cy);
      const up = z === -Infinity ? 0 : Math.max(0, Math.round((z - ground(cx, cy)) / CLIFF_LEVEL));
      best = Math.round(cliff(cx, cy) / CLIFF_LEVEL) * CLIFF_LEVEL + up * CLIFF_LEVEL;
    }
    return (this.level = best);
  }

  /** The highest surface of this deck at (x, y), or -Infinity where the ray misses it
   *  entirely — off the end of the bridge, or through one of the gaps in a railing. */
  heightAt(x: number, y: number): number {
    if (x < this.minX || x > this.maxX || y < this.minY || y > this.maxY) return -Infinity;
    let best = -Infinity;
    for (const t of this.buckets[this.row(y) * this.cols + this.col(x)]) {
      const ax = this.tri[t], ay = this.tri[t + 1], az = this.tri[t + 2];
      const bx = this.tri[t + 3], by = this.tri[t + 4], bz = this.tri[t + 5];
      const cx = this.tri[t + 6], cy = this.tri[t + 7], cz = this.tri[t + 8];
      // Barycentric in the XY plane: a vertical ray hits the triangle exactly where the point
      // is inside its XY projection, and the height is then the interpolated z. A triangle
      // seen edge-on (d ≈ 0) projects to a line and can be skipped — a vertical wall is not
      // a floor.
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (d > -1e-6 && d < 1e-6) continue;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
      if (l1 < 0 || l1 > 1) continue;
      const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      if (l2 < 0 || l2 > 1) continue;
      const l3 = 1 - l1 - l2;
      if (l3 < 0 || l3 > 1) continue;
      const z = l1 * az + l2 * bz + l3 * cz;
      if (z > best) best = z;
    }
    return best;
  }
}

/**
 * Every walkable destructible on the map, and the one question anything asks of them.
 *
 * Empty on most maps and on every melee map in the game, which is why the query starts with a
 * length check: this costs literally nothing where there are no bridges.
 */
/** The side of one cell of `WalkableSurfaces.index`, in world units. Ours: four terrain
 *  cells, so a bridge lands in a handful and a point's list is short. */
const INDEX_CELL = 512;
const NO_SURFACES: readonly WalkableSurface[] = [];

export class WalkableSurfaces {
  private readonly surfaces: WalkableSurface[] = [];
  /** The decks that RISE — a Volcano's cone (`Volc` is `walkable`), whose whole mesh hangs on one
   *  bone that climbs. Height only: `levelAt` never asks them, so a unit carried up on one is on
   *  no higher ground than the grass it stood on. */
  private readonly moving = new Map<string, { surface: WalkableSurface; lift: () => number }>();
  /** So the same destructible is never added twice — the doodad pass runs every frame until
   *  the last model has streamed in, and a bridge's model may arrive on any of them. */
  private readonly seen = new Set<number>();
  /** `surfaces` by the coarse cell their bounds overlap. Both queries below are asked per
   *  POINT — the fog's level field asks one for every vision cell of the map, and every unit
   *  asks the other every step — and walking every deck for each was fine for a map with four
   *  bridges and 22 s of load on one with hundreds of walkable destructibles (Gaias
   *  Retaliation, profiled). Both answers are a MAX over the decks under the point, so which
   *  order they come in does not matter. */
  private readonly index = new Map<number, WalkableSurface[]>();

  /** Has this destructible (by its .doo id) already been taken? */
  has(destId: number): boolean {
    return this.seen.has(destId);
  }

  /** Take a walkable destructible's deck. `geosets` is its model's geometry; `at` is where the
   *  .doo put it. A model with no geometry is remembered as taken and contributes nothing.
   *  `lift`, for a deck that rides a bone (an elevator), says how far above its rest pose it
   *  stands NOW — asked only when a query's ray actually lands on this deck. */
  add(destId: number, geosets: readonly WalkableGeoset[], at: WalkablePlacement, lift?: () => number): void {
    if (this.seen.has(destId)) return;
    this.seen.add(destId);
    const surface = new WalkableSurface(geosets, at);
    if (!Number.isFinite(surface.minX)) return;
    if (lift) surface.lift = lift;
    this.surfaces.push(surface);
    for (let cy = Math.floor(surface.minY / INDEX_CELL); cy <= Math.floor(surface.maxY / INDEX_CELL); cy++) {
      for (let cx = Math.floor(surface.minX / INDEX_CELL); cx <= Math.floor(surface.maxX / INDEX_CELL); cx++) {
        const key = cx * 65536 + cy;
        const cell = this.index.get(key);
        if (cell) cell.push(surface);
        else this.index.set(key, [surface]);
      }
    }
  }

  /** The decks whose bounds reach the index cell (x, y) is in — every deck that could be
   *  under the point, and usually none. */
  private near(x: number, y: number): readonly WalkableSurface[] {
    return this.index.get(Math.floor(x / INDEX_CELL) * 65536 + Math.floor(y / INDEX_CELL)) ?? NO_SURFACES;
  }

  /** Put a rising deck under the world; `lift` is how far its mesh is off its rest pose now. */
  addMoving(key: string, geosets: readonly WalkableGeoset[], at: WalkablePlacement, lift: () => number): void {
    const surface = new WalkableSurface(geosets, at);
    if (Number.isFinite(surface.minX)) this.moving.set(key, { surface, lift });
  }
  removeMoving(key: string): void {
    this.moving.delete(key);
  }
  get movingKeys(): IterableIterator<string> {
    return this.moving.keys();
  }
  get hasMoving(): boolean {
    return this.moving.size > 0;
  }

  clear(): void {
    this.surfaces.length = 0;
    this.index.clear();
    this.seen.clear();
    this.moving.clear();
  }

  get count(): number {
    return this.surfaces.length;
  }

  /**
   * The height of the highest walkable deck over (x, y), or -Infinity if the point is over
   * none. The caller maxes this with the terrain — see the note at the top: the ground is
   * always in the max, so stepping off a bridge is stepping back onto the grass.
   */
  heightAt(x: number, y: number): number {
    if (!this.surfaces.length && !this.moving.size) return -Infinity;
    let best = -Infinity;
    for (const s of this.near(x, y)) {
      let z = s.heightAt(x, y);
      if (s.lift && z !== -Infinity) z += s.lift();
      if (z > best) best = z;
    }
    for (const m of this.moving.values()) {
      const z = m.surface.heightAt(x, y);
      if (z !== -Infinity && z + m.lift() > best) best = z + m.lift();
    }
    return best;
  }

  /**
   * The CLIFF LEVEL at (x, y) with the decks counted: the terrain's own level, raised to a
   * deck's where a unit there would be standing on one.
   *
   * A bridge spans a gap, and the gap is usually a river cut a whole cliff layer below its
   * banks (Prologue02's `LT05`: banks on layer 5, the water under mid-span on layer 4). Read
   * the level off the terrain alone and a unit crossing is on LOW ground the moment it leaves
   * the bank: it cannot see the bank it is walking toward, and a melee unit on the bank cannot
   * swing at it. A deck is level with what it joins — not above it and not below — so the
   * answer is the level of the ground the deck lands on (`levelOn`), and only ever a RAISE:
   * the terrain is always in the max, exactly as it is for the height.
   */
  levelAt(x: number, y: number, ground: (x: number, y: number) => number, cliff: (x: number, y: number) => number): number {
    let level = cliff(x, y);
    if (!this.surfaces.length) return level;
    let floor: number | undefined;
    for (const s of this.near(x, y)) {
      const z = s.heightAt(x, y);
      if (z === -Infinity) continue;
      floor ??= ground(x, y);
      if (z <= floor) continue; // the deck is under the grass here — the grass is the floor
      const on = s.levelOn(ground, cliff);
      if (on > level) level = on;
    }
    return level;
  }
}
