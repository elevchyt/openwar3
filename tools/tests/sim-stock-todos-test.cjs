// Headless check of the four stock abilities that were left as `todo` in docs/abilities-audit.md
// although stock units carry them: Archimonde's Rain of Chaos (`ANrc`) and Dark Portal (`ANdp`),
// the Crypt Fiend's Spider Attack (`Aspa`) and the Sentry Ward's Ghost (Visible) (`Aeth`, with
// the Shade's `Agho` beside it for the morph-immunity column both rows carry).
//
// Every unit is built from the install's own rows, so each number asserted below is the game's
// column (Rain of Chaos: DataB drops `Dur1` apart, DataA the ability each drop casts; Dark
// Portal: DataA the types, DataB..DataC how many; Spider Attack: DataA how many spiders are out
// at once, `Dur1` how long one lingers on its host).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef, ghosting } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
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
const has = (u, code) => u.abilities.some((a) => a.code === code);
const C = 3200; // the middle of the 200×200-cell world (32-unit cells)
/** Step `secs`, collecting every summon the sim asks the renderer to stand up (the renderer is
 *  what makes the body — drainSummonRequests — so a headless world reads the requests). */
const reqs = [];
const step = (w, secs) => { for (let t = 0; t < secs; t += DT) { w.tick(DT); reqs.push(...w.drainSummonRequests()); } };

console.log("Rain of Chaos: DataB Infernals, one every Dur1, over a channel");
{
  const w = world();
  const arch = spawn(w, "Uwar", C, C, 0, 0, 1);
  arch.mana = arch.maxMana = 1000;
  const lvl = ABILITIES.get("ANrc").levelData[0];
  const infernal = ABILITIES.get(lvl.dataStr[0]).levelData[0].summon || "ninf";
  check("Archimonde carries it", has(arch, "ANrc"), true);
  check("the press is accepted", w.issueCast(arch.id, "ANrc", 0, C + 600, C), true);
  reqs.length = 0;
  step(w, 0.5);

check("he stands and channels it, DataB × Dur1 long", Math.abs((arch.pendingCast?.channelLeft ?? 0) - (lvl.data[1] * lvl.duration - 0.5 + arch.castPoint)) < 0.1, true);
  step(w, lvl.data[1] * lvl.duration + 3);
  const ins = reqs.filter((r) => r.unitId === infernal && r.owner === 0);
  check(`DataB (${lvl.data[1]}) Infernals land`, ins.length, lvl.data[1]);
  check("…on the Inferno row's own 360 s clock", ins.map((r) => r.summonLeft), ins.map(() => ABILITIES.get(lvl.dataStr[0]).levelData[0].data[1]));
  check("each one inside the 900 area", ins.every((u) => Math.hypot(u.x - (C + 600), u.y - C) <= lvl.area + 1), true);
}

console.log("Dark Portal: DataB..DataC of the DataA types, after the portal opens");
{
  const w = world();
  const arch = spawn(w, "Uwar", C, C, 0, 0, 1);
  arch.mana = arch.maxMana = 1000;
  const lvl = ABILITIES.get("ANdp").levelData[0];
  const types = lvl.dataStr[0].split(",");
  check("the press is accepted", w.issueCast(arch.id, "ANdp", 0, C + 400, C), true);
  reqs.length = 0;
  step(w, 0.5);
  check("nobody yet while the portal opens", reqs.length, 0);
  step(w, lvl.duration + 2);
  const n = reqs.filter((r) => types.includes(r.unitId) && r.owner === 0);
  check(`between DataB (${lvl.data[1]}) and DataC (${lvl.data[2]}) demons come through`, n.length >= lvl.data[1] && n.length <= lvl.data[2], true);
  check("they stay (summonLeft 0 is for good), and are no summoned units", n.every((r) => r.summonLeft === 0 && !r.summoned), true);
  step(w, 5);
  check("…and the portal opens once", reqs.length, n.length);
}

console.log("Spider Attack: the spider goes back to the fiend, DataA out at most");
{
  const w = world();
  const fiend = spawn(w, "ucry", C, C, 0, 0);
  const dummy = spawn(w, "hfoo", C + 300, C, 1, 1);
  dummy.hp = dummy.maxHp = 100000;
  check("the Crypt Fiend carries it", has(fiend, "Aspa"), true);
  w.issueAttack(fiend.id, dummy.id);
  let maxOut = 0;
  const seen = new Set();
  for (let t = 0; t < 12; t += DT) {
    w.tick(DT);
    const back = [...w.projectiles.values()].filter((p) => p.visual && p.targetId === fiend.id);
    for (const p of back) seen.add(p.id);
    maxOut = Math.max(maxOut, w.spiderReturns.length + back.length);
  }
  check("spiders fly home after landing", seen.size > 0, true);
  check("never more than DataA (3) out at once", maxOut <= ABILITIES.get("Aspa").levelData[0].data[0], true);
  check("a fiend without the passive sends none back", (() => {
    const w2 = world();
    const f2 = spawn(w2, "ucry", C, C, 0, 0);
    f2.abilities = f2.abilities.filter((a) => a.code !== "Aspa");
    const d2 = spawn(w2, "hfoo", C + 300, C, 1, 1);
    d2.hp = d2.maxHp = 100000;
    w2.issueAttack(f2.id, d2.id);
    let any = 0;
    for (let t = 0; t < 8; t += DT) { w2.tick(DT); any += [...w2.projectiles.values()].filter((p) => p.visual && p.targetId === f2.id).length; }
    return any;
  })(), 0);
}

console.log("Ghost (Visible): the Sentry Ward is walked through and cannot be morphed");
{
  const w = world();
  const ward = spawn(w, "oeye", C, C, 0, 0);
  const shade = spawn(w, "ushd", C, C + 1200, 0, 0);
  const foot = spawn(w, "hfoo", C - 400, C, 0, 0); // an ally, or it turns back to hit the ward once it is past it
  check("the ward is a ghost body", ward.ghostBody && ghosting(ward), true);
  check("so is the Shade (Agho)", shade.ghostBody, true);
  check("a Footman is not", foot.ghostBody, false);
  w.issueMove(foot.id, C + 400, C);
  let minD = Infinity;
  for (let t = 0; t < 6; t += DT) { w.tick(DT); minD = Math.min(minD, Math.abs(foot.y - C)); }
  check("the Footman walks straight through the ward's spot", [minD < 8, foot.x > C + 300], [true, true]);
  const sorc = spawn(w, "hsor", C + 200, C + 300, 1, 1);
  const targs = ABILITIES.get("Aply").targetFlags ?? [];
  check("Polymorph on the Shade: \"Cantpolymorphunit\"", w.targetError(sorc, shade, targs, "Aply"), "Cantpolymorphunit");
  const ghoul = spawn(w, "ugho", C + 200, C - 300, 0, 0);
  check("…a Ghoul beside it is fair game", w.targetError(sorc, ghoul, targs, "Aply"), null);
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall stock-todo ability checks passed");
