// The rules run 20 times a second in a match (src/game/simRate.ts) and ran 60 times until then: what
// a second of game time is worth may not depend on it. A step that ends a clock ends it late by up to
// a step, so a rule that restarts its clock from there loses that much EVERY time round — a 0.65 s
// weapon lost 7 % of its blows. The weapon's cooldown and the chop carry what they ran over, and a
// unit that turns on the spot walks what is left of the step.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { MATCH_HZ, CLIENT_HZ, stepSeconds } = require(join(REPO, ".sim-build", "src", "game", "simRate.js"));

let failed = 0;
function near(what, slow, fast, within) {
  const ok = slow > 0 && fast > 0 && Math.abs(slow / fast - 1) <= within;
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}  (${+slow.toFixed(2)} at ${MATCH_HZ} Hz, ${+fast.toFixed(2)} at ${CLIENT_HZ})`);
}

const unit = (o) => ({
  owner: 0, team: 0, facing: 0, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0, turnRate: 0.6, scale: 1,
  armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [], sight: 800, nsight: 800,
  baseSight: 800, sightDay: 800, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
  race: "human", foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
  canFlee: false, targetedAs: "ground", deathTime: 2, castPoint: 0, castBackswing: 0, worker: null,
  depotGold: false, depotLumber: false, name: "", radius: 16, collisionSize: 16, hp: 220, maxHp: 220, ...o,
});
const N = 120;
const field = () => new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N) }, [0, 0]);
const block = (grid, x, y, n) => {
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) grid.block(Math.round(x / 32 - n / 2) + i, Math.round(y / 32 - n / 2) + j);
};

/** Blows a minute of one attacker with nothing else to do. */
function blows(hz, cooldown, damagePoint, ranged) {
  const range = ranged ? 500 : 90;
  const weapon = {
    enabled: true, targets: ["ground"], ranged, damage: 1, baseDamage: 1, dice: 1, baseDice: 1, sides: 1,
    cooldown, baseCooldown: cooldown, range, baseRange: range, rangeBuffer: 250, damagePoint, baseDamagePoint: damagePoint,
    backswing: 0.3, baseBackswing: 0.3, spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
    acquire: 500, attackType: "normal", missileArt: "", missileSpeed: ranged ? 900 : 0, launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
  };
  const world = new SimWorld(field(), 1);
  world.add(unit({ id: 1, typeId: "hfoo", x: 1000, y: 1000, speed: 270, weapons: [weapon], oldWeapons: [weapon] }));
  world.add(unit({ id: 2, owner: 1, team: 1, typeId: "hfoo", x: ranged ? 1300 : 1080, y: 1000, speed: 270, hp: 1e6, maxHp: 1e6 }));
  world.issueAttack(1, 2);
  const target = world.units.get(2);
  let hits = 0, hp = target.hp;
  for (let i = 0; i < 120 * hz; i++) {
    world.tick(stepSeconds(hz));
    if (target.hp < hp) hits++;
    hp = target.hp;
  }
  return hits / 2;
}

/** Seconds to walk there and back round a block of buildings, ten times. */
function walk(hz) {
  const grid = field();
  block(grid, 1920, 1920, 20);
  const world = new SimWorld(grid, 1);
  world.add(unit({ id: 1, typeId: "hfoo", x: 1500, y: 1500, speed: 270 }));
  let steps = 0;
  for (let k = 0; k < 10; k++) {
    world.issueMove(1, k % 2 ? 1500 : 2400, k % 2 ? 1500 : 2300);
    do {
      world.tick(stepSeconds(hz));
      steps++;
    } while (world.units.get(1).moving && steps < 1e6);
  }
  return steps / hz;
}

/** What five Peasants bring in, in ten minutes. */
function income(hz, kind) {
  const HALL = 1920;
  const grid = field();
  const world = new SimWorld(grid, 1);
  block(grid, HALL, HALL, 8);
  world.add(
    unit({ id: 1000, typeId: "htow", x: HALL, y: HALL, hp: 1500, maxHp: 1500, speed: 0, radius: 128, collisionSize: 128, isBuilding: true, targetedAs: "structure", depotLumber: true, depotGold: true }),
    { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: HALL, rallyY: HALL, rallyKind: "point", rallyTargetId: 0, producesUnits: false },
  );
  let node;
  if (kind === "gold") {
    node = world.addMine(HALL, HALL + 640, 1e6);
    block(grid, HALL, HALL + 640, 4);
  } else {
    for (let i = 0; i < 12; i++) {
      block(grid, HALL - 384 + i * 64, HALL + 704, 2);
      node = world.addTree(HALL - 384 + i * 64, HALL + 704, 1e6, 64);
    }
  }
  for (let id = 1; id <= 5; id++) {
    world.add(unit({
      id, typeId: "hpea", x: HALL - 200 + id * 60, y: HALL + 250, speed: 190, isPeon: true,
      worker: { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 },
    }));
    world.issueHarvest(id, kind, node.id);
  }
  for (let k = 0; k < 600 * hz; k++) world.tick(stepSeconds(hz));
  return world.stashOf(0)[kind];
}

// Every clock of a whole number of twentieths of a second, up to five minutes, ends on its step.
{
  let late = 0;
  for (let k = 1; k <= 300 * MATCH_HZ; k++) {
    let down = k / MATCH_HZ, up = 0, steps = 0;
    while (down > 0 || up < k / MATCH_HZ) {
      down -= stepSeconds(MATCH_HZ);
      up += stepSeconds(MATCH_HZ);
      steps++;
    }
    if (steps !== k) late++;
  }
  if (late) failed++;
  console.log(`${late ? "  FAIL" : "  ok  "}  no clock runs a step over  (${late} do)`);
}

const both = (what, f, within) => near(what, f(MATCH_HZ), f(CLIENT_HZ), within);
for (const [cooldown, damagePoint, ranged] of [[0.65, 0.2, false], [1.35, 0.5, false], [1.77, 0.3, true], [2.13, 0.4, false]]) {
  both(`blows a minute off a ${cooldown} s cooldown${ranged ? ", thrown" : ""}`, (hz) => blows(hz, cooldown, damagePoint, ranged), 0.01);
}
both("a walk round corners", walk, 0.015);
both("gold in ten minutes", (hz) => income(hz, "gold"), 0.02);
both("lumber in ten minutes", (hz) => income(hz, "lumber"), 0.02);

console.log(failed ? `\n${failed} check(s) failed` : "\nall step-rate checks passed");
process.exit(failed ? 1 : 0);
