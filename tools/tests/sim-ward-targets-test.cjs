// Headless check of which abilities reach a WARD — with the real 1.30.4 rows.
//
// `ward` is a Targets Allowed word of its own (`UI\\UnitEditorData.txt` [targetList] 03), beside
// air/ground/structure, and a ward's `targType` is `ward`: a row that names kinds and leaves it out
// passes a ward by, whether it is aimed or it bounces, sweeps or rings (sim/targeting.ts).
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
let nextId = 1;
function scene(spell) {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
  const spawn = (typeId, x, y, owner, abilities = []) => {
    const d = UNITS.get(typeId);
    return w.add(
      {
        id: nextId++, owner, team: owner, race: d.race, typeId, x, y, facing: 0,
        speed: 0, turnRate: 3, radius: 16, flying: false, flyHeight: 0, sightDay: 3000, sightNight: 3000,
        hp: 3000, maxHp: 5000, mana: 1000, maxMana: 1000,
        armor: 0, armorType: d.armorType, weapons: [], castPoint: 0.1, castBackswing: 0.1, targetedAs: "ground", moveType: "foot",
        worker: null, depotGold: false, depotLumber: false,
      },
      null,
      { abilities, level: d.level, ward: d.classification.includes("ward") },
    );
  };
  const u = spawn("Hamg", 2000, 2000, 0, [{ id: spell, code: ABILITIES.get(spell).code, level: 1, cooldownLeft: 0, autocastOn: false }]);
  return { w, u, spawn, run: (sec) => { for (let t = 0; t < sec; t += DT) w.tick(DT); } };
}
const touched = (t) => Math.abs(t.hp - 3000) > 5 || t.buffs.length > 0; // (a Serpent Ward mends a point or so by itself)

/** One foe and beside it a Serpent Ward and a Plague Ward (whose UnitBalance `type` is blank, its
 *  `targType` ward), then a second foe: who does `spell` reach? */
function reach(spell, { side = 1, aimed = false, near = false, secs = 4 } = {}) {
  const s = scene(spell);
  const x = near ? 2060 : 2300;
  const a = s.spawn("hfoo", x, 2000, side);
  const ward = s.spawn("osp1", x + 60, 2000, side);
  const plague = s.spawn("uplg", x + 60, 2040, side);
  const b = s.spawn("hfoo", x + 120, 2000, side);
  const took = s.w.issueCast(s.u.id, ABILITIES.get(spell).code, aimed ? a.id : 0, x, 2000);
  s.run(secs);
  return [took, touched(a), touched(b), touched(ward), touched(plague)];
}

const PASSES_BY = [true, true, true, false, false];
const STRIKES = [true, true, true, true, true];

console.log("\na BOUNCE leaps over a ward to the next body");
check("Chain Lightning", reach("AOcl", { aimed: true }), PASSES_BY);
check("the creeps' Chain Lightning", reach("ACcl", { aimed: true }), PASSES_BY);
check("Forked Lightning", reach("ANfl", { aimed: true }), PASSES_BY);
check("Healing Wave", reach("AOhw", { aimed: true, side: 0 }), PASSES_BY);

console.log("\n…a wave goes over it");
check("Shockwave", reach("AOsh"), PASSES_BY);
check("Carrion Swarm", reach("AUcs"), PASSES_BY);
check("Breath of Fire", reach("ANbf"), PASSES_BY);
check("Impale", reach("AUim"), PASSES_BY);

console.log("\n…and so does a ring round the caster or the target");
check("Thunder Clap", reach("AHtc", { near: true }), PASSES_BY);
check("War Stomp", reach("AOws", { near: true }), PASSES_BY);
check("Fan of Knives", reach("AEfk", { near: true }), PASSES_BY);
check("Frost Nova", reach("AUfn", { aimed: true }), PASSES_BY);
check("Flame Strike", reach("AHfs"), PASSES_BY);
check("Silence", reach("ANsi"), PASSES_BY);

console.log("\na row that names `ward`, or names no kind at all, reaches it");
check("Death and Decay names it", reach("AUdd"), STRIKES);
check("Blizzard names no kind", reach("AHbz", { secs: 9 }), STRIKES);

console.log("\nan aimed spell is refused at one, by its own line");
{
  const s = scene("AOcl");
  for (const id of ["osp1", "uplg"]) check(id, s.w.castError(s.u.id, "AOcl", s.spawn(id, 2300, 2000, 1).id, 2300, 2000), "Noward");
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
