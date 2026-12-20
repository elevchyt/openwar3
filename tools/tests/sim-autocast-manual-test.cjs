// The MANUAL press of an autocast ability (the command card's left button, or its hotkey) is an
// ordinary cast and leaves the autocast switch where it was. What this pins is the sim's half for
// the rows whose left click used to flip the switch instead: the arrow family (one enhanced shot
// at the unit named) and the Meat Wagon's Get Corpse (one body, which the wagon drives to).
//
// Numbers are the live rows: `[Amel]` Rng1 100 (loads from) / Area1 600 (looks), `[Sch2]` DataA 8.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "UnitData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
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

const W = 120, H = 120;
const world = () => new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
let nextId = 1;
function spawn(w, typeId, x, y, owner, abils = []) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const u = w.add(
    {
      id: nextId++, owner, team: owner, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying: false, flyHeight: 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: 5000, maxHp: 5000, mana: 500, maxMana: 500,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: def.moveType,
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities: abils.map((id) => ({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false })), level: 1, isPeon: false },
  );
  u.mana = 500;
  return u;
}
const run = (w, secs) => {
  for (let i = 0; i < Math.round(secs * 20); i++) w.tick(0.05);
};

console.log("the arrow family: one shot at the unit named, and the switch stays off");
for (const [unit, id] of [["Hvsh", "ANfa"], ["Hvwd", "AHfa"], ["Hvwd", "AHca"], ["ubsp", "Afak"], ["nqbh", "ANak"]]) {
  if (!UNITS.get(unit)) { check(`${unit} exists`, false, true); continue; }
  const w = world();
  const a = spawn(w, unit, 1800, 1800, 0, [id]);
  const t = spawn(w, "hfoo", 2000, 1800, 1);
  const ab = a.abilities[0];
  check(`${id}: the aim is legal`, w.castError(a.id, ab.code, t.id), null);
  check(`${id}: the press is taken`, w.issueCast(a.id, ab.code, t.id), true);
  check(`${id}: …as one enhanced shot at that unit`, a.arrowShot && a.arrowShot.targetId === t.id, true);
  const regen = a.mana;
  run(w, 4);
  check(`${id}: …which paid for itself`, a.mana < regen, true);
  check(`${id}: …and left autocast off`, ab.autocastOn, false);
}

console.log("\nGet Corpse: the wagon drives to a body it can see, and loads that one");
const corpseAt = (w, x, y) => {
  const f = spawn(w, "hfoo", x, y, 1);
  w.landDamage(f, 99999, 0, false);
  run(w, 4); // …and lies still
  return [...w.corpses.values()].find((c) => Math.hypot(c.x - x, c.y - y) < 64);
};
{
  const w = world();
  const wagon = spawn(w, "umtw", 1800, 1800, 0, ["Sch2", "Amel"]);
  wagon.weapons = [];
  check("with no body about it says so", w.castError(wagon.id, "Amel"), "Cantfindcorpse");
  const far = corpseAt(w, 2600, 1800);
  check("…nor does one past Area1 (600) count", [!!far, w.castError(wagon.id, "Amel")], [true, "Cantfindcorpse"]);
  const body = corpseAt(w, 2250, 1800);
  check("one inside it does", [!!body, w.castError(wagon.id, "Amel")], [true, null]);
  check("the press is taken", w.issueCast(wagon.id, "Amel"), true);
  run(w, 6);
  check("the wagon drove over and loaded it", [wagon.x > 1900, body.heldBy], [true, wagon.id]);
  check("…one body, and autocast still off", [w.heldCorpseCount(wagon.id), wagon.abilities[1].autocastOn], [1, false]);
  check("…and is done", wagon.order, "idle");
  for (let i = 0; i < 7; i++) corpseAt(w, wagon.x - 900, wagon.y - 800 + i * 200).heldBy = wagon.id;
  corpseAt(w, wagon.x + 100, wagon.y);
  check("a full hold (8) says there is no room", w.castError(wagon.id, "Amel"), "Noroom");
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
