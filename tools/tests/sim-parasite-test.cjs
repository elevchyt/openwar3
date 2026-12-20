// Headless check of PARASITE (`ANpa`) — with the real 1.30.4 rows.
//
// Its `Cast1` is 90 and is NOT a casting time: AbilityMetaData's `acas` (Casting Time) row lists it
// under `notSpecific`, and `Npa6` is that column under its own name, "Summoned Unit Duration". Read
// as a wind-up it locked a Computer+ hero in an uncancellable ninety-second cast on Test of Balance,
// and it stood there until a Sasquatch had killed it.
//
// So: the cast goes off at the caster's own cast point, the victim takes `DataA` a second and may
// die of it (`Poi4` = 8, "Kill unit"), and one that dies infested hatches `UnitID1` for 90 seconds.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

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
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

const W = 200, H = 200;
const world = () => new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 1, ABILITIES, undefined, UNITS);

let nextId = 1;
function spawn(w, typeId, x, y, owner, team) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying: false, flyHeight: 0,
      sightDay: 3000, sightNight: 3000,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon") },
  );
}
const DT = 0.05;
const tick = (w, n = 1) => { for (let i = 0; i < n; i++) w.tick(DT); };


function infest(victim = "hfoo") {
  const w = world();
  const eredar = spawn(w, "Hmkg", 1000, 3000, 0, 0); // any body with mana: the ability is the subject
  eredar.abilities.push({ id: "ANpa", code: "ANpa", level: 1, cooldownLeft: 0, autocastOn: false });
  eredar.baseMaxMana = eredar.maxMana = eredar.mana = 1000;
  const f = spawn(w, victim, 1300, 3000, 1, 1);
  const issued = w.issueCast(eredar.id, "ANpa", f.id, 0, 0);
  return { w, eredar, f, issued };
}
const worn = (u) => u.buffs.find((b) => b.group === "parasite");

console.log("\nThe Cast column is the minion's life, not a wind-up");
{
  const def = ABILITIES.get("ANpa");
  check("[ANpa] Cast1 is 90", def.levelData[0].castTime, 90);
  const { w, eredar, f, issued } = infest();
  check("the cast is taken", issued, true);
  tick(w, 20 * 3);
  check("three seconds later the caster is not casting", eredar.order === "cast", false);
  check("…and paid for it", eredar.mana < 1000, true);
  check("…and the victim carries the parasite", !!worn(f), true);
  check("…which takes DataA a second", worn(f)?.value, 5);
  check("an order is obeyed again", w.issueOrder(eredar.id, { kind: "move", x: 800, y: 3000 }), true);
}

console.log("\nDying infested hatches the minion; dying clean does not");
{
  const { w, f } = infest();
  tick(w, 20 * 3);
  f.hp = 2; // its own tick takes the last of it — Poi4 = 8, "Kill unit"
  tick(w, 20 * 2);
  check("the tick kills", w.units.has(f.id), false);
  const made = w.drainSummonRequests().filter((s) => s.unitId === "ncfs");
  check("one minion, of UnitID1", made.length, 1);
  check("…the caster's own", made[0]?.owner, 0);
  check("…for the Cast column's 90 seconds", made[0]?.summonLeft, 90);
}
{
  const { w, f } = infest();
  tick(w, 20 * 3);
  f.buffs = f.buffs.filter((b) => b.group !== "parasite"); // dispelled
  f.hp = 1;
  w.killUnit(f.id);
  check("a victim whose parasite is gone hatches nothing", w.drainSummonRequests().filter((s) => s.unitId === "ncfs").length, 0);
}

process.exit(failed ? 1 : 0);
