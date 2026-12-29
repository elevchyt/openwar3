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

// A route of trees and mines is a list of jobs: each is worked until it is gone (the developer's rule).
const T1 = [3200, 3000], T2 = [3200, 2000], T3 = [2000, 1800], STRAY = [3260, 3060];
const peon = (over = {}) => ({ typeId: "hpea", worker: { ...WORKER, ...over } });
/** What the worker has been at, in order, each node once per visit. */
const log = (u, seen) => () => { if (u.order === "harvest" && u.atNode && seen.at(-1) !== u.resId) seen.push(u.resId); };

console.log("a worker's route is worked, not walked");
{
  const { world, hall, born, run } = setup();
  const [t1, t2, t3, stray] = [T1, T2, T3, STRAY].map(([x, y]) => world.addTree(x, y, 5));
  [t1, t2, t3].forEach((t, i) => world.setRally(100, t.x, t.y, "tree", t.id, i > 0));
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  const seen = [];
  run(75, log(u, seen));
  check("each tree is chopped down, in the order the flags were planted", seen.slice(0, 3), [t1.id, t2.id, t3.id]);
  check("…and nothing of the forest beside them until the last has fallen", [seen.indexOf(stray.id) !== 1 && seen.indexOf(stray.id) !== 2, world.trees.has(t3.id)], [true, false]);
}
{
  const { world, hall, born, run } = setup();
  const [t1, t2, t3] = [T1, T2, T3].map(([x, y]) => world.addTree(x, y, 5));
  [t1, t2, t3].forEach((t, i) => world.setRally(100, t.x, t.y, "tree", t.id, i > 0));
  world.trees.delete(t2.id);
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  const seen = [];
  run(35, log(u, seen));
  check("a tree already down is passed over", seen.slice(0, 2), [t1.id, t3.id]);
}
{
  // A flag on a tree in the middle of a grove: ringed by others, with their cells blocked.
  const { world, hall, born, run } = setup();
  const grid = world.grid;
  const plant = (x, y) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (const [i, j] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) grid.block(cx + i, cy + j);
    return world.addTree(x, y, 3);
  };
  const ring = new Set();
  let core = null;
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    const t = plant(3584 + i * 64, 3200 + j * 64);
    if (!i && !j) core = t; else ring.add(t.id);
  }
  const after = world.addTree(T3[0], T3[1], 500);
  world.setRally(100, core.x, core.y, "tree", core.id);
  world.setRally(100, after.x, after.y, "tree", after.id, true);
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  const standing = new Map([...world.trees.values()].map((t) => [t.id, t]));
  const order = [];
  run(110, () => {
    log(u, order)();
    for (const [id, t] of standing) if (!world.trees.has(id)) { // the renderer's half: a felled tree gives its ground back
      standing.delete(id);
      const cx = Math.floor(t.x / CELL), cy = Math.floor(t.y / CELL);
      for (const [i, j] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) grid.unblock(cx + i, cy + j);
    }
  });
  check("a flagged tree behind others has a way cut to it before the next flag's turn", [ring.has(order[0]), world.trees.has(core.id), order.at(-1)], [true, false, after.id]);
}
{
  const { world, hall, born, run } = setup();
  const [t1, t2] = [T1, T2].map(([x, y]) => world.addTree(x, y, 500));
  world.addTree(STRAY[0], STRAY[1], 500);
  [t1, t2].forEach((t, i) => world.setRally(100, t.x, t.y, "tree", t.id, i > 0));
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  const seen = [];
  run(9, log(u, seen));
  world.trees.delete(t1.id); // somebody else's axe
  run(12, log(u, seen));
  check("felled by somebody else, it is the next flag's turn all the same", seen, [t1.id, t2.id]);
}
{
  const { world, hall, mine, born, run } = setup();
  const t1 = world.addTree(T1[0], T1[1], 5);
  const t2 = world.addTree(T2[0], T2[1], 500);
  mine.gold = 30;
  world.setRally(100, t1.x, t1.y, "tree", t1.id);
  world.setRally(100, MINE[0], MINE[1], "mine", mine.id, true);
  world.setRally(100, t2.x, t2.y, "tree", t2.id, true);
  const stash = world.stashOf(0);
  const [g0, l0] = [stash.gold, stash.lumber];
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  let atGold = null, atWood = null;
  run(120, () => {
    if (!atGold && u.resKind === "gold" && u.order === "harvest") atGold = [stash.lumber - l0, u.worker.carryLumber];
    if (!atWood && u.resId === t2.id && u.order === "harvest") atWood = [stash.gold - g0, u.worker.carryGold, world.mines.has(mine.id)];
  });
  check("tree, then mine: the lumber goes home first", atGold, [5, 0]);
  check("mine, then tree: dug out, and all of its gold banked", atWood, [30, 0, false]);
}
{
  const { world, hall, born, run } = setup();
  const [t1, t2] = [T1, T2].map(([x, y]) => world.addTree(x, y, 12));
  [t1, t2].forEach((t, i) => world.setRally(100, t.x, t.y, "tree", t.id, i > 0));
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  const seen = [];
  run(9, log(u, seen));
  world.queueOrder(1, { kind: "move", x: 4000, y: 3000 });
  let went = false;
  run(60, () => { went ||= near(u, [4000, 3000], 40); log(u, seen)(); });
  check("an order shift-queued on the way comes first, then the same tree, then the next flag", [went, [...new Set(seen)].slice(0, 2), world.trees.has(t1.id)], [true, [t1.id, t2.id], false]);
}
{
  const { world, hall, born, run } = setup();
  const [t1, t2] = [T1, T2].map(([x, y]) => world.addTree(x, y, 500));
  [t1, t2].forEach((t, i) => world.setRally(100, t.x, t.y, "tree", t.id, i > 0));
  const u = born(1, peon());
  world.sendToRally(1, hall.building, 100);
  run(9);
  world.queueOrder(1, { kind: "stop" });
  run(3);
  check("a queued Stop ends the whole route", [u.order, u.orderQueue.length], ["idle", 0]);
}

console.log("rallied onto a unit: following is what it does with itself");
const SWORD = {
  enabled: true, targets: ["ground", "structure"], acquire: 500, range: 90, baseRange: 90, rangeBuffer: 250, rangeMotionBuffer: 250,
  dice: 1, baseDice: 1, sides: 2, base: 20, damage: 20, baseDamage: 20, cooldown: 1.35, baseCooldown: 1.35,
  damagePoint: 0.3, baseDamagePoint: 0.3, backswing: 0.3, baseBackswing: 0.3, baseSpillDist: 0, baseSpillRadius: 0,
  attackType: "normal", ranged: false, projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0, spillDist: 0, spillRadius: 0, damageLoss: 0,
};
const armed = () => ({ weapon: { ...SWORD }, weapons: [{ ...SWORD }], oldWeapons: [{ ...SWORD }] });
const HERO = [3600, 1200];
const rallied = (over) => {
  const s = setup();
  const hero = s.born(7, { x: HERO[0], y: HERO[1] });
  s.world.setRally(100, HERO[0], HERO[1], "unit", 7);
  const u = s.born(1, over);
  s.world.sendToRally(1, s.hall.building, 100);
  return { ...s, hero, u };
};
const foe = (s, x, y) => s.born(50, { owner: 1, team: 1, x, y, hp: 60, maxHp: 60 });
{
  const s = rallied(armed());
  foe(s, 3150, 1850); // beside the road, well short of the hero
  let fought = false;
  s.run(6, () => { fought ||= s.u.order === "attack"; });
  check("it fights what it meets on the way", [fought, s.world.units.has(50)], [true, false]);
  s.run(8);
  check("…and goes on to its leader", [s.u.order, s.u.targetId, near(s.u, HERO, 400)], ["follow", 7, true]);
  foe(s, 3400, 1100); // inside the 500 it acquires at
  s.run(8);
  check("it fights beside him and is following again", [s.world.units.has(50), s.u.order, s.u.targetId], [false, "follow", 7]);
  s.world.issueMove(7, 1400, 1200);
  s.run(12);
  check("he walks off and it comes along", near(s.u, [1400, 1200], 360), true);
}
{
  const s = rallied(armed());
  s.run(8);
  s.world.issueOrder(1, { kind: "move", x: 3000, y: 1200 });
  s.run(6);
  check("an order of any kind ends it", [s.u.order, s.u.escortId], ["idle", null]);
  const t = rallied(armed());
  t.run(8);
  t.world.issueOrder(1, { kind: "stop" });
  t.world.issueMove(7, 1400, 1200);
  t.run(6);
  check("…Stop as well", [t.u.order, near(t.u, HERO, 400)], ["idle", true]);
  const k = rallied(armed());
  k.run(8);
  k.world.units.delete(7);
  k.run(2);
  check("with its leader dead it stands", [k.u.order, k.u.escortId], ["idle", null]);
}
{
  // Heal (`Ahea`) as the real row has it, on a Priest rallied to the hero.
  const HEAL = {
    id: "Ahea", code: "Ahea", target: "unit", targetFlags: ["air", "ground", "friend", "vuln", "invu", "self", "organic", "nonancient", "neutral"],
    levelData: [{ cost: 5, cooldown: 1, castRange: 250, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: [25], buffs: [], summon: "" }],
  };
  const s = rallied({ ...armed(), typeId: "hmpr", mana: 200, maxMana: 200 });
  s.world.abilities = { get: (id) => (id === "Ahea" ? HEAL : undefined), all: () => [HEAL] };
  s.u.abilities = [{ id: "Ahea", code: "Ahea", level: 1, cooldownLeft: 0, autocastOn: true }];
  s.u.mana = 200;
  const hurt = s.born(8, { x: 3300, y: 1850, hp: 440 });
  s.run(8);
  check("a Priest heals who it passes", hurt.hp, 500);
  s.run(6);
  check("…and goes on to its leader", [s.u.order, near(s.u, HERO, 400)], ["follow", true]);
  s.hero.hp = 440;
  s.run(6);
  check("it heals him too, and is following again", [s.hero.hp, s.u.order, s.u.targetId], [500, "follow", 7]);
}

if (failed) { console.log(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
