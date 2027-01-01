import type { PathDomain, PathingGrid } from "./pathing";
import { type BlockSpec, type GridKernel, KernelSearch, type RingSpec, SimKernel } from "./kernel";

// A* pathfinding on the walkability grid (plan Phase 5/6). 8-directional,
// octile heuristic, no cutting across blocked diagonal corners. Pure/headless.
//
// Supports dynamic obstacles via `blocked` (unit occupancy stamped by the sim)
// and is best-effort like WC3: when the goal is unreachable it returns a path
// to the explored cell closest to the goal — possibly just the start cell,
// which callers treat as "can't move at all".

type Cell = [number, number];

// THE SAME SEARCH RUNS IN TWO PLACES: here, and in the sim kernel (crates/sim-kernel, Rust →
// WebAssembly; src/sim/kernel.ts, issue #499). This file is the REFERENCE and the kernel is a
// port of it, so a change to anything a route depends on — the neighbour order, a tie-break, a
// constant, when a search stops — is made in BOTH, and tools/tests/sim-kernel-path-test.cjs
// fails until they agree again. `findPath`, `beginPath` and `smoothPath` hand a search to the
// kernel when everything it would ask a closure is available as data, and run it here otherwise.

/** In the mover's way? A closure for this file — and, where SimWorld.clearanceBlocker made it,
 *  the same rule as data (`spec`) for the kernel. A closure without one runs the search here. */
export type Blocked = ((cx: number, cy: number) => boolean) & { spec?: BlockSpec };
/** How many cells clear of the target — and, from SimWorld.approachRing, the box as data. */
export type RingMeasure = ((cx: number, cy: number) => number) & { box?: RingSpec };

/** What SimWorld holds of a sliced search, whichever side runs it. */
export interface SearchHandle {
  readonly expansions: number;
  run(sliceMax: number): boolean;
  arrived(): boolean;
  result(): Cell[];
}

/** The grid's kernel, when this search can be stated to it whole; null runs it here. */
function kernelFor(grid: PathingGrid, blocked: Blocked | undefined, ring: RingMeasure | undefined): GridKernel | null {
  if (!SimKernel.enabled) return null;
  if ((blocked && !blocked.spec) || (ring && !ring.box)) return null;
  return grid.kernelNow();
}

/** The blocker's own domain in the kernel's numbers. It must have been made on the SAME ground the
 *  search is run on (SimWorld.groundFor): the closure keeps its own, the data has only this. */
function blockDomain(grid: PathingGrid, kernel: GridKernel, blocked: Blocked | undefined): number {
  return blocked?.spec ? grid.kernelDomain(kernel, blocked.spec.domain) : 0;
}


// The eight steps, as three flat tables rather than an array of tuples — see the neighbour
// walk in findPath for why. ORTHOGONALS FIRST: the loop tests `ni >= 4` to know whether the
// step is diagonal and needs the corner-cutting check, so the order here is load-bearing.
const NEIGHBOR_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const NEIGHBOR_DY = [0, 0, 1, -1, 1, -1, 1, -1];
const NEIGHBOR_COST = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

// Search cap: keeps a fully-blocked goal from flooding the whole map. With
// best-effort return semantics a capped search still yields a useful partial
// path toward the goal.
//
// It is a FLOOR rather than the cap, because a flat cap is a cap on how far a unit may be
// sent. On open ground A* with an octile heuristic and the h tie-break below walks almost
// straight at the goal, so a route costs about as many expansions as it has cells; it is
// only an obstacle that makes it flood, and the flood needed to get AROUND one grows with
// how big the thing in the way is. A melee map is 384 cells a side (96 tiles of 128 world
// units, four pathing cells to the tile), and 8192 expansions is a blob of roughly 50
// cells' radius — about 1600 world units. So an order given across a forest wider than
// that ran out of budget and came back best-effort, and best-effort means "the explored
// cell closest to the goal", which against a treeline is the treeline. That is the bug
// exactly as it was reported: an army sent at a creep camp it could plainly have walked to
// stood in a line facing a wall of trees.
//
// `EXPANSIONS_PER_CELL` buys the detour in proportion to the distance actually asked for —
// a search across the street is unchanged, one across the map gets what going round
// something map-sized costs — and `MAX_EXPANSIONS_FAR` is the flood ceiling that protects
// the frame from a goal on an island.
//
// That was not enough, because a detour's cost has nothing to do with how far away the goal
// is: the flood needed to round a forest is set by the SIZE OF THE FOREST, and a treeline
// wider than the budget is wider than the budget however near or far the thing behind it
// happens to be. Scaling with distance only moved the line at which a unit walks into the
// trees. Two goals that look identical to A* until it has already spent the budget —
// "unreachable" and "reachable the long way round" — need opposite answers, and asking the
// question the expensive way means the wrong one is only ever discovered by paying for it.
//
// So the budget is now chosen from the grid's STATIC CONNECTIVITY (PathingGrid.regionAt),
// which answers exactly that in O(1):
//
//   • Different regions — genuinely unreachable, and no amount of searching changes it. It
//     gets the FLOOR and nothing more: the result can only ever be best-effort, so all the
//     old distance-scaled budget bought was a longer wait for the same answer. This is where
//     the frame time saved below comes from.
//   • Same region — a way round EXISTS through the terrain, for a body this size, so a
//     search worth funding is fundable: up to `MAX_EXPANSIONS_FAR`, bounded by the region's
//     own cell count (the exact worst case, since A* closes each cell at most once). Note
//     this is what a caller gets when it asks for no budget AT ALL, which after the second
//     rule below is the escalation and not the first look.
//   • Unknown (an air search, or an approach whose target has no walkable ground near it) —
//     the old distance-scaled rule, unchanged.
//
// Measured on a 384×384 grid (a melee map's own size) against a solid wall with the only way
// round at the far end of it, one path at a time — the expansions a detour actually needs,
// and what they cost:
//
//     wall length     20     60    100    150    200 cells
//     expansions     4.9k  16.2k  23.2k  26.7k  36.8k
//     cost           1.7   5.6    7.7    8.5   11.1  ms
//
// The old distance-scaled budget was 8192 at the floor and 21760 for a walk right across this
// grid, so it failed from about 90 cells of wall — and failed WORST for a goal just behind
// the trees, which bought almost nothing, which is why a unit would walk into a treeline to
// reach something a moment's detour away. An open-ground walk across the map is 0.16 ms
// either way, and an unreachable goal went from 7.3 ms to 3.1 ms.
//
// Two things the labels are NOT, each of which cost a measured regression before it was
// understood:
//
// 1. They are not a one-cell question. They are asked with the MOVER'S OWN FOOTPRINT.
//    Labelled one cell wide they prove only that a POINT could get there, so every search a
//    2×2 body could not thread answered "reachable, fund it" and then spent the whole budget
//    proving otherwise. A FAILING search always spends its budget, so the cost of being wrong
//    is the ceiling, every time — on Feralas LV a flat ~40 ms stall several times a second
//    (median worst sim step 4.7 ms → 41.5 ms; 0 of 50 seconds carrying a >25 ms step → 47).
//
// 2. They are not a licence to hand the big budget out UP FRONT. Terrain reachability says
//    nothing about BODIES, and a jam is the case where a unit re-paths hardest: measured over
//    a 240-unit crush at three gaps, 58 % of all searches ran out of budget and those spent
//    77 % of every expansion the sim made. The cost of a pre-paid ceiling is linear in it and
//    is paid almost entirely by searches that were never going to arrive — 8192 → 32768 took
//    that harness from 562 to 1580 ms of sim per simulated second, with the SAME answers.
//
// So the ceiling is not pre-paid. `SimWorld.pathTo` searches at the FLOOR first and escalates
// to `MAX_EXPANSIONS_FAR` only when that fell short and the labels say the ground connects —
// under a global per-step allowance, because in a crush it is asked for hundreds of times a
// second and it is the same wasted flood each time. A search that arrives never pays for the
// ceiling at all, which is nearly all of them.
//
// The ceiling was 32768, and that was too small — a unit sent somewhere far still stopped
// with its nose against the first big thing in the way. Every measurement above was taken on
// a 384-cell grid (a 96x96 melee map), and the cost of rounding an obstacle is set by the
// OBSTACLE, which grows with the map. Re-measured across the three grid sizes the game
// actually ships, same wall, same only-way-round-at-the-far-end, one search at a time
// (~3000 expansions per ms throughout, so ms is expansions/3000):
//
//     wall length      100     200     300  cells
//     384 grid        23.6k   34.2k   74.5k     (96x96 tiles)
//     768 grid        56.8k   99.4k  117.3k     (192x192)
//    1024 grid        78.4k  143.2k  189.3k     (256x256)
//
// So 32768 bought the way round a ~180-cell wall on the SMALLEST map and did not reach even
// the first column on any larger one: on a big map essentially every obstacle worth the name
// was "too big", which is the shape of the report exactly — a destination past one, and the
// unit walks into it. 262144 covers every row above with room to spare, and on all three it
// stays under the region bound below, which is the exact worst case a search can cost.
//
// What makes a ceiling this size affordable is that the throttle guarding it is priced in
// EXPANSIONS rather than in searches (SimWorld.escalate): a flood that spends eight times the
// old ceiling now waits eight times as long before the next one is funded, so the expansions
// per second the sim can lose to escalation are exactly what they were when the ceiling was
// 32768 — the crush measured in note 2 above is unchanged — while a single hard detour is
// allowed to finish instead of being cut off at a number that was never about it.
const MAX_EXPANSIONS = 8192;
const EXPANSIONS_PER_CELL = 64;
const MAX_EXPANSIONS_FAR = 1 << 18; // 262144 — see the table above

/** The floor, for callers that want the cheap first look before deciding to pay for more.
 *  See `SimWorld.pathTo`'s escalation. */
export const PATH_FLOOR_EXPANSIONS = MAX_EXPANSIONS;

// Expansions an APPROACH search (one carrying a `ring` measure) is allowed once it has
// first stood right against the target. A* pops in f order, so the first cell that reaches
// ring 0 is already found by about the cheapest route there is — but a cheaper or tidier
// one may be a few expansions behind it. This buys that little bit of extra looking, and
// nothing like the map flood a goal it can never occupy would otherwise provoke.
const ARRIVE_EXTRA = 192;

// A goal that BODIES are standing on is a goal no search arrives at, and a search that never
// arrives spends its whole budget: two hundred creeps sent at one building, forty of them already
// round it, were 8,192 cells each for a route that ends at the back of the crowd — 2 ms a search,
// 40 % of the frame (a wave of Spiders at Test of Balance's pillar). The answer is known long
// before the budget is: it is the open cell nearest the goal, and nothing past it can be better.
// So a search still going after `FLOOR_AFTER` cells asks once how near anybody can stand
// (`nearestStanding`) and ends on the first cell that is that near.
//
// It is the SAME answer, not a cheaper one: cells close in order of g + h, so of all the cells as
// near as can be, the first one closed is the one the full flood would have come back with
// (tools/tests/sim-path-floor-test.cjs compares the two route for route).
const FLOOR_AFTER = 128;
/** How far from the goal `nearestStanding` looks, in cells: a crowd of some four hundred bodies. */
const FLOOR_RADIUS = 28;
/** Cells an open patch near the goal must have before it is taken for the open field rather than
 *  a hole in the crowd with bodies all round it. */
const POCKET_CELLS = 256;
/** On by default; a control for the test and for measuring. */
export const PathFloor = { enabled: true };
/** Every offset within `FLOOR_RADIUS`, nearest first by the search's own measure. */
let floorOffsets: Int8Array | null = null;
function offsetsByNearness(): Int8Array {
  if (floorOffsets) return floorOffsets;
  const all: Array<[number, number]> = [];
  for (let y = -FLOOR_RADIUS; y <= FLOOR_RADIUS; y++)
    for (let x = -FLOOR_RADIUS; x <= FLOOR_RADIUS; x++) if (octile(x, y, 0, 0) <= FLOOR_RADIUS) all.push([x, y]);
  all.sort((a, b) => octile(a[0], a[1], 0, 0) - octile(b[0], b[1], 0, 0));
  return (floorOffsets = Int8Array.from(all.flat()));
}

// Expansions the most recent `findPath` actually spent. The escalation in `SimWorld.pathTo`
// pays for a long search out of a per-step allowance, and an allowance has to be spent in the
// currency the frame is billed in — a search that arrives in 20k expansions and one that
// floods a whole region for nothing are not the same purchase, and counting them both as
// "one search" is what pinned the ceiling to whatever a single frame could stand. See
// `SimWorld.escalate`.
let lastExpansions = 0;
export function pathExpansionsSpent(): number {
  return lastExpansions;
}

/**
 * Did the last `findPath` ARRIVE — at the goal it searched for, which is its goal as `prepare`
 * snapped it (or, for an approach, ring 0)?
 *
 * Not the same question as "does the path end on the cell I asked for", and the difference is
 * most of the detour queue. A point inside a building's footprint snaps to the nearest open cell:
 * a worker returning to its town hall is sent to the hall's edge (`depotApproach`), which lies
 * under the hall, so the walk ends a cell or two from the asked-for cell — having arrived. Read as
 * "fell short", every such trip bought an escalated search that found the same route again.
 */
let lastArrived = false;
export function pathArrived(): boolean {
  return lastArrived;
}

/** The goal the last `findPath` actually searched for — the asked-for cell as `prepare` snapped
 *  it — or null when it had nothing to search. What "how far short" is measured from. */
let lastGoal: Cell | null = null;
export function pathGoal(): Cell | null {
  return lastGoal;
}

/**
 * The search's working set, allocated ONCE for the map and reused by every call.
 *
 * A* used a `Map`/`Map`/`Set` triple keyed on the cell index. Measured on a 256×256 grid
 * with a wave of 30 units pathing at once (the shape of Computer+'s `commit`, which is what
 * the session logs blamed for 100–420 ms `aiAttackPass` frames): the Map churn is most of
 * the cost, and all of the GARBAGE — the same logs show long tasks climbing from 32 ms/s to
 * 268 ms/s with a flat heap, which is a collector kept busy by allocation rate rather than a
 * leak. Parallel typed arrays hold the same three facts with no allocation at all.
 *
 * Nothing is cleared between searches. Each cell carries the `gen` of the search that last
 * wrote it, so a stale value from the previous search reads as absent — an O(1) reset in
 * place of an O(width×height) wipe, which on a 256×256 grid is 65k writes per path and
 * would cost more than the search for a short one.
 */
export class PathScratch {
  size = 0;
  gen = 0;
  /** Generation that last wrote gScore/cameFrom for the cell. */
  seen = new Int32Array(0);
  gScore = new Float64Array(0);
  cameFrom = new Int32Array(0);
  /** Generation that CLOSED the cell (the old `closed` Set). */
  closed = new Int32Array(0);
  /** Memo for the clearance test — see `open` in findPath. */
  openGen = new Int32Array(0);
  openVal = new Uint8Array(0);
  /** Generation that found the cell in a hole in the crowd — see `PathSearch.nearestStanding`. */
  pocket = new Int32Array(0);
  readonly pocketQueue: number[] = [];
  // The heap's parallel arrays, kept across calls and merely truncated. `length = 0` on a
  // plain array keeps the backing store, so a steady stream of searches stops growing one.
  heapF: number[] = [];
  heapH: number[] = [];
  heapK: number[] = [];

  /** Ready the pool for one search over a grid of `size` cells, and return its generation. */
  begin(size: number): number {
    if (size > this.size) {
      this.size = size;
      this.seen = new Int32Array(size);
      this.gScore = new Float64Array(size);
      this.cameFrom = new Int32Array(size);
      this.closed = new Int32Array(size);
      this.openGen = new Int32Array(size);
      this.openVal = new Uint8Array(size);
      this.pocket = new Int32Array(size);
      this.gen = 0; // fresh arrays are all-zero, so generations must restart above it
    }
    // Int32 wrap would make a stale stamp compare equal to the live one. Costs one wipe
    // every two billion searches, which is never, and makes the stamp trick airtight.
    if (++this.gen === 0x7fffffff) {
      this.seen.fill(0); this.closed.fill(0); this.openGen.fill(0); this.pocket.fill(0);
      this.gen = 1;
    }
    this.heapF.length = 0;
    this.heapH.length = 0;
    this.heapK.length = 0;
    return this.gen;
  }
}

const scratch = new PathScratch();

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

/**
 * Find a walkable cell path from start toward goal (inclusive of both ends).
 * `blocked` marks extra dynamic obstacles (stationary units). `domain` is the medium the
 * unit moves through — a transport ship searches the water the same way a Footman searches
 * the land, over the same grid read through its other flag (see PathingFlag.NoWater).
 * Returns null only when start/goal can't be snapped to the static grid; otherwise returns
 * the path to the goal or, if unreachable, to the closest explored cell.
 *
 * `ring` turns the search into an APPROACH: "walk up to that thing", where the goal is a
 * unit or a building whose own cells the mover can never stand on. It reports, for a unit
 * standing on a cell, how many whole CELLS clear of the target that leaves it — 0 meaning
 * "up against it". Three things change.
 *
 *   • The goal cell is NOT snapped to the nearest walkable one. Snapping a building's
 *     centre spirals out to whichever cell the ring scan happens to reach first — always
 *     the same corner — and the heuristic would then steer at THAT corner.
 *   • Closeness for the best-effort endpoint is `ring`, not the distance to the goal cell.
 *     That matters because a building is a BOX: measured from its centre cell, the spots
 *     off its short ends are nearer than the whole length of its long face, so a unit
 *     walking at the long face would always find something "closer" round the corner and
 *     hike there. Measured as clearance from the box, every face is ring 0 and the tie
 *     goes to the cheapest one to WALK to — which is the side the unit came from. That is
 *     what "as close as possible, by the fastest path" means.
 *   • It stops early (ARRIVE_EXTRA) once ring 0 is touched, instead of flooding the
 *     reachable map looking for a goal cell it can never occupy.
 */
/** What every search decides before it expands a cell: where it really starts and ends
 *  (snapped to ground the mover can stand on), and what it may spend. */
function prepare(
  grid: PathingGrid,
  start: Cell,
  goal: Cell,
  maxExpansions: number | undefined,
  domain: PathDomain,
  ring: ((cx: number, cy: number) => number) | undefined,
  footprint: number,
): { from: Cell; to: Cell; budget: number } | null {
  const from = grid.nearestWalkable(start[0], start[1], undefined, domain);
  if (!from) return null;
  const startRegion = grid.regionAt(from[0], from[1], domain, footprint);
  // Snap the goal to walkable ground WE CAN ACTUALLY GET TO, when there is any nearby. A
  // point dropped on something unwalkable snaps to whichever cell the ring scan finds
  // closest, and "closest" pays no attention to which side of the obstacle it is on: an
  // order given at an island snapped onto the island, and the whole walk to the shore was
  // then a capped best-effort search for a goal on the far side of the water. Asking for a
  // cell in the mover's own region instead makes it an ordinary walk to an ordinary place.
  // Note this only ever moves the snap where the two sides are genuinely separate ground —
  // clicking into a treeline you can walk round still snaps to the nearest trunk-free cell,
  // near side or far, exactly as WC3 does. Falls back to the plain snap so a goal with
  // nothing reachable near it keeps the best-effort walk toward it that it always had.
  const to = ring
    ? goal
    : (startRegion >= 0
        ? grid.nearestWalkable(goal[0], goal[1], undefined, domain, (x, y) => grid.regionAt(x, y, domain, footprint) === startRegion)
        : null) ?? grid.nearestWalkable(goal[0], goal[1], undefined, domain);
  if (!to) return null;

  // The budget the caller did not name is chosen from static connectivity — see the note on
  // `MAX_EXPANSIONS`. An approach's goal cell is the target itself (never walkable), so it
  // is asked about the ground AROUND it, which is where the walk actually ends.
  const goalRegion = ring
    ? grid.regionNear(to[0], to[1], domain, footprint)
    : grid.regionAt(to[0], to[1], domain, footprint);
  let budget: number;
  if (maxExpansions !== undefined) {
    budget = maxExpansions;
  } else if (startRegion >= 0 && goalRegion >= 0 && startRegion !== goalRegion) {
    // Proven unreachable: the search can only ever come back best-effort, so buy the
    // best-effort probe and not a flood that ends the same way.
    budget = MAX_EXPANSIONS;
  } else if (startRegion >= 0 && startRegion === goalRegion) {
    // Proven reachable: pay for the detour. Bounded by the region, which is the most the
    // search could possibly close, so this is "search until you find it" with a ceiling
    // rather than an open-ended flood.
    budget = Math.min(
      MAX_EXPANSIONS_FAR,
      Math.max(MAX_EXPANSIONS, grid.regionSize(from[0], from[1], domain, footprint)),
    );
  } else {
    // Nothing to go on (air, or a target with no ground near it): the distance-scaled rule.
    budget = Math.min(
      MAX_EXPANSIONS_FAR,
      Math.max(MAX_EXPANSIONS, Math.round(octile(from[0], from[1], to[0], to[1]) * EXPANSIONS_PER_CELL)),
    );
  }

  return { from, to, budget };
}

export function findPath(
  grid: PathingGrid,
  start: Cell,
  goal: Cell,
  blocked?: Blocked,
  maxExpansions?: number,
  domain: PathDomain = "ground",
  ring?: RingMeasure,
  footprint = 1,
): Cell[] | null {
  lastExpansions = 0;
  lastArrived = false;
  lastGoal = null;
  const prep = prepare(grid, start, goal, maxExpansions, domain, ring, footprint);
  if (!prep) return null;
  const { from, to, budget } = prep;
  lastGoal = to;
  const kernel = kernelFor(grid, blocked, ring);
  if (kernel) {
    const d = grid.kernelDomain(kernel, domain);
    kernel.begin(0, from, to, budget, d, blocked?.spec, blockDomain(grid, kernel, blocked), grid.kernelSeer(kernel), ring?.box, PathFloor.enabled);
    kernel.run(0, Infinity);
    lastExpansions = kernel.expansions(0);
    lastArrived = kernel.arrived(0);
    return kernel.result(0);
  }
  const search = new PathSearch(scratch, grid, from, to, blocked, domain, ring, budget);
  search.run(Infinity);
  lastExpansions = search.expansions;
  lastArrived = search.arrived();
  return search.result();
}

/** The search's own working set is `findPath`'s; a JOB brings one of its own (`beginPath`).
 *  Everything `findPath` decides before the loop — snapping, the labels, the budget — is
 *  decided here once, so a sliced search asks the same questions and gets the same answers. */
export function beginPath(
  scratch: PathScratch,
  grid: PathingGrid,
  start: Cell,
  goal: Cell,
  blocked?: Blocked,
  maxExpansions?: number,
  domain: PathDomain = "ground",
  ring?: RingMeasure,
  footprint = 1,
): SearchHandle | null {
  const prep = prepare(grid, start, goal, maxExpansions, domain, ring, footprint);
  if (!prep) return null;
  const kernel = kernelFor(grid, blocked, ring);
  if (kernel) {
    const d = grid.kernelDomain(kernel, domain);
    const bd = blockDomain(grid, kernel, blocked);
    const search = new KernelSearch(kernel, () => {
      grid.kernelDomain(kernel, domain);
      blockDomain(grid, kernel, blocked);
      grid.kernelSeer(kernel);
    });
    kernel.begin(1, prep.from, prep.to, prep.budget, d, blocked?.spec, bd, grid.kernelSeer(kernel), ring?.box, PathFloor.enabled);
    return search;
  }
  return new PathSearch(scratch, grid, prep.from, prep.to, blocked, domain, ring, prep.budget);
}

/**
 * One A* search, resumable. `run(sliceMax)` expands at most `sliceMax` more cells and says
 * whether the search is finished; `result()` is the path to the goal, or best-effort toward
 * it, exactly as `findPath` would have returned it. The slice boundary is counted in
 * EXPANSIONS and nothing else, so a search cut into pieces answers exactly what the same
 * search run in one go answers, on every machine — which is what a replay and a LAN host
 * need of it (tools/tests/sim-detour-test.cjs pins it cell for cell).
 *
 * The state is the working set (`PathScratch`) plus a handful of numbers. A search that
 * runs across sim steps therefore needs a scratch of its OWN: every synchronous search
 * bumps the shared one's generation, which would wipe a paused search's marks under it.
 */
export class PathSearch {
  readonly width: number;
  readonly height: number;
  readonly gen: number;
  expansions = 0;
  private limit: number;
  private bestKey: number;
  private bestH: number;
  private bestG = 0;
  private readonly goalKey: number;
  private readonly startKey: number;
  private readonly closeness: (cx: number, cy: number) => number;
  private finished = false;
  /** The nearest to the goal anybody can stand, once asked (`nearestStanding`); -1 = no bound. */
  private floor = -1;

  constructor(
    private readonly scratch: PathScratch,
    private readonly grid: PathingGrid,
    from: Cell,
    private readonly to: Cell,
    private readonly blocked: ((cx: number, cy: number) => boolean) | undefined,
    private readonly domain: PathDomain,
    private readonly ring: ((cx: number, cy: number) => number) | undefined,
    private readonly budget: number,
  ) {
    this.width = grid.width;
    this.height = grid.height;
    this.gen = scratch.begin(this.width * this.height);
    this.goalKey = to[1] * this.width + to[0];
    this.startKey = from[1] * this.width + from[0];
    const { seen, gScore, cameFrom } = scratch;
    seen[this.startKey] = this.gen;
    gScore[this.startKey] = 0;
    cameFrom[this.startKey] = -1;
    this.hpush(this.startKey, 0, octile(from[0], from[1], to[0], to[1]));
    this.closeness = ring ?? ((cx: number, cy: number) => octile(cx, cy, to[0], to[1]));
    this.bestKey = this.startKey;
    this.bestH = this.closeness(from[0], from[1]);
    this.limit = budget;
  }

  /** May the mover stand here — asked at most ONCE per cell per search (see findPath). */
  private open(x: number, y: number): boolean {
    const width = this.width;
    if (x < 0 || y < 0 || x >= width || y >= this.height) return false;
    const i = y * width + x;
    const { openGen, openVal } = this.scratch;
    if (openGen[i] === this.gen) return openVal[i] === 1;
    const ok = this.grid.walkable(x, y, this.domain) && !(this.blocked && this.blocked(x, y));
    openGen[i] = this.gen;
    openVal[i] = ok ? 1 : 0;
    return ok;
  }

  private hpush(k: number, g: number, h: number): void {
    const { heapF, heapH, heapK } = this.scratch;
    let i = heapF.length;
    heapF.push(g + h);
    heapH.push(h);
    heapK.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[i] < heapF[p] || (heapF[i] === heapF[p] && heapH[i] < heapH[p])) {
        const tf = heapF[i]; heapF[i] = heapF[p]; heapF[p] = tf;
        const th = heapH[i]; heapH[i] = heapH[p]; heapH[p] = th;
        const tk = heapK[i]; heapK[i] = heapK[p]; heapK[p] = tk;
        i = p;
      } else break;
    }
  }

  private hpop(): number {
    const { heapF, heapH, heapK } = this.scratch;
    const topK = heapK[0];
    const lastF = heapF.pop()!;
    const lastH = heapH.pop()!;
    const lastK = heapK.pop()!;
    const size = heapF.length;
    if (size > 0) {
      heapF[0] = lastF;
      heapH[0] = lastH;
      heapK[0] = lastK;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < size && (heapF[l] < heapF[m] || (heapF[l] === heapF[m] && heapH[l] < heapH[m]))) m = l;
        if (r < size && (heapF[r] < heapF[m] || (heapF[r] === heapF[m] && heapH[r] < heapH[m]))) m = r;
        if (m === i) break;
        const tf = heapF[m]; heapF[m] = heapF[i]; heapF[i] = tf;
        const th = heapH[m]; heapH[m] = heapH[i]; heapH[i] = th;
        const tk = heapK[m]; heapK[m] = heapK[i]; heapK[i] = tk;
        i = m;
      }
    }
    return topK;
  }

  /**
   * How near the goal a body this size can stand: the measure of the nearest open cell that is
   * not in a hole in the crowd. -1 when nothing says (nothing open within `FLOOR_RADIUS`), and the
   * search then runs as it always did. A LOWER bound is all this has to be: a hole larger than
   * `POCKET_CELLS` is taken for open ground, and the search looks for a way into it until its
   * budget is gone, as before.
   */
  private nearestStanding(): number {
    const { closed, pocket, pocketQueue: queue } = this.scratch;
    const { width, height, gen, to } = this;
    const near = offsetsByNearness();
    for (let i = 0; i < near.length; i += 2) {
      const x = to[0] + near[i];
      const y = to[1] + near[i + 1];
      if (!this.open(x, y) || pocket[y * width + x] === gen) continue;
      // Is it a hole? Flood it by the search's own steps, until it closes or proves to be more.
      queue.length = 0;
      queue.push(y * width + x);
      pocket[queue[0]] = gen;
      let sealed = true;
      for (let q = 0; q < queue.length && sealed; q++) {
        const key = queue[q];
        if (closed[key] === gen || queue.length > POCKET_CELLS) sealed = false;
        const cx = key % width;
        const cy = (key / width) | 0;
        for (let ni = 0; ni < 8 && sealed; ni++) {
          const nx = cx + NEIGHBOR_DX[ni];
          const ny = cy + NEIGHBOR_DY[ni];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const nKey = ny * width + nx;
          // The start is a way in whether or not a body could stand on it: it is never tested.
          if (nKey === this.startKey) sealed = false;
          if (pocket[nKey] === gen || !this.open(nx, ny)) continue;
          if (ni >= 4 && (!this.open(nx, cy) || !this.open(cx, ny))) continue;
          pocket[nKey] = gen;
          queue.push(nKey);
        }
      }
      if (!sealed) return this.closeness(x, y);
    }
    return -1;
  }

  /** Expand up to `sliceMax` more cells. True when the search is over — goal reached, frontier
   *  exhausted, or budget spent — and `result()` may be read. */
  run(sliceMax: number): boolean {
    if (this.finished) return true;
    const { seen, gScore, cameFrom, closed, heapF } = this.scratch;
    const width = this.width;
    const gen = this.gen;
    const to = this.to;
    const ring = this.ring;
    const goalKey = this.goalKey;
    let sliced = 0;
    while (heapF.length) {
      if (sliced >= sliceMax) return false; // …next step
      const currentKey = this.hpop();
      if (closed[currentKey] === gen) continue; // stale duplicate from a decrease-key
      if (!ring && currentKey === goalKey) {
        this.bestKey = currentKey;
        this.finished = true;
        return true;
      }
      closed[currentKey] = gen;
      const cx = currentKey % width;
      const cy = (currentKey / width) | 0;
      const cg = gScore[currentKey];
      const h = this.closeness(cx, cy);
      if (h < this.bestH || (h === this.bestH && cg < this.bestG)) {
        this.bestH = h;
        this.bestG = cg;
        this.bestKey = currentKey;
      }
      if (ring && this.limit === this.budget && h <= 0) {
        this.limit = Math.min(this.budget, this.expansions + ARRIVE_EXTRA);
      }
      if (++this.expansions > this.limit) break;
      if (this.expansions === FLOOR_AFTER && !ring && PathFloor.enabled) this.floor = this.nearestStanding();
      if (this.bestH <= this.floor) break; // as near as anybody can stand
      sliced++;
      for (let ni = 0; ni < 8; ni++) {
        const nx = cx + NEIGHBOR_DX[ni];
        const ny = cy + NEIGHBOR_DY[ni];
        if (!this.open(nx, ny)) continue;
        if (ni >= 4 && (!this.open(nx, cy) || !this.open(cx, ny))) continue;
        const nKey = ny * width + nx;
        if (closed[nKey] === gen) continue;
        const tentative = cg + NEIGHBOR_COST[ni];
        if (seen[nKey] !== gen || tentative < gScore[nKey]) {
          seen[nKey] = gen;
          cameFrom[nKey] = currentKey;
          gScore[nKey] = tentative;
          this.hpush(nKey, tentative, octile(nx, ny, to[0], to[1]));
        }
      }
    }
    this.finished = true;
    return true;
  }

  /** Did it get there: the (snapped) goal cell, or ring 0 of an approach? Read once it is over. */
  arrived(): boolean {
    return this.bestKey === this.goalKey || this.bestH <= 0;
  }

  /** The path — to the goal, or as close as the search got. */
  result(): Cell[] {
    return reconstruct(this.scratch.cameFrom, this.scratch.seen, this.gen, this.bestKey, this.width);
  }
}


/** Walk the parent chain back to the start. `seen`/`gen` stand in for the old Map's "has":
 *  a cell this search never wrote carries a stale generation, and the start cell — the one
 *  cell it writes with no parent — carries -1. */
function reconstruct(
  cameFrom: Int32Array,
  seen: Int32Array,
  gen: number,
  endKey: number,
  width: number,
): Cell[] {
  const path: Cell[] = [];
  let k = endKey;
  while (k >= 0 && seen[k] === gen) {
    path.push([k % width, (k / width) | 0]);
    k = cameFrom[k];
  }
  return path.reverse();
}

/**
 * Line-of-sight on the grid: true when the mover's footprint clears every cell
 * the straight segment a→b passes through. `blocked` is the SAME clearance
 * predicate A* used (footprint fit + reservations), so a smoothed segment is
 * never routed anywhere A* wouldn't step. Supercover walk (Amanatides–Woo): it
 * visits every cell the line crosses, and an exact corner crossing requires both
 * orthogonal neighbours open — mirroring A*'s no-diagonal-corner-cutting rule.
 */
export function lineClear(
  grid: Pick<PathingGrid, "walkable">,
  a: Cell,
  b: Cell,
  blocked?: (cx: number, cy: number) => boolean,
  domain: PathDomain = "ground",
): boolean {
  const open = (x: number, y: number) => grid.walkable(x, y, domain) && !(blocked && blocked(x, y));
  let x = a[0];
  let y = a[1];
  if (!open(x, y)) return false;
  const nx = Math.abs(b[0] - x);
  const ny = Math.abs(b[1] - y);
  const stepX = Math.sign(b[0] - x);
  const stepY = Math.sign(b[1] - y);
  let ix = 0;
  let iy = 0;
  while (ix < nx || iy < ny) {
    if (iy >= ny) { x += stepX; ix++; } // ran out of vertical moves — go horizontal
    else if (ix >= nx) { y += stepY; iy++; }
    else {
      // Compare the segment param at the next x-boundary vs the next y-boundary.
      const tx = (0.5 + ix) / nx;
      const ty = (0.5 + iy) / ny;
      if (Math.abs(tx - ty) < 1e-9) {
        // Exact corner: don't cut it if either flanking cell is blocked.
        if (!open(x + stepX, y) || !open(x, y + stepY)) return false;
        x += stepX; y += stepY; ix++; iy++;
      } else if (tx < ty) { x += stepX; ix++; }
      else { y += stepY; iy++; }
    }
    if (!open(x, y)) return false;
  }
  return true;
}

/**
 * String-pull a raw cell path into straight runs: drop any waypoint the mover
 * can see past (footprint-clear LOS), keeping only genuine turn-points. WC3 units
 * glide in straight lines toward their goal, not down the A* grid's 8-direction
 * staircase; without this the per-cell heading zig-zags, so a unit's facing never
 * settles on the true travel direction and visibly rotates as it arrives. Endpoints
 * are always preserved. `blocked` must be the predicate passed to findPath().
 */
export function smoothPath(
  grid: PathingGrid,
  cells: Cell[],
  blocked?: Blocked,
  domain: PathDomain = "ground",
): Cell[] {
  if (cells.length <= 2) return cells;
  const kernel = kernelFor(grid, blocked, undefined);
  if (kernel) return kernel.smooth(cells, grid.kernelDomain(kernel, domain), blocked?.spec, blockDomain(grid, kernel, blocked), grid.kernelSeer(kernel));
  const out: Cell[] = [cells[0]];
  let anchor = 0;
  for (let i = 1; i < cells.length - 1; i++) {
    // Keep cell i only when the anchor can no longer see the cell after it —
    // i.e. i is a real corner. Otherwise i is redundant and gets skipped.
    if (!lineClear(grid, cells[anchor], cells[i + 1], blocked, domain)) {
      out.push(cells[i]);
      anchor = i;
    }
  }
  out.push(cells[cells.length - 1]);
  return out;
}
