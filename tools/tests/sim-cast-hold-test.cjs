// Headless check of a spell pressed while another is being cast — with the real 1.30.4 rows.
//
// A caster in its wind-up (Cast Point + the ability's own Casting Time: 0.3 s for the Archmage's
// Blizzard, whose Casting Time is the gap between its waves) is committed and takes no orders, so a second spell pressed inside it was thrown
// away. It is KEPT instead (SimWorld.keepCast), and starts the moment the caster is free: when a
// one-shot spell goes off — not after its backswing — or when a channel ends.
//
// Driven through Authority.execute, the door a player's click takes, because who may have a
// press kept (a person, not a computer that re-decides every pass) is settled there.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { Authority } = require(join(REPO, ".sim-build", "src", "game", "authority.js"));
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
/** A caster of `typeId` carrying exactly `spells`, and the door a player's press comes in by. */
function scene(typeId, spells, mana = 1000, armed = false) {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
  const def = UNITS.get(typeId);
  const spawn = (d, x, y, owner, abilities, hp) => w.add(
    {
      id: nextId++, owner, team: owner, race: d.race, typeId: d.id, x, y, facing: 0,
      speed: d.speed, turnRate: d.turnRate, radius: d.collision || 16, flying: false, flyHeight: 0,
      sightDay: 3000, sightNight: 3000,
      hp, maxHp: hp, mana, maxMana: mana,
      armor: d.armor, armorType: d.armorType, weapons: abilities.length && !armed ? [] : weaponsFromDef(d),
      castPoint: d.castPoint, castBackswing: d.castBackswing, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: d.level },
  );
  const u = spawn(def, 2000, 2000, 0, spells.map((id) => ({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false })), 5000);
  const auth = new Authority(w, UNITS, ABILITIES, { get: () => undefined }, { get: () => undefined });
  const s = {
    w, u, auth, fired: [],
    foe: () => spawn(UNITS.get("hfoo"), 2300, 2000, 1, [], 5000),
    cast: (code, x = 2300, y = 2000, targetId = 0) => auth.execute(0, { c: "cast", unitId: u.id, code, targetId, x, y, queued: false }),
    order: (order, group) => auth.execute(0, { c: "order", unitId: u.id, order, queued: false, group }),
    run(sec) {
      for (let t = 0; t < sec; t += DT) {
        w.tick(DT);
        for (const f of w.castFires.splice(0)) s.fired.push([f.code, +w.elapsed.toFixed(2)]);
      }
    },
    codes: () => s.fired.map((f) => f[0]),
    at: (code) => s.fired.find((f) => f[0] === code)?.[1] ?? -1,
  };
  return s;
}

const BLIZZARD = "AHbz", RAIN = "ANrf", ELEMENTAL = "AHwe", BOLT = "AHtb", CLAP = "AHtc", AVATAR = "AHav", SHIELD = "AHds";

{
  console.log("\nBlizzard, then Rain of Fire inside its wind-up");
  const s = scene("Hamg", [BLIZZARD, RAIN]);
  check("Blizzard is taken", s.cast(BLIZZARD), true);
  s.run(0.2);
  check("…and is winding up", [s.u.order, s.u.pendingCast.started, s.u.pendingCast.fired], ["cast", true, false]);
  check("Rain of Fire is taken too", s.cast(RAIN, 2400, 2100), true);
  check("…without disturbing the Blizzard", s.u.pendingCast.code, BLIZZARD);
  s.run(3);
  check("Blizzard goes off, and its channel is not cut short", [s.codes(), s.u.pendingCast?.code], [[BLIZZARD], BLIZZARD]);
  s.run(20);
  check("Rain of Fire follows it", s.codes(), [BLIZZARD, RAIN]);
  check("…once, and the queue is empty", s.u.orderQueue.length, 0);
}
{
  console.log("\na ONE-SHOT spell lets the next one go the moment it goes off");
  const s = scene("Hmkg", [BOLT, CLAP]);
  const foe = s.foe();
  s.cast(BOLT, 0, 0, foe.id);
  s.run(0.2);
  check("Thunder Clap is kept", s.cast(CLAP, 0, 0), true);
  s.run(3);
  check("both go off in order", s.codes(), [BOLT, CLAP]);
  const gap = s.at(CLAP) - s.at(BOLT);
  check(`…the second a cast point behind (${gap.toFixed(2)} s), not a backswing`, gap <= s.u.castPoint + 3 * DT, true);
}
{
  console.log("\nseveral, and the same one twice");
  const s = scene("Hmkg", [BOLT, CLAP, ELEMENTAL]);
  const foe = s.foe();
  s.cast(BOLT, 0, 0, foe.id);
  s.run(0.1);
  check("the spell being cast, pressed again, is refused as before", s.cast(BOLT, 0, 0, foe.id), false);
  s.cast(CLAP, 0, 0);
  s.cast(ELEMENTAL, 0, 0);
  s.cast(CLAP, 0, 0);
  check("a spell already waiting is not queued twice", s.u.orderQueue.length, 2);
  s.run(6);
  check("each goes off once, after the first", s.codes().sort(), [BOLT, CLAP, ELEMENTAL].sort());
}
{
  console.log("\nwhat still forgets it");
  const s = scene("Hamg", [BLIZZARD, RAIN]);
  s.cast(BLIZZARD); s.run(0.2); s.cast(RAIN);
  s.order({ kind: "stop" });
  s.run(3);
  check("a Stop drops both", [s.codes(), s.u.orderQueue.length], [[], 0]);

  const m = scene("Hamg", [BLIZZARD, RAIN]);
  m.cast(BLIZZARD); m.run(0.2); m.cast(RAIN); m.run(2);
  check("an order given once Blizzard is falling breaks it, as ever", m.order({ kind: "move", x: 1000, y: 1000 }), true);
  m.run(3);
  check("…and the spell behind it is gone too", [m.codes(), m.u.orderQueue.length], [[BLIZZARD], 0]);

  const g = scene("Hamg", [BLIZZARD, RAIN]);
  g.cast(BLIZZARD); g.run(0.2); g.cast(RAIN);
  g.order({ kind: "move", x: 1000, y: 1000 }, true);
  g.run(60);
  check("a GROUP move waits behind both spells", [g.codes(), Math.hypot(g.u.x - 1000, g.u.y - 1000) < 100], [[BLIZZARD, RAIN], true]);
}
{
  console.log("\na cast ended from OUTSIDE, with an enemy in reach");
  // Test of Balance's trigger stops every Blizzard once it is falling. The hero is then idle for
  // one tick, and an idle hero picks a fight: the spell used to wait behind the whole of it.
  const s = scene("Hamg", [BLIZZARD, RAIN], 1000, true);
  s.foe();
  s.cast(BLIZZARD); s.run(0.2); s.cast(RAIN);
  s.run(1.2);
  check("Blizzard is falling", s.codes(), [BLIZZARD]);
  s.w.stop(s.u.id);
  s.run(2.5);
  check("Rain of Fire goes off before any swing", s.codes(), [BLIZZARD, RAIN]);
}
{
  console.log("\nan immediate ability does not take the waiting spell with it");
  const s = scene("Hpal", [BLIZZARD, RAIN, SHIELD]);
  s.cast(BLIZZARD); s.run(0.2); s.cast(RAIN);
  s.cast(SHIELD, 0, 0);
  s.run(30);
  check("Rain of Fire still goes off", s.codes().includes(RAIN), true);
}
{
  console.log("\na stun holds it, it does not lose it");
  const s = scene("Hamg", [BLIZZARD, RAIN]);
  s.cast(BLIZZARD); s.run(0.2); s.cast(RAIN);
  s.w.applyBuffInternal(s.u, { kind: "stun", group: "t", timeLeft: 1, sourceId: 0, value: 0 });
  s.run(0.5);
  check("stunned: nothing has gone off, and it is still waiting", [s.codes(), s.u.orderQueue.length], [[], 1]);
  s.run(4);
  check("…and it is cast once the stun is over", s.codes(), [RAIN]);
}
{
  console.log("\nno mana left for it: said, not swallowed");
  const s = scene("Hamg", [BLIZZARD, RAIN], ABILITIES.get(BLIZZARD).levelData[0].cost + 10);
  s.cast(BLIZZARD); s.run(0.2); s.cast(RAIN);
  let said = [];
  for (let i = 0; i < 400; i++) { s.run(DT); said = said.concat(s.w.drainRefusals()); }
  check("the caster's owner hears why", said, [{ owner: 0, key: "Nomana" }]);
}
{
  console.log("\na computer re-decides every pass, so nothing is kept for it");
  const s = scene("Hamg", [BLIZZARD, RAIN]);
  s.w.computerPlayers = new Set([0]);
  s.cast(BLIZZARD); s.run(0.2);
  check("the press is refused", [s.cast(RAIN), s.u.orderQueue.length], [false, 0]);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
