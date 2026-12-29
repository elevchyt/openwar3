// Pathing: a search for a spot BODIES are standing on ends as soon as it is as near as anybody
// can stand, and hands back the route the full flood would have (PathFloor, src/sim/pathfind.ts).
//
// It is a claim of sameness, so that is what is tested: random ground, a random crowd round the
// goal with holes left in it, bodies one to three cells wide, and the two searches compared cell
// for cell. How much is saved is checked on the case it was built for, a crowd round a building.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { PathingGrid, PathingFlag } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { findPath, beginPath, PathScratch, PathFloor, pathExpansionsSpent, pathArrived } = require(join(REPO, ".sim-build", "src", "sim", "pathfind.js"));

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) failures++;
};
let seed = 20261229;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const W = 192, H = 192;
/** Random walls, and `bodies` bodies of `n` cells dropped round the goal, never on the start. */
function scene(n, bodies, spread, walls) {
  const flags = new Uint8Array(W * H);
  for (let i = 0; i < walls; i++) {
    const x0 = int(0, W - 1), y0 = int(0, H - 1), w = int(1, 24), h = int(1, 6);
    for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) flags[y * W + x] = PathingFlag.Unwalkable;
  }
  const from = [int(10, W - 11), int(10, H - 11)], to = [int(30, W - 31), int(30, H - 31)];
  const held = new Uint8Array(W * H);
  const drop = (cx, cy) => {
    for (let y = cy; y < cy + n; y++) for (let x = cx; x < cx + n; x++) if (x >= 0 && y >= 0 && x < W && y < H) held[y * W + x] = 1;
  };
  for (let i = 0; i < bodies; i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * spread;
    drop(Math.round(to[0] + Math.cos(a) * r), Math.round(to[1] + Math.sin(a) * r));
  }
  // The clearance test the sim hands a search: the mover's own n x n block fits here.
  const blocked = (cx, cy) => {
    for (let y = cy; y < cy + n; y++) for (let x = cx; x < cx + n; x++) if (x >= W || y >= H || held[y * W + x] || flags[y * W + x] & PathingFlag.Unwalkable) return true;
    return false;
  };
  return { grid: new PathingGrid({ width: W, height: H, flags }, [0, 0]), from, to, blocked };
}
const search = (s, budget, on) => {
  PathFloor.enabled = on;
  const cells = findPath(s.grid, s.from, s.to, s.blocked, budget);
  return { cells: JSON.stringify(cells), spent: pathExpansionsSpent(), arrived: pathArrived() };
};

console.log("the route is the one the full search would have come back with");
{
  let same = 0, short = 0, more = 0, full = 0, cut = 0, slices = 0;
  const N = 1500;
  for (let i = 0; i < N; i++) {
    const s = scene(int(1, 3), int(0, 160), int(3, 22), int(0, 40));
    const budget = [700, 2048, 8192][i % 3];
    const a = search(s, budget, false), b = search(s, budget, true);
    if (a.cells === b.cells && a.arrived === b.arrived) same++;
    if (!a.arrived) short++;
    if (b.spent > a.spent) more++;
    full += a.spent;
    cut += b.spent;
    // …and cut into slices it is that answer again.
    const job = beginPath(new PathScratch(), s.grid, s.from, s.to, s.blocked, budget);
    if (!job) { slices++; continue; }
    while (!job.run(97));
    if (JSON.stringify(job.result()) === b.cells) slices++;
  }
  PathFloor.enabled = true;
  check(`${same} of ${N} routes identical (${short} of them to a goal nobody could reach)`, same === N && short > N / 4);
  check("no search visits more cells for it", more === 0);
  check("a sliced search gives the same route", slices === N);
  console.log(`        ${full} cells visited by the full searches, ${cut} by these`);
}

console.log("a wave sent at a building with a crowd already round it");
{
  // A 4 x 4 hall, bodies two cells wide packed round it, and the next one arriving.
  const flags = new Uint8Array(W * H);
  for (let y = 94; y < 98; y++) for (let x = 94; x < 98; x++) flags[y * W + x] = PathingFlag.Unwalkable;
  const held = new Uint8Array(W * H);
  for (let y = 84; y < 108; y += 2) for (let x = 84; x < 108; x += 2) if (Math.hypot(x - 95, y - 95) < 11) for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) held[(y + j) * W + x + i] = 1;
  const blocked = (cx, cy) => {
    for (let y = cy; y < cy + 2; y++) for (let x = cx; x < cx + 2; x++) if (held[y * W + x] || flags[y * W + x] & PathingFlag.Unwalkable) return true;
    return false;
  };
  const s = { grid: new PathingGrid({ width: W, height: H, flags }, [0, 0]), from: [150, 60], to: [96, 98], blocked };
  const a = search(s, 8192, false), b = search(s, 8192, true);
  check(`${b.spent} cells visited where the whole budget went before (${a.spent})`, a.spent > 8000 && b.spent < a.spent / 3);
  check("…for the same route", a.cells === b.cells);
}

console.log("an attack-move given to a unit already in a fight plans no road");
{
  const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
  const weapon = { enabled: true, targets: ["ground"], acquire: 600, range: 90, baseRange: 90, rangeBuffer: 250, dice: 1, baseDice: 1, sides: 1, base: 1, damage: 1, baseDamage: 1, cooldown: 1.3, baseCooldown: 1.3, damagePoint: 0.4, backswing: 0.4, attackType: "normal", weaponType: "normal", projectile: null, projectileSpeed: 0, projectileArc: 0, splash: null, upgrades: 0 };
  const w = new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 1);
  const add = (id, team, x, y, armed = true) => w.add({ id, owner: team, team, typeId: "hfoo", x, y, facing: 0, hp: 5000, maxHp: 5000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0, speed: armed ? 270 : 0, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", weapons: armed ? [{ ...weapon }] : [], flying: false, isBuilding: false, sight: 1400, nightSight: 1400 });
  add(1, 1, 3000, 3000);
  const ids = [];
  for (let i = 0; i < 24; i++) { add(10 + i, 0, 2500 + (i % 6) * 40, 2900 + Math.floor(i / 6) * 40); ids.push(10 + i); }
  for (const id of ids) w.issueAttackMove(id, 3000, 3000);
  for (let s = 0; s < 80; s++) w.tick(1 / 20);
  const busy = ids.filter((id) => w.units.get(id).targetId === 1);
  let plans = 0;
  const own = w.pathTo;
  w.pathTo = function (...a) { plans++; return own.apply(this, a); };
  for (const id of busy) w.issueAttackMove(id, 3000, 3000);
  check(`${busy.length} fighting units told again: ${plans} roads planned`, busy.length >= 20 && plans === 0);
  w.tick(1 / 20);
  check("…and they are at it again a step later", busy.filter((id) => w.units.get(id).targetId === 1).length === busy.length);
  // …with nobody left to fight, the same order is a walk, wherever it is to.
  w.units.get(1).hp = 0;
  w.units.delete(1);
  for (const id of ids) w.issueAttackMove(id, 1200, 1200);
  for (let s = 0; s < 20 * 26; s++) w.tick(1 / 20);
  const far = Math.max(...ids.map((id) => Math.hypot(w.units.get(id).x - 1200, w.units.get(id).y - 1200)));
  check(`sent elsewhere with nobody to fight, they all go (the last is ${Math.round(far)} away)`, far < 400);
}

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
