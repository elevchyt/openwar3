// A route is information, as a refusal is (sim-fog-build-test.cjs).
//
// Planned over the true ground, a Peasant sent across the map bent round a base its owner had never
// seen, and the bend said where the base stood; so did a group's formation, which parted round it,
// and a unit that would not set off for a spot because something unseen walled it in. So a unit's
// route is planned over what its OWNER knows (SimWorld.groundFor, sim/groundView.ts) and planned
// again when the building comes into sight, or when the unit walks into one nobody can see.
//
// Run: pnpm test sim-fog-route
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const load = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = load("sim", "world.js");
const { PathingGrid } = load("sim", "pathing.js");
const { stampFootprint } = load("sim", "destructibles.js");
const { VisionSet } = load("game", "viewpoint.js");
const { groupTargets } = load("game", "formations.js");
const { encodeGraph, decodeGraph } = load("game", "save", "graph.js");
load("game", "save", "classes.js").registerSaveClasses();

let failed = 0;
function check(what, got, want = true) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const SIZE = 256; // cells of 32: an 8192-unit field
const DT = 1 / 20;
const solidFp = (n, m = n) => ({ w: n, h: m, blocked: new Array(n * m).fill(true), buildBlocked: new Array(n * m).fill(true) });
const noAlliances = { sharesVisionWith: () => false, coAllied: () => null, get: () => false };

function field(eyesOpen = true) {
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  const eyes = new VisionSet(world, noAlliances, () => [], 0, 0, SIZE * 32, SIZE * 32);
  eyes.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  if (eyesOpen) world.knownTo = (p, u) => eyes.knows(p, u);
  const step = () => { world.tick(DT); eyes.tick(DT); };
  return { grid, world, eyes, look: () => [...eyes.rebuildAll()], step };
}
let nextId = 1;
const base = (over) => ({
  id: nextId++, owner: 0, team: 0, typeId: "hpea", x: 1024, y: 4096, facing: 0,
  hp: 220, maxHp: 220, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
  speed: 270, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
  weapon: null, weapons: [], oldWeapons: [], sight: 800, nsight: 800, baseSight: 800, sightDay: 800, sightNight: 800,
  castPoint: 0, castBackswing: 0, flying: false, mechanical: false, invulnerable: false, race: "human",
  isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
  collisionSize: 16, canFlee: true, targetedAs: "ground", deathTime: 2, name: "peasant",
  worker: null, depotGold: false, depotLumber: false, ...over,
});
const walker = (world, over = {}, built = null) => world.add(base(over), built);
/** Somebody else's building: seen from nowhere near, standing on its own stamp. */
function building(world, grid, x, y, fp, over = {}) {
  const u = walker(world, { owner: 1, team: 1, typeId: "ogre", x, y, speed: 0, hp: 1500, maxHp: 1500, radius: 72, name: "hall", sight: 100, sightDay: 100, sightNight: 100, ...over },
    { constructionLeft: 0, buildTimeTotal: 0, queue: [], rally: null });
  stampFootprint(grid, fp, x, y);
  world.setPathStamp(u.id, fp, x, y);
  return u;
}
const HALL = solidFp(16);
const route = (u) => u.path.map((p) => [Math.round(p[0]), Math.round(p[1])]);
const inside = (u, b, half) => Math.abs(u.x - b.x) < half && Math.abs(u.y - b.y) < half;
function walk(f, u, seconds, each = () => {}) {
  let t = 0;
  for (; t < seconds && u.order === "move"; t += DT) { f.step(); each(t); }
  return t;
}

console.log("a worker sent across the map past a base nobody has scouted");
{
  const empty = field();
  const free = walker(empty.world);
  empty.look();
  empty.world.issueMove(free.id, 7000, 4096);

  const f = field();
  const w = walker(f.world);
  const hall = building(f.world, f.grid, 4096, 4096, HALL);
  f.look();
  f.world.issueMove(w.id, 7000, 4096);
  check("sets off on the very route it would take over empty ground", route(w), route(free));

  const truth = field(false);
  const told = walker(truth.world);
  building(truth.world, truth.grid, 4096, 4096, HALL);
  truth.look();
  truth.world.issueMove(told.id, 7000, 4096);
  check("…which a player who knows of the base would not be given", JSON.stringify(route(told)) !== JSON.stringify(route(free)));

  const empties = walk(empty, free, 40);
  let bent = 0, entered = false;
  const took = walk(f, w, 40, () => {
    if (!bent && Math.abs(w.y - 4096) > 24) bent = w.x;
    entered ||= inside(w, hall, 250);
  });
  check("it turns aside once the hall is in sight, and not before", bent > hall.x - 1400 && bent < hall.x - 256);
  check("it never walks through it", entered, false);
  check("…and gets where it was going", [Math.round(w.x), Math.round(w.y)], [Math.round(free.x), Math.round(free.y)]);
  check("without standing about on the way", took < empties + 4);

  f.world.issueMove(w.id, 1024, 4096);
  const back = JSON.stringify(route(w));
  check("remembered, it is walked round from the first step", route(w).length > 1 && back !== JSON.stringify([[1024, 4096]]));
}

console.log("\nits owner's own units, and a creep's, know the ground as it is");
{
  const f = field();
  const own = walker(f.world, { owner: 1, team: 1 });
  const creep = walker(f.world, { owner: -1, team: -1, y: 4128 });
  building(f.world, f.grid, 4096, 4096, HALL);
  f.look();
  f.world.issueMove(own.id, 7000, 4096);
  f.world.issueMove(creep.id, 7000, 4096);
  check("the base's owner goes round it at once", route(own).length > 1);
  check("so does a creep", route(creep).length > 1);
}

console.log("\na neutral building is the lie of the land");
{
  const f = field();
  const w = walker(f.world);
  building(f.world, f.grid, 4096, 4096, HALL, { owner: -1, team: -1, typeId: "ngme" });
  f.look();
  f.world.issueMove(w.id, 7000, 4096);
  check("a shop in the dark is gone round", route(w).length > 1);
}

console.log("\na spot walled in by what is not seen");
{
  const f = field();
  const w = walker(f.world);
  for (const [x, y, fp] of [[4096, 3712, solidFp(28, 4)], [4096, 4480, solidFp(28, 4)], [3712, 4096, solidFp(4, 28)], [4480, 4096, solidFp(4, 28)]]) building(f.world, f.grid, x, y, fp);
  f.look();
  check("the order is taken", f.world.issueMove(w.id, 4096, 4096) !== false);
  const [ex, ey] = w.path[w.path.length - 1];
  check("…and its route ends on the spot itself", [Math.round(ex), Math.round(ey)], [4096, 4096]);
  walk(f, w, 30);
  check("it is stopped outside the walls it finds there", inside(w, { x: 4096, y: 4096 }, 448), false);
  check("…at the foot of them", inside(w, { x: 4096, y: 4096 }, 560));
}

console.log("\na unit that cannot see, and a wall it walks into");
{
  const f = field();
  const w = walker(f.world, { sight: 0, baseSight: 0, sightDay: 0, sightNight: 0 });
  const hall = building(f.world, f.grid, 4096, 4096, HALL);
  f.look();
  f.world.issueMove(w.id, 7000, 4096);
  let entered = false;
  const took = walk(f, w, 60, () => (entered ||= inside(w, hall, 250)));
  check("it finds its way round all the same", Math.abs(w.x - 7000) < 32);
  check("…through nothing", entered, false);
  check("…and soon", took < 32);
}

console.log("\na base founded in the dark on a route already being walked");
{
  const f = field();
  const w = walker(f.world);
  f.look();
  f.world.issueMove(w.id, 7000, 4096);
  for (let i = 0; i < 20; i++) f.step();
  const before = JSON.stringify(w.path);
  building(f.world, f.grid, 4800, 4096, HALL);
  for (let i = 0; i < 30; i++) f.step();
  check("the route does not so much as twitch", JSON.stringify(w.path), before);
}

console.log("\na group sent onto it");
{
  const f = field();
  const ids = [];
  for (let i = 0; i < 12; i++) ids.push(walker(f.world, { x: 1000 + (i % 4) * 64, y: 4000 + Math.floor(i / 4) * 64 }).id);
  const sorted = (grid) => [...groupTargets({ units: f.world.units, grid }, ids, 4096, 4096)];
  const open = sorted(f.grid);
  building(f.world, f.grid, 4096, 4096, HALL);
  f.look();
  const known = JSON.stringify([...f.world.known.entries()]);
  check("lays its formation out as on open ground", sorted(f.world.groundKnownTo(0)), open);
  check("…where the true ground would part it", JSON.stringify(sorted(f.grid)) !== JSON.stringify(open));
  check("and asking for a formation is not written into the match", JSON.stringify([...f.world.known.entries()]), known);
  f.world.units.get(ids[0]).x = 3600;
  f.look();
  check("in sight, the formation goes round it", JSON.stringify(sorted(f.world.groundKnownTo(0))) !== JSON.stringify(open));
}

console.log("\nan army that finds a base together");
{
  const f = field();
  const army = [];
  for (let i = 0; i < 40; i++) army.push(walker(f.world, { x: 1000 + (i % 5) * 72, y: 3800 + Math.floor(i / 5) * 72, radius: 31, collisionSize: 31 }));
  const hall = building(f.world, f.grid, 4096, 4096, HALL);
  f.look();
  for (const u of army) f.world.issueMove(u.id, 6600 + ((u.id % 5) * 80), 3800 + ((u.id % 8) * 80));
  let entered = false;
  for (let t = 0; t < 45; t += DT) { f.step(); entered ||= army.some((u) => inside(u, hall, 250)); }
  check("all of it gets past", army.filter((u) => u.x < 6300).length, 0);
  check("…and none of it goes through", entered, false);
}

console.log("\na game saved on the way there");
{
  // What a player knows, off the units alone: nothing here for the save to have to carry.
  const eyesOf = (world) => (p, u) => [...world.units.values()].some((o) => o.owner === p && Math.hypot(o.x - u.x, o.y - u.y) < 900);
  const made = () => { const f = field(false); f.world.knownTo = eyesOf(f.world); return f; };
  const a = made();
  const w = walker(a.world);
  building(a.world, a.grid, 4096, 4096, HALL);
  const unsaid = building(a.world, a.grid, 5600, 4096, HALL);
  a.world.issueMove(w.id, 7000, 4096);
  const run = (f, steps, out) => { for (let i = 0; i < steps; i++) { f.world.tick(DT); const u = f.world.units.get(w.id); out.push([u.x, u.y, u.routeKnow, JSON.stringify(u.path)]); } return out; };
  // …the first hall in sight and the second still to find; and over a match with views of its own.
  run(a, 200, []);
  check("the second hall is still unknown to it", a.world.knownTo(0, unsaid), false);
  const b = made();
  const other = walker(b.world);
  building(b.world, b.grid, 2400, 4096, HALL);
  b.world.issueMove(other.id, 7000, 4096);
  check("…as the match loaded over had one of its own hidden", b.world.groundViews.size, 1);
  decodeGraph(JSON.parse(JSON.stringify(encodeGraph({ world: a.world }))), { world: b.world }, {}, { lost: [], missingExternals: [] });
  const on = run(a, 400, []), loaded = run(b, 400, []);
  check("the loaded game walks the same way to the last step", JSON.stringify(loaded) === JSON.stringify(on));
  check("…all the way there", Math.abs(w.x - 7000) < 32);
}

console.log(failed ? `\n${failed} check(s) failed` : "\na route tells its owner nothing they had not seen");
process.exit(failed ? 1 : 0);
