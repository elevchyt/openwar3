// SURROUNDS and BODY-BLOCKING (issue #458, docs/surrounds.md): a Move aimed at a unit is a FOLLOW that
// stops within FollowRange, spamming it packs the bodies cell against cell, four of them in a +
// hold a hero and four in an X do not, and a body planted in a walker's way HOLDS it, whoever
// owns the two of them.
//
// The numbers asked for here are the ones measured off three surround tutorials (Grubby,
// GoTeRRoR, Inspirable) and the game's own MiscData.txt / CommandStrings.txt.
//
// Run: pnpm sim:test surround
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "UnitData.slk"))) {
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

// A 200x200-cell field of open ground (32 world units a cell, origin 0,0).
const W = 200, H = 200;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
}
let nextId = 1;
function spawn(w, typeId, x, y, owner, team) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying: false, flyHeight: 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: "ground", moveType: def.moveType,
      worker: null, depotGold: false, depotLumber: false,
    },
    null,
    { abilities: [], level: def.level, isPeon: def.classification.includes("peon") },
  );
}
function run(w, seconds) {
  for (let i = 0; i < seconds * 20; i++) w.tick(0.05);
}


const TX = 3216, TY = 3216;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** A Death Knight standing at (TX,TY), and Ghouls at the given offsets from him. */
function ring(offsets, target = "Udea") {
  const w = world();
  const t = spawn(w, target, TX, TY, 1, 1);
  t.weapons = []; // he is here to be stood round, not to fight back
  return { w, t, us: offsets.map(([x, y]) => spawn(w, "ugho", TX + x, TY + y, 0, 0)) };
}
/** Press M on `t` for everybody, every quarter second for `seconds` (once, if `once`). */
function pressM(w, us, t, seconds, once = false) {
  for (let i = 0; i < seconds * 20; i++) {
    if (once ? i === 0 : i % 5 === 0) for (const u of us) w.issueMove(u.id, t.x, t.y, t.id);
    w.tick(0.05);
  }
}
/** The target tries to walk out, each of eight ways in turn: how many of them let it go? */
function waysOut(offsets, close) {
  let out = 0;
  for (let k = 0; k < 8; k++) {
    const { w, t, us } = ring(offsets);
    close(w, us, t);
    const [x, y] = [t.x, t.y];
    w.issueMove(t.id, x + Math.cos((k * Math.PI) / 4) * 600, y + Math.sin((k * Math.PI) / 4) * 600);
    run(w, 4);
    if (dist(t, { x, y }) > 150) out++;
  }
  return out;
}
const PLUS = [[400, 0], [-400, 0], [0, 400], [0, -400]];
const CROSS = [[280, 280], [-280, 280], [280, -280], [-280, -280]];

console.log("M on a unit is a follow, and one press stops at FollowRange (300, hull to hull)");
{
  const { w, t, us } = ring([[-900, -96], [-900, -32], [-900, 32], [-900, 96]]);
  pressM(w, us, t, 6, true);
  const gaps = us.map((u) => dist(u, t) - u.radius - t.radius);
  check("all four stop just inside 300 of him", gaps.every((g) => g <= 300 && g > 270), true);
  check("…standing, and still following", us.every((u) => !u.moving && u.order === "follow"), true);
  const before = us.map((u) => dist(u, t));
  pressM(w, us, t, 3, true);
  const walked = us.map((u, i) => before[i] - dist(u, t));
  // Half a second of walking (270 a second) and the slide to a stop; the outermost of the four has to
  // come round the others and nets less.
  check("one more press walks every one of them further in, and none of them all the way", walked.every((d) => d > 60 && d < 180), true);
  pressM(w, us, t, 4);
  check("spammed, they end cell block against cell block", us.every((u) => dist(u, t) < 115), true);
}

console.log("four in a + hold a hero; four in an X, or four who ATTACKED, do not");
{
  check("+ and spammed M: no way out", waysOut(PLUS, (w, us, t) => pressM(w, us, t, 3)), 0);
  check("X and spammed M: every way is open", waysOut(CROSS, (w, us, t) => pressM(w, us, t, 3)), 8);
  check("+ and ONE press: the ring never closed", waysOut(PLUS, (w, us, t) => pressM(w, us, t, 3, true)), 8);
  check("+ and an attack order: holes everywhere", waysOut(PLUS, (w, us, t) => { for (const u of us) w.issueAttack(u.id, t.id, false, true, true); run(w, 3); }), 8);
  check("+, M, then Hold Position: still shut", waysOut(PLUS, (w, us, t) => { pressM(w, us, t, 3); for (const u of us) w.issueHold(u.id); run(w, 1); }), 0);
  check("+, M, then attack: still shut", waysOut(PLUS, (w, us, t) => { pressM(w, us, t, 3); for (const u of us) w.issueAttack(u.id, t.id, false, true, true); run(w, 1); }), 0);
}
{
  const { w, t, us } = ring(PLUS);
  pressM(w, us, t, 3);
  const hp = t.hp;
  run(w, 5);
  check("a closed ring stands there: nobody picks the fight up and leaves it", [t.hp === hp, us.every((u) => u.order === "follow")], [true, true]);
  for (const u of us) w.issueHold(u.id);
  run(w, 5);
  check("…and Hold has every one of them hitting him from where it stands", [t.hp < hp, us.every((u) => dist(u, t) < 115)], [true, true]);
}

console.log("a group coming from ONE side goes round the ones already standing there");
{
  const { w, t, us } = ring(Array.from({ length: 8 }, (_, i) => [-500 - 64 * (i >> 2), -96 + 64 * (i % 4)]));
  pressM(w, us, t, 8);
  const [x, y] = [t.x, t.y];
  w.issueMove(t.id, x + 600, y);
  run(w, 4);
  check("eight Ghouls spamming M have shut the far side too", dist(t, { x, y }) < 100, true);
}

console.log("a follow keeps up with somebody walking");
{
  const w = world();
  const t = spawn(w, "Udea", 1200, TY, 1, 1);
  t.weapons = [];
  const us = [-96, -32, 32, 96].map((y) => spawn(w, "ugho", 900, TY + y, 0, 0));
  w.issueMove(t.id, 5200, TY);
  pressM(w, us, t, 7);
  // 50 a second slower than he is (270 against 320), over seven seconds, and 300 behind at the start.
  check("four Ghouls lose only what their speed loses them", us.every((u) => dist(u, t) < 300 + 7 * 50 + 90), true);
}

console.log("told to follow while walking PAST him, a unit stops for him, whoever he is");
for (const owner of [0, 1]) {
  // A walker on its way somewhere else, ordered back at every point of the pass (a player's own four
  // Footmen and his Archmage: the two beside him at the click walked on for 2.5 seconds).
  const give = {
    "M on him": (w, u, t) => w.issueMove(u.id, t.x, t.y, t.id),
    "attack him": (w, u, t) => w.issueAttack(u.id, t.id, true, true, true),
    "attack-move to him": (w, u, t) => w.issueAttackMove(u.id, t.x, t.y),
    "move to where he stands": (w, u, t) => w.issueMove(u.id, t.x, t.y),
  };
  for (const [name, order] of Object.entries(give)) {
    let ignored = 0;
    for (let at = 10; at < 40; at += 4) {
      for (const dy of [-80, -40, 0, 40, 80]) {
        const w = world();
        const t = spawn(w, "Hamg", TX, TY, owner, owner);
        t.weapons = [];
        w.issueHold(t.id);
        const u = spawn(w, "hfoo", TX - 300, TY + dy, 0, 0);
        w.issueMove(u.id, TX + 1000, TY + dy);
        let from = 0;
        let far = 0;
        for (let i = 0; i < 80; i++) {
          if (i >= at && (i - at) % 5 === 0) order(w, u, t);
          if (i === at) from = dist(u, t);
          w.tick(0.05);
          if (i > at) far = Math.max(far, dist(u, t));
        }
        if (far > Math.max(130, from) + 70) ignored++;
      }
    }
    check(`${owner ? "an enemy" : "our own hero"}, ${name}: never walks on`, ignored, 0);
  }
}

console.log("a body in the way HOLDS a walker, whoever owns it");
/** Seconds a unit on one move order loses to a body that plants itself `lead` in front of it. */
function lost(walker, blocker, owner, click) {
  const w = world();
  const t = spawn(w, walker, 1000, TY, 1, 1);
  t.weapons = [];
  const b = spawn(w, blocker, 1000, 1000, owner, owner);
  b.weapons = [];
  w.issueMove(t.id, 5600, TY);
  for (let i = 0; i < 160; i++) {
    if (i === 20) {
      w.unsettle(b);
      b.x = t.x + 120 + (t.footprint + b.footprint) * 16;
      b.y = t.y;
      w.issueHold(b.id);
    }
    if (click && i > 20 && i % 5 === 0) w.issueMove(t.id, 5600, TY);
    w.tick(0.05);
  }
  return 8 - (t.x - 1000) / t.speed;
}
for (const [walker, blocker] of [["uabo", "ugho"], ["Udea", "Obla"], ["ugho", "Udea"]]) {
  const foe = lost(walker, blocker, 0, false);
  const own = lost(walker, blocker, 1, false);
  check(`${walker} against an enemy ${blocker}: a second or more (${foe.toFixed(2)} s)`, foe >= 1 && foe < 2, true);
  check("…and exactly as long against one of its own", own, foe);
  check("…and a player clicking on gets round a blocker that only stands there", lost(walker, blocker, 0, true) < 1, true);
}

console.log("…and only for that long: a line too long to mend round is walked round");
for (const owner of [0, 1]) {
  const w = world();
  const t = spawn(w, "hfoo", 1000, TY, 1, 1);
  t.weapons = [];
  w.issueMove(t.id, 5600, TY);
  run(w, 4);
  // Twenty-one bodies on Hold, put down across its way while it walks: 1300 units of them.
  for (let y = -10; y <= 10; y++) { const b = spawn(w, "hfoo", t.x + 200, TY + y * 64, owner, owner); b.weapons = []; w.issueHold(b.id); }
  run(w, 22);
  check(`a line of ${owner ? "its own" : "the enemy's"} does not hold it for good`, dist(t, { x: 5600, y: TY }) < 100, true);
}

console.log("…but one of our own with nothing to do steps aside");
{
  const w = world();
  const t = spawn(w, "Udea", 1000, TY, 1, 1);
  spawn(w, "ugho", 1500, TY, 1, 1);
  w.issueMove(t.id, 5600, TY);
  run(w, 8);
  const late = 8 - (t.x - 1000) / t.speed;
  check(`an idle Ghoul costs his own hero under half a second (${late.toFixed(2)} s)`, late < 0.5, true);
}

console.log("Stop stops a unit where it is");
{
  let hop = 0;
  for (let k = 0; k < 24; k++) {
    const w = world();
    const u = spawn(w, "ugho", 2000, 2000, 0, 0);
    w.issueMove(u.id, 3000, 2000 + k * 40);
    run(w, 1 + k * 0.05);
    const [x, y] = [u.x, u.y];
    w.stop(u.id);
    hop = Math.max(hop, dist(u, { x, y }));
  }
  check("no hop onto the pathing grid", hop, 0);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall surround checks passed");
