// Headless check of the DEATH THRESHOLD (issue #405).
//
// Hive "Game & Editor — Facts Megathread" fact 45, measured on Reforged 3.0.x: a unit dies at
// about 0.405 life — `SetWidgetLife(u, 0.405)` kills a 420-hp Footman but not a 650-hp Paladin,
// and 0.4049 kills both — and a destructable at 0.4. The sim kills there (data/life.ts), so it
// never leaves a unit standing under the line that `BlzUnitIsAlive` draws.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { unitLifeDead, destructableLifeDead } = require(join(REPO, ".sim-build", "src", "data", "life.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

console.log("\nthe threshold itself (data/life.ts)");
check("0.405 of 420 is dead", unitLifeDead(0.405, 420), true);
check("0.405 of 650 is alive", unitLifeDead(0.405, 650), false);
check("0.4049 of 420 and of 650 are dead", [unitLifeDead(0.4049, 420), unitLifeDead(0.4049, 650)], [true, true]);
check("0.41, 0.5 and 1 are alive", [unitLifeDead(0.41, 420), unitLifeDead(0.5, 650), unitLifeDead(1, 1000)], [false, false, false]);
check("0 and below are dead", [unitLifeDead(0, 420), unitLifeDead(-50, 420)], [true, true]);
check("a destructable is dead at 0.4 and not above", [destructableLifeDead(0.4), destructableLifeDead(0.41)], [true, false]);

function world() {
  const W = 64, H = 64;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  return new SimWorld(g, 1);
}
let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    weapon: null, weapons: [], oldWeapons: [],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false,
    ...over,
  });
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}

console.log("\na script's SetWidgetLife (SimWorld.setUnitLife)");
{
  const w = world();
  const footman = add(w, { hp: 420, maxHp: 420 });
  const paladin = add(w, { x: 200, hp: 650, maxHp: 650, name: "Paladin" });
  w.setUnitLife(footman.id, 0.405);
  w.setUnitLife(paladin.id, 0.405);
  check("0.405 kills the 420-hp Footman", [w.units.has(footman.id), footman.hp], [false, 0]);
  check("…and leaves the 650-hp Paladin standing at 0.405", [w.units.has(paladin.id), paladin.hp], [true, 0.405]);
  w.setUnitLife(paladin.id, 0.4049);
  check("0.4049 kills the Paladin too", w.units.has(paladin.id), false);
  const peasant = add(w, { x: 400, hp: 220, maxHp: 220 });
  w.setUnitLife(peasant.id, 0);
  check("0 kills there and then — it used to leave a body at 0 life that nothing killed", w.units.has(peasant.id), false);
}

console.log("\ndamage kills at the threshold, not at 0");
{
  const w = world();
  const attacker = add(w, { team: 1, owner: 1 });
  const footman = add(w, { x: 100, hp: 420, maxHp: 420 });
  w.landDamage(footman, 419.7, attacker.id, false); // 0.3 left: alive to the old `hp <= 0`
  check("a blow that leaves 0.3 life kills", w.units.has(footman.id), false);
  check("…and the body reads 0, so everything asking `hp > 0` agrees", footman.hp, 0);
  const grunt = add(w, { x: 200, hp: 420, maxHp: 420 });
  w.landDamage(grunt, 419.5, attacker.id, false); // 0.5 left
  check("one that leaves 0.5 does not", [w.units.has(grunt.id), grunt.hp], [true, 0.5]);
}

console.log(`\n${failed ? `${failed} FAILED` : "death threshold: all checks passed"}`);
process.exit(failed ? 1 : 0);
