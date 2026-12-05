// Sacrifice, from both ends: the Sacrificial Pit's `Asac` ("Target an Acolyte to sacrifice it
// and turn it into a Shade") and the Acolyte's own `Alam` ("Target a Sacrificial Pit to
// sacrifice the Acolyte…", UndeadAbilityStrings) — one rite, two buttons. The pit cannot walk,
// so either way the ACOLYTE walks in (TARGET_COMES_TO_CASTER); the Acolyte's button is handed
// to the pit's (SimWorld.issueCast). The two refusals are the game's own [Errors] lines,
// `Targetpit` and `Pitalreadysacrificing` (TARGET_RULES `Alam`). A right-click on the pit is
// RtsController.orderOnBuilding issuing the same `Alam`.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { TechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
const { UpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));
const { UnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { AbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { survivesDispel } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}
const SIM_DT = 1 / 60;


const lvl = (o) => ({ area: 0, duration: 0, heroDuration: 0, cooldown: 0, cost: 0, range: 0, castRange: 0, cast: 0, summon: "", data: [], dataStr: [], buffs: [], ...o });
const ab = (id, code, target, flags, levelData) => [id, { id, code, name: id, target, targetFlags: flags, targetArt: "", targetAttach: [], levelData }];
const abilities = new AbilityRegistry(new Map([
  ab("Asac", "Asac", "unit", ["ground", "player", "organic", "nonhero"], [lvl({ range: 75, castRange: 75 })]),
  ab("Alam", "Alam", "unit", ["structure", "player"], [lvl({})]),
]));
const unit = (id, over) => ({
  id, name: id, isHero: false, isBuilding: false, goldCost: 0, lumberCost: 0, buildTime: 10,
  foodUsed: 0, foodMade: 0, upgradesUsed: [], defUp: 2, abilities: [], heroAbilities: [], hpRegen: 0, regenType: "none",
  armorType: "medium", classification: [], weapons: [], weaponsOn: 0, hp: 300, mana: 0, speed: 270, sight: 800, nsight: 800, collision: 16, ...over,
});
const units = new UnitRegistry(new Map([
  ["usap", unit("usap", { isBuilding: true, abilities: ["Asac"], armorType: "fort" })],
  ["uzig", unit("uzig", { isBuilding: true, armorType: "fort" })],
  ["uaco", unit("uaco", { abilities: ["Alam"], classification: ["undead", "peon"] })],
  ["ushd", unit("ushd", { classification: ["undead"] })],
]));
const techNode = (id, req = []) => [id, {
  id, name: id, requiresTiers: [req], requiresAmount: [], dependencyOr: [], trains: [], researches: [],
  builds: [], upgrade: [], makeitems: [], sellitems: [], sellunits: [], revive: false,
}];
const tech = new TechRegistry(new Map([
  ...["usap", "uzig", "uaco", "ushd", "Asac"].map((id) => techNode(id)),
  techNode("Alam", ["usap"]),
]));
const upgrades = new UpgradeRegistry(new Map());
function world() {
  const W = 64, H = 64;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(g, 1, abilities, undefined, units, tech, upgrades);
}
function spawn(w, id, x, y, typeId, built) {
  const def = units.get(typeId);
  const building = def.isBuilding ? { constructionLeft: built ? 0 : 30, buildTimeTotal: 60, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "none", rallyTargetId: 0, producesUnits: false } : null;
  const u = w.add({
    id, owner: 0, team: 0, typeId, x, y, facing: 0,
    hp: 300, maxHp: 300, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: def.isBuilding ? 0 : 270, turnRate: 3, radius: def.isBuilding ? 64 : 16, scale: 1, armor: 0, armorType: def.armorType, defUp: 2,
    weapon: null, weapons: [], oldWeapons: [],
    sight: 800, nsight: 800, baseSight: 800, sightDay: 800, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "undead",
    isBuilding: def.isBuilding, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: def.isBuilding ? "none" : "foot", collisionSize: def.isBuilding ? 64 : 16,
    canFlee: true, targetedAs: def.isBuilding ? "structure" : "ground", deathTime: 2, name: typeId,
    worker: null, depotGold: false, depotLumber: false,
  }, building, { abilities: def.abilities.map((a) => ({ id: a, code: abilities.get(a).code, level: 1, cooldownLeft: 0, autocastOn: false })) });
  w.tech.invalidate();
  return u;
}
const run = (w, s) => { for (let i = 0; i < Math.round(s / SIM_DT); i++) w.tick(SIM_DT); };
const type = (w, id) => w.units.get(id)?.typeId;

// --- the Acolyte's own button ---------------------------------------------------------------
{
  const w = world();
  spawn(w, 1, 1500, 1000, "uaco");
  check("no pit standing: the Acolyte's Sacrifice waits on `[Alam] Requires=usap`", !w.unitMeets(w.units.get(1), "Alam"));
  const pit = spawn(w, 2, 800, 1000, "usap", true);
  const zig = spawn(w, 3, 800, 1400, "uzig", true);
  spawn(w, 4, 1500, 1300, "uaco");
  const rising = spawn(w, 5, 1200, 1700, "usap", false);
  check("…a pit standing meets it", w.unitMeets(w.units.get(1), "Alam"));
  check("a Ziggurat is not a pit: \"Must target a Sacrificial Pit.\"", w.castError(1, "Alam", zig.id) === "Targetpit", w.castError(1, "Alam", zig.id));
  check("…nor is a pit still rising", w.castError(1, "Alam", rising.id) === "Targetpit", w.castError(1, "Alam", rising.id));
  check("a finished pit is", w.castError(1, "Alam", pit.id) === null, w.castError(1, "Alam", pit.id));
  check("the order takes", w.issueCast(1, "Alam", pit.id));
  run(w, 0.3);
  check("…the pit takes it up, and the Acolyte walks in", w.units.get(2).pendingCast?.code === "Asac" && w.units.get(1).order === "move", `${w.units.get(1).order}`);
  check("a second Acolyte meanwhile: \"Sacrificial Pit is already sacrificing an Acolyte.\"", w.castError(4, "Alam", pit.id) === "Pitalreadysacrificing", w.castError(4, "Alam", pit.id));
  run(w, 5);
  check("the Acolyte that walked in comes out a Shade", type(w, 1) === "ushd", type(w, 1));
  check("…and the pit is free again for the next", w.castError(4, "Alam", pit.id) === null, w.castError(4, "Alam", pit.id));
}

// --- the pit's button, on an Acolyte out of its reach ----------------------------------------
{
  const w = world();
  const pit = spawn(w, 1, 800, 1000, "usap", true);
  spawn(w, 2, 1600, 1200, "uaco");
  check("Asac on an Acolyte across the base is not refused for range", w.castError(1, "Asac", 2) === null, w.castError(1, "Asac", 2));
  check("the order takes", w.issueCast(pit.id, "Asac", 2));
  run(w, 6);
  check("…the Acolyte walks to the pit and becomes a Shade", type(w, 2) === "ushd", type(w, 2));
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nsacrifice: all checks passed");
