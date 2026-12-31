// Headless check of what a flyer a SCRIPT has made "targeted as ground" is to a ground-only spell,
// with the real 1.30.4 rows.
//
// Test of Balance runs `BlzSetUnitIntegerField(u, UNIT_IF_TARGETED_AS, 2)` on every creep that enters,
// and on the 1.30.4 client its War Stomp and Thunder Clap then hurt and slow a Dragonhawk Rider in the
// air. What a ground-only ability takes is its row's Targets Allowed alone (sim/targeting.ts): never a
// `flying` test written beside it, which would spare that flyer.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
/** The unpacked install as a DataSource, case-insensitively (see sim-creep-spells-test.cjs). */
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return new Uint8Array(fs.readFileSync(dir));
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const DT = 0.05;
const GROUND = 2; // UNIT_IF_TARGETED_AS: ground
let nextId = 1;
function scene(typeId, abilities, flyerX) {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
  const spawn = (type, x, owner, extra = {}, abils = []) => {
    const d = UNITS.get(type);
    return w.add(
      {
        id: nextId++, owner, team: owner, race: d.race, typeId: type, x, y: 2000, facing: 0,
        speed: 0, turnRate: 3, radius: 16, flying: false, flyHeight: 0, sightDay: 3000, sightNight: 3000,
        hp: 3000, maxHp: 5000, mana: 1000, maxMana: 1000,
        armor: 0, armorType: d.armorType, weapons: [], castPoint: 0.1, castBackswing: 0.1, targetedAs: "ground", moveType: "foot",
        worker: null, depotGold: false, depotLumber: false, ...extra,
      },
      null,
      { abilities: abils, level: d.level },
    );
  };
  const u = spawn(typeId, 2000, 0, {}, abilities.map((id) => ({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false })));
  const t = spawn("nhfp", flyerX, 1);
  const flyer = spawn("hdhw", flyerX, 1, { flying: true, flyHeight: 200, targetedAs: "air", moveType: "fly" });
  return { w, u, t, flyer, run: (sec) => { for (let s = 0; s < sec; s += DT) w.tick(DT); } };
}
const touched = (t) => t.hp < 2995 || t.buffs.length > 0;

/** Does `spell` take a walker, and a Dragonhawk as it is or as the script made it? */
function reach(spell, written, { aimed = false, x = 2100 } = {}) {
  const s = scene("Hamg", [spell], x);
  if (written) s.w.setUnitField(s.flyer.id, "targetedAs", GROUND);
  if (aimed) {
    s.w.issueCast(s.u.id, ABILITIES.get(spell).code, s.flyer.id, x, 2000);
    s.run(3);
    return touched(s.flyer);
  }
  s.w.issueCast(s.u.id, ABILITIES.get(spell).code, 0, x, 2000);
  s.run(3);
  return [touched(s.t), touched(s.flyer)];
}

console.log("\na ring or a wave that names only `ground`");
for (const [name, id] of [["War Stomp", "AOws"], ["the creeps' War Stomp", "Awrs"], ["Thunder Clap", "AHtc"], ["Slam", "ACtc"], ["Impale", "AUim"]]) {
  check(`${name} goes under a flyer`, reach(id, false), [true, false]);
  check("…and takes one targeted as ground", reach(id, true), [true, true]);
}

console.log("\nan aimed one");
check("Entangling Roots cannot hold a flyer", reach("AEer", false, { aimed: true }), false);
check("…and holds one targeted as ground", reach("AEer", true, { aimed: true }), true);

console.log("\na trap that waits for a land unit");
for (const written of [false, true]) {
  const s = scene("otot", [], 2100);
  s.w.kill(s.t);
  s.u.isSummon = true;
  s.u.summonLeft = s.u.summonMax = 150;
  if (written) s.w.setUnitField(s.flyer.id, "targetedAs", GROUND);
  s.run(16);
  check(written ? "…and is sprung by one targeted as ground" : "a Stasis Trap lets a flyer pass", [!s.w.units.has(s.u.id), s.flyer.stunned], [written, written]);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
