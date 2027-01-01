// Headless check that GOLD MINING is a round trip and not a standing wave (issue #89).
//
// The bug this pins down: a worker emerged from the mine onto a point projected on a
// CIRCLE of the mine's radius. The mine's pathing footprint is a SQUARE of that half-
// extent, so on any diagonal the emerge point was INSIDE the footprint, and even on an
// axis it was flush against the rim — where the worker's own 2×2 clearance does not fit.
// Every pathTo from there failed, so the worker never walked again. It stayed invisible
// because arriveAtNode counted "not moving" as "arrived": the frozen worker went on
// banking 10 gold a second from the rim, so the income looked healthy while a clump of
// peasants stood at the mine forever.
//
// Hence the two assertions per geometry: workers must COVER GROUND proportional to the
// gold they bank, and the income must not exceed what the mine can physically issue.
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
const MINE = [2560, 2560]; // cell-aligned, like a build-grid-snapped mine
const MINE_R = 128; // half-extent of 16x16Goldmine.tga's BLOCKED core (mapViewer sizes it so)
const HALL_R = 128;
const HALL_DIST = 900;
const GOLD_PER_TRIP = 10;
const MINE_TIME = 1.0; // Agld "Mining Duration" — the mine issues at most one load a second

/** A mine + town hall `angle` degrees apart, `n` peasants ordered onto the mine.
 *  `bonus` is `setHarvestBonus`'s factor — 2 is an insane computer (src/ai/ids.ts). */
function harvestRun(angleDeg, n, seconds, bonus = 1, hook = null, abilities = undefined) {
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const a = (angleDeg * Math.PI) / 180;
  const hall = [Math.round((MINE[0] + Math.cos(a) * HALL_DIST) / CELL) * CELL, Math.round((MINE[1] + Math.sin(a) * HALL_DIST) / CELL) * CELL];
  // Both structures block their footprint, exactly as stampMapPathing does in game.
  for (const [cx, cy, half] of [[MINE[0], MINE[1], MINE_R], [hall[0], hall[1], HALL_R]]) {
    const cells = (half * 2) / CELL;
    const [x0, y0] = [Math.round((cx - half) / CELL), Math.round((cy - half) / CELL)];
    for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) grid.block(x0 + i, y0 + j);
  }

  const world = new SimWorld(grid, 1, abilities);
  const mine = world.addMine(MINE[0], MINE[1], 125000, MINE_R);
  world.add(
    {
      id: 100, owner: 0, team: 0, typeId: "htow", x: hall[0], y: hall[1], facing: 0,
      hp: 1500, maxHp: 1500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 0, turnRate: 0.6, radius: HALL_R, scale: 1, armor: 5, armorType: "fort", defUp: 0,
      weapon: null, weapons: [], oldWeapons: [], sight: 1800, nsight: 1200, baseSight: 1800,
      sightDay: 1800, sightNight: 1200, flying: false, mechanical: false, invulnerable: false,
      race: "human", isBuilding: true, foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [],
      upgrades: [], moveType: "foot", collisionSize: 72, canFlee: false, targetedAs: "structure",
      deathTime: 2, name: "Town Hall", worker: null, depotGold: true, depotLumber: true,
      castPoint: 0, castBackswing: 0,
    },
    { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: hall[0], rallyY: hall[1], rallyKind: "point", rallyTargetId: 0, producesUnits: true },
  );

  if (bonus !== 1) world.setHarvestBonus(0, bonus);

  const ids = [];
  for (let i = 0; i < n; i++) {
    const id = 1 + i;
    world.add({
      id, owner: 0, team: 0, typeId: "hpea",
      x: hall[0] - Math.cos(a) * 200, y: hall[1] - Math.sin(a) * 200 - 160 + i * 80, facing: 0,
      hp: 220, maxHp: 220, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 190, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
      weapon: null, weapons: [], oldWeapons: [], sight: 1400, nsight: 800, baseSight: 1400,
      sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
      race: "human", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, abilities: [],
      upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground",
      deathTime: 2, name: "Peasant", castPoint: 0, castBackswing: 0,
      worker: { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 },
      depotGold: false, depotLumber: false, isPeon: true,
    });
    ids.push(id);
    if (!world.issueHarvest(id, "gold", mine.id)) throw new Error(`issueHarvest refused for ${id}`);
  }

  const DT = 1 / 30;
  const walked = new Map(ids.map((id) => [id, 0]));
  for (let t = 0; t < seconds / DT; t++) {
    const was = ids.map((id) => [world.units.get(id).x, world.units.get(id).y]);
    if (hook) hook(world, mine, t * DT);
    world.tick(DT);
    ids.forEach((id, i) => {
      const u = world.units.get(id);
      walked.set(id, walked.get(id) + Math.hypot(u.x - was[i][0], u.y - was[i][1]));
    });
  }
  return { gold: world.stashOf(0).gold, mined: 125000 - mine.gold, walked, hall, seconds };
}

// The mine→hall gap the loads have to cross. Both ends stop at their footprint's edge, so
// the walk is shorter than the centre-to-centre distance — this is the floor, not the mean.
const LEG = HALL_DIST - MINE_R - HALL_R;

console.log("gold mining is a round trip, whatever side of the mine the hall is on");
for (const angle of [0, 30, 45, 135, 200, 315]) {
  const { gold, walked } = harvestRun(angle, 5, 120);
  const trips = gold / GOLD_PER_TRIP;
  const total = [...walked.values()].reduce((a, b) => a + b, 0);
  // Every load banked is one mine→hall→mine round trip somebody had to walk, i.e. TWO legs.
  // Asking for one is a floor with all the slack a corner-cutting worker could want — the
  // frozen case banked ~1/8 of it, so a failure here is never a near miss.
  check(`hall ${angle}° — ${trips} loads banked were actually carried`, total > trips * LEG, `walked ${total.toFixed(0)}, ${trips} loads`);
  const share = (trips / walked.size) * LEG; // …and no ONE worker may coast on the others
  const idle = [...walked.entries()].filter(([, d]) => d < share).map(([id]) => id);
  check(`hall ${angle}° — every worker carried its own share`, idle.length === 0, idle.length ? `stood still: ${idle.join(",")}` : `min ${Math.min(...walked.values()).toFixed(0)} of ${share.toFixed(0)} units`);
}

console.log("\nPLAYER_STATE_GOLD_GATHERED counts what the deposits bank, after upkeep");
{
  let w = null;
  const plain = harvestRun(45, 5, 60, 1, (world) => (w = world));
  check("Total gold gathered = the gold banked", w.gatheredOf(0).gold === plain.gold && plain.gold > 0, `${w.gatheredOf(0).gold} vs ${plain.gold}`);
  // A script-written 30 % gold upkeep rate (SetPlayerState 13) taxes every ten-gold load to 7.
  const taxed = harvestRun(45, 5, 60, 1, (world, _m, t) => {
    w = world;
    if (t === 0) world.setUpkeepRate(0, "gold", 30);
  });
  check("a written 30 % upkeep rate banks 7 a load", taxed.gold > 0 && taxed.gold % 7 === 0 && taxed.gold === w.gatheredOf(0).gold, `${taxed.gold} gold`);
}

console.log("\nthe mine is the bottleneck, not the pathing (Agld Mining Capacity = 1)");
{
  // Twelve workers on one mine: the queue at the rim is WC3-correct, but it must be a
  // queue of walkers. The ceiling is the mine's own one-load-a-second occupancy.
  const seconds = 120;
  const { gold, walked } = harvestRun(45, 12, seconds);
  const ceiling = (seconds / MINE_TIME) * GOLD_PER_TRIP;
  check("12 workers cannot out-earn the mine's issue rate", gold <= ceiling, `${gold} <= ${ceiling}`);
  const share = (gold / GOLD_PER_TRIP / walked.size) * LEG;
  check("…and every one of them still walks", Math.min(...walked.values()) > share, `min ${Math.min(...walked.values()).toFixed(0)} of ${share.toFixed(0)} units`);
}

console.log("\npast five, the extra workers WAIT OUTSIDE — beside one another, not inside one another");
for (const [n, angle] of [[8, 45], [12, 200]]) {
  // The shaft takes one worker at a time, so the line outside is the game's. What it must not
  // be is a pile: a miner ghosts for its whole round trip, and every waiter used to park on
  // the one hall-facing entrance spot — eight Peasants read as six bodies, twelve as six.
  let worst = 0;
  let mostWaiting = 0;
  const trips = new Map();
  const seconds = 90;
  const { gold } = harvestRun(angle, n, seconds, 1, (world, mine, t) => {
    for (const u of world.units.values()) {
      if (!u.worker) continue;
      if (u.inMine && !trips.has(`${u.id}@${u.inMineId}:${Math.floor(t)}`)) trips.set(`${u.id}@${u.inMineId}:${Math.floor(t)}`, u.id);
    }
    if (t < 20) return;
    const parked = [...world.units.values()].filter((u) => u.worker && !u.inMine && !u.moving && u.order === "harvest");
    mostWaiting = Math.max(mostWaiting, parked.length);
    let pairs = 0;
    for (let i = 0; i < parked.length; i++) for (let j = i + 1; j < parked.length; j++) {
      if (Math.hypot(parked[i].x - parked[j].x, parked[i].y - parked[j].y) < parked[i].radius + parked[j].radius) pairs++;
    }
    worst = Math.max(worst, pairs);
  });
  check(`${n} workers, hall ${angle}° — some of them do have to wait`, mostWaiting >= 2, `up to ${mostWaiting} parked`);
  check("…and no two of the waiting stand in one another", worst === 0, `${worst} overlapping pairs at worst`);
  const goers = new Set(trips.values());
  check("…and the line MOVES: every one of them gets its turn in the shaft", goers.size === n, `${goers.size} of ${n}`);
  check("…for no more than the mine's own rate", gold <= (seconds / MINE_TIME) * GOLD_PER_TRIP, `${gold}`);
}

console.log("\nthe Mining Duration is the Agld row's, not a literal (issue #233)");
{
  // A map's w3a may change `[Agld]` DataB "Mining Duration". A shaft that holds each load 4 s
  // issues a quarter of the shipped rate — twelve workers cannot dig past that ceiling, and
  // they bank well under what the same crew digs at the shipped 1 s.
  const SLOW = 4;
  const agld = { id: "Agld", code: "Agld", target: "none", levelData: [{ data: [12500, SLOW, 1] }] };
  const reg = new Map([["Agld", agld]]);
  const seconds = 120;
  const slow = harvestRun(45, 12, seconds, 1, null, reg);
  const fast = harvestRun(45, 12, seconds);
  const ceiling = (seconds / SLOW) * GOLD_PER_TRIP;
  check(`a ${SLOW} s shaft caps 12 workers at its own rate`, slow.gold <= ceiling && slow.gold > 0, `${slow.gold} <= ${ceiling}`);
  check("…well under the shipped 1 s mine's take", slow.gold < fast.gold / 2, `${slow.gold} vs ${fast.gold}`);
}

console.log("\nan INSANE computer is paid double for the same digging (docs/melee-ai.md)");
{
  // The one thing MELEE_INSANE gets that is not in common.ai — it never tests for the
  // constant it declares. The doubling is on the CREDIT, so the same run must take the same
  // gold OUT of the mine and put twice as much in the bank.
  const plain = harvestRun(45, 5, 60);
  const insane = harvestRun(45, 5, 60, 2);
  check("the same five workers bank twice as much", insane.gold === plain.gold * 2, `${insane.gold} vs ${plain.gold}`);
  check("…having taken exactly the same gold out of the mine", insane.mined === plain.mined, `${insane.mined} vs ${plain.mined}`);
  check("…so the mine runs dry on everybody's schedule", insane.mined < insane.gold, `mined ${insane.mined}, banked ${insane.gold}`);
  const normal = harvestRun(45, 5, 60, 1);
  check("everyone else is paid the flat rate", normal.gold === plain.gold, `${normal.gold} vs ${plain.gold}`);
}

// --- one pair of hands, one load ------------------------------------------------------
//
// A worker that takes up a load drops whatever else it was holding. The old sack kept both,
// so a Peasant sent to the mine with four lumber on its back delivered gold AND lumber at the
// hall out of one visit to one node.

/** A bare world with a mine, a tree and one worker — no round trips, just the loads. */
function loadWorld() {
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  // Stub registries, so the burrow below has a cargo hold to be recognised BY: the Orc
  // Burrow's `abilList` carries `Abun` "Burrow" and its Dataa1 is the seat count.
  const ABILS = { Abun: { code: "Abun", levelData: [{ castRange: 0, area: 0, duration: 0, data: [4] }] } };
  const UNITS = { otrb: { abilities: ["Abtl", "Abun", "Astd"] } };
  const world = new SimWorld(grid, 1, { get: (id) => ABILS[id] }, undefined, { get: (id) => UNITS[id] });
  const mine = world.addMine(MINE[0], MINE[1], 125000, MINE_R);
  const tree = world.addTree(MINE[0] + 600, MINE[1], 500);
  world.add(
    {
      id: 100, owner: 0, team: 0, typeId: "htow", x: MINE[0], y: MINE[1] + HALL_DIST, facing: 0,
      hp: 1500, maxHp: 1500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 0, turnRate: 0.6, radius: HALL_R, scale: 1, armor: 5, armorType: "fort", defUp: 0,
      weapon: null, weapons: [], oldWeapons: [], sight: 1800, nsight: 1200, baseSight: 1800,
      sightDay: 1800, sightNight: 1200, flying: false, mechanical: false, invulnerable: false,
      race: "human", isBuilding: true, foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [],
      upgrades: [], moveType: "foot", collisionSize: 72, canFlee: false, targetedAs: "structure",
      deathTime: 2, name: "Town Hall", worker: null, depotGold: true, depotLumber: true,
      castPoint: 0, castBackswing: 0,
    },
    { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: MINE[0], rallyY: MINE[1], rallyKind: "point", rallyTargetId: 0, producesUnits: true },
  );
  world.add({
    id: 1, owner: 0, team: 0, typeId: "hpea", x: MINE[0], y: MINE[1] + 400, facing: 0,
    hp: 220, maxHp: 220, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 190, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [], sight: 1400, nsight: 800, baseSight: 1400,
    sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
    race: "human", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, abilities: [],
    upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground",
    deathTime: 2, name: "Peasant", castPoint: 0, castBackswing: 0,
    worker: { gold: true, lumber: true, harvestAbility: "Ahar", lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1.1, goldPerTrip: GOLD_PER_TRIP, damagesTree: true, carryGold: 0, carryLumber: 0 },
    depotGold: false, depotLumber: false, isPeon: true,
  });
  return { world, mine, tree, worker: world.units.get(1) };
}

/** Run the world until `done()` or the clock runs out. Returns whether it happened. */
function runUntil(world, done, seconds = 90) {
  const DT = 1 / 30;
  for (let t = 0; t < seconds / DT; t++) {
    world.tick(DT);
    if (done()) return true;
  }
  return false;
}

console.log("\na worker's hands hold one thing at a time");
{
  const { world, mine, worker } = loadWorld();
  worker.worker.carryLumber = 5; // it was on the trees when the mine order came
  world.issueHarvest(worker.id, "gold", mine.id);
  const gotGold = runUntil(world, () => worker.worker.carryGold > 0);
  check("a worker that went in with lumber comes out with gold", gotGold && worker.worker.carryGold === GOLD_PER_TRIP, `${worker.worker.carryGold} gold`);
  check("…and the lumber is gone, not banked with it", worker.worker.carryLumber === 0, `${worker.worker.carryLumber} lumber`);
}
{
  const { world, tree, worker } = loadWorld();
  worker.worker.carryGold = GOLD_PER_TRIP; // pulled off the mine with a load still in hand
  world.issueHarvest(worker.id, "lumber", tree.id);
  const chopped = runUntil(world, () => worker.worker.carryLumber > 0);
  check("a worker carrying gold that starts chopping gets lumber", chopped, `${worker.worker.carryLumber} lumber`);
  check("…and drops the gold on the first chop", worker.worker.carryGold === 0, `${worker.worker.carryGold} gold`);
}

// --- Stand Down means back to WORK ----------------------------------------------------
//
// CommandStrings for `Astd`: "Causes Peons within the Burrow to return to work." Battle
// Stations is an interruption, not a re-assignment, so the job has to survive the boarding
// (SimUnit.garrisonJob) — nothing else remembers it, since climbing in cancels the order.
console.log("\nStand Down returns the crew to the job it was pulled off");
{
  const { world, mine, worker } = loadWorld();
  world.add(
    {
      id: 200, owner: 0, team: 0, typeId: "otrb", x: MINE[0] + 300, y: MINE[1] + 400, facing: 0,
      hp: 600, maxHp: 600, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 0, turnRate: 0, radius: 72, scale: 1, armor: 2, armorType: "fort", defUp: 0,
      weapon: null, weapons: [], oldWeapons: [], sight: 900, nsight: 600, baseSight: 900,
      sightDay: 900, sightNight: 600, flying: false, mechanical: false, invulnerable: false,
      race: "orc", isBuilding: true, foodCost: 0, goldCost: 0, lumberCost: 0, abilities: [],
      upgrades: [], moveType: "foot", collisionSize: 72, canFlee: false, targetedAs: "structure",
      deathTime: 2, name: "Orc Burrow", worker: null, depotGold: false, depotLumber: false,
      castPoint: 0, castBackswing: 0,
    },
    { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: MINE[0], rallyY: MINE[1], rallyKind: "point", rallyTargetId: 0, producesUnits: false },
  );
  const burrow = world.units.get(200);
  check("the burrow's hold is its `Abun` Dataa1", burrow.garrisonCap === 4, `cap ${burrow.garrisonCap}`);

  world.issueHarvest(worker.id, "gold", mine.id);
  runUntil(world, () => worker.order === "harvest" && !worker.moving, 30);
  world.issueGarrison(worker.id, burrow.id);
  const boarded = runUntil(world, () => worker.inBurrow, 60);
  check("a peon at work climbs into the burrow", boarded, `order ${worker.order}`);
  const job = worker.garrisonJob;
  check("…and its job goes in with it", !!job && job.kind === "harvest" && job.res === "gold" && job.nodeId === mine.id, JSON.stringify(job));

  check("Stand Down empties the burrow", world.unloadBurrow(burrow.id, true), "");
  check("…and puts the peon back on the mine", worker.order === "harvest" && worker.resKind === "gold" && worker.resId === mine.id, `order ${worker.order}, node ${worker.resId}`);
  check("…spending the memory as it goes", worker.garrisonJob === null, `${JSON.stringify(worker.garrisonJob)}`);

  // …and every other way out of a hold is not a command and promises nothing.
  world.issueGarrison(worker.id, burrow.id);
  runUntil(world, () => worker.inBurrow, 60);
  world.unloadBurrow(burrow.id);
  check("a plain unload leaves them standing", worker.order === "idle", `order ${worker.order}`);
}

// A worker whose way home closes behind it must RE-DECIDE, not grind.
//
// The bug: `pathTo` reports failure by returning false — it does not stand the unit down,
// because most callers want to decide that themselves. checkStuck's gatherer branch asked for
// a reroute and then ignored the answer, so a worker whose reroute came back empty was left
// with `moving` still true and last tick's dead path still on it. It walked into the
// obstruction for ever: `arriveAtNode` will not let a MOVING unit short of its goal deposit,
// and checkStuck ran the same failing search twice a second from then on. Nothing in the loop
// could end it — which is why it reads as a freeze rather than a stumble, and why it was
// reported on the RETURN leg, which ends in the tightest crowd on the map.
console.log("\na worker whose way home is shut re-decides instead of grinding");
{
  const { world, worker } = loadWorld();
  worker.worker.carryLumber = 10;
  worker.order = "return";
  worker.atNode = false;
  // Let it get right up to where the way is about to close. The wall has to go up while the
  // worker is mid-STEP toward it: further back and the route it is already on simply runs out
  // against the obstruction, which the movement tail already handles (`settle`). It is the
  // step that is REFUSED — the one the reroute is asked to replace and cannot — that had
  // nothing behind it.
  check("it sets off for the hall", runUntil(world, () => worker.y > 3160, 5), `order ${worker.order}, y ${worker.y.toFixed(0)}`);
  // Now shut the way: a wall across the whole map between the worker and the depot, which is
  // the extreme of the crowd that shuts it in a real game — every reroute from here fails.
  for (let cx = 0; cx < 160; cx++) { world.grid.block(cx, 100); world.grid.block(cx, 101); }
  const freed = runUntil(world, () => !worker.moving, 6);
  check("…and stops walking a path that goes nowhere", freed, `still moving after 6s, order ${worker.order}`);
  check("…without being sacked mid-job", worker.order === "return" || world.stashOf(0).lumber === 10, `order ${worker.order}, banked ${world.stashOf(0).lumber}`);
}

// --- the mine's latch cannot be wedged shut -------------------------------------------
//
// `SimMine.busy` is the one-worker-at-a-time latch (Agld Mining Capacity 1), and it is cleared
// by the emerge branch of the worker holding it. Anything that took that worker off its harvest
// WITHOUT the emerge — a Stop that did not come through issueOrder, a teleport, a path that
// forgot popFromMine — left it set for ever, and the rest of the crew then parked at the
// entrance "waiting its turn" for the rest of the match: standing in the mine→hall line, mining
// nothing. Reported from a Computer+ human's base. Now the latch names its holder (`busyBy`), a
// parked miner verifies the holder is still inside before it waits (mineLatchStale), and both
// Stop and teleportUnit pop a worker out of the shaft first.
console.log("\nthe mine's latch cannot be wedged shut");
{
  // A latch held by NOBODY — the state every forgotten pop left behind.
  let before = 0;
  const { gold } = harvestRun(45, 5, 70, 1, (world, mine, t) => {
    if (Math.abs(t - 10) < 1e-6) {
      before = world.stashOf(0).gold;
      mine.busy = true;
      mine.busyBy = 9999; // no such unit
    }
  });
  check("a latch held by nobody is freed and the crew keeps mining", gold - before > 30 * GOLD_PER_TRIP, `${(gold - before) / GOLD_PER_TRIP} loads in the 60 s after the wedge`);
}
{
  // A worker STOPPED mid-shaft (an Amulet of Recall's pull is the stock way): it comes out onto
  // the field, the latch is released with it, and the crew goes on.
  let stopped = null;
  let atStop = null;
  let before = 0;
  const { gold } = harvestRun(45, 5, 70, 1, (world, mine, t) => {
    if (t >= 10 && stopped === null) {
      for (const u of world.units.values()) if (u.inMine) { stopped = u; break; }
      if (!stopped) return;
      before = world.stashOf(0).gold;
      world.stop(stopped.id);
      atStop = { inMine: stopped.inMine, order: stopped.order, busy: mine.busy, busyBy: mine.busyBy };
    }
  });
  check("a worker stopped mid-shaft is on the field, idle", atStop && !atStop.inMine && atStop.order === "idle", JSON.stringify(atStop));
  check("…and the latch went with it", atStop && !atStop.busy && atStop.busyBy === 0, JSON.stringify(atStop));
  check("…so the other four keep mining", gold - before > 25 * GOLD_PER_TRIP, `${(gold - before) / GOLD_PER_TRIP} loads in the 60 s after the stop`);
}

// --- the GOBLIN SHREDDER gathers at its OWN rate ---------------------------------------
//
// `ngir`'s whole abilList is `Ahr3` "Harvest Lumber (shredder)" — an ALIAS of `Ahrl`, so it
// takes the Ghoul's worker profile (lumber only, no gold, the tree falls). What it must NOT
// take is the Ghoul's numbers: one base code ships three rate cards in AbilityData.slk, and
// the shredder's is five times the Ghoul's.
//
//     Ahrl  DataA  2  DataB  20  Dur1 1.35   the Ghoul
//     Ahr2  DataA  5  DataB  50  Dur1 1.35   the campaign Arch Ghoul
//     Ahr3  DataA 10  DataB 200  Dur1 1.35   the Goblin Shredder
//
// Ten a swing is the wiki's own description ("gathers 10 wood at a time … cuts a healthy tree
// down in 5 swings") and it is what the shredder's second WEAPON does to a tree as well
// (`ngir` targs2 = tree, 10 damage, cooldown 1.35), so the two halves of the data agree.
console.log("\nthe Goblin Shredder gathers off its own harvest row, not the Ghoul's");
{
  const { harvestAbilityOf } = require(join(REPO, ".sim-build", "src", "data", "races.js"));
  const abil = (id, code) => ({ id, code, level: 1, cooldownLeft: 0, autocastOn: false });
  check("harvestAbilityOf picks the alias a unit actually carries",
    harvestAbilityOf([abil("Ahr3", "Ahrl")]) === "Ahr3", `${harvestAbilityOf([abil("Ahr3", "Ahrl")])}`);
  check("…and a Peasant's is still `Ahar`",
    harvestAbilityOf([abil("Ahar", "Ahar"), abil("Ahrp", "Ahrp")]) === "Ahar", `${harvestAbilityOf([abil("Ahar", "Ahar")])}`);
  check("…and a unit with no harvest row has none",
    harvestAbilityOf([abil("AHtb", "AHtb")]) === null, `${harvestAbilityOf([abil("AHtb", "AHtb")])}`);

  // AbilityData.slk's two rows, verbatim: DataA lumber per swing, DataB the load, Dur1 the beat.
  const D9 = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
  const ROW = {
    Ahrl: { code: "Ahrl", levelData: [{ castRange: 116, area: 900, duration: 1.35, data: D9(2, 20) }] },
    Ahr3: { code: "Ahrl", levelData: [{ castRange: 116, area: 900, duration: 1.35, data: D9(10, 200) }] },
  };
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1, { get: (id) => ROW[id] });
  const tree = world.addTree(2560, 2560, undefined, 0); // a standard 50-lumber trunk
  // Both are built with the GHOUL's numbers as their fallbacks, exactly as the profile hands
  // them over: what separates them is only which row `harvestAbility` names.
  const gatherer = (id, harvestAbility, x) => world.add({
    id, owner: 0, team: 0, typeId: id === 1 ? "ngir" : "ugho", x, y: 2560, facing: 0,
    hp: 600, maxHp: 600, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.5, radius: 24, scale: 1, armor: 3, armorType: "heavy", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [], sight: 1400, nsight: 800, baseSight: 1400,
    sightDay: 1400, sightNight: 800, flying: false, mechanical: true, invulnerable: false,
    race: "creeps", isBuilding: false, foodCost: 4, goldCost: 375, lumberCost: 100,
    abilities: [{ id: harvestAbility, code: "Ahrl", level: 1, cooldownLeft: 0, autocastOn: false }],
    upgrades: [], moveType: "foot", collisionSize: 24, canFlee: true, targetedAs: "ground",
    deathTime: 2, name: "Goblin Shredder", castPoint: 0.3, castBackswing: 0.6,
    worker: { gold: false, lumber: true, harvestAbility, lumberCapacity: 20, baseLumberCapacity: 20,
      lumberPerChop: 2, chopPeriod: 1.35, goldPerTrip: 0, damagesTree: true, deliversInPlace: false,
      minesInRing: false, carryGold: 0, carryLumber: 0 },
    depotGold: false, depotLumber: false, isPeon: false,
  });
  const shred = gatherer(1, "Ahr3", 2400);
  const ghoul = gatherer(2, "Ahrl", 2700);
  check("the shredder's load is its own row's 200", shred.worker.lumberCapacity === 200, `${shred.worker.lumberCapacity}`);
  check("…and its swing its own row's 10", shred.worker.lumberPerChop === 10, `${shred.worker.lumberPerChop}`);
  check("…while the Ghoul beside it still carries 20", ghoul.worker.lumberCapacity === 20, `${ghoul.worker.lumberCapacity}`);
  check("…two at a time", ghoul.worker.lumberPerChop === 2, `${ghoul.worker.lumberPerChop}`);
  check("…and both keep the row's 1.35 s beat", shred.worker.chopPeriod === 1.35 && ghoul.worker.chopPeriod === 1.35,
    `${shred.worker.chopPeriod} / ${ghoul.worker.chopPeriod}`);

  // Five swings to fell a 50-lumber trunk, and nothing hauled yet: 50 is a quarter of the load.
  world.issueHarvest(shred.id, "lumber", tree.id);
  const felled = runUntil(world, () => !world.trees.has(tree.id), 60);
  check("it fells a standard tree", felled, "still standing after 60 s");
  check("…having taken the whole 50 into its arms, with room to spare",
    shred.worker.carryLumber === 50, `${shred.worker.carryLumber} lumber`);
  check("…so it is still in the forest, not walking a load home", shred.order === "harvest", `order ${shred.order}`);

  // A tree's life IS its wood: an axe does `Har1` "Damage to Tree", so a map that gives its trees
  // 99 999 life (Founders of the North, war3map.w3b `bhps`) keeps its forest whatever is cut in it,
  // and one a Flame Strike has half burned has half its chops left.
  const ever = world.addTree(2560, 2900, 99999, 0);
  world.issueHarvest(shred.id, "lumber", ever.id);
  runUntil(world, () => ever.hp <= 99999 - 100, 60);
  check("a tree with 99 999 life gives wood and stands", world.trees.has(ever.id) && ever.hp <= 99999 - 100 && ever.hp > 99000, `hp ${ever.hp}`);
  const burnt = world.addTree(2700, 2250, undefined, 0);
  world.damageTreesInArea(burnt.x, burnt.y, 10, 30);
  let swings = 0, last = burnt.hp;
  world.issueHarvest(ghoul.id, "lumber", burnt.id);
  runUntil(world, () => { if (burnt.hp < last) { swings++; last = burnt.hp; } return !world.trees.has(burnt.id); }, 60);
  check("a tree burned down to 20 falls to ten of a Ghoul's chops", !world.trees.has(burnt.id) && swings === 10, `${swings} chops, hp ${burnt.hp}`);
}

// --- SPAM RIGHT-CLICK does not chop faster (issue #155) -------------------------------
//
// Every harvest order used to reset the job, and a fresh job's first wood lands at the
// weapon's DAMAGE POINT (0.433 s for a Peasant) rather than a whole `Dur1` (1.1 s) after the
// last. Clicking the tree faster than the beat therefore banked lumber faster than the beat.
// Three ways to click: the same tree again, two trees in reach turn about, and Stop + click.

/** A melee slot, both halves set (see sim-attack-order-test's WEAPON). */
const SLOT = (over = {}) => ({
  enabled: true, targets: ["ground", "structure"], ranged: false,
  damage: 4, baseDamage: 4, dice: 1, baseDice: 1, sides: 2,
  cooldown: 2, baseCooldown: 2, range: 90, baseRange: 90, rangeBuffer: 250,
  damagePoint: 0.433, baseDamagePoint: 0.433, backswing: 0.567, baseBackswing: 0.567,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 0, attackType: "normal", missileArt: "", missileSpeed: 0,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0, ...over,
});

/** One Peasant beside two trees, armed with its real `hpea` slots (the chop lands at the
 *  weapon's 0.433 damage point), with a sack big enough never to walk home. */
function chopWorld() {
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  const a = world.addTree(2560, 2560, 5000);
  const b = world.addTree(2560, 2624, 5000);
  const weapons = [SLOT(), SLOT({ targets: ["tree"], damage: 0, baseDamage: 0, sides: 1, cooldown: 1.1, baseCooldown: 1.1, range: 66, baseRange: 66 })];
  const u = world.add({
    id: 1, owner: 0, team: 0, typeId: "hpea", x: 2480, y: 2592, facing: 0,
    hp: 220, maxHp: 220, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 190, turnRate: 3, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: weapons[0], weapons, oldWeapons: weapons, sight: 1400, nsight: 800, baseSight: 1400,
    sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
    race: "human", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, abilities: [],
    upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground",
    deathTime: 2, name: "Peasant", castPoint: 0, castBackswing: 0,
    worker: { gold: true, lumber: true, lumberCapacity: 100000, baseLumberCapacity: 100000, lumberPerChop: 1, chopPeriod: 1.1, damagesTree: true, carryGold: 0, carryLumber: 0 },
    depotGold: false, depotLumber: false, isPeon: true,
  });
  return { world, a, b, u };
}

/** Chop for `seconds`, calling `click(world, u, a, b, n)` every `every` seconds once the
 *  first wood is in. Returns the lumber cut after that point. */
function chopRun(seconds, every, click) {
  const { world, a, b, u } = chopWorld();
  world.issueHarvest(u.id, "lumber", a.id);
  const DT = 1 / 30;
  if (!runUntil(world, () => u.worker.carryLumber > 0, 20)) return -1;
  const start = u.worker.carryLumber;
  let next = every, n = 0;
  for (let t = 0; t < seconds / DT; t++) {
    if (click && t * DT >= next) { click(world, u, a, b, n++); next += every; }
    world.tick(DT);
  }
  return u.worker.carryLumber - start;
}

console.log("\nspam-clicking a tree does not chop any faster (issue #155)");
{
  const SECONDS = 30;
  const beat = chopRun(SECONDS, 0, null);
  check("left alone, a Peasant chops on its 1.1 s beat", beat >= 26 && beat <= 28, `${beat} chops in ${SECONDS} s`);
  const same = chopRun(SECONDS, 0.3, (w, u, a) => w.issueHarvest(u.id, "lumber", a.id));
  check("…clicking the same tree every 0.3 s is no faster", same <= beat, `${same} chops against ${beat}`);
  check("…and no slower either — the swing in progress is not thrown away", same >= beat - 1, `${same} chops against ${beat}`);
  const swap = chopRun(SECONDS, 0.5, (w, u, a, b, n) => w.issueHarvest(u.id, "lumber", n % 2 ? a.id : b.id));
  check("…nor turn about between two trees in reach", swap <= beat, `${swap} chops against ${beat}`);
  const stop = chopRun(SECONDS, 0.5, (w, u, a) => { w.stop(u.id); w.issueHarvest(u.id, "lumber", a.id); });
  check("…nor Stop and click again", stop <= beat, `${stop} chops against ${beat}`);
}

// --- the ATTACK command on a tree -------------------------------------------------------
//
// A right-click on a tree gathers; A + a click on one swings the unit's tree-capable WEAPON at
// the trunk's hit points. `[ugho] targs2=tree dmgplus2=0 dice2=2 sides2=1 cool2=1.35`: two a
// blow against a 50-HP trunk is 25 blows, and not one piece of lumber.
console.log("\nthe Attack command fells a tree with the weapon that may strike one");
{
  const W = 160, H = 160;
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const world = new SimWorld(grid, 1);
  const tree = world.addTree(2560, 2560, undefined, 0);
  const ghoulSlots = [
    SLOT({ damage: 10, baseDamage: 10, dice: 2, baseDice: 2, sides: 2, cooldown: 1.3, baseCooldown: 1.3, damagePoint: 0.39, baseDamagePoint: 0.39 }),
    SLOT({ targets: ["tree"], damage: 0, baseDamage: 0, dice: 2, baseDice: 2, sides: 1, cooldown: 1.35, baseCooldown: 1.35, range: 66, baseRange: 66 }),
  ];
  const spec = (id, x, weapons, typeId) => ({
    id, owner: 0, team: 0, typeId, x, y: 2400, facing: 0,
    hp: 340, maxHp: 340, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 3, radius: 16, scale: 1, armor: 0, armorType: "heavy", defUp: 0,
    weapon: weapons[0] ?? null, weapons, oldWeapons: weapons, sight: 1400, nsight: 800, baseSight: 1400,
    sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
    race: "undead", isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [],
    upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground",
    deathTime: 2, name: typeId, castPoint: 0, castBackswing: 0, worker: null,
    depotGold: false, depotLumber: false,
  });
  const ghoul = world.add(spec(1, 2400, ghoulSlots, "ugho"));
  const footman = world.add(spec(2, 2700, [SLOT()], "hfoo"));
  check("a Footman has no weapon for a tree, so the order is refused", !world.issueAttackTree(footman.id, tree.id));
  check("a Ghoul takes it", world.issueAttackTree(ghoul.id, tree.id), ghoul.order);
  const swingsAt = ghoul.swingSeq;
  const felled = runUntil(world, () => !world.trees.has(tree.id), 60);
  const swings = ghoul.swingSeq - swingsAt;
  check("…and fells the tree", felled, `hp ${tree.hp} after 60 s`);
  check("…with its tree slot's 2 a blow: 25 swings for 50 HP", swings === 25, `${swings} swings`);
  check("…banking no lumber", world.stashOf(0).lumber === 0, `${world.stashOf(0).lumber}`);
  runUntil(world, () => false, 0.1);
  check("…and stands down once it is gone", ghoul.order === "idle", ghoul.order);
}

console.log("\nupkeep taxes MINED gold by the food a player uses (classic.battle.net basics: 100/70/40 %)");
{
  const { upkeepBands, setMapMiscOverlay } = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));
  check("the bands are 0-50 / 51-80 / 81-100 at 100 / 70 / 40 %",
    JSON.stringify(upkeepBands()) === JSON.stringify([{ from: 0, to: 50, income: 100, lumberIncome: 100 }, { from: 51, to: 80, income: 70, lumberIncome: 100 }, { from: 81, to: 100, income: 40, lumberIncome: 100 }]),
    JSON.stringify(upkeepBands()));
  const at = (food) => harvestRun(45, 5, 60, 1, (w, _m, t) => { if (t === 0) w.foodUsedOf = () => food; });
  const none = at(50), low = at(51), high = at(81);
  // The same digging each time (a load still being carried when the run ends is dug and not
  // banked, so the untaxed run is the yardstick, not the mine).
  const plain = harvestRun(45, 5, 60);
  check("at 50 food a ten-gold load banks ten", none.gold === plain.gold, `${none.gold} vs ${plain.gold}`);
  check("at 51 it banks seven", low.gold * 10 === plain.gold * 7, `${low.gold} vs ${plain.gold}`);
  check("at 81 it banks four", high.gold * 10 === plain.gold * 4, `${high.gold} vs ${plain.gold}`);
  check("…having dug the same gold", low.mined === plain.mined && high.mined === plain.mined, `${low.mined}, ${high.mined} vs ${plain.mined}`);
  // A map's war3mapMisc.txt may restate the tax: Test of Balance's single 0.00 turns it off.
  setMapMiscOverlay(new Map([["UpkeepGoldTax", "0.00"]]));
  const untaxed = at(90);
  setMapMiscOverlay(null);
  check("a map's UpkeepGoldTax=0.00 banks every load whole", untaxed.gold === plain.gold, `${untaxed.gold} vs ${plain.gold}`);
}

console.log("\na rally to a tree since felled sends the worker to the nearest one left standing");
{
  let w = null;
  harvestRun(0, 1, 0.1, 1, (world) => { w = world; });
  const id = 1;
  // The rallied tree, two neighbours, and a tree beside the WORKER that must not win: the
  // search is around the flag, not around the hall.
  const rallied = w.addTree(1008, 1008), near = w.addTree(1136, 1008);
  w.addTree(1520, 1008);
  const u = w.units.get(id);
  w.addTree(Math.round(u.x / 32) * 32 + 240, Math.round(u.y / 32) * 32 + 240);
  w.fellTree(rallied.id);
  check("the order is taken", w.issueHarvestNear(id, rallied.x, rallied.y));
  check("…on the tree nearest the flag", u.order === "harvest" && u.resKind === "lumber" && u.resId === near.id, `${u.order} ${u.resId}, wanted ${near.id}`);
  check("with no forest near the flag it is refused, and the caller walks to the spot", !w.issueHarvestNear(id, 100000, 100000));
  u.worker.lumber = false;
  check("a worker that cuts no lumber is refused", !w.issueHarvestNear(id, rallied.x, rallied.y));
}

console.log("\na worker on the loop walks through everybody from its first trip HOME, and any order ends it");
{
  // Hitman's ghosting video (youtu.be/N8srYJ2lROg): the first way out is walked solid, every trip
  // after the first load is not, for wood and gold alike.
  const DT = 1 / 20;
  const set = (n, tree = [1800, 1000]) => {
    const world = new SimWorld(new PathingGrid({ width: 160, height: 160, flags: new Uint8Array(160 * 160) }, [0, 0]), 1);
    const body = (id, x, y, over) => world.add({
      id, owner: 0, team: 0, typeId: "hpea", x, y, facing: 0, hp: 220, maxHp: 220, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
      speed: 190, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [],
      sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800, flying: false, mechanical: false, invulnerable: false,
      race: "human", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
      collisionSize: 16, canFlee: true, targetedAs: "ground", deathTime: 2, name: "Peasant", castPoint: 0, castBackswing: 0,
      worker: { gold: true, lumber: true, lumberCapacity: 2, baseLumberCapacity: 2, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 },
      depotGold: false, depotLumber: false, isPeon: true, ...over,
    });
    body(100, 1000, 1000, { speed: 0, radius: 64, worker: null, depotGold: true, depotLumber: true, name: "hall" });
    const t = world.addTree(tree[0], tree[1]);
    const men = [];
    for (let i = 0; i < n; i++) men.push(body(1 + i, 1300, 1000 + i * 64, {}));
    return { world, body, t, men };
  };
  const until = (world, f, max = 60) => { for (let i = 0; i < max / DT && !f(); i++) world.tick(DT); return f(); };
  const { world, body, t, men: [a, b] } = set(2);
  world.issueHarvest(a.id, "lumber", t.id);
  world.tick(DT);
  check("the first way out is walked solid", !a.noCollision);
  check("…and it is a ghost once it has wood to take home", until(world, () => a.order === "return") && a.noCollision);
  // A wall of bodies right across its way home: it walks through them.
  for (let i = 0; i < 9; i++) { body(20 + i, 1500, 872 + i * 32, { worker: null }); world.issueHold(20 + i); }
  const y0 = a.y;
  check("a line of Footmen across the way does not turn it aside", until(world, () => a.x < 1400, 6) && Math.abs(a.y - y0) < 24, `${Math.abs(a.y - y0).toFixed(0)} aside`);
  check("…and it is still one on the way back out", until(world, () => a.order === "harvest" && a.x > 1200) && a.noCollision);
  world.stop(a.id);
  check("a Stop gives it its body back", !a.noCollision);

  check("an idle worker with nothing in its hands has nothing to return", !world.issueReturnResources(b.id));

  // …and a crew of ghosts on ONE tree stands round it rather than in one another.
  const crew = set(4);
  for (const m of crew.men) crew.world.issueHarvest(m.id, "lumber", crew.t.id);
  let stacked = 0, pairs = 0;
  for (let i = 0; i < 60 / DT; i++) {
    crew.world.tick(DT);
    const at = crew.men.filter((m) => m.working && m.noCollision);
    for (const m of at) for (const o of at) if (m.id < o.id) { pairs++; if (Math.hypot(m.x - o.x, m.y - o.y) < 16) stacked++; }
  }
  check("four of them on one tree chop from four sides", pairs > 100 && stacked === 0, `${stacked} of ${pairs}`);

  // The trick: one laden, one empty, on one spot, both told to Return Goods.
  const s = set(2);
  const [p, q] = s.men;
  s.world.issueHarvest(p.id, "lumber", s.t.id);
  s.world.issueHarvest(q.id, "lumber", s.t.id);
  until(s.world, () => p.order === "harvest" && p.noCollision && q.noCollision && p.x > 1250);
  p.x = q.x = 1450; p.y = q.y = 1000;
  p.worker.carryLumber = 2; q.worker.carryLumber = 0;
  p.order = "return"; q.order = "harvest"; q.atNode = q.working = false;
  check("the empty one takes the order as well", s.world.issueReturnResources(p.id) && s.world.issueReturnResources(q.id));
  check("…both are solid again", !p.noCollision && !q.noCollision);
  for (let i = 0; i < 5; i++) s.world.tick(DT);
  const gap = Math.hypot(p.x - q.x, p.y - q.y);
  check("…and thrown apart at once", gap >= 31, `${gap.toFixed(0)} after a quarter second`);
  for (let i = 0; i < 20; i++) s.world.tick(DT);
  check("…the laden one to the hall, the empty one to its tree", p.x < 1400 && q.x > 1500 && q.order === "harvest", `${p.x.toFixed(0)} / ${q.x.toFixed(0)}`);

  // Ghosts stopped on top of a standing body make room for themselves at once.
  const g = set(1);
  const m = g.men[0];
  g.world.issueHarvest(m.id, "lumber", g.t.id);
  until(g.world, () => m.order === "return");
  const wall = g.body(30, 1500, 1000, { worker: null });
  g.world.issueHold(30);
  g.world.tick(DT);
  m.x = 1504; m.y = 1000;
  g.world.stop(m.id);
  const off = Math.hypot(m.x - wall.x, m.y - wall.y);
  check("a ghost stopped on a body is put down beside it", off >= 31, `${off.toFixed(0)}`);
}

console.log("\na worker shut in works nothing from afar");
for (const laden of [false, true]) {
  // Walled in 900 from the mine and the hall. Out of tries, he was taken for one standing at his node,
  // and was in the shaft (or had banked his load) the same instant.
  const grid = new PathingGrid({ width: 160, height: 160, flags: new Uint8Array(160 * 160) }, [0, 0]);
  const block = (x, y) => { for (let j = -4; j < 4; j++) for (let i = -4; i < 4; i++) grid.block(x / CELL + i, y / CELL + j); };
  block(2560, 2560);
  block(1600, 2560);
  for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (Math.max(Math.abs(x), Math.abs(y)) === 4) grid.block(65 + x, 110 + y);
  const world = new SimWorld(grid, 1);
  const mine = world.addMine(2560, 2560, 12500, MINE_R);
  const body = (o) => ({
    owner: 0, team: 0, race: "human", facing: 0, hp: 1500, maxHp: 1500, mana: 0, maxMana: 0, speed: 0, turnRate: 0.6, radius: 128, flying: false, flyHeight: 0,
    sightDay: 1400, sightNight: 800, armor: 0, armorType: "medium", weapons: [], oldWeapons: [], castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot",
    worker: null, depotGold: false, depotLumber: false, ...o,
  });
  world.add(body({ id: 100, typeId: "htow", x: 1600, y: 2560, targetedAs: "structure", depotGold: true, depotLumber: true }),
    { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0, producesUnits: false });
  const p = world.add(body({
    id: 1, typeId: "hpea", x: 65 * CELL, y: 110 * CELL, speed: 190, radius: 16,
    worker: { gold: true, lumber: true, lumberCapacity: 10, baseLumberCapacity: 10, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: laden ? 10 : 0, carryLumber: 0 },
  }), null, { abilities: [], isPeon: true });
  world.issueHarvest(1, "gold", mine.id);
  const before = world.stashOf(0).gold;
  let jump = 0, entered = false;
  const run = (seconds) => { for (let t = 0; t < seconds; t += 0.05) { const [x, y] = [p.x, p.y]; world.tick(0.05); jump = Math.max(jump, Math.hypot(p.x - x, p.y - y)); entered ||= p.inMine; } };
  run(30);
  check(`${laden ? "laden" : "empty"}, he stays where he is`, !entered && world.stashOf(0).gold === before && jump < 32, `moved ${jump.toFixed(0)} at most in a step`);
  for (let y = -4; y <= 4; y++) grid.unblock(61, 110 + y);
  run(40);
  check("…and goes to work when a way opens", world.stashOf(0).gold > before, `${world.stashOf(0).gold - before} banked`);
}

console.log(failed ? `\nharvest: ${failed} check(s) FAILED` : "\nharvest: all checks passed");
process.exit(failed ? 1 : 0);
