import type { Footprint } from "./destructibles";
import { type GridKernel, SimKernel, VIEW_DOMAINS } from "./kernel";
import { FOOT_MAX, PATHING_CELL, PathingGrid, type PathDomain } from "./pathing";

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

const NONE: readonly Stamp[] = [];

const isStamped = (d: PathDomain): d is StampedDomain => d !== "air" && d !== "ghost";

/** How the hidden buildings' ground joins up the true grid's regions, for one (domain, footprint).
 *  Region ids are the true grid's, and then one for each of the view's own cells (`GroundView.cells`). */
interface Joins {
  rev: number;
  /** How many of the ids are the true grid's. */
  truths: number;
  /** By place in `cells`: does a footprint fit here that does not on the true grid (OPENED), or the
   *  other way about (SHUT)? */
  change: Uint8Array;
  /** Union-find over ids: what each was joined into, or -1 for a root. */
  parent: Int32Array;
  /** Cells in each root's region. */
  size: Int32Array;
}

const OPENED = 1;
const SHUT = 2;

/**
 * THE GROUND AS ONE PLAYER KNOWS IT: the pathing grid less the buildings and the bodies hidden from
 * them, and with what fell out of their sight still standing.
 *
 * A route is as telling as a refusal. Planned over the true grid, a Peasant sent across the map
 * bent round a base its owner had never seen, and the bend said where the base stood. So a unit's
 * searches are run on THIS (SimWorld.groundFor), its route goes straight at whatever its owner has
 * not seen, and it is planned again when the building comes into sight. Only the PLANNING is done
 * here: every step is still taken on the true grid (SimWorld.claimStep), which is why nobody walks
 * through a wall they did not know about.
 *
 * It is a PathingGrid whose answers are the true grid's, patched. What is STAMPED is the true
 * clearance map with the hidden footprints taken out and the remembered ones put back, over the
 * ground round them alone, so it costs a copy and a few hundred cells. The BODIES are the true
 * layers less a count of the unseen ones on each cell, kept up as they come and go. It holds NO
 * match state: all of it is derived from the grid, SimWorld.known and SimUnit.unseenBy, which are
 * what a save keeps. Never write to one — reserve, claim and stamp on the true grid.
 */
export class GroundView extends PathingGrid {
  private hiddenStamps: readonly Stamp[] = NONE;
  private goneStamps: readonly Stamp[] = NONE;
  /** Every cell whose clearance one of those footprints may have a say in: the footprints, and the
   *  FOOT_MAX - 1 cells on their low side. HIGHEST FIRST, because a cell's clearance is read off the
   *  cells after it, so one pass in this order is exact however the footprints overlap. */
  private cells = new Int32Array(0);
  /** …how many hidden stamps lie on each, … */
  private taken = new Uint8Array(0);
  /** …whether a remembered one does, … */
  private shut = new Uint8Array(0);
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

  /** What this player does not know is there, and what they do not know is GONE. Neither list is ever
   *  changed in place: a new one is a new array, and that is how the view knows. */
  hide(hidden: readonly Stamp[], gone: readonly Stamp[] = NONE): void {
    if (hidden === this.hiddenStamps && gone === this.goneStamps) return;
    this.hiddenStamps = hidden;
    this.goneStamps = gone;
    this.stale = true;
    const w = this.width;
    const h = this.height;
    const place = (this.place ??= new Int32Array(w * h)).fill(-1);
    let count = 0;
    const low = (s: Stamp): [number, number] => this.worldToCell(s.x - (s.fp.w * PATHING_CELL) / 2, s.y - (s.fp.h * PATHING_CELL) / 2); // as applyFootprint lays it
    for (const list of [hidden, gone])
      for (const s of list) {
        const [x0, y0] = low(s);
        for (let y = Math.max(0, y0 - FOOT_MAX + 1); y < Math.min(h, y0 + s.fp.h); y++)
          for (let x = Math.max(0, x0 - FOOT_MAX + 1); x < Math.min(w, x0 + s.fp.w); x++) {
            if (place[y * w + x] === -1) count++;
            place[y * w + x] = 0;
          }
      }
    this.cells = new Int32Array(count);
    for (let i = place.length - 1, k = 0; k < count; i--) {
      if (place[i] < 0) continue;
      this.cells[k] = i;
      place[i] = k++;
    }
    const lay = (list: readonly Stamp[], on: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
      for (const s of list) {
        const [x0, y0] = low(s);
        for (let y = 0; y < s.fp.h; y++)
          for (let x = 0; x < s.fp.w; x++)
            if (s.fp.blocked[y * s.fp.w + x] && this.inBounds(x0 + x, y0 + y)) on[place[(y0 + y) * w + x0 + x]]++;
      }
      return on;
    };
    this.taken = lay(hidden, new Uint8Array(count));
    this.shut = lay(gone, new Uint8Array(count));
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
    if (!isStamped(domain) || !this.cells.length) return this.truth.walkable(cx, cy, domain);
    return this.inBounds(cx, cy) && this.clearanceMap(domain)[cy * this.width + cx] > 0;
  }

  /** The true map with the hidden footprints open and the remembered ones shut. Nothing outside `cells` can differ. */
  override clearanceMap(domain: PathDomain): Uint8Array {
    if (!isStamped(domain) || !this.cells.length) return this.truth.clearanceMap(domain);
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
    const { cells, taken, shut } = this;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k];
      if (shut[k]) {
        c[i] = 0;
        continue;
      }
      if (c[i] === 0 && (taken[k] === 0 || !this.truth.opensWithout(i, taken[k], domain))) continue;
      const x = i % w;
      if (x + 1 >= w || i + w >= w * h) c[i] = 1; // the map's far edge: nothing wider fits
      else c[i] = Math.min(FOOT_MAX, Math.min(c[i + 1], c[i + w], c[i + w + 1]) + 1);
    }
    return c;
  }

  // --- connectivity ---------------------------------------------------------------------------
  //
  // Opening ground can only JOIN regions, so the true grid's flood fill stands and the cells a
  // hidden building gives back are laid over it: each newly open anchor is a region of one, joined
  // to whatever it touches. A fill of the whole map per player per felled tree is what this is
  // instead of.
  //
  // Ground SHUT (a tree that fell unseen) could part one, and that is not looked for: two sides of a
  // remembered wall with a real gap in it may still be called one region. It costs the search its
  // budget and no more. It ends at the wall, which is where a player who believes in the wall would
  // expect, and by then the gap is in sight.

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
    const change = new Uint8Array(cells.length);
    const parent = new Int32Array(truths + cells.length).fill(-1);
    const size = new Int32Array(truths + cells.length);
    size.set(sizes);
    this.joined.set(key, (j = { rev: this.rev, truths, change, parent, size }));
    for (let k = 0; k < cells.length; k++) {
      const fits = clear[cells[k]] >= n;
      if (fits === base[cells[k]] >= n) continue;
      change[k] = fits ? OPENED : SHUT;
      if (fits) size[truths + k] = 1;
      else size[labels[cells[k] + (n >> 1) * (w + 1)]]--; // the anchor's region is a cell smaller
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
      if (change[k] !== OPENED) continue;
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
    const change = k >= 0 ? j.change[k] : 0;
    return change === OPENED ? j.truths + k : change === SHUT ? -1 : labels[cy * this.width + cx];
  }

  override regionAt(cx: number, cy: number, domain: PathDomain = "ground", footprint = 1): number {
    if (!isStamped(domain) || !this.cells.length) return this.truth.regionAt(cx, cy, domain, footprint);
    if (!this.inBounds(cx, cy)) return -1;
    const n = Math.min(FOOT_MAX, Math.max(1, footprint | 0));
    const j = this.joins(domain, n);
    const id = this.idAt(j, this.truth.regionLabels(domain, n), cx, cy, n);
    return id < 0 ? -1 : rootOf(j.parent, id);
  }

  override regionSize(cx: number, cy: number, domain: PathDomain = "ground", footprint = 1): number {
    if (!isStamped(domain) || !this.cells.length) return this.truth.regionSize(cx, cy, domain, footprint);
    const id = this.regionAt(cx, cy, domain, footprint);
    return id < 0 ? 0 : this.joins(domain, Math.min(FOOT_MAX, Math.max(1, footprint | 0))).size[id];
  }

  // --- the bodies -----------------------------------------------------------------------------

  /** How many of the bodies holding each cell this player does not know of: stopped ones in the low
   *  half, walkers in the high (PathingGrid.holders). */
  private readonly unseen = new Uint32Array(this.width * this.height);
  /** The kernel that has a copy of it, which every write is then repeated into. */
  private unseenTo: GridKernel | null = null;

  /** An unseen body takes (+1) or gives up (-1) the n×n block at a low corner. */
  body(x0: number, y0: number, n: number, walking: boolean, by: 1 | -1): void {
    const one = (walking ? 0x10000 : 1) * by;
    for (let y = y0; y < y0 + n; y++)
      for (let x = x0; x < x0 + n; x++) {
        if (!this.inBounds(x, y)) continue;
        const i = y * this.width + x;
        this.unseen[i] += one;
        this.unseenTo?.setUnseen(this.slot, i, this.unseen[i]);
      }
  }

  /** Is the cell held by anybody this player knows of? */
  private heldTo(i: number, occupied: boolean): boolean {
    const all = this.truth.holders(i);
    const not = this.unseen[i];
    return (all & 0xffff) > (not & 0xffff) || (occupied && all >>> 16 > not >>> 16);
  }

  override reservationCount(cx: number, cy: number): number {
    return this.inBounds(cx, cy) ? Math.max(0, this.truth.reservationCount(cx, cy) - (this.unseen[cy * this.width + cx] & 0xffff)) : 0;
  }
  override isReserved(cx: number, cy: number): boolean {
    return this.reservationCount(cx, cy) > 0;
  }
  override isClaimed(cx: number, cy: number): boolean {
    if (!this.inBounds(cx, cy)) return false;
    const i = cy * this.width + cx;
    return this.truth.holders(i) >>> 16 > this.unseen[i] >>> 16;
  }
  override footprintHeldOutside(x0: number, y0: number, n: number, ownX0: number, ownY0: number, occupied: boolean): boolean {
    if (!this.truth.footprintHeldOutside(x0, y0, n, ownX0, ownY0, occupied)) return false; // nearly always
    for (let y = Math.max(0, y0); y < Math.min(y0 + n, this.height); y++)
      for (let x = Math.max(0, x0); x < Math.min(x0 + n, this.width); x++)
        if (!(x >= ownX0 && x < ownX0 + n && y >= ownY0 && y < ownY0 + n) && this.heldTo(y * this.width + x, occupied)) return true;
    return false;
  }

  // --- the sim kernel -------------------------------------------------------------------------

  override kernelNow(): GridKernel | null {
    return this.truth.kernelNow();
  }

  override kernelSeer(k: GridKernel): number {
    if (this.unseenTo !== k) {
      k.putUnseen(this.slot, this.unseen);
      this.unseenTo = k;
    } else if (SimKernel.verify) k.checkUnseen(this.slot, this.unseen);
    return this.slot;
  }

  /** To the kernel a view is three more DOMAINS, whose clearance maps are handed to it ready made
   *  (crates/sim-kernel `VIEW`). Sent again whenever this view has moved on. */
  override kernelDomain(k: GridKernel, domain: PathDomain): number {
    if (!isStamped(domain) || !this.cells.length) return this.truth.kernelDomain(k, domain);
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
