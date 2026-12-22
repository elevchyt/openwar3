// Headless checks on SHARED CONTROL (issue #397), at the one door every command passes:
// `Authority.execute`.
//
//   • An ally's units are COMMANDED by whoever their owner has granted control to. The grant
//     comes in two levels, read off the alliance matrix through `Authority.controlGrant`:
//       - PLAIN (`ALLIANCE_SHARED_CONTROL`, the Allies dialog's box) moves the units. It does
//         not cover the owner's buildings, so it can neither build nor train.
//       - FULL (`ALLIANCE_SHARED_ADVANCED_CONTROL`, which blizzard.j's
//         `ShareEverythingWithTeam` adds for a leaver's team) runs the economy too. The bill
//         goes to the OWNER's bank, never to the bank of the player giving the order.
//   • The OWNER's word wins a tie: an ally's order in the same step as the owner's is refused.
//   • An ally's accepted order leaves `commandedBy` on the unit (the owner's ring is then
//     drawn dotted), and the owner's next order clears it.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { TechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
const { UpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));
const { UnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { Authority } = require(join(REPO, ".sim-build", "src", "game", "authority.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- the smallest world: a Barracks, a Footman and a Farm, as sim-production-test builds it ---
const unit = (id, over) => ({
  id, name: id, isHero: false, isBuilding: false, goldCost: 0, lumberCost: 0, buildTime: 10,
  foodUsed: 0, foodMade: 0, ...over,
});
const units = new UnitRegistry(new Map([
  ["hbar", unit("hbar", { isBuilding: true })],
  ["hhou", unit("hhou", { isBuilding: true, foodMade: 12 })],
  ["hfoo", unit("hfoo", { goldCost: 135, lumberCost: 0, buildTime: 20, foodUsed: 2 })],
]));
const techNode = (id, over = {}) => [id, {
  id, name: id, requiresTiers: [[]], requiresAmount: [], dependencyOr: [], trains: [], researches: [],
  builds: [], upgrade: [], makeitems: [], sellitems: [], sellunits: [], revive: false, ...over,
}];
const tech = new TechRegistry(new Map([techNode("hbar", { trains: ["hfoo"] }), techNode("hhou"), techNode("hfoo")]));
const upgrades = new UpgradeRegistry(new Map());

let world, authority, nextId;
/** `grants[owner][player]`: 0 none, 1 plain, 2 full — the matrix `RtsController` reads. */
let grants;
function newWorld() {
  const grid = new PathingGrid({ width: 32, height: 32, flags: new Uint8Array(32 * 32) }, [0, 0]);
  world = new SimWorld(grid, 1, undefined, undefined, units, tech, upgrades);
  authority = new Authority(world, units, { get: () => undefined }, tech, upgrades);
  grants = {};
  authority.controlGrant = (owner, player) => grants[owner]?.[player] ?? 0;
  nextId = 1;
  world.initStash(0, 1000, 1000);
  world.initStash(1, 1000, 1000);
}
const grant = (owner, player, level) => ((grants[owner] ??= {})[player] = level);
function building(typeId, owner) {
  const u = {
    id: nextId++, owner, team: 0, typeId, hp: 100, x: 0, y: 0,
    building: { queue: [], constructionLeft: 0, buildTimeTotal: 0, builderIds: [], goldCost: 0, lumberCost: 0 },
  };
  world.units.set(u.id, u);
  world.tech.invalidate();
  return u;
}
function soldier(typeId, owner) {
  const u = { id: nextId++, owner, team: 0, typeId, hp: 100, x: 0, y: 0 };
  world.units.set(u.id, u);
  world.tech.invalidate();
  return u;
}
const train = (player, b) => authority.execute(player, { c: "train", buildingId: b.id, unitId: "hfoo" });

console.log("\n-- the two levels: what a grant lets the ally do ----------------------------------");

{
  newWorld();
  const barracks = building("hbar", 0);
  building("hhou", 0);
  const footman = soldier("hfoo", 0);
  check("no grant: the ally commands nothing of ours", authority.commands(1, footman.id), false);
  check("…and may not train in our Barracks", train(1, barracks), false);

  grant(0, 1, 1);
  check("plain: the ally commands our Footman", authority.commands(1, footman.id), true);
  check("…but not our Barracks", authority.commands(1, barracks.id), false);
  check("…and manages nothing", authority.manages(1, footman.id), false);
  check("…so a train there is refused", train(1, barracks), false);
  check("…and nobody was charged", [world.stashOf(0).gold, world.stashOf(1).gold], [1000, 1000]);

  grant(0, 1, 2);
  check("full: the ally manages our Barracks", authority.manages(1, barracks.id), true);
  check("…and trains in it", train(1, barracks), true);
  check("…on OUR bank, not its own", [world.stashOf(0).gold, world.stashOf(1).gold], [865, 1000]);
  check("…into our queue", barracks.building.queue.length, 1);

  check("a grant runs one way: we command nothing of the ally's", authority.commands(0, soldier("hfoo", 1).id), false);
}

console.log("\n-- the owner's word wins, and an ally's order marks the unit ----------------------");

{
  newWorld();
  building("hhou", 0);
  const footman = soldier("hfoo", 0);
  grant(0, 1, 1);
  // A `stop` needs nothing of the fixture but the unit: it is the order, not the walking,
  // that is being judged here.
  const stop = (player) => authority.execute(player, { c: "order", unitId: footman.id, order: { kind: "stop" }, queued: false });

  check("the ally's order takes", stop(1), true);
  check("…and marks the unit as the ally's to drive", footman.commandedBy, 1);
  check("the owner's order takes", stop(0), true);
  check("…and clears the mark", footman.commandedBy, undefined);
  check("an ally's order in the SAME step is refused", stop(1), false);
  check("…and leaves no mark", footman.commandedBy, undefined);
  check("…but the mark is no bar to the owner's card meanwhile", authority.commands(0, footman.id), true);
  world.elapsed += 1 / 60;
  check("a step later the ally's order takes again", stop(1), true);
  check("…and marks it again", footman.commandedBy, 1);
}

console.log("\n-- nobody is handed a neutral's units -----------------------------------------------");

{
  newWorld();
  const creep = soldier("hfoo", -1);
  grant(-1, 1, 2);
  check("a neutral owner's grant commands nothing", authority.commands(1, creep.id), false);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall shared-control checks passed");
