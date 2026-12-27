// The info panel's two small numbers the 1.30.4 client prints beside the stats, read off it on
// 2026-12-14 (docs/tooltips.md): a caster's RANK card — icon, name and spells per level of the
// owner's training — and the "Level:" line of a Status buff, which is there only for a buff
// whose ability has more than one rank.
//
// Run: pnpm test rank-level
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { TechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { loadUpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));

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
const UPGRADES = loadUpgradeRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

console.log("\nthe Rank card is the type's own data");
{
  const b = UNITS.get("uban");
  check("the Banshee's card", b.casterUpgradeArt, "UI\\Widgets\\Console\\Human\\infocard-banshee.blp");
  check("…her three ranks", b.casterUpgradeNames, ["Initiate", "Adept", "Master"]);
  check("…and what each can cast", b.casterUpgradeTips, ["- Curse", "- Curse|n- Anti-magic Shell", "- Curse|n- Anti-magic Shell|n- Possession"]);
  const casters = [...UNITS.defs?.values?.() ?? []].filter((d) => d.casterUpgradeArt);
  for (const id of ["hmpr", "hsor", "oshm", "odoc", "ospw", "edoc", "edot", "unec"]) check(`${id} has one`, !!UNITS.get(id).casterUpgradeArt, true);
  for (const id of ["hfoo", "Hamg", "htow", "edry"]) check(`${id} has none`, UNITS.get(id).casterUpgradeArt, undefined);
  for (const d of casters) if (d.casterUpgradeNames.length !== d.casterUpgradeTips.length) check(`${d.id}: a tip per rank`, d.casterUpgradeTips.length, d.casterUpgradeNames.length);
}

const techNode = (id) => [id, {
  id, name: id, requiresTiers: [[]], requiresAmount: [], dependencyOr: [], trains: [], researches: [],
  builds: [], upgrade: [], makeitems: [], sellitems: [], sellunits: [], revive: false,
}];
function world() {
  const tech = new TechRegistry(new Map(["uban", "hfoo", "Hamg", "Ruba"].map(techNode)));
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS, tech, UPGRADES);
  let nextId = 1;
  const add = (typeId, x, owner, abilities = []) => {
    const d = UNITS.get(typeId);
    return w.add(
      {
        id: nextId++, owner, team: owner, race: d.race, typeId, x, y: 2000, facing: 0,
        speed: d.speed, turnRate: d.turnRate, radius: d.collision || 16, flying: false, flyHeight: 0,
        sightDay: 1400, sightNight: 1400, hp: 600, maxHp: 600, mana: 400, maxMana: 400,
        armor: 0, armorType: d.armorType, weapons: [], castPoint: 0, castBackswing: 0,
        targetedAs: "ground", moveType: "foot", worker: null, depotGold: false, depotLumber: false,
      },
      null,
      { abilities: abilities.map(([id, level]) => ({ id, code: ABILITIES.get(id).code, level, cooldownLeft: 0, autocastOn: false })), level: 1 },
    );
  };
  const run = (sec) => { for (let t = 0; t < sec; t += 1 / 60) w.tick(1 / 60); };
  return { w, add, run };
}
const levels = (u, id) => [...new Set(u.buffs.filter((b) => b.buffId === id).map((b) => b.level))];

console.log("\nthe number is the OWNER's training");
{
  const { w, add, run } = world();
  const mine = add("uban", 2000, 0), theirs = add("uban", 4000, 1), foot = add("hfoo", 2200, 0);
  run(0.1);
  check("an Initiate", mine.casterUpgrade, 0);
  w.tech.setResearchLevel(0, "Ruba", 1);
  run(0.1);
  check("an Adept", mine.casterUpgrade, 1);
  w.tech.setResearchLevel(0, "Ruba", 2);
  run(0.1);
  check("a Master — and nobody else's", [mine.casterUpgrade, theirs.casterUpgrade, foot.casterUpgrade], [2, 0, 0]);
  check("neither the damage nor the armour number moved", [mine.attackUpgrade, mine.armorUpgrade], [0, 0]);
}

console.log("\nthe Level of a Status buff");
{
  const { add, run } = world();
  const brill = ABILITIES.get("AHab").levelData[0].buffs[0];
  const low = add("Hamg", 2000, 0, [["AHab", 1]]);
  const u = add("uban", 2100, 0);
  run(2.5); // past one aura pass (AURA_TICK, 2 s)
  check("Brilliance Aura, rank 1", levels(u, brill), [1]);
  low.abilities[0].level = 2;
  run(2.5); // past one aura pass (AURA_TICK, 2 s)
  check("…and rank 2 as the hero learns it", levels(u, brill), [2]);
  const high = add("Hamg", 2200, 0, [["AHab", 3]]);
  run(2.5); // past one aura pass (AURA_TICK, 2 s)
  check("two of them: the stronger one's", levels(u, brill), [3]);
  high.x = 9000;
  run(6);
  check("…and back when he leaves", levels(u, brill), [2]);
}
{
  const { add, run } = world();
  const drums = ABILITIES.get("Aakb");
  add("hfoo", 2000, 0, [["Aakb", 1]]);
  const u = add("uban", 2100, 0);
  u.weapons = [{ ranged: false }]; // an attack: the drums are worn by nobody without one (tools/items-lab)
  u.weapon = u.weapons[0];
  run(2.5); // past one aura pass (AURA_TICK, 2 s)
  check("War Drums has one rank: the buff is there, with no Level", levels(u, drums.levelData[0].buffs[0]), [undefined]);
}
{
  const { w, add, run } = world();
  const id = "AUfu";
  const caster = add("hfoo", 2000, 0, [[id, 2]]);
  const u = add("uban", 2100, 0);
  w.issueCast(caster.id, caster.abilities[0].code, u.id, u.x, u.y);
  run(3);
  check("a CAST buff carries the rank it was cast at (Frost Armor 2)", [...new Set(u.buffs.map((b) => b.level))], [2]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
