// Headless checks on SHIFT-QUEUED PATROL points.
//
// A patrol never ends, and the queue pump only starts the next order when a unit falls idle —
// so a second and third patrol point shift-clicked after the first sat in the queue for ever
// and the unit bounced between its start and the first point alone. In the game the points
// make a ROUTE: the unit visits each in the order given and then starts again from the first
// (the developer's observation of the original; the spot the unit set off from is not one of
// the route's points). The rule here: a patrol that reaches its point with another patrol
// queued behind it puts the point it reached at the END of the queue and takes the next.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const START = [2000, 2000];
const A = [2600, 2000];
const B = [2600, 2600];
const C = [2000, 2600];
const DT = 1 / 30;

function setup() {
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  world.add({
    id: 1, owner: 0, team: 0, typeId: "hfoo", x: START[0], y: START[1], facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: 16, scale: 1, armor: 2, armorType: "large", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [], sight: 1400, nsight: 800, baseSight: 1400,
    sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
    race: "human", isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [],
    upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground",
    deathTime: 2, name: "Footman", castPoint: 0, castBackswing: 0,
    worker: null, depotGold: false, depotLumber: false,
  });
  return { world, u: world.units.get(1) };
}

/** Tick until the unit is within 80 of some named spot it was not at last time; the visits. */
function visits(world, u, spots, seconds) {
  const seen = [];
  let at = "start";
  for (let t = 0; t < seconds / DT; t++) {
    world.tick(DT);
    for (const [name, [x, y]] of Object.entries(spots)) {
      if (name !== at && Math.hypot(u.x - x, u.y - y) < 80) {
        at = name;
        seen.push(name);
      }
    }
  }
  return seen;
}

console.log("one patrol point: the unit bounces between it and where it set off");
{
  const { world, u } = setup();
  world.issuePatrol(1, A[0], A[1]);
  check("start ↔ A", visits(world, u, { start: START, A }, 12).slice(0, 4), ["A", "start", "A", "start"]);
  check("…still patrolling, nothing queued", [u.order, u.orderQueue.length], ["patrol", 0]);
}

console.log("\nthree shift-queued patrol points are a route that starts again from the first");
{
  const { world, u } = setup();
  world.issuePatrol(1, A[0], A[1]);
  world.queueOrder(1, { kind: "patrol", x: B[0], y: B[1] });
  world.queueOrder(1, { kind: "patrol", x: C[0], y: C[1] });
  const seen = visits(world, u, { start: START, A, B, C }, 40);
  check("A, B, C and round again — the setting-off spot is not a stop", seen.slice(0, 7), ["A", "B", "C", "A", "B", "C", "A"]);
  check("…and it is still a patrol with the other two points behind it", [u.order, u.orderQueue.map((o) => o.kind)], ["patrol", ["patrol", "patrol"]]);
}

console.log("\na different order queued behind a patrol ends the patrol at its point");
{
  const { world, u } = setup();
  world.issuePatrol(1, A[0], A[1]);
  world.queueOrder(1, { kind: "move", x: B[0], y: B[1] });
  const seen = visits(world, u, { start: START, A, B }, 15);
  check("to A, then the move to B, and there it stays", [seen, u.order, u.orderQueue.length], [["A", "B"], "idle", 0]);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall patrol-queue checks passed");
