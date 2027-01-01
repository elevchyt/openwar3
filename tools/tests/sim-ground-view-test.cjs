// The ground as one player knows it (src/sim/groundView.ts): the pathing grid less the buildings and
// the bodies hidden from them, and with what came down out of their sight still standing, which is
// what their units' routes are planned on.
//
// A view is the true grid's answers PATCHED, and the grid as they think it is is easy to make
// outright: a second grid that never had those buildings on it, or that still does. So that is the
// test. Random ground,
// bodies, other stamps and hidden buildings (overlapping each other and the trees), everything
// changing between questions, and the view has to answer as the second grid does: every cell, every
// footprint, the regions, and the routes themselves, through the TypeScript pathfinder and through
// the sim kernel, whole and sliced. (One thing is let off: a remembered wall may leave two regions
// called one that it would have parted, so there a region need only never be split.)
//
// Run: pnpm test sim-ground-view
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = join(REPO, ".sim-build", "src", "sim");
const { PathingGrid, PathingFlag } = require(join(B, "pathing.js"));
const { GroundView } = require(join(B, "groundView.js"));
const { stampFootprint, unstampFootprint } = require(join(B, "destructibles.js"));
const { findPath, beginPath, smoothPath, PathScratch, pathExpansionsSpent, pathArrived } = require(join(B, "pathfind.js"));
const { SimKernel } = require(join(B, "kernel.js"));

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) failures++;
};
let seed = 20270101;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[int(0, xs.length - 1)];
const DOMAINS = ["ground", "ground", "ground", "water", "amphibious", "air", "ghost"];

function terrain(W, H) {
  const flags = new Uint8Array(W * H);
  const rect = (flag, count, maxW, maxH) => {
    for (let i = 0; i < count; i++) {
      const x0 = int(0, W - 1), y0 = int(0, H - 1), w = int(1, maxW), h = int(1, maxH);
      for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) flags[y * W + x] |= flag;
    }
  };
  rect(PathingFlag.NoWater, int(0, 5), 50, 50);
  rect(PathingFlag.Unwalkable, int(4, 30), 24, 5);
  return flags;
}
const footprint = () => {
  const w = pick([2, 4, 4, 8, 8, 12]), h = pick([2, 4, 8, 8]);
  const blocked = Array.from({ length: w * h }, () => rnd() < 0.9);
  return { w, h, blocked, buildBlocked: blocked.map(() => true) };
};

/** SimWorld.clearanceBlocker, restated on whichever ground is asked. */
function blocker(g, n, [sx, sy], mode, domain) {
  if (mode === 0) return undefined;
  const half = n >> 1;
  const ownX0 = sx - half, ownY0 = sy - half;
  const wall = (cx, cy) => {
    if (g.footprintClear(cx, cy, n, domain)) return false;
    if (Math.abs(cx - sx) >= n || Math.abs(cy - sy) >= n) return true;
    for (let y = cy - half; y < cy - half + n; y++)
      for (let x = cx - half; x < cx - half + n; x++)
        if (!g.walkable(x, y, domain) && !(x >= ownX0 && x < ownX0 + n && y >= ownY0 && y < ownY0 + n)) return true;
    return false;
  };
  const fn = mode === 1 ? wall : (cx, cy) => wall(cx, cy) || g.footprintHeldOutside(cx - half, cy - half, n, ownX0, ownY0, mode === 3);
  fn.spec = { mode, n, sx, sy, domain };
  return fn;
}

/** Same partition into regions? The ids may differ; who shares one may not. */
function sameRegions(a, b, W, H, domain, n, coarser = false) {
  const ab = new Map(), ba = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = a.regionAt(x, y, domain, n), q = b.regionAt(x, y, domain, n);
    if (p < 0 !== q < 0) return `region at ${x},${y}: ${p} against ${q}`;
    if (p < 0) continue;
    if ((!coarser && (ab.get(p) ?? q) !== q) || (ba.get(q) ?? p) !== p) return `regions differ at ${x},${y}`;
    if (!coarser && !ab.has(p) && a.regionSize(x, y, domain, n) !== b.regionSize(x, y, domain, n)) return `region size at ${x},${y}`;
    ab.set(p, q);
    ba.set(q, p);
  }
  return "";
}

SimKernel.verify = true;
const first = { cells: "", regions: "", routes: "", sliced: "" };
let searches = 0, through = 0, sliced = 0, opened = 0, shut = 0, unseen = 0;
const scratch = new PathScratch();
for (let round = 0; round < 60; round++) {
  const W = int(40, 110), H = int(40, 110);
  const flags = terrain(W, H);
  const origin = [-(W * 16) + 32 * int(-2, 2), -(H * 16)];
  const truth = new PathingGrid({ width: W, height: H, flags: flags.slice() }, origin);
  const plain = new PathingGrid({ width: W, height: H, flags: flags.slice() }, origin); // never had the hidden ones
  const views = [new GroundView(truth, 0), new GroundView(truth, int(1, 23))];
  const view = views[1];
  let hidden = [];
  let gone = [];
  const open = []; // stamps and bodies on both
  const spot = () => truth.cellToWorld(int(0, W - 1), int(0, H - 1));
  const change = () => {
    const r = rnd();
    if (r < 0.06) {
      // A body only the truth has: standing, or walking.
      const x = int(0, W - 1), y = int(0, H - 1), n = int(1, 4), claim = rnd() < 0.4;
      claim ? truth.claim(x, y, n) : truth.reserve(x, y, n);
      view.body(x, y, n, claim, 1);
      unseen++;
      open.push((g) => {
        if (g !== truth) return;
        claim ? g.unclaim(x, y, n) : g.release(x, y, n);
        view.body(x, y, n, claim, -1);
      });
    } else if (r < 0.3) {
      const [x, y] = spot();
      const s = { fp: footprint(), x, y };
      stampFootprint(truth, s.fp, x, y);
      hidden = [...hidden, s];
      view.hide(hidden, gone);
    } else if (r < 0.42 && hidden.length) {
      const s = pick(hidden); // seen at last: the other grid learns of it, or it falls and neither has it
      hidden = hidden.filter((o) => o !== s);
      if (rnd() < 0.5) unstampFootprint(truth, s.fp, s.x, s.y);
      else { stampFootprint(plain, s.fp, s.x, s.y); open.push((g) => unstampFootprint(g, s.fp, s.x, s.y)); }
      view.hide(hidden, gone);
    } else if (r < 0.5 && round % 2) {
      // Something comes down that only the truth hears of, or is seen to have gone.
      if (gone.length && rnd() < 0.4) {
        const s = pick(gone);
        gone = gone.filter((o) => o !== s);
        unstampFootprint(plain, s.fp, s.x, s.y);
      } else {
        const [x, y] = spot();
        const s = { fp: footprint(), x, y };
        stampFootprint(plain, s.fp, x, y);
        gone = [...gone, s];
      }
      view.hide(hidden, gone);
    } else if (r < 0.6) {
      const [x, y] = spot();
      const fp = footprint();
      for (const g of [truth, plain]) stampFootprint(g, fp, x, y);
      open.push((g) => unstampFootprint(g, fp, x, y));
    } else if (r < 0.75) {
      const x = int(0, W - 1), y = int(0, H - 1), n = int(1, 4), claim = rnd() < 0.4;
      for (const g of [truth, plain]) claim ? g.claim(x, y, n) : g.reserve(x, y, n);
      open.push((g) => (claim ? g.unclaim(x, y, n) : g.release(x, y, n)));
    } else if (r < 0.9 && open.length) {
      const undo = open.splice(int(0, open.length - 1), 1)[0];
      for (const g of [truth, plain]) undo(g);
    } else {
      const at = [int(0, W - 1), int(0, H - 1), pick([PathingFlag.Unwalkable, PathingFlag.NoWater]), rnd() < 0.5];
      for (const g of [truth, plain]) g.setTerrainFlag(...at);
    }
  };
  for (let i = 0; i < 30; i++) change();
  for (let q = 0; q < 25; q++) {
    for (let i = int(0, 2); i > 0; i--) change();
    const domain = pick(DOMAINS);
    const n = pick([1, 1, 2, 2, 3, 4]);
    if (q % 5 === 0) {
      for (let y = -1; y <= H; y++) for (let x = -1; x <= W; x++) {
        if (view.walkable(x, y, domain) !== plain.walkable(x, y, domain)) first.cells ||= `round ${round} ${domain} walkable ${x},${y}`;
        if (view.footprintClear(x, y, n, domain) !== plain.footprintClear(x, y, n, domain)) first.cells ||= `round ${round} ${domain} footprint ${n} at ${x},${y}`;
        if (view.walkable(x, y, domain) && !truth.walkable(x, y, domain)) opened++;
        if (!view.walkable(x, y, domain) && truth.walkable(x, y, domain)) shut++;
      }
      const d = sameRegions(view, plain, W, H, domain, n, gone.length > 0);
      if (d) first.regions ||= `round ${round} ${domain}/${n}: ${d}`;
    }
    const start = [int(0, W - 1), int(0, H - 1)], goal = [int(-2, W + 1), int(-2, H + 1)];
    const mode = domain === "air" ? 0 : int(0, 3);
    const budget = pick([undefined, undefined, 300, 4096]);
    const route = (g, on) => {
      SimKernel.enabled = on;
      const blocked = blocker(g, n, start, mode, domain);
      const cells = findPath(g, start, goal, blocked, budget, domain, undefined, n);
      const spent = pathExpansionsSpent(), arrived = pathArrived();
      return JSON.stringify([cells, cells && smoothPath(g, cells, blocked, domain), spent, arrived]);
    };
    // Where the regions are not the other grid's, its routes are no yardstick: the two pathfinders
    // are held to each other instead.
    const parted = gone.length > 0 && !!sameRegions(view, plain, W, H, domain, n);
    const want = route(parted ? view : plain, true);
    searches++;
    if (route(truth, true) !== want) through++;
    for (const on of [false, true]) if (route(view, on) !== want) first.routes ||= `round ${round} q ${q} ${on ? "kernel" : "typescript"}: ${domain}/${n} mode ${mode}`;
    // Another player's view between two searches must not be read for this one's.
    views[0].hide(hidden.slice(0, hidden.length >> 1));
    route(views[0], true);
    if (q % 4) continue;
    const handles = [[gone.length ? view : plain, false], [view, false], [view, true]].map(([g, on]) => {
      SimKernel.enabled = on;
      return beginPath(on ? scratch : new PathScratch(), g, start, goal, blocker(g, n, start, mode, domain), budget, domain, undefined, n);
    });
    if (handles.some((h) => !h)) { if (handles.some((h) => h)) first.sliced ||= `round ${round} q ${q}: one began`; continue; }
    sliced++;
    for (let guard = 0; guard < 100000; guard++) {
      const slice = int(1, 300);
      const done = handles.map((h) => h.run(slice));
      if (new Set(done).size > 1) { first.sliced ||= `round ${round} q ${q}: ${done}`; break; }
      if (done[0]) break;
      if (rnd() < 0.5) change();
    }
    if (new Set(handles.map((h) => JSON.stringify([h.result(), h.arrived()]))).size > 1) first.sliced ||= `round ${round} q ${q}: results`;
  }
}
const said = (what, why) => check(why ? `${what} — first difference: ${why}` : what, !why);
console.log(`  ${searches} searches, ${through} of which the true grid answers otherwise, ${sliced} sliced; ${opened} cells opened, ${shut} shut, ${unseen} bodies unseen`);
said("every cell and every footprint is as on the ground without them", first.cells);
said("…and so is what joins up with what", first.regions);
said("a route over the view is the route over that ground, in TypeScript and in the kernel", first.routes);
said("…and a sliced one, with the ground changing between slices", first.sliced);
check("what is hidden was in the way often enough to mean it", through > searches / 10 && opened > 1000 && shut > 1000 && unseen > 100);

process.exit(failures ? 1 : 0);
