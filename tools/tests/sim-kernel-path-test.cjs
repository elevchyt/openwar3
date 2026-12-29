// The sim kernel (crates/sim-kernel, Rust → WebAssembly; src/sim/kernel.ts, issue #499) against
// the TypeScript pathfinder it is a port of (src/sim/pathfind.ts).
//
// It is a claim of SAMENESS — a replay, a save and a LAN match need the same route whichever of
// the two ran the search — so that is what is tested: random ground, stamps and bodies, every
// domain, every kind of blocker, approaches, named and unnamed budgets, whole and sliced, the
// grid changing between searches and between slices, and the two compared cell for cell along
// with what they spent and whether they arrived. Then a fight in the real SimWorld, both ways.
//
// `--bench` prints what each costs instead (ms per 1000 expansions); not a pass/fail number.
//
// Run: pnpm test sim-kernel-path
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = join(REPO, ".sim-build", "src", "sim");
const { PathingGrid, PathingFlag } = require(join(B, "pathing.js"));
const pathfind = require(join(B, "pathfind.js"));
const { findPath, beginPath, smoothPath, PathScratch, PathFloor, pathExpansionsSpent, pathArrived, pathGoal } = pathfind;
const { SimKernel } = require(join(B, "kernel.js"));
const { SimWorld } = require(join(B, "world.js"));

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) failures++;
};
let seed = 20261230;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (xs) => xs[int(0, xs.length - 1)];
const DOMAINS = ["ground", "ground", "ground", "water", "amphibious", "air", "ghost"];

/** Random terrain: walls, water, a border nothing flies over. */
function terrain(W, H) {
  const flags = new Uint8Array(W * H);
  const rect = (flag, count, maxW, maxH) => {
    for (let i = 0; i < count; i++) {
      const x0 = int(0, W - 1), y0 = int(0, H - 1), w = int(1, maxW), h = int(1, maxH);
      for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) flags[y * W + x] |= flag;
    }
  };
  rect(PathingFlag.NoWater, int(0, 6), 60, 60); // land a boat cannot cross
  rect(PathingFlag.Unwalkable, int(4, 40), 24, 6); // walls, and (where NoWater is clear) deep water
  rect(PathingFlag.Unwalkable | PathingFlag.NoWater, int(0, 10), 10, 10); // cliffs
  if (rnd() < 0.5) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) flags[y * W + x] |= PathingFlag.Unflyable;
  return flags;
}

/** One change to the grid of the kind a match makes between two searches. */
function mutate(g, W, H, held) {
  const r = rnd();
  if (r < 0.35) {
    const b = { x: int(-1, W - 1), y: int(-1, H - 1), n: int(1, 4), claim: rnd() < 0.4 };
    if (b.claim) g.claim(b.x, b.y, b.n); else g.reserve(b.x, b.y, b.n);
    held.push(b);
  } else if (r < 0.6 && held.length) {
    const b = held.splice(int(0, held.length - 1), 1)[0];
    if (b.claim) g.unclaim(b.x, b.y, b.n); else g.release(b.x, b.y, b.n);
  } else if (r < 0.8) {
    const x0 = int(0, W - 1), y0 = int(0, H - 1), n = int(1, 4);
    const on = rnd() < 0.6;
    for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) on ? g.block(x, y) : g.unblock(x, y);
  } else {
    g.setTerrainFlag(int(0, W - 1), int(0, H - 1), pick([PathingFlag.Unwalkable, PathingFlag.NoWater, PathingFlag.Unflyable]), rnd() < 0.5);
  }
}

/** SimWorld.clearanceBlocker, restated: the closure and the same rule as data. */
function blocker(g, n, start, mode, domain) {
  if (mode === 0) return undefined;
  const [sx, sy] = start;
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

/** SimWorld.approachRing, restated. */
function ringOf(g, n, tx, ty, hx, hy) {
  const half = (n || 1) * 32 * 0.5;
  const fn = (cx, cy) => {
    const [wx, wy] = g.footprintCenter(cx, cy, n);
    const dx = Math.max(0, Math.abs(wx - tx) - hx);
    const dy = Math.max(0, Math.abs(wy - ty) - hy);
    return Math.max(0, Math.round((Math.hypot(dx, dy) - half) / 32));
  };
  fn.box = { tx, ty, hx, hy, n };
  return fn;
}

const both = (fn) => {
  SimKernel.enabled = false;
  const ts = fn();
  SimKernel.enabled = true;
  const wasm = fn();
  return [ts, wasm];
};

function fuzz(rounds) {
  let searches = 0, sliced = 0, differed = 0, arrivedN = 0, approaches = 0, first = "";
  const scratch = new PathScratch();
  for (let round = 0; round < rounds; round++) {
    const W = int(48, 150), H = int(48, 150);
    const origin = [-(W * 16) + int(-3, 3) * 32, -(H * 16)];
    const g = new PathingGrid({ width: W, height: H, flags: terrain(W, H) }, origin);
    const held = [];
    for (let i = int(0, 120); i > 0; i--) mutate(g, W, H, held);
    for (let q = 0; q < 30; q++) {
      for (let i = int(0, 3); i > 0; i--) mutate(g, W, H, held);
      const n = pick([0, 1, 1, 2, 2, 2, 3, 4]);
      const domain = pick(DOMAINS);
      const start = [int(0, W - 1), int(0, H - 1)];
      const goal = rnd() < 0.2 ? [start[0] + int(-12, 12), start[1] + int(-12, 12)] : [int(-4, W + 3), int(-4, H + 3)];
      const mode = n <= 0 || domain === "air" ? 0 : pick([0, 1, 2, 2, 3, 3]);
      const blocked = blocker(g, n, start, mode, domain);
      const approach = rnd() < 0.25;
      const [gwx, gwy] = g.cellToWorld(goal[0], goal[1]);
      const ring = approach ? ringOf(g, n, gwx + int(-20, 20), gwy + int(-20, 20), int(0, 5) * 32 + pick([0, 16, 7.5]), int(0, 5) * 32) : undefined;
      const budget = pick([undefined, undefined, 64, 700, 2048, 8192]);
      PathFloor.enabled = rnd() < 0.85;
      const [a, b] = both(() => {
        const cells = findPath(g, start, goal, blocked, budget, domain, ring, n);
        const smooth = cells ? smoothPath(g, cells, blocked, domain) : null;
        return JSON.stringify({ cells, smooth, spent: pathExpansionsSpent(), arrived: pathArrived(), goal: pathGoal() });
      });
      searches++;
      if (approach) approaches++;
      if (pathArrived()) arrivedN++;
      if (a !== b) { differed++; first ||= `findPath round ${round} q ${q}: n ${n} ${domain} mode ${mode} approach ${approach} budget ${budget}`; }
      // …and sliced, the two side by side on one grid that changes under them between slices.
      if (q % 5 === 0) {
        SimKernel.enabled = false;
        const ts = beginPath(scratch, g, start, goal, blocked, budget, domain, ring, n);
        SimKernel.enabled = true;
        const wasm = beginPath(scratch, g, start, goal, blocked, budget, domain, ring, n);
        if (!ts !== !wasm) { differed++; first ||= `beginPath round ${round} q ${q}`; }
        if (ts && wasm) {
          sliced++;
          for (let guard = 0; guard < 100000; guard++) {
            const slice = int(1, 400);
            const da = ts.run(slice), db = wasm.run(slice);
            if (da !== db || ts.expansions !== wasm.expansions) { differed++; first ||= `slice round ${round} q ${q}: ${da}/${db} ${ts.expansions}/${wasm.expansions}`; break; }
            if (da) break;
            if (rnd() < 0.5) mutate(g, W, H, held);
          }
          if (JSON.stringify([ts.result(), ts.arrived()]) !== JSON.stringify([wasm.result(), wasm.arrived()])) { differed++; first ||= `sliced result round ${round} q ${q}: n ${n} ${domain} mode ${mode} approach ${approach}`; }
        }
      }
    }
  }
  PathFloor.enabled = true;
  return { searches, sliced, differed, arrivedN, approaches, first };
}

// --- a fight in the real world, both ways ---------------------------------------------------
const WEAPON = (over = {}) => ({
  enabled: true, targets: ["ground", "air", "structure"], acquire: 600, range: 90, baseRange: 90, rangeBuffer: 250,
  dice: 1, baseDice: 1, sides: 6, base: 12, damage: 12, baseDamage: 12, cooldown: 1.35, baseCooldown: 1.35,
  rangeMotionBuffer: 250, damagePoint: 0.5, baseDamagePoint: 0.5, backswing: 0.5, baseBackswing: 0.5,
  baseSpillDist: 0, baseSpillRadius: 0, attackType: "normal", ranged: false,
  projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0,
  spillDist: 0, spillRadius: 0, damageLoss: 0, ...over,
});
function spawn(w, id, owner, x, y, ranged) {
  const weapon = WEAPON(ranged ? { range: 500, baseRange: 500, ranged: true, attackType: "pierce", damage: 16, baseDamage: 16, projectile: "x" } : {});
  return w.add({
    id, owner, team: owner, typeId: ranged ? "hrif" : "hfoo", x, y, facing: 0,
    hp: ranged ? 505 : 420, maxHp: ranged ? 505 : 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: ranged ? 16 : 31, scale: 1, armor: 2, armorType: ranged ? "medium" : "large", defUp: 0,
    weapon, weapons: [weapon], oldWeapons: [weapon],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0, flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
    collisionSize: ranged ? 16 : 31, canFlee: true, targetedAs: "ground", deathTime: 2, name: ranged ? "rifleman" : "footman",
    worker: null, depotGold: false, depotLumber: false,
  });
}
/** Two armies sent at each other across ground with tree clumps; every unit's end state, and the wall time. */
function fight(perSide, seconds, fightSeed) {
  let s = fightSeed >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const W = 256, H = 256;
  const flags = new Uint8Array(W * H);
  for (let k = 0; k < 40; k++) {
    const cx = 24 + Math.floor(r() * (W - 48)), cy = 24 + Math.floor(r() * (H - 48)), rad = 3 + Math.floor(r() * 5);
    for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) flags[y * W + x] = PathingFlag.Unwalkable;
  }
  const g = new PathingGrid({ width: W, height: H, flags }, [0, 0]);
  const w = new SimWorld(g, 1);
  let id = 1;
  const mid = W * 16;
  for (const [owner, cx] of [[0, mid - 1400], [1, mid + 1400]]) {
    for (let made = 0; made < perSide; ) {
      const x = cx + (r() - 0.5) * 1100, y = mid + (r() - 0.5) * 1700;
      const [cxl, cyl] = g.worldToCell(x, y);
      if (!g.walkable(cxl, cyl)) continue;
      spawn(w, id++, owner, x, y, made++ % 3 === 2);
    }
  }
  for (const u of w.units.values()) w.issueAttackMove(u.id, u.owner === 0 ? mid + 1400 : mid - 1400, mid);
  const t0 = process.hrtime.bigint();
  for (let step = 0; step < seconds * 20; step++) w.tick(1 / 20);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ms, state: JSON.stringify([...w.units.values()].map((u) => [u.id, u.x, u.y, u.hp, u.facing, u.order])) };
}

if (process.argv.includes("--bench")) {
  // What a search costs, each way: a crowd round the goal, so most of them flood their budget.
  const W = 384, H = 384;
  const g = new PathingGrid({ width: W, height: H, flags: terrain(W, H) }, [0, 0]);
  for (let i = 0; i < 1500; i++) g.reserve(int(120, 260), int(120, 260), 2);
  const jobs = [];
  for (let i = 0; i < 600; i++) jobs.push([[int(8, W - 9), int(8, H - 9)], [int(120, 260), int(120, 260)]]);
  for (const on of [false, true, false, true]) {
    SimKernel.enabled = on;
    let spent = 0;
    const t0 = process.hrtime.bigint();
    for (const [start, goal] of jobs) {
      const cells = findPath(g, start, goal, blocker(g, 2, start, 2, "ground"), 8192, "ground", undefined, 2);
      spent += pathExpansionsSpent();
      if (cells) smoothPath(g, cells, blocker(g, 2, start, 2, "ground"), "ground");
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(`${on ? "kernel    " : "typescript"}  ${jobs.length} searches, ${spent} expansions, ${ms.toFixed(0)} ms, ${((ms * 1000) / spent).toFixed(3)} ms per 1000 expansions`);
  }
  for (const on of [false, true, false, true]) {
    SimKernel.enabled = on;
    console.log(`${on ? "kernel    " : "typescript"}  400-unit fight, 30 s: ${fight(200, 30, 0x51ed).ms.toFixed(0)} ms of sim`);
  }
  process.exit(0);
}

SimKernel.verify = true; // every search first proves the kernel's copy of the grid is the grid
SimKernel.enabled = true;
check("the kernel loads on this machine", new PathingGrid({ width: 8, height: 8, flags: new Uint8Array(64) }, [0, 0]).kernelNow() !== null);

const f = fuzz(150);
console.log(`  ${f.searches} searches (${f.approaches} approaches, ${f.arrivedN} arrived), ${f.sliced} of them also sliced`);
check(`every search: same cells, same smoothed route, same expansions, same arrival${f.first ? ` — first difference: ${f.first}` : ""}`, f.differed === 0);
check("the fuzz reached searches that arrive, searches that do not, and approaches", f.arrivedN > 500 && f.searches - f.arrivedN > 500 && f.approaches > 500);

for (const fightSeed of [0x51ed, 0xbeef]) {
  const [ts, wasm] = both(() => fight(60, 20, fightSeed).state);
  check(`a 120-unit fight ends in the same state both ways (seed ${fightSeed.toString(16)})`, ts === wasm);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nsim kernel: the WebAssembly pathfinder answers as the TypeScript one does");
