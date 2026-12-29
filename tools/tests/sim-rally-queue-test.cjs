// A building's rally ROUTE: the flag a click plants, the flags shift-clicks plant behind it, and
// where what the building makes goes (SimWorld.setRally, rallyAim, sendToRally).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, rallyLegs } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const CELL = 32;
const DT = 1 / 20;
const HALL = [2560, 2560];
const FARM = [3584, 2560];
const MINE = [2560, 3840];

const row = (over) => ({
  owner: 0, team: 0, facing: 0, hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0, speed: 270, turnRate: 0.6,
  radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [], sight: 800, nsight: 800,
  baseSight: 800, sightDay: 800, sightNight: 800, flying: false, mechanical: false, invulnerable: false, race: "human", isBuilding: false,
  foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot", collisionSize: 16, canFlee: false,
  targetedAs: "ground", deathTime: 2, castPoint: 0, castBackswing: 0, worker: null, depotGold: false, depotLumber: false, ...over,
});
const built = (x, y) => ({ constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "none", rallyTargetId: 0, producesUnits: true });

function setup() {
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  world.initStash(0, 1000, 1000);
  for (const [id, [x, y], typeId] of [[100, HALL, "htow"], [101, FARM, "hhou"]]) {
    for (let j = -4; j < 4; j++) for (let i = -4; i < 4; i++) grid.block(Math.round(x / CELL) + i, Math.round(y / CELL) + j);
    world.add(row({ id, typeId, x, y, speed: 0, radius: 128, isBuilding: true, armorType: "fort", targetedAs: "structure", name: typeId, depotGold: true, depotLumber: true }), built(x, y));
  }
  for (let j = -4; j < 4; j++) for (let i = -4; i < 4; i++) grid.block(Math.round(MINE[0] / CELL) + i, Math.round(MINE[1] / CELL) + j);
  const mine = world.addMine(MINE[0], MINE[1], 12500, 128);
  const born = (id = 1, over = {}) => { world.add(row({ id, typeId: "hfoo", x: HALL[0] + 200, y: HALL[1] - 200, name: "Footman", ...over })); return world.units.get(id); };
  const run = (secs, each) => { for (let t = 0; t < secs; t += DT) { world.tick(DT); each?.(); } };
  return { world, mine, born, run, hall: world.units.get(100) };
}
const WORKER = { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 };
const near = (u, [x, y], r) => Math.hypot(u.x - x, u.y - y) <= r;

console.log("planting flags");
{
  const { world, hall } = setup();
  const kinds = () => rallyLegs(hall.building).map((l) => [l.kind, l.x]);
  check("a building starts with none", kinds(), []);
  world.setRally(100, 3000, 2000, "point", 0, true);
  check("shift with no flag up plants the first", kinds(), [["point", 3000]]);
  world.setRally(100, 3200, 2000, "point", 0, true);
  world.setRally(100, FARM[0], FARM[1], "unit", 101, true);
  check("each shift-click is one more, in order", kinds(), [["point", 3000], ["point", 3200], ["unit", FARM[0]]]);
  const held = hall.building.rallyNext;
  world.setRally(100, 3400, 2000, "point", 0, true);
  check("a route already handed out is not written into", held.length, 2);
  world.setRally(100, 1000, 1000);
  check("a plain click starts the route again", kinds(), [["point", 1000]]);
  for (let i = 0; i < 60; i++) world.setRally(100, 1000 + i, 0, "point", 0, true);
  check("a route is no longer than an order queue, and says so when full", [kinds().length, world.setRally(100, 1, 1, "point", 0, true)], [36, false]);
}

console.log("the way out of the building is the first flag's");
{
  const { world, hall, born } = setup();
  check("no flag: the building itself", world.rallyAim(hall.building, 100), HALL);
  const hero = born(7, { x: 1000, y: 4000 });
  world.setRally(100, 500, 500, "unit", 7);
  world.setRally(100, 4500, 500, "point", 0, true);
  check("a flag on a unit is where the unit is now", world.rallyAim(hall.building, 100), [hero.x, hero.y]);
  world.setRally(100, HALL[0], HALL[1], "unit", 100);
  check("a flag on the building itself is no direction", world.rallyAim(hall.building, 100), HALL);
}

console.log("walking the route");
{
  const { world, hall, born, run } = setup();
  world.setRally(100, 3200, 1600);
  world.setRally(100, 3200, 800, "point", 0, true);
  world.setRally(100, 1600, 800, "point", 0, true);
  const u = born();
  world.sendToRally(1, hall.building, 100);
  const seen = [];
  run(20, () => { [[3200, 1600], [3200, 800], [1600, 800]].forEach((p, i) => { if (near(u, p, 40) && !seen.includes(i)) seen.push(i); }); });
  check("every flag, in order, and it stops at the last", [seen, near(u, [1600, 800], 40), u.order, u.orderQueue.length], [[0, 1, 2], true, "idle", 0]);
}
{
  const { world, hall, born, run } = setup();
  const u = born();
  world.sendToRally(1, hall.building, 100);
  run(2);
  check("no flag: it stands where it came out", near(u, [HALL[0] + 200, HALL[1] - 200], CELL), true); // (a body settles on the grid)
  world.setRally(100, HALL[0], HALL[1], "unit", 100);
  world.sendToRally(1, hall.building, 100);
  run(2);
  check("…and so with the flag on its own building", near(u, [HALL[0] + 200, HALL[1] - 200], CELL), true);
}
{
  const { world, hall, born, run } = setup();
  world.setRally(100, FARM[0], FARM[1], "unit", 101);
  world.setRally(100, 3584, 1200, "point", 0, true);
  const u = born();
  world.sendToRally(1, hall.building, 100);
  let closest = Infinity;
  run(20, () => { closest = Math.min(closest, Math.max(Math.abs(u.x - FARM[0]), Math.abs(u.y - FARM[1]))); });
  check("a building is walked up to, then left for the next flag", [closest < 128 + 64, near(u, [3584, 1200], 40)], [true, true]);
}
{
  const { world, hall, born, run } = setup();
  born(7, { x: 3600, y: 1400 });
  world.setRally(100, 3600, 1400, "unit", 7);
  const last = born(1);
  world.sendToRally(1, hall.building, 100);
  run(8);
  check("a unit is followed when it is the last flag", [last.order, last.targetId], ["follow", 7]);
  world.setRally(100, 1000, 1400, "point", 0, true);
  const past = born(2);
  world.sendToRally(2, hall.building, 100);
  run(25);
  check("…and caught up with, then left, when it is not", [past.order, near(past, [1000, 1400], 60)], ["idle", true]);
}
{
  const { world, hall, mine, born, run } = setup();
  world.setRally(100, MINE[0], MINE[1], "mine", mine.id);
  const soldier = born(3);
  world.sendToRally(3, hall.building, 100);
  run(12);
  check("a soldier walks up to a mine and stands", [soldier.order, Math.max(Math.abs(soldier.x - MINE[0]), Math.abs(soldier.y - MINE[1])) < 128 + 96], ["idle", true]);
  world.setRally(100, 1200, 1200, "point", 0, true);
  const passing = born(1, { worker: { ...WORKER } });
  world.sendToRally(1, hall.building, 100);
  let mined = false;
  run(30, () => { mined ||= passing.order === "harvest"; });
  check("a mine in the middle is passed, not worked", [mined, near(passing, [1200, 1200], 40)], [false, true]);
  world.setRally(100, 3200, 3200);
  world.setRally(100, MINE[0], MINE[1], "mine", mine.id, true);
  const miner = born(2, { worker: { ...WORKER } });
  world.sendToRally(2, hall.building, 100);
  run(12);
  check("a mine at the end is worked", [["harvest", "return"].includes(miner.order), miner.resKind], [true, "gold"]);
}
{
  const { world, hall, born, run } = setup();
  born(7, { x: 3600, y: 1400 });
  world.setRally(100, 3200, 2000);
  world.setRally(100, 3600, 1400, "unit", 7, true);
  world.setRally(100, 2000, 1400, "point", 0, true);
  const u = born();
  world.sendToRally(1, hall.building, 100);
  world.units.delete(7);
  run(20);
  check("a flag whose unit died is its last spot, and the route goes on", near(u, [2000, 1400], 40), true);
}
{
  const { world, born, run } = setup();
  born(7, { x: 3600, y: 1400 });
  const u = born();
  world.issueFollow(1, 7);
  world.queueOrder(1, { kind: "move", x: 1000, y: 1400 });
  run(20);
  check("a move shift-queued behind a follow is reached too", near(u, [1000, 1400], 40), true);
}

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
