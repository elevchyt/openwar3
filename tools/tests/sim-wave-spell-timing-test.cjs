// Headless check of WHEN Blizzard and Rain of Fire rain — with the real 1.30.4 rows.
//
// The numbers are read off two 60 fps recordings of the real client (Archmage and Pit Lord, both
// at rank 1): the mana goes one unit Cast Point after the order and the first wave is thrown on
// that instant, the waves follow a second apart (`Cast1`), and a wave's six shards are thrown one
// after another, 0.05 s apart. `Cast1` used to be waited out in front of the first wave as well,
// so both spells began to rain a whole second late.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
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
function check(what, ok, got) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (got ${JSON.stringify(got)})`}`);
}
const near = (a, b, eps = 0.035) => Math.abs(a - b) <= eps;

const DT = 1 / 60;
for (const [name, typeId, code, castPoint] of [["Blizzard", "Hamg", "AHbz", 0.3], ["Rain of Fire", "Nplh", "ANrf", 0.75]]) {
  console.log(`\n${name}, cast straight ahead`);
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
  const d = UNITS.get(typeId);
  const unit = (id, def, x, owner, abilities, mana) => w.add(
    {
      id, owner, team: owner, race: def.race, typeId: def.id, x, y: 2000, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: 16, flying: false, flyHeight: 0, sightDay: 3000, sightNight: 3000,
      hp: 5000, maxHp: 5000, mana, maxMana: mana, armor: 0, armorType: def.armorType, weapons: [],
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: 1 },
  );
  const u = unit(1, d, 2000, 0, [{ id: code, code, level: 1, cooldownLeft: 0, autocastOn: false }], 500);
  const foe = unit(2, UNITS.get("hfoo"), 2400, 1, [], 0);
  const art = ABILITIES.get(code).effectArt || ABILITIES.get(code).fxArt;
  w.issueCast(1, code, 0, 2400, 2000);
  let paid = -1, hurt = -1, freed = -1;
  const shards = [], cues = [];
  for (let t = DT; t < 12; t += DT) {
    const hp = foe.hp;
    w.tick(DT);
    if (paid < 0 && u.mana < 490) paid = t;
    if (hurt < 0 && foe.hp < hp) hurt = t;
    if (paid > 0 && freed < 0 && u.order !== "cast") freed = t;
    for (const f of w.drainSpellEffects()) if (/BlizzardTarget|RainOfFireTarget/i.test(f.art)) { shards.push(t); if (f.sound) cues.push(t); }
  }
  check(`the mana goes at the bare Cast Point, ${castPoint} s in`, near(paid, castPoint), paid);
  check("the first shard is thrown on that instant", near(shards[0], paid), shards[0]);
  check("six waves of six shards", shards.length === 36, shards.length);
  const at = (i) => shards[0] + Math.floor(i / 6) + (i % 6) * 0.05;
  check("a wave a second, its shards 0.05 s apart", shards.every((t, i) => near(t, at(i), 0.11)) && near(shards[5] - shards[0], 0.25), shards.map((t) => +t.toFixed(2)));
  check("one sound a wave, with its first shard", cues.length === 6 && cues[0] === shards[0], cues);
  check("the first wave hurts 0.8 s after it is thrown", near(hurt, paid + 0.8), hurt);
  check("the caster channels six seconds from the mana", near(freed, paid + 6, 0.1), freed);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
