// POCKET FACTORY (`ANsy`, the Tinker's) — a factory THROWN at the spot that makes Clockwerk Goblins
// on a clock and sends them to its own rally point (SimWorld.startFactory / tickFactory), and the
// goblins' KABOOM that goes off as they die (`Sds6` "Explodes on Death").
//
// Numbers are the stock rows (Units\AbilityData.slk, AbilityMetaData Nsy1..Nsy5):
//   ANsy  DataA 5 "Spawn Interval" · DataB ncgb · DataC 12 "Spawn Unit Duration" · DataD 200 "Spawn
//         Unit Offset" · Dur1 40 · UnitID1 nfac · Missilespeed 1000, Missilearc 0.35
//   Asdg  DataA/B 100/30 full · DataC/D 250/12 partial · DataE 1 building factor · DataF 1
// and the first goblin coming out one whole interval after the factory LANDS is a recording of
// 1.30.4. `nfac` has no move speed (UnitBalance `spd` -), which is what keeps it where it stands.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};
const DT = 1 / 60;
const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const row = (id, over, lvl) => ({
  id, code: id, target: "point", targetFlags: [], lightning: [], buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "",
  effectArt: "", areaArt: "", fxArt: "", fxSpecialArt: "", buffEffectArt: "", missileArt: "", missileSpeed: 0, missileArc: 0, animNames: [], isItem: false,
  ...over,
  levelData: [{ cost: 0, cooldown: 0, castRange: 500, area: 0, duration: 0, heroDuration: 0, castTime: 0, data: D(), dataStr: [], buffs: [], summon: "", ...lvl }],
});
const ABIL = {
  ANsy: row("ANsy", { missileArt: "HeroTinkerFactoryMissle.mdx", missileSpeed: 1000, missileArc: 0.35 }, { duration: 40, heroDuration: 40, data: D(5, NaN, 12, 200, 1100), dataStr: ["5", "ncgb", "12", "200", "1100"], buffs: ["BNfy", "BNcg"], summon: "nfac" }),
  Asdg: row("Asdg", { code: "Asds", target: "unit", targetFlags: ["ground", "structure", "debris", "enemy", "neutral"] }, { data: D(100, 30, 250, 12, 1, 1) }),
  ARal: row("ARal", {}, {}),
};
const TYPES = { nfac: { speed: 0, abilities: ["ARal"] }, ncgb: { speed: 270, abilities: ["Asdg"] }, hfoo: { speed: 270, abilities: [] } };

const W = 128, H = 128;
function world() {
  const w = new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 7);
  w.abilities = { get: (id) => ABIL[id], has: (id) => id in ABIL, all: () => Object.values(ABIL), buffFx: () => [], buffCarrier: () => null, buff: () => undefined };
  w.unitReg = { get: (id) => TYPES[id] && { id, moveType: "foot", classification: [], ...TYPES[id] }, all: () => [] };
  return w;
}
let nextId = 1;
function add(w, typeId, team, x, y, over = {}) {
  return w.add({
    id: nextId++, owner: team, team, typeId, x, y, facing: 0, hp: 300, maxHp: 300, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: TYPES[typeId].speed, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, sightDay: 1400, sightNight: 800,
    flying: false, mechanical: false, invulnerable: false, race: "other", isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16, canFlee: false, targetedAs: "ground", deathTime: 2, name: "T",
    worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0, weapons: [], oldWeapons: [], ...over,
  }, null, { abilities: TYPES[typeId].abilities.filter((a) => a === "Asdg").map((id) => ({ id, code: "Asds", level: 1, cooldownLeft: 0, autocastOn: false })) });
}
/** Step `secs`, standing up each summon as the renderer does; returns [t, request] for each. */
function run(w, secs, made = []) {
  const n = Math.round(secs / DT);
  for (let i = 0; i < n; i++) {
    w.tick(DT);
    run.t += DT;
    for (const s of w.drainSummonRequests()) {
      const u = add(w, s.unitId, s.team, s.x, s.y);
      u.isSummon = true; u.summonLeft = u.summonMax = s.summonLeft;
      if (s.factory) u.factory = { ...s.factory };
      made.push({ t: run.t, req: s, unit: u });
    }
    w.drainSpawnedProjectiles(); w.drainProjectileImpacts(); w.drainRemovedProjectiles();
  }
  return made;
}
run.t = 0;

console.log("THE THROW AND THE CLOCK");
{
  const w = world();
  const tinker = add(w, "hfoo", 0, 1000, 1000);
  run.t = 0;
  w.startFactory(tinker, ABIL.ANsy, 1, 1500, 1000);
  check("the factory leaves as a missile", [...w.projectiles.values()].some((p) => p.art.includes("FactoryMissle") && p.arc === 0.35));
  const made = run(w, 18);
  const fac = made[0];
  check("…and stands up when it comes down (500 at 1000/s)", fac.req.unitId === "nfac" && Math.abs(fac.t - 0.5) < 0.06, `${fac.t.toFixed(2)} s`);
  check("…for 40 s, on the spot", fac.req.summonLeft === 40 && fac.req.x === 1500 && fac.req.y === 1000);
  const gob = made.slice(1);
  check("three goblins in the next 17.5 s: one every 5", gob.length === 3 && gob.every((g) => g.req.unitId === "ncgb"), `${gob.length}`);
  check("…the first a whole interval after it landed", Math.abs(gob[0].t - fac.t - 5) < 0.06, `${(gob[0].t - fac.t).toFixed(2)} s`);
  check("…each on its own 12 seconds", gob.every((g) => g.req.summonLeft === 12));
  check("…on the 200 ring round the factory", gob.every((g) => Math.abs(Math.hypot(g.req.x - 1500, g.req.y - 1000) - 200) < 1e-6));
  check("…and told whose rally point to go to", gob.every((g) => g.req.rallyFrom === fac.unit.id));

  console.log("THE RALLY POINT, AND STANDING STILL");
  check("a unit that lists ARal takes a rally point without being a building", w.acceptsRally(fac.unit.id) && !fac.unit.building);
  check("…a goblin does not", !w.acceptsRally(gob[0].unit.id));
  check("…and is born with none planted", w.rallyOf(fac.unit.id).rallyKind === "none");
  w.setRally(fac.unit.id, 900, 1400, "point", 0);
  const r = w.rallyOf(fac.unit.id);
  check("…and keeps the one it is given", r.rallyKind === "point" && r.rallyX === 900 && r.rallyY === 1400);
  w.setUnitMoveSpeed(fac.unit.id, 200);
  w.issueMove(fac.unit.id, 1000, 1400);
  run(w, 2);
  check("SetUnitMoveSpeed gives nothing to a type with no speed", fac.unit.speed === 0 && fac.unit.x === 1500 && fac.unit.y === 1000, `speed ${fac.unit.speed}`);
  w.setUnitMoveSpeed(gob[2].unit.id, 200);
  check("…and still sets one that walks", gob[2].unit.speed === 200);
}

console.log("EXPLODES ON DEATH (`Asdg`)");
{
  const w = world();
  const g = add(w, "ncgb", 0, 2000, 2000);
  const near = add(w, "hfoo", 1, 2080, 2000);
  const far = add(w, "hfoo", 1, 2200, 2000);
  const own = add(w, "hfoo", 0, 2000, 2080);
  w.killUnit(g.id);
  run(w, 0.1);
  check("30 in the full ring, 12 in the partial", near.hp === 270 && far.hp === 288, `${near.hp} / ${far.hp}`);
  check("…and nothing of its own side's (targs1 enemy,neutral)", own.hp === 300, `${own.hp}`);
}
{
  const w = world();
  const g = add(w, "ncgb", 0, 2000, 2000);
  const near = add(w, "hfoo", 1, 2060, 2000);
  w.applySpellEffect("Asds", 1, g, { targetId: near.id, x: near.x, y: near.y }, ABIL.Asdg);
  run(w, 0.1);
  check("a pressed Kaboom is one blast, not two", near.hp === 270, `${near.hp}`);
}

console.log(failures ? `\n${failures} FAILED` : "\nall ok");
process.exit(failures ? 1 : 0);
