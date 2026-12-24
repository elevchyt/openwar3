// Headless check of WHERE A TRAINED SHIP IS PUT, and what a dock does with nowhere to put it.
//
// A unit that floats is set down on water. A dock too far from any never delivers it: the job
// stays at the head of the queue and its owner is told "A newly constructed unit has no room to
// be placed." (CommandStrings.txt [Errors] `Buildingblocked`). Reported from Founders of the
// North, whose Sea Dock may be founded on land near the shore: the original's ships came out in
// the water or, from too far inland, never; ours came out on the grass.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, moveDomain, TRAIN_REACH } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { UnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { MoveType } = require(join(REPO, ".sim-build", "src", "data", "enums.js"));

let failed = 0;
const check = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const type = (id, over) => [id, { id, name: id, isHero: false, isBuilding: false, goldCost: 0, lumberCost: 0, buildTime: 1, foodUsed: 0, foodMade: 0, abilities: [], ...over }];
const units = new UnitRegistry(new Map([
  type("hshy", { isBuilding: true, moveType: MoveType.Float }),
  type("hdes", { moveType: MoveType.Float, collision: 48 }),
  type("hfoo", { moveType: MoveType.Foot, collision: 31 }),
  type("hgry", { moveType: MoveType.Fly, collision: 48 }),
]));

// Land (0x40) west of cell 60, shallows (0x08) east of it.
const W = 96, H = 64;
const flags = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) flags[y * W + x] = x < 60 ? 0x40 : 0x08;

/** A dock centred on this cell with one unit in its queue, run for `seconds`. */
function dock(cell, unitId, seconds = 3, water = true) {
  const grid = new PathingGrid({ width: W, height: H, flags: water ? flags.slice() : new Uint8Array(W * H).fill(0x40) }, [0, 0]);
  const w = new SimWorld(grid, 1, undefined, undefined, units);
  const b = w.add({
    id: 1, owner: 0, team: 0, race: "human", typeId: "hshy", x: cell * 32, y: 32 * 32, facing: 0, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 0, turnRate: 0, radius: 50, flying: false, flyHeight: 0, sightDay: 0, sightNight: 0, armor: 0, armorType: "fort", mechanical: true, invulnerable: false,
    worker: null, weapons: [], depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
  });
  b.building = { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: b.x, rallyY: b.y - 200, rallyKind: "none", rallyTargetId: 0, producesUnits: true };
  w.enqueueTrain(1, unitId, 1);
  const run = (s) => { for (let i = 0; i < s * 60; i++) w.tick(1 / 60); };
  run(seconds);
  return { w, b, run, made: () => w.drainTrained().map((t) => t.unitId), queued: () => b.building.queue.length, told: () => w.drainRefusals().map((r) => r.key) };
}

console.log("\nthe medium a type is set down in");
check("a ship on water, a walker and a flyer over open ground", [MoveType.Float, MoveType.Foot, MoveType.Fly, undefined].map(moveDomain), ["water", "ground", "ground", "ground"]);

console.log("\na dock near the water");
{
  const d = dock(50, "hdes");
  check("the ship is delivered, and nobody is told anything", [d.made(), d.queued(), d.told()], [["hdes"], 0, []]);
}

console.log("\na dock with no water in reach");
{
  const d = dock(60 - TRAIN_REACH - 4, "hdes");
  check("the ship stays in the queue", [d.made(), d.queued()], [[], 1]);
  check("…its owner is told once, however long it waits", d.told(), ["Buildingblocked"]);
  d.run(5);
  check("…and not again", [d.made(), d.queued(), d.told()], [[], 1, []]);
  d.b.x = 50 * 32; // the way out opens
  d.run(1.1);
  check("…and it is delivered as soon as there is room", [d.made(), d.queued()], [["hdes"], 0]);
}
check("no water on the map at all: the same", ((d) => [d.made(), d.queued()])(dock(30, "hdes", 3, false)), [[], 1]);
check("a walker or a flyer from the same building is not held", ["hfoo", "hgry"].map((id) => dock(20, id).made()), [["hfoo"], ["hgry"]]);

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall ship-training checks passed");
