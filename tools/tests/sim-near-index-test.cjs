// The target searches' index (src/sim/nearUnits.ts, issue #499) against the walk of the whole
// world it stands in for.
//
// The index only names CANDIDATES, in the world's order; each search then runs its own loop over
// them. So two things are tested. The index itself: whatever is moved, resized, added or removed,
// its candidates hold every body in reach and come in order. And the searches: real fights with
// `TargetScan.verify` on, where every search is asked both ways and throws on a different
// answer, and where the end of every units pass checks that every unit is filed where it stands
// — then the same fights with the index on and off, which must end in the same state.
//
// `--bench` prints what the searches cost each way; not a pass/fail number.
//
// Run: pnpm test sim-near-index
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = join(REPO, ".sim-build", "src", "sim");
const { PathingGrid, PathingFlag } = require(join(B, "pathing.js"));
const { NearIndex, TargetScan } = require(join(B, "nearUnits.js"));
const { SimWorld } = require(join(B, "world.js"));

let failures = 0;
const check = (label, cond) => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}`);
  if (!cond) failures++;
};
let seed = 20261231;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);

// --- the index alone --------------------------------------------------------------------------
function indexFuzz() {
  let questions = 0, missed = 0, disorder = 0, handed = 0, inReach = 0;
  for (let round = 0; round < 40; round++) {
    const span = 800 + rnd() * 9000;
    let list = [];
    for (let i = 0; i < 20 + Math.floor(rnd() * 300); i++) list.push({ id: i * 3 + 1, x: (rnd() - 0.5) * span, y: (rnd() - 0.5) * span, radius: rnd() < 0.1 ? 60 + rnd() * 200 : 8 + rnd() * 40 });
    const index = new NearIndex();
    index.file(list);
    for (let q = 0; q < 200; q++) {
      // What a units pass does between two searches: bodies walk, jump, change size, come and go.
      for (let m = Math.floor(rnd() * 6); m > 0; m--) {
        const u = list[Math.floor(rnd() * list.length)];
        const r = rnd();
        if (r < 0.6) { u.x += (rnd() - 0.5) * 60; u.y += (rnd() - 0.5) * 60; }
        else if (r < 0.85) { u.x = (rnd() - 0.5) * span; u.y = (rnd() - 0.5) * span; }
        else u.radius = 8 + rnd() * 300;
        index.moved(u);
      }
      if (rnd() < 0.05) {
        // …and the set changes, which is a new list (SimWorld.unitsInOrder) and a new filing.
        list = list.filter(() => rnd() < 0.95);
        list.push({ id: 100000 + round * 1000 + q, x: (rnd() - 0.5) * span, y: (rnd() - 0.5) * span, radius: 20 });
        index.file(list);
      }
      const u = list[Math.floor(rnd() * list.length)];
      const range = rnd() < 0.05 ? -50 : rnd() * 1200;
      const got = index.near(u, range);
      questions++;
      const place = new Map(list.map((b, i) => [b, i]));
      for (let i = 1; i < got.length; i++) if (place.get(got[i - 1]) >= place.get(got[i])) disorder++;
      const had = new Set(got);
      for (const t of list) {
        if (Math.hypot(t.x - u.x, t.y - u.y) - u.radius - t.radius <= range) {
          inReach++;
          if (!had.has(t)) missed++;
        }
      }
      handed += got.length;
      index.done(got);
    }
  }
  return { questions, missed, disorder, handed, inReach };
}

// --- the searches, in a real world ------------------------------------------------------------
const WEAPON = (over = {}) => ({
  enabled: true, targets: ["ground", "air", "structure"], acquire: 600, range: 90, baseRange: 90, rangeBuffer: 250,
  dice: 1, baseDice: 1, sides: 6, base: 12, damage: 12, baseDamage: 12, cooldown: 1.35, baseCooldown: 1.35,
  rangeMotionBuffer: 250, damagePoint: 0.5, baseDamagePoint: 0.5, backswing: 0.5, baseBackswing: 0.5,
  baseSpillDist: 0, baseSpillRadius: 0, attackType: "normal", ranged: false,
  projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0,
  spillDist: 0, spillRadius: 0, damageLoss: 0, ...over,
});
function spawn(w, id, owner, x, y, ranged) {
  const weapon = WEAPON(ranged ? { range: 500, baseRange: 500, ranged: true, attackType: "pierce", damage: 16, baseDamage: 16, projectile: "x" } : {});
  return w.add({
    id, owner, team: owner, typeId: ranged ? "hrif" : "hfoo", x, y, facing: 0,
    hp: ranged ? 505 : 420, maxHp: ranged ? 505 : 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: ranged ? 16 : 31, scale: 1, armor: 2, armorType: ranged ? "medium" : "large", defUp: 0,
    weapon, weapons: [weapon], oldWeapons: [weapon],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0, flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
    collisionSize: ranged ? 16 : 31, canFlee: true, targetedAs: "ground", deathTime: 2, name: ranged ? "rifleman" : "footman",
    worker: null, depotGold: false, depotLumber: false,
  });
}
/**
 * A map with something happening all over it: `camps` pairs of squads, each pair standing in
 * sight of each other and left IDLE (they find each other: acquireOrAssist), half of them told
 * to HOLD (acquireTarget, strike only), and two armies ATTACK-MOVED through the middle of it
 * (attackMoveTarget). Some are moved by hand each second (setUnitPosition, as a script does).
 */
function world(camps, perSquad, seconds, worldSeed, timed) {
  let s = worldSeed >>> 0;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const W = 384, H = 384, size = W * 32;
  const flags = new Uint8Array(W * H);
  for (let k = 0; k < 60; k++) {
    const cx = 24 + Math.floor(r() * (W - 48)), cy = 24 + Math.floor(r() * (H - 48)), rad = 2 + Math.floor(r() * 4);
    for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= rad * rad) flags[y * W + x] = PathingFlag.Unwalkable;
  }
  const g = new PathingGrid({ width: W, height: H, flags }, [0, 0]);
  const w = new SimWorld(g, 1);
  let id = 1;
  const put = (owner, cx, cy, spread, n, order) => {
    for (let made = 0; made < n; ) {
      const x = cx + (r() - 0.5) * spread, y = cy + (r() - 0.5) * spread;
      const [cxl, cyl] = g.worldToCell(x, y);
      if (!g.walkable(cxl, cyl)) continue;
      const u = spawn(w, id++, owner, x, y, made++ % 3 === 2);
      if (order === "hold") w.issueHold(u.id);
      if (order) u.plan = order;
    }
  };
  for (let c = 0; c < camps; c++) {
    const cx = 900 + r() * (size - 1800), cy = 900 + r() * (size - 1800);
    put(0, cx - 350, cy, 400, perSquad, c % 2 ? "hold" : "");
    put(1, cx + 350, cy, 400, perSquad, "");
  }
  put(0, 1200, size / 2, 900, perSquad * 3, "march");
  put(1, size - 1200, size / 2, 900, perSquad * 3, "march");
  for (const u of w.units.values()) if (u.plan === "march") w.issueAttackMove(u.id, u.owner === 0 ? size - 1200 : 1200, size / 2);
  const t0 = process.hrtime.bigint();
  for (let step = 0; step < seconds * 20; step++) {
    if (!timed && step % 20 === 10) {
      // A script's hand: a few units picked up and put down somewhere else, between two steps.
      const live = [...w.units.values()].filter((u) => u.hp > 0);
      for (let k = 0; k < 3 && live.length; k++) {
        const u = live[Math.floor(r() * live.length)];
        w.setUnitPosition(u.id, 600 + r() * (size - 1200), 600 + r() * (size - 1200), true);
      }
    }
    w.tick(1 / 20);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ms, units: w.units.size, state: JSON.stringify([...w.units.values()].map((u) => [u.id, u.x, u.y, u.hp, u.facing, u.order, u.targetId])) };
}

if (process.argv.includes("--bench")) {
  for (const [label, camps, perSquad] of [["520 units in 20 skirmishes over a 384-cell map", 20, 10], ["1000 units in 40 skirmishes", 40, 10], ["480 units in one battle", 0, 80]]) {
    for (const on of [false, true, false, true]) {
      TargetScan.indexed = on;
      console.log(`${on ? "indexed    " : "whole world"}  ${label}, 30 s: ${world(camps, perSquad, 30, 0x51ed, true).ms.toFixed(0)} ms of sim`);
    }
  }
  process.exit(0);
}

const f = indexFuzz();
console.log(`  ${f.questions} questions, ${f.inReach} bodies in reach, ${f.handed} handed over`);
check("the index never leaves out a body that is in reach", f.missed === 0 && f.inReach > 10000);
check("…and hands its candidates over in the world's order", f.disorder === 0);
check("…and they are a small part of the world", f.handed < f.questions * 100);

{
  // The check `TargetScan.verify` makes as a units pass ends: a body moved with no word to the index.
  const list = [{ id: 1, x: 10, y: 10, radius: 16 }, { id: 2, x: 900, y: 10, radius: 16 }];
  const index = new NearIndex();
  index.file(list);
  const clean = index.misfiled();
  list[1].x = 5000;
  check("a unit moved without telling the index is named", clean === null && index.misfiled() === list[1]);
}

TargetScan.indexed = true;
TargetScan.verify = true; // every search both ways, and every unit filed where it stands
let threw = "";
try {
  world(12, 8, 25, 0x51ed, false);
  world(4, 14, 25, 0xbeef, false);
  world(0, 60, 20, 0x77, false);
} catch (e) {
  threw = String(e && e.message);
}
check(`every search in three matches answers as the walk of the whole world does${threw ? ` — ${threw}` : ""}`, threw === "");
TargetScan.verify = false;

for (const [camps, perSquad, s] of [[12, 8, 0x51ed], [0, 60, 0x77]]) {
  TargetScan.indexed = false;
  const whole = world(camps, perSquad, 25, s, false);
  TargetScan.indexed = true;
  const indexed = world(camps, perSquad, 25, s, false);
  check(`a ${whole.units}-unit match ends in the same state both ways (seed ${s.toString(16)})`, whole.state === indexed.state);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\ntarget index: the searches answer as they do over the whole world");
