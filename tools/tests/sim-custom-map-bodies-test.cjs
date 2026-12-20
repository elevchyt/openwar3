// Four body-and-range rules a custom map leans on, all found on Legion TD (Team OZE, 11.4):
//
//   1. A HIDDEN building gives its ground back. The map's wave start is, per tower,
//          ShowUnit(tower, false) · SetUnitX(tower, -4500) · SetUnitY(tower, 5000)
//          CreateUnit(Player(8), fighterId, towerX, towerY, facing)
//      and with the tower's pathing texture still stamped every fighter was pushed 80-135
//      units off the tower it stands in for. Shown again, the building blocks where it is NOW.
//   2. CreateUnit stands on its point. A standing unit holds an n×n block of cells and is
//      snapped to that block's grid when it SETTLES; a unit just made on open ground was
//      settled the same way and came out (+16, +16) off the point its script named.
//   3. A type with Collision Size 0 that MOVES has no body (the map's dummy casters): it
//      holds no cells and is in nobody's way. It was sized off the 16 that picking uses.
//   4. A map that states `CallForHelp` and no `AICallForHelp` means both — a map saved before
//      the AI row existed had one knob — so a computer seat's units answer at the map's range.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld, weaponsFromDef, ghosting } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { stampFootprint } = require(join(REPO, ".sim-build", "src", "sim", "destructibles.js"));
const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { setMapMiscOverlay, aiCallForHelp } = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));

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
const STOCK = loadUnitRegistry(vfs);
// One type of our own beside the stock ones: a Footman whose Collision Size a map set to 0.
const DUMMY = { ...STOCK.get("hfoo"), id: "zdum", collision: 0 };
const UNITS = new Proxy(STOCK, {
  get(target, key) {
    if (key === "get") return (id) => (id === "zdum" ? DUMMY : target.get(id));
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
});

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const W = 200, H = 200;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
}
let nextId = 1;
function spawn(w, typeId, x, y, owner, team, building = null) {
  const def = UNITS.get(typeId);
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: building ? 0 : def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying: false, flyHeight: 0,
      sightDay: 1400, sightNight: 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: building ? "structure" : "ground", moveType: def.moveType,
      worker: null, depotGold: false, depotLumber: false,
    },
    building,
    { abilities: [], level: def.level, isPeon: false },
  );
}
function run(w, seconds) {
  for (let i = 0; i < seconds * 20; i++) w.tick(0.05);
}
// A 4×4-cell solid block, the shape of PathTextures\4x4SimpleSolid.tga (Legion TD's towers).
const SOLID = { w: 4, h: 4, blocked: new Array(16).fill(true), buildBlocked: new Array(16).fill(true) };
const BUILT = { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0, producesUnits: false };
function tower(w, x, y) {
  const t = spawn(w, "hwtw", x, y, 0, 0, { ...BUILT });
  stampFootprint(w.grid, SOLID, x, y);
  w.setPathStamp(t.id, SOLID, x, y);
  return t;
}
const cellOf = (w, x, y) => w.grid.worldToCell(x, y);
const walk = (w, x, y) => { const [cx, cy] = cellOf(w, x, y); return w.grid.walkable(cx, cy, "ground"); };

console.log("a hidden building gives its ground back");
{
  const w = world();
  const t = tower(w, 3200, 3200);
  check("a standing tower blocks its cells", walk(w, 3200 + 16, 3200 + 16), false);
  w.setHidden(t.id, true);
  check("hidden, the ground under it is open", walk(w, 3200 + 16, 3200 + 16), true);
  // SetUnitX / SetUnitY while hidden, then shown: the block is where the tower is now.
  t.x = 1600; t.y = 1600;
  w.setHidden(t.id, false);
  check("shown again it blocks where it stands NOW", walk(w, 1600 + 16, 1600 + 16), false);
  check("…and not where it stood", walk(w, 3200 + 16, 3200 + 16), true);
  w.setHidden(t.id, true);
  w.setHidden(t.id, false);
  check("hide and show in place leaves one stamp", walk(w, 1600 + 16, 1600 + 16), false);
}

console.log("\na created unit stands on its point");
{
  const w = world();
  const f = spawn(w, "hfoo", 3008, 3008, 1, 1);
  w.placeCreated(f.id, 3008, 3008);
  check("on open ground, exactly the point named", [f.x, f.y], [3008, 3008]);
  check("…holding its cells there", f.hasReservation, true);
  run(w, 2);
  check("…and it is still there two seconds on", [f.x, f.y], [3008, 3008]);
  // The wave start: the fighter is made on the hidden tower's own spot.
  const t = tower(w, 4000, 4000);
  w.setHidden(t.id, true);
  const g = spawn(w, "hfoo", 4000, 4000, 1, 1);
  w.placeCreated(g.id, 4000, 4000);
  check("made where a hidden tower stood, it stands there", [g.x, g.y], [4000, 4000]);
}

console.log("\na moving type with Collision Size 0 has no body");
{
  const w = world();
  const d = spawn(w, "zdum", 2000, 2000, 1, 1);
  const f = spawn(w, "hfoo", 2400, 2000, 1, 1);
  check("it holds no cells", [d.footprint, d.hasReservation], [0, false]);
  check("it is in nobody's way", ghosting(d), true);
  check("a Footman is still a body", [f.footprint > 0, ghosting(f)], [true, false]);
  // …so a unit can be made on the very spot it stands on.
  const g = spawn(w, "hfoo", 2000, 2000, 1, 1);
  w.placeCreated(g.id, 2000, 2000);
  check("a unit made on top of it is not displaced", [g.x, g.y], [2000, 2000]);
}

console.log("\na map's one call-for-help range reaches its computer seats");
{
  setMapMiscOverlay(null);
  check("no map statement: the engine's AI range", aiCallForHelp(), 900);
  setMapMiscOverlay(new Map([["callforhelp", "1500"]]));
  check("CallForHelp stated alone governs the AI range too", aiCallForHelp(), 1500);
  // Behaviour: a computer seat's idle Rifleman 1200 away answers a blow on its Footman.
  const w = world();
  w.computerPlayers.add(8);
  const victim = spawn(w, "hfoo", 3000, 3000, 8, 2);
  const helper = spawn(w, "hrif", 3000, 3000 - 1200, 8, 2);
  const foe = spawn(w, "ogru", 3000 + 90, 3000, 1, 1);
  w.issueHold(victim.id); // the victim keeps its ground; only the call is under test
  w.issueAttack(foe.id, victim.id);
  run(w, 4);
  check("1200 away, inside the map's 1500, the helper comes", helper.targetId === foe.id || helper.order !== "idle", true);
  setMapMiscOverlay(new Map([["callforhelp", "1500"], ["aicallforhelp", "700"]]));
  check("a stated AICallForHelp is taken at its word", aiCallForHelp(), 700);
  setMapMiscOverlay(null);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
