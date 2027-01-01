import { type Footprint, addUnseenStamp } from "./destructibles";
import { type GridKernel, SimKernel, VIEW_DOMAINS } from "./kernel";
import { FOOT_MAX, PATHING_CELL, PathingGrid, type PathDomain, type UnseenStamps } from "./pathing";

/** One building's stamp, as its unit carries it (SimUnit.pathStamp). */
export interface Stamp {
  fp: Footprint;
  x: number;
  y: number;
}

/** The domains a building stands in the way of. A flyer and a ghost pass over everything stamped,
 *  so to them the ground a player knows and the ground there is are the same. */
const STAMPED = ["ground", "water", "amphibious"] as const;
type StampedDomain = (typeof STAMPED)[number];

const isStamped = (d: PathDomain): d is StampedDomain => d !== "air" && d !== "ghost";

/** How the hidden buildings' ground joins up the true grid's regions, for one (domain, footprint).
 *  Region ids are the true grid's, and then one for each of the view's own cells (`GroundView.cells`). */
interface Joins {
  rev: number;
  /** How many of the ids are the true grid's. */
  truths: number;
  /** By place in `cells`: is a footprint open here that is not on the true grid? */
  opened: Uint8Array;
  /** Union-find over ids: what each was joined into, or -1 for a root. */
  parent: Int32Array;
  /** Cells in each root's region. */
  size: Int32Array;
}

/**
 * THE GROUND AS ONE PLAYER KNOWS IT: the pathing grid, less the buildings hidden from them.
 *
 * A route is as telling as a refusal. Planned over the true grid, a Peasant sent across the map
 * bent round a base its owner had never seen, and the bend said where the base stood. So a unit's
 * searches are run on THIS (SimWorld.groundFor), its route goes straight at whatever its owner has
 * not seen, and it is planned again when the building comes into sight. Only the PLANNING is done
 * here: every step is still taken on the true grid (SimWorld.claimStep), which is why nobody walks
 * through a wall they did not know about.
 *
 * It is a PathingGrid whose answers come from two places. Terrain, and the bodies on it, are the
 * true grid's own. What is stamped is the true grid's clearance map with the hidden footprints
 * taken back out, patched over the ground round them, so a view costs a copy and a few hundred
 * cells, and a player who knows every building there is uses the true grid itself and pays nothing.
 * It holds NO match state: all of it is derived from the grid and `hidden` (SimWorld.known, which
 * is what a save keeps). Never write to one — reserve, claim and stamp on the true grid.
 */
export class GroundView extends PathingGrid {
  private hiddenStamps: readonly Stamp[] = [];
  /** Every cell whose clearance a hidden footprint may have taken from: the footprints, and the
   *  FOOT_MAX - 1 cells on their low side. HIGHEST FIRST, because a cell's clearance is read off the
   *  cells after it, so one pass in this order is exact however the footprints overlap. */
  private cells = new Int32Array(0);
  /** …how many hidden stamps lie on each, … */
  private taken = new Uint8Array(0);
  /** …and where a grid cell is in that list, or -1. */
  private place: Int32Array | null = null;
  private builtFor = -1;
  private stale = true;
  /** Bumped at every change of anything below; what each derived piece is dated by. */
  private rev = 0;
  private readonly clear = new Map<StampedDomain, { rev: number; map: Uint8Array }>();
  private readonly joined = new Map<string, Joins>();
  private readonly uploaded = new Map<StampedDomain, { kernel: GridKernel; rev: number }>();

  /** `slot` is where the sim kernel keeps this view's maps: one number per player. */
  constructor(private readonly truth: PathingGrid, private readonly slot: number) {
    super(truth.terrain(), truth.origin);
  }

  /** The buildings this player does not know of. The list is never changed in place: a new one is
   *  a new array, and that is how the view knows. */
  hide(stamps: readonly Stamp[]): void {
    if (stamps === this.hiddenStamps) return;
    this.hiddenStamps = stamps;
    this.stale = true;
    const w = this.width;
    const unseen: UnseenStamps = { block: new Map(), build: new Map() };
    const place = (this.place ??= new Int32Array(w * this.height)).fill(-1);
    let count = 0;
    for (const { fp, x, y } of stamps) {
      addUnseenStamp(this.truth, fp, x, y, unseen);
      const [x0, y0] = this.worldToCell(x - (fp.w * PATHING_CELL) / 2, y - (fp.h * PATHING_CELL) / 2); // as applyFootprint lays it
      for (let cy = Math.max(0, y0 - FOOT_MAX + 1); cy < Math.min(this.height, y0 + fp.h); cy++)
        for (let cx = Math.max(0, x0 - FOOT_MAX + 1); cx < Math.min(w, x0 + fp.w); cx++) {
          if (place[cy * w + cx] === -1) count++;
          place[cy * w + cx] = 0;
        }
    }
    this.cells = new Int32Array(count);
    this.taken = new Uint8Array(count);
    for (let i = place.length - 1, k = 0; k < count; i--) {
      if (place[i] < 0) continue;
      this.cells[k] = i;
      this.taken[k] = unseen.block.get(i) ?? 0;
      place[i] = k++;
    }
  }

  /** The view's date, moved on if the stamps or the hidden set have changed since. */
  private now(): number {
    if (this.stale || this.builtFor !== this.truth.stampVersion) {
      this.builtFor = this.truth.stampVersion;
      this.stale = false;
      this.rev++;
    }
    return this.rev;
  }

  override walkable(cx: number, cy: number, domain: PathDomain = "ground"): boolean {
    if (!isStamped(domain)) return this.truth.walkable(cx, cy, domain);
    return this.inBounds(cx, cy) && this.clearanceMap(domain)[cy * this.width + cx] > 0;
  }

  /** The true map with the hidden footprints' cells open. Nothing outside `cells` can differ. */
  override clearanceMap(domain: PathDomain): Uint8Array {
    if (!isStamped(domain)) return this.truth.clearanceMap(domain);
    const rev = this.now();
    let held = this.clear.get(domain);
    if (held?.rev === rev) return held.map;
    const base = this.truth.clearanceMap(domain);
    if (!held) this.clear.set(domain, (held = { rev, map: new Uint8Array(base.length) }));
    held.rev = rev;
    const c = held.map;
    c.set(base);
    const w = this.width;
    const h = this.height;
    const { cells, taken } = this;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      if (c[i] === 0 && (taken[k] === 0 || !this.truth.opensWithout(i, taken[k], domain))) continue;
      const x = i % w;
      if (x + 1 >= w || i + w >= w * h) c[i] = 1; // the map's far edge: nothing wider fits
      else c[i] = Math.min(FOOT_MAX, Math.min(c[i + 1], c[i + w], c[i + w + 1]) + 1);
    }
    return c;
  }

  // --- connectivity ---------------------------------------------------------------------------
  //
  // Opening ground can only JOIN regions, never part them, so the true grid's flood fill stands
  // and the cells a hidden building gives back are laid over it: each newly open anchor is a
  // region of one, joined to whatever it touches. A fill of the whole map per player per felled
  // tree is what this is instead of.

  private joins(domain: StampedDomain, n: number): Joins {
    const clear = this.clearanceMap(domain);
    const key = `${domain}/${n}`;
    let j = this.joined.get(key);
    if (j?.rev === this.rev) return j;
    const sizes = this.truth.regionSizes(domain, n);
    const labels = this.truth.regionLabels(domain, n);
    const base = this.truth.clearanceMap(domain);
    const { cells } = this;
    const w = this.width;
    const truths = sizes.length;
    const opened = new Uint8Array(cells.length);
    const parent = new Int32Array(truths + cells.length).fill(-1);
    const size = new Int32Array(truths + cells.length);
    size.set(sizes);
    this.joined.set(key, (j = { rev: this.rev, truths, opened, parent, size }));
    for (let k = 0; k < cells.length; k++) {
      if (clear[cells[k]] < n || base[cells[k]] >= n) continue;
      opened[k] = 1;
      size[truths + k] = 1;
    }
    const join = (k: number, x: number, y: number): void => {
      if (!this.inBounds(x, y)) return;
      const other = this.idAt(j!, labels, x, y, n);
      if (other < 0) return;
      let a = rootOf(parent, truths + k);
      let b = rootOf(parent, other);
      if (a === b) return;
      if (size[a] > size[b]) [a, b] = [b, a]; // the small one under the large one, or the chains grow
      parent[a] = b;
      size[b] += size[a];
    };
    const half = n >> 1;
    for (let k = 0; k < cells.length; k++) {
      if (!opened[k]) continue;
      // The cell is the block's low corner; its anchor is half a footprint on (footprintClear).
      const x = (cells[k] % w) + half;
      const y = ((cells[k] / w) | 0) + half;
      join(k, x - 1, y);
      join(k, x + 1, y);
      join(k, x, y - 1);
      join(k, x, y + 1);
    }
    return j;
  }

  /** The id an anchor was given before any joining, or -1 where nothing that size stands. */
  private idAt(j: Joins, labels: Int32Array, cx: number, cy: number, n: number): number {
    const half = n >> 1;
    const k = cx >= half && cy >= half && this.place ? this.place[(cy - half) * this.width + cx - half] : -1;
    return k >= 0 && j.opened[k] ? j.truths + k : labels[cy * this.width + cx];
  }

  override regionAt(cx: number, cy: number, domain: PathDomain = "ground", footprint = 1): number {
    if (!isStamped(domain)) return this.truth.regionAt(cx, cy, domain, footprint);
    if (!this.inBounds(cx, cy)) return -1;
    const n = Math.min(FOOT_MAX, Math.max(1, footprint | 0));
    const j = this.joins(domain, n);
    const id = this.idAt(j, this.truth.regionLabels(domain, n), cx, cy, n);
    return id < 0 ? -1 : rootOf(j.parent, id);
  }

  override regionSize(cx: number, cy: number, domain: PathDomain = "ground", footprint = 1): number {
    if (!isStamped(domain)) return this.truth.regionSize(cx, cy, domain, footprint);
    const id = this.regionAt(cx, cy, domain, footprint);
    return id < 0 ? 0 : this.joins(domain, Math.min(FOOT_MAX, Math.max(1, footprint | 0))).size[id];
  }

  // --- the bodies, which are the true grid's --------------------------------------------------

  override reservationCount(cx: number, cy: number): number {
    return this.truth.reservationCount(cx, cy);
  }
  override isReserved(cx: number, cy: number): boolean {
    return this.truth.isReserved(cx, cy);
  }
  override isClaimed(cx: number, cy: number): boolean {
    return this.truth.isClaimed(cx, cy);
  }
  override footprintHeldOutside(x0: number, y0: number, n: number, ownX0: number, ownY0: number, occupied: boolean): boolean {
    return this.truth.footprintHeldOutside(x0, y0, n, ownX0, ownY0, occupied);
  }

  // --- the sim kernel -------------------------------------------------------------------------

  override kernelNow(): GridKernel | null {
    return this.truth.kernelNow();
  }

  /** To the kernel a view is three more DOMAINS, whose clearance maps are handed to it ready made
   *  (crates/sim-kernel `VIEW`). Sent again whenever this view has moved on. */
  override kernelDomain(k: GridKernel, domain: PathDomain): number {
    if (!isStamped(domain)) return this.truth.kernelDomain(k, domain);
    const map = this.clearanceMap(domain);
    const d = VIEW_DOMAINS + this.slot * STAMPED.length + STAMPED.indexOf(domain);
    const sent = this.uploaded.get(domain);
    if (sent?.kernel !== k || sent.rev !== this.rev) {
      k.putView(d, map);
      this.uploaded.set(domain, { kernel: k, rev: this.rev });
    } else if (SimKernel.verify) k.checkView(d, map);
    return d;
  }
}

/** The region an id has been joined into. Everything passed on the way is pointed at the answer, or
 *  a base in the fog, which is thousands of cells, makes chains as long. */
function rootOf(parent: Int32Array, id: number): number {
  let root = id;
  while (parent[root] >= 0) root = parent[root];
  while (parent[id] >= 0) {
    const up = parent[id];
    if (up !== root) parent[id] = root;
    id = up;
  }
  return root;
}
