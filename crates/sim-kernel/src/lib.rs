//! The simulation's number kernel (issue #499): A* on the pathing grid, compiled to WebAssembly.
//!
//! This is a PORT of `src/sim/pathfind.ts`, not a rewrite, and the TypeScript stays the
//! reference: a replay, a saved game and a LAN match need every machine to reach the same
//! route, so each function here does the same arithmetic in the same order as its twin there —
//! the neighbour table, the heap's sift comparisons, the tie-breaks, the generation stamps.
//! `tools/tests/sim-kernel-path-test.cjs` compares the two cell for cell.
//!
//! What it buys is that the search no longer calls back into JavaScript per cell. The `blocked`
//! and `ring` closures of the TypeScript version are DATA here (`Blocker`, `Ring`), read off
//! mirrors of the grid's own layers that `PathingGrid` keeps current (src/sim/kernel.ts).
//!
//! One instance serves one `PathingGrid`, so its state is a single static. WebAssembly is
//! single-threaded here; nothing is shared.

use core::f64::consts::SQRT_2;

#[link(wasm_import_module = "env")]
extern "C" {
    /// JavaScript's own `Math.hypot`. V8's is not `sqrt(x*x + y*y)`, and an approach's ring
    /// rounds it to cells, so the one caller that needs it asks the original.
    fn js_hypot(a: f64, b: f64) -> f64;
}

const UNWALKABLE: u8 = 0x02;
const UNFLYABLE: u8 = 0x04;
const NO_WATER: u8 = 0x40;
const PATHING_CELL: f64 = 32.0;
const FOOT_MAX: i32 = 4;

// PathDomain, in the order src/sim/kernel.ts numbers it.
// 0 is "ground": the default every branch below falls through to.
const WATER: i32 = 1;
const AMPHIBIOUS: i32 = 2;
const AIR: i32 = 3;
const GHOST: i32 = 4;
/// From here up, the ground as ONE PLAYER knows it: a clearance map per (player, domain) that the
/// page makes and keeps current (src/sim/groundView.ts). A cell is open where its clearance is not 0.
const VIEW: i32 = 5;

const NEIGHBOR_DX: [i32; 8] = [1, -1, 0, 0, 1, 1, -1, -1];
const NEIGHBOR_DY: [i32; 8] = [0, 0, 1, -1, 1, -1, 1, -1];
const NEIGHBOR_COST: [f64; 8] = [1.0, 1.0, 1.0, 1.0, SQRT_2, SQRT_2, SQRT_2, SQRT_2];

const ARRIVE_EXTRA: f64 = 192.0;
const FLOOR_AFTER: f64 = 128.0;
const FLOOR_RADIUS: i32 = 28;
const POCKET_CELLS: usize = 256;

#[inline(always)]
fn octile(ax: i32, ay: i32, bx: i32, by: i32) -> f64 {
    let dx = (ax - bx).abs() as f64;
    let dy = (ay - by).abs() as f64;
    let (hi, lo) = if dx > dy { (dx, dy) } else { (dy, dx) };
    hi + (SQRT_2 - 1.0) * lo
}

/// `Math.round`: halves go up. (`floor(x + 0.5)` is not it: 0.49999999999999994 + 0.5 is 1.)
#[inline(always)]
fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 { r + 1.0 } else { r }
}

struct Grid {
    w: i32,
    h: i32,
    origin_x: f64,
    origin_y: f64,
    flags: Vec<u8>,
    block: Vec<u16>,
    res: Vec<u16>,
    claims: Vec<u16>,
    /// Set to 1 by the page whenever a stamp or a terrain flag changes; the clearance maps are
    /// rebuilt on the next question (PathingGrid.regionsDirty's twin).
    dirty: Vec<u8>,
    /// By domain; the views after the five.
    clearance: Vec<Vec<u8>>,
    clearance_ok: [bool; 5],
    /// By player: how many of the bodies holding each cell that player does not know of, stopped
    /// ones in the low half and walkers in the high (src/sim/groundView.ts). Empty until asked for.
    unseen: Vec<Vec<u32>>,
}

impl Grid {
    #[inline(always)]
    fn in_bounds(&self, x: i32, y: i32) -> bool {
        x >= 0 && y >= 0 && x < self.w && y < self.h
    }

    #[inline(always)]
    fn walkable(&self, x: i32, y: i32, domain: i32) -> bool {
        if !self.in_bounds(x, y) {
            return false;
        }
        let i = (y * self.w + x) as usize;
        if domain >= VIEW {
            return self.clearance[domain as usize][i] > 0;
        }
        if domain == AIR {
            return self.flags[i] & UNFLYABLE == 0;
        }
        if domain == GHOST {
            return true;
        }
        if self.block[i] > 0 {
            return false;
        }
        if domain == AMPHIBIOUS {
            return self.flags[i] & (UNWALKABLE | NO_WATER) != (UNWALKABLE | NO_WATER);
        }
        let flag = if domain == WATER { NO_WATER } else { UNWALKABLE };
        self.flags[i] & flag == 0
    }

    /// PathingGrid.clearanceMap: the side of the largest all-walkable square with its LOW corner
    /// on each cell, capped at FOOT_MAX. One backward pass.
    fn freshen(&mut self, domain: i32) {
        if domain >= VIEW {
            return; // the page's to keep
        }
        if self.dirty[0] != 0 {
            self.dirty[0] = 0;
            self.clearance_ok = [false; 5];
        }
        let d = domain as usize;
        if self.clearance_ok[d] {
            return;
        }
        let (w, h) = (self.w, self.h);
        if self.clearance[d].len() != (w * h) as usize {
            self.clearance[d] = vec![0u8; (w * h) as usize];
        }
        let mut y = h - 1;
        while y >= 0 {
            let mut x = w - 1;
            while x >= 0 {
                let i = (y * w + x) as usize;
                if !self.walkable(x, y, domain) {
                    self.clearance[d][i] = 0;
                } else {
                    let c = &self.clearance[d];
                    let right = if x + 1 < w { c[i + 1] } else { 0 };
                    let below = if y + 1 < h { c[i + w as usize] } else { 0 };
                    let diag = if x + 1 < w && y + 1 < h { c[i + w as usize + 1] } else { 0 };
                    let m = right.min(below).min(diag) as i32;
                    self.clearance[d][i] = if m + 1 > FOOT_MAX { FOOT_MAX as u8 } else { (m + 1) as u8 };
                }
                x -= 1;
            }
            y -= 1;
        }
        self.clearance_ok[d] = true;
    }

    /// PathingGrid.footprintClear. The domain's clearance map must be fresh (`freshen`).
    #[inline(always)]
    fn footprint_clear(&self, cx: i32, cy: i32, n: i32, domain: i32) -> bool {
        if n > FOOT_MAX {
            let half = n >> 1;
            for y in (cy - half)..(cy - half + n) {
                for x in (cx - half)..(cx - half + n) {
                    if !self.walkable(x, y, domain) {
                        return false;
                    }
                }
            }
            return true;
        }
        let half = if n <= 1 { 0 } else { n >> 1 };
        let x0 = cx - half;
        let y0 = cy - half;
        if x0 < 0 || y0 < 0 || x0 >= self.w || y0 >= self.h {
            return false;
        }
        self.clearance[domain as usize][(y0 * self.w + x0) as usize] as i32 >= n.max(1)
    }

    /// GroundView.heldTo: is a cell somebody holds held by anybody this player knows of?
    fn held_to(&self, seer: i32, i: usize, occupied: bool) -> bool {
        let u = self.unseen[seer as usize][i];
        self.res[i] as u32 > (u & 0xffff) || (occupied && self.claims[i] as u32 > (u >> 16))
    }

    /// PathingGrid.footprintHeldOutside. `seer`: the player whose knowledge decides, or -1.
    #[inline(always)]
    fn held_outside(&self, x0: i32, y0: i32, n: i32, own_x0: i32, own_y0: i32, occupied: bool, seer: i32) -> bool {
        let w = self.w;
        let ys = if y0 < 0 { 0 } else { y0 };
        let ye = (y0 + n).min(self.h);
        let xs = if x0 < 0 { 0 } else { x0 };
        let xe = (x0 + n).min(w);
        let mut y = ys;
        while y < ye {
            let row = y * w;
            let own_row = y >= own_y0 && y < own_y0 + n;
            let mut x = xs;
            while x < xe {
                let i = (row + x) as usize;
                if (self.res[i] > 0 || (occupied && self.claims[i] > 0))
                    && !(own_row && x >= own_x0 && x < own_x0 + n)
                    && (seer < 0 || self.held_to(seer, i, occupied))
                {
                    return true;
                }
                x += 1;
            }
            y += 1;
        }
        false
    }
}

/// SimWorld.clearanceBlocker, as data. `mode`: 0 nothing, 1 terrain only (a ghosting body),
/// 2 terrain and stopped bodies, 3 terrain and everybody holding ground.
#[derive(Clone, Copy)]
struct Blocker {
    mode: i32,
    n: i32,
    sx: i32,
    sy: i32,
    domain: i32,
    /// Whose unseen bodies are left out of account, or -1 (PathingGrid.kernelSeer).
    seer: i32,
}

impl Blocker {
    #[inline(always)]
    fn blocked(&self, g: &Grid, cx: i32, cy: i32) -> bool {
        if self.mode == 0 {
            return false;
        }
        let n = self.n;
        let half = n >> 1;
        let own_x0 = self.sx - half;
        let own_y0 = self.sy - half;
        // The wall: the block does not fit the terrain — but a block that overlaps the unit's own
        // may keep the wall cells the unit is already standing in, and only those.
        if !g.footprint_clear(cx, cy, n, self.domain) {
            if (cx - self.sx).abs() >= n || (cy - self.sy).abs() >= n {
                return true;
            }
            for y in (cy - half)..(cy - half + n) {
                for x in (cx - half)..(cx - half + n) {
                    if !g.walkable(x, y, self.domain)
                        && !(x >= own_x0 && x < own_x0 + n && y >= own_y0 && y < own_y0 + n)
                    {
                        return true;
                    }
                }
            }
        }
        if self.mode == 1 {
            return false;
        }
        g.held_outside(cx - half, cy - half, n, own_x0, own_y0, self.mode == 3, self.seer)
    }
}

/// SimWorld.approachRing, as data: how many whole cells clear of a box a cell leaves the mover.
#[derive(Clone, Copy)]
struct Ring {
    on: bool,
    tx: f64,
    ty: f64,
    hx: f64,
    hy: f64,
    n: i32,
}

impl Ring {
    #[inline(always)]
    fn at(&self, g: &Grid, cx: i32, cy: i32) -> f64 {
        let n = self.n;
        let half = (if n != 0 { n } else { 1 }) as f64 * PATHING_CELL * 0.5;
        let c = if n <= 0 || n % 2 == 1 { 0.5 } else { 0.0 };
        let wx = g.origin_x + (cx as f64 + c) * PATHING_CELL;
        let wy = g.origin_y + (cy as f64 + c) * PATHING_CELL;
        let ex = (wx - self.tx).abs() - self.hx;
        let ey = (wy - self.ty).abs() - self.hy;
        let dx = if ex > 0.0 { ex } else { 0.0 };
        let dy = if ey > 0.0 { ey } else { 0.0 };
        let r = js_round((unsafe { js_hypot(dx, dy) } - half) / PATHING_CELL);
        if r > 0.0 { r } else { 0.0 }
    }
}

#[derive(Clone, Copy)]
struct Entry {
    f: f64,
    h: f64,
    k: i32,
}

/// What a search knows of one cell. pathfind.ts keeps these as parallel arrays (`seen`,
/// `gScore`, `cameFrom`, `closed`, `openGen`, `openVal`), each stamped with the generation of
/// the search that wrote it; here they are ONE 16-byte record, so the eight neighbours of a cell
/// cost a cache line or two instead of five arrays' worth. The meaning is the same: `stamp` is
/// the generation that last wrote the record, and a record of an older search reads as empty.
#[derive(Clone, Copy)]
struct CellRec {
    g: f64,
    came: i32,
    /// generation << 4 | flags
    stamp: u32,
}
const SEEN: u32 = 1;
const CLOSED: u32 = 2;
const OPEN_KNOWN: u32 = 4;
const OPEN_YES: u32 = 8;
const FLAG_BITS: u32 = 4;
/// Generations fit above the flags; at the top the records are wiped and counting restarts.
const GEN_MAX: u32 = (1 << (32 - FLAG_BITS)) - 1;

/// One search and its working set (pathfind.ts PathScratch + PathSearch). Two of them: the
/// synchronous one every `findPath` shares, and the sliced job's own.
struct Search {
    gen: u32,
    cells: Vec<CellRec>,
    pocket: Vec<u32>,
    pocket_queue: Vec<i32>,
    heap: Vec<Entry>,

    to_x: i32,
    to_y: i32,
    start_key: i32,
    goal_key: i64,
    best_key: i32,
    best_h: f64,
    best_g: f64,
    budget: f64,
    limit: f64,
    expansions: f64,
    finished: bool,
    floor: f64,
    floor_on: bool,
    domain: i32,
    blocker: Blocker,
    ring: Ring,
}

impl Search {
    fn new() -> Search {
        Search {
            gen: 0,
            cells: Vec::new(),
            pocket: Vec::new(),
            pocket_queue: Vec::new(),
            heap: Vec::new(),
            to_x: 0,
            to_y: 0,
            start_key: 0,
            goal_key: 0,
            best_key: 0,
            best_h: 0.0,
            best_g: 0.0,
            budget: 0.0,
            limit: 0.0,
            expansions: 0.0,
            finished: true,
            floor: -1.0,
            floor_on: true,
            domain: 0,
            blocker: Blocker { mode: 0, n: 0, sx: 0, sy: 0, domain: 0, seer: -1 },
            ring: Ring { on: false, tx: 0.0, ty: 0.0, hx: 0.0, hy: 0.0, n: 0 },
        }
    }

    fn ready(&mut self, size: usize) {
        if self.cells.len() != size {
            self.cells = vec![CellRec { g: 0.0, came: 0, stamp: 0 }; size];
            self.pocket = vec![0; size];
            self.gen = 0;
        }
        self.gen += 1;
        if self.gen == GEN_MAX {
            self.cells.fill(CellRec { g: 0.0, came: 0, stamp: 0 });
            self.pocket.fill(0);
            self.gen = 1;
        }
        self.heap.clear();
    }

    /// The cell's record, emptied first if an older search wrote it.
    #[inline(always)]
    fn rec(&mut self, i: usize) -> &mut CellRec {
        let live = self.gen << FLAG_BITS;
        // SAFETY: every index comes from a cell inside the grid the records were sized for.
        let r = unsafe { self.cells.get_unchecked_mut(i) };
        if r.stamp & !0xf != live {
            r.stamp = live;
        }
        r
    }

    /// The record's flags as THIS search sees them: none, if an older search wrote it.
    #[inline(always)]
    fn flags(&self, i: usize) -> u32 {
        let r = unsafe { self.cells.get_unchecked(i) };
        if r.stamp & !0xf == self.gen << FLAG_BITS { r.stamp & 0xf } else { 0 }
    }

    #[inline(always)]
    fn closeness(&self, g: &Grid, cx: i32, cy: i32) -> f64 {
        if self.ring.on { self.ring.at(g, cx, cy) } else { octile(cx, cy, self.to_x, self.to_y) }
    }

    /// May the mover stand here — asked at most once per cell per search.
    #[inline(always)]
    fn open(&mut self, g: &Grid, x: i32, y: i32) -> bool {
        if x < 0 || y < 0 || x >= g.w || y >= g.h {
            return false;
        }
        let i = (y * g.w + x) as usize;
        let f = self.flags(i);
        if f & OPEN_KNOWN != 0 {
            return f & OPEN_YES != 0;
        }
        let ok = g.walkable(x, y, self.domain) && !self.blocker.blocked(g, x, y);
        self.rec(i).stamp |= if ok { OPEN_KNOWN | OPEN_YES } else { OPEN_KNOWN };
        ok
    }

    #[inline(always)]
    fn less(a: &Entry, b: &Entry) -> bool {
        // `|` and `&`, not `||` and `&&`: the same answer with no branch to mispredict. The order
        // a flood pops in is close to random, and the pop was 40% of a search on its branches.
        (a.f < b.f) | ((a.f == b.f) & (a.h < b.h))
    }

    fn hpush(&mut self, k: i32, gs: f64, h: f64) {
        let heap = &mut self.heap;
        let mut i = heap.len();
        let e = Entry { f: gs + h, h, k };
        heap.push(e);
        // The same climb as pathfind.ts's, with the new entry held aside and written once.
        while i > 0 {
            let p = (i - 1) >> 1;
            if Self::less(&e, &heap[p]) {
                heap[i] = heap[p];
                i = p;
            } else {
                break;
            }
        }
        heap[i] = e;
    }

    fn hpop(&mut self) -> i32 {
        let heap = &mut self.heap;
        let top = heap[0].k;
        let last = heap.pop().unwrap();
        let size = heap.len();
        if size > 0 {
            // pathfind.ts's sift: `m = i; if l < m then m = l; if r < m then m = r; swap unless
            // m is i`. Stated here as "the lesser child (the left on a tie), if it is less than
            // the one sinking" — the same choice in every case, since `less` is a total preorder:
            // when the left is less than i, m is the right only if it is less than the left; when
            // it is not, the right is taken only if less than i, and then it is less than the
            // left too. What changes is that the child is picked without a branch, and the one
            // sinking is held aside and written once (a hole), so the same cells end in the same
            // slots and every later pop comes out in the same order.
            let mut i = 0usize;
            // SAFETY: l and c are tested against `size` before they index.
            unsafe {
                loop {
                    let l = 2 * i + 1;
                    if l >= size {
                        break;
                    }
                    let r = l + 1;
                    let c = l + ((r < size) && Self::less(heap.get_unchecked(r), heap.get_unchecked(l))) as usize;
                    if !Self::less(heap.get_unchecked(c), &last) {
                        break;
                    }
                    *heap.get_unchecked_mut(i) = *heap.get_unchecked(c);
                    i = c;
                }
                *heap.get_unchecked_mut(i) = last;
            }
        }
        top
    }

    #[allow(clippy::too_many_arguments)]
    fn begin(&mut self, g: &mut Grid, fx: i32, fy: i32, tx: i32, ty: i32, budget: f64, domain: i32, blocker: Blocker, ring: Ring, floor_on: bool) {
        g.freshen(domain);
        if blocker.mode != 0 {
            g.freshen(blocker.domain);
        }
        self.ready((g.w * g.h) as usize);
        self.to_x = tx;
        self.to_y = ty;
        self.domain = domain;
        self.blocker = blocker;
        self.ring = ring;
        self.floor_on = floor_on;
        self.goal_key = ty as i64 * g.w as i64 + tx as i64;
        self.start_key = fy * g.w + fx;
        let s = self.start_key as usize;
        let r = self.rec(s);
        r.stamp |= SEEN;
        r.g = 0.0;
        r.came = -1;
        self.hpush(self.start_key, 0.0, octile(fx, fy, tx, ty));
        self.best_key = self.start_key;
        self.best_h = self.closeness(g, fx, fy);
        self.best_g = 0.0;
        self.budget = budget;
        self.limit = budget;
        self.expansions = 0.0;
        self.finished = false;
        self.floor = -1.0;
    }

    /// PathSearch.nearestStanding: how near the goal a body this size can stand.
    fn nearest_standing(&mut self, g: &Grid, near: &[i8]) -> f64 {
        let w = g.w;
        let h = g.h;
        let gen = self.gen;
        let mut i = 0;
        while i < near.len() {
            let x = self.to_x + near[i] as i32;
            let y = self.to_y + near[i + 1] as i32;
            i += 2;
            if !self.open(g, x, y) || self.pocket[(y * w + x) as usize] == gen {
                continue;
            }
            let mut queue = core::mem::take(&mut self.pocket_queue);
            queue.clear();
            queue.push(y * w + x);
            self.pocket[(y * w + x) as usize] = gen;
            let mut sealed = true;
            let mut q = 0;
            while q < queue.len() && sealed {
                let key = queue[q];
                if self.flags(key as usize) & CLOSED != 0 || queue.len() > POCKET_CELLS {
                    sealed = false;
                }
                let cx = key % w;
                let cy = key / w;
                let mut ni = 0;
                while ni < 8 && sealed {
                    let nx = cx + NEIGHBOR_DX[ni];
                    let ny = cy + NEIGHBOR_DY[ni];
                    let diagonal = ni >= 4;
                    ni += 1;
                    if nx < 0 || ny < 0 || nx >= w || ny >= h {
                        continue;
                    }
                    let n_key = ny * w + nx;
                    if n_key == self.start_key {
                        sealed = false;
                    }
                    if self.pocket[n_key as usize] == gen || !self.open(g, nx, ny) {
                        continue;
                    }
                    if diagonal && (!self.open(g, nx, cy) || !self.open(g, cx, ny)) {
                        continue;
                    }
                    self.pocket[n_key as usize] = gen;
                    queue.push(n_key);
                }
                q += 1;
            }
            self.pocket_queue = queue;
            if !sealed {
                return self.closeness(g, x, y);
            }
        }
        -1.0
    }

    /// PathSearch.run: expand up to `slice_max` more cells; true when the search is over.
    fn run(&mut self, g: &mut Grid, near: &[i8], slice_max: i32) -> bool {
        if self.finished {
            return true;
        }
        // A sliced search runs across sim steps, and a tree may have come down since its last
        // slice: pathfind.ts reads the grid as it is NOW (its clearance map rebuilds itself at
        // the next question), so this one must too.
        g.freshen(self.domain);
        if self.blocker.mode != 0 {
            g.freshen(self.blocker.domain);
        }
        let g = &*g;
        let w = g.w;
        let ring_on = self.ring.on;
        let mut sliced = 0;
        while !self.heap.is_empty() {
            if sliced >= slice_max {
                return false;
            }
            let current = self.hpop();
            let cu = current as usize;
            if self.flags(cu) & CLOSED != 0 {
                continue;
            }
            if !ring_on && current as i64 == self.goal_key {
                self.best_key = current;
                self.finished = true;
                return true;
            }
            // A popped cell was pushed by this search, so its record is this search's.
            let cg = {
                let r = self.rec(cu);
                r.stamp |= CLOSED;
                r.g
            };
            let cx = current % w;
            let cy = current / w;
            let h = self.closeness(g, cx, cy);
            if h < self.best_h || (h == self.best_h && cg < self.best_g) {
                self.best_h = h;
                self.best_g = cg;
                self.best_key = current;
            }
            if ring_on && self.limit == self.budget && h <= 0.0 {
                let extra = self.expansions + ARRIVE_EXTRA;
                self.limit = if self.budget < extra { self.budget } else { extra };
            }
            self.expansions += 1.0;
            if self.expansions > self.limit {
                break;
            }
            if self.expansions == FLOOR_AFTER && !ring_on && self.floor_on {
                self.floor = self.nearest_standing(g, near);
            }
            if self.best_h <= self.floor {
                break;
            }
            sliced += 1;
            for ni in 0..8 {
                let nx = cx + NEIGHBOR_DX[ni];
                let ny = cy + NEIGHBOR_DY[ni];
                if !self.open(g, nx, ny) {
                    continue;
                }
                if ni >= 4 && (!self.open(g, nx, cy) || !self.open(g, cx, ny)) {
                    continue;
                }
                let n_key = ny * w + nx;
                let nu = n_key as usize;
                // `open` was just asked of this cell, so its record is this search's.
                let r = unsafe { self.cells.get_unchecked_mut(nu) };
                if r.stamp & CLOSED != 0 {
                    continue;
                }
                let tentative = cg + NEIGHBOR_COST[ni];
                if r.stamp & SEEN == 0 || tentative < r.g {
                    r.stamp |= SEEN;
                    r.came = current;
                    r.g = tentative;
                    self.hpush(n_key, tentative, octile(nx, ny, self.to_x, self.to_y));
                }
            }
        }
        self.finished = true;
        true
    }

    fn arrived(&self) -> bool {
        self.best_key as i64 == self.goal_key || self.best_h <= 0.0
    }

    /// The path, start first, as x,y pairs.
    fn result(&self, w: i32, out: &mut Vec<i32>) -> i32 {
        out.clear();
        let mut k = self.best_key;
        while k >= 0 && self.flags(k as usize) & SEEN != 0 {
            out.push(k / w);
            out.push(k % w);
            k = self.cells[k as usize].came;
        }
        out.reverse(); // pushed y,x back to front: reversed, it reads x,y front to back
        (out.len() / 2) as i32
    }
}

/// pathfind.ts lineClear: does the mover's footprint clear every cell the segment crosses?
fn line_clear(g: &Grid, b: &Blocker, domain: i32, ax: i32, ay: i32, bx: i32, by: i32) -> bool {
    let open = |x: i32, y: i32| g.walkable(x, y, domain) && !b.blocked(g, x, y);
    let mut x = ax;
    let mut y = ay;
    if !open(x, y) {
        return false;
    }
    let nx = (bx - x).abs();
    let ny = (by - y).abs();
    let step_x = (bx - x).signum();
    let step_y = (by - y).signum();
    let mut ix = 0;
    let mut iy = 0;
    while ix < nx || iy < ny {
        if iy >= ny {
            x += step_x;
            ix += 1;
        } else if ix >= nx {
            y += step_y;
            iy += 1;
        } else {
            let tx = (0.5 + ix as f64) / nx as f64;
            let ty = (0.5 + iy as f64) / ny as f64;
            if (tx - ty).abs() < 1e-9 {
                if !open(x + step_x, y) || !open(x, y + step_y) {
                    return false;
                }
                x += step_x;
                y += step_y;
                ix += 1;
                iy += 1;
            } else if tx < ty {
                x += step_x;
                ix += 1;
            } else {
                y += step_y;
                iy += 1;
            }
        }
        if !open(x, y) {
            return false;
        }
    }
    true
}

struct Kernel {
    grid: Grid,
    search: [Search; 2],
    near: Vec<i8>,
    /// Paths cross here, as x,y pairs: a search's result out, a path to smooth in and back out.
    path: Vec<i32>,
}

static mut KERNEL: Option<Kernel> = None;

#[inline(always)]
fn kernel() -> &'static mut Kernel {
    #[allow(static_mut_refs)]
    unsafe {
        KERNEL.as_mut().unwrap()
    }
}

/// pathfind.ts offsetsByNearness: every offset within FLOOR_RADIUS, nearest first, ties in the
/// order they were generated (the sort is stable there and here).
fn offsets_by_nearness() -> Vec<i8> {
    let mut all: Vec<(i8, i8)> = Vec::new();
    for y in -FLOOR_RADIUS..=FLOOR_RADIUS {
        for x in -FLOOR_RADIUS..=FLOOR_RADIUS {
            if octile(x, y, 0, 0) <= FLOOR_RADIUS as f64 {
                all.push((x as i8, y as i8));
            }
        }
    }
    all.sort_by(|a, b| {
        octile(a.0 as i32, a.1 as i32, 0, 0).partial_cmp(&octile(b.0 as i32, b.1 as i32, 0, 0)).unwrap()
    });
    let mut out = Vec::with_capacity(all.len() * 2);
    for (x, y) in all {
        out.push(x);
        out.push(y);
    }
    out
}

#[no_mangle]
pub extern "C" fn init(w: i32, h: i32, origin_x: f64, origin_y: f64) {
    let size = (w * h) as usize;
    let grid = Grid {
        w,
        h,
        origin_x,
        origin_y,
        flags: vec![0; size],
        block: vec![0; size],
        res: vec![0; size],
        claims: vec![0; size],
        dirty: vec![1; 1],
        clearance: vec![Vec::new(); VIEW as usize],
            unseen: Vec::new(),
        clearance_ok: [false; 5],
    };
    #[allow(static_mut_refs)]
    unsafe {
        KERNEL = Some(Kernel { grid, search: [Search::new(), Search::new()], near: offsets_by_nearness(), path: Vec::new() });
    }
}

#[no_mangle]
pub extern "C" fn ptr_flags() -> *mut u8 {
    kernel().grid.flags.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn ptr_block() -> *mut u16 {
    kernel().grid.block.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn ptr_res() -> *mut u16 {
    kernel().grid.res.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn ptr_claims() -> *mut u16 {
    kernel().grid.claims.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn ptr_dirty() -> *mut u8 {
    kernel().grid.dirty.as_mut_ptr()
}

/// A view's clearance map, for the page to write.
#[no_mangle]
pub extern "C" fn ptr_view(domain: i32) -> *mut u8 {
    let g = &mut kernel().grid;
    let d = domain as usize;
    if g.clearance.len() <= d {
        g.clearance.resize(d + 1, Vec::new());
    }
    let size = (g.w * g.h) as usize;
    if g.clearance[d].len() != size {
        g.clearance[d] = vec![0; size];
    }
    g.clearance[d].as_mut_ptr()
}

/// A player's layer of unseen bodies, for the page to write.
#[no_mangle]
pub extern "C" fn ptr_unseen(player: i32) -> *mut u32 {
    let g = &mut kernel().grid;
    let p = player as usize;
    if g.unseen.len() <= p {
        g.unseen.resize(p + 1, Vec::new());
    }
    let size = (g.w * g.h) as usize;
    if g.unseen[p].len() != size {
        g.unseen[p] = vec![0; size];
    }
    g.unseen[p].as_mut_ptr()
}

/// The path buffer, with room for `cells` cells.
#[no_mangle]
pub extern "C" fn path_buf(cells: i32) -> *mut i32 {
    let k = kernel();
    let want = cells as usize * 2;
    if k.path.len() < want {
        k.path.resize(want, 0);
    }
    k.path.as_mut_ptr()
}

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn begin(
    ctx: i32, fx: i32, fy: i32, tx: i32, ty: i32, budget: f64, domain: i32,
    mode: i32, n: i32, sx: i32, sy: i32, bdomain: i32, seer: i32,
    ring_on: i32, rtx: f64, rty: f64, rhx: f64, rhy: f64, rn: i32, floor_on: i32,
) {
    let k = kernel();
    let blocker = Blocker { mode, n, sx, sy, domain: bdomain, seer };
    let ring = Ring { on: ring_on != 0, tx: rtx, ty: rty, hx: rhx, hy: rhy, n: rn };
    k.search[ctx as usize].begin(&mut k.grid, fx, fy, tx, ty, budget, domain, blocker, ring, floor_on != 0);
}

#[no_mangle]
pub extern "C" fn run(ctx: i32, slice_max: i32) -> i32 {
    let k = kernel();
    k.search[ctx as usize].run(&mut k.grid, &k.near, slice_max) as i32
}

#[no_mangle]
pub extern "C" fn expansions(ctx: i32) -> f64 {
    kernel().search[ctx as usize].expansions
}

#[no_mangle]
pub extern "C" fn arrived(ctx: i32) -> i32 {
    kernel().search[ctx as usize].arrived() as i32
}

/// Write the search's path into the path buffer; the number of cells.
#[no_mangle]
pub extern "C" fn result(ctx: i32) -> i32 {
    let k = kernel();
    k.search[ctx as usize].result(k.grid.w, &mut k.path)
}

/// pathfind.ts smoothPath over the first `count` cells of the path buffer, in place; the number
/// of cells kept.
#[no_mangle]
pub extern "C" fn smooth(count: i32, domain: i32, mode: i32, n: i32, sx: i32, sy: i32, bdomain: i32, seer: i32) -> i32 {
    let k = kernel();
    let count = count as usize;
    if count <= 2 {
        return count as i32;
    }
    k.grid.freshen(domain);
    if mode != 0 {
        k.grid.freshen(bdomain);
    }
    let b = Blocker { mode, n, sx, sy, domain: bdomain, seer };
    let p = &mut k.path;
    let g = &k.grid;
    let mut out = 1usize; // cell 0 stays where it is
    let mut anchor_x = p[0];
    let mut anchor_y = p[1];
    for i in 1..count - 1 {
        // Reads run ahead of writes (out <= i), so compacting in place is safe.
        let (ix, iy) = (p[i * 2], p[i * 2 + 1]);
        let (jx, jy) = (p[i * 2 + 2], p[i * 2 + 3]);
        if !line_clear(g, &b, domain, anchor_x, anchor_y, jx, jy) {
            p[out * 2] = ix;
            p[out * 2 + 1] = iy;
            out += 1;
            anchor_x = ix;
            anchor_y = iy;
        }
    }
    let (lx, ly) = (p[(count - 1) * 2], p[(count - 1) * 2 + 1]);
    p[out * 2] = lx;
    p[out * 2 + 1] = ly;
    (out + 1) as i32
}
