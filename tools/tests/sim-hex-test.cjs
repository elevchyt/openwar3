// Headless check of HEX and POLYMORPH, and of the movement ceiling — with the real 1.30.4 rows.
//
//   [AOhx] Dur1 15 / HeroDur1 4, DataB "npig,nsea,ncrb,nhmc,nrat,nfro,nech,necr,nrac" (walkers),
//          DataC "nalb,nvul,nsno" (flyers)
//   [Aply] Dur1 60, DataB "nshe", DataC "nshf", DataD "nsha", DataE "nshw"
//
// A hexed unit is a CRITTER over its own type: `typeId` does not move, `hexForm` names the
// critter the renderer draws, and the `hex` buff is the rules — no attack, no spells, and a walk
// of exactly 100. Every speed stops at MiscGame's MaxUnitSpeed (400) except under Wind Walk or
// Chemical Rage, which stop at the engine's 522.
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
const hexBuff = (u) => u.buffs.find((b) => b.kind === "hex");

console.log("Ensnare is a target spell, not an autocast");
check("`Aens` carries no autocast flag ([Aens] has no Orderon)", !!KNOWN_ABILITIES.Aens.autocast, false);
check("Polymorph is a known unit-target spell", KNOWN_ABILITIES.Aply && KNOWN_ABILITIES.Aply.target, "unit");

console.log("\nHex turns a Footman into one of its own row's walkers");
{
  const w = world();
  const hunter = caster(w, "Oshd", "AOhx", 1000, 1000);
  const f = spawn(w, "hfoo", 1300, 1000, 1, 1);
  w.drainSpellEffects();
  w.drainMorphs();
  check("the cast is taken", w.issueCast(hunter.id, "AOhx", f.id, 0, 0), true);
  run(w, 2);
  const pool = ABILITIES.get("AOhx").levelData[0].dataStr[1].split(",");
  check("the Footman is hexed", f.hexed, true);
  check("…wearing a critter off DataB", pool.includes(f.hexForm), true);
  check("…and is still a Footman underneath", f.typeId, "hfoo");
  check("…for the row's 15 seconds (a non-hero's Dur1)", Math.round(hexBuff(f)?.timeLeft ?? 0), 13);
  check("…walking at exactly 100", f.speed, 100);
  check("…and silenced", f.silenced, true);
  check("the renderer is told to re-skin it", w.drainMorphs().some((m) => m.unitId === f.id), true);
  const poof = w.drainSpellEffects().find((e) => /PolyMorphTarget\.mdx$/i.test(e.art));
  check("the poof plays on the unit", poof && poof.targetId, f.id);
  check("…with the ground sound", poof && /PolymorphTarget1\.wav$/i.test(poof.soundFile), true);

  const hp = hunter.hp;
  w.issueAttack(f.id, hunter.id);
  run(w, 3);
  check("a critter cannot attack", hunter.hp, hp);

  hexBuff(f).timeLeft = 0.01;
  run(w, 0.2);
  check("when the clock runs out it is itself again", f.hexForm, "");
  check("…no longer hexed", f.hexed, false);
  check("…at its own speed", f.speed, UNITS.get("hfoo").speed);
  check("…and re-skinned back", w.drainMorphs().some((m) => m.unitId === f.id), true);
  const done = w.drainSpellEffects().find((e) => /PolyMorphDoneGround\.mdx$/i.test(e.art));
  check("…with PolyMorphDoneGround on the ground under it", done && done.targetId, 0);
  check("…and PolymorphDone.wav", done && /PolymorphDone\.wav$/i.test(done.soundFile), true);
}

console.log("\na flyer takes its spell's own DataC: Polymorph's Flying Sheep, Hex's three birds");
{
  const w = world();
  const sorc = caster(w, "hsor", "Aply", 1000, 1000);
  const g = spawn(w, "ugar", 1200, 1000, 1, 1);
  g.flying = true;
  w.drainSpellEffects();
  check("the cast is taken", w.issueCast(sorc.id, "Aply", g.id, 0, 0), true);
  run(w, 2);
  check("the Gargoyle is a Flying Sheep", g.hexForm, "nshf");
  check("…for Polymorph's minute", Math.round(hexBuff(g)?.timeLeft ?? 0), 58);
  const poof = w.drainSpellEffects().find((e) => /PolyMorphTarget\.mdx$/i.test(e.art));
  check("…with PolymorphTargetAir1.wav", poof && /PolymorphTargetAir1\.wav$/i.test(poof.soundFile), true);

  const hunter = caster(w, "Oshd", "AOhx", 1000, 1400);
  const g2 = spawn(w, "ugar", 1200, 1400, 1, 1);
  g2.flying = true;
  w.issueCast(hunter.id, "AOhx", g2.id, 0, 0);
  run(w, 2);
  check("Hex makes a flyer one of its three birds", ["nalb", "nvul", "nsno"].includes(g2.hexForm), true);
}

console.log("\na unit killed while it is a critter dies as itself");
{
  const w = world();
  const hunter = caster(w, "Oshd", "AOhx", 1000, 1000);
  const f = spawn(w, "hfoo", 1300, 1000, 1, 1);
  w.issueCast(hunter.id, "AOhx", f.id, 0, 0);
  run(w, 2);
  check("the Footman is a critter", !!f.hexForm, true);
  w.drainSpellEffects();
  w.drainDeaths();
  w.spellApi.spellDamage(f, 100000, hunter.id);
  check("it dies", w.drainDeaths().includes(f.id), true);
  check("…out of the hex: no critter left on it", f.hexForm, "");
  check("…and no hex buff", f.buffs.some((b) => b.kind === "hex"), false);
  const done = w.drainSpellEffects().find((e) => /PolyMorphDoneGround\.mdx$/i.test(e.art));
  check("…with the turn-back poof where it fell", done && `${done.x},${done.y}`, `${f.x},${f.y}`);
  check("…and PolymorphDone.wav", done && /PolymorphDone\.wav$/i.test(done.soundFile), true);
}

console.log("\na SUMMONED unit may not be hexed or polymorphed at all");
{
  const w = world();
  const hunter = caster(w, "Oshd", "AOhx", 1000, 1000);
  const sorc = caster(w, "hsor", "Aply", 1000, 1400);
  const wolf = spawn(w, "osp1", 1200, 1000, 1, 1); // stands in for any summon
  wolf.isSummon = true;
  wolf.magicImmune = false; // a Serpent Ward IS magic immune — this test is about the summon rule
  // "Unable to target summoned units." — Units\CommandStrings.txt [Errors] Notsummoned, the line
  // the engine ships for a rule no `targs1` can state (1.30.4's [targetList] has no `summoned`).
  check("Hex refuses a summon at the button", w.castError(hunter.id, "AOhx", wolf.id, 0, 0), "Notsummoned");
  check("…and Polymorph too", w.castError(sorc.id, "Aply", wolf.id, 0, 0), "Notsummoned");
  check("…and the order itself is refused", w.issueCast(hunter.id, "AOhx", wolf.id, 0, 0), false);
  run(w, 2);
  check("…so nothing was transformed", wolf.hexed, false);
  const f = spawn(w, "hfoo", 1200, 1400, 1, 1);
  check("an ordinary enemy is still a legal target", w.castError(sorc.id, "Aply", f.id, 0, 0), null);
}

console.log("\na hexed hero banks no experience from a kill beside it");
{
  // The hero has to be on the KILLER's side to be a sharer at all (awardKillXp), so the hex is
  // applied straight through the buff door rather than by an enemy caster — the buff IS the
  // rules (recomputeStats), and the cast that lands it is tested above.
  const setUp = (hexIt) => {
    const w = world();
    const killer = caster(w, "Oshd", "AOhx", 1000, 1000); // owner 0, team 0
    const hero = caster(w, "Hamg", "AHbz", 1200, 1000);
    hero.isHero = true;
    const victim = spawn(w, "hfoo", 1250, 1000, 2, 2);
    if (hexIt) {
      w.spellApi.applyBuff(hero, { kind: "hex", group: "hex", timeLeft: 15, sourceId: killer.id });
      w.recomputeStats(hero);
    }
    const before = hero.xp;
    w.spellApi.spellDamage(victim, 100000, killer.id);
    run(w, 0.2);
    return { hexed: hero.hexed, gained: hero.xp - before };
  };
  const plain = setUp(false);
  check("an ordinary hero beside the kill banks it", plain.gained > 0, true);
  const hexed = setUp(true);
  check("a hexed one is a critter", hexed.hexed, true);
  check("…and the same kill pays it nothing", hexed.gained, 0);
}

console.log("\na critter has no hands: the whole inventory row goes dead");
{
  const w = world();
  const hunter = caster(w, "Oshd", "AOhx", 1000, 1000);
  const hero = caster(w, "Hamg", "AHbz", 1200, 1000);
  hero.isHero = true;
  hero.team = 1;
  hero.owner = 1;
  hero.inventory = [null, null, null, null, null, null];
  check("the inventory is live to start with", w.itemsLockedFor(hero.id), false);
  check("…and its slots can be rearranged", w.swapItems(hero.id, 0, 1), true);
  w.issueCast(hunter.id, "AOhx", hero.id, 0, 0);
  run(w, 2);
  check("the hero is hexed", hero.hexed, true);
  // One gate behind every door in — use, drop, give, sell, pick up, rearrange (itemsLocked) —
  // which is also what greys the six buttons out, exactly as a stun does.
  check("…and the whole inventory row is locked", w.itemsLockedFor(hero.id), true);
  check("…so its slots cannot be rearranged", w.swapItems(hero.id, 0, 1), false);
  check("…nor dropped from", w.dropItem(hero.id, 0, hero.x, hero.y), false);
}

console.log("\na net still holds a critter — a hexed and Ensnared unit cannot walk");
{
  const w = world();
  const hunter = caster(w, "Oshd", "AOhx", 1000, 1000);
  const f = spawn(w, "hfoo", 1300, 1000, 1, 1);
  check("the cast is taken", w.issueCast(hunter.id, "AOhx", f.id, 0, 0), true);
  run(w, 2);
  check("the Footman is hexed", f.hexed, true);
  w.spellApi.applyBuff(f, { kind: "root", group: "ensnare", timeLeft: 10, sourceId: hunter.id, value: 1 });
  w.recomputeStats(f);
  check("…and Ensnared, it stands still", f.speed, 0);
  const x = f.x;
  w.issueMove(f.id, 1800, 1000);
  run(w, 1);
  check("…and a move order takes it nowhere", f.x, x);
  for (const b of f.buffs) if (b.group === "ensnare") b.timeLeft = 0.01;
  run(w, 0.2);
  check("the net gone, the critter walks at 100 again", f.speed, 100);
}

console.log("\nevery speed stops at MaxUnitSpeed, and only Wind Walk and Chemical Rage go past it");
{
  const w = world();
  const f = spawn(w, "hfoo", 1000, 1000, 0, 0);
  w.spellApi.applyBuff(f, { kind: "haste", group: "item:speed", timeLeft: 10, sourceId: f.id, value: 2, value2: 0 });
  w.recomputeStats(f);
  check("a Scroll of Speed's +200% walks a Footman at 400, not 810", f.speed, 400);
  const bm = spawn(w, "hfoo", 1200, 1000, 0, 0);
  w.spellApi.applyBuff(bm, { kind: "haste", group: "windwalk", timeLeft: 10, sourceId: bm.id, value: 2, value2: 0 });
  w.recomputeStats(bm);
  check("a Wind Walk haste stops at the engine's 522", bm.speed, 522);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall hex checks passed");
