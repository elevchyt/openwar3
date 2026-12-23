// MELEE computers on the install's OWN race scripts (src/ai/scriptAi.ts, docs/melee-ai.md).
//
// OpenWar3 ships no copy or translation of `human.ai` / `orc.ai` / `undead.ai` / `elf.ai`: a melee
// computer runs the player's own file on the player's own common.ai. What is pinned here is that
// all eight files (the expansion's four and Reign of Chaos's, `Melee_V0\Scripts\`) really run in
// our VM, and the few things that are the ENGINE's side of a melee game and no line of a script:
//
//   · every native the files reach is answered (an unanswered one is a typed default, logged);
//   · the hero draw is the edition's (`VersionCompatible`): no expansion hero on Reign of Chaos;
//   · the build array is filled and spent, and a hero's points go down the script's own list;
//   · no unit is given a guard post, and a recycled Ghoul is not taken from the economy;
//   · `SetDefendPlayer(true)`: the army turns on an enemy in the town, and lets go after;
//   · RoC elf.ai's `HarvestWood(1, 20)` with one town goes to the first;
//   · a creep window with no camp in it falls back on the enemy;
//   · allied computers read each other's `SetAllianceTarget`, never their own.
//
// Run: pnpm sim:test
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");
const REPO = join(__dirname, "..", "..");
writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { ScriptAi } = require(join(REPO, ".sim-build", "src", "ai", "scriptAi.js"));
const { setEdition } = require(join(REPO, ".sim-build", "src", "data", "edition.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok && detail !== undefined) console.log(`        ${JSON.stringify(detail)}`);
}

const SCRIPTS = requireInstallScripts("common.j", "common.ai", "human.ai", "orc.ai", "undead.ai", "elf.ai");
const read = (dir, f) => readFileSync(join(dir, f), "latin1");
const DIRS = { tft: SCRIPTS, roc: join(SCRIPTS, "..", "Melee_V0", "Scripts") };
const sources = (edition, file) => ({
  commonJ: read(SCRIPTS, "common.j"), commonAi: read(SCRIPTS, "common.ai"), script: read(DIRS[edition], file), players: 2,
});

const RACES = {
  "human.ai": { race: "human", hall: "htow", worker: "hpea", altar: "halt", soldier: "hfoo" },
  "orc.ai": { race: "orc", hall: "ogre", worker: "opeo", altar: "oalt", soldier: "ogru" },
  "undead.ai": { race: "undead", hall: "unpl", worker: "uaco", altar: "uaod", soldier: "ugho" },
  "elf.ai": { race: "nightelf", hall: "etol", worker: "ewsp", altar: "eate", soldier: "earc" },
};
/** `MeleeDifficulty()` 2: an EASY computer (1) sleeps four minutes before its first wave. */
const NORMAL = 2;
const EXPANSION_HEROES = ["Hblm", "Oshd", "Ucrl", "Ewar"];

/** A flat world: whatever the test puts in it, a deep purse, instant training. Any id is a
 *  200-gold unit; an id the test stands as a building trains whatever it is asked. */
function makeWorld() {
  const units = new Map();
  const orders = [];
  const learned = [];
  const stash = { gold: 5000, lumber: 5000 };
  const world = {
    units, mines: new Map(), trees: new Map(), elapsed: 0, timeOfDay: 0, tech: null,
    stashOf: () => stash, nearestMine: () => null, nearestTrees: () => [], normalFormOf: (u) => u.typeId,
    hauntsMines: () => false, pendingTrained: () => [], fallenHeroesOf: () => [], techMeets: () => true,
    mergedIntoAncient: () => false, footprintBlighted: () => true, entangleTarget: () => null,
  };
  let next = 1;
  const add = (owner, typeId, x, y, o = {}) => {
    const u = {
      id: next++, owner, team: owner, typeId, hp: 400, maxHp: 400, mana: 0, maxMana: 0, x, y, facing: 0, bodyFacing: 0,
      speed: o.building ? 0 : 270, building: o.building ? { constructionLeft: 0, queue: [] } : null,
      worker: o.worker ? { gold: true, lumber: true } : null, isHero: !!o.hero, abilities: [], orderQueue: [],
      order: "idle", targetId: null, inCombat: false, amDestX: 0, amDestY: 0, weapons: o.building ? [] : [{}], isPeon: !!o.worker && typeId !== "ugho", isCreep: false, inventory: [],
      isIllusion: false, summonLeft: 0, depotGold: !!o.hall, depotLumber: !!o.hall, resKind: "", resId: 0,
      level: 1, skillPoints: o.hero ? 1 : 0, ...o.set,
    };
    units.set(u.id, u);
    return u;
  };
  const host = {
    world, stash,
    registry: { get: (id) => ({ id, isBuilding: false, isHero: /^[A-Z]/.test(id), goldCost: 200, lumberCost: 0, foodUsed: 2, foodMade: 0, buildTime: 20 }) },
    abilities: { get: () => undefined }, items: { get: () => undefined },
    tech: { get: () => ({ trains: [], builds: [], sellunits: [], researches: [] }), trains: () => [], builds: () => [], researches: () => [], produces: () => true, maxAllowed: () => -1 },
    upgrades: { cost: () => ({ gold: 100, lumber: 100 }) },
    execute: (player, cmd) => {
      if (cmd.c === "learnskill") {
        learned.push(cmd.abilityId);
        units.get(cmd.unitId).skillPoints--;
        return true;
      }
      if (cmd.c !== "order") return false;
      orders.push({ player, unitId: cmd.unitId, ...cmd.order });
      const u = units.get(cmd.unitId);
      u.order = cmd.order.kind;
      if (cmd.order.kind === "attackmove") { u.amDestX = cmd.order.x; u.amDestY = cmd.order.y; }
      return true;
    },
    footprintOf: () => null,
    coAllied: (a, b) => a === b || (a < 2 && b < 2),
    creepCamps: () => [], visible: () => true, foodCeiling: () => 100,
  };
  return { host, world, units, add, orders, learned, stash };
}
const hooks = (w) => ({
  getPlayerState: (p, state) => (state === 1 ? w.stash.gold : state === 2 ? w.stash.lumber : 0),
  getPlayerAlliance: (a, b) => w.host.coAllied(a, b),
  playerStructureCount: (p) => [...w.units.values()].filter((u) => u.owner === p && u.building).length,
  getTimeOfDay: () => w.world.timeOfDay,
  isUnitDetectedTo: () => true,
});
const run = (w, ai, seconds) => {
  for (let i = 0; i < seconds * 4; i++) { w.world.elapsed += 0.25; ai.tick(0.25); }
};
const base = (w, r, player = 0, x = 0, y = 0) => {
  w.add(player, r.hall, x, y, { building: true, hall: true });
  for (let i = 0; i < 5; i++) w.add(player, r.worker, x - 200, y + i * 40, { worker: true });
  if (r.race === "undead") for (let i = 0; i < 4; i++) w.add(player, "ugho", x - 300, y + i * 40, { worker: true });
};
const code = (v) => String.fromCharCode((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
const global = (seat, name) => seat.interp.rt.globals.get(name);

const said = [];
for (const k of ["warn", "info", "debug"]) {
  const real = console[k];
  console[k] = (...a) => { said.push(a.map(String).join(" ")); if (process.env.VERBOSE) real(...a); };
}

for (const edition of ["tft", "roc"]) {
  setEdition(edition);
  for (const [file, r] of Object.entries(RACES)) {
    const tag = `${edition} ${file}`;
    said.length = 0;
    const heroes = new Set();
    for (let seed = 1; seed <= 25; seed++) {
      const w = makeWorld();
      base(w, r);
      const ai = new ScriptAi(w.host, true);
      ai.add(0, file, r.race, NORMAL, 0, 0, seed * 7717, sources(edition, file), hooks(w));
      for (const g of ["hero_id", "hero_id2", "hero_id3"]) heroes.add(code(global(ai.seats[0], g).n));
    }
    check(`${tag}: the hero draw is ${edition === "roc" ? "three" : "four"} wide`, heroes.size === (edition === "roc" ? 3 : 4)
      && [...heroes].some((h) => EXPANSION_HEROES.includes(h)) === (edition === "tft"), [...heroes]);

    // A match in miniature: a base, then its altar, hero and soldiers, and an enemy to go for.
    const w = makeWorld();
    base(w, r);
    base(w, RACES["orc.ai"], 5, 9000, 9000);
    const ai = new ScriptAi(w.host, true);
    ai.add(0, file, r.race, NORMAL, 0, 0, 1, sources(edition, file), hooks(w));
    const seat = ai.seats[0];
    run(w, ai, 10);
    check(`${tag}: main() is up, with its threads asleep`, seat.interp.sleepingThreads >= 4, seat.interp.sleepingThreads);
    check(`${tag}: the script filled the build array`, global(seat, "build_length").n > 0);
    check(`${tag}: nobody stands guard`, seat.guards.posts.length === 0 && seat.captain.members.size === 0);
    check(`${tag}: a plan for the workers, all of it at a town that is there`, seat.ai.harvestPlan.length > 0
      && seat.ai.harvestPlan.filter((s) => s.res === "lumber").every((s) => s.town === 0), seat.ai.harvestPlan);

    w.add(0, r.altar, 300, 300, { building: true });
    const hero = w.add(0, code(global(seat, "hero_id").n), 100, 100, { hero: true });
    hero.abilities = [{ id: "fallback", code: "x" }];
    for (let i = 0; i < 12; i++) w.add(0, r.soldier, 200 + i * 10, 200, r.soldier === "ugho" ? { worker: true } : {});
    run(w, ai, 12);
    const skill = code(seat.interp.rt.globalArrays.get("skills1").get(1).n);
    check(`${tag}: the first point goes where the script says`, w.learned[0] === skill, [w.learned, skill]);

    run(w, ai, 200);
    const sent = w.orders.filter((o) => o.kind === "attackmove" && o.x > 5000);
    check(`${tag}: with no camps on the map the wave sets off at the enemy`, sent.length > 0 && sent.some((o) => o.unitId === hero.id), sent.length);
    const missing = said.filter((s) => /unimplemented|unknown function|failed|would not load/i.test(s));
    check(`${tag}: every native it reached is answered`, missing.length === 0, missing.slice(0, 8));
  }
}
setEdition("tft");

// --- the town under attack --------------------------------------------------------------------
{
  const r = RACES["orc.ai"];
  const w = makeWorld();
  base(w, r);
  const ai = new ScriptAi(w.host, true);
  ai.add(0, "orc.ai", "orc", NORMAL, 0, 0, 1, sources("tft", "orc.ai"), hooks(w));
  const grunts = [0, 1, 2].map((i) => w.add(0, "ogru", 3000, 3000 + i * 50));
  run(w, ai, 5);
  w.orders.length = 0;
  const raider = w.add(5, "hfoo", 400, 0);
  run(w, ai, 2);
  const turned = w.orders.filter((o) => o.kind === "attackmove" && Math.hypot(o.x - 400, o.y) < 1).map((o) => o.unitId);
  check("defence: every soldier turns on the raider", grunts.every((g) => turned.includes(g.id)), w.orders);
  check("defence: …and no worker does", turned.every((id) => grunts.some((g) => g.id === id)), turned);
  raider.hp = 0;
  run(w, ai, 2);
  // A camp inside the town's radius (Twisted Meadows' Red Drake) is nobody's attack until it fights.
  const creep = w.add(12, "nrdk", 900, 0, { set: { isCreep: true } });
  run(w, ai, 2);
  check("defence: a creep resting at its camp threatens nobody", ai.seats[0].defending === false);
  creep.targetId = grunts[0].id;
  run(w, ai, 2);
  check("defence: …and one that is fighting does", ai.seats[0].defending === true);
  creep.hp = 0;
  run(w, ai, 2);
  check("defence: over once the town is clear", ai.seats[0].defending === false);
}

// --- a raided economy ---------------------------------------------------------------------------
// The hall is not held idle for a tier the list has not reached: the Peasant rows come first.
{
  const w = makeWorld();
  base(w, RACES["human.ai"]);
  w.stash.gold = 3000;
  const trained = [];
  const real = w.host.execute;
  w.host.execute = (p, cmd) => { if (cmd.c === "train") trained.push(cmd.unitId); return real(p, cmd); };
  const table = { htow: { trains: ["hpea"], upgrades: ["hkee"], builds: [], sellunits: [], researches: [] } };
  w.host.tech.get = (id) => table[id] ?? { trains: [], builds: [], sellunits: [], researches: [] };
  w.host.tech.trains = (id) => table[id]?.trains ?? [];
  const get = w.host.registry.get;
  w.host.registry.get = (id) => ({ ...get(id), isBuilding: /^h(tow|kee|alt|hou|bar|bla|vlt|lum)$/.test(id) });
  const ai = new ScriptAi(w.host, true);
  ai.add(0, "human.ai", "human", NORMAL, 0, 0, 1, sources("tft", "human.ai"), hooks(w));
  check("a script seat's halls are never held for a tier-up", ai.seats[0].ai.holdsHalls === false);
  run(w, ai, 5);
  check("a hall short of Peasants trains one", trained.includes("hpea"), trained);
}

// --- a recycled guard position (Blizzard.j does it to every undead's starting Ghoul) -------------
{
  const w = makeWorld();
  base(w, RACES["undead.ai"]);
  const ghoul = w.add(0, "ugho", 100, 0, { worker: true });
  const ai = new ScriptAi(w.host, true);
  ai.add(0, "undead.ai", "undead", NORMAL, 0, 0, 1, sources("tft", "undead.ai"), hooks(w));
  ai.guardPosition(ghoul.id, "recycle");
  ai.unitCreated(ghoul.id);
  run(w, ai, 2);
  check("the starting Ghoul is nobody's guard or defender", ai.seats[0].heldBy(ghoul.id) === null, ai.seats[0].heldBy(ghoul.id));
}

// --- allied computers -----------------------------------------------------------------------------
{
  const w = makeWorld();
  base(w, RACES["orc.ai"], 0);
  base(w, RACES["human.ai"], 1, 4000, 0);
  const ai = new ScriptAi(w.host, true);
  ai.add(0, "orc.ai", "orc", NORMAL, 0, 0, 1, sources("tft", "orc.ai"), hooks(w));
  ai.add(1, "human.ai", "human", NORMAL, 4000, 0, 1, sources("tft", "human.ai"), hooks(w));
  const [a, b] = ai.seats;
  const foe = w.add(5, "ogru", 9000, 9000);
  a.allianceTarget = foe.id;
  check("an ally's target is read", b.interp.rt.data(b.interp.callFunction("GetAllianceTarget", []))?.simId === foe.id);
  check("…never one's own", a.interp.callFunction("GetAllianceTarget", []).k === "null");
}

console.log(failed ? `\nai-melee-script: ${failed} FAILED` : "\nai-melee-script: all checks passed");
process.exit(failed ? 1 : 0);
