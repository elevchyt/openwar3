// AN ORDER AT A UNIT GOES THE SHORT WAY. A Demon Hunter told to hit a Furbolg with an ally and a few
// trees beside it walked 600 units round the far side for a target 200 away, past open ground it could
// have struck from: the melee slot picker knew a dozen fixed compass points, and every near one clipped
// something. Casting, giving an item, following and shooting had the same detour from another cause (a
// walk AT a body ends on the free cell nearest its MIDDLE, easily the far one).
//
// Each scene is a target with random trees and standing bodies round it, and the walk that came out is
// compared with the cheapest there is, a Dijkstra over the same ground. No game data is read.
//
// Run: node tools/run-tests.mjs sim approach-straight
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = B("sim", "world.js");
const { PathingGrid } = B("sim", "pathing.js");

const W = 128;
const CELL = 32;
/** What counts as a detour: three cells more than the cheapest walk. */
const SLACK = 96;
const SCENES = 120;

let failed = 0;
function check(what, ok, more) {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok && more) console.log(`        ${more}`);
}

let seed = 1;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

const weapon = (range) => ({
  enabled: true, slot: 0, targets: ["ground", "air", "structure"], splashTargets: [], acquire: 600,
  range, baseRange: range, rangeBuffer: 250, minRange: 0, dice: 1, baseDice: 1, sides: 6, damage: 12, baseDamage: 12,
  cooldown: 1.35, baseCooldown: 1.35, damagePoint: 0.5, baseDamagePoint: 0.5, backswing: 0.5, baseBackswing: 0.5,
  attackType: "normal", weaponType: range > 200 ? "missile" : "normal", ranged: range > 200,
  missileArt: "", missileSpeed: 900, missileArc: 0, targetCount: 1, baseTargetCount: 1,
  areaFull: 0, areaHalf: 0, areaQuarter: 0, areaHalfFactor: 0, areaQuarterFactor: 0,
  spillDist: 0, spillRadius: 0, baseSpillDist: 0, baseSpillRadius: 0, damageLoss: 0,
});

let nextId = 1;
function spawn(w, x, y, owner, over = {}) {
  return w.add({
    id: nextId++, owner, team: owner, x, y, facing: 0, speed: 300, turnRate: 0.6, radius: 32,
    flying: false, flyHeight: 0, sightDay: 3000, sightNight: 3000, hp: 5e5, maxHp: 1e6, mana: 0, maxMana: 0,
    armor: 0, armorType: "small", weapons: [], castPoint: 0.3, castBackswing: 0.5, targetedAs: "ground",
    moveType: "foot", worker: null, depotGold: false, depotLumber: false, race: "human", typeId: "test", ...over,
  }, null, { abilities: [], level: 1, isPeon: false });
}

/** The cheapest walk, in world units, from where `u` stands to a cell whose centre passes `ok`. */
function cheapest(w, u, ok) {
  const s = w.grid.footprintAnchor(u.x, u.y, u.footprint);
  const taken = w.clearanceBlocker(u, s);
  const open = (x, y) => x >= 0 && y >= 0 && x < W && y < W && w.grid.walkable(x, y, "ground") && !taken(x, y);
  const best = new Map([[s[1] * W + s[0], 0]]);
  const q = [[0, s[0], s[1]]];
  while (q.length) {
    let m = 0;
    for (let i = 1; i < q.length; i++) if (q[i][0] < q[m][0]) m = i;
    const [g, x, y] = q.splice(m, 1)[0];
    if (g > best.get(y * W + x)) continue;
    if (ok(...w.grid.footprintCenter(x, y, u.footprint))) return g * CELL;
    if (g > 60) return Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if ((!dx && !dy) || !open(x + dx, y + dy)) continue;
        if (dx && dy && (!open(x + dx, y) || !open(x, y + dy))) continue;
        const ng = g + (dx && dy ? Math.SQRT2 : 1);
        const k = (y + dy) * W + x + dx;
        if (ng < (best.get(k) ?? Infinity) - 1e-9) { best.set(k, ng); q.push([ng, x + dx, y + dy]); }
      }
    }
  }
  return Infinity;
}

const gap = (u, t) => Math.hypot(u.x - t.x, u.y - t.y) - u.radius - t.radius;
const pouch = (it) => [it, null, null, null, null, null];
const ORDERS = {
  "a melee attack": { range: 100, near: 400, go: (w, u, t) => w.issueOrder(u.id, { kind: "attack", targetId: t.id, force: false }), done: (u) => u.inCombat },
  "an attack-move": { range: 100, near: 400, go: (w, u, t) => w.issueOrder(u.id, { kind: "attackmove", x: t.x, y: t.y }), done: (u) => u.inCombat },
  "a ranged attack": { range: 400, near: 600, go: (w, u, t) => w.issueOrder(u.id, { kind: "attack", targetId: t.id, force: false }), done: (u) => u.inCombat },
  "a follow": { range: 300, near: 700, friend: true, go: (w, u, t) => w.issueOrder(u.id, { kind: "follow", targetId: t.id }), done: (u, t) => !u.moving && gap(u, t) <= 300 },
  "giving an item": {
    range: 150, near: 400, friend: true,
    go: (w, u, t) => {
      u.inventory = pouch({ id: 9999, itemId: "stwp", charges: 1, cooldownLeft: 0 });
      t.inventory = pouch(null);
      return w.issueGiveItem(u.id, 0, t.id);
    },
    done: (u, t) => t.inventory.some(Boolean),
  },
};

for (const [name, k] of Object.entries(ORDERS)) {
  seed = 7;
  let ran = 0;
  let stuck = 0;
  const long = [];
  for (let c = 0; c < SCENES; c++) {
    nextId = 1;
    const flags = new Uint8Array(W * W);
    const tx = 2048 + rnd() * CELL;
    const ty = 2048 + rnd() * CELL;
    const from = rnd() * Math.PI * 2;
    const off = k.near + rnd() * 300;
    for (let i = Math.floor(rnd() * 6); i > 0; i--) { // trees: two cells by two
      const a = rnd() * Math.PI * 2;
      const r = 130 + rnd() * 160;
      const cx = Math.floor((tx + Math.cos(a) * r) / CELL);
      const cy = Math.floor((ty + Math.sin(a) * r) / CELL);
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) flags[(cy + y) * W + cx + x] |= 2;
    }
    const w = new SimWorld(new PathingGrid({ width: W, height: W, flags }, [0, 0]), 1);
    const t = spawn(w, tx, ty, k.friend ? 0 : 1);
    const bodies = [];
    for (let i = Math.floor(rnd() * 5); i > 0; i--) { // allies planted on the side it comes from
      const a = from + (rnd() - 0.5) * 2.5;
      const r = (k.near > 400 ? 250 : 130) + rnd() * 120;
      const at = [tx + Math.cos(a) * r, ty + Math.sin(a) * r];
      if (bodies.some((b) => Math.hypot(b[0] - at[0], b[1] - at[1]) < 80)) continue;
      bodies.push(at);
      spawn(w, at[0], at[1], 0, { speed: 0 });
    }
    const armed = name.includes("attack") ? [weapon(k.range)] : [];
    const u = spawn(w, tx + Math.cos(from) * off, ty + Math.sin(from) * off, 0, { weapons: armed });
    w.tick(0.05);
    w.tick(0.05);
    const least = cheapest(w, u, (x, y) => Math.hypot(x - t.x, y - t.y) - u.radius - t.radius <= k.range);
    if (!Number.isFinite(least) || least === 0) continue;
    ran++;
    k.go(w, u, t);
    let walked = 0;
    let done = false;
    for (let i = 0; i < 300 && !done; i++) {
      const [x, y] = [u.x, u.y];
      w.tick(0.05);
      walked += Math.hypot(u.x - x, u.y - y);
      done = !!k.done(u, t);
    }
    if (!done) stuck++;
    else if (walked > least + SLACK) long.push(`#${c} walked ${walked.toFixed(0)}, could have been ${least.toFixed(0)}`);
  }
  check(`${name} takes the short way (${ran} scenes)`, ran > SCENES / 2 && long.length <= 1, `${ran} scenes, ${long.length} long: ${long.slice(0, 4).join("; ")}`);
  check(`…and always gets there`, stuck === 0, `${stuck} never did`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall approach checks passed");
process.exit(failed ? 1 : 0);
