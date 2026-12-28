// Spell handlers against their OWN ROWS: each case here is a handler that used to read the
// wrong column of `Units\\AbilityData.slk` (or a literal where the row has a column), found by
// reading the row beside `AbilityMetaData.slk`'s field names and the ability's Ubertip.
//
// Every unit and ability is built from the install's own rows (`pnpm data:extract`), so each
// number asserted below is the game's column, not a transcription.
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

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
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
    return fs.statSync(dir).isFile() ? new Uint8Array(fs.readFileSync(dir)) : null;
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
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const W = 200, H = 200;
const DT = 1 / 32;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
}
let nextId = 1;
/** A unit from its own row, as RtsController.buildInitialAbilities lists it — `heroLevel` puts
 *  every hero skill at that rank. */
function spawn(w, typeId, x, y, owner, team, heroLevel = 0) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  for (const id of def.heroAbilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: heroLevel, cooldownLeft: 0, autocastOn: false });
  }
  const flying = def.moveType === "fly";
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? def.moveHeight : 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: flying ? "air" : "ground", moveType: flying ? "fly" : "foot",
      worker: null, depotGold: false, depotLumber: false, isHero: def.isHero,
    },
    null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), building: def.isBuilding ? {} : undefined },
  );
}
const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
const has = (u, code) => u.abilities.some((a) => a.code === code);
const C = 3200; // the middle of the 200×200-cell world (32-unit cells)

/** A hero with mana to spend and nothing in its hands but the spell under test. */
function caster(w, typeId, x, y, level = 1) {
  const u = spawn(w, typeId, x, y, 0, 0, level);
  u.baseMaxMana = u.maxMana = u.mana = 2000;
  u.weapons = [];
  return u;
}
/** A body that stands still and does nothing: only the spell may move its numbers. */
function dummy(w, typeId, x, y, hp = 100000) {
  const u = spawn(w, typeId, x, y, 1, 1);
  u.baseMaxHp = u.maxHp = u.hp = hp;
  u.hpRegen = 0;
  u.speed = 0;
  u.weapons = [];
  for (const a of u.abilities) a.autocastOn = false;
  return u;
}
/** A finished building's state, for a dummy that has to BE one. */
const BUILT = () => ({ constructionLeft: 0, buildTimeTotal: 60, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "point", rallyTargetId: 0, producesUnits: false });
const lvl = (id, rank = 1) => ABILITIES.get(id).levelData[rank - 1];

console.log("Volcano (ANvc): DataB waves DataC apart, rocks that hurt where they land, ×DataD on a building (#283)");
{
  const w = world();
  const fire = caster(w, "Nfir", C, C, 1);
  // The eruption is centred 600 east of the Firelord. `tip` stands on it; the hall, off the tip,
  // is inside the same rock's full-damage circle; `out` is past where any rock can reach.
  const X = C + 600;
  const tip = dummy(w, "hfoo", X, C + 10);
  const out = dummy(w, "hfoo", X, C + 700);
  const ringed = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => dummy(w, "hfoo", X + Math.cos(n * Math.PI / 4) * 333, C + Math.sin(n * Math.PI / 4) * 333));
  const row = lvl("ANvc");
  check("the row: 3 rings, 8 waves of 100, 5 s apart, ×2 on buildings, half factor 0.5, 2 s stun", [row.data[0], row.data[1], row.data[4], row.data[2], row.data[3], row.data[5], row.duration, row.heroDuration], [3, 8, 100, 5, 2, 0.5, 2, 1]);
  check("the press is accepted", w.issueCast(fire.id, "ANvc", 0, X, C), true);
  // The cone is a DESTRUCTIBLE (`UnitID1`) and the rocks are the effect object's missile
  // (`[XNvc]`): neither is on an art field, and the eruption used to be bare ground.
  let opened = 0;
  while (!w.activeSpellFields().length && opened < 5) { w.tick(DT); opened += DT; }
  check("the cone is UnitID1's destructible, over [NVOL]'s cracked ground", [w.activeSpellFields()[0]?.centerDestructible, w.activeSpellFields()[0]?.centerSplat], ["Volc", "NVOL"]);
  const volc = () => [...w.projectiles.values()].filter((p) => /VolcanoMissile/i.test(p.art));
  // Whole hits of 50: the Footmen's own trickle of regeneration is rounded away.
  const lost = (u) => Math.round((100000 - u.hp) / 50) * 50;
  run(w, 0.9);
  check("nothing flies for the first second", [volc().length, lost(tip)], [0, 0]);
  // One whole wave, every rock seen once.
  const seen = new Map();
  const ends = [];
  const step = () => {
    w.tick(DT);
    for (const p of volc()) if (!seen.has(p.id)) seen.set(p.id, { speed: p.speed, arc: p.arc, dist: Math.round(p.startDist) });
    for (const e of w.drainSpellEffects()) if (/VolcanoDeath/i.test(e.art)) ends.push(e);
  };
  for (let t = 0; t < 4; t += DT) step();
  const rocks = [...seen.values()];
  check("a wave is a rock at the tip and rings of six over Area1", [0, 167, 333, 500].map((r) => rocks.filter((k) => k.dist === r).length), [1, 6, 6, 6]);
  check("…at [XNvc]'s Missilespeed 400 and Missilearc 0.8", [rocks[0].speed, rocks[0].arc], [400, 0.8]);
  check("the one on the tip takes DataE = 100, once, however many land round it", lost(tip), 100);
  check("the one out of Area1 takes nothing", lost(out), 0);
  const firsts = ringed.map(lost);
  check("a body on a ring takes a rock or none: 0, half, or the whole", firsts.every((n) => n === 0 || n === 50 || n === 100), true);
  for (let t = 0; t < 30; t += DT) step();
  check("the cone still stands at 35 s", w.activeSpellFields().length, 1);
  for (let t = 0; t < 10; t += DT) step();
  check("…and has sunk, once, in [XNvc]'s Specialart", [w.activeSpellFields().length, ends.length], [0, 1]);
  // 100 a rock, less a Footman's armour of 2: 89.3 of it (tools/abilities-lab).
  check("eight waves in all: 714 on the tip, not 96", lost(tip), 700);
  check("…and a body on a ring has been hit by some of them and not by all", ringed.map(lost).some((n) => n > 0) && ringed.every((u) => lost(u) < 800), true);
  check("152 rocks: 19 a wave", seen.size, 152);
}
{
  // A map that RAISES the ring count (Test of Balance's Volcano: DataA = 6) gets six more a ring,
  // not 3·k on ring k — 37 rocks a wave, not 64 (the developer, 2026-12-16).
  const w = world();
  const fire = caster(w, "Nfir", C, C, 1);
  lvl("ANvc").data[0] = 6;
  const X = C + 600;
  w.issueCast(fire.id, "ANvc", 0, X, C);
  const seen = new Set();
  for (let t = 0; t < 5.8; t += DT) { w.tick(DT); for (const p of w.projectiles.values()) if (/VolcanoMissile/i.test(p.art)) seen.add(p.id); }
  lvl("ANvc").data[0] = 3;
  check("six rings: 37 rocks a wave", seen.size, 37);
}
{
  // `[ANvc] Animnames = stand,channel`: the mountain goes with the Firelord's channel.
  const w = world();
  const fire = caster(w, "Nfir", C, C, 1);
  const X = C + 600;
  const tip = dummy(w, "hfoo", X, C + 10);
  w.issueCast(fire.id, "ANvc", 0, X, C);
  let opened = 0;
  while (!w.activeSpellFields().length && opened < 5) { w.tick(DT); opened += DT; }
  run(w, 35);
  check("he is still holding it at 35 s", [w.holdsChannel(fire.id), w.activeSpellFields().length], [true, 1]);
  run(w, 6);
  check("…and free at 41, the cone gone with it", [w.holdsChannel(fire.id), w.activeSpellFields().length], [false, 0]);

  // Stopped in the middle of a wave: the cone sinks, and what it had not spat stays in it.
  const w2 = world();
  const f2 = caster(w2, "Nfir", C, C, 1);
  w2.issueCast(f2.id, "ANvc", 0, X, C);
  for (opened = 0; !w2.activeSpellFields().length && opened < 5; opened += DT) w2.tick(DT);
  run(w2, 1.5);
  const before = new Set([...w2.projectiles.values()].map((p) => p.id));
  check("rocks are in the air", before.size > 0, true);
  w2.drainSpellEffects();
  w2.stop(f2.id);
  let late = 0, ends = 0;
  for (let t = 0; t < 10; t += DT) {
    w2.tick(DT);
    for (const p of w2.projectiles.values()) if (!before.has(p.id)) { before.add(p.id); late++; }
    for (const e of w2.drainSpellEffects()) if (/VolcanoDeath/i.test(e.art)) ends++;
  }
  check("a Stop ends it: no cone, no rock after it, one burst as it sinks", [w2.activeSpellFields().length, late, ends], [0, 0, 1]);

  // Test of Balance's "Channeling Spells Cast": a dummy casts the hero's Volcano over again and
  // the hero is told to stop a tenth of a second later. ONE volcano stands, and it is the dummy's.
  const w3 = world();
  const hero = caster(w3, "Nfir", C, C, 1);
  const stand = caster(w3, "Nfir", C, C + 100, 1);
  const mark = dummy(w3, "hfoo", X, C + 10);
  w3.issueCast(hero.id, "ANvc", 0, X, C);
  for (opened = 0; !w3.activeSpellFields().length && opened < 5; opened += DT) w3.tick(DT);
  w3.issueCast(stand.id, "ANvc", 0, X, C);
  run(w3, 0.1);
  w3.stop(hero.id);
  run(w3, 2);
  const rocks = new Set();
  for (let t = 0; t < 34; t += DT) { w3.tick(DT); for (const p of w3.projectiles.values()) rocks.add(p.id); }
  check("the hero walks off, the dummy's one volcano stands", [w3.holdsChannel(hero.id), w3.holdsChannel(stand.id), w3.activeSpellFields().length], [false, true, 1]);
  check("…and it throws one volcano's rocks, not two", rocks.size <= 152 && rocks.size > 100, true);
}
{
  // A building under the tip takes DataD = 2 times the rock.
  const w = world();
  const fire = caster(w, "Nfir", C, C, 1);
  const hall = dummy(w, "htow", C + 600, C);
  hall.building = BUILT();
  w.issueCast(fire.id, "ANvc", 0, C + 600, C);
  run(w, 4.5);
  check("a building takes DataD = 2 times that, less its armour", Math.round((100000 - hall.hp) / 50) * 50, 150);
}

console.log("\nFlame Strike (AHfs): the fire runs on Dur1 = 9, whoever cast it (#285)");
{
  const w = world();
  const mage = caster(w, "Hblm", C, C, 1);
  const foot = dummy(w, "hfoo", C + 500, C);
  const row = lvl("AHfs");
  check("the row: Dur 9 / HeroDur 2.67, 15 every 0.33 then 4 every 1", [row.duration, row.heroDuration, row.data[0], row.data[1], row.data[2], row.data[3]], [9, 2.67, 15, 0.33, 4, 1]);
  check("the press is accepted", w.issueCast(mage.id, "AHfs", 0, foot.x, foot.y), true);
  // Find the ignition, then measure from it: the wind-up is the cast's, not the fire's.
  let waited = 0;
  while (foot.hp === 100000 && waited < 5) { w.tick(DT); waited += DT; }
  const lost = () => 100000 - foot.hp;
  run(w, 3.2);
  // Nine full waves (3 s / 0.33) of 15, give or take the Footman's regeneration and the first
  // half-damage tick: the old 2.67-second reading stopped at three waves, 45.
  check("the pillar: about 135 in its 3 seconds, not 45", lost() > 125 && lost() < 145, true);
  const afterPillar = lost();
  run(w, 3);
  check("…and still burning in the second third (Half Damage Dealt, 4 a second)", lost() > afterPillar + 8, true);
  run(w, 6);
  check("about 159 in all (9 × 15 + 6 × 4), not 53", lost() > 145 && lost() < 165, true);
}

console.log("\nPurge (Aprg): slows for Dur / HeroDur, and deals DataC to a summon (#286)");
{
  const row = lvl("Aprg");
  check("the row: Dur 15 / HeroDur 5, DataC 400, DataD (Unit Pause Duration) a real 0", [row.duration, row.heroDuration, row.data[2], row.data[3]], [15, 5, 400, 0]);
  const purge = (target) => {
    const w = world();
    const shaman = spawn(w, "oshm", C, C, 0, 0);
    shaman.baseMaxMana = shaman.maxMana = shaman.mana = 500;
    shaman.weapons = [];
    for (const a of shaman.abilities) a.autocastOn = false;
    const t = target(w);
    const ok = w.issueCast(shaman.id, "Aprg", t.id);
    run(w, 1.5);
    return { w, t, ok };
  };
  const slowOf = (u) => u.buffs.find((b) => b.kind === "slow" && b.group === "purge");
  {
    const { w, t, ok } = purge((w) => dummy(w, "hfoo", C + 400, C));
    check("the press is accepted", ok, true);
    check("a Footman is slowed", !!slowOf(t), true);
    run(w, 10);
    check("…and still slowed ten seconds on (Dur1 = 15)", !!slowOf(t), true);
    run(w, 5);
    check("…and free after fifteen", !!slowOf(t), false);
  }
  {
    const { w, t } = purge((w) => { const h = dummy(w, "Hpal", C + 400, C); h.isHero = true; return h; });
    check("a hero is slowed", !!slowOf(t), true);
    run(w, 5);
    check("…for HeroDur1 = 5", !!slowOf(t), false);
  }
  {
    const { t } = purge((w) => { const s = dummy(w, "osw3", C + 400, C, 1500); s.isSummon = true; return s; });
    check("a 1500-life summon takes DataC = 400 and stands", [Math.round((1500 - t.hp) / 100) * 100, t.hp > 0], [400, true]);
    check("…and is slowed like anything else", !!slowOf(t), true);
  }
  {
    const { w, t } = purge((w) => { const s = dummy(w, "hwat", C + 400, C, 300); s.isSummon = true; return s; });
    check("a summon with less than that dies of it", t.hp <= 0 || !w.units.has(t.id), true);
  }
}

console.log("\nDeath Pact (AUdp): DataB of the sacrifice's hit points, by rank (#287)");
{
  check("the row: Life Converted to Life 1 / 2 / 3", [1, 2, 3].map((r) => lvl("AUdp", r).data[1]), [1, 2, 3]);
  for (const rank of [1, 2, 3]) {
    const w = world();
    const dk = caster(w, "Udea", C, C, rank);
    dk.baseMaxHp = dk.maxHp = 5000;
    dk.hp = 1000;
    const ghoul = spawn(w, "ugho", C + 200, C, 0, 0);
    const life = ghoul.maxHp;
    w.issueCast(dk.id, "AUdp", ghoul.id);
    run(w, 1.5);
    check(`rank ${rank}: a ${life}-life Ghoul is worth ${life * rank}`, [Math.round((dk.hp - 1000) / life), ghoul.hp <= 0 || !w.units.has(ghoul.id)], [rank, true]);
  }
}

console.log("\nEndurance Aura (AOae): DataA is the move half and DataB the attack half (#288)");
{
  check("the rows: move 0.1/0.2/0.3, attack 0.05/0.1/0.15", [1, 2, 3].map((r) => [lvl("AOae", r).data[0], lvl("AOae", r).data[1]]), [[0.1, 0.05], [0.2, 0.1], [0.3, 0.15]]);
  const w = world();
  const chief = caster(w, "Otch", C, C, 1);
  for (const a of chief.abilities) a.level = a.code === "AOae" ? 3 : 0;
  const grunt = spawn(w, "ogru", C + 200, C, 0, 0);
  run(w, 1);
  const aura = grunt.buffs.find((b) => b.kind === "haste");
  check("a Grunt beside a rank-3 Chieftain: +30% move, +15% attack", [aura?.value, aura?.value2], [0.3, 0.15]);
}

console.log("\nSilence (ANsi): Dur on a unit, HeroDur on a hero (#289)");
{
  const row = lvl("ANsi");
  check("the row: Dur 16 / HeroDur 8", [row.duration, row.heroDuration], [16, 8]);
  const w = world();
  const ranger = caster(w, "Nbrn", C, C, 1);
  const foot = dummy(w, "hfoo", C + 500, C);
  const pal = dummy(w, "Hpal", C + 500, C + 80);
  pal.isHero = true;
  foot.baseMaxMana = foot.maxMana = foot.mana = 100; // it is not worn by a body with no mana bar (tools/items-lab)
  const plain = dummy(w, "hfoo", C + 500, C - 80);
  check("the press is accepted", w.issueCast(ranger.id, "ANsi", 0, foot.x, foot.y), true);
  run(w, 1.5);
  const silenced = (u) => u.buffs.some((b) => b.kind === "silence");
  check("both are silenced", [silenced(foot), silenced(pal)], [true, true]);
  check("…and not the one with no mana", silenced(plain), false);
  run(w, 8);
  check("eight seconds on the hero is free and the Footman is not", [silenced(foot), silenced(pal)], [true, false]);
  run(w, 8);
  check("…and the Footman after sixteen", silenced(foot), false);
}

console.log("\nEarthquake (AOeq): the field runs Dur1 = 25; HeroDur is the slow's, on heroes (#289)");
{
  const row = lvl("AOeq");
  check("the row: Dur 25 / HeroDur 20, 50 a second to buildings", [row.duration, row.heroDuration, row.data[1]], [25, 20, 50]);
  const w = world();
  const seer = caster(w, "Ofar", C, C, 1);
  const hall = dummy(w, "htow", C + 600, C);
  hall.building = BUILT();
  const foot = dummy(w, "hfoo", C + 600, C + 120);
  const pal = dummy(w, "Hpal", C + 600, C - 120);
  pal.isHero = true;
  check("the press is accepted", w.issueCast(seer.id, "AOeq", 0, hall.x, hall.y), true);
  run(w, 2);
  const slow = (u) => u.buffs.find((b) => b.kind === "slow" && b.group === "quake");
  check("whatever stands on it is slowed, a wave at a time", [!!slow(foot), !!slow(pal), slow(foot).total <= 1.5], [true, true, true]);
  foot.x = C - 900;
  run(w, 2);
  check("…and is not once it has walked off (tools/abilities-lab)", !!slow(foot), false);
  run(w, 38);
  check("the building took twenty-five waves of 50 (1250), not twenty", Math.round((100000 - hall.hp) / 50), 25);
  check("…and nothing that walks was hurt", foot.hp > 99990, true);
}

// The victims below are undead standing off blight: `regenType = blight`, so nothing but the
// blow moves their hit points and the splash can be read off them exactly.
console.log("\nCleaving Attack (ANca): Area1 = 250 around the struck unit, and only what targs1 admits (#290)");
{
  const def = ABILITIES.get("ANca");
  check("the row: only DataA is filled; the radius is Area1; no air, no structure", [def.levelData[0].data[0], Number.isNaN(def.levelData[0].data[3]) || def.levelData[0].data[3] === 0, def.levelData[0].area, def.targetFlags.includes("air"), def.targetFlags.includes("structure")], [0.4, true, 250, false, false]);
  const w = world();
  const pit = spawn(w, "Nplh", C, C, 0, 0, 1);
  const struck = dummy(w, "ugho", C + 110, C);
  // 270 from the struck Ghoul's centre: past the old 200 (+ its 31 of body), inside 250.
  const beside = dummy(w, "ugho", C + 110, C + 270);
  const far = dummy(w, "ugho", C + 110, C - 320);
  const flyer = dummy(w, "ugar", C + 110, C + 120);
  check("the attack is accepted", w.issueAttack(pit.id, struck.id, true, true), true);
  let waited = 0;
  while (struck.hp === 100000 && waited < 6) { w.tick(DT); waited += DT; }
  run(w, 0.2);
  check("the blow landed", struck.hp < 100000, true);
  check("a Ghoul 270 away is cleaved (it was out of reach at 200)", beside.hp < 100000, true);
  check("…one beyond Area1 is not", far.hp, 100000);
  check("…and a Gargoyle overhead is not: targs1 has no `air`", flyer.hp, 100000);
}

console.log("\nPulverize (Awar): DataB inside DataC = 250, half of it out to DataD = 350 (#290)");
{
  const row = lvl("Awar");
  check("the row: 25% for 60, full to 250, half to 350", [row.data[0], row.data[1], row.data[2], row.data[3]], [25, 60, 250, 350]);
  const { loadTechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
  const { loadUpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const w = new SimWorld(grid, 1, ABILITIES, undefined, UNITS, loadTechRegistry(vfs), loadUpgradeRegistry(vfs));
  w.tech.setResearchLevel(0, "Rows", 1);
  w.tech.invalidate();
  const tauren = spawn(w, "otau", C, C, 0, 0);
  const struck = dummy(w, "ugho", C + 120, C);
  const inner = dummy(w, "ugho", C + 120, C + 200);
  const ring = dummy(w, "ugho", C + 120, C - 340); // 340 − its 31 of body: past 250, inside 350
  const out = dummy(w, "ugho", C + 120, C + 420);
  const flyer = dummy(w, "ugar", C + 120, C + 120);
  w.issueAttack(tauren.id, struck.id, true, true);
  run(w, 90);
  const lost = (u) => 100000 - u.hp;
  check("it went off, in whole 60s, on a Ghoul inside 250", [lost(inner) > 0, lost(inner) % 60], [true, 0]);
  check("a Ghoul in the ring took exactly HALF of that (it used to take nothing)", lost(ring), lost(inner) / 2);
  check("…one past 350 took nothing", lost(out), 0);
  check("…and neither did a Gargoyle overhead", lost(flyer), 0);
}

console.log("\nMana Shield (ANms): it goes out when the mana does");
{
  const shielded = (u) => u.buffs.some((b) => b.kind === "manaShield");
  const raise = (mana) => {
    const w = world();
    const witch = caster(w, "Nngs", C, C, 1);
    witch.manaRegen = witch.baseManaRegen = 0;
    const hp = (witch.baseMaxHp = witch.maxHp = witch.hp = 10000);
    check("the press is accepted", w.issueCast(witch.id, "ANms", 0, 0, 0), true);
    run(w, 2);
    check("…and the shield is up", shielded(witch), true);
    witch.mana = mana;
    witch.hp = hp;
    const foe = dummy(w, "hfoo", C + 100, C);
    return { w, witch, foe, hp };
  };
  {
    const { w, witch, foe, hp } = raise(1000);
    w.landDamage(witch, 100, foe.id, false);
    check("a blow the pool covers leaves it up, and the hit points alone", [shielded(witch), witch.hp, witch.mana < 1000], [true, hp, true]);
    w.landDamage(witch, 5000, foe.id, false);
    check("the blow that empties the pool takes it down, the rest on the hit points", [shielded(witch), witch.mana, witch.hp < hp], [false, 0, true]);
    const left = witch.hp;
    w.landDamage(witch, 100, foe.id, false);
    check("…and the next blow is taken whole", Math.round(left - witch.hp), 100);
  }
  {
    const { w, witch } = raise(0); // Mana Burn, a drain, a spell that cost the last of it
    w.tick(DT);
    check("a pool emptied by anything else takes it down too", shielded(witch), false);
  }
}

console.log("\nMana Shield (ANms): DataA damage per point of mana, and a second press takes it down");
{
  const shielded = (u) => u.buffs.some((b) => b.kind === "manaShield");
  for (const rank of [1, 2, 3]) {
    const w = world();
    const witch = caster(w, "Nngs", C, C, rank);
    witch.manaRegen = witch.baseManaRegen = 0;
    const row = lvl("ANms", rank);
    check(`rank ${rank}: the row absorbs ${rank + 1} a point, the whole of a blow`, [row.data[0], row.data[1]], [rank + 1, 1]);
    w.issueCast(witch.id, "ANms", 0, 0, 0);
    const mana = witch.mana, hp = witch.hp;
    const foe = dummy(w, "hfoo", C + 100, C);
    w.landDamage(witch, 120, foe.id, false);
    check("…so 120 damage costs 120 / DataA mana and no life", [Math.round((mana - witch.mana) * 100) / 100, witch.hp], [120 / row.data[0], hp]);
  }
  {
    const w = world();
    const witch = caster(w, "Nngs", C, C, 1);
    witch.manaRegen = witch.baseManaRegen = 0;
    check("the press costs Cost1 = 25 and starts the cooldown", [w.issueCast(witch.id, "ANms", 0, 0, 0), witch.mana, shielded(witch)], [true, 1975, true]);
    check("a second press waits for it, as any button does", [w.issueCast(witch.id, "ANms", 0, 0, 0), shielded(witch)], [false, true]);
    run(w, 11);
    const mana = witch.mana;
    const ab = witch.abilities.find((x) => x.code === "ANms");
    check("…then takes it down, free and with no cooldown of its own", [w.issueCast(witch.id, "ANms", 0, 0, 0), shielded(witch), Math.round(witch.mana - mana), ab.cooldownLeft], [true, false, 0, 0]);
    check("…and a third puts it back", [w.issueCast(witch.id, "ANms", 0, 0, 0), shielded(witch)], [true, true]);
    const witchPoor = caster(w, "Nngs", C, C + 300, 1);
    w.issueCast(witchPoor.id, "ANms", 0, 0, 0);
    run(w, 11);
    witchPoor.mana = 5;
    check("switching off asks no mana", [w.issueCast(witchPoor.id, "ANms", 0, 0, 0), shielded(witchPoor)], [true, false]);
  }
}

console.log("\nMana Shield (ANms): a poison and a burn drink the mana as a blow does, and the slow stays");
{
  const raise = (shield = true) => {
    const w = world();
    const witch = caster(w, "Nngs", C, C, 1);
    witch.manaRegen = witch.baseManaRegen = witch.hpRegen = witch.baseHpRegen = 0;
    witch.baseMaxHp = witch.maxHp = witch.hp = 10000;
    if (shield) w.issueCast(witch.id, "ANms", 0, 0, 0);
    w.tick(DT);
    return { w, witch, hp: witch.hp, mana: witch.mana };
  };
  const strike = (shield) => {
    const s = raise(shield);
    const warden = caster(s.w, "Ewar", C + 300, C, 1);
    warden.owner = warden.team = 1;
    s.w.issueCast(warden.id, "AEsh", s.witch.id, s.witch.x, s.witch.y);
    run(s.w, 5);
    const slowed = s.witch.buffs.some((b) => b.kind === "slow" && b.group === "shadowstrike");
    run(s.w, 14);
    return { slowed, life: Math.round(s.hp - s.witch.hp), mana: Math.round((s.mana - s.witch.mana) * 10) / 10 };
  };
  const bare = strike(false), under = strike(true);
  check("Shadow Strike on a bare Sea Witch: the hit and five bites, off her life", [bare.life > 75, bare.mana], [true, 0]);
  const row = lvl("AEsh", 1);
  const dealt = (row.data[4] + 5 * row.data[0]) * 0.7; // DamageBonusSpells on a hero
  check("…under the shield: all of it off her mana, two points of damage to one", [under.life, Math.abs(under.mana - dealt / 2) < 0.5], [0, true]);
  check("…and she is slowed all the same", [bare.slowed, under.slowed], [true, true]);
  for (const nonLethal of [true, false]) {
    const s = raise();
    s.w.applyBuffInternal(s.witch, { kind: "dot", group: "probe", timeLeft: 10.05, sourceId: 0, value: 20, nonLethal });
    run(s.w, 5);
    check(`a dot that ${nonLethal ? "stops at the last hit point (Slow Poison)" : "kills (Soul Burn)"}: no life lost`, [s.witch.hp, s.witch.mana < s.mana], [s.hp, true]);
    s.witch.mana = 1;
    s.witch.hp = 5;
    run(s.w, 3);
    check("…and with the pool dry it reaches her", nonLethal ? s.witch.hp >= 1 && s.witch.hp < 2 : s.witch.hp <= 0, true); // (her own regeneration)
  }
}

console.log("\nA friendly aura is on its own wearer, with the icon its Status row shows");
{
  const { AURA_BUFFS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const missing = [];
  let asked = 0;
  for (const def of ABILITIES.all()) {
    if (!AURA_BUFFS[def.code] || !def.targetFlags.includes("friend") || !def.targetFlags.includes("self")) continue;
    asked++;
    const w = world();
    // A Paladin is melee; Trueshot is for a ranged wearer, so its own Priestess of the Moon.
    const hero = caster(w, def.code === "AEar" ? "Emoo" : "Hpal", C, C, 0);
    hero.weapons = weaponsFromDef(UNITS.get(hero.typeId));
    hero.abilities.push({ id: def.id, code: def.code, level: 1, cooldownLeft: 0, autocastOn: false });
    hero.hp = 1; // a regeneration aura is worn by nobody at full life (tools/items-lab)
    run(w, 1);
    const worn = hero.buffs.find((b) => b.buffId === def.levelData[0].buffs[0]);
    if (!worn || !ABILITIES.buff(worn.buffId)?.icon) missing.push(`${def.id} (${def.name})`);
  }
  check(`all ${asked} of them, hero, creep and item rows alike`, missing, []);
  // `[BOac]` holds Command Aura's icon and `[Boac]` its words: one row, whichever way it is asked.
  const row = ABILITIES.buff("BOac");
  check("Command Aura's two half-rows are one", [row.name, /BTNGnollCommandAura/i.test(row.icon), /attack damage/.test(row.tip)], ["Command Aura", true, true]);
  check("…and so are Spell Shield's ([Bnss] / [BNss])", [ABILITIES.buff("BNss").name, /BTNSpellShieldAmulet/i.test(ABILITIES.buff("BNss").icon)], ["Spell Shield", true]);
}

console.log("\nCloud (Aclf): the Silence family's four columns, held for as long as the cloud hangs");
{
  // The stock row: ranged attacks of buildings, and nothing else.
  const w = world();
  const rider = spawn(w, "hdhw", C, C, 0, 0);
  rider.baseMaxMana = rider.maxMana = rider.mana = 500;
  rider.weapons = [];
  if (!has(rider, "Aclf")) rider.abilities.push({ id: "Aclf", code: "Aclf", level: 1, cooldownLeft: 0, autocastOn: false });
  for (const a of rider.abilities) a.autocastOn = false;
  const row = lvl("Aclf");
  check("the row: 300 for 30 s, DataA 2 (ranged), nothing in the other three", [row.area, row.duration, row.data.slice(0, 4)], [300, 30, [2, 0, 0, 0]]);
  const X = C + 400;
  const tower = spawn(w, "hgtw", X, C, 1, 1);
  tower.building = BUILT();
  const foot = dummy(w, "hfoo", X, C + 150);
  const mine = spawn(w, "hgtw", X, C - 200, 0, 0);
  mine.building = BUILT();
  check("the press is accepted", w.issueCast(rider.id, "Aclf", 0, X, C), true);
  run(w, 3);
  check("an enemy tower is disarmed, wearing [Bclf]", [tower.disarmed, tower.buffs.find((b) => b.group === "cloud")?.buffId], [true, "Bclf"]);
  check("…but not silenced, blinded or slowed", [tower.silenced, tower.buffs.filter((b) => b.group === "cloud").map((b) => b.kind)], [false, ["prevent"]]);
  check("a Footman under it and a tower of ours are left alone", [foot, mine].map((u) => u.buffs.some((b) => b.group === "cloud")), [false, false]);
  w.stop(rider.id);
  run(w, 1);
  check("he stops: the cloud and the disarm both go", [w.activeSpellFields().length, tower.disarmed], [0, false]);
}
{
  // Test of Balance's Smoke Bomb (`A0NW code = Aclf`), and DotA's Smoke Screen after it: a Cloud
  // with the building word taken out of its targets and the other columns filled in. A NEGATIVE
  // DataC slows ("slows enemies by 40%").
  const def = ABILITIES.get("Aclf");
  const was = { flags: def.targetFlags, data: def.levelData[0].data };
  const smoke = (data, flags) => {
    def.targetFlags = flags;
    def.levelData[0].data = data;
    const w = world();
    const hero = caster(w, "Hpal", C, C, 0);
    hero.abilities.push({ id: "Aclf", code: "Aclf", level: 1, cooldownLeft: 0, autocastOn: false });
    const foe = dummy(w, "hfoo", C + 400, C);
    foe.speed = foe.baseSpeed;
    const pal = spawn(w, "hfoo", C + 400, C + 100, 0, 0);
    const normal = foe.speed;
    const ok = w.issueCast(hero.id, "Aclf", 0, C + 400, C);
    run(w, 3);
    const worn = (u) => u.buffs.filter((b) => b.group === "cloud").map((b) => [b.kind, b.value]);
    const during = [worn(foe), worn(pal)];
    const pace = foe.moveSpeed / normal;
    const models = foe.buffs.filter((b) => b.group === "cloud" && b.buffId === "Bclf").length;
    w.stop(hero.id);
    run(w, 1);
    return { ok, foe: during[0], pal: during[1], pace, models, after: worn(foe).length };
  };
  const bomb = smoke([0, 1, -0.4, 0], ["air", "ground", "enemy"]);
  check("Smoke Bomb: the press is accepted", bomb.ok, true);
  check("…its enemies miss every blow (DataB 1) and walk 40% slower", bomb.foe, [["slow", 0.4], ["miss", 1]]);
  check("…its own side does not", bomb.pal, []);
  check("…and all of it ends with the smoke", bomb.after, 0);
  const screen = smoke([12, 0.4, -0.25, 0], ["air", "ground", "enemy"]);
  check("DotA's Smoke Screen: slowed, blinded, and no spells (DataA 12)", screen.foe, [["slow", 0.25], ["miss", 0.4], ["prevent", 12]]);
  const kind = smoke([0, 0, 0.3, 0], ["air", "ground", "friend"]);
  check("a row that names `friend` holds the caster's own side, and a POSITIVE DataC hastes", [kind.foe, kind.pal], [[], [["haste", 0.3]]]);
  // NOTHING DISPELS IT: the cloud lays its state again every half second, so a caster that took
  // it for an ordinary debuff dispelled its friends out of the smoke until its mana was gone.
  {
    def.targetFlags = ["ground", "enemy", "neutral"]; // the map's own (`A0NW`)
    def.levelData[0].data = [0, 1, -0.4, 0];
    const w = world();
    const hero = caster(w, "Hpal", C, C, 0);
    hero.abilities.push({ id: "Aclf", code: "Aclf", level: 1, cooldownLeft: 0, autocastOn: false });
    const foe = dummy(w, "hfoo", C + 400, C);
    const dryad = spawn(w, "edry", C + 900, C, foe.owner, foe.team);
    dryad.weapons = [];
    dryad.baseMaxMana = dryad.maxMana = dryad.mana = 400;
    dryad.abilities = [{ id: "Aadm", code: "Aadm", level: 1, cooldownLeft: 0, autocastOn: true }];
    const smoked = () => foe.buffs.filter((b) => b.group === "cloud").length;
    w.issueCast(hero.id, "Aclf", 0, C + 400, C);
    run(w, 3);
    check("a friend stands in the smoke", smoked(), 2);
    const full = dryad.mana;
    run(w, 4);
    check("…and a Dryad on autocast spends nothing on it", dryad.mana >= full, true);
    w.spellApi.dispel(foe);
    check("…a dispel leaves it on", smoked(), 2);
    // …while a debuff a dispel does end is still answered at once, smoke or no smoke.
    w.applyBuffInternal(foe, { kind: "slow", group: "slow", timeLeft: 60, value: 0.6, value2: 0.25, sourceId: hero.id });
    run(w, 4);
    check("…and a real Slow on the same body is still dispelled, and paid for", [foe.buffs.some((b) => b.group === "slow"), dryad.mana < 400, smoked()], [false, true, 2]);
    w.stop(hero.id);
    run(w, 1.5);
    check("…and it goes with the smoke, not before", smoked(), 0);
  }
  def.targetFlags = was.flags;
  def.levelData[0].data = was.data;
}
{
  // Drunken Haze is the same row shape with the sign the other way: 0.15 is "reduced by 15%".
  const w = world();
  const brew = caster(w, "Npbm", C, C, 1);
  const foe = dummy(w, "hfoo", C + 300, C);
  check("Drunken Haze is accepted", w.issueCast(brew.id, "ANdh", foe.id), true);
  run(w, 3);
  check("…and a POSITIVE DataC slows on it", foe.buffs.filter((b) => b.group === "haze").map((b) => [b.kind, b.value]), [["slow", 0.15], ["miss", 0.45]]);
}

console.log("\nWind Walk (AOwk): everybody fighting him loses him, whatever order they fight on");
{
  // Test of Balance's waves walk on ATTACK-MOVE, and only a plain attack order ever let go of a
  // target that faded: a Dread Lord chased a Wind Walker for the whole walk and hit him twice.
  const chase = (order, detector = false) => {
    const w = world();
    const blade = caster(w, "Obla", C, C, 1);
    blade.baseMaxHp = blade.maxHp = blade.hp = 100000;
    const foe = spawn(w, "hfoo", C + 90, C, 1, 1);
    if (detector) spawn(w, "hfoo", C + 200, C + 200, 1, 1).abilities.push({ id: "Atru", code: "Atru", level: 1, cooldownLeft: 0, autocastOn: false });
    if (order === "hold") w.issueHold(foe.id);
    else w.issueAttackMove(foe.id, C - 2000, C);
    run(w, 2);
    const before = foe.targetId === blade.id;
    w.issueCast(blade.id, "AOwk");
    // Past the 0.6 s fade, and past a swing that was already committed to.
    run(w, 1.5);
    const hp = blade.hp;
    const held = foe.targetId === blade.id;
    run(w, 4);
    return { before, invisible: blade.invisible, held, hurt: blade.hp < hp - 1, order: foe.order };
  };
  check("a Footman on attack-move drops him and marches on", chase("attackmove"), { before: true, invisible: true, held: false, hurt: false, order: "attackmove" });
  check("a Footman on Hold drops him", chase("hold"), { before: true, invisible: true, held: false, hurt: false, order: "hold" });
  const seen = chase("attackmove", true);
  check("…and under True Sight he is fought on", [seen.before, seen.invisible, seen.held], [true, true, true]);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall spell-column checks passed");
