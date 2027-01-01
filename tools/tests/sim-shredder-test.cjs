// Headless check of the Goblin Shredder at work (and of any gatherer sent a long way).
//
// Two reports off one Lost Temple match:
//
//  1. Sent to a tree across the map, it went a third of the way and cut the tree it stopped
//     beside. The way there ran through a gap the player's own idle units were standing in. The
//     search counts a standing body as a wall, so the route ended at the gap, and a lumberjack at
//     the end of its route was taken for one that had arrived.
//  2. Bought beside a creep fight, it stood idle through it. `ngir` is Mechanical, not Peon, so it
//     scans for enemies as a soldier does whenever it is idle; on a harvest trip it stays on the trees.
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

const CELL = 32, SIZE = 160;
const WEAPON = () => ({
  enabled: true, targets: ["ground", "structure", "tree"], ranged: false, damage: 20, baseDamage: 20, dice: 1, baseDice: 1, sides: 6,
  cooldown: 1.2, baseCooldown: 1.2, range: 128, baseRange: 128, rangeBuffer: 250, damagePoint: 0.4, baseDamagePoint: 0.4,
  backswing: 0.3, baseBackswing: 0.3, spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0, launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});
const ability = (id, code) => ({ id, code, level: 1, cooldownLeft: 0, autocastOn: false });
const AXE = () => ({ gold: false, lumber: true, lumberCapacity: 200, baseLumberCapacity: 200, lumberPerChop: 10, chopPeriod: 1.35, damagesTree: true, carryGold: 0, carryLumber: 0 });

function add(world, id, owner, typeId, x, y, o = {}, abilities = []) {
  return world.add(
    {
      id, owner, team: owner, race: "", typeId, x, y, facing: 0, speed: 270, turnRate: 0.5, radius: 16, flying: false, flyHeight: 0,
      sightDay: 1400, sightNight: 1400, hp: 550, maxHp: 550, mana: 0, maxMana: 0, armor: 2, armorType: "large",
      weapons: [WEAPON()], oldWeapons: [WEAPON()], castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false, ...o,
    },
    null,
    { abilities, isPeon: false },
  );
}
const shredder = (world, id, x, y) => add(world, id, 0, "ngir", x, y, { radius: 48, speed: 220, worker: AXE() }, [ability("Ahr3", "Ahrl")]);
const ghoul = (world, id, x, y) => add(world, id, 0, "ugho", x, y, { worker: AXE() }, [ability("Acan", "Acan"), ability("Ahrl", "Ahrl")]);

/** Two halves of a map with one gap between them, a tree on either side. */
function divided(cork) {
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const wall = 80; // cells
  for (let y = 0; y < SIZE; y++) for (let x = wall; x < wall + 3; x++) if (y < 76 || y >= 84) grid.block(x, y);
  const world = new SimWorld(grid, 1);
  const tree = (x, y) => { grid.block(x / CELL, y / CELL); grid.block(x / CELL - 1, y / CELL); grid.block(x / CELL, y / CELL - 1); grid.block(x / CELL - 1, y / CELL - 1); return world.addTree(x, y, 1e6, 64); };
  const near = tree(74 * CELL, 70 * CELL); // beside the gap, on this side
  const far = tree(130 * CELL, 80 * CELL);
  const u = shredder(world, 1, 40 * CELL, 80 * CELL);
  if (cork) for (let i = 0; i < 8; i++) add(world, 10 + i, 0, "earc", (wall + 1) * CELL, (76.5 + i) * CELL, {}); // shoulder to shoulder
  for (let i = 0; i < 20; i++) world.tick(0.05); // …standing, and on the grid
  return { world, u, near, far };
}

console.log("sent at a tree a long way off");
for (const cork of [false, true]) {
  const { world, u, near, far } = divided(cork);
  world.issueHarvest(1, "lumber", far.id);
  let t = 0;
  for (; t < 60 && !u.working; t += 0.05) world.tick(0.05);
  const which = u.resId === far.id ? "the one it was sent to" : u.resId === near.id ? "the one beside the gap" : `tree ${u.resId}`;
  check(cork ? "through a gap its own idle units stand in, it cuts the tree it was sent to" : "through an open gap, it cuts the tree it was sent to",
    u.working && u.resId === far.id && Math.hypot(u.x - far.x, u.y - far.y) < 200, `${which}, after ${t.toFixed(1)} s, ${Math.hypot(u.x - far.x, u.y - far.y).toFixed(0)} from it`);
}
{
  // …and one that really cannot be reached sends it to the nearest it can cut.
  const { world, u, near, far } = divided(false);
  for (let y = 74; y < 86; y++) for (let x = 124; x < 136; x++) if (x < 126 || x > 133 || y < 76 || y > 83) world.grid.block(x, y);
  world.issueHarvest(1, "lumber", far.id);
  for (let t = 0; t < 60 && !u.working; t += 0.05) world.tick(0.05);
  check("sent at a tree walled in, it cuts the nearest it can reach", u.working && u.resId === near.id && Math.hypot(u.x - near.x, u.y - near.y) < 200);
}
{
  // An ALLY's units never step aside. Whatever it settles for, it cuts nothing from afar.
  const { world, u, far } = divided(true);
  for (const o of world.units.values()) if (o.id >= 10) o.owner = 3;
  world.issueHarvest(1, "lumber", far.id);
  let worst = 0;
  for (let t = 0; t < 40; t += 0.05) {
    world.tick(0.05);
    const tree = world.trees.get(u.resId);
    if (u.working && tree) worst = Math.max(worst, Math.hypot(u.x - tree.x, u.y - tree.y));
  }
  check("behind an ally's units it never cuts a tree it is not beside", worst < 250, `${worst.toFixed(0)} at most`);
}

console.log("enemies in the base");
/** A gatherer standing idle (or as `order` leaves it) with an enemy 250 away, for three seconds. */
function raid(make, order = () => {}) {
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  const u = make(world, 1, 2000, 2000);
  const foe = add(world, 2, 1, "hfoo", 2250, 2000);
  order(world, u, foe);
  let fought = false;
  for (let t = 0; t < 3; t += 0.05) { world.tick(0.05); fought ||= u.targetId === 2; }
  return { fought, world, u, foe };
}
check("an idle Shredder goes for them", raid(shredder).fought);
{
  const { fought, u } = raid(shredder, (w, u, foe) => { w.issueHarvest(u.id, "lumber", w.addTree(1700, 2000, 1e6, 64).id); w.issueAttack(foe.id, u.id, false, true); });
  check("…and one cutting wood stays at it, even being hit", !fought && u.order === "harvest", u.order);
}
check("…and fights the one it is told to", raid(shredder, (w, u, foe) => w.issueAttack(u.id, foe.id, false, true)).fought);
check("…and what it meets on an attack-move", raid(shredder, (w, u) => w.issueAttackMove(u.id, 3000, 2000)).fought);
check("an idle Ghoul still joins in", raid(ghoul).fought);

console.log(failed ? `\n${failed} check(s) failed` : "\nthe Shredder cuts what it is told to");
process.exit(failed ? 1 : 0);
