// Who is standing near whom, for the sim's target searches (issue #499, the third part).
//
// `nearestEnemy`, `attackMoveTarget`, `acquireTarget`, `acquireOrAssist` and `bestCreepTarget`
// (world.ts) each walk EVERY unit in the world, and each is run by every unit twice a second: in
// a 500-unit fight `attackMoveTarget` alone was 14% of the sim, and on a full map most of what it
// walks is a base on the far side. This is the index that lets them walk only the units that can
// be in reach: every unit filed by the 256-unit cell it stands in.
//
// It must hand back the SAME answer, and the searches are not symmetric: a tie in distance goes
// to whichever unit the walk met first, and "nearer" is itself decided by a running bound. So the
// index never decides anything. It names CANDIDATES — a superset of the units within reach — and
// hands them over in the world's own order (the order of `SimWorld.units`); the search then runs
// its own loop over them, clause for clause, as it would over the whole world. A unit that is not
// a candidate is one the loop's first clause (`distSkip`) would have turned away.
//
// WHEN IT IS TRUE. Only inside the units' turns of `SimWorld.tick`: it is filed afresh as they
// begin and dropped as they end, so nothing that moves a unit between steps (the collision pass,
// a script, a loaded save) has to know about it. Inside the turns a unit that moves tells it
// (`moved`, called by every writer of a unit's position in world.ts), and a unit made or removed
// makes it file everything again. Two nets under that: every question reaches `SLACK` farther
// than it needs, so a nudge nobody reported cannot hide a unit; and `TargetScan.verify` asks
// every search both ways and checks, as the turns end, that every unit is filed where it stands —
// a writer that forgot to say so throws there, naming the unit.
//
// Nothing here is match state: it is rebuilt from the units every step, and SimWorld lists the
// field TRANSIENT (game/save/classes.ts).

/** The switches. `indexed` off is every search walking the whole world, as it always did. */
export const TargetScan = { indexed: true, verify: false };

// OW3_SCAN=off|verify, for a whole Node test run (kernel.ts's OW3_KERNEL, for the same reason).
{
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (env?.OW3_SCAN === "off") TargetScan.indexed = false;
  if (env?.OW3_SCAN === "verify") TargetScan.verify = true;
}

/** What the index needs of a unit. */
export interface NearBody {
  id: number;
  x: number;
  y: number;
  radius: number;
}

/** Cell edge, world units. Acquisition ranges are 500–1000, so a question covers a few cells
 *  each way; smaller cells are more lookups for nothing, larger ones hand over the whole fight. */
const CELL = 256;
/** How much farther than asked a question looks. See the header: a net, not a rule. */
const SLACK = 64;
/** Past this reach a question is answered by walking the world. */
const FAR = 4096;
const key = (x: number, y: number): number => Math.floor(x / CELL) * 65536 + Math.floor(y / CELL);

export class NearIndex<U extends NearBody> {
  /** True only between `file` and `drop`. */
  live = false;
  private cells = new Map<number, U[]>();
  private filled: U[][] = [];
  /** By unit id: the cell it is filed in, its place in the world's order, and the unit itself
   *  (an id can be taken over by another unit). Arrays, not maps: asked for every candidate. */
  private cellOf: number[] = [];
  private placeOf: number[] = [];
  private filedAs: Array<U | undefined> = [];
  private list: readonly U[] = [];
  private maxRadius = 0;
  private places = new Int32Array(256);
  private out: U[] = [];
  private lent = false;

  /** File every unit where it stands. `list` is the world's order and is kept by reference. */
  file(list: readonly U[]): void {
    for (const cell of this.filled) cell.length = 0;
    this.filled.length = 0;
    this.filedAs.length = 0;
    this.list = list;
    let maxR = 0;
    for (let i = 0; i < list.length; i++) {
      const u = list[i];
      if (u.radius > maxR) maxR = u.radius;
      const k = key(u.x, u.y);
      this.cellOf[u.id] = k;
      this.placeOf[u.id] = i;
      this.filedAs[u.id] = u;
      this.put(k, u);
    }
    this.maxRadius = maxR;
    if (this.places.length < list.length) this.places = new Int32Array(list.length * 2);
    this.live = true;
  }

  drop(): void {
    this.live = false;
  }

  /** The list this was filed from: SimWorld compares it with the world's to know a unit came or went. */
  get filedFrom(): readonly U[] {
    return this.list;
  }

  private put(k: number, u: U): void {
    let cell = this.cells.get(k);
    if (!cell) this.cells.set(k, (cell = []));
    if (cell.length === 0) this.filled.push(cell);
    cell.push(u);
  }

  /** `u` may have been moved or resized: file it where it stands now. */
  moved(u: U): void {
    if (!this.live || this.filedAs[u.id] !== u) return;
    if (u.radius > this.maxRadius) this.maxRadius = u.radius;
    const k = key(u.x, u.y);
    const was = this.cellOf[u.id];
    if (k === was) return;
    const cell = this.cells.get(was)!;
    const at = cell.indexOf(u);
    cell[at] = cell[cell.length - 1];
    cell.pop(); // (an emptied cell stays in `filled`; `put` may list it twice, which only clears it twice)
    this.cellOf[u.id] = k;
    this.put(k, u);
  }

  /**
   * Every unit that can be within `range` of `u`, hull to hull, in the world's order — and
   * others besides; the caller's own distance test is still the test. The array is lent: hand
   * it back with `done` (a search inside a search gets one of its own). Null: walk the world.
   */
  near(u: NearBody, range: number): U[] | null {
    const reach = range + u.radius + this.maxRadius + SLACK;
    // A range that is not a number turns nobody away in the searches' own test, and an endless or
    // map-wide one is no question for a grid: the caller walks the world.
    if (!(reach <= FAR)) return null;
    const out = this.lent ? [] : this.out;
    if (out === this.out) this.lent = true;
    out.length = 0;
    if (reach < 0) return out; // nobody is that near (distSkip's own first line)
    const x0 = Math.floor((u.x - reach) / CELL), x1 = Math.floor((u.x + reach) / CELL);
    const y0 = Math.floor((u.y - reach) / CELL), y1 = Math.floor((u.y + reach) / CELL);
    const places = this.places;
    const placeOf = this.placeOf;
    let n = 0;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const cell = this.cells.get(cx * 65536 + cy);
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) places[n++] = placeOf[cell[i].id];
      }
    }
    if (n > 1) places.subarray(0, n).sort();
    const list = this.list;
    for (let i = 0; i < n; i++) out.push(list[places[i]]);
    return out;
  }

  done(lent: U[]): void {
    if (lent === this.out) this.lent = false;
  }

  /** `TargetScan.verify`: the first unit not filed where it stands, or null. */
  misfiled(): U | null {
    for (const u of this.list) if (this.filedAs[u.id] !== u || this.cellOf[u.id] !== key(u.x, u.y)) return u;
    return null;
  }
}
