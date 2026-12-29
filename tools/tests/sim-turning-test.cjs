// TURNING: the turn rate, the propulsion window, the half-angle a swing waits on, a trigger's own
// turns, and how the body comes round behind all of them.
//
// What is checked was MEASURED off the real 1.30.4 client (docs/turning.md): the two tables below
// are its own `GetUnitFacing`, frame by frame. Also UnitData `turnRate` / `propWin` /
// `orientInterp`, and Units\MiscData.txt `AttackHalfAngle`.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { turnBody } = require(join(REPO, ".sim-build", "src", "sim", "orient.js"));
const constants = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};
const DT = 1 / 60; // a finer step than a match takes (src/game/simRate.ts); the rule under test must hold at any
const DEG = Math.PI / 180;
const perSecond = (turnRate) => turnRate / 0.03; // radians per 0.03 s frame, no ceiling
const off = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const grid = () => new PathingGrid({ width: 192, height: 192, flags: new Uint8Array(192 * 192) }, [0, 0]);
/** The type table, cut to what a turn reads off it: a ship's window is 15°, a mortar's 30°. */
const TYPES = { hfoo: 60, hmtm: 60, hmtt: 30, hbsh: 15 };
const reg = { get: (id) => (id in TYPES ? { id, propWin: TYPES[id], speed: 270, abilities: [], classification: [] } : undefined), all: () => [] };
const world = () => new SimWorld(grid(), 1, undefined, undefined, reg);
function add(w, id, over = {}) {
  return w.add({
    id, owner: 0, team: 0, typeId: "hfoo", x: 3008, y: 3008, facing: 0,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: 16, scale: 1,
    armor: 0, armorType: "medium", defUp: 0, sightDay: 1400, sightNight: 800,
    flying: false, mechanical: true, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
    upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
    weapons: [], oldWeapons: [], ...over,
  });
}
/** Send a unit at `deg` off its facing; when does it take its first step, and facing how far off? */
function setOff(over, deg, before) {
  const w = world();
  const u = add(w, 1, over);
  before?.(w, u);
  const to = deg * DEG;
  w.issueMove(1, u.x + Math.cos(to) * 1200, u.y + Math.sin(to) * 1200);
  const [x0, y0] = [u.x, u.y];
  for (let i = 1; i <= 600; i++) {
    w.tick(DT); // …and what is left of the step it comes inside the window in is walked
    if (Math.hypot(u.x - x0, u.y - y0) > 1) return { t: i * DT, angle: off(u.facing, Math.atan2(u.y - y0, u.x - x0)) / DEG, u, w };
  }
  return { t: Infinity, angle: NaN, u, w };
}

console.log("the propulsion window is the TYPE's, and every walk waits on it");
for (const [type, deg] of [["hfoo", 60], ["hmtt", 30], ["hbsh", 15]]) {
  const r = setOff({ typeId: type }, 180);
  const want = ((180 - deg) * DEG) / perSecond(0.6);
  check(`${type}: told to go straight back, it turns on the spot to ${deg}°`, Math.abs(r.t - want) < 3 * DT && r.angle <= deg + 1, `set off at ${r.t.toFixed(2)} s (${want.toFixed(2)}), ${r.angle.toFixed(0)}° off`);
}
check("inside the window it sets off at once, turning as it goes", setOff({}, 50).t <= 3 * DT);
check("a slow turner waits longer: a battleship's 0.1", Math.abs(setOff({ typeId: "hbsh", turnRate: 0.1 }, 180).t - (165 * DEG) / perSecond(0.1)) < 3 * DT);
check("a script's window outranks the type's", setOff({}, 180, (w) => w.setPropWindow(1, Math.PI)).t <= 3 * DT);
{
  const r = setOff({ turnRate: 0.01 }, 180); // 19.1°/s: over six seconds coming round
  check("a unit still coming round is not taken for stuck: the order holds", r.u.order === "move" && Math.abs(r.t - (120 * DEG) / (0.01 / 0.03)) < 0.1, `${r.t.toFixed(2)} s`);
}
{
  const w = world();
  const u = add(w, 1);
  w.issueMove(1, 4000, 3008);
  for (let i = 0; i < 60; i++) w.tick(DT);
  let stood = 0;
  const path = [];
  w.issueMove(1, u.x + 600, u.y + 600); // 45° off
  for (let i = 0; i < 60; i++) { const x = u.x, y = u.y; w.tick(DT); if (Math.hypot(u.x - x, u.y - y) < 1) stood++; path.push([u.x, u.y]); }
  check("a corner inside the window is walked without breaking stride", stood <= 1, `${stood} steps standing`);
}

console.log("\nthe turn rate");
{
  const turn = (rate) => { const w = world(); const u = add(w, 1, { turnRate: rate }); w.issueMove(1, u.x - 1200, u.y); let i = 0; while (off(u.facing, Math.PI) > 1e-6 && i < 6000) { w.tick(DT); i++; } return i * DT; };
  check("radians per 0.03 s, with no ceiling", [0.05, 0.1, 0.3, 0.6].every((r) => Math.abs(turn(r) - Math.PI / perSecond(r)) < 3 * DT), [0.05, 0.1, 0.3, 0.6].map((r) => turn(r).toFixed(2)).join(" "));
  const z = setOff({ turnRate: 0 }, 180);
  check("a walker that states 0 barely turns, and never sets off behind it", z.t === Infinity && off(z.u.facing, 0) > 15 * DEG && off(z.u.facing, 0) < 40 * DEG, `${(off(z.u.facing, 0) / DEG).toFixed(0)}° in 10 s`);
  const w = world();
  const tower = add(w, 2, { speed: 0, turnRate: 0, isBuilding: true });
  tower.desiredFacing = 1;
  w.tick(DT);
  check("a structure with none never turns", tower.facing === 0);
}

console.log("\nAttackHalfAngle");
{
  const w = world();
  const u = add(w, 1);
  u.desiredFacing = 0;
  const faces = (angle) => { u.facing = angle; return w.facesTarget(u); };
  check("a swing goes off within the game's 0.5 rad, and not outside it", faces(0.49) && !faces(0.51));
  constants.setMapMiscOverlay(new Map([["attackhalfangle", "1"]]));
  check("a map that restates it is obeyed", faces(0.9));
  constants.setMapMiscOverlay(null);
}

console.log("\nthe body comes round along its orientInterp curve");
// Degrees after 1, 2, 5, 10, 15, 20, 30 and 40 frames of a turn from 0 to 170, the real client's.
const HALF_TURN = {
  0: [4.011, 12.032, 46.41, 103.705, 161.001, 169.924, 170, 170],
  1: [1.719, 5.157, 21.772, 50.42, 79.068, 107.716, 164.917, 170],
  2: [0.859, 2.578, 12.892, 47.269, 103.132, 167.441, 169.937, 170],
  3: [0.286, 0.859, 4.297, 15.756, 34.377, 60.161, 116.809, 156.146],
  4: [2.292, 6.875, 30.94, 73.912, 116.344, 147.236, 167.791, 169.19],
  5: [2.865, 8.594, 37.815, 89.381, 135.744, 161.601, 168.628, 169.38],
  6: [5.73, 17.189, 68.755, 152.488, 168.877, 169.609, 169.888, 170.0],
  7: [0.172, 0.516, 2.578, 9.454, 20.626, 36.096, 78.667, 122.891],
  8: [0.057, 0.172, 0.859, 3.151, 6.875, 12.032, 26.643, 46.982],
};
// …and after 7, 10, 14, 17, 21, 28 and 40 frames of one turned round as it goes: 7 frames toward
// 170, 7 toward -60, 7 toward 100, then 130.
const REVERSALS = {
  0: [69.328, 79.641, 43.545, 33.232, 69.328, 129.58, 130.0],
  1: [33.232, 40.107, 25.783, 18.908, 33.232, 73.339, 129.757],
  2: [24.064, 36.956, 42.112, 47.269, 66.177, 126.882, 130.0],
  3: [8.021, 12.319, 14.037, 15.756, 22.059, 44.118, 101.271],
  4: [48.128, 60.161, 44.118, 35.523, 54.861, 104.495, 128.17],
  5: [58.442, 72.193, 50.42, 38.388, 60.438, 113.97, 128.639],
  6: [103.132, 131.78, 200.535, 217.724, 166.158, 130.961, 130.143],
  7: [4.813, 7.391, 8.422, 9.454, 13.235, 26.471, 68.755],
  8: [1.604, 2.464, 2.807, 3.151, 4.412, 8.824, 22.918],
};
for (let mode = 0; mode <= 8; mode++) {
  const follow = (at, target) => {
    const b = { facing: 0, bodyFacing: 0, bodyTurn: 0 };
    const seen = [];
    for (let i = 1; i <= at[at.length - 1]; i++) {
      b.facing = target(i) * DEG;
      turnBody(b, mode);
      if (at.includes(i)) seen.push(b.bodyFacing);
    }
    return seen;
  };
  const worst = (seen, want) => Math.max(...seen.map((f, i) => off(f, want[i] * DEG) / DEG));
  const turn = worst(follow([1, 2, 5, 10, 15, 20, 30, 40], () => 170), HALF_TURN[mode]);
  const back = worst(follow([7, 10, 14, 17, 21, 28, 40], (i) => (i <= 7 ? 170 : i <= 14 ? -60 : i <= 21 ? 100 : 130)), REVERSALS[mode]);
  check(`mode ${mode}: as the client turned it, and turned it back`, turn < 0.002 && back < 0.002, `off by ${turn.toFixed(4)}° and ${back.toFixed(4)}°`);
}
{
  const w = world();
  const u = add(w, 1);
  w.issueMove(1, u.x - 1200, u.y);
  for (let i = 0; i < 9; i++) w.tick(DT);
  check("…and is only a picture: the unit walks while its body is still turning", u.x < 3008 - 5 && off(u.bodyFacing, Math.PI) > 90 * DEG);
  check("GetUnitFacing answers the body", w.getUnitFacing(1) === u.bodyFacing);
  for (let i = 0; i < 60; i++) w.tick(DT);
  check("…which gets there", off(u.bodyFacing, u.facing) < 1e-9 && w.drawnFacing(1) === u.bodyFacing);
}

console.log("\na trigger's turn");
{
  const timed = (over, ...args) => { const w = world(); const u = add(w, 1, over); w.setUnitFacing(1, Math.PI, ...args); let i = 0; while (off(u.bodyFacing, Math.PI) > 1e-3 && i < 2000) { w.tick(DT); i++; } return i * DT; };
  check("SetUnitFacing turns the body, it does not snap it", timed({}, false) > 0.5 && timed({}, false) < 0.75, `${timed({}, false).toFixed(2)} s for 180°`);
  check("…whatever the unit's own rate", timed({ turnRate: 0.01 }, false) === timed({}, false));
  check("BlzSetUnitFacingEx snaps", timed({}, true) === 0);
  check("SetUnitFacingTimed takes its duration, and the body a moment to settle", timed({}, false, 2) > 2 && timed({}, false, 2) < 2.3, `${timed({}, false, 2).toFixed(2)} s`);
  check("…but never outruns the body", timed({}, false, 0.1) >= timed({}, false));
  {
    // Azeroth Grand Prix's steering: three degrees on from GetUnitFacing, every 0.05 s.
    const w = world();
    const cart = add(w, 1, { typeId: "hmtt", turnRate: 0.4 });
    for (let i = 0; i < 720; i++) {
      if (i % 3 === 0) w.setUnitFacing(1, w.getUnitFacing(1) + 3 * DEG, false, 0.05);
      w.tick(DT);
    }
    const rate = cart.bodyFacing / DEG / (720 * DT);
    check("a cart steered 3° a tick comes round at the client's 48.9° a second", Math.abs(rate - 48.9) < 0.5, rate.toFixed(1));
  }
  const w = world();
  const u = add(w, 1);
  w.issueMove(1, u.x + 1200, u.y);
  for (let i = 0; i < 20; i++) w.tick(DT);
  w.setUnitFacing(1, Math.PI, false);
  for (let i = 0; i < 20; i++) w.tick(DT);
  check("on a unit that is walking it has no effect", off(u.facing, 0) < 1e-6);
  // The trigger's speed ends with the trigger's turn: the unit's next one is its own.
  const v = add(w, 2, { x: 1008, y: 1008, turnRate: 0.05 });
  w.setUnitFacing(2, Math.PI, false, 5);
  w.tick(DT);
  v.desiredFacing = 1;
  const was = v.facing;
  w.tick(DT);
  check("a new heading is turned to at the unit's own rate again", Math.abs(off(v.facing, was) - perSecond(0.05) * DT) < 1e-6);
}

if (failures) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall turning checks passed");
