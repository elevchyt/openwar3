// A PHONE'S STEP IN SLICES (SimWorld.beginSlicedTick, render/mobilePerf.ts): the same step `tick`
// takes, whatever the size of the slices; a save of it between two steps loads into the same world
// and carries none of the slicing's own scratch; and who counts as dormant.
//
// Run: pnpm sim:test

const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");
const { Authority } = B("game", "authority.js");
const { stateHash } = B("game", "replayHash.js");
const { encodeGraph, decodeGraph, newEncodeStats } = B("game", "save", "graph.js");
const { registerSaveClasses } = B("game", "save", "classes.js");

registerSaveClasses();

let failures = 0;
const check = (label, cond, detail) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) {
    failures++;
    if (detail !== undefined) console.log(`        ${detail}`);
  }
};

const SIM_DT = 1 / 20; // a phone's (SIM_HZ_MOBILE)
const STEPS = 900;

const WEAPON = () => ({
  enabled: true, targets: ["ground", "air", "structure"], ranged: false,
  damage: 12, baseDamage: 12, dice: 1, baseDice: 1, sides: 6,
  cooldown: 1.2, baseCooldown: 1.2, range: 90, baseRange: 90, rangeBuffer: 250,
  damagePoint: 0.4, baseDamagePoint: 0.4, backswing: 0.3, baseBackswing: 0.3,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
  acquire: 500, attackType: "normal", missileArt: "", missileSpeed: 0,
  launchX: 0, launchY: 0, launchZ: 0, impactZ: 0,
});

function grid() {
  const W = 64, H = 64;
  return new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
}

function addUnit(w, id, owner, x, y) {
  const weapons = [WEAPON()];
  w.add({
    id, owner, team: owner, typeId: "hfoo", x, y, facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0.25,
    speed: 270, turnRate: 6, radius: 16, scale: 1,
    armor: 2, armorType: "medium", defUp: 0,
    sightDay: 3000, sightNight: 3000,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Footman",
    worker: null, depotGold: false, depotLumber: false,
    castPoint: 0, castBackswing: 0,
    weapons, oldWeapons: weapons,
  });
}

/** A world as a match builds it. `empty` is the one a load writes into: the same construction,
 *  nothing in it. */
function world(seed, empty = false) {
  const w = new SimWorld(grid(), seed);
  if (!empty) {
    for (let i = 0; i < 6; i++) {
      addUnit(w, 1 + i, 0, -600, -250 + i * 100);
      addUnit(w, 11 + i, 1, 600, -250 + i * 100);
    }
    w.initStash(0, 500, 150);
    w.initStash(1, 500, 150);
  }
  const stub = { get: () => undefined };
  return { w, auth: new Authority(w, stub, stub, stub, stub) };
}

function stream(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The orders of step `s`: a pure function of the step, so two worlds can be handed the same. */
function ordersAt(s, w) {
  const rnd = stream(s * 7919);
  const out = [];
  if (rnd() > 0.08) return out;
  const ids = [...w.units.keys()].sort((a, b) => a - b);
  for (let i = 0; i < 2 && ids.length; i++) {
    const unitId = ids[Math.floor(rnd() * ids.length)];
    const owner = w.units.get(unitId).owner;
    const foes = ids.filter((id) => w.units.get(id).owner !== owner);
    const x = Math.round((rnd() - 0.5) * 1400), y = Math.round((rnd() - 0.5) * 1000);
    const roll = rnd();
    const order = roll < 0.5 && foes.length ? { kind: "attack", targetId: foes[Math.floor(rnd() * foes.length)] }
      : roll < 0.7 ? { kind: "attackmove", x, y } : roll < 0.9 ? { kind: "move", x, y } : { kind: "hold" };
    out.push([owner, { c: "order", unitId, order, queued: false }]);
  }
  return out;
}

function step(m, s) {
  for (const [p, cmd] of ordersAt(s, m.w)) m.auth.execute(p, cmd);
  m.w.tick(SIM_DT);
}

/** The same step, `count` units at a time, at a phone's dormant stride or (1) at none. */
function sliced(m, s, count, stride) {
  for (const [p, cmd] of ordersAt(s, m.w)) m.auth.execute(p, cmd);
  m.w.dormantStride = stride;
  m.w.beginSlicedTick(SIM_DT);
  while (!m.w.tickUnitSlice(SIM_DT, count));
  m.w.tickEnd(SIM_DT);
}
const hash = (m) => stateHash(m.w);

for (const count of [1, 5, 64]) {
  const whole = world(7), parts = world(7);
  let parted = -1;
  for (let s = 0; s < STEPS && parted < 0; s++) {
    step(whole, s);
    sliced(parts, s, count, 1);
    if (hash(whole) !== hash(parts)) parted = s;
  }
  check(`in slices of ${count}, the step is tick's own`, parted < 0, `parted at step ${parted}`);
}

{
  const a = world(7);
  let s = 0;
  for (; s < 200; s++) sliced(a, s, 5, 4);
  a.w.settleForSave();
  const stats = newEncodeStats();
  const json = JSON.stringify(encodeGraph({ sim: a.w, auth: a.auth }, {}, stats));
  const held = ["sliceUnits", "sliceDoneObj", "scanGrid", "scanIndex", "ownerCells", "nearHostile", "stepMul"]
    .filter((k) => !json.includes(`"${k}",{"w":2}`) && !json.includes(`"${k}":{"w":2}`)); // { w: 2 }: "the loaded world keeps its own" (graph.ts)
  check("a save carries none of the slicing's scratch", held.length === 0, held.join(", "));
  check("…and no class the codec does not know", stats.unregistered.size === 0, [...stats.unregistered].join(", "));
  const b = world(7, true);
  decodeGraph(JSON.parse(json), { sim: b.w, auth: b.auth }, {}, { lost: [], missingExternals: [] });
  let parted = -1;
  for (; s < STEPS && parted < 0; s++) {
    sliced(a, s, 5, 4);
    sliced(b, s, 5, 4);
    if (hash(a) !== hash(b)) parted = s;
  }
  check("…and both play on as one match", parted < 0, `parted at step ${parted}`);
}

{
  // Every neutral is owner -1: a critter, a creep, and a Footman 600 away from both.
  const { w } = world(7, true);
  addUnit(w, 1, -1, 0, 0);
  addUnit(w, 2, -1, 20, 0);
  addUnit(w, 3, 0, 600, 0);
  w.units.get(1).neutralPassive = true;
  w.dormantStride = 4;
  w.beginSlicedTick(SIM_DT);
  const asleep = [1, 2, 3].filter((id) => w.dormant(w.units.get(id)));
  check("a critter is dormant; the creep beside it and the Footman in its reach are not", asleep.join() === "1", `dormant: ${asleep}`);
}

{
  // A unit ASLEEP between its turns still answers an order on the next step: the shortcut that
  // skips a sleeping unit's neighbourhood scan must not skip its own state too (a phone's stride
  // is 8 steps, 0.35 s of an order going unanswered).
  const m = world(7, true);
  addUnit(m.w, 1, 0, 0, 0);
  const quiet = () => {
    m.w.dormantStride = 8;
    m.w.beginSlicedTick(SIM_DT);
    while (!m.w.tickUnitSlice(SIM_DT, 64));
    m.w.tickEnd(SIM_DT);
  };
  for (let i = 0; i < 3; i++) quiet(); // asleep, owed time, its turn still steps away
  const asleep = m.w.dormantOwed[1] > 0;
  m.auth.execute(0, { c: "order", unitId: 1, order: { kind: "move", x: 800, y: 0 }, queued: false });
  quiet();
  // Its turn (tickUnit: swings, casts, acquisition, the order itself) is taken, and the time it
  // was owed paid out — not left owing until the step its stride comes round on.
  check("a sleeping unit given an order takes its turn on the next step", asleep && !m.w.dormantOwed[1], `owed ${m.w.dormantOwed[1]}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll sliced step checks passed.");
process.exit(failures ? 1 : 0);
