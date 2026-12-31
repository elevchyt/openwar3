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
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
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

console.log("\na ward turns to what it attacks, and a tower does not (docs/turning.md)");
{
  // Each is put down facing east with a Footman due WEST of it, its row's own weapon and turn rate.
  const shoots = (typeId, side = -1) => {
    nextId = 1; // the scan for an enemy is phased by the id
    const s = scene("AOcl");
    const d = UNITS.get(typeId);
    const it = s.w.add({
      id: nextId++, owner: 0, team: 0, race: d.race, typeId, x: 1000, y: 1000, facing: 0,
      speed: d.speed, turnRate: d.turnRate, radius: 16, flying: false, flyHeight: 0, sightDay: 1200, sightNight: 1200,
      hp: 500, maxHp: 500, mana: 0, maxMana: 0, armor: 0, armorType: d.armorType, weapons: weaponsFromDef(d), castPoint: 0, castBackswing: 0,
      targetedAs: "ground", moveType: d.moveType, worker: null, depotGold: false, depotLumber: false,
    }, d.isBuilding ? { constructionLeft: 0, buildTimeTotal: 0, queue: [], rallyKind: "none", rallyX: 0, rallyY: 0, rallyTargetId: 0 } : null, { abilities: [], level: d.level, ward: d.classification.includes("ward") });
    const foe = s.spawn("hfoo", 1000 + side * (typeId === "nfgt" ? 120 : 400), 1000, 1);
    let first = -1;
    for (let t = DT; t < 3; t += DT) { s.w.tick(DT); if (first < 0 && it.swingLeft >= 0) first = t; }
    const west = (f) => Math.abs(Math.abs(Math.atan2(Math.sin(f), Math.cos(f))) - Math.PI) < 0.01;
    return { hurt: foe.hp < 2990, faces: west(it.bodyFacing), still: it.bodyFacing === 0, stayed: it.x === 1000 && it.y === 1000, first };
  };
  for (const id of ["osp1", "osp2", "osp3", "osp4", "nfgt"]) {
    const r = shoots(id);
    check(`${id}: its body comes round, it hits, it stays where it was planted`, [r.faces, r.hurt, r.stayed], [true, true, true]);
    if (id === "osp1") check("…and its first shot is a step behind one straight ahead at most", r.first > 0 && r.first - shoots(id, 1).first <= DT + 1e-6, true);
  }
  const t = shoots("hgtw");
  check("hgtw, a Guard Tower: shoots from the angle it was built at", [t.still, t.hurt], [true, true]);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
