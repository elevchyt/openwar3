// How the ORIGINAL's creeps fight, as the Creep Lab measured it on the real 1.30.4 client
// (tools/creep-lab/README.md, "What it showed"): how long a creep leaves a spell it could press, whom
// it goes on, and when a creep lets go of its victim.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef, CREEP_CAMP_ACQUIRE_RANGE } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const creeps = require(join(REPO, ".sim-build", "src", "ai", "creeps.js"));
const { CreepCaster } = creeps;

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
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
function world(seed = 1) {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, seed, ABILITIES, undefined, UNITS);
}
let nextId = 1;
function spawn(w, typeId, x, y, owner, team, over = {}) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  const flying = def.moveType === "fly";
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? 200 : 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: flying ? "air" : "ground", moveType: def.moveType,
      worker: null, depotGold: false, depotLumber: false,
    },
    // A structure carries building state — that is what makes it a building to the sim.
    def.isBuilding ? { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: def.goldCost, lumberCost: def.lumberCost, queue: [], rallyX: x, rallyY: y - 200, rallyKind: "none", rallyTargetId: 0, producesUnits: false } : null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), ...over },
  );
}
function creep(w, typeId, x, y, aggro) {
  const c = spawn(w, typeId, x, y, -1, -1);
  c.isCreep = true;
  c.guardX = c.x;
  c.guardY = c.y;
  c.guardFacing = c.facing;
  c.aggroRange = aggro ?? c.weapon?.acquire ?? 0;
  c.canSleep = false;
  return c;
}
function footman(w, x, y) {
  const f = spawn(w, "hfoo", x, y, 0, 0);
  f.hp = f.maxHp = 100000;
  return f;
}

/** `runs` fights of one creep against a party that never dies, each off a seed of its own: every
 *  cast of `code`, as { t, on }, with the caster's mana kept full. */
function fights(runs, seconds, casterType, code, party) {
  const out = [];
  for (let r = 0; r < runs; r++) {
    nextId = 1; // an id is a unit's place in the scan order, so the same match needs the same ids
    const w = world(4001 + r * 7919);
    const caster = new CreepCaster(w, ABILITIES);
    const c = creep(w, casterType, 1000, 1000);
    c.hp = c.maxHp = 100000;
    const foes = party(w);
    for (const f of foes) w.issueAttack(f.id, c.id, false, true);
    const casts = [];
    const issue = w.issueCast.bind(w);
    let t = 0;
    w.issueCast = (id, cc, tid, ...rest) => {
      const ok = issue(id, cc, tid, ...rest);
      if (ok && id === c.id && cc === code) casts.push({ t, on: foes.findIndex((f) => f.id === tid) });
      return ok;
    };
    for (; t < seconds; t += 0.05) {
      caster.tick(0.05);
      w.tick(0.05);
      c.mana = c.maxMana;
      c.hp = c.maxHp;
      for (const f of foes) f.hp = f.maxHp;
    }
    out.push(casts);
  }
  return out;
}

console.log("\na creep answers a blow: with a chance at each, at whoever landed it");
{
  // The original's log, blow by blow (tools/creep-lab, --blows): every Hurl Boulder within 0.13 s of a blow
  // on the caster or its mate, at the one who struck, one blow in twelve or so. Ours rolled by the second.
  // The fight's FIRST is the developer's rule and comes at once (CREEP_OPENERS).
  const four = (w) => [footman(w, 1090, 1000), footman(w, 1000, 1090), footman(w, 910, 1000), footman(w, 1000, 910)];
  const all = fights(40, 60, "ngst", "ACtb", four);
  const first = all.map((c) => c[0]?.t ?? 60).sort((a, b) => a - b);
  check(`the first Hurl Boulder comes almost at once, CREEP_OPENERS (half of them by ${first[20].toFixed(1)} s)`, first[20] < 1, true);
  check(`…nine fights in ten within two seconds (${first[35].toFixed(1)})`, first[35] < 2, true);
  // …and the ones after it at no set time, a chance a blow once its 8 s are over.
  const next = all.map((c) => c[1] ? c[1].t - c[0].t - 8 : 60).sort((a, b) => a - b);
  check(`the next one at no set time (${next[4].toFixed(1)} to ${next[35].toFixed(1)} s after it is ready)`, next[4] < 2 && next[35] > 4, true);
  const n = all.reduce((s, c) => s + c.length, 0);
  check(`about five a minute, not the seven its 8 s cooldown allows (${(n / 40).toFixed(1)})`, n / 40 > 4 && n / 40 < 6.3, true);
  const on = [0, 0, 0, 0];
  for (const c of all.flat()) on[c.on]++;
  check(`and it is thrown at all of them (${on.join(", ")})`, Math.min(...on) > 0, true);
  const again = fights(3, 60, "ngst", "ACtb", four).map((c) => c.map((k) => k.t.toFixed(2)).join());
  check("the same match rolls the same", again.join("|"), all.slice(0, 3).map((c) => c.map((k) => k.t.toFixed(2)).join()).join("|"));

  // Two Footmen in its reach, one of them only standing there: he is never the one it lands on.
  const idle = (w) => { const f = [footman(w, 1090, 1000), footman(w, 1000, 1400)]; w.issueHold(f[1].id); return f; };
  const hit = fights(20, 60, "ngst", "ACtb", (w) => { const f = idle(w); const attack = w.issueAttack.bind(w); w.issueAttack = (id, ...r) => id === f[1].id ? false : attack(id, ...r); return f; }).flat();
  check(`it goes on the one who strikes (${hit.length}), not the one who stands by`, hit.length > 20 && hit.every((c) => c.on === 0), true);
  const none = fights(10, 40, "ngst", "ACtb", (w) => { const f = [footman(w, 1090, 1000)]; f[0].paused = true; return f; }).flat();
  check("with nobody striking, it throws its opener and nothing more", none.length > 2 && none.length <= 10, true);
}

console.log("\nPurge and Entangling Roots come as often as in the original");
{
  // [spell, caster, first cast within so many seconds on average, against two Footmen on the caster]
  const two = (w) => [footman(w, 1090, 1000), footman(w, 910, 1000)];
  for (const [code, who, most] of [["Aprg", "ngnw", 4], ["AEer", "nenp", 14]]) {
    const all = fights(40, 60, who, code, two);
    const avg = all.reduce((s, c) => s + (c[0]?.t ?? 60), 0) / 40;
    check(`${code}: the first after ${avg.toFixed(1)} s on average (under ${most})`, avg < most, true);
  }
}

console.log("\nthe map's creeps share one clock: a cast by one holds every other for a second");
{
  nextId = 1;
  const w = world(20011);
  const caster = new CreepCaster(w, ABILITIES);
  const at = [];
  const issue = w.issueCast.bind(w);
  let t = 0;
  w.issueCast = (id, code, ...rest) => { const ok = issue(id, code, ...rest); if (ok && code === "Aprg") at.push({ t, id }); return ok; };
  const all = [];
  // Four camps at the four corners of the map, 1200 and more apart.
  for (const [x, y] of [[400, 400], [1600, 400], [400, 1600], [1600, 1600]]) {
    const c = creep(w, "ngnw", x, y);
    const f = [footman(w, x + 90, y), footman(w, x - 90, y)];
    for (const m of f) w.issueAttack(m.id, c.id, false, true);
    all.push(c, ...f);
    c.hp = c.maxHp = 100000;
  }
  for (; t < 40; t += 0.05) { caster.tick(0.05); w.tick(0.05); for (const u of all) { u.hp = u.maxHp; u.mana = u.maxMana; } }
  const gaps = at.slice(1).map((c, i) => c.t - at[i].t);
  check(`${at.length} Purges by ${new Set(at.map((c) => c.id)).size} creeps, the closest two ${Math.min(...gaps).toFixed(2)} s apart`, at.length > 15 && new Set(at.map((c) => c.id)).size === 4 && Math.min(...gaps) >= 0.95, true);
}

console.log("\na Purge never goes on a ranged unit");
{
  // 234 Purges in the original's log: none on an Archmage, Far Seer, Archer, Rifleman or Sorceress.
  const all = fights(20, 60, "ngnw", "Aprg", (w) => [spawn(w, "hrif", 1150, 1000, 0, 0), footman(w, 1000, 1090)].map((f) => { f.hp = f.maxHp = 100000; return f; }));
  const on = all.flat();
  check(`the Footman is purged (${on.length} casts)`, on.length > 20, true);
  check("…and the Rifleman shooting beside him is not", on.filter((c) => c.on === 0).length, 0);
  const alone = fights(5, 30, "ngnw", "Aprg", (w) => [spawn(w, "hrif", 1150, 1000, 0, 0)].map((f) => { f.hp = f.maxHp = 100000; return f; }));
  check("…even with nobody else there", alone.flat().length, 0);
}

console.log("\na creep lets go of a victim who stays out of its reach, for one who is in it");
{
  const w = world();
  const gnoll = creep(w, "ngno", 1000, 1000);
  gnoll.hp = gnoll.maxHp = 100000;
  const go = (s) => { for (let i = 0; i < s * 20; i++) w.tick(0.05); };
  const first = footman(w, 910, 1000);
  w.issueAttack(first.id, gnoll.id, false, true);
  go(3);
  check("the Gnoll is on the Footman who came first", gnoll.targetId, first.id);
  const second = footman(w, 1000, 1090);
  w.issueAttack(second.id, gnoll.id, false, true);
  go(2);
  check("…and stays on him while he stands there", gnoll.targetId, first.id);
  // Pushed back by the crowd and coming on again: 230 off, still at it, still in the camp.
  let after = -1;
  for (let i = 0; i < 24 && after < 0; i++) {
    first.x = gnoll.x - 230; first.y = gnoll.y;
    second.x = gnoll.x; second.y = gnoll.y + 90;
    w.tick(0.05);
    if (gnoll.targetId === second.id) after = i * 0.05;
  }
  check(`kept out of its reach, he is let go for the one beside it (after ${after.toFixed(2)} s)`, after > 0.4 && after < 1.2, true);

  const w2 = world();
  const g2 = creep(w2, "ngno", 1000, 1000);
  g2.hp = g2.maxHp = 100000;
  const lone = footman(w2, 1090, 1000);
  w2.issueAttack(lone.id, g2.id, false, true);
  for (let i = 0; i < 60; i++) w2.tick(0.05);
  w2.issueMove(lone.id, 1500, 1000);
  for (let i = 0; i < 40; i++) w2.tick(0.05);
  check("with nobody else in reach it goes after him", g2.targetId, lone.id);
}

/** What one creep presses in `seconds`, facing Footmen at these spots; nobody dies but a bomb. */
const BOMBS = new Set(["ngsp", "ncgb"]);
function presses(typeId, seconds, spots, before = () => {}) {
  nextId = 1;
  const w = world(20011);
  before(w);
  const caster = new CreepCaster(w, ABILITIES);
  caster.eager = true;
  const c = creep(w, typeId, 1000, 1000, BOMBS.has(typeId) ? 500 : undefined); // `[ngsp] acquire`: it has no weapon to read it off
  const foes = spots.map(([x, y]) => footman(w, x, y));
  const out = [];
  const issue = w.issueCast.bind(w);
  w.issueCast = (id, code, ...rest) => {
    const ok = issue(id, code, ...rest);
    if (ok && id === c.id) out.push(code);
    return ok;
  };
  for (let t = 0; t < seconds; t += 0.05) {
    caster.tick(0.05);
    w.tick(0.05);
    if (c.hp > 0) c.mana = c.maxMana;
    if (c.hp > 0 && !BOMBS.has(typeId)) c.hp = c.maxHp;
    for (const f of foes) f.hp = f.maxHp;
  }
  return { out, c, w };
}
const RING = [[1090, 1000], [1000, 1090], [910, 1000], [1000, 910]];

console.log("\nabilities the original's creeps press and ours never did");
{
  check("the Forgotten One, a structure, plants its tentacles", presses("nfgo", 10, RING).out.includes("AOwd"), true);
  check("a Clockwerk Goblin goes off, though it has a weapon", presses("ncgb", 6, [[1350, 1000]]).out.includes("Asds"), true);
  check("the Lobstrok calls its prawns", presses("nlds", 10, RING).out.includes("ANwm"), true);
  const near = presses("ngsp", 6, [[1300, 1000]]);
  check("a Goblin Sapper runs at whoever comes near and goes off", near.out.includes("Asds") && !near.w.units.has(near.c.id), true);
  const far = presses("ngsp", 6, [[2200, 1000]]);
  check("…and not at one who stays away", far.out.length === 0 && far.w.units.has(far.c.id), true);
}

console.log("\nhow many it takes");
{
  for (const [unit, code, name] of [["ncnk", "AOws", "War Stomp"], ["nfov", "ANht", "Howl of Terror"], ["nogl", "AOsh", "Shockwave"]]) {
    check(`${name}: not for two`, presses(unit, 12, RING.slice(0, 2)).out.includes(code), false);
    check(`${name}: for four standing together`, presses(unit, 12, [[1090, 1000], [1090, 1060], [1090, 940], [1150, 1000]]).out.includes(code), true);
  }
}

console.log("\nhow hurt a body it wants");
{
  const at = (unit, code, life) => {
    nextId = 1;
    const w = world(20011);
    const caster = new CreepCaster(w, ABILITIES);
    caster.eager = true;
    const c = creep(w, unit, 1000, 1000);
    c.abilities = c.abilities.filter((a) => a.code === code);
    const f = footman(w, 1150, 1000);
    let casts = 0;
    const issue = w.issueCast.bind(w);
    w.issueCast = (id, cc, ...rest) => { const ok = issue(id, cc, ...rest); if (ok && cc === code) casts++; return ok; };
    for (let t = 0; t < 6; t += 0.05) { f.hp = f.maxHp * life; c.hp = c.maxHp; c.mana = c.maxMana; caster.tick(0.05); w.tick(0.05); }
    return casts > 0;
  };
  check("Parasite: not on a Footman at full life", at("nerd", "ANpa", 1), false);
  check("…but on one at 25 %", at("nerd", "ANpa", 0.25), true);
  check("Cyclone: on one at full life", at("nhrq", "Acyc", 1), true);
  check("…and not at 50 %", at("nhrq", "Acyc", 0.5), false);
  check("Charm: not at 50 %", at("ndqs", "ANch", 0.5), false);
}

console.log("\nRoar and Divine Shield come at the start of a fight");
{
  const first = (unit, code, mates) => {
    const at = [];
    for (let r = 0; r < 30; r++) {
      nextId = 1;
      const w = world(9001 + r * 7919);
      const caster = new CreepCaster(w, ABILITIES);
      const c = creep(w, unit, 1000, 1000);
      const m = Array.from({ length: mates }, (_, i) => creep(w, "nogr", 1000, 1120 + i * 80));
      // The party hits the mate where there is one, so nobody is swinging at the caster.
      const foes = [footman(w, 1090, 1120)];
      w.issueAttack(foes[0].id, (m[0] ?? c).id, false, true);
      let t = 0, hit = null;
      const issue = w.issueCast.bind(w);
      w.issueCast = (id, cc, ...rest) => { const ok = issue(id, cc, ...rest); if (ok && id === c.id && cc === code) hit ??= t; return ok; };
      for (; t < 20 && hit === null; t += 0.05) { for (const u of [c, ...m, ...foes]) u.hp = u.maxHp; caster.tick(0.05); w.tick(0.05); }
      if (hit !== null) at.push(hit);
    }
    return { n: at.length, avg: at.reduce((a, b) => a + b, 0) / Math.max(1, at.length) };
  };
  const roar = first("nwld", "Aroa", 1), alone = first("nwld", "Aroa", 0), shield = first("nbld", "AHds", 1);
  check(`the Dire Wolf roars with a mate beside it (${roar.n} of 30, ${roar.avg.toFixed(1)} s in; about 3 measured)`, roar.n >= 28 && roar.avg > 1 && roar.avg < 6, true);
  check("…and never alone", alone.n, 0);
  check(`the Bandit Lord shields though nobody is hitting him (${shield.n} of 30, ${shield.avg.toFixed(1)} s in; about 2 measured)`, shield.n >= 28 && shield.avg > 0.8 && shield.avg < 4.5, true);

  const raises = (bodies) => {
    nextId = 1;
    const w = world(77);
    const caster = new CreepCaster(w, ABILITIES);
    const c = creep(w, "nsth", 1000, 1000);
    for (let i = 0; i < bodies; i++) w.killUnit(footman(w, 750 + i * 100, 800).id);
    const f = footman(w, 1090, 1000);
    w.issueAttack(f.id, c.id, false, true);
    for (let t = 0; t < 8; t += 0.05) { c.hp = c.maxHp; f.hp = f.maxHp; caster.tick(0.05); w.tick(0.05); }
    return w.drainSummonRequests(); // the body itself is the controller's to make
  };
  check("the Satyr Hellcaller leaves five dead where they lie", raises(5).length, 0);
  const up = raises(6);
  check("…and raises six, which can be killed", up.length === 6 && up.every((r) => r.unitId === "hfoo" && !r.invulnerable && r.owner === -1), true);
}

console.log("\nDevour and Possession are walked up to: they reach 100 and 200, and their owners shoot from 500 and 400");
{
  // The original's log: the first swallow of a fight, about one in 17 s for a dragon and one in 8 for
  // the Kodo Beast, whose victims stand where the weapon put them and not under its chin.
  const far = (w) => [footman(w, 1400, 1000), footman(w, 1400, 1080)];
  for (const [who, code, mean] of [["nadr", "ACdv", 17], ["okod", "Adev", 8], ["ngh1", "Apos", 50]]) {
    const all = fights(40, mean > 20 ? 200 : 60, who, code, (w) => {
      const f = far(w);
      for (const x of f) x.speed = 0; // stand off, so that only the eater can close the distance
      return f;
    });
    const first = all.map((c) => c[0]?.t ?? (mean > 20 ? 200 : 60));
    const avg = first.reduce((a, b) => a + b, 0) / first.length;
    check(`${who} goes for somebody 400 away in ${avg.toFixed(1)} s on average (${mean} measured)`, avg > mean * 0.6 && avg < mean * 1.6, true);
  }
}

check("the Wraith, who has Curse as well, possesses nobody", fights(20, 60, "ngh2", "Apos", (w) => [footman(w, 1150, 1000), footman(w, 1150, 1080)]).flat().length, 0);

console.log("\na tree in plain sight can be aimed at from every side");
{
  const { VisionMap } = require(join(REPO, ".sim-build", "src", "sim", "vision.js"));
  for (const [side, dx, dy] of [["south", 0, -500], ["west", -500, 0], ["north", 0, 500], ["east", 500, 0]]) {
    const w = world();
    const x = 1024, y = 1024;
    w.addTree(x, y);
    const map = new VisionMap(0, 0, W * 32, H * 32);
    map.setHeightField(() => 0);
    map.addTreeBlocker(x, y, 64);
    map.beginFrame();
    map.reveal(x + dx, y + dy, 1400);
    w.visibleToTeam = (_team, px, py) => map.stateAt(px, py) === 2;
    const c = creep(w, "nsqe", x + dx, y + dy);
    c.mana = c.maxMana;
    check(`from the ${side}`, w.castError(c.id, "AEfn", 0, x, y), null);
  }
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall creep-lab checks passed");
process.exit(failed ? 1 : 0);
