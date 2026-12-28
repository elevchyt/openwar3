// Headless check that the map's creeps USE THEIR ABILITIES — with the real 1.30.4 rows.
//
// Reported as "a lot of creeps are not casting or are completely missing their abilities":
// the Ogre Magi never Bloodlusted, the Forest Troll Trapper never Ensnared, the Murloc
// Nightcrawler's blows carried no poison. None of the effects were missing — every creep
// ability is an alias of an implemented code (`ACbb`/`ACbl` are `Ablo`, `ACen` is `Aens`,
// `ACvs` is `Aven`) — and what was wrong was the WIRING, three times over:
//
//   1. `UnitAbilities.slk`'s `auto` column names the BASE CODE on a creep (`nomg auto=Ablo`
//      with `abilList=ACbb`) and the slot id on a player unit (`hmpr auto=Ahea`), so reading it
//      as a slot id armed nothing on any creep caster (data/units.ts `autoArmed`).
//   2. `[ACen] Requires=Roen` — the creep copies keep the racial upgrade requirement, and a
//      neutral player researches nothing, so the trapper's Ensnare was refused at the gate.
//      The row says it is not to be asked: `checkDep` 0 (AbilityDef.checkDep, and
//      sim-neutral-research-test.cjs for the rows that are).
//   3. Nothing ever pressed a creep's NON-autocast buttons at all: the melee AI casts for its
//      seats, and Neutral Hostile has none. `src/ai/creeps.ts` is that caster, gated on the camp
//      being in a fight (SimWorld.creepInFight) — a creep at rest presses nothing.
//
// Every unit here is built from the install's own rows (Units\*.slk + *AbilityFunc.txt via
// `pnpm data:extract`), so the numbers are the game's and not a transcription.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const creeps = require(join(REPO, ".sim-build", "src", "ai", "creeps.js"));
/** The creeps' caster pressing at its first chance: these tests ask WHEN and on WHOM a spell may go.
 *  How long a creep leaves it (CREEP_WAIT) is sim-creep-lab-test.cjs. */
class CreepCaster extends creeps.CreepCaster {
  constructor(w, abilities) {
    super(w, abilities);
    this.eager = true;
  }
}
const { damageMultiplier, armorDamageReduction } = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
/** The unpacked install as a DataSource: exactly the files the loaders name, read off disk.
 *  Case-insensitively, as the store itself is — the extractor kept the archive's own casing
 *  (`Units\\unitUI.slk`), and the loaders ask by the game's. */
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    const parts = p.split("\\");
    let dir = EXTRACT;
    for (const part of parts) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return new Uint8Array(fs.readFileSync(dir));
  },
  exists: () => false, // model variants are the renderer's business
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = Array.isArray(want) ? JSON.stringify(got) === JSON.stringify(want) : got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

const W = 200, H = 200;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const w = new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
  return w;
}

/** A unit from its own row — the same mapping RtsController.addSimUnit makes, minus what a
 *  headless fight never reads. */
let nextId = 1;
function spawn(w, typeId, x, y, owner, team) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  const u = w.add(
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
  return u;
}
/** …and a creep, as `trySeed` finishes one: a post where it stands, its type's sleep flag. */
function creep(w, typeId, x, y) {
  const c = spawn(w, typeId, x, y, -1, -1);
  c.isCreep = true;
  c.guardX = c.x;
  c.guardY = c.y;
  c.guardFacing = c.facing;
  c.aggroRange = c.weapon?.acquire ?? 0;
  c.canSleep = false; // daylight throughout; the sleep test is sim-creep-sleep-test.cjs
  return c;
}
const footman = (w, x, y) => spawn(w, "hfoo", x, y, 0, 0);
const buffOn = (u, kind) => u.buffs.some((b) => b.kind === kind);
const buffIdOn = (u, id) => u.buffs.some((b) => b.buffId && b.buffId.toLowerCase() === id.toLowerCase());

/** No caster at all — for the blocks that drive an ability by hand. */
const caster0 = () => null;

/** Step the world and the creeps' caster together, the way the authority tick does. */
function run(w, caster, seconds) {
  for (let i = 0; i < seconds * 20; i++) {
    if (caster) caster.tick(0.05);
    w.tick(0.05);
  }
}

console.log("the `auto` column arms a creep's autocast at birth");
{
  const w = world();
  const magi = creep(w, "nomg", 1000, 1000);
  const bl = magi.abilities.find((a) => a.code === "Ablo");
  check("the Ogre Magi carries Bloodlust (`ACbb`, code Ablo)", bl?.id, "ACbb");
  check("…and it is armed, because `auto=Ablo` names its code", bl?.autocastOn, true);
  const geo = creep(w, "nkog", 1200, 1000);
  check("the Kobold Geomancer's Slow (`ACsw`, `auto=Aslo`) likewise", geo.abilities.find((a) => a.code === "Aslo")?.autocastOn, true);
  const priest = creep(w, "ndtp", 1400, 1000);
  check("the Dark Troll Shadow Priest's Heal (`Anh1`, `auto=Anhe`) likewise", priest.abilities.find((a) => a.code === "Anhe")?.autocastOn, true);
  const trapper = creep(w, "nftt", 1600, 1000);
  check("the Forest Troll Trapper's Ensnare (`ACen`) is not — its `auto` is `_`", trapper.abilities.find((a) => a.code === "Aens")?.autocastOn, false);
  const raider = spawn(w, "orai", 1800, 1000, 0, 0);
  check("a player unit still reads the column as before (the Raider arms nothing)", raider.abilities.some((a) => a.autocastOn), false);
}

console.log("\nthe creep copy of a racial spell asks for no research (`checkDep` 0)");
{
  const w = world();
  const trapper = creep(w, "nftt", 1000, 1000);
  check("`[ACen] Requires=Roen` does not gate a creep's Ensnare", w.techMeets(trapper.owner, "ACen"), true);
  check("…and the cast is not refused for it", w.castUseError(trapper.id, "Aens"), null);
}

console.log("\nthe Ogre Magi Bloodlusts a camp-mate in a fight, and not at rest");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const magi = creep(w, "nomg", 1000, 1000);
  const ogre = creep(w, "nogr", 1100, 1000);
  run(w, caster, 6);
  check("a camp at rest wears no Bloodlust", buffIdOn(ogre, "Bblo") || buffIdOn(magi, "Bblo"), false);
  const f = footman(w, 1400, 1000); // inside the Ogre's 500 acquisition
  run(w, caster, 8);
  check("the camp turned on the Footman", ogre.order === "attack" && ogre.targetId === f.id, true);
  check("…and the Magi Bloodlusted somebody in the fight", buffIdOn(ogre, "Bblo") || buffIdOn(magi, "Bblo"), true);
}

console.log("\nthe Unbroken Darkweaver's Unholy Frenzy goes on a camp-mate, never on the enemy");
{
  // `[ACuf] targs1` is "air,ground,organic": no allegiance flag, so the click is legal on either side.
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const weaver = creep(w, "nubw", 1000, 1000);
  const ogre = creep(w, "nogr", 1100, 1000);
  const f = footman(w, 1400, 1000);
  const worn = new Set();
  for (let i = 0; i < 8 * 20; i++) {
    caster.tick(0.05); w.tick(0.05);
    f.hp = Math.max(f.hp, 300);
    for (const u of [weaver, ogre, f]) if (buffIdOn(u, "BUhf")) worn.add(u.id);
  }
  check("only the Ogre in the fight is frenzied", [...worn], [ogre.id]);

  const w2 = world();
  const caster2 = new CreepCaster(w2, ABILITIES);
  const alone = creep(w2, "nubw", 1000, 1000);
  const f2 = footman(w2, 1300, 1000);
  let any = false;
  for (let i = 0; i < 8 * 20; i++) {
    caster2.tick(0.05); w2.tick(0.05);
    f2.hp = Math.max(f2.hp, 300);
    any ||= buffIdOn(f2, "BUhf") || buffIdOn(alone, "BUhf");
  }
  check("(the press on the Footman is legal)", w2.castError(alone.id, "Auhf", f2.id), null);
  check("…and alone against him it frenzies nobody", any, false);
}

console.log("\na creep's Anti-magic Shell (ACam) goes on the camp-mate that is fighting, once");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const witch = creep(w, "nubw", 1000, 1000);
  witch.abilities = [{ id: "ACam", code: "Aams", level: 1, cooldownLeft: 0, autocastOn: false }];
  witch.mana = witch.maxMana = witch.baseMaxMana = 500;
  const ogre = creep(w, "nogr", 1100, 1000);
  const f = footman(w, 1400, 1000);
  const on = [];
  const orig = w.issueCast.bind(w);
  w.issueCast = (id, code, tid, ...rest) => {
    const ok = orig(id, code, tid, ...rest);
    if (ok && id === witch.id) on.push(tid);
    return ok;
  };
  for (let i = 0; i < 8 * 20; i++) { caster.tick(0.05); w.tick(0.05); f.hp = Math.max(f.hp, 300); }
  check("one shell, on the Ogre", on, [ogre.id]);
  check("…who is spell immune, and the Footman is not", [ogre.magicImmune, f.magicImmune], [true, false]);
}

console.log("\nthe Forest Troll Trapper Ensnares what ENTERS its reach, not what was already there");
{
  // warcraft3.info 176: "Ensnare is cast on non-hero units that enter the creep's cast range…
  // If a unit is within the cast range while the camp is being started, it therefore won't be
  // ensnared." `[ACen] Rng1` is 500: the puller stands inside it, the reinforcement walks in.
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const trapper = creep(w, "nftt", 1000, 1000);
  creep(w, "nftr", 1080, 1000);
  const puller = footman(w, 1450, 1000);
  const late = footman(w, 1900, 1000); // outside 500 of the trapper when the fight starts
  w.issueHold(late.id); // …and held there, or it rallies to the puller's fight on its own
  const keep = () => { for (const u of [puller, late]) u.hp = Math.max(u.hp, 300); }; // nobody dies: a death ends the fight and resets the rule
  const runKeeping = (secs) => { for (let i = 0; i < secs * 20; i++) { caster.tick(0.05); w.tick(0.05); keep(); } };
  runKeeping(3);
  check("the camp is fighting the puller", trapper.order === "attack" || w.creepInFight(trapper), true);
  check("…who was inside Ensnare's reach when it began and is NOT ensnared", buffOn(puller, "root"), false);
  w.issueMove(late.id, 1300, 1000);
  runKeeping(8);
  check("the Footman who walked in afterwards is", buffOn(late, "root"), true);
  check("…and the puller still is not", buffOn(puller, "root"), false);
}

console.log("\nthe Murloc Nightcrawler's blows poison");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const nc = creep(w, "nmrm", 1000, 1000);
  const f = footman(w, 1200, 1000);
  run(w, caster, 8);
  check("the Footman carries the Envenomed Weapons poison", buffOn(f, "dot"), true);
  check("…and the Nightcrawler is the source", f.buffs.some((b) => b.kind === "dot" && b.sourceId === nc.id), true);
}

console.log("\na deliberate cast: the Harpy Queen Cyclones, once the camp is roused");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const queen = creep(w, "nhrq", 1000, 1000);
  // Cyclone `[ACcy] Rng1` reaches well past her 500 acquisition: a Footman standing at 650
  // is a legal target and NOT a fight.
  const f = footman(w, 1650, 1000);
  // (A Cyclone is worn as `Bcy2`, the row's second id — tools/abilities-lab A 138.)
  run(w, caster, 6);
  check("a Footman outside her aggro range is not Cycloned", buffIdOn(f, "Bcy2"), false);
  check("…and she has not moved to fight him", queen.order, "idle");
  const f2 = footman(w, 1400, 1000);
  run(w, caster, 8);
  check("once the camp is in a fight somebody is Cycloned", buffIdOn(f, "Bcy2") || buffIdOn(f2, "Bcy2"), true);
}

console.log("\nthe Troll Priest heals a hurt camp-mate out of combat, and nothing else at rest");
{
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const priest = creep(w, "ndtp", 1000, 1000);
  const troll = creep(w, "ndtr", 1100, 1000);
  troll.hp = 100;
  run(w, caster, 4);
  check("the Dark Troll was healed at the post", troll.hp > 100, true);
  const geoW = world();
  const geoCaster = new CreepCaster(geoW, ABILITIES);
  const geo = creep(geoW, "nkog", 1000, 1000);
  geo.aggroRange = 300; // a "Camp" creep with the map's tighter acquisition
  const passer = footman(geoW, 1550, 1000); // inside Slow's reach + search, outside 300
  run(geoW, geoCaster, 6);
  check("the Geomancer does not Slow a passer-by the camp is not fighting", buffOn(passer, "slow"), false);
  check("…nor walk out after him", geo.order, "idle");
}

console.log("\nthe Kobold Geomancer runs BOTH autocasts and Slows the camp's fight (issue #176)");
{
  // Its card is `ACsw,ACdm` and both are autocasts. A player's button is one-at-a-time, the AI's
  // arming is not (SimWorld.armAutocast) — through the toggle the two put each other out every
  // caster pass and the Geomancer ran half of each.
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const geo = creep(w, "nkog", 1000, 1000);
  creep(w, "nkol", 1080, 1000);
  creep(w, "nkob", 1000, 1080);
  const puller = footman(w, 1450, 1000);
  const second = footman(w, 1700, 1100);
  const third = footman(w, 1700, 900);
  const army = [puller, second, third];
  const keep = () => { for (const u of army) u.hp = Math.max(u.hp, 300); };
  const slowCasts = [];
  const orig = w.issueCast.bind(w);
  w.issueCast = (id, code, tid, x, y, auto) => {
    const ok = orig(id, code, tid, x, y, auto);
    if (ok && id === geo.id && code === "Aslo") slowCasts.push(tid);
    return ok;
  };
  // Two seconds of FIGHT: the camp's first look lands anywhere in its first half-second now
  // (the acquire scans are phased off the unit id, issue #386), so the window carries it.
  for (let i = 0; i < 2.5 * 20; i++) { caster.tick(0.05); w.tick(0.05); keep(); }
  check("Slow and Abolish Magic are armed together", geo.abilities.every((a) => a.autocastOn), true);
  check("the first Slow goes on the camp's focus — the puller", slowCasts[0], puller.id);
  for (let i = 0; i < 20 * 20; i++) { caster.tick(0.05); w.tick(0.05); keep(); }
  check("…it is cast again off cooldown, on somebody NOT already slowed", slowCasts.length >= 2 && slowCasts[1] !== slowCasts[0], true);
  // Command Aura's buff on the camp-mates is a real aura: it is no work for a dispel.
  check("no Abolish Magic is spent on a fight with nothing to dispel", geo.mana >= geo.maxMana - 50 * slowCasts.length, true);
}

console.log("\na body wearing a creep's Slow is the camp's to hunt, and an aura is no dispel's work");
{
  const w = world();
  const geo = creep(w, "nkog", 1000, 1000);
  for (const a of geo.abilities) a.autocastOn = false; // the Slow below is aimed by hand
  const kob = creep(w, "nkob", 1080, 1000);
  const puller = footman(w, 1300, 1000);
  const other = footman(w, 1400, 1150);
  const keep = () => { for (const u of [puller, other]) u.hp = Math.max(u.hp, 300); };
  for (let i = 0; i < 2 * 20; i++) { w.tick(0.05); keep(); }
  check("the Kobold is on the puller", kob.targetId, puller.id);
  check("the Slow is legal on him", w.castError(geo.id, "Aslo", other.id), null);
  w.issueCast(geo.id, "Aslo", other.id);
  for (let i = 0; i < 3 * 20; i++) { w.tick(0.05); keep(); }
  check("the other Footman is slowed", other.buffs.some((b) => b.group === "slow"), true);
  check("…and the Kobold has left the puller for him", kob.targetId, other.id);
  const { worthDispelling } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const f = footman(w, 3000, 3000);
  f.buffs.push({ kind: "armor", group: "AHad:armor", timeLeft: 0.5, total: 0.5, sourceId: f.id, value: 1, value2: 0, art: "", fx: [], buffId: "BHad", delay: 0, aura: true });
  check("an aura's buff on an enemy is not worth a dispel", worthDispelling(f, w.units, false, true), false);
  f.buffs[0].aura = false;
  check("…the same buff CAST on it is", worthDispelling(f, w.units, false, true), true);
  // A drain is the caster's CHANNEL, not a debuff left on its victim: a drained creep has
  // nothing for its own Abolish Magic to take (Test Area, a Shadow Priest dispelling itself).
  const drained = creep(w, "nfsp", 3400, 3400);
  drained.buffs.push({ kind: "dot", group: "drain", timeLeft: 5, total: 5, sourceId: other.id, value: 20, value2: 0, art: "", fx: [], delay: 0 });
  check("a drain on a creep is not worth its own side's dispel", worthDispelling(drained, w.units, true, true), false);
  drained.buffs[0].group = "slow";
  check("…an enemy's timed debuff in its place is", worthDispelling(drained, w.units, true, true), true);
}

console.log("\nunder a storm a creep does not dispel a burn no dispel removes");
{
  // The Forest Troll Shadow Priest (Abolish Magic) and the Doom Guard (Dispel Magic), rained on.
  const storm = (typeId, id, extra) => {
    const w = world();
    const caster = new CreepCaster(w, ABILITIES);
    const c = creep(w, typeId, 1000, 1000);
    c.hp = c.maxHp = c.baseMaxHp = 90000;
    c.mana = c.maxMana = c.baseMaxMana = 2000;
    c.abilities = c.abilities.filter((x) => x.code === "Aadm" || x.code === "Adis");
    const lord = spawn(w, "Nplh", 1130, 1000, 0, 0); // in reach, so nobody walks out of the rain
    lord.hp = lord.maxHp = lord.baseMaxHp = 90000;
    lord.mana = lord.maxMana = lord.baseMaxMana = 2000;
    lord.abilities = [{ id, code: ABILITIES.get(id).code, level: 1, cooldownLeft: 0, autocastOn: false }];
    const slow = { kind: "slow", group: "slow", timeLeft: 60, total: 60, sourceId: lord.id, value: 0.1, value2: 0, art: "", fx: [], buffId: "Bslo", delay: 0 };
    let casts = 0, worn = 0, hurt = false;
    const orig = w.issueCast.bind(w);
    w.issueCast = (uid, ...rest) => {
      const ok = orig(uid, ...rest);
      if (ok && uid === c.id) casts++;
      return ok;
    };
    const began = w.issueCast(lord.id, ABILITIES.get(id).code, 0, 1000, 1000);
    for (let i = 0; i < 12 * 20; i++) {
      if (extra && i === 60) c.buffs.push({ ...slow });
      caster.tick(0.05);
      const hp = c.hp;
      w.tick(0.05);
      if (w.spellFields.length && c.hp < hp) hurt = true;
      if (c.buffs.some((b) => b.sourceId === lord.id && b.kind === "dot")) worn++;
    }
    return { began, hurt, burnt: worn > 40, casts, slowed: c.buffs.some((b) => b.group === "slow") };
  };
  for (const [id, burns] of [["ANrf", true], ["ACrf", false], ["ACrg", true], ["AHbz", false], ["ACbz", false], ["AHfs", false], ["AUdd", false], ["ANmo", false]]) {
    for (const who of ["nfsp", "nbal"]) {
      const r = storm(who, id);
      check(`${who} under ${ABILITIES.get(id).name} (${id}): hurt, ${burns ? "burning, " : ""}and no dispel cast`, [r.began, r.hurt, r.burnt, r.casts], [true, true, burns, 0]);
    }
  }
  const s = storm("nfsp", "ANrf", true);
  check("a Slow laid on it in the same rain is still taken off, with one cast", [s.casts, s.slowed], [1, false]);
  // …and Dispel Magic, which is thrown at a crowd, is not thrown at one that only burns.
  const crowd = (group) => {
    const w = world();
    const caster = new CreepCaster(w, ABILITIES);
    const c = creep(w, "nbal", 1000, 1000);
    c.hp = c.maxHp = c.baseMaxHp = 90000;
    c.mana = c.maxMana = c.baseMaxMana = 2000;
    c.abilities = c.abilities.filter((x) => x.code === "Adis");
    const army = [footman(w, 1200, 1000), footman(w, 1200, 1080), footman(w, 1200, 920)];
    let casts = 0;
    const orig = w.issueCast.bind(w);
    w.issueCast = (uid, ...rest) => {
      const ok = orig(uid, ...rest);
      if (ok && uid === c.id) casts++;
      return ok;
    };
    for (let i = 0; i < 8 * 20; i++) {
      for (const f of army) {
        f.hp = f.maxHp;
        if (!f.buffs.some((b) => b.group === group)) f.buffs.push({ kind: "dot", group, timeLeft: 3, total: 3, sourceId: c.id, value: 5, value2: 0, art: "", fx: [], buffId: "", delay: 0, undispellable: group === "ANrf" });
      }
      caster.tick(0.05);
      w.tick(0.05);
    }
    return casts;
  };
  check("a Doom Guard throws no Dispel Magic at Footmen who only burn in a rain", crowd("ANrf"), 0);
  check("(…and does at the same Footmen under another timed buff)", crowd("soulburn") > 0, true);
  // Nor does a dispel aimed by hand take a burn off: Liquipedia's Dispel page lists Rain of Fire's and
  // both breaths' among the debuffs no dispel removes.
  const w = world();
  const lord = spawn(w, "Nplh", 1500, 1000, 0, 0);
  const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const frost = footman(w, 2000, 2000);
  frost.owner = frost.team = 1;
  SPELL_HANDLERS.ACbf(w.spellApi, lord, ABILITIES.get("ACbf"), 1, { x: 2000, y: 2000, targetId: frost.id });
  frost.buffs.push({ kind: "dot", group: "soulburn", timeLeft: 9, total: 9, sourceId: lord.id, value: 1, value2: 0, art: "", fx: [], buffId: "", delay: 0 });
  check("Breath of Frost lights its burn", frost.buffs.some((b) => b.group === "breathoffrost"), true);
  w.spellApi.dispel(frost);
  check("a dispel leaves it, and takes the Soul Burn beside it", frost.buffs.filter((b) => b.kind === "dot").map((b) => b.group), ["breathoffrost"]);
}

// ======================================================================================
//  The five abilities Wowpedia's "Warcraft III creep abilities" page lists that had no
//  implementation at all. Each block quotes that page and names the columns the numbers come
//  from (Units\AbilityMetaData.slk's field groups through UI\WorldEditStrings.txt).
// ======================================================================================

console.log("\nThe Destroyer: Absorb Mana's room, and an immunity its own side's buffs meet too");
{
  const w = world();
  const d = spawn(w, "ubsp", 1000, 1000, 0, 0);
  const necro = spawn(w, "unec", 1100, 1000, 0, 0);
  const ghoul = spawn(w, "ugho", 1000, 1100, 0, 0);
  const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const press = (caster, id, t) => SPELL_HANDLERS[ABILITIES.get(id).code](w.spellApi, caster, ABILITIES.get(id), 1, { x: t.x, y: t.y, targetId: t.id });
  necro.maxMana = 400;
  const absorb = (mine, its) => { d.mana = mine; necro.mana = its; press(d, "Aabs", necro); return [d.mana, necro.mana]; };
  check("50 short of full, it takes 50 and leaves 150", absorb(d.maxMana - 50, 200), [d.maxMana, 150]);
  check("full, it takes nothing", absorb(d.maxMana, 200), [d.maxMana, 200]);
  check("with room, it takes the lot", absorb(0, 200), [200, 0]);
  check("(the Destroyer is magic immune)", d.magicImmune, true);
  const aim = (id, t) => w.targetError(necro, t, ABILITIES.get(id).targetFlags, ABILITIES.get(id).code);
  for (const id of ["Ablo", "Ainf", "Auhf", "AUfu", "Aams", "AIuf"]) check(`${id} is refused on it, and not on a Ghoul`, [aim(id, d), aim(id, ghoul)], ["Immunetomagic", null]);
  press(necro, "Ablo", ghoul);
  check("Bloodlust carries its row's own growth (DataC1 0.3)", ghoul.buffs.find((b) => b.group === "bloodlust")?.grow, 0.3);
  press(necro, "Aroa", necro);
  check("Roar passes it by and reaches the Ghoul beside it", [buffOn(d, "damagePct"), buffOn(ghoul, "damagePct")], [false, true]);
}

console.log("\nDevour: the creeps' own code, and the Max Creep Level nobody was reading");
{
  // "Consumes a target unit, slowly digesting it and dealing 5 damage per second to it. If
  // the creep is killed while the consumed unit is still digesting, the unit that was
  // devoured will pop out." `Dev1` "Max Creep Level" is DataA on BOTH `Adev` and `ACdv`; the
  // damage is `Advc` DataB (`Dev2` "Damage per Second"), which the creep's Ubertip cites.
  const w = world();
  const dragon = creep(w, "nadr", 1000, 1000); // Blue Dragon: ACdv + the Advc hold
  const f = footman(w, 1060, 1000);
  check("the cast is legal", w.castError(dragon.id, "ACdv", f.id), null);
  w.issueCast(dragon.id, "ACdv", f.id);
  run(w, caster0(w), 2);
  check("the Footman is inside the dragon", f.devouredBy, dragon.id);
  check("…and the dragon is holding it", dragon.devouring, f.id);
  const before = f.hp;
  run(w, null, 4);
  const dps = (before - f.hp) / 4;
  // A meal rides INSIDE its devourer, so it is always in reach of whoever fights the thing.
  const sorc = spawn(w, "hsor", 1100, 1000, 1, 1);
  const slow = sorc.abilities.find((x) => x.code === "Aslo") ?? (sorc.abilities.push({ id: "Aslo", code: "Aslo", level: 1, cooldownLeft: 0, autocastOn: true }), sorc.abilities.at(-1));
  sorc.mana = sorc.maxMana = 400;
  const def = ABILITIES.get("Aslo");
  const pick = () => w.autocastTarget(sorc, 2000, false, "Aslo", false, def.targetFlags, [])?.id ?? null;
  check("no autocast Slow at a swallowed Footman", [slow.code, pick()], ["Aslo", null]);
  check("…nor one by hand", w.castError(sorc.id, "Aslo", f.id), "");
  check("…and no area finds it", w.spellApi.unitsInArea(f.x, f.y, 300).includes(f), false);
  check("…digesting at Advc DataB's 5 a second", Math.round(dps), 5);
  w.kill(dragon);
  check("killing the devourer frees the prey", f.devouredBy, 0);
  check("…alive", f.hp > 0, true);
  check("…and a target again", pick(), f.id);
}
{
  // The Kodo's own row says level 5, so the Dragon (level 10) is refused with the game's own
  // line — `Units\CommandStrings.txt [Errors] Creeptoopowerful` "That creature is too powerful."
  const w = world();
  const kodo = spawn(w, "okod", 1000, 1000, 0, 0);
  const gnoll = creep(w, "ngno", 1060, 1000); // level 1
  const lord = creep(w, "nogl", 1000, 1060); // Ogre Lord, level 7.
  check("a Kodo may swallow a level 1 Gnoll", w.castError(kodo.id, "Adev", gnoll.id), null);
  check("…and not a level 7 Ogre Lord", w.castError(kodo.id, "Adev", lord.id), "Creeptoopowerful");
  const dragon = creep(w, "nadr", 940, 1000);
  // Spell immunity does not keep a unit out of a Kodo's mouth; a Dragon's level does.
  check("…and a Dragon is refused for its level, not its spell immunity", w.castError(kodo.id, "Adev", dragon.id), "Creeptoopowerful");
}

console.log("\nDevour: one meal at a time, no swing at it, and its owner sees from the belly");
{
  // The developer's report against the real client: while a unit is being digested the eater
  // may not devour again (the button leaves the card); the Kodo must not go on attacking the
  // unit it swallowed; the meal's owner keeps its sight, which travels with the Kodo; and a
  // Kodo killed mid-meal lets it out.
  const w = world();
  const kodo = spawn(w, "okod", 1000, 1000, 0, 0);
  const gnoll = creep(w, "ngno", 1200, 1000); // level 1, inside the Kodo's 500 range
  const gnoll2 = creep(w, "ngno", 1000, 1200);
  w.issueAttack(kodo.id, gnoll.id);
  run(w, null, 1);
  check("the Kodo is fighting the Gnoll", kodo.targetId, gnoll.id);
  w.issueCast(kodo.id, "Adev", gnoll.id);
  run(w, null, 2);
  check("the Gnoll is inside the Kodo", gnoll.devouredBy, kodo.id);
  check("…the Kodo is not swinging at its meal", kodo.swingLeft >= 0 && kodo.swingTargetId === gnoll.id, false);
  check("…nor holding it as a target", kodo.targetId === gnoll.id, false);
  check("a second Devour is refused at the button (silently)", w.castUseError(kodo.id, "Adev"), "");
  check("…and at the door", w.issueCast(kodo.id, "Adev", gnoll2.id), false);
  check("…while digesting", w.bellyFull(kodo, "Adev"), true);
  // Walk the Kodo away: the meal rides along, so its owner's sight is cast from the belly.
  w.issueMove(kodo.id, 1800, 1000);
  run(w, null, 3);
  check("the meal rides with the Kodo", Math.hypot(gnoll.x - kodo.x, gnoll.y - kodo.y) < 1, true);
  check("…still alive", gnoll.hp > 0, true);
  w.kill(kodo);
  check("killing the Kodo spits the meal out", gnoll.devouredBy, 0);
  check("…beside the body, not where it was eaten", Math.hypot(gnoll.x - kodo.x, gnoll.y - kodo.y) < 200, true);
  check("…and the button is free again", w.bellyFull(kodo, "Adev"), false);
}

console.log("\nDevour: the meal does NOTHING from the belly");
{
  // The developer's report: a swallowed Grunt kept attacking the Kodo it was inside. Its idle
  // auto-acquired the nearest enemy — the Kodo, at distance zero — and nothing stopped it.
  const w = world();
  const kodo = spawn(w, "okod", 1000, 1000, 0, 0);
  const grunt = spawn(w, "ogru", 1080, 1000, 1, 1);
  w.issueCast(kodo.id, "Adev", grunt.id);
  run(w, null, 2);
  check("the Grunt is inside the Kodo", grunt.devouredBy, kodo.id);
  const hp = kodo.hp;
  run(w, null, 4);
  check("…and has not hit it from the belly", kodo.hp >= hp, true);
  check("…nor picked it as a target", grunt.targetId, null);
  check("…nor holds any order but idle", grunt.order, "idle");
  check("an order to the meal is refused", w.issueAttack(grunt.id, kodo.id, true, true), false);
  check("…a move too", w.issueMove(grunt.id, 1500, 1500), false);
}

console.log("\nReincarnation: the creep row (`ACrn`), on creeps rather than heroes");
{
  // Wowpedia (Creep): "Centaur Khans, Ancient Wendigos and Ancient Sasquatches come with
  // Reincarnation, reviving themselves, but will permanently die if they are killed before
  // their Reincarnation is reset." `[ACrn] Cool1` is 240.
  const w = world();
  const wendigo = creep(w, "nwna", 1000, 1000);
  const ab = wendigo.abilities.find((a) => a.code === "ACrn");
  check("the Ancient Wendigo carries it", !!ab, true);
  w.landDamage(wendigo, 99999, 0, false);
  check("killed, it is not dead", w.units.has(wendigo.id), true);
  // `[ACrn] Ore1` "Reincarnation Delay" = 7. It is DOWN for that long — one hit point,
  // untouchable, doing nothing, with ReincarnationTarget standing over it.
  check("…it is down for the delay", Math.round(wendigo.reviveT), 7);
  check("…off the field, and so untouchable", wendigo.vanished && wendigo.invulnerable, true);
  check("…and a blow lands nothing on it", (w.landDamage(wendigo, 99999, 0, false), Math.round(wendigo.hp)), 1);
  check("…with the 240-second cooldown running", Math.round(ab.cooldownLeft), 240);
  // It goes down the way it DIES (issue #179, the Ankh's shape): its body lies in its Death
  // pose for the delay (REINCARNATION_BODY, drawn by rts.lieDown) under ReincarnationTarget's
  // grave, which carries its own events so its Death — the rise — plays Reincarnation.wav.
  check("…its body lies where it fell", wendigo.buffs.map((b) => b.group).join(), "reincarnation");
  check("…under the grave, held for the delay, sound and all",
    w.drainSpellEffects().filter((f) => /ReincarnationTarget/i.test(f.art)).map((f) => [f.anim, Math.round(f.life), f.events].join()).join(";"), "hold,7,true");
  run(w, null, 7.5);
  check("…and gets up out of it", wendigo.buffs.some((b) => b.group === "reincarnation"), false);
  check("…and it is on its feet at full health", Math.round(wendigo.hp), Math.round(wendigo.maxHp));
  check("…back on the field", wendigo.vanished, false);
  w.landDamage(wendigo, 99999, 0, false);
  check("killed again before the 240 is up, it stays dead", w.units.has(wendigo.id), false);
}

console.log("\nFrenzy: a self-buff autocast, which no autocast shape reached before");
{
  // "Increases this unit's attack rate by 40% and movement speed by 25%." `Blo1..Blo3` are
  // declared for "Ablo,ACbl,Afzy" together, so Frenzy's columns ARE Bloodlust's.
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const quill = creep(w, "nqb2", 1000, 1000);
  check("its `auto` column arms Frenzy", quill.abilities.find((a) => a.code === "Afzy")?.autocastOn, true);
  run(w, caster, 4);
  check("at rest the quillbeast does not frenzy", buffIdOn(quill, "Bfzy"), false);
  const f = footman(w, 1200, 1000);
  run(w, caster, 6);
  check("in a fight it does", buffIdOn(quill, "Bfzy"), true);
}

console.log("\nHardened Skin: 12 off every attack, never below 3");
{
  // "Reduces all attacks on the unit by 12 damage. Attacks cannot be reduced below 3 damage."
  // `Ssk2` Minimum Damage 3, `Ssk3` Ignored Damage 12 — taken off the blow BEFORE the damage
  // table and the armour value (Xander Dorn, "the Math of Hardened Skin": 100 → (100−12)×0.75×
  // 0.80645 = 53.226). So a Footman's 12-13 is cut to the floor of 3 FIRST and the table then
  // scales that (Normal vs the Giant's Medium ×1.5, its 4 armour ×0.806) to ~3.6; applied last
  // it would have landed exactly 3.
  const w = world();
  const giant = spawn(w, "emtg", 1000, 1000, 0, 0);
  const f = spawn(w, "hfoo", 1080, 1000, 1, 1);
  check("the Mountain Giant carries Hardened Skin", giant.abilities.some((a) => a.code === "Assk"), true);
  w.issueAttack(f.id, giant.id, true, true);
  const blows = [];
  let prev = giant.hp;
  for (let i = 0; i < 20 * 12; i++) {
    w.tick(0.05);
    if (giant.hp < prev - 0.01) blows.push(prev - giant.hp);
    prev = giant.hp;
  }
  check("the Footman landed some blows", blows.length > 2, true);
  const perHit = blows.reduce((a, b) => a + b, 0) / Math.max(1, blows.length);
  const want = 3 * damageMultiplier(f.weapon.attackType, giant.armorType) * (1 - armorDamageReduction(giant.armor));
  check(`each lands the 3 floor AFTER the cut, then scaled by type and armour (${want.toFixed(3)})`, Math.abs(perHit - want) < 0.01, true);
}

console.log("\nPermanent Immolation: alight from birth, on a unit with no mana");
{
  // "Burns nearby enemy units for 10 points of damage per second." `[ANpi] Area1` 220,
  // `DataA` 10, `Cost1`/`DataB` 0 — no toggle, nothing to pay.
  const w = world();
  const inf = creep(w, "ninf", 1000, 1000);
  check("the Infernal has no mana pool", inf.maxMana, 0);
  // `[BNpi] Targetart=` — empty: the Infernal's flames are its own model's. It answers to the buff
  // all the same, and so do the ones it burns (tools/abilities-lab C 779).
  check("…and wears no buff art, [BNpi] naming none", inf.buffs.every((b) => !b.art), true);
  // Disarmed for the measurement: an Infernal that is also SWINGING at these Footmen makes
  // the burn unreadable (it was 45 a second, most of it a fist).
  inf.weapons = [];
  inf.weapon = null;
  inf.aggroRange = 0;
  const near = footman(w, 1150, 1000); // inside 220
  const far = footman(w, 1600, 1000); // outside it
  // …and both HELD: the burn makes `near` retaliate, and an idle `far` rallies to the fight
  // its ally has started (acquireOrAssist) and walks into the circle it is meant to be outside.
  w.issueHold(near.id);
  w.issueHold(far.id);
  const b0 = near.hp;
  run(w, null, 3.9); // four burns: the first is at once
  check("a Footman beside it burns", near.hp < b0, true);
  check("…at DataA's 10 a second", Math.round((b0 - near.hp) / 4), 10);
  check("…and one out of the circle does not", far.hp, far.maxHp);
  const b1 = near.hp;
  run(w, null, 4);
  check("…and still burns after eight seconds of no mana", near.hp < b1, true);
}

console.log("\nPermanent Immolation (graphic): `[Bpig]`'s red flames, worn for as long as it is owned");
{
  // `[Bpig] Targetart = …\ImmolationRed\ImmolationRedTarget.mdl`, `Targetattach = chest`.
  const w = world();
  const dh = spawn(w, "Edem", 1000, 1000, 0, 0);
  const worn = () => dh.buffs.filter((b) => b.buffId === "Bpig");
  // A hero skill at rank 0 (Test of Balance makes it one) is not burning yet.
  dh.abilities.push({ id: "Apig", code: "Apig", level: 0, cooldownLeft: 0, autocastOn: false });
  dh.abilities.push({ id: "AEim", code: "AEim", level: 1, cooldownLeft: 0, autocastOn: false });
  run(w, null, 1);
  check("unlearned, it wears nothing", worn().length, 0);
  dh.abilities.find((a) => a.id === "Apig").level = 1;
  run(w, null, 1);
  check("learned, it wears one fire", worn().length, 1);
  check("…the buff row's own model", /ImmolationRedTarget/i.test(worn()[0]?.fx?.[0]?.path ?? ""), true);
  check("…on the row's own bone", (worn()[0]?.fx?.[0]?.attach ?? []).join(","), "chest");
  check("…and the toggle beside it is out", dh.immolation, "");
  dh.mana = dh.maxMana;
  check("…and still pressable", w.issueCast(dh.id, "AEim"), true);
  check("…which lights the toggle, not the permanent one", dh.immolation, "AEim");
  w.issueCast(dh.id, "AEim");
  check("…and putting it out leaves the permanent fire", `${dh.immolation}|${worn().length}`, "|1");
  const near = spawn(w, "hfoo", 1150, 1000, 1, 1);
  w.issueHold(near.id);
  dh.weapons = [];
  dh.weapon = null;
  const b0 = near.hp;
  run(w, null, 4);
  check("…and the row's own DataA burns", Math.round((b0 - near.hp) / 4), 10);
  dh.abilities.find((a) => a.id === "Apig").level = 0;
  run(w, null, 1);
  check("unlearned again, the fire goes out", worn().length, 0);
  dh.abilities.find((a) => a.id === "Apig").level = 1;
  run(w, null, 1);
  w.removeAbility(dh.id, "Apig");
  check("taken off by a script, at once", worn().length, 0);
}

console.log("\nImmolation: an instant toggle — priced once to light, free to put out, and no order lost");
{
  // `[AEim]` is an order pair (`immolation`/`unimmolation`) with `Cast1` 0 and no
  // `Animnames`, so the press is the whole cast (IMMEDIATE): no wind-up, no cast clip, and
  // the Demon Hunter keeps whatever he was doing. `Cost1` = 25 lights it, ONCE — it used to
  // be charged at the commit and again in the toggle — and "Deactivate Immolation to stop
  // draining mana" (its Ubertip) costs nothing (castCost).
  const w = world();
  const dh = spawn(w, "Edem", 1000, 1000, 0, 0);
  // A hero's spells are `heroAbilList`, learned at rank 0; `spawn` seeds only `abilList`. So
  // the Demon Hunter is handed Immolation at rank 1 here, as a learn-skill would.
  check("the Demon Hunter's row names Immolation", UNITS.get("Edem").heroAbilities.includes("AEim"), true);
  dh.abilities.push({ id: "AEim", code: "AEim", level: 1, cooldownLeft: 0, autocastOn: false });
  dh.maxMana = 200;
  dh.mana = 100;
  w.issueMove(dh.id, 1000, 3000);
  check("he is walking", dh.order, "move");
  check("the press is accepted", w.issueCast(dh.id, "AEim"), true);
  check("…and lights him on the spot", !!dh.immolation, true);
  check("…for Cost1 = 25, charged once", Math.round(dh.mana), 75);
  check("…with no pending cast to wind up", dh.pendingCast, null);
  check("…and his walk untouched", dh.order, "move");
  check("the second press is accepted", w.issueCast(dh.id, "AEim"), true);
  check("…and puts him out", dh.immolation, "");
  check("…for nothing", Math.round(dh.mana), 75);
  // …and the flare on each unit he burns rides that unit's head: `[BEim] Specialart =
  // ImmolationDamage.mdl`, `Specialattach = head`, one Stand's worth each second.
  w.issueCast(dh.id, "AEim");
  const f = spawn(w, "hfoo", 1100, 1000, 1, 1);
  w.issueHold(f.id);
  w.issueHold(dh.id);
  dh.weapons = []; // disarmed, so the burn is the only thing that lands
  dh.weapon = null;
  const hp0 = f.hp;
  run(w, null, 2.2);
  check("a Footman inside Area1 burns", f.hp < hp0, true);
  const flares = w.drainSpellEffects().filter((e) => /ImmolationDamage/i.test(e.art));
  check("…and each burn stamps the flare", flares.length >= 2, true);
  check("…hung on the burnt unit's head", flares[0] && flares[0].attach && flares[0].attach.join(","), "head");
  check("…following that unit", flares[0] && flares[0].targetId, f.id);
  check("…for exactly its Stand", flares[0] && [flares[0].anim, flares[0].life].join("/"), "stand/0");
}

console.log("\nInferno: the meteor is in the air for its Impact Delay, and the crash stuns");
{
  // "Summons an Infernal from the sky, causing area effect damage where it lands."
  // `Uin1..Uin4`: DataA 50 damage, DataB 360 s (the Dreadlord's own `AUin` says 180),
  // DataC **1 s Impact Delay**, UnitID1 `ninf`; `Dur1`/`HeroDur1` 4/2 are the STUN with
  // `BuffID1 = BNin`.
  const w = world();
  const def = ABILITIES.get("ANin");
  check("`ANin` is a point ability with a handler", def && def.target, "point");
  check("…its Impact Delay column reads 1", def.levelData[0].data[2], 1);
  check("…and it summons an Infernal", def.levelData[0].summon, "ninf");
  // The caster is parked far from the victims and the victims are HELD, or they simply walk
  // out from under the meteor — which is the whole point of an impact delay, and cost this
  // test a run to notice.
  const lord = creep(w, "nbal", 1000, 1000);
  lord.aggroRange = 0;
  lord.abilities.push({ id: "ANin", code: "ANin", level: 1, cooldownLeft: 0, autocastOn: false });
  lord.mana = lord.maxMana = 500;
  const f = footman(w, 1700, 1000);
  const f2 = footman(w, 1760, 1000);
  // …and a stand of trees: two inside the crash's 250, one outside it (issue #189: the landing
  // "flattens/destroys trees in a 250 area of effect", though targs1 names no `tree`).
  const inA = w.addTree(1730, 1150);
  const inB = w.addTree(1900, 1000);
  const out = w.addTree(1730, 1400);
  w.issueHold(f.id);
  w.issueHold(f2.id);
  w.issueCast(lord.id, "ANin", 0, 1730, 1000);
  run(w, null, 0.5);
  check("half a second in, the Footmen are untouched", f.hp === f.maxHp && f2.hp === f2.maxHp, true);
  check("…and so is the forest", w.trees.has(inA.id) && w.trees.has(inB.id), true);
  run(w, null, 1);
  check("a second later they are hurt", f.hp < f.maxHp && f2.hp < f2.maxHp, true);
  check("…by DataA's 50", Math.round(f.maxHp - f.hp), 50);
  check("the meteor was the row's own Effectart, InfernalBirth", w.drainSpellEffects().some((e) => /InfernalBirth/i.test(e.art)), true);
  check("…the trees inside Area1 are flattened", !w.trees.has(inA.id) && !w.trees.has(inB.id), true);
  check("…and the one outside it stands", w.trees.has(out.id), true);
  check("…and stunned (the ordinary `BPSE`)", buffIdOn(f, "BPSE") && buffIdOn(f2, "BPSE"), true);
  // It has the overhead swirl of the engine's own `[BPSE]`: whatever stuns a unit,
  // the unit wears it.
  const swirl = (u) => u.buffs.some((b) => b.kind === "stun" && b.fx.some((x) => /ThunderclapTarget/i.test(x.path) && x.attach.join() === "overhead"));
  check("…with the stun swirl over their heads", swirl(f) && swirl(f2), true);
  const stars = footman(w, 2400, 2400);
  w.applyBuffInternal(stars, { kind: "stun", timeLeft: 2, sourceId: lord.id, buffId: "BUim", art: "Stars.mdx", fx: [{ path: "Stars.mdx", attach: ["overhead"] }] });
  check("…while a stun with art of its own keeps that", stars.buffs.find((b) => b.kind === "stun").fx.map((x) => x.path).join(), "Stars.mdx");
  const spun = footman(w, 2600, 2400);
  w.applyBuffInternal(spun, { kind: "stun", group: "cyclone", timeLeft: 2, sourceId: lord.id });
  check("…and a cycloned unit, which is not stunned to look at, wears none", swirl(spun), false);
  // The summon is a REQUEST the renderer drains (a headless host never does), so what the
  // sim owes is the request — `ninf`, at the impact point, for DataB.
  const req = w.drainSummonRequests().find((r) => r.unitId === "ninf");
  check("…and an Infernal is owed", !!req, true);
  check("…at the impact point", req && Math.round(req.x), 1730);
  check("…for DataB's 360 seconds", req && Math.round(req.summonLeft), 360);
}

console.log("\nHide takes itself: standing about at night is the whole condition");
{
  // Liquipedia (Hide): "Hiding units lie in wait for enemies without attacking… Units will
  // hold position and hold their fire". `[Ashm] DataA` "Fade Duration" is 1.5, which is the
  // buff's own delay — so a unit is half-there for a second and a half before it is gone.
  const w = world();
  w.timeOfDay = 21; // night
  const crawler = creep(w, "nmrm", 1000, 1000); // Murloc Nightcrawler — `Ashm` on its card
  const archer = spawn(w, "earc", 2000, 2000, 0, 0); // …and every night elf ground unit
  check("the Nightcrawler carries Hide", crawler.abilities.some((a) => a.code === "Ashm"), true);
  run(w, null, 0.5);
  // The FADE: under it, the unit is already under the effect and not yet gone.
  check("half a second in, the Archer is fading rather than gone", archer.cloaked && !archer.invisible, true);
  run(w, null, 2.5); // …the cast's own wind-up, then the 1.5s fade
  check("…and past DataA's 1.5 seconds she is gone", archer.invisible, true);
  check("the Nightcrawler at its post melds too", crawler.invisible, true);
  // A COMMANDED unit does not hide: the meld is what an idle unit does.
  const walker = spawn(w, "earc", 2400, 2000, 0, 0);
  w.issueMove(walker.id, 3400, 2000);
  run(w, null, 2);
  check("one under a move order does not", walker.cloaked, false);
  // …and daybreak takes it off everybody (tickMeld).
  w.timeOfDay = 10;
  run(w, null, 0.5);
  check("dawn ends it", archer.cloaked || crawler.cloaked, false);
  run(w, null, 2);
  check("…and it does not come back by day", archer.cloaked, false);
}

console.log("\nHide is lying in wait, and the wait ends when the camp is attacked");
{
  // Liquipedia (Hide): "Hiding units lie in wait for enemies without attacking." A meld
  // breaks on what the melded unit DOES — it moves, it swings, it casts — and a creep at its
  // post does none of those, so nothing that happened to its CAMP could reach it: the camp
  // died around an invisible Murloc Nightcrawler parked on the Hold Position the meld put it
  // on. See SimWorld.unhideCreep.
  const w = world();
  w.timeOfDay = 21; // night — Hide takes itself
  const crawler = creep(w, "nmrm", 1000, 1000);
  const mate = creep(w, "nftr", 1080, 1000); // a camp-mate that does not hide
  run(w, null, 4);
  check("the Nightcrawler is hidden at its post", crawler.invisible, true);
  check("…and standing to (the meld's own Hold)", crawler.order, "hold");
  const f = footman(w, 1350, 1000); // inside the Berserker's acquisition: the camp engages
  f.hp = f.maxHp = 4000; // nobody dies — a death would end the fight and the test with it
  run(w, null, 3);
  check("the camp is in a fight", w.creepInFight(mate), true);
  check("…so the Nightcrawler is up", crawler.cloaked, false);
  check("…off the hold the meld had parked it on", crawler.order !== "hold", true);
  check("…and in the fight itself", crawler.order === "attack" && crawler.targetId === f.id, true);
  check("…and it does not re-meld while the fight is on", crawler.cloaked, false);
}

console.log("\n…and however the meld ends, the Hold it put the creep on ends with it");
{
  // The meld parks a creep on Hold Position (spells.ts `Ashm`), and nothing a creep does takes
  // a Hold off: the camp's shout rouses the IDLE, tickAcquire never runs for Hold, and return
  // fire answers only from idle or attack. So a Nightcrawler whose meld ended at DAWN stood on
  // Hold at its post for the rest of the game and joined no fight its camp had
  // (SimWorld.breakInvisibility).
  const w = world();
  w.timeOfDay = 21;
  const crawler = creep(w, "nmrm", 1000, 1000, 200);
  const mate = creep(w, "ngno", 1080, 1000, 200);
  run(w, null, 4);
  check("hidden on the meld's Hold overnight", crawler.invisible && crawler.order === "hold", true);
  w.timeOfDay = 10;
  run(w, null, 1);
  check("dawn ends the meld", crawler.cloaked, false);
  check("…and the Hold with it", crawler.order, "idle");
  const f = footman(w, 1080, 1150); // inside the Gnoll's Camp 200, outside the Nightcrawler's
  f.hp = f.maxHp = 4000;
  run(w, null, 4);
  check("the Gnoll engages", mate.targetId, f.id);
  check("…and the Nightcrawler is in the fight with it", crawler.order === "attack" && crawler.targetId === f.id, true);
}

console.log("\nan Ogre Magi Bloodlusts the OGRE, and itself only when there is nobody else");
{
  // Maintainer's observation against the real client: a camp's Bloodlust goes on another
  // member first — the Magi takes its own only as the last one standing. Ranked purely by
  // the numbers it buffed itself every time, because a player opens on the CASTER and "the
  // unit being attacked" is the top of the ladder (autocastTarget).
  const w = world();
  const caster = new CreepCaster(w, ABILITIES);
  const magi = creep(w, "nomg", 1000, 1000);
  const ogre = creep(w, "nogr", 1100, 1000);
  const f = footman(w, 1300, 1000);
  f.hp = f.maxHp = 4000;
  w.issueAttack(f.id, magi.id); // straight at the caster, as a player would
  run(w, caster, 8);
  check("the Ogre wears the Bloodlust", buffIdOn(ogre, "Bblo"), true);
  check("…and the Magi, who was the one being hit, does not", buffIdOn(magi, "Bblo"), false);

  // Last one standing: no camp-mate left to give it to.
  const w2 = world();
  const caster2 = new CreepCaster(w2, ABILITIES);
  const lone = creep(w2, "nomg", 1000, 1000);
  const f2 = footman(w2, 1300, 1000);
  f2.hp = f2.maxHp = 4000;
  w2.issueAttack(f2.id, lone.id);
  run(w2, caster2, 8);
  check("a lone Magi Bloodlusts itself", buffIdOn(lone, "Bblo"), true);
}

console.log("\na netted unit fights what is beside it, and chases nothing");
{
  // Ensnare, Web and Entangling Roots pin a unit where it stands (SimWorld.pinned). It still
  // swings at an enemy in reach; what it must not do is lock onto one it could only reach by
  // walking, which left it "chasing" at speed 0 while the enemy beside it chopped away.
  const pin = (u) => u.buffs.push({ kind: "root", group: "ensnare", timeLeft: 60, sourceId: 0, value: 1, value2: 0, art: "", fx: [], buffId: "Beng", delay: 0 });

  // Control: free, a Footman locks onto an enemy 350 away (its acquisition range is wider).
  const w0 = world();
  const free = footman(w0, 3000, 3000);
  const far0 = spawn(w0, "hfoo", 3350, 3000, 1, 1);
  pin(far0); // held, so it does not walk the fight to us
  run(w0, null, 2);
  check("free, a Footman acquires an enemy out of strike reach", free.targetId, far0.id);

  const w = world();
  const f = footman(w, 3000, 3000);
  pin(f);
  const far = spawn(w, "hfoo", 3350, 3000, 1, 1);
  pin(far);
  run(w, null, 2);
  check("netted, it does not lock onto the one it cannot reach", f.targetId, null);
  const at = [f.x, f.y].join(); // where it settled onto its cell, which is not a step
  const near = spawn(w, "hfoo", 3070, 3000, 1, 1);
  pin(near);
  run(w, null, 3);
  check("…but it does take the one beside it", f.targetId, near.id);
  check("…and hits it", near.hp < near.maxHp, true);
  check("…without taking a step", [f.x, f.y, f.moving].join(), `${at},false`);
}

console.log("\nthe net is picked per target: the ground model, the air model, and three sizes");
{
  // `[Aens] buffid1 = Bena,Beng` — an AIR row (`ensnare_AirTarget.mdx`, attached chest,mount)
  // and a GROUND row (`ensnareTarget.mdx`), told apart by the strings file's own EditorSuffix.
  // The air row is listed FIRST, so the ordinary "buffs[0]" reading dressed every ensnared
  // Footman in the flyer's net. Both models ship Birth/Stand/Death three times over — plain,
  // "Medium" and "Large" — for the size of the body caught in them (SimWorld.bodySize).
  const w = world();
  const trapper = creep(w, "nftt", 1000, 1000);
  const f = footman(w, 1200, 1000);
  w.issueCast(trapper.id, "Aens", f.id, 0, 0);
  run(w, null, 4);
  const net = f.buffs.find((b) => b.kind === "root");
  check("the Footman is ensnared", !!net, true);
  check("…by the GROUND buff row", net && net.buffId, "Beng");
  check("…wearing ensnareTarget.mdx", net && /ensnareTarget\.mdx$/i.test(net.art), true);
  check("…in the plain, small set (a Footman names no Attachmentanimprops)", net && net.fx[0].anim, "");

  // The size classes are the unit's own `Attachmentanimprops` ("Art - Required Animation
  // Names - Attachments"). Reading them off collision size gave a Footman the Medium net,
  // which hangs at a Knight's height — floating round its waist instead of at its feet.
  check("a Peasant (none) is the plain, small set", w.bodySize(spawn(w, "hpea", 2000, 2000, 0, 0)), "");
  check("a Tauren (medium) is Medium", w.bodySize(spawn(w, "otau", 2100, 2000, 0, 0)), "Medium");
  check("a Kodo Beast (large) is Large", w.bodySize(spawn(w, "okod", 2150, 2000, 0, 0)), "Large");
  const gar = spawn(w, "ugar", 2200, 2000, 0, 0);
  gar.flying = true;
  check("a Gargoyle (medium) is Medium", w.bodySize(gar), "Medium");
  const wyrm = spawn(w, "ufro", 2300, 2000, 0, 0);
  wyrm.flying = true;
  check("a Frost Wyrm (large) is Large", w.bodySize(wyrm), "Large");
  // …and an AIR target takes the air row, with its own attachment. A second trapper, because
  // the first one's Ensnare is on its `cool1` = 15s cooldown.
  const trapper2 = creep(w, "nftt", 1000, 1200);
  const gar2 = spawn(w, "ugar", 1150, 1200, 0, 0);
  gar2.flying = true;
  w.issueCast(trapper2.id, "Aens", gar2.id, 0, 0);
  run(w, null, 4);
  const airNet = gar2.buffs.find((b) => b.kind === "root");
  check("the Gargoyle is ensnared by the AIR row", airNet && airNet.buffId, "Bena");
  check("…wearing ensnare_AirTarget.mdx", airNet && /ensnare_AirTarget\.mdx$/i.test(airNet.art), true);
  check("…on its chest, where the row says", airNet && airNet.fx[0].attach.join(","), "chest,mount");
}

console.log("\nthe Renegade Wizard's Lightning Shield: the creep trick");
{
  // warcraft3.info 176: "When the Renegade Wizard is attacked from afar, it will cast
  // Lightning Shield on any unit that is touching at least two of your other units" — and
  // never on one its own side is beside, since the shield would burn them (casting.ts
  // `Alsh`: `touching`, `spares`). `[ACls]`: Area1 160, Rng1 600, Cool1 8.
  const setUp = (atX) => {
    const w = world();
    const caster = new CreepCaster(w, ABILITIES);
    const wiz = creep(w, "nwzg", 1000, 1000);
    const rifle = spawn(w, "hrif", atX, 1000, 0, 0); // the bait, and the one shooting
    // 120 either side: each Footman touches the Rifleman (inside Area1 160, edge to edge) and
    // not the other Footman, so the Rifleman is the one body touching two others.
    const left = footman(w, atX, 1120);
    const right = footman(w, atX, 880);
    for (const f of [left, right]) w.issueHold(f.id);
    const mine = [rifle, left, right];
    const runKeeping = (secs) => { for (let i = 0; i < secs * 20; i++) { caster.tick(0.05); w.tick(0.05); for (const u of mine) u.hp = u.maxHp; wiz.hp = wiz.maxHp; } };
    w.issueAttack(rifle.id, wiz.id);
    return { w, wiz, mine, runKeeping };
  };
  const shielded = (mine) => mine.filter((u) => buffOn(u, "shield"));

  const far = setUp(1380); // shooting from afar: the wizard is 380 from the Rifleman
  check("the Renegade Wizard carries Lightning Shield (`ACls`, code Alsh)", far.wiz.abilities.some((a) => a.id === "ACls" && a.code === "Alsh"), true);
  far.runKeeping(6);
  check("attacked from afar, it shields one of the three touching units", shielded(far.mine).length, 1);
  check("…the one in the MIDDLE, the only one touching two others", buffOn(far.mine[0], "shield"), true);
  check("…and the shield is the wizard's", far.mine[0].buffs.some((b) => b.kind === "shield" && b.sourceId === far.wiz.id), true);

  // The same three standing against the wizard: the shield would burn the wizard, so no cast.
  const close = setUp(1090);
  close.runKeeping(6);
  check("the same three pressed up against the wizard get no shield", shielded(close.mine).length, 0);

  // …nor with a camp-mate beside the bait.
  const mate = setUp(1380);
  const gnoll = creep(mate.w, "ngno", 1460, 1000);
  mate.w.issueHold(gnoll.id);
  for (let i = 0; i < 6 * 20; i++) { gnoll.hp = gnoll.maxHp; mate.runKeeping(0.05); }
  check("a camp-mate touching the three keeps the shield off them", shielded(mate.mine).length, 0);

  // An Ancient of War is "included in said unit count": an Archer between it and a Wisp.
  const aow = (() => {
    const w = world();
    const caster = new CreepCaster(w, ABILITIES);
    const wiz = creep(w, "nwzg", 1000, 1000);
    const archer = spawn(w, "earc", 1450, 1000, 0, 0);
    const wisp = spawn(w, "ewsp", 1450, 880, 0, 0);
    const ancient = spawn(w, "eaom", 1450, 1180, 0, 0);
    ancient.building = { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "point", rallyTargetId: 0, producesUnits: false };
    ancient.radius = 60; // edge 120 from the Archer; the Wisp is 120 the other way
    w.issueHold(wisp.id);
    w.issueAttack(archer.id, wiz.id);
    for (let i = 0; i < 6 * 20; i++) { caster.tick(0.05); w.tick(0.05); archer.hp = archer.maxHp; wisp.hp = wisp.maxHp; wiz.hp = wiz.maxHp; }
    return { archer, wisp };
  })();
  check("an Archer between an Ancient of War and a Wisp is shielded", buffOn(aow.archer, "shield"), true);
  check("…and the Wisp, touching only the Archer, is not", buffOn(aow.wisp, "shield"), false);
}

console.log("\na shield's kill belongs to whoever OWNS the shield — even once the caster is dead");
{
  // "be very careful not to last-hit units with the effect as that won't grant you any
  // experience due to Lightning Shield having been cast by Renegade Wizard and not by one of
  // your own units" (warcraft3.info 176). A player's own Shaman is the other side of that.
  const trial = (casterType, casterOwner, killCaster) => {
    const w = world();
    const src = casterOwner < 0 ? creep(w, casterType, 400, 400) : spawn(w, casterType, 400, 400, casterOwner, casterOwner);
    const wearer = footman(w, 1000, 1000);
    w.issueHold(wearer.id);
    const hero = spawn(w, "Hpal", 1100, 900, 0, 0);
    hero.isHero = true;
    w.issueHold(hero.id);
    const victim = creep(w, "ngno", 1060, 1000);
    w.issueHold(victim.id);
    victim.hp = 30;
    w.spellApi.applyBuff(wearer, { kind: "shield", group: "lightningshield", timeLeft: 20, sourceId: src.id, value: 20, value2: 160 });
    w.tick(0.05); // the shield is up while its caster lives…
    if (killCaster) w.spellApi.spellDamage(src, 100000, 0); // …and then the caster falls
    const before = hero.xp;
    run(w, null, 3);
    return { dead: victim.hp <= 0 && !w.units.has(victim.id), gained: hero.xp - before };
  };
  const wiz = trial("nwzg", -1, false);
  check("the Renegade Wizard's shield kills the creep", wiz.dead, true);
  check("…and the hero beside it banks NO experience", wiz.gained, 0);
  const wizDead = trial("nwzg", -1, true);
  check("with the wizard already dead the shield still kills", wizDead.dead, true);
  check("…and still pays no experience", wizDead.gained, 0);
  const shaman = trial("oshm", 0, false);
  check("a player's own Shaman's shield kill DOES pay the hero", shaman.dead && shaman.gained > 0, true);
  const shamanDead = trial("oshm", 0, true);
  check("…and still does after the Shaman has died", shamanDead.dead && shamanDead.gained > 0, true);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall creep-spell checks passed");
process.exit(failed ? 1 : 0);
