// Headless check of the rules taken from Hive's "Game & Editor — Facts Megathread" when it grew to
// 108 facts (2026-12-19; docs/REFERENCES.md) — each measured by its author on Reforged 3.0.1 and
// quoted beside the code it names. The numbers below are that numbering's.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { Authority } = require(join(REPO, ".sim-build", "src", "game", "authority.js"));
const { simHooks, corpseSnapshots, unitSnapshots } = require(join(REPO, ".sim-build", "src", "game", "jassHooks.js"));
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
    w, u, auth, spawn, fired: [],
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

const { orderStringToId } = require(join(REPO, ".sim-build", "src", "jass", "orders.js"));
const { jassS2I, jassS2R } = require(join(REPO, ".sim-build", "src", "jass", "natives", "index.js"));
const BOLT = "AHtb", CLAP = "AHtc", SHIELD = "AHds";
const give = (s, order, kind = "immediate", x = 0, y = 0, target = 0, id = s.u.id) => s.auth.issueUnitOrder(id, orderStringToId(order), order, kind, x, y, target);
const queue = (s, order, kind, x, y, target = 0) => s.auth.queueUnitOrder(s.u.id, orderStringToId(order), order, kind, x, y, target);

{
  console.log("\n34, 72: PauseUnit refuses, BlzPauseUnitEx counts and keeps the last order");
  const s = scene("hfoo", []);
  const from = s.u.x;
  s.w.pauseUnitEx(s.u.id, true); s.w.pauseUnitEx(s.u.id, true);
  check("IsUnitPaused does not see it", s.w.isUnitPaused(s.u.id), false);
  check("an order is taken", give(s, "move", "point", 2600, 2000), true);
  s.w.pauseUnitEx(s.u.id, false);
  s.run(1);
  check("one release of two is none", s.u.x, from);
  s.w.pauseUnitEx(s.u.id, false);
  s.run(1);
  check("the second lets it run the order", s.u.x > 2050, true);
  give(s, "stop");
  s.w.pauseUnit(s.u.id, true);
  check("PauseUnit is seen, and refuses", [s.w.isUnitPaused(s.u.id), give(s, "move", "point", 2000, 2000)], [true, false]);
  check("…all but a stop", give(s, "stop"), true);
  const x = s.u.x;
  s.w.pauseUnit(s.u.id, false);
  s.run(1);
  check("…and kept nothing", Math.abs(s.u.x - x) < 1, true);
}
{
  console.log("\n72: a cast ordered under a stun runs when it ends, and only the last one");
  const s = scene("Hmkg", [BOLT, CLAP]);
  const foe = s.foe();
  s.w.pauseUnitEx(s.u.id, true);
  check("both are taken", [give(s, "thunderbolt", "target", 0, 0, foe.id), give(s, "thunderclap")], [true, true]);
  s.w.pauseUnitEx(s.u.id, false);
  s.run(3);
  check("the last one is what is cast", s.codes(), [CLAP]);
}
{
  console.log("\n35, 46: timed lives");
  const s = scene("hfoo", []);
  s.w.applyTimedLife(s.u.id, 2);
  s.w.applyTimedLife(s.u.id, 9);
  check("a longer second one changes nothing", s.u.summonLeft, 2);
  s.w.applyTimedLife(s.u.id, 1);
  check("an earlier one wins", s.u.summonLeft, 1);
  const q = { positive: true, negative: true, magic: false, physical: false, timedLife: false, aura: false, autoDispel: false };
  check("only a filter with timedLife counts it", [s.w.countBuffs(s.u.id, q), s.w.countBuffs(s.u.id, { ...q, timedLife: true })], [0, 1]);
  check("no polarity: the count sees it, the remove takes nothing", [s.w.countBuffs(s.u.id, { ...q, positive: false, negative: false, timedLife: true }), s.w.removeBuffs(s.u.id, { ...q, positive: false, negative: false, timedLife: true })], [1, 0]);
  s.w.removeBuffs(s.u.id, { ...q, timedLife: true });
  s.run(0.2);
  check("removing it kills the unit", s.w.units.has(s.u.id), false);
}
{
  console.log("\n37: skill points are capped by what is left to learn");
  const hero = scene("Hpal", UNITS.get("Hpal").heroAbilities);
  for (const a of hero.u.abilities) a.level = 0;
  hero.u.isHero = true; hero.u.skillPoints = 0;
  hero.w.modifySkillPoints(hero.u.id, 99);
  check("a Paladin holds 10", hero.u.skillPoints, 10);
  hero.u.abilities[0].level = 1;
  hero.u.skillPoints = 0;
  hero.w.modifySkillPoints(hero.u.id, 99);
  check("…and 9 once a rank is learned", hero.u.skillPoints, 9);
}
{
  console.log("\n49: the last ability added answers a shared order");
  const s = scene("Hmkg", [BOLT]);
  s.u.abilities.push({ id: "A0B2", code: "AHtb", level: 1, cooldownLeft: 0, autocastOn: false });
  const own = ABILITIES.get.bind(ABILITIES);
  ABILITIES.get = (id) => (id === "A0B2" ? { ...own(BOLT), id: "A0B2" } : own(id));
  give(s, "thunderbolt", "target", 0, 0, s.foe().id);
  check("it is the copy that is cast", s.u.pendingCast?.abilityId, "A0B2");
  delete ABILITIES.get;
}
{
  console.log("\n50: a cast with cast point 0 is over inside the order call");
  const s = scene("Hpal", [SHIELD]);
  s.u.castPoint = 0;
  check("ordered", give(s, "divineshield"), true);
  check("…and the buff is already on", s.u.buffs.length > 0, true);
  for (const [point, fired] of [[0, true], [0.5, false]]) {
    const b = scene("Hmkg", [BOLT]);
    b.u.castPoint = point;
    give(b, "thunderbolt", "target", 0, 0, b.foe().id);
    check(`a Storm Bolt with cast point ${point} has ${fired ? "" : "not "}gone off`, b.w.castFires.length > 0, fired);
  }
}
{
  console.log("\n57: a blow at an invulnerable unit is heard and hurts nobody");
  const s = scene("hfoo", []);
  const foe = s.foe();
  foe.invulnerable = true;
  const heard = [];
  s.w.damageHook = (phase, blow) => { heard.push([phase, blow.amount]); blow.amount = 500; };
  s.w.damageTarget(s.u.id, foe.id, 100, { attack: false, ranged: false, attackType: "spells", magic: false, universal: false });
  check("DAMAGING reads the amount, DAMAGED reads 0", heard, [["damaging", 100], ["damaged", 0]]);
  check("…and no life is lost", foe.hp, 5000);
}
{
  console.log("\n68: a queued order goes in front");
  const s = scene("hfoo", []);
  give(s, "move", "point", 2300, 2000);
  check("taken", [queue(s, "move", "point", 2000, 2300), queue(s, "move", "point", 1700, 2000)], [true, true]);
  const seen = [];
  for (let i = 0; i < 400; i++) {
    s.run(0.05);
    for (const [n, x, y] of [["A", 2300, 2000], ["B", 2000, 2300], ["C", 1700, 2000]]) if (Math.hypot(s.u.x - x, s.u.y - y) < 24 && seen.at(-1) !== n) seen.push(n);
  }
  check("A, B, C run C, B, A", seen, ["C", "B", "A"]);
  give(s, "move", "point", 3000, 3000);
  queue(s, "move", "point", 2000, 3000);
  give(s, "move", "point", 2500, 2500);
  check("a normal order clears the queue", s.u.orderQueue.length, 0);
}
{
  console.log("\n74: a swing dropped before its damage point costs no cooldown");
  for (const [name, drop] of [["stop", (s) => give(s, "stop")], ["pause", (s) => s.w.pauseUnit(s.u.id, true)]]) {
    const s = scene("hfoo", [], 0, true);
    const foe = s.spawn(UNITS.get("hfoo"), 2090, 2000, 1, [], 5000);
    foe.weapons = []; foe.weapon = null;
    give(s, "attack", "target", 0, 0, foe.id);
    for (let i = 0; i < 100 && !(s.u.swingLeft > 0); i++) s.w.tick(0.05);
    const during = s.u.cooldownLeft > 0;
    drop(s);
    check(`${name}: the clock is handed back, and nobody was hit`, [during, s.u.cooldownLeft, foe.hp], [true, 0, 5000]);
  }
}
{
  console.log("\n93: S2I and S2R");
  check("S2I", ["12abc", "1.9", "  -7", "+3", "- 3", "", "99999999999", "-99999999999"].map(jassS2I), [12, 1, -7, 3, 0, 0, 2147483647, -2147483648]);
  check("S2R", [" 5", "1e3", "-2.5x", ".5", "", "1.23456789012"].map(jassS2R), [0, 1, -2.5, 0.5, 0, 1.23456789]);
}
{
  console.log("\n106: an attack without dice is no attack");
  const def = UNITS.get("hfoo");
  check("a Footman's is on", weaponsFromDef(def)[0].enabled, true);
  check("…and off with no dice", weaponsFromDef({ ...def, weapons: def.weapons.map((w) => ({ ...w, dice: 0 })) }).some((w) => w.enabled), false);
}

{
  console.log("\n31: a group search lists the dead whose bodies still lie there");
  const s = scene("Hpal", ["AHre"]);
  const foot = s.spawn(UNITS.get("hfoo"), 2100, 2000, 0, [], 420);
  const creep = s.spawn(UNITS.get("hfoo"), 2200, 2000, 1, [], 420);
  const critter = s.spawn(UNITS.get("hfoo"), 2250, 2000, -1, [], 420);
  critter.neutralPassive = true;
  const hooks = simHooks(s.w, () => 0);
  const listed = () => corpseSnapshots(s.w).map((c) => [c.id, c.owner, c.hidden]);
  check("nobody is dead yet", listed(), []);
  for (const u of [foot, creep, critter]) s.w.killUnit(u.id);
  check("the bodies are listed, each its owner's", listed(), [[foot.id, 0, false], [creep.id, 1, false], [critter.id, 15, false]]);
  check("…and the region pump still sees the living alone", unitSnapshots(s.w).map((u) => u.id), [s.u.id]);
  const held = [...s.w.corpses.values()].find((c) => c.deadId === creep.id);
  held.heldBy = s.u.id;
  check("a body in a wagon is hidden, where the wagon is", corpseSnapshots(s.w).filter((c) => c.hidden).map((c) => [c.id, c.x]), [[creep.id, 2000]]);

  console.log("\n…and Resurrection gives the same unit back");
  check("the cast is taken", s.w.issueCast(s.u.id, "AHre", 0, 2000, 2000), true);
  let req = [];
  for (let t = 0; t < 5 && !req.length; t += DT) {
    s.w.tick(DT);
    if (s.w.summonRequests.length) check("between the cast and the rising it has not left the game", hooks.unitLeftGame(foot.id), false);
    req = s.w.drainSummonRequests();
  }
  check("one body gets up, under the id it died under", req.map((r) => [r.unitId, r.returns, r.owner]), [["hfoo", foot.id, 0]]);
  // …what mapViewer.drainWorldSpawns does with it
  s.w.bodyReturned(foot.id);
  const mint = nextId;
  nextId = foot.id;
  s.spawn(UNITS.get("hfoo"), 2100, 2000, 0, [], 420);
  nextId = mint;
  check("…and no longer among the dead", listed().some((c) => c[0] === foot.id), false);
  s.w.killUnit(foot.id);
  check("killed again, it leaves one body", listed().filter((c) => c[0] === foot.id).length, 1);
  for (const c of s.w.corpses.values()) c.decayLeft = 0;
  s.w.tick(DT);
  check("a decayed body is listed no more, and has left the game", [listed(), hooks.unitLeftGame(foot.id)], [[], true]);
}

{
  // Not one of the thread's: the Warcraft Wiki's Resurrection page, on the same scene.
  console.log("\nResurrection takes the strongest bodies, and an ally's go back to the ally");
  const s = scene("Hpal", ["AHre"]);
  s.w.alliedPlayers = (a, b) => a === b || (a < 2 && b < 2);
  const at = (type, i, owner) => s.spawn(UNITS.get(type), 2050 + i * 40, 2100, owner, [], 400);
  const knights = [at("hkni", 0, 0), at("hkni", 1, 1), at("hkni", 2, 0)];
  const feet = [0, 1, 2, 3].map((i) => at("hfoo", 3 + i, 0));
  const enemy = at("hkni", 8, 2);
  // The Knights fall first, so theirs are the OLDEST bodies.
  for (const u of [...knights, enemy]) s.w.killUnit(u.id);
  s.run(2);
  const peasant = at("hpea", 9, 0);
  for (const u of [...feet, peasant]) s.w.killUnit(u.id);
  s.w.issueCast(s.u.id, "AHre", 0, 2000, 2000);
  let req = [];
  for (let t = 0; t < 5 && !req.length; t += DT) { s.w.tick(DT); req = s.w.drainSummonRequests(); }
  check("three Knights, then three Footmen; no Peasant, no enemy", req.map((r) => r.unitId), ["hkni", "hkni", "hkni", "hfoo", "hfoo", "hfoo"]);
  check("each its owner's, on its own team", req.slice(0, 3).map((r) => [r.returns, r.owner, r.team]).sort((a, b) => a[0] - b[0]), knights.map((k) => [k.id, k.owner, k.team]));
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
