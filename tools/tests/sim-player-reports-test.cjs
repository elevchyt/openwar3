// Headless check of three things players reported against the real client:
//
//  1. BACK TO WORK. A Peasant called to arms and then disarmed at the hall returns to the task the
//     bell took him off (SimUnit.militiaJob). He used to stand at the hall, idle.
//  2. AN ATTACK-MOVE LEAVES A SLEEPING CAMP ASLEEP (SimWorld.leftSleeping). A camp that is awake is
//     still fought, an ordered Attack still wakes a sleeper, and a computer still creeps at night.
//  3. "OUR TOWN IS UNDER SIEGE!" at most once per MiscData AttackNotifyDelay (30 s), wherever the
//     blows land. Two buildings more than AttackNotifyRange apart used to warn on every blow.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const WEAPON = () => ({
  enabled: true, targets: ["ground", "air", "structure"], ranged: false,
  damage: 12, baseDamage: 12, dice: 1, baseDice: 1, sides: 6,
  cooldown: 1.2, baseCooldown: 1.2, range: 90, baseRange: 90, rangeBuffer: 250,
  damagePoint: 0.4, baseDamagePoint: 0.4, backswing: 0.3, baseBackswing: 0.3,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});
const N = 200;
const unit = (over) => ({
  owner: 0, team: 0, race: "human", typeId: "hfoo", facing: 0,
  speed: 270, turnRate: 0.6, radius: 16, flying: false, flyHeight: 0,
  sightDay: 1400, sightNight: 800, hp: 420, maxHp: 420, mana: 0, maxMana: 0,
  armor: 0, armorType: "medium", weapons: [WEAPON()], oldWeapons: [WEAPON()],
  castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot",
  worker: null, depotGold: false, depotLumber: false, ...over,
});
const STANDING = (x, y, left = 0) => ({
  constructionLeft: left, buildTimeTotal: 60, builderIds: [], goldCost: 0, lumberCost: 0, queue: [],
  rallyX: x, rallyY: y, rallyKind: "point", rallyTargetId: 0, producesUnits: false,
});
const run = (world, seconds, until) => {
  for (let i = 0; i < seconds * 20; i++) {
    world.tick(0.05);
    if (until && until()) return true;
  }
  return false;
};

// --- 1. Back to Work -------------------------------------------------------------------
const lvl = (over = {}) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: new Array(9).fill(NaN), dataStr: [], buffs: [], summon: "", targs: [], ...over,
});
const AMIL = { id: "Amil", code: "Amil", unOrder: "militiaoff", target: "none", targetFlags: [], buffFx: [], levelData: [lvl({ dataStr: ["hpea", "hmil"], duration: 40, heroDuration: 40 })] };
const AMIC = { id: "Amic", code: "Amic", target: "none", targetFlags: [], buffFx: [], levelData: [lvl({ area: 2000 })] };
const ABILS = { Amil: AMIL, Amic: AMIC };
const abilReg = { get: (id) => ABILS[id], has: (id) => id in ABILS, buffFx: () => [] };
const def = (id, classification, speed) => ({
  id, classification, acquireRange: 500, hitPoints: 220, armor: 0, armorType: "medium", sightDay: 1800, sightNight: 800,
  speed, turnRate: 0.6, propWin: 60, abilities: ["Amil"], heroAbilities: [], autoAbility: "", weapons: [],
});
const DEFS = { hpea: def("hpea", ["peon"], 190), hmil: def("hmil", [], 270) };
const AB = (id) => ({ id, code: id, level: 1, cooldownLeft: 0, autocastOn: false });

function town() {
  const grid = new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N) }, [0, 0]);
  const block = (cx, cy, half) => {
    for (let y = cy - half; y < cy + half; y += 32) for (let x = cx - half; x < cx + half; x += 32) grid.block(Math.round(x / 32), Math.round(y / 32));
  };
  const HALL = [3200, 3200], MINE = [3200, 2304];
  block(...HALL, 128);
  block(...MINE, 128);
  const world = new SimWorld(grid, 1, abilReg, undefined, { get: (id) => DEFS[id] });
  const mine = world.addMine(MINE[0], MINE[1], 12500, 128);
  const tree = world.addTree(4000, 3200, 50);
  const next = world.addTree(4000, 3328, 50);
  const hall = world.add(unit({
    id: 100, typeId: "htow", x: HALL[0], y: HALL[1], hp: 1500, maxHp: 1500, speed: 0, radius: 128,
    weapons: [], oldWeapons: [], targetedAs: "structure", depotGold: true, depotLumber: true,
  }), STANDING(...HALL));
  hall.abilities = [AB("Amic")];
  const p = world.add(unit({
    id: 1, typeId: "hpea", x: 3200, y: 2900, hp: 220, maxHp: 220, speed: 190, weapons: [], oldWeapons: [], isPeon: true,
    worker: { gold: true, lumber: true, harvestAbility: "Ahar", lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, goldPerTrip: 10, damagesTree: true, carryGold: 0, carryLumber: 0 },
  }), null);
  p.abilities = [AB("Amil")];
  return { world, mine, tree, next, hall, p };
}
/** Ring the bell and see him armed; `mid` happens while he is a Militia; then ring him back. */
function armAndDisarm({ world, hall, p }, mid) {
  world.callToArms(p, hall.id);
  const armed = run(world, 30, () => p.typeId === "hmil");
  if (mid) mid();
  world.callToArms(p, hall.id);
  return armed && run(world, 30, () => p.typeId === "hpea");
}

console.log("Back to Work");
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  check("a miner is armed and disarmed at the hall", armAndDisarm(t), true);
  check("…and is on his way back to the mine", [t.p.order, t.p.resKind, t.p.resId], ["harvest", "gold", t.mine.id]);
  const before = t.world.stashOf(0).gold;
  run(t.world, 40);
  check("…and banks gold again", t.world.stashOf(0).gold > before, true);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 60, () => t.p.inMine);
  check("a Peasant down the shaft is one of them", [armAndDisarm(t), t.p.order, t.p.resKind], [true, "harvest", "gold"]);
}
{
  const t = town();
  t.world.issueHarvest(1, "lumber", t.tree.id);
  run(t.world, 8);
  check("a lumberjack goes back to his tree", [armAndDisarm(t), t.p.order, t.p.resKind, t.p.resId], [true, "harvest", "lumber", t.tree.id]);
}
{
  const t = town();
  t.world.issueHarvest(1, "lumber", t.tree.id);
  run(t.world, 8);
  check("…or to the next one, when his has been felled", [armAndDisarm(t, () => t.world.trees.delete(t.tree.id)), t.p.order, t.p.resId], [true, "harvest", t.next.id]);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  check("a Militia sent somewhere in between still remembers", [armAndDisarm(t, () => { t.world.issueOrder(1, { kind: "move", x: 3700, y: 3700 }); run(t.world, 2); }), t.p.order], [true, "harvest"]);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  t.world.callToArms(t.p, t.hall.id);
  run(t.world, 0.1);
  check("a second press on the way does not forget the job", [armAndDisarm(t), t.p.order], [true, "harvest"]);
}
{
  const t = town();
  const site = t.world.add(unit({ id: 101, typeId: "hhou", x: 3700, y: 2900, hp: 50, maxHp: 500, speed: 0, radius: 64, weapons: [], oldWeapons: [], targetedAs: "structure" }), STANDING(3700, 2900, 60));
  t.world.assignBuilder(1, site.id);
  run(t.world, 3);
  check("a builder goes back to his foundation", [armAndDisarm(t), t.p.constructing], [true, site.id]);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  t.world.issueOrder(1, { kind: "stop" });
  run(t.world, 1);
  check("a Peasant who was idle has nothing to go back to", [armAndDisarm(t), t.p.order], [true, "idle"]);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  t.world.callToArms(t.p, t.hall.id);
  run(t.world, 30, () => t.p.typeId === "hmil");
  t.world.issueOrder(1, { kind: "move", x: 5200, y: 5200 });
  run(t.world, 8);
  t.p.altFormLeft = 0.5; // the clock runs out on the way back
  t.world.callToArms(t.p, t.hall.id);
  run(t.world, 2);
  check("one whose time runs out on the way back goes to work from there", [t.p.typeId, t.p.militiaCall, t.p.order], ["hpea", 0, "harvest"]);
}
{
  const t = town();
  t.world.issueHarvest(1, "gold", t.mine.id);
  run(t.world, 6);
  t.world.callToArms(t.p, t.hall.id);
  run(t.world, 30, () => t.p.typeId === "hmil");
  t.world.issueOrder(1, { kind: "stop" });
  t.p.altFormLeft = 0.5;
  run(t.world, 2);
  // "Workers automatically went back to mining/harvesting after militia expired when I did not command
  // them to do so" (a player's video): only Return to Work, by command, sends one back to his job.
  check("…and one nobody sent back stays where he stood when it ran out", [t.p.typeId, t.p.order, t.p.militiaJob], ["hpea", "idle", null]);
}
{
  // Five sent back to their trees from the far side of a long wood, with a grove right beside them. Each
  // asks for the long way round, which is searched for one unit at a time, and those at the back of that
  // queue spent both their tries waiting and settled for the grove a second later (a player's video).
  const S = 400, mid = S / 2;
  const grid = new PathingGrid({ width: S, height: S, flags: new Uint8Array(S * S) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  for (let y = 10; y < S - 10; y++) for (let x = mid; x < mid + 4; x++) grid.block(x, y);
  const tree = (x, y) => { grid.block(x, y); return world.addTree(x * 32, y * 32, 500); };
  const home = [], men = [];
  for (let i = 0; i < 5; i++) home.push(tree(mid - 40, mid - 10 + i * 4));
  for (let i = 0; i < 8; i++) tree(mid + 14, mid - 8 + i * 2);
  for (let i = 0; i < 5; i++) men.push(world.add(unit({
    id: 20 + i, typeId: "hpea", x: (mid + 8) * 32 + i * 48 - 90, y: mid * 32 + i * 40 - 80, hp: 220, maxHp: 220, speed: 190, weapons: [], oldWeapons: [], isPeon: true,
    worker: { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 },
  }), null));
  run(world, 1);
  men.forEach((m, i) => { m.militiaJob = { kind: "tree", nodeId: home[i].id, x: home[i].x, y: home[i].y }; world.resumeMilitiaJob(m); });
  run(world, 20);
  check("five sent home round a wood at once all keep to their own trees", men.map((m) => [m.order, m.resId]), home.map((h) => ["harvest", h.id]));
}

// --- 2. a sleeping camp ----------------------------------------------------------------
function night(asleep = true) {
  const world = new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N) }, [0, 0]), 1);
  world.timeOfDay = asleep ? 21 : 10;
  const c = world.add(unit({ id: 50, owner: -1, team: -1, race: "", typeId: "ngno", x: 3000, y: 3000, hp: 5000, maxHp: 5000 }), null, { level: 2 });
  c.isCreep = true;
  c.guardX = c.campPostX = c.x;
  c.guardY = c.campPostY = c.y;
  c.canSleep = asleep;
  c.aggroRange = 200;
  run(world, 1);
  const f = world.add(unit({ id: 1, x: 2200, y: 3000 }), null);
  return { world, c, f };
}
console.log("\nAn attack-move and a sleeping camp");
{
  const { world, c, f } = night();
  check("the creep is asleep", c.asleep, true);
  world.issueOrder(1, { kind: "attackmove", x: 3900, y: 3000 });
  const arrived = run(world, 15, () => f.order === "idle");
  check("the A-move goes past it to where it was sent", [arrived, f.x > 3800], [true, true]);
  check("…and it is still asleep, unhurt", [c.asleep, c.hp], [true, 5000]);
  world.issueOrder(1, { kind: "attack", targetId: 50 });
  run(world, 12);
  check("an ordered Attack still wakes it", [c.asleep, c.hp < 5000], [false, true]);
}
{
  const { world, c } = night(false);
  world.issueOrder(1, { kind: "attackmove", x: 3900, y: 3000 });
  run(world, 8);
  check("a camp that is awake is fought on the way", c.hp < 5000, true);
}
{
  const { world, c } = night();
  world.computerPlayers = new Set([0]);
  world.issueOrder(1, { kind: "attackmove", x: 3900, y: 3000 });
  run(world, 8);
  check("a computer's creeping party still attacks at night", c.hp < 5000, true);
}

// --- 3. the under-attack warning --------------------------------------------------------
console.log("\nThe under-attack warning");
/** `seconds` of raiding: every second, one blow on the next of `targets` (all of player 0). */
function raid(seconds, targets) {
  const world = new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N) }, [0, 0]), 1);
  world.add(unit({ id: 9, owner: 1, team: 1, x: 6000, y: 6000, weapons: [], oldWeapons: [] }), null);
  targets.forEach(([x, y, building], i) => world.add(
    unit({ id: 20 + i, x, y, hp: 1e6, maxHp: 1e6, speed: building ? 0 : 270, radius: building ? 64 : 16, weapons: [], oldWeapons: [], targetedAs: building ? "structure" : "ground" }),
    building ? STANDING(x, y) : null,
  ));
  const said = [];
  for (let s = 0; s < seconds; s++) {
    world.landDamage(world.units.get(20 + (s % targets.length)), 5, 9, true);
    run(world, 1);
    for (const a of world.drainAlerts()) said.push([a.kind, s]);
  }
  return said;
}
const times = (said, kind) => said.filter((a) => a[0] === kind).map((a) => a[1]);
{
  const wide = times(raid(90, [[1000, 1000, true], [3000, 1000, true]]), "townattack");
  check("two buildings 2000 apart, a blow a second for 90 s: three warnings", wide.length, 3);
  check("…at least 30 s apart", wide.every((t, i) => !i || t - wide[i - 1] >= 30), true);
}
check("one building: the same three", times(raid(90, [[1000, 1000, true]]), "townattack").length, 3);
{
  const said = raid(25, [[1000, 1000, true], [1200, 1000, false]]);
  check("a unit struck beside the besieged building adds no warning of its own", [times(said, "townattack").length, times(said, "attack").length], [1, 0]);
}
{
  const said = raid(25, [[1000, 1000, false], [1200, 1000, true]]);
  check("…but a unit's warning never hides the town's", times(said, "townattack").length, 1);
}
check("an army fought far from the besieged town is still news", times(raid(25, [[1000, 1000, true], [5000, 5000, false]]), "attack").length, 1);

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
