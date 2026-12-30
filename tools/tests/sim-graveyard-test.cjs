// The Graveyard's hidden CREATE CORPSE (`Agyd`) — world.ts tickGraveyards.
//
// `Units\UnitAbilities.slk` gives `ugrv` `abilList = Abgs,Agyd,Arlm`, and the middle one is
// the ability the row's own strings file keeps commented out (no Tip, no Ubertip, no Hotkey):
// a button-less pulse that lays a Ghoul corpse at one of the building's `DataA` = 5 gravestones
// every `Cool1` = 15 s until each has one, `DataC` = 250 units out. The editor names the columns
// (UI\WorldEditStrings.txt): GYD1 "Maximum Number of Corpses", GYD2 "Radius of Gravestones",
// GYD3 "Radius of Corpses", GYDU "Corpse Unit Type" = `ugho`.
//
// Run: node tools/tests/sim-graveyard-test.cjs   (after `tsc -p tools/tsconfig.sim.json`)
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

const lvl = (over) => ({ cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0, data: new Array(9).fill(NaN), dataStr: new Array(9).fill(""), buffs: [], summon: "", ...over });
// The real row: Cool1 15, DataA 5, DataB 200, DataC 250, UnitID ugho, SpecialArt the grave marker.
const ABILITIES = {
  Agyd: { id: "Agyd", code: "Agyd", target: "passive", targetFlags: [], specialArt: "Abilities\\Spells\\Undead\\Graveyard\\GraveMarker.mdl", levelData: [lvl({ cooldown: 15, data: [5, 200, 250], summon: "ugho" })] },
};
const abilities = { get: (id) => ABILITIES[id] };
const UNITS = {
  ugrv: { id: "ugrv", abilities: ["Agyd"], moveType: "foot", upgradesUsed: [], buildTime: 60, goldCost: 215, lumberCost: 0, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "blighted", classification: [] },
  ugho: { id: "ugho", abilities: [], moveType: "foot", upgradesUsed: [], buildTime: 0, goldCost: 120, lumberCost: 0, manaRegen: 0, regenType: "blight", hpRegen: 2, requirePlace: "", classification: [] },
};
const unitReg = { get: (id) => UNITS[id] };
const techReg = { requirements: () => [], satisfies: (unitId) => [unitId], producesUnits: () => false, get: () => undefined, has: () => false, all: () => [] };
const upgradeReg = { get: () => undefined, has: () => false, all: () => [] };
function newWorld(w = 256, h = 256) {
  const grid = new PathingGrid({ width: w, height: h, flags: new Uint8Array(w * h) }, [0, 0]);
  return new SimWorld(grid, 1, abilities, undefined, unitReg, techReg, upgradeReg);
}
const base = (over) => ({
  owner: 0, team: 0, facing: 0, mana: 0, maxMana: 0, hpRegen: 0, turnRate: 0.6, scale: 1,
  armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [],
  sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800, flying: false,
  mechanical: false, invulnerable: false, race: "undead", isBuilding: false, foodCost: 0,
  goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
  canFlee: true, targetedAs: "ground", deathTime: 2, name: "", worker: null,
  depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
  ...over,
});
const BUILT = (x, y) => ({ constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "point", rallyTargetId: 0, producesUnits: false });
const RISING = (x, y, left) => ({ ...BUILT(x, y), constructionLeft: left, buildTimeTotal: left });
// The card a unit is given is what KNOWN_ABILITIES names and nothing else (buildAbilitiesFor), so
// it is built through that here: `Agyd` was once missing there, and no Graveyard laid a thing.
const AGYD = { abilities: [{ id: "Agyd", code: "Agyd", level: 1, cooldownLeft: 0, autocastOn: false }].filter((a) => KNOWN_ABILITIES[a.code]) };
const graveyard = (world, building) => world.add(base({ id: 1, typeId: "ugrv", x: 2000, y: 2000, hp: 800, maxHp: 800, speed: 0, radius: 96, isBuilding: true, name: "Graveyard" }), building, AGYD);
const run = (world, seconds) => { for (let t = 0; t < seconds / 0.05; t++) world.tickGraveyards(0.05); };
const bodies = (world) => [...world.corpses.values()].filter((c) => !c.raised && !c.heldBy);

console.log("A standing Graveyard lays a Ghoul corpse beside itself every 15 seconds");
{
  const world = newWorld();
  const gy = graveyard(world, BUILT(2000, 2000));
  run(world, 14.9);
  check("nothing before the first pulse comes round", bodies(world).length === 0);
  run(world, 0.2);
  const first = bodies(world);
  check("one body on the first pulse", first.length === 1, String(first.length));
  const c = first[0];
  check("…a Ghoul (UnitID `ugho`)", c?.unitId === "ugho", c?.unitId);
  check("…the owner's own", c?.owner === gy.owner);
  const d = c ? Math.hypot(c.x - gy.x, c.y - gy.y) : 0;
  check("…DataC = 250 from the building, due north", Math.abs(d - 250) < 1 && Math.abs(c.x - gy.x) < 1 && c.y > gy.y, d.toFixed(0));
  check("…on ground a unit could stand on", !!c && world.grid.walkable(...world.grid.worldToCell(c.x, c.y)));
  run(world, 15);
  check("two after the second", bodies(world).length === 2, String(bodies(world).length));
}

console.log("Five gravestones, one body each, and a spent body's stone is filled again");
{
  const world = newWorld();
  const gy = graveyard(world, BUILT(2000, 2000));
  run(world, 15 * 8);
  check("eight pulses lay five, not eight", bodies(world).length === 5, String(bodies(world).length));
  const bearings = bodies(world).map((c) => Math.round((Math.atan2(c.y - gy.y, c.x - gy.x) * 180 / Math.PI + 360) % 360)).sort((p, q) => p - q);
  check("…on a pentagon with one point due north", [18, 90, 162, 234, 306].every((w, i) => Math.abs(w - bearings[i]) <= 1), bearings.join(" "));
  check("…all lying the same way round", new Set(bodies(world).map((c) => c.facing)).size === 1);
  // A Necromancer raising one, or a Meat Wagon carrying one off, frees ITS stone.
  const gone = bodies(world)[1];
  const at = [gone.x, gone.y];
  gone.raised = true;
  const carried = bodies(world)[3];
  carried.heldBy = 99;
  run(world, 30);
  check("both are replaced, a pulse each", bodies(world).length === 5, String(bodies(world).length));
  check("…where they lay", bodies(world).some((c) => c.x === at[0] && c.y === at[1]));
  // Bodies that fell in the yard are not at a stone, whoever they belonged to.
  world.spawnCorpseOf("ugho", gy.x + 100, gy.y, gy.owner);
  bodies(world)[0].raised = true;
  run(world, 15);
  check("the player's own dead lying nearby fill no stone", bodies(world).filter((c) => c.grave).length === 5);
}

console.log("Its bodies do not decay while it stands, and do once it has gone");
{
  const world = newWorld();
  const gy = graveyard(world, BUILT(2000, 2000));
  run(world, 15 * 5 + 1);
  const rot = (seconds) => { for (let t = 0; t < seconds; t++) world.tickCorpses(1); };
  rot(300);
  check("five minutes on, all five still lie there", bodies(world).length === 5, String(bodies(world).length));
  check("…and none has begun to rot", bodies(world).every((c) => c.decayLeft === bodies(world)[0].decayLeft && c.decayLeft > 60), String(bodies(world)[0].decayLeft));
  world.units.delete(gy.id);
  rot(60);
  check("a minute after the building fell they are still there", bodies(world).length === 5);
  rot(60);
  check("…and two minutes after, gone", bodies(world).length === 0, String(bodies(world).length));
}

console.log("A site still going up has no clock, and neither does a wreck");
{
  const world = newWorld();
  const gy = graveyard(world, RISING(2000, 2000, 60));
  run(world, 30);
  check("nothing while it is being raised", bodies(world).length === 0, String(bodies(world).length));
  gy.building.constructionLeft = 0;
  gy.hp = 0;
  run(world, 30);
  check("…nor from a dead one", bodies(world).length === 0, String(bodies(world).length));
}

console.log("The same seed lays the same corpse on the same tile on every machine");
{
  const a = newWorld();
  const b = newWorld();
  graveyard(a, BUILT(2000, 2000));
  graveyard(b, BUILT(2000, 2000));
  run(a, 46);
  run(b, 46);
  const pa = bodies(a).map((c) => `${c.x},${c.y}`).join(" ");
  const pb = bodies(b).map((c) => `${c.x},${c.y}`).join(" ");
  check("three pulses, identical positions", pa === pb && bodies(a).length === 3, pa);
}

console.log("A Graveyard still going up takes no lumber: the Ghoul walks on to a finished depot");
{
  const world = newWorld();
  // A Graveyard is a lumber depot (`Arlm`) from the moment it is placed — but only a FINISHED
  // one takes a load. Ghouls walked their lumber into the scaffold and banked it there.
  world.add(base({ id: 1, typeId: "ugrv", x: 2000, y: 2000, hp: 200, maxHp: 800, speed: 0, radius: 96, isBuilding: true, depotLumber: true, name: "Graveyard" }), RISING(2000, 2000, 60));
  world.add(base({ id: 2, typeId: "unpl", x: 5000, y: 2000, hp: 1500, maxHp: 1500, speed: 0, radius: 128, isBuilding: true, depotGold: true, depotLumber: true, name: "Necropolis" }), BUILT(5000, 2000));
  const ghoul = world.add(base({ id: 3, typeId: "ugho", x: 1700, y: 2000, hp: 340, maxHp: 340, speed: 270, radius: 16, name: "Ghoul",
    worker: { gold: false, lumber: true, lumberCapacity: 20, baseLumberCapacity: 20, lumberPerChop: 1, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 20 } }));
  check("a laden Ghoul takes a Return order", world.issueReturnResources(ghoul.id));
  for (let t = 0; t < 30 / 0.05 && world.stashOf(0).lumber === 0; t++) world.tick(0.05);
  const d = Math.hypot(ghoul.x - 5000, ghoul.y - 2000);
  check("…and banks it", world.stashOf(0).lumber === 20, `${world.stashOf(0).lumber} lumber`);
  check("…at the finished Necropolis, not the scaffold beside it", d < 400, `${d.toFixed(0)} from the Necropolis`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\ngraveyard: all checks passed");
process.exit(failed ? 1 : 0);
