// Possession (`Aps2`, and the Reign of Chaos `Apos`) against what the 1.30.4 client does — with
// the real rows. Every number here was measured there on 2026-12-14 with a trigger log beside a
// screen recording (docs/spell-fx.md "Possession"): the Banshee CHANNELS for `Dur1` 4.5 with one
// overhead model on each of them, no missile flies until the hold is over, her body vanishes as
// her soul leaves, and the unit changes hands where that soul LANDS — after which she is dead,
// with no killer, no clip and no corpse, and the player's selection is on the body she took.
//
// Run: pnpm test possession
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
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

const DT = 1 / 60;
const MISSILE = "Abilities\\Spells\\Undead\\Possession\\PossessionMissile.mdx";
const near = (a, b, e) => Math.abs(a - b) <= e;

function scene(row = "Aps2") {
  const w = new SimWorld(new PathingGrid({ width: 200, height: 200, flags: new Uint8Array(200 * 200) }, [0, 0]), 1, ABILITIES, undefined, UNITS);
  w.captureDeaths = true;
  w.captureSpells = true;
  let nextId = 1;
  const spawn = (typeId, x, owner, abilities, armed) => {
    const d = UNITS.get(typeId);
    return w.add(
      {
        id: nextId++, owner, team: owner, race: d.race, typeId, x, y: 2000, facing: 0,
        speed: d.speed, turnRate: d.turnRate, radius: d.collision || 16, flying: false, flyHeight: 0,
        sightDay: 3000, sightNight: 3000, hp: 600, maxHp: 600, mana: 400, maxMana: 400,
        armor: 0, armorType: d.armorType, weapons: armed ? weaponsFromDef(d) : [],
        castPoint: d.castPoint, castBackswing: d.castBackswing, targetedAs: "ground", moveType: "foot",
        worker: null, depotGold: false, depotLumber: false,
      },
      null,
      { abilities: abilities.map((id) => ({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false })), level: d.level },
    );
  };
  const her = spawn("uban", 2000, 0, [row], true);
  const foe = spawn("hfoo", 2200, 1, [], false);
  const s = {
    w, her, foe, flown: [], effectAt: -1,
    group: (u) => u.buffs.filter((b) => b.group === "possession"),
    art: (u) => s.group(u).flatMap((b) => b.fx.map((f) => [f.path.split("\\").pop(), f.attach.join()])),
    run(sec, until) {
      for (let t = 0; t < sec - 1e-9; t += DT) {
        w.tick(DT);
        if (w.castFires.splice(0).length && s.effectAt < 0) s.effectAt = w.elapsed;
        for (const p of w.projectiles.values()) if (p.art === MISSILE && !s.flown.some((f) => f.id === p.id)) s.flown.push({ id: p.id, art: p.art, speed: p.speed, at: w.elapsed });
        if (until?.()) return;
      }
    },
  };
  return s;
}
const start = (s) => {
  s.w.issueCast(s.her.id, s.her.abilities[0].code, s.foe.id, s.foe.x, s.foe.y);
  s.run(3, () => s.effectAt >= 0);
};

{
  console.log("\nthe hold: she channels, and each wears her own row's model");
  const s = scene();
  start(s);
  check("the mana is spent as the spell goes off", near(s.her.mana, 150, 1), true);
  check("she is not stunned — she is holding the cast", [s.her.stunned, s.her.order, s.w.holdsChannel(s.her.id)], [false, "cast", true]);
  check("the body is", s.foe.stunned, true);
  check("PossessionTarget over the body", s.art(s.foe), [["PossessionTarget.mdx", "overhead"]]);
  check("PossessionCaster over her", s.art(s.her), [["PossessionCaster.mdx", "overhead"]]);
  check("and only the body's is on the info card", [ABILITIES.buff(s.group(s.foe)[0].buffId)?.name, ABILITIES.buff(s.group(s.her)[0].buffId)?.icon ?? ""], ["Possession", ""]);
  check("DataC/DataD: nothing reaches the body", [s.foe.invulnerable, s.foe.magicImmune], [true, true]);
  s.run(4.3);
  check("no missile in all that time", s.flown, []);
  check("…and nobody has changed hands", [s.foe.owner, s.w.units.has(s.her.id)], [1, true]);
}
{
  console.log("\nthe end of it: her soul leaves, lands, and then she is dead");
  const s = scene();
  start(s);
  s.run(6, () => s.flown.length > 0);
  check(`the missile leaves ${(s.flown[0]?.at - s.effectAt).toFixed(2)} s after the effect (4.5)`, near(s.flown[0]?.at - s.effectAt, 4.5, 3 * DT), true);
  check("…and is the row's own, at its own speed", [s.flown[0]?.art, s.flown[0]?.speed], [MISSILE, 1500]);
  check("her body is gone already, and she is not dead", [s.her.vanished, s.w.units.has(s.her.id), s.w.deathEvents.length], [true, true, 0]);
  check("both models are down", [s.art(s.foe), s.art(s.her)], [[], []]);
  check("the body is still theirs until it lands", s.foe.owner, 1);
  const whole = s.foe.hp;
  s.w.applyDamage(s.foe, 5000, 0, "chaos", "", false);
  check("…and nothing can kill it in that time either", [s.foe.invulnerable, s.foe.magicImmune, s.foe.hp === whole], [true, true, true]);
  s.run(2, () => s.foe.owner === 0);
  const flight = s.w.elapsed - s.flown[0].at;
  check(`it lands ${flight.toFixed(3)} s later (0.135 at 200 range)`, near(flight, 0.135, 0.04), true);
  check("…and the body is hers, awake and touchable", [s.foe.owner, s.foe.team, s.foe.stunned, s.foe.invulnerable, s.foe.magicImmune], [0, 0, false, false, false]);
  check("she died with no killer", s.w.deathEvents.map((d) => [d.victim.id, d.killer]), [[s.her.id, null]]);
  check("…no corpse", [...s.w.corpses.values()].length, 0);
  check("…and no death clip", s.w.diedExploded(s.her.id), true);
  check("the selection goes with her", s.w.drainPossessed(), [{ player: 0, from: s.her.id, to: s.foe.id }]);
  check("…once", s.w.drainPossessed(), []);
}
{
  console.log("\nbroken: a Stop ends it, and everybody is let go at once");
  const s = scene();
  start(s);
  s.run(2);
  s.w.stop(s.her.id);
  s.run(DT * 2);
  check("both models down, the body free", [s.art(s.foe), s.art(s.her), s.foe.stunned, s.foe.invulnerable], [[], [], false, false]);
  s.run(5);
  s.w.applyDamage(s.foe, 50, 0, "chaos", "", false);
  check("the body can be hurt again", s.foe.hp < s.foe.maxHp, true);
  check("nothing was taken, and she lives", [s.foe.owner, s.w.units.has(s.her.id), s.flown.length], [1, true, 0]);
}
{
  console.log("\nuntouchable on every step of it, from the effect to the landing");
  const s = scene();
  start(s);
  let open = 0;
  s.run(7, () => {
    if (s.foe.owner !== 1) return true;
    if (!s.foe.invulnerable) open++;
    return false;
  });
  check("not one step open", [open, s.foe.owner, s.foe.invulnerable], [0, 0, false]);
}
{
  console.log("\nkilled inside it: the counterplay");
  const s = scene();
  start(s);
  const before = s.her.hp;
  s.w.applyDamage(s.her, 50, 0, "chaos", "", false);
  check(`she takes DataB's 1.66 of a blow (${(before - s.her.hp).toFixed(0)} of 50)`, near(before - s.her.hp, 83, 1), true);
  s.w.killUnit(s.her.id);
  s.run(DT * 2);
  check("the body is freed", [s.foe.stunned, s.foe.invulnerable, s.foe.owner], [false, false, 1]);
  check("…and she died the ordinary way", s.w.diedExploded(s.her.id), false);
}
{
  console.log("\nthe body killed while her soul is in the air: she steps back out");
  const s = scene();
  start(s);
  s.run(6, () => s.flown.length > 0);
  s.w.killUnit(s.foe.id);
  s.run(0.5);
  check("no record of it is left", s.w.possessions.length, 0);
  check("she is there, and herself", [s.w.units.has(s.her.id), s.her.vanished, s.her.invulnerable], [true, false, false]);
}
{
  console.log("\nReign of Chaos's row: no hold, the same ending");
  const s = scene("Apos");
  start(s);
  check("no buffs on anybody", [s.group(s.foe).length, s.group(s.her).length], [0, 0]);
  s.run(0.1, () => s.flown.length > 0);
  check("her soul leaves at once", [s.flown[0]?.art, s.her.vanished], [MISSILE, true]);
  s.run(1, () => s.foe.owner === 0);
  check("…and takes the body", [s.foe.owner, s.w.units.has(s.her.id)], [0, false]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
