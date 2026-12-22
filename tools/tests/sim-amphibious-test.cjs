// Headless check of AMPHIBIOUS pathing — `movetp` = "amph" in Units\UnitData.slk: every Naga
// (Myrmidon, Siren, Snap Dragon, Royal Guard, the Dragon Turtle), Illidan's Naga form `Eevi`,
// the Sea Turtles. Their own Ubertips say "Heavy melee amphibious unit", and UI\TriggerData.txt
// lists it as a pathing type of its own (PATHING_TYPE_AMPHIBIOUSPATHING): the body walks the land
// a Footman walks AND the deep water a ship sails. Only what refuses both — a cliff, the border —
// stops it.
//
// The Brothers Stormrage (NightElfX08) is what this is for. Illidan's Naga start on an island in
// the north-east; Player 4's undead base, which the chapter is won by razing, is across deep
// water. Read as foot soldiers the Naga had no way off the island, so the undead ground down
// Malfurion's base while Illidan's army stood on the beach, and the chapter was lost.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, pathDomain } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const UNITS = {
  nmyr: { id: "nmyr", abilities: [], moveType: "amph" }, // Naga Myrmidon
  hfoo: { id: "hfoo", abilities: [], moveType: "foot" },
  etrs: { id: "etrs", abilities: [], moveType: "float" },
};
const abilities = { get: () => undefined };
const unitReg = { get: (id) => UNITS[id] };

// As NightElfX08's own wpm spells them: 0x40 land (NoWater set), 0x0a deep water (Unwalkable
// set), 0x00 shallows (neither), 0xca a cliff (both). Land on the left, deep sea in the middle,
// an island on the right; a cliff wall cuts the top rows off.
const LAND = 0x40, SEA = 0x0a, SHALLOW = 0x00, CLIFF = 0xca;
const F = new Uint8Array(64 * 64).fill(SEA);
for (let cy = 0; cy < 64; cy++) for (let cx = 0; cx < 20; cx++) F[cy * 64 + cx] = LAND;
for (let cy = 0; cy < 64; cy++) for (let cx = 44; cx < 64; cx++) F[cy * 64 + cx] = LAND; // the island
for (let cy = 0; cy < 64; cy++) F[cy * 64 + 20] = SHALLOW; // the beach
for (let cx = 0; cx < 64; cx++) F[50 * 64 + cx] = CLIFF; // a wall nothing that walks or swims crosses
const grid = new PathingGrid({ width: 64, height: 64, flags: F }, [0, 0]);
const world = new SimWorld(grid, 1, abilities, undefined, unitReg);

console.log("the amphibious domain is the land AND the water, and neither cliff nor border");
{
  check("land", grid.walkable(5, 10, "amphibious"), true);
  check("deep sea", grid.walkable(30, 10, "amphibious"), true);
  check("shallows", grid.walkable(20, 10, "amphibious"), true);
  check("a cliff", grid.walkable(30, 50, "amphibious"), false);
  check("(a Footman still cannot swim)", grid.walkable(30, 10), false);
  check("(a ship still cannot beach)", grid.walkable(5, 10, "water"), false);
  check("land and island are ONE region to a Naga", grid.regionAt(5, 10, "amphibious") === grid.regionAt(50, 10, "amphibious"), true);
  check("…and two to a Footman", grid.regionAt(5, 10) === grid.regionAt(50, 10), false);
  check("…while the cliff still parts the map", grid.regionAt(5, 10, "amphibious") === grid.regionAt(5, 55, "amphibious"), false);
}

let nextId = 1;
function body(typeId, x, y) {
  return world.add(
    {
      id: nextId++, typeId, owner: 0, team: 0, race: "naga", x, y, prevX: x, prevY: y, facing: 0,
      speed: 300, turnRate: 0.6, radius: 16, flying: false, flyHeight: 0, sightDay: 1400,
      sightNight: 800, hp: 500, maxHp: 500, mana: 0, maxMana: 0, armor: 0, baseArmor: 0,
      baseMaxHp: 500, baseMaxMana: 0, baseSpeed: 300, weapons: [], attackType: "normal",
      armorType: "medium", food: 0, foodMade: 0, goldCost: 0, lumberCost: 0, buildTime: 0,
      worker: null, abilities: [], buffs: [], inventory: [], footprint: 1, hasReservation: false,
      detectRadius: 0, isSummon: false, depotGold: false, depotLumber: false,
    },
    null,
  );
}

console.log("a Naga swims from the mainland to the island; a Footman cannot");
{
  const naga = body("nmyr", 300, 320);
  const foot = body("hfoo", 300, 420);
  check("the Naga is amphibious (off its type's movetp)", naga.amphibious, true);
  check("…and searches the amphibious domain", pathDomain(naga), "amphibious");
  check("the Footman is not", pathDomain(foot), "ground");
  const [gx, gy] = grid.cellToWorld(54, 10);
  world.issueMove(naga.id, gx, gy);
  world.issueMove(foot.id, gx, gy + 100);
  let swam = false;
  for (let i = 0; i < 60 * 20; i++) {
    world.tick(1 / 60);
    const [cx, cy] = grid.worldToCell(naga.x, naga.y);
    if (grid.walkable(cx, cy, "water") && !grid.walkable(cx, cy)) swam = true;
  }
  check("the Naga crossed the deep water", swam, true);
  check("…and stands on the island", Math.hypot(naga.x - gx, naga.y - gy) < 64, true);
  check("the Footman stayed on the mainland", foot.x < 21 * 32, true);
}

console.log("a Naga stopped in deep water stays there — it is not stuck");
{
  const [sx, sy] = grid.cellToWorld(32, 20);
  const naga = body("nmyr", sx, sy);
  for (let i = 0; i < 60 * 3; i++) world.tick(1 / 60);
  check("not pushed ashore by the unstick watchdog", Math.hypot(naga.x - sx, naga.y - sy) < 32, true);
}

// SUBMERGE goes DOWN only in deep water ([Errors] Cantsubmergethere "Unable to submerge there.";
// the Naga models author the dive only as "MORPH swim"); surfacing is never refused.
console.log("Submerge: only in deep water, and surfacing anywhere");
{
  const def = { id: "Asb1", code: "ANsu", target: "none", targetFlags: [], levelData: [{ dataStr: ["nmyr", "1"], summon: "nmys" }] };
  const sub = (b) => { b.abilities = [{ id: "Asb1", code: "ANsu", level: 1, cooldownLeft: 0, autocastOn: false, def }]; return b; };
  const onLand = sub(body("nmyr", 300, 600));
  const atSea = sub(body("nmyr", 1000, 600));
  const shallows = sub(body("nmyr", 20 * 32, 600)); // a body is anchored on a cell corner
  check("on land: refused with the game's own line", world.submergeRefusal(onLand, "ANsu"), "Cantsubmergethere");
  check("in the shallows: refused (it wades there, it does not swim)", world.submergeRefusal(shallows, "ANsu"), "Cantsubmergethere");
  check("in deep water: allowed", world.submergeRefusal(atSea, "ANsu"), null);
  check("…and the order door refuses it too, so a script cannot dive on land", world.issueCast(onLand.id, "ANsu"), false);
  const under = sub(body("nmys", 300, 600));
  check("surfacing is never refused, wherever it ends up", world.submergeRefusal(under, "ANsu"), null);
  check("any other ability is not asked", world.submergeRefusal(onLand, "AHbz"), null);
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall amphibious checks passed");
