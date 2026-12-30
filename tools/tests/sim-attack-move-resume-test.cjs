// Attack-move's RESUME (sim/world.ts AttackMoveResume): a unit with nothing in reach planning
// the rest of the way to where the order pointed. Two rules of OURS keep an army behind a
// fight's front from flooding the map for a road that is not there — a short first plan for a
// unit in a fight (or standing behind one), and a wait that grows between plans that came back
// short from the same spot. This holds what they must not cost: the army still gets where it
// was sent the moment the way opens, still goes round a forest, and still fights.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = join(REPO, ".sim-build", "src", "sim");
const { SimWorld, AttackMoveResume } = require(join(B, "world.js"));
const { PathingGrid, PathingFlag } = require(join(B, "pathing.js"));
const { pathExpansionsSpent } = require(join(B, "pathfind.js"));

let failed = 0;
const check = (what, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? "  (" + detail + ")" : ""}`); };
const DT = 1 / 20;
const WEAPON = () => ({
  enabled: true, targets: ["ground", "air", "structure"], acquire: 600, range: 90, baseRange: 90, rangeBuffer: 250,
  dice: 1, baseDice: 1, sides: 6, base: 12, damage: 12, baseDamage: 12, cooldown: 1.35, baseCooldown: 1.35,
  rangeMotionBuffer: 250, damagePoint: 0.5, baseDamagePoint: 0.5, backswing: 0.5, baseBackswing: 0.5,
  baseSpillDist: 0, baseSpillRadius: 0, attackType: "normal", ranged: false,
  projectile: "", projectileSpeed: 900, areaFull: 0, areaMid: 0, areaSmall: 0,
  factorMid: 0, factorSmall: 0, dieUp: 0, launchX: 0, launchY: 0, launchZ: 0,
  spillDist: 0, spillRadius: 0, damageLoss: 0,
});
let nextId = 1;
function spawn(w, owner, x, y) {
  const weapon = WEAPON();
  return w.add({
    id: nextId++, owner, team: owner, typeId: "hfoo", x, y, facing: 0,
    hp: 420, maxHp: 420, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 0.6, radius: 31, scale: 1, armor: 2, armorType: "large", defUp: 0,
    weapon, weapons: [weapon], oldWeapons: [weapon],
    sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800,
    castPoint: 0, castBackswing: 0, flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot",
    collisionSize: 31, canFlee: true, targetedAs: "ground", deathTime: 2, name: "footman",
    worker: null, depotGold: false, depotLumber: false,
  });
}
const W = 256, H = 256, CELL = 32;
function world(paint) {
  const flags = new Uint8Array(W * H);
  paint?.((x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) flags[y * W + x] = PathingFlag.Unwalkable; });
  return new SimWorld(new PathingGrid({ width: W, height: H, flags }, [0, 0]), 7);
}
/** Count every A* cell the world's plans spend. */
function meter(w) {
  const m = { spent: 0, plans: 0 };
  const pathTo = w.pathTo;
  w.pathTo = function (u, ...rest) { const r = pathTo.call(this, u, ...rest); if (!u.flying) { m.plans++; m.spent += pathExpansionsSpent(); } return r; };
  return m;
}
const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
const rules = (on) => { AttackMoveResume.capped = on; AttackMoveResume.backoff = on; };

// ---- a column behind a wall of its own standing bodies ---------------------------------------
// A wall across the map with one gap eight cells wide, a rank of our own units standing in the
// gap on Hold, and a column on the near side told to attack-move through it. Nothing can pass
// until the rank moves, and the near half of the map is there to be flooded meanwhile.
function corridor(on) {
  rules(on); nextId = 1;
  const w = world((wall) => { for (let x = 119; x < 124; x++) for (let y = 0; y < H; y++) if (y < 124 || y >= 132) wall(x, y); });
  const m = meter(w);
  const rank = []; for (let i = 0; i < 4; i++) for (const x of [120, 122]) rank.push(spawn(w, 0, x * CELL, (125 + i * 2) * CELL));
  for (const u of rank) w.issueHold?.(u.id) ?? w.issueHoldPosition?.(u.id);
  run(w, 1);
  const col = []; for (let i = 0; i < 24; i++) col.push(spawn(w, 0, (40 + (i >> 2) * 3) * CELL, (125 + (i & 3) * 2) * CELL));
  const dest = [220 * CELL, 128 * CELL];
  for (const u of col) w.issueAttackMove(u.id, dest[0], dest[1]);
  run(w, 30);
  const held = { ...m };
  const stillOrdered = col.filter((u) => u.order === "attackmove").length;
  for (const u of rank) w.issueMove(u.id, 240 * CELL, 128 * CELL); // the rank walks off
  let arrivedAt = -1;
  for (let t = 0; t < 60 && arrivedAt < 0; t += 1) { run(w, 1); if (col.every((u) => Math.hypot(u.x - dest[0], u.y - dest[1]) < 500)) arrivedAt = t + 1; }
  return { held, stillOrdered, arrivedAt };
}
{
  const off = corridor(false), on = corridor(true);
  check("held behind its own rank, the column keeps its order", on.stillOrdered === 24, `${on.stillOrdered}/24`);
  check("…and plans at least a quarter less than it did", on.held.spent <= off.held.spent * 0.75, `${on.held.spent} cells against ${off.held.spent}`);
  check("the rank steps aside and the column arrives", on.arrivedAt > 0, `after ${on.arrivedAt} s; ${off.arrivedAt} s without the rules`);
  check("…no more than a few seconds later than it did", on.arrivedAt > 0 && on.arrivedAt <= off.arrivedAt + 4);
}

// ---- a forest in the way, straight out of a fight ---------------------------------------------
// The short plan cannot see round 3,800 units of trees. It may still escalate, so the unit goes
// round all the same.
{
  rules(true); nextId = 1;
  const w = world((wall) => { for (let y = 0; y < 150; y++) for (let x = 120; x < 126; x++) wall(x, y); });
  const u = spawn(w, 0, 40 * CELL, 30 * CELL);
  u.amFoughtAt = w.elapsed; // it has just let a target go
  w.issueAttackMove(u.id, 210 * CELL, 30 * CELL);
  run(w, 75);
  check("fresh from a fight, an attack-move still goes round a forest", Math.hypot(u.x - 210 * CELL, u.y - 30 * CELL) < 200, `ended ${Math.round(u.x / CELL)},${Math.round(u.y / CELL)}`);
}

// ---- the fight itself -------------------------------------------------------------------------
// Two armies attack-moved through each other on open ground: what the rules save must not come
// out of the fighting.
function brawl(on) {
  rules(on); nextId = 1;
  const w = world(); const m = meter(w);
  const all = [];
  for (const owner of [0, 1]) for (let i = 0; i < 120; i++) all.push(spawn(w, owner, (owner ? 150 : 106) * CELL + (i % 8) * 70 * (owner ? 1 : -1), (100 + (i >> 3) * 2.4) * CELL));
  for (const u of all) w.issueAttackMove(u.id, (u.owner ? 60 : 196) * CELL, 128 * CELL);
  run(w, 45);
  let lost = 0; for (const u of all) lost += 420 - Math.max(0, w.units.get(u.id)?.hp ?? 0);
  return { lost, spent: m.spent };
}
{
  const off = brawl(false), on = brawl(true);
  check("a 240-unit brawl does as much damage with the rules as without", on.lost >= off.lost * 0.9, `${Math.round(on.lost)} against ${Math.round(off.lost)}`);
  check("…for no more planning", on.spent <= off.spent * 1.05, `${on.spent} cells against ${off.spent}`);
}
rules(true);
console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
