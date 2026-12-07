// THE .w3g DRIVER (src/w3g/driver.ts, bind.ts, issue #459) — against a world MADE HERE.
//
// The driver sees a match only through world.ts's narrow picture, so a dozen plain objects
// stand in for the sim and the object tables, and `execute` writes down what it was handed.
// What this pins is the translation, not the game: which of our units a .w3g id binds to
// (the oldest free one of its type, kept while it lives, re-made when it dies), what a
// right-click becomes by what it hit, which unit of a subgroup takes a hotkey, that nothing is
// handed out before its time, and that the loser leaves when the original's did.
//
// Run: pnpm test (sim suite, tools/tests.mjs)
const { join } = require("node:path");
const BUILD = join(__dirname, "..", ".w3g-build");
require("node:fs").writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { ReplayDriver, isReviveOrder } = require(join(BUILD, "src", "w3g", "driver.js"));
const { buildTimeline } = require(join(BUILD, "src", "w3g", "timeline.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const code = (s) => Buffer.from(s, "latin1").readUInt32BE(0);
const SMART = 851971;
const HOLYBOLT = 852092;

// --- the world -----------------------------------------------------------------------------
const units = new Map();
function unit(id, owner, typeId, x, y, extra = {}) {
  const u = {
    id, owner, team: owner, neutralPassive: false, neutralSlot: -1, typeId, x, y, hp: 100, maxHp: 100,
    worker: null, building: null, mechanical: false, uprooted: false, abilities: [], garrisonCap: 0,
    garrison: [], depotGold: false, depotLumber: false, targetKey: "", isIllusion: false, inBurrow: false, inMine: false, order: "idle", resKind: null, resId: 0, buildPending: null, race: "human", ...extra,
  };
  units.set(id, u);
  return u;
}
const worker = (minesInRing = false) => ({ gold: true, lumber: true, carryGold: 0, carryLumber: 0, minesInRing });
const built = () => ({ constructionLeft: 0, queue: [] });
// Seat 0: a hall, three peasants (ids out of order on purpose), a Paladin. Seat 1: a Grunt.
unit(10, 0, "htow", 0, 0, { building: built(), depotGold: true, depotLumber: true });
unit(13, 0, "hpea", 100, 0, { worker: worker() });
unit(11, 0, "hpea", 110, 0, { worker: worker() });
unit(12, 0, "hpea", 120, 0, { worker: worker() });
unit(14, 0, "Hpal", 200, 0, { abilities: [{ id: "AHhb", code: "AHhb", level: 1, autocastOn: false }] });
unit(15, 0, "hbar", 400, 0, { building: { constructionLeft: 30, queue: [] } });
unit(20, 1, "ogru", 900, 900);
// Each seat's bank, which a grant (host.grant) adds to.
const banks = new Map();
const bank = (seat) => (banks.has(seat) ? banks.get(seat) : (banks.set(seat, { gold: 500, lumber: 150 }), banks.get(seat)));
const PRICES = { hpea: [75, 0], hfoo: [135, 0], hbar: [160, 60], halt: [180, 50] };
const mine = { id: 500, x: 300, y: 300, radius: 100, entangledBy: 0 };
const tree = { id: 600, x: -300, y: 0 };

const sim = {
  units,
  mines: new Map([[mine.id, mine]]),
  nearestTree: (x, y, r) => ((tree.x - x) ** 2 + (tree.y - y) ** 2 <= r * r ? tree : null),
  nearestMine: (x, y, r) => ((mine.x - x) ** 2 + (mine.y - y) ** 2 <= r * r ? mine : null),
  hostile: (a, b) => a.owner !== b.owner,
  acceptsRally: (id) => ["htow", "hbar"].includes(units.get(id)?.typeId) && units.get(id).building.constructionLeft <= 0,
  isTransport: () => false,
  groundItems: () => [],
  fallenHeroesOf: (seat) => [...units.values()].filter((u) => u.owner === seat && UNITS[u.typeId]?.isHero && u.hp <= 0),
  stashOf: (seat) => bank(seat),
};
const UNITS = { halt: { isHero: false, isBuilding: true }, htow: { isHero: false, isBuilding: true }, hbar: { isHero: false, isBuilding: true }, hpea: { isHero: false, isBuilding: false }, Hpal: { isHero: true, isBuilding: false }, ogru: { isHero: false, isBuilding: false }, hfoo: { isHero: false, isBuilding: false }, ugol: { isHero: false, isBuilding: true }, uaco: { isHero: false, isBuilding: false }, opeo: { isHero: false, isBuilding: false } };
const tables = {
  unit: (c) => UNITS[c],
  isUpgrade: (c) => c === "Rhde",
  isItem: (c) => c === "phea",
  ability: (id) => (id === "AHhb" ? { code: "AHhb", order: "holybolt", orderOn: "", orderOff: "", unOrder: "" } : undefined),
};
let now = 0;
const given = [];
const left = [];
const host = {
  sim, tables,
  // As the authority does: a unit inside a hold takes no order; `unloadone` lets it out.
  execute: (p, cmd) => {
    if (cmd.c === "unloadone") {
      const b = units.get(cmd.buildingId);
      b.garrison = b.garrison.filter((id) => id !== cmd.unitId);
      units.get(cmd.unitId).inBurrow = false;
    } else if (typeof cmd.unitId === "number" && units.get(cmd.unitId)?.inBurrow) return false;
    else if (cmd.c === "train" && units.get(cmd.buildingId).building.constructionLeft > 0) return false;
    given.push({ p, ...cmd });
    return true;
  },
  seconds: () => now,
  priceOf: (seat, cmd) => {
    const p = PRICES[cmd.c === "train" ? cmd.unitId : cmd.c === "build" ? cmd.defId : ""];
    return p ? { gold: p[0], lumber: p[1] } : null;
  },
  grant: (seat, gold, lumber, why) => {
    bank(seat).gold += gold;
    bank(seat).lumber += lumber;
    granted.push([seat, gold, lumber, why]);
  },
  groupTargets: (ids, x, y) => new Map(ids.map((id, i) => [id, [x + i, y]])),
  leave: (seat) => left.push(seat),
  // The correction's door (driver.ts forceDeath): what the live host sends through the
  // recorded kill cheat. Here it only writes the death down.
  kill: (id, why) => {
    const u = units.get(id);
    if (!u || u.hp <= 0) return false;
    u.hp = 0;
    killed.push([id, why]);
    return true;
  },
};
const killed = [];
const granted = [];

// --- the replay: player 1 is the human (seat 0), player 2 the orc (seat 1) -----------------
const P1 = [1, 1], P2 = [2, 2], P3 = [3, 3], HALL = [9, 9], PAL = [7, 7], GRUNT = [50, 50], BARR = [8, 8];
const sel = (...units) => ({ a: "select", mode: "add", units });
const desel = (...units) => ({ a: "select", mode: "remove", units });
const sub = (type, unit) => ({ a: "subgroup", item: code(type), unit });
const target = (item, x, y, t, flags = 0) => ({ a: "order", shape: "target", flags, item, x, y, target: t });
const ground = [0xffffffff, 0xffffffff];
const replay = {
  stream: {
    commands: [
      // 0.5 s: two peasants to the mine.
      { ms: 500, player: 1, actions: [sel(P1, P2), sub("hpea", P1), target(SMART, mine.x, mine.y, [777, 777])] },
      // 1 s: the hall trains a peasant.
      { ms: 1000, player: 1, actions: [desel(P1, P2), sel(HALL), sub("htow", HALL), { a: "order", shape: "none", flags: 0, item: code("hpea") }] },
      // 2 s: the third peasant builds a Barracks, then is sent to chop the tree.
      { ms: 2000, player: 1, actions: [desel(HALL), sel(P3), sub("hpea", P3), { a: "order", shape: "point", flags: 0, item: code("hbar"), x: 640, y: 0 }, target(SMART, tree.x, tree.y, [888, 888], 1)] },
      // 3 s: the Paladin learns Holy Light and casts it on the Grunt it has never seen.
      { ms: 3000, player: 1, actions: [desel(P3), sel(PAL), sub("Hpal", PAL), { a: "order", shape: "none", flags: 0, item: code("AHhb") }, target(HOLYBOLT, 905, 905, GRUNT)] },
      // 4 s: a peasant resumes the Barracks; the Paladin walks to the ground.
      { ms: 4000, player: 1, actions: [desel(PAL), sel(P1), sub("hpea", P1), target(SMART, 400, 0, BARR)] },
      // 6 s: peasant 1 again (it has DIED here) — the binding re-makes itself.
      { ms: 6000, player: 1, actions: [target(SMART, 50, 50, ground)] },
    ],
  },
};
const timeline = buildTimeline(replay);
const driver = new ReplayDriver(host, timeline, new Map([[1, 0], [2, 1]]), { ms: 8000, loser: 2 });

// --- play it -------------------------------------------------------------------------------
now = 0.4;
driver.tick(0);
check("nothing is handed out before its time", given.length, 0);

now = 0.5;
driver.tick(0);
check("two selected peasants bind to the OLDEST two and go to the mine", given.splice(0).map((c) => [c.p, c.unitId, c.order.kind, c.order.res, c.order.nodeId]), [[0, 11, "harvest", "gold", 500], [0, 12, "harvest", "gold", 500]]);

now = 1;
driver.tick(0);
check("a unit rawcode with the hall selected trains at the hall", given.splice(0).map((c) => [c.c, c.buildingId, c.unitId]), [["train", 10, "hpea"]]);

now = 2;
driver.tick(0);
{
  const b = given.splice(0);
  check("a point rawcode builds with the active worker, the next free peasant", [b[0].c, b[0].unitId, b[0].defId, b[0].x, b[0].y], ["build", 13, "hbar", 640, 0]);
  check("…and a Shift right-click on a tree is its QUEUED lumber harvest", [b[1].unitId, b[1].order.kind, b[1].order.res, b[1].order.nodeId, b[1].queued], [13, "harvest", "lumber", 600, true]);
}

now = 3;
driver.tick(0);
const cast = given.splice(0);
check("a hero's ability rawcode is a skill point spent", [cast[0].c, cast[0].unitId, cast[0].abilityId], ["learnskill", 14, "AHhb"]);
check("a spell's order string casts that ability on the target found by where it stood", [cast[1].c, cast[1].unitId, cast[1].code, cast[1].targetId], ["cast", 14, "AHhb", 20]);
check("…and that counts as a target placed by its spot", driver.stats.targetByPlace, 1);

now = 4;
driver.tick(0);
check("a worker's right-click on our unfinished building resumes it", given.splice(0).map((c) => [c.unitId, c.order.kind, c.order.buildingId]), [[11, "buildresume", 15]]);

units.get(11).hp = 0; // peasant 1 dies here, where the original's lived on…
unit(16, 0, "hpea", 0, 100, { worker: worker() }); // …and the one the hall trained has come out
now = 6;
driver.tick(0);
const re = given.splice(0);
check("a dead binding is re-made to a free unit of the same type", re.map((c) => [c.unitId, c.order.kind]), [[16, "move"]]);
check("…and counted as a re-binding", driver.stats.binding.rebound, 1);

now = 8;
driver.tick(0);
check("the loser leaves when the original's did", left, [1]);
check("…and the driver is done", driver.done, true);

// A unit that went INTO a hold here, where the original's had not: let out, then ordered.
{
  given.length = 0;
  unit(30, 0, "egol", 300, 300, { building: built(), garrisonCap: 5, garrison: [31] });
  unit(31, 0, "ewsp", 300, 300, { inBurrow: true });
  const W = [40, 40];
  const tl = buildTimeline({ stream: { commands: [{ ms: 100, player: 1, actions: [sel(W), sub("ewsp", W), target(SMART, 0, 500, ground)] }] } });
  const d = new ReplayDriver(host, tl, new Map([[1, 0]]), null);
  now = 1;
  d.tick(0);
  check("a held unit is let out of its hold before the order it was given outside", given.map((c) => [c.c, c.unitId, c.order?.kind]), [["unloadone", 31, undefined], ["order", 31, "move"]]);
  check("…and the let-out is counted", [d.stats.letOut, d.stats.issued, d.stats.refused], [1, 1, 0]);
}

// An object order the original game took and ours refuses (the Barracks is still going up
// here): held, tried again, and landed late — or, after the window, counted refused.
{
  given.length = 0;
  units.get(15).building.constructionLeft = 5;
  const tl = buildTimeline({ stream: { commands: [{ ms: 100, player: 1, actions: [sel(BARR), sub("hbar", BARR), { a: "order", shape: "none", flags: 0, item: code("hfoo") }] }] } });
  const d = new ReplayDriver(host, tl, new Map([[1, 0]]), null);
  now = 0.1;
  d.tick(0);
  check("a refused train is held, not counted refused yet", [given.length, d.stats.refused, d.stats.issued], [0, 0, 0]);
  units.get(15).building.constructionLeft = 0;
  now = 3;
  d.tick(0);
  check("…and lands on a later try once the building stands", [given.map((c) => [c.c, c.buildingId, c.unitId]), d.stats.late, d.stats.issued], [[["train", 15, "hfoo"]], 1, 1]);
  units.get(15).building.constructionLeft = 99;
  const d2 = new ReplayDriver(host, tl, new Map([[1, 0]]), null);
  now = 0.1;
  d2.tick(0);
  now = 40;
  d2.tick(0);
  check("…but is counted refused once its window has passed", [d2.stats.refused, d2.stats.issued], [1, 0]);
  // …and an order still held when the FILE ends was never taken either: refused, not lost.
  const d3 = new ReplayDriver(host, tl, new Map([[1, 0]]), { ms: 5000, loser: 2 });
  now = 0.1;
  d3.tick(0);
  now = 5;
  d3.tick(0);
  check("…and counted refused when the file ends first", [d3.stats.refused, d3.stats.issued, d3.done], [1, 0, true]);
  units.get(15).building.constructionLeft = 30;
}

// A hall's right-click on a building is its RALLY, resolved as rts.ts resolveRally does: on
// an Entangled Gold Mine it is a flag on the GOLD (a Wisp trained to it climbs in), on any
// other building it is a flag on the ground — never "follow the building".
{
  given.length = 0;
  mine.entangledBy = 30;
  const EG = [60, 60];
  const tl = buildTimeline({ stream: { commands: [{ ms: 100, player: 1, actions: [sel(EG), sub("egol", EG), desel(EG), sel(HALL), sub("htow", HALL), target(SMART, 300, 300, EG), target(SMART, 400, 0, BARR)] }] } });
  const d = new ReplayDriver(host, tl, new Map([[1, 0]]), null);
  now = 1;
  d.tick(0);
  check("a rally on an entangled mine is a rally on its gold; on another building, on the ground", given.map((c) => [c.c, c.unitId, c.kind, c.targetId]), [["rally", 10, "mine", 500], ["rally", 10, "point", 0]]);
  mine.entangledBy = 0;
}

// The binder on its own: a seat's order never goes to a unit pinned as somebody else's, and an
// untyped id takes the type its selection-mates are.
{
  const { Binder } = require(join(BUILD, "src", "w3g", "bind.js"));
  const b = new Binder(sim, new Map([["5:5", { type: "Hpal" }], ["6:6", { type: "" }]]));
  b.pin("5:5", units.get(20)); // the Paladin's id, pinned by place to the Grunt standing there
  check("a binding to another seat's unit is no answer for the seat's own order", b.own("5:5", 0)?.id, 14);
  check("an untyped id binds to the type its selection holds", b.own("6:6", 0, "hpea")?.typeId, "hpea");
}

// A hero the file REVIVES died in the original, whatever our fight did. The Paladin is ordered
// at 0.1 s (alive then) and revived at the Altar at 2 s: the death lies in (0.1 s, 2 s), and is
// imposed at the window's END, just before the revive — only if ours is still standing.
{
  unit(17, 0, "halt", 600, 0, { building: built() });
  const ALT = [6, 6];
  const reviveTl = () => buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(PAL), sub("Hpal", PAL), target(SMART, 0, 500, ground)] },
    // The real encoding: the Altar's first hero slot (852027), aimed at the dead hero's own id.
    { ms: 2000, player: 1, actions: [desel(PAL), sel(ALT), sub("halt", ALT), target(852027, 0, 500, PAL)] },
  ] } });
  // (a) ours outlived the fight: killed once, at the revive, then the revive is handed out.
  given.length = 0; killed.length = 0;
  let d = new ReplayDriver(host, reviveTl(), new Map([[1, 0]]), null);
  now = 1.9;
  d.tick(0);
  check("(a) nothing is imposed inside the window — our own fight gets every chance first", killed.length, 0);
  now = 2;
  d.tick(0);
  check("(a) our living Paladin is killed at the window's end, as a correction", killed, [[14, "w3g-revive"]]);
  check("…counted, with a trail entry naming the hero and its window", [d.stats.forcedDeaths, d.trail.filter((t) => t.what === "forcedDeath").map((t) => t.detail.slice(0, 12))], [1, ["Hpal unit 14"]]);
  check("…and the revive order the file gave next brings it back", given.filter((c) => c.c === "revive").map((c) => [c.buildingId, c.heroId]), [[17, 14]]);
  // (b) our fight already killed it: nothing imposed, the ordinary revive.
  units.get(14).hp = 0;
  given.length = 0; killed.length = 0;
  d = new ReplayDriver(host, reviveTl(), new Map([[1, 0]]), null);
  now = 0.1; d.tick(0); units.get(14).hp = 0; now = 2; d.tick(0);
  check("(b) a hero our fight already killed is left to the ordinary revive", [killed.length, d.stats.forcedDeaths, given.filter((c) => c.c === "revive").length], [0, 0, 1]);
  units.get(14).hp = 100;
  // (c) no revive in the file — the Altar TRAINS the Paladin, whose id only appears after: no death.
  given.length = 0; killed.length = 0;
  d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(ALT), sub("halt", ALT), { a: "order", shape: "none", flags: 0, item: code("Hpal") }] },
    { ms: 500, player: 1, actions: [desel(ALT), sel(PAL), sub("Hpal", PAL), target(SMART, 0, 500, ground)] },
    { ms: 900, player: 1, actions: [target(SMART, 0, 600, ground)] },
  ] } }), new Map([[1, 0]]), null);
  now = 5; d.tick(0);
  check("(c) with no revive in the file — a hero's TRAINING included — nothing is imposed", [killed.length, d.stats.forcedDeaths], [0, 0]);
  check("a file that names no loser is done once its last order has had the retry window", d.done, false);
  const leftBefore = left.length;
  now = 31; d.tick(0);
  check("…and then it is, with nobody made to leave", [d.done, left.length - leftBefore], [true, 0]);
  check("…and a hero rawcode at an Altar is a TRAINING, never read as a revive", given.map((c) => c.c).includes("revive"), false);
  check("the revive order ids: two altar slots and three Tavern ones, nothing else", [852026, 852027, 852028, 852461, 852462, 852464, 852024].map(isReviveOrder), [false, true, true, false, true, true, false]);
}

check("stats add up: every intent issued", [driver.stats.intents, driver.stats.issued, driver.stats.refused, driver.stats.skipped, driver.stats.noUnits], [8, 8, 0, 0, 0]);
{
  // The quality log (quality.ts) says the same as the stats, intent by intent, under the file's times.
  const q = driver.quality();
  check("the quality log holds one outcome per counted intent", [q.events.length, q.events.every((e) => e[2] === 0), q.endMs], [driver.stats.issued + driver.stats.refused + driver.stats.noUnits, true, 8000]);
  check("…and the report reads it", [driver.qualityReport().cutMs, driver.qualityReport().keptFraction], [null, 1]);
}

// An order to a HERO the original still has and ours lost is logged HeroGone — the strongest
// single sign that a fight went the other way; a soldier's is plain NoUnits.
{
  given.length = 0;
  units.get(14).hp = 100;
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(PAL), sub("Hpal", PAL), target(SMART, 0, 500, ground)] },
    { ms: 600, player: 1, actions: [target(SMART, 0, 600, ground)] },
  ] } }), new Map([[1, 0]]), null);
  now = 0.1; d.tick(0);
  units.get(14).hp = 0;
  now = 1; d.tick(0);
  check("an order to a hero ours lost is logged HeroGone", d.quality().events.map((e) => [e[0], e[2]]), [[100, 0], [600, 3]]);
  units.get(14).hp = 100;
}

// An Acolyte's right-click on its own Haunted Gold Mine is MINING (rts.ts orderOnBuilding):
// the building covers the mine, so the order goes to the mine under it — never "garrison",
// which our authority refuses and which cut every undead replay at its first worker.
{
  given.length = 0;
  const ring = { id: 501, x: -2000, y: 2000, radius: 100, entangledBy: 70 };
  sim.mines.set(ring.id, ring);
  unit(70, 0, "ugol", -2000, 2000, { building: built() });
  unit(71, 0, "uaco", -1900, 2000, { worker: worker(true) });
  const A = [60, 60];
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(A), sub("uaco", A), target(SMART, -2000, 2000, [61, 61])] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("an Acolyte's right-click on its Haunted Gold Mine mines the mine under it", given.map((c) => [c.c, c.unitId, c.order?.kind, c.order?.res, c.order?.nodeId]), [["order", 71, "harvest", "gold", 501]]);
  // …and the same right-click read as a click on the MINE (the file's target is the rock).
  given.length = 0;
  const d2 = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(A), sub("uaco", A), target(SMART, ring.x, ring.y, [777, 777])] },
  ] } }), new Map([[1, 0]]), null);
  const near = sim.nearestMine;
  sim.nearestMine = (x, y, r) => ((ring.x - x) ** 2 + (ring.y - y) ** 2 <= r * r ? ring : near(x, y, r));
  now = 1; d2.tick(0);
  sim.nearestMine = near;
  check("…the mine itself, too: mined, never garrisoned", given.map((c) => [c.c, c.unitId, c.order?.kind, c.order?.nodeId]), [["order", 71, "harvest", 501]]);
  sim.mines.delete(ring.id);
  units.delete(70); units.delete(71);
}

// `resumeharvesting` (852017) is an EMPTY worker's Return Resources: back to the node it last
// worked. A loaded one returns its cargo; one still at work is left alone.
{
  given.length = 0;
  unit(80, 0, "opeo", 0, 900, { worker: worker(), resKind: "gold", resId: mine.id, order: "idle" });
  unit(81, 0, "opeo", 10, 900, { worker: { ...worker(), carryGold: 10 }, resKind: "gold", resId: mine.id, order: "return" });
  unit(82, 0, "opeo", 20, 900, { worker: worker(), resKind: "lumber", resId: tree.id, order: "harvest" });
  const R = [62, 62], S = [63, 63], T = [64, 64];
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(R), sub("opeo", R), { a: "order", shape: "none", flags: 0, item: 852017 }] },
    { ms: 200, player: 1, actions: [desel(R), sel(S), sub("opeo", S), { a: "order", shape: "none", flags: 0, item: 852017 }] },
    { ms: 300, player: 1, actions: [desel(S), sel(T), sub("opeo", T), { a: "order", shape: "none", flags: 0, item: 852017 }] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("resumeharvesting: the empty idle worker goes back to its mine, the loaded one returns, the busy one is left", given.map((c) => [c.unitId, c.order.kind, c.order.nodeId]), [[80, "harvest", 500], [81, "returnresources", undefined]]);
  check("…all three taken, none refused", [d.stats.issued, d.stats.refused], [3, 0]);
  units.delete(80); units.delete(81); units.delete(82);
}

// An order to a worker INSIDE a gold mine here (the authority refuses it) waits for it to come
// out — the original's was out, its player clicked it — and lands then, counted late.
{
  given.length = 0;
  const inMine = new Set([90]);
  const exec = host.execute;
  host.execute = (p, cmd) => (inMine.has(cmd.unitId) ? false : exec(p, cmd));
  unit(90, 0, "ohun", 0, 1200, { worker: worker(), inMine: true });
  const H = [65, 65];
  UNITS.ohun = { isHero: false, isBuilding: false };
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(H), sub("ohun", H), target(SMART, 0, 1500, ground)] },
  ] } }), new Map([[1, 0]]), null);
  now = 0.1; d.tick(0);
  check("an order to a worker in the mine is neither given nor refused yet", [given.length, d.stats.refused, d.stats.issued], [0, 0, 0]);
  inMine.delete(90); units.get(90).inMine = false;
  now = 1; d.tick(0);
  check("…and lands when it comes out, late", [given.map((c) => [c.unitId, c.order.kind]), d.stats.issued, d.stats.late, d.stats.refused], [[[90, "move"]], 1, 1, 0]);
  host.execute = exec;
  units.delete(90);
}

// A move to a point under the unit's feet: the sim only turns it and answers false, but the
// order was taken (MOVE_PIVOT) — not a refusal.
{
  given.length = 0;
  const exec = host.execute;
  host.execute = (p, cmd) => (cmd.unitId === 91 && cmd.order?.kind === "move" ? false : exec(p, cmd));
  UNITS.hkni = { isHero: false, isBuilding: false };
  unit(91, 0, "hkni", 0, 1600);
  const K = [66, 66];
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(K), sub("hkni", K), target(SMART, 20, 1610, ground)] },
    { ms: 200, player: 1, actions: [target(SMART, 300, 1600, ground)] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("a move under the unit's feet is taken; one across the map that the sim refuses is refused", [d.stats.issued, d.stats.refused], [1, 1]);
  host.execute = exec;
  units.delete(91);
}

// A purchase the original took and our bank cannot cover: the SHORTFALL is granted as a
// recorded correction ("w3g-grant") and the purchase lands at once; food or a busy building
// are not money and are left alone.
{
  given.length = 0;
  granted.length = 0;
  units.get(15).building.constructionLeft = 0;
  bank(0).gold = 100;
  bank(0).lumber = 0;
  const exec = host.execute;
  host.execute = (p, cmd) => {
    const price = cmd.c === "train" ? host.priceOf(p, cmd) : null;
    if (price && (bank(p).gold < price.gold || bank(p).lumber < price.lumber)) return false;
    if (price) bank(p).gold -= price.gold;
    return exec(p, cmd);
  };
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(BARR), sub("hbar", BARR), { a: "order", shape: "none", flags: 0, item: code("hfoo") }] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("a Footman the bank is 35 gold short of is granted exactly that, and trained", [granted, given.map((c) => [c.c, c.unitId])], [[[0, 35, 0, "w3g-grant"]], [["train", "hfoo"]]]);
  check("…counted taken, and the grant reported", [d.stats.issued, d.stats.refused, d.stats.grants, d.stats.grantedGold], [1, 0, 1, 35]);
  check("…in the quality log and its report", [d.quality().grants, d.qualityReport().granted], [[[100, 1, 35, 0]], { gold: 35, lumber: 0, count: 1 }]);
  host.execute = exec;
  bank(0).gold = 500;
  bank(0).lumber = 150;
}

// The Repair ORDER aimed at our own building still going up is powerbuilding it — the game's
// own Repair button turns it into a build-resume (rts.ts repairAt) — and at a finished one it
// is the repair job.
{
  given.length = 0;
  const REPAIR = 852024;
  UNITS.hpe2 = { isHero: false, isBuilding: false };
  unit(92, 0, "hpe2", 2100, 0, { worker: worker() });
  unit(93, 0, "halt", 2000, 0, { building: { constructionLeft: 20, queue: [] } });
  unit(94, 0, "hbar", 2000, 600, { building: built(), hp: 50 });
  const W = [68, 68];
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(W), sub("hpe2", W), target(REPAIR, 2000, 0, [69, 69])] },
    { ms: 200, player: 1, actions: [target(REPAIR, 2000, 600, [70, 70])] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("Repair on our own scaffold joins its construction; on a finished building it repairs", given.map((c) => [c.c, c.unitId, c.order?.kind ?? "", c.order?.buildingId ?? c.buildingId]), [["order", 92, "buildresume", 93], ["repair", 92, "", 94]]);
  units.delete(92); units.delete(93); units.delete(94);
}

// A worker still WALKING to a site the file gave it: the clicks that follow go in BEHIND the
// build (the original's was inside its scaffold already), while a Stop still stops.
{
  given.length = 0;
  UNITS.ope2 = { isHero: false, isBuilding: false };
  unit(95, 0, "ope2", 0, 2000, { worker: worker(), buildPending: { defId: "otrb" }, race: "orc" });
  UNITS.hpe3 = { isHero: false, isBuilding: false };
  unit(96, 0, "hpe3", 0, 2400, { worker: worker(), buildPending: { defId: "hhou" } });
  const P = [72, 72];
  const O = [71, 71];
  const d = new ReplayDriver(host, buildTimeline({ stream: { commands: [
    { ms: 100, player: 1, actions: [sel(O), sub("ope2", O), target(SMART, tree.x, tree.y, [888, 888])] },
    { ms: 200, player: 1, actions: [{ a: "order", shape: "none", flags: 0, item: 851972 }] },
    { ms: 300, player: 1, actions: [desel(O), sel(P), sub("hpe3", P), target(SMART, tree.x, tree.y, [888, 888])] },
  ] } }), new Map([[1, 0]]), null);
  now = 1; d.tick(0);
  check("an orc walking to its build has the next order queued behind it; a Stop is not; a Peasant is not", given.map((c) => [c.unitId, c.order.kind, c.queued]), [[95, "harvest", true], [95, "stop", false], [96, "harvest", false]]);
  check("…and counted", d.stats.behindBuild, 1);
  units.delete(95); units.delete(96);
}

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
