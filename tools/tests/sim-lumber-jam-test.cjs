// Headless check that Peasants on the lumber round trip never dance round each other.
//
// The report was two of them between the Castle and a Farm, one going out and one coming home,
// stepping round each other on the same side and back again for as long as the video ran. Neither
// was stuck by checkStuck's reckoning, because a sidestep covers ground; and tickJam, which makes
// one of two such walkers stand aside, knew only move, attack-move and patrol orders.
//
// The bases below are laid out by a seeded roll: a hall, some Farms round it, a wood, and a crew.
// These seeds are five of the many (of 520) where a worker used to dance on one spot for 70 to 87
// of the 90 seconds; at 103 and 490 two bound for NEIGHBOURING trees did, at 20 steps a second.
// Over all 520 the longest is now under seven at either rate.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

const CELL = 32;
const SIZE = 120; // cells
const HALL = 60 * CELL;
const CLEAR = 96; // a worker this far from where it was is getting somewhere

const unit = (o) => ({
  owner: 0, team: 0, facing: 0, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0, turnRate: 0.6, scale: 1,
  armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [], sight: 800, nsight: 800,
  baseSight: 800, sightDay: 800, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
  race: "human", foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
  canFlee: false, targetedAs: "ground", deathTime: 2, castPoint: 0, castBackswing: 0, worker: null,
  depotGold: false, depotLumber: false, ...o,
});

function roller(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The longest any worker spent under CLEAR of one spot without being at its tree. */
function base(seed, seconds, DT) {
  const r = roller(seed);
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const block = (x, y, n) => {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.block(Math.round(x / CELL - n / 2) + i, Math.round(y / CELL - n / 2) + j);
  };
  const world = new SimWorld(grid, 1);
  const building = (id, x, y, cells, o) => {
    block(x, y, cells);
    const radius = (cells * CELL) / 2;
    world.add(
      unit({ id, typeId: "htow", name: "building", x, y, hp: 1500, maxHp: 1500, speed: 0, radius, collisionSize: radius, isBuilding: true, targetedAs: "structure", ...o }),
      { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "point", rallyTargetId: 0, producesUnits: false },
    );
  };
  const onGrid = (v) => Math.round(v / 64) * 64;
  building(1000, HALL, HALL, 8, { depotLumber: true, depotGold: true });
  const farms = 3 + ((r() * 7) | 0);
  for (let k = 0; k < farms; k++) {
    const a = r() * 6.283, d = ((8 + r() * 6) | 0) * CELL;
    building(1001 + k, onGrid(HALL + Math.cos(a) * d), onGrid(HALL + Math.sin(a) * d), 4, {});
  }
  const trees = [];
  const wood = r() * 6.283, away = 600 + r() * 500;
  for (let i = 0; i < 30; i++) {
    const a = wood + (r() - 0.5) * 1.2, d = away + r() * 250;
    const x = onGrid(HALL + Math.cos(a) * d), y = onGrid(HALL + Math.sin(a) * d);
    block(x, y, 2);
    trees.push(world.addTree(x, y, 1e6, 64));
  }
  const crew = 4 + ((r() * 10) | 0);
  for (let id = 1; id <= crew; id++) {
    const a = r() * 6.283, d = 250 + r() * 300;
    world.add(unit({
      id, typeId: "hpea", name: "Peasant", x: HALL + Math.cos(a) * d, y: HALL + Math.sin(a) * d, hp: 220, maxHp: 220,
      speed: 190, radius: 16, collisionSize: 16, isPeon: true, isBuilding: false,
      worker: { gold: true, lumber: true, lumberCapacity: 20, baseLumberCapacity: 20, lumberPerChop: 10, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 },
    }));
    world.issueHarvest(id, "lumber", trees[(r() * trees.length) | 0].id);
  }
  const from = new Map();
  let longest = 0;
  for (let k = 0; k < seconds / DT; k++) {
    world.tick(DT);
    for (let id = 1; id <= crew; id++) {
      const u = world.units.get(id), was = from.get(id);
      const there = u.atNode || (!u.moving && !(u.waitT > 0));
      if (there || !was || Math.hypot(u.x - was.x, u.y - was.y) > CLEAR) from.set(id, { x: u.x, y: u.y, t: 0 });
      else longest = Math.max(longest, (was.t += DT));
    }
  }
  return { longest, lumber: world.stashOf(0).lumber, crew };
}

console.log("Peasants bound opposite ways get past each other");
for (const hz of [20, 60]) for (const seed of [103, 115, 208, 311, 465, 490]) {
  const { longest, lumber, crew } = base(seed, 90, 1 / hz); // a match's rate (game/simRate.ts), and an old replay's
  check(`base ${seed} at ${hz} Hz: nobody dances on one spot`, longest < 7, `${longest.toFixed(1)} s at most, ${crew} workers, ${lumber} lumber`);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall lumber-jam checks passed");
