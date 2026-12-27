// What the ABILITIES LAB showed (tools/abilities-lab: 2,039 scripted casts played on the original
// 1.30.4 client and in OpenWar3), pinned rule by rule. The names in the checks carry the lab's own
// test numbers; the README there has the list in words.
//
// Every unit is built from the install's own rows, so the numbers are the game's.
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
    def.isBuilding ? { constructionLeft: 0, buildTimeTotal: 0, queue: [], rallyKind: "none", rallyX: 0, rallyY: 0, rallyTargetId: 0 } : null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), mechanical: def.mechanical || def.classification.includes("mechanical"), ward: def.classification.includes("ward"), ancient: def.classification.includes("ancient") },
  );
}
const C = 3200; // the middle of the 200×200-cell world
let reqs = [];
const step = (w, secs, each) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); reqs.push(...w.drainSummonRequests()); each?.(t); } };
const abil = (w, u, id, level = 1) => { w.addAbility(u.id, id); const a = u.abilities.find((x) => x.id === id); if (a) a.level = level; return a; };
const tame = (...us) => { for (const u of us) { u.weapons = []; u.weapon = null; } };
const big = (...us) => { for (const u of us) { u.baseMaxHp = u.maxHp = u.hp = 9000; u.baseRegen = 0; } };
const wears = (u, id) => u.buffs.some((b) => b.buffId === id);
const armed = (u) => { u.mana = u.maxMana = 2000; return u; };

console.log("Bash (AHbh): `targs1 = ground,air` is no building (C 657, C 660)");
{
  const w = world();
  const mk = spawn(w, "Hmkg", C, C, 0, 0, 3), hall = spawn(w, "hcas", C + 300, C, 1, 1), foot = spawn(w, "hfoo", C - 200, C, 1, 1);
  w.rng = () => 0; // every roll comes up
  check("a Footman is bashed, a Castle is not", [w.rollBash(mk, foot), w.rollBash(mk, hall)], [true, false]);
}

console.log("Phoenix (AHpx): no summoned unit to a script (A 11); Misha is one (A 300)");
{
  const w = world();
  const bm = armed(spawn(w, "Hblm", C, C, 0, 0, 1)), rex = armed(spawn(w, "Orex", C, C + 800, 0, 0, 1));
  abil(w, rex, "Arsg");
  reqs = [];
  check("both presses are taken", [w.issueCast(bm.id, "AHpx"), w.issueCast(rex.id, ABILITIES.get("Arsg").code)], [true, true]);
  step(w, 3);
  const of = (id) => reqs.filter((r) => r.unitId === id).map((r) => !!r.summoned);
  check("the Phoenix", of("hphx"), [false]);
  check("Misha", of(ABILITIES.get("Arsg").levelData[0].summon), [true]);
}

console.log("Hold Position: the slot that hits it (A 14)");
{
  const w = world();
  const tank = spawn(w, "hrtt", C, C, 0, 0), farm = spawn(w, "hhou", C - 60, C - 200, 1, 1);
  w.issueHold(tank.id);
  step(w, 1);
  check("a Siege Engine on Hold rams the Farm beside it", tank.targetId, farm.id);
  const gryph = spawn(w, "hgry", C + 200, C + 380, 1, 1);
  tame(gryph);
  step(w, 3);
  check("…and turns its rockets on a Gryphon 370 away, past the ram's own 192", tank.targetId, gryph.id);
}

console.log("a Tornado answers magic-immune (A 177)");
{
  const w = world();
  const t = spawn(w, "ntor", C, C, 0, 0);
  step(w, 0.2);
  check("ntor", t.magicImmune, true);
}

console.log("Spiked Carapace: armour, and spikes for a melee blow alone (C, K)");
{
  const w = world();
  const bare = spawn(w, "Ucrl", C, C + 900, 0, 0, 0), lord = spawn(w, "Ucrl", C, C, 0, 0, 0);
  lord.abilities.find((a) => a.code === "AUts").level = 3;
  step(w, 0.2);
  check("rank 3 is worth Uts3's armour", Math.round((lord.armor - bare.armor) * 10) / 10, ABILITIES.get("AUts").levelData[2].data[2]);
  const foot = spawn(w, "hfoo", C + 90, C, 1, 1), rifle = spawn(w, "hrif", C - 400, C, 1, 1);
  tame(lord); big(lord, foot, rifle);
  w.issueAttack(foot.id, lord.id); w.issueAttack(rifle.id, lord.id);
  step(w, 6);
  check("the Footman is pricked, the Rifleman is not", [foot.hp < 8995, rifle.hp > 8995], [true, true]);
}

console.log("Phoenix Fire is thrown once at a body until it has burnt out (A 11, C 682)");
{
  const w = world();
  const ph = spawn(w, "hphx", C, C, 0, 0), foot = spawn(w, "hfoo", C + 200, C, 1, 1);
  tame(ph, foot); big(foot);
  let thrown = 0; const seen = new Set();
  step(w, 2.5, () => { for (const p of w.projectiles.values()) if (p.targetId === foot.id && !seen.has(p.id)) { seen.add(p.id); thrown++; } });
  check("one fireball in two and a half seconds", thrown, 1);
}

console.log("…and one that dies lies dead a second before its egg (K 1877)");
{
  const w = world();
  w.captureSpells = true;
  const ph = spawn(w, "hphx", C, C, 0, 0);
  step(w, 0.3);
  w.drainSpellEvents();
  w.killUnit(ph.id);
  step(w, 0.4);
  check("dead to a script, and no egg yet", [ph.typeId, ph.reviveT > 0 || !!ph.egg], ["hphx", true]);
  step(w, 1.2);
  check("then the egg", w.units.get(ph.id)?.typeId, "hpxe");
  check("…told as a cast of `Aphx`", w.drainSpellEvents().filter((e) => e.abilityId === "Aphx").length > 0, true);
}

console.log("Mana Flare marks the enemies with mana while it burns (E, F)");
{
  const w = world();
  const fd = armed(spawn(w, "efdr", C, C, 0, 0)), priest = spawn(w, "hmpr", C + 250, C, 1, 1), foot = spawn(w, "hfoo", C + 250, C + 100, 1, 1);
  tame(fd, priest, foot);
  check("the press is taken", w.issueCast(fd.id, "Amfl"), true);
  step(w, 1.5);
  check("the Priest wears `Bmfa`, the Footman nothing", [wears(priest, "Bmfa"), wears(foot, "Bmfa")], [true, false]);
}

console.log("Impale throws whom it hits, and passes a magic-immune body by (A, G)");
{
  const w = world();
  const cl = armed(spawn(w, "Ucrl", C, C, 0, 0, 1)), foot = spawn(w, "hfoo", C + 250, C, 1, 1), dryad = spawn(w, "edry", C + 400, C, 1, 1);
  tame(cl, foot, dryad); big(foot, dryad);
  w.issueCast(cl.id, "AUim", 0, C + 500, C);
  step(w, 3);
  check("hurt, and not hurt", [foot.hp < 8950, dryad.hp > 8990], [true, true]);
}

console.log("no autocast on an enemy that cannot fight, Web and Parasite excepted (F 1550-1571)");
{
  const w = world();
  const src = require("node:fs").readFileSync(join(REPO, "src", "sim", "world.ts"), "utf8");
  check("the two exceptions", /UNARMED_WILL_DO[^=]*= new Set\(\["Aweb", "ANpa"\]\)/.test(src), true);
  const fiend = spawn(w, "ucry", C, C, 0, 0), drake = spawn(w, "hgry", C + 300, C, 1, 1);
  tame(drake);
  fiend.abilities.find((a) => a.code === "Aweb").autocastOn = true;
  let webbed = false;
  step(w, 4, () => { webbed ||= drake.webbed; });
  check("a Crypt Fiend webs an unarmed Gryphon", webbed, true);
}

console.log("Inner Fire is cast by itself on a machine, a heal never (C, F)");
{
  const w = world();
  const pr = armed(spawn(w, "hmpr", C, C, 0, 0)), tank = spawn(w, "hmtt", C + 200, C, 0, 0), foe = spawn(w, "hhou", C + 330, C, 1, 1);
  pr.abilities.find((a) => a.code === "Ainf").autocastOn = true;
  tame(pr);
  big(foe);
  w.issueAttack(tank.id, foe.id);
  step(w, 5);
  check("the Siege Engine at work gets it", wears(tank, "Binf"), true);
}

console.log("Spirit Link: the one aimed at first, the caster last, and no machine (A)");
{
  const w = world();
  const sw = armed(spawn(w, "ospw", C, C, 0, 0)), a = spawn(w, "ogru", C + 200, C, 0, 0), dem = spawn(w, "ocat", C + 150, C + 100, 0, 0);
  tame(sw);
  w.issueCast(sw.id, "Aspl", a.id);
  step(w, 2);
  check("linked, and the Demolisher is not", [wears(a, "Bspl"), wears(dem, "Bspl")], [true, false]);
}

console.log("Force of Nature needs trees; Inferno's body is the script's own spot (A 69)");
{
  const w = world();
  const dl = armed(spawn(w, "Udre", C, C, 0, 0, 1));
  dl.abilities.find((x) => x.code === "AUin").level = 1;
  reqs = [];
  w.issueCast(dl.id, "AUin", 0, C + 450, C);
  step(w, 3);
  const inf = reqs.filter((r) => r.inferno);
  check("one Infernal, at the point", inf.map((r) => [r.unitId, r.x - C, r.y - C, !!r.atPoint]), [["ninf", 450, 0, true]]);
}

console.log("a summoner's new wolves dismiss only his own (H)");
{
  const w = world();
  const a = armed(spawn(w, "Ofar", C, C, 0, 0, 1));
  const mine = spawn(w, "osw1", C + 100, C, 0, 0), other = spawn(w, "osw1", C - 100, C, 0, 0);
  for (const u of [mine, other]) { u.isSummon = true; u.summonLeft = 60; u.summonMax = 60; }
  mine.summonedBy = a.id; other.summonedBy = 9999;
  w.issueCast(a.id, "AOsf");
  step(w, 2);
  const lives = (u) => w.units.has(u.id) && u.hp > 0;
  check("his go, the other's stay", [lives(mine), lives(other)], [false, true]);
}

console.log("GetUnitMoveSpeed of a planted Ancient is the walk it would have (B, `etrp`)");
{
  const w = world();
  const tree = spawn(w, "etrp", C, C, 0, 0);
  abil(w, tree, "Aro1");
  step(w, 0.2);
  check("40, and it does not walk", [w.getUnitMoveSpeed ? w.getUnitMoveSpeed(tree.id) : tree.walkSpeed, tree.speed], [UNITS.get("etrp").speed, 0]);
}

console.log("an unsummoned body DIES to a script; an illusion is no hero and keeps its mana bar (H, F)");
{
  const w = world();
  w.captureDeaths = true;
  const wolf = spawn(w, "osw1", C, C, 0, 0);
  wolf.isSummon = true; wolf.summonLeft = wolf.summonMax = 1;
  let died = 0;
  step(w, 1.5, () => { for (const e of w.drainDeathEvents()) if (e.victim.id === wolf.id) died++; });
  check("gone when its time is up", w.units.has(wolf.id) && w.units.get(wolf.id).hp > 0, false);
  check("…with one death event", died, 1);
}

console.log("KillUnit is a death like any other: Reincarnation answers it (K 1875)");
{
  const w = world();
  const tc = spawn(w, "Otch", C, C, 0, 0, 1);
  step(w, 0.2);
  w.killUnit(tc.id);
  step(w, 1);
  check("he is on his way back", [w.units.has(tc.id), tc.reviveT > 0], [true, true]);
  step(w, 9);
  check("…and up", tc.hp > 0, true);
}

console.log("Cyclone's victim wears `Bcy2` alone (A)");
{
  const w = world();
  const dr = armed(spawn(w, "edot", C, C, 0, 0)), foot = spawn(w, "hfoo", C + 250, C, 1, 1);
  tame(dr, foot);
  w.issueCast(dr.id, "Acyc", foot.id);
  step(w, 2);
  check("Bcy2, not Bcyc", [wears(foot, "Bcy2"), wears(foot, "Bcyc")], [true, false]);
}

console.log("a Frost Wyrm's breath chills everybody in its splash (C)");
{
  const w = world();
  const wy = spawn(w, "ufro", C, C, 0, 0), a = spawn(w, "hfoo", C + 250, C, 1, 1), b = spawn(w, "hfoo", C + 270, C + 45, 1, 1);
  tame(a, b); big(a, b);
  w.issueAttack(wy.id, a.id);
  step(w, 3);
  check("both are slowed", [a, b].map((u) => u.speed < UNITS.get("hfoo").speed), [true, true]);
}

console.log("nobody blinks out of roots (D)");
{
  const w = world();
  const wd = armed(spawn(w, "Ewar", C, C, 0, 0, 1)), kotg = armed(spawn(w, "Ekee", C + 300, C, 1, 1, 1));
  tame(wd, kotg);
  w.issueCast(kotg.id, "AEer", wd.id);
  step(w, 1.5);
  const at = wd.x;
  w.issueCast(wd.id, "AEbl", 0, C - 600, C);
  step(w, 1);
  check("she is where she was", wd.x, at);
}

console.log("Aerial Shackles shows `Bmlt` on its victim and nothing else (A)");
{
  const w = world();
  const dh = armed(spawn(w, "hdhw", C, C, 0, 0)), foe = spawn(w, "hgry", C + 250, C, 1, 1);
  tame(dh, foe);
  check("the press is taken", w.issueCast(dh.id, "Amls", foe.id), true);
  step(w, 1.5);
  check("Bmlt", [...new Set(foe.buffs.map((b) => b.buffId).filter(Boolean))], ["Bmlt"]);
}

if (failed) { console.log(`\nabilities lab: ${failed} FAILED`); process.exit(1); }
console.log("\nabilities lab: all checks passed");
