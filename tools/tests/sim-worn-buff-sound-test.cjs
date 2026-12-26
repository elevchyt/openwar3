// Slow has TWO sounds, one a model, and the second one belongs to the slowed unit:
//
//   [Aslo] Casterart = SlowCaster.mdx   SNDXASLC -> "SlowCaster" -> SorceressCastAttack1.wav
//   [Bslo] Targetart = slowtarget.mdx   SNDXASLO -> "Slow"       -> SlowTarget.wav
//
// (Howl of Terror is the same shape, on every unit it reaches.)
//
// The cast-sound chain (mapViewer, drainFxCastFires) plays the first model that has a sound, so
// the target's was never heard. The sim now asks for it as the buff lands: the worn model,
// `soundOnly`, because the unit already wears the picture.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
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
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: "foot",
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon") },
  );
}
/** A caster with `id` on its card at rank 1 and a pool deep enough to press it. */
function caster(w, typeId, id, x, y) {
  const u = spawn(w, typeId, x, y, 0, 0);
  if (!u.abilities.some((a) => a.id === id)) u.abilities.push({ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false });
  u.baseMaxMana = u.maxMana = u.mana = 1000;
  return u;
}
function run(w, seconds) {
  for (let i = 0; i < seconds * 20; i++) w.tick(0.05);
}
const heard = (w) => w.drainSpellEffects().filter((e) => e.soundOnly);

for (const [who, typeId, id] of [["the Sorceress's Slow", "hsor", "Aslo"], ["a creep's Slow", "nkog", "ACsw"]]) {
  console.log(`\n${who} (${id})`);
  const w = world();
  const c = caster(w, typeId, id, 1000, 1000);
  for (const a of c.abilities) a.autocastOn = false;
  const f = spawn(w, "hfoo", 1300, 1000, 1, 1);
  w.drainSpellEffects();
  check("the cast is taken", w.issueCast(c.id, "Aslo", f.id, 0, 0), true);
  check("nothing is heard on the target before it lands", heard(w).length, 0);
  run(w, 2);
  check("the Footman is slowed", f.buffs.some((b) => b.kind === "slow" && b.group === "slow"), true);
  const s = heard(w);
  check("…and one sound is asked for", s.length, 1);
  check("…off the buff's own model", s[0]?.art.toLowerCase(), "abilities\\spells\\human\\slow\\slowtarget.mdx");
  check("…on the Footman, not the caster", s[0]?.targetId, f.id);
}

console.log("\nHowl of Terror: every unit it reaches wears HowlTarget.mdx, and sounds it");
{
  // [BNht] Targetart = HowlTarget.mdl, SNDXASPL -> "SpiritLink" -> SpiritLink1.wav
  const w = world();
  const pit = caster(w, "Npld", "ANht", 1000, 1000);
  const near = [spawn(w, "hfoo", 1200, 1000, 1, 1), spawn(w, "hfoo", 1000, 1200, 1, 1)];
  const far = spawn(w, "hfoo", 2500, 1000, 1, 1);
  const immune = spawn(w, "hfoo", 1000, 800, 1, 1);
  immune.magicImmune = true;
  w.drainSpellEffects();
  SPELL_HANDLERS.ANht(w.spellApi, pit, ABILITIES.get("ANht"), 1, { targetId: 0, x: pit.x, y: pit.y });
  const art = "abilities\\spells\\other\\howlofterror\\howltarget.mdx";
  check("both Footmen in reach wear the model", near.every((f) => f.buffs.some((b) => b.group === "howl" && b.fx[0]?.path.toLowerCase() === art)), true);
  const s = heard(w);
  check("…and each is heard, nobody else", s.map((e) => e.targetId).sort().join(), near.map((f) => f.id).sort().join());
  check("…off that model", s.every((e) => e.art.toLowerCase() === art), true);
  check("the one out of reach and the immune one have nothing", far.buffs.length + immune.buffs.length, 0);
}

console.log("\nA slow that does not take is not heard");
{
  const w = world();
  const c = caster(w, "hsor", "Aslo", 1000, 1000);
  const f = spawn(w, "hfoo", 1300, 1000, 1, 1);
  f.magicImmune = true;
  w.drainSpellEffects();
  SPELL_HANDLERS.Aslo(w.spellApi, c, ABILITIES.get("Aslo"), 1, { targetId: f.id, x: f.x, y: f.y });
  check("a spell-immune unit is not slowed", f.buffs.length, 0);
  check("…and makes no sound", heard(w).length, 0);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall worn-buff sound checks passed");
