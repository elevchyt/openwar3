// What an armed GATHER may be aimed at, and the line each worker refuses the rest with
// (SimWorld.gatherRefusal). Every row but the two marked was read off the 1.30.4 client.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const load = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = load("sim", "world.js");
const { PathingGrid } = load("sim", "pathing.js");
const { WORKERS } = load("data", "races.js");

let failed = 0;
const check = (what, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}: ${got ?? "goes"}${ok ? "" : ` (want ${want ?? "goes"})`}`);
};

const world = new SimWorld(new PathingGrid({ width: 160, height: 160, flags: new Uint8Array(160 * 160) }, [0, 0]), 1);
let next = 1;
const body = (typeId, owner, x, y, over = {}) => {
  const id = next++;
  world.add({
    id, owner, team: owner, typeId, x, y, facing: 0, hp: 500, maxHp: 500, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 190, turnRate: 0.6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [], sight: 800, nsight: 800, baseSight: 800, sightDay: 800, sightNight: 800,
    flying: false, mechanical: false, invulnerable: false, race: "undead", isBuilding: false, foodCost: 1, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16, canFlee: true, targetedAs: "ground", deathTime: 2,
    name: typeId, castPoint: 0, castBackswing: 0, worker: WORKERS[typeId] ? { ...WORKERS[typeId], baseLumberCapacity: 10, carryGold: 0, carryLumber: 0 } : null,
    depotGold: false, depotLumber: false, isPeon: true, ...over,
  });
  return world.units.get(id);
};
const workers = { Ghoul: "ugho", Acolyte: "uaco", Wisp: "ewsp", Peasant: "hpea", Peon: "opeo" };
const ids = Object.fromEntries(Object.entries(workers).map(([n, t], i) => [n, body(t, 0, 600 + i * 60, 600).id]));
const mineWith = (x, owner, hold) => {
  const mine = world.addMine(x, 2000, 10000, 128);
  if (owner !== null) {
    const host = body(hold ? "egol" : "ugol", owner, x, 2000, { speed: 0, worker: null });
    host.garrisonCap = hold;
    mine.entangledBy = host.id;
  }
  return mine;
};
const table = (title, node, want) => {
  console.log(title);
  for (const [name, line] of Object.entries(want)) check(name, world.gatherRefusal(ids[name], node), line);
};
const gold = (m) => ({ res: "gold", nodeId: m.id });

table("bare ground, a unit, a building, the minimap", null, {
  Ghoul: "Targettree", Acolyte: "Targetblightedmine", Wisp: "Targetwispresources", Peasant: "Targgetresources", Peon: "Targgetresources",
});
world.addTree(1000, 1000, 50);
table("a tree", { res: "lumber", nodeId: [...world.trees.keys()][0] }, { Ghoul: null, Acolyte: "Targetblightedmine", Wisp: null, Peasant: null, Peon: null });
table("a bare mine", gold(mineWith(1000, null)), { Ghoul: "Targettree", Acolyte: "Blightminefirst", Wisp: "Entangleminefirst", Peasant: null, Peon: null });
table("our Haunted Gold Mine", gold(mineWith(1600, 0, 0)), { Ghoul: "Targettree", Acolyte: null, Wisp: "Notblightedmine", Peasant: "Notblightedmine" });
const roots = mineWith(2200, 0, 5);
table("our Entangled Gold Mine", gold(roots), { Ghoul: "Targettree", Acolyte: "Notentangledmine", Wisp: null, Peasant: "Notentangledmine" });
world.units.get(roots.entangledBy).garrison = [91, 92, 93, 94, 95];
table("…with its crew of five (not measured)", gold(roots), { Wisp: "Entangledminefull" });

console.log("an enemy's mine");
const theirs = mineWith(2800, 1, 0), known = world.knownTo;
world.knownTo = () => true;
table("seen", gold(theirs), { Ghoul: "Targettree", Acolyte: "Nototherplayersmine", Wisp: "Notblightedmine", Peasant: "Notblightedmine" });
table("…Entangled (the Wisp's line not measured)", gold(mineWith(3400, 1, 5)), { Wisp: "Nototherplayersmine", Peasant: "Notentangledmine" });
world.knownTo = () => false;
table("never seen: a bare mine, so the line scouts nothing", gold(theirs), { Acolyte: "Blightminefirst", Wisp: "Entangleminefirst", Peasant: null });
world.knownTo = known;

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall ok");
