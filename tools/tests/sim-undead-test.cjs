// Headless check of the five things that make the UNDEAD economy a different game from the
// other three. None of them is a tuning value; each is a rule, and each comes off a row:
//
//   Blight            `Abgs`/`Abgl` grow it (Area1 768 / 960, DataB "Creates Blight" = 1) and
//                     `Abds`/`Abdl` scrub it (the same radii, DataB = 0) — ONE mechanism with
//                     a boolean, carried by every building in the game. What is painted STAYS
//                     painted: the rot outlives what grew it.
//   Placement         UnitBalance `requirePlace` = "blighted", on exactly eleven Undead
//                     structures — and NOT on the Necropolis chain or the Haunted Gold Mine.
//   Summoning         An Acolyte hands the structure its own clock and walks away
//                     (BuildingState.selfBuilds); nothing can interrupt it by killing a worker.
//   Haunted Gold Mine `Abgm` — DataA 10 gold per DataB 1s at DataC 5 miners, standing in a
//                     DataD 200 ring OUTSIDE the building. No load, no trip, no depot.
//   Unsummon          `Auns` DataA "Salvage Cost Ratio" 0.5 — half the cost back, which is
//                     what lets an Undead base be re-shaped rather than lived with.
//   Web               `Aweb` — Ensnare aimed upward (they share AbilityMetaData's `Ens1..Ens3`
//                     group): the target is pinned AND pulled out of the air, so ground units
//                     can reach it.
//   Replenish         `Arpl`/`Arpm` — an AREA pulse over up to `Cast1` = 6 nearby friendlies,
//                     charged `Cost1` = 2 for up to DataE = 5 of them. Every one of those
//                     column meanings is AbilityMetaData's own for the replenish family, and
//                     none of them is what the bare SLK header says (`Cast` is not a casting
//                     time; Spirit Touch's amount is DataB and its DataA is empty).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { stampFootprint } = require(join(REPO, ".sim-build", "src", "sim", "destructibles.js"));
const { SPELL_HANDLERS } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

// The real rows, with only the columns these behaviours read.
const lvl = (over) => ({ cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0, data: new Array(9).fill(NaN), dataStr: new Array(9).fill(""), buffs: [], summon: "", ...over });
// Blight Growth / Blight Dispel: Area1 the disc, DataA "Expansion Amount" 64 per Dur1 0.08s,
// DataB "Creates Blight" the only thing that tells growth from dispel.
const blight = (area, creates) => ({ target: "passive", targetFlags: [], levelData: [lvl({ area, duration: 0.08, data: [64, creates] })] });
// One shape for both replenishes: `targs1 = ground,air,friend,self,organic,vuln,invu`, a
// NO-TARGET order (`UI\TriggerData.txt` files `replenishlife`/`replenishmana` under
// `unitordernotarg`) whose pulse reaches Area1 700 around the statue, Cool1 1, Cost1 2 — per
// unit. Rng1 250 is on the row and goes unread.
const replenish = (data) => ({
  target: "none",
  targetFlags: ["ground", "air", "friend", "self", "organic", "vuln", "invu"],
  buffArt: "", buffFx: [], targetArt: "", casterArt: "", specialArt: "", casterAttach: [], specialAttach: [],
  levelData: [lvl({ cost: 2, cooldown: 1, duration: 1, heroDuration: 1, castRange: 250, area: 700, castTime: 6, data })],
});
const ABILITIES = {
  Abgs: { id: "Abgs", code: "Abli", ...blight(768, 1) },
  Abgl: { id: "Abgl", code: "Abli", ...blight(960, 1) },
  Abds: { id: "Abds", code: "Abli", ...blight(768, 0) },
  Abdl: { id: "Abdl", code: "Abli", ...blight(960, 0) },
  // Blighted Gold mine: 10 gold per 1s at a full crew of 5, in a 200-unit ring.
  Abgm: { id: "Abgm", code: "Abgm", target: "passive", targetFlags: [], levelData: [lvl({ data: [10, 1, 5, 200] })] },
  // Acolyte Harvest: no capacity, no gold per trip, no damage to a tree — and `Rng1` = 200,
  // the ring's own radius seen from the worker's side.
  Aaha: { id: "Aaha", code: "Aaha", target: "none", targetFlags: [], levelData: [lvl({ castRange: 200, duration: 1 })] },
  // Unsummon: half the cost back, accumulated in steps of 50.
  Auns: { id: "Auns", code: "Auns", target: "unit", targetFlags: ["structure", "player"], levelData: [lvl({ data: [0.5, 50] })] },
  // Web: `targs1 = air,enemy,neutral`, Dur1 12 / HeroDur1 7 — Ensnare's own columns, aimed up.
  Aweb: { id: "Aweb", code: "Aweb", target: "unit", targetFlags: ["air", "enemy", "neutral"], buffArt: "", buffFx: [], targetArt: "", levelData: [lvl({ duration: 12, heroDuration: 7, castRange: 400, data: [0.6, 200, 128] })] },
  // The Obsidian Statue's two autocasts, with the columns spelled as AbilityMetaData names
  // them for the replenish family (`Arpb`,`Arpl`,`Arpm`) rather than as the SLK header does:
  //   DataA "Hit Points Gained"   DataB "Mana Points Gained"   DataE "Max Units Charged"
  //   Cast  "Maximum Units Affected"  — six, and NOT a six-second wind-up.
  // Each row leaves the OTHER bar's column empty, which is the trap: read DataA for Spirit
  // Touch and you get a handler default instead of the 3 its own Ubertip quotes.
  Arpl: { id: "Arpl", code: "Arpl", ...replenish([10, NaN, 0, NaN, 5]) },
  Arpm: { id: "Arpm", code: "Arpm", ...replenish([NaN, 3, NaN, 0, 5]) },
};
const abilities = { get: (id) => ABILITIES[id] };

// `abilities` here is UnitAbilities.slk's abilList, and `requirePlace` UnitBalance's own column.
const UNITS = {
  uaco: { id: "uaco", abilities: ["Aaha"], moveType: "foot", upgradesUsed: [], buildTime: 15, goldCost: 75, lumberCost: 0, manaRegen: 0, regenType: "blight", hpRegen: 4, requirePlace: "" },
  unpl: { id: "unpl", abilities: ["Abgl"], moveType: "foot", upgradesUsed: [], buildTime: 90, goldCost: 225, lumberCost: 0, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "" },
  uzig: { id: "uzig", abilities: ["Abgs"], moveType: "foot", upgradesUsed: [], buildTime: 50, goldCost: 150, lumberCost: 50, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "blighted" },
  ucry: { id: "ucry", abilities: ["Aweb"], moveType: "foot", upgradesUsed: [], buildTime: 0, goldCost: 215, lumberCost: 40, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "" },
  ugar: { id: "ugar", abilities: [], moveType: "fly", upgradesUsed: [], buildTime: 0, goldCost: 220, lumberCost: 30, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "", moveHeight: 240 },
  ugol: { id: "ugol", abilities: ["Abgs", "Abgm"], moveType: "foot", upgradesUsed: [], buildTime: 100, goldCost: 225, lumberCost: 210, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "" },
  // The Obsidian Statue (`UnitBalance` type = Mechanical — see the `organic` check below) and
  // a Ghoul to pour into. Both regenerate on BLIGHT, of which these worlds have none, so the
  // only thing moving either bar in the replenish checks is the pulse.
  uobs: { id: "uobs", abilities: ["Arpl", "Arpm"], classification: ["mechanical"], moveType: "foot", upgradesUsed: [], buildTime: 0, goldCost: 275, lumberCost: 40, manaRegen: 0, regenType: "blight", hpRegen: 2, requirePlace: "" },
  ugho: { id: "ugho", abilities: [], moveType: "foot", upgradesUsed: [], buildTime: 0, goldCost: 120, lumberCost: 0, manaRegen: 0, regenType: "blight", hpRegen: 2, requirePlace: "" },
  // A Human Farm — the dispel half of the same mechanism.
  hhou: { id: "hhou", abilities: ["Abds"], moveType: "foot", upgradesUsed: [], buildTime: 35, goldCost: 80, lumberCost: 20, manaRegen: 0, regenType: "none", hpRegen: 0, requirePlace: "" },
};
const unitReg = { get: (id) => UNITS[id] };
// A tech registry that has never heard of anything. Not the same as passing NO registry:
// handing SimWorld one is what gives it a live `world.tech`, which these tests need. So it
// has to answer every question the sim actually asks of it — and the three it asks are not
// the three a stub reaches for first. `satisfies` runs on every unit census, `requirements`
// on every techMeets (so: every cast, and every autocast tick), and `producesUnits` when a
// building morphs. Leave one out and nothing fails at construction; it throws mid-tick, deep
// inside TechState. The answers below are what the real TechRegistry gives for an id it does
// not know: nothing is gated, and a unit answers for itself alone.
const techReg = {
  requirements: () => [],
  satisfies: (unitId) => [unitId],
  producesUnits: () => false,
  get: () => undefined,
  has: () => false,
  all: () => [],
};
const upgradeReg = { get: () => undefined, has: () => false, all: () => [] };

function newWorld(w = 256, h = 256) {
  const grid = new PathingGrid({ width: w, height: h, flags: new Uint8Array(w * h) }, [0, 0]);
  return new SimWorld(grid, 1, abilities, undefined, unitReg, techReg, upgradeReg);
}

const base = (over) => ({
  owner: 0, team: 0, facing: 0, mana: 0, maxMana: 0, hpRegen: 0, turnRate: 0.6, scale: 1,
  armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [],
  sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800, flying: false,
  mechanical: false, invulnerable: false, race: "undead", isBuilding: false, foodCost: 0,
  goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
  canFlee: true, targetedAs: "ground", deathTime: 2, name: "", worker: null,
  depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
  ...over,
});

/** An Acolyte, with `Aaha`'s profile: no capacity, no gold per trip, and a ring to kneel in. */
const acolyte = (id, x, y) => base({
  id, typeId: "uaco", x, y, hp: 230, maxHp: 230, speed: 220, radius: 16, name: "Acolyte",
  worker: { gold: true, lumber: false, harvestAbility: "Aaha", lumberCapacity: 0, baseLumberCapacity: 0, lumberPerChop: 0, chopPeriod: 1, goldPerTrip: 0, damagesTree: false, deliversInPlace: false, minesInRing: true, carryGold: 0, carryLumber: 0 },
});

const BUILT = (x, y) => ({ constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "point", rallyTargetId: 0, producesUnits: false });
const RISING = (x, y, left) => ({ ...BUILT(x, y), constructionLeft: left, buildTimeTotal: left });

/** Run a blight bloom out: `Abgl`'s 960 is 15 steps of 64 at 0.08s. */
const bloom = (world) => { for (let i = 0; i < 40; i++) world.tickBlight(0.08); };

// ---------------------------------------------------------------------------------------
console.log("Blight is TERRAIN — painted once by whatever grew it, and it stays painted");
{
  const world = newWorld();
  const zig = world.add(base({ id: 1, typeId: "uzig", x: 2000, y: 2000, hp: 600, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), BUILT(2000, 2000));
  check("nothing is blighted before it finishes", world.blight === null || world.blight.count === 0);
  bloom(world);
  check("a finished Ziggurat blights its 768", world.isBlighted(2000 + 640, 2000));
  check("…and stops there", !world.isBlighted(2000 + 1024, 2000));

  // The bloom is 64 units every 0.08s, not an instant disc — the purple wash players watch
  // spread out from a new building.
  const w2 = newWorld();
  w2.add(base({ id: 1, typeId: "uzig", x: 2000, y: 2000, hp: 600, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), BUILT(2000, 2000));
  w2.tickBlight(0.08);
  check("one step in, only the first 64 is rotted", !w2.isBlighted(2000 + 640, 2000));
  bloom(w2);
  check("…and 12 steps later the whole 768 is", w2.isBlighted(2000 + 640, 2000));

  // Painted, not projected: knocking the Ziggurat down leaves the ground as it left it.
  zig.hp = 0;
  bloom(world);
  check("the rot outlives the building that grew it", world.isBlighted(2000 + 640, 2000));

  // …and the dispel is the SAME mechanism with DataB = 0, carried by every non-Undead
  // building in the game.
  world.add(base({ id: 2, typeId: "hhou", x: 2000, y: 2000, hp: 500, maxHp: 500, speed: 0, radius: 48, isBuilding: true, race: "human", name: "Farm" }), BUILT(2000, 2000));
  bloom(world);
  check("a Human Farm finishing on it scrubs the rot", !world.isBlighted(2000 + 640, 2000));

  // …but only once the source is gone. A LIVE Undead building re-asserts its own disc, which
  // is the mechanical form of "blight can be dispelled by your enemies once the building that
  // generated it has been destroyed or unsummoned".
  const w3 = newWorld();
  w3.add(base({ id: 1, typeId: "unpl", x: 2000, y: 2000, hp: 1500, maxHp: 1500, speed: 0, radius: 64, isBuilding: true, name: "Necropolis" }), BUILT(2000, 2000));
  bloom(w3);
  w3.add(base({ id: 2, typeId: "hhou", x: 2000, y: 2000, hp: 500, maxHp: 500, speed: 0, radius: 48, isBuilding: true, race: "human", name: "Farm" }), BUILT(2000, 2000));
  bloom(w3);
  check("a live Necropolis takes its ground straight back", w3.isBlighted(2000 + 640, 2000));
}

console.log("The trees on it turn sickly, and stay so when the blight is gone");
{
  const world = newWorld();
  const near = world.addTree(2600, 2000), far = world.addTree(3200, 2000);
  world.setBlight(2000, 2000, 768, true);
  check("a tree the blight reaches is blighted", near.blighted === true);
  check("…and one outside it is not", !far.blighted);
  world.setBlight(2000, 2000, 768, false);
  check("scrubbing the ground does not cure it", !world.isBlighted(2600, 2000) && near.blighted === true);
  check("a tree planted there afterwards is a clean one", !world.addTree(2600, 2200).blighted);
  // On clean ground, an undead worker's axe does it by itself; a Peasant's does not.
  const chopper = (id, race, x, tree) => {
    world.add(base({ id, race, typeId: "ugho", x, y: 1850, hp: 340, maxHp: 340, speed: 270, radius: 16, name: race,
      worker: { gold: false, lumber: true, lumberCapacity: 20, baseLumberCapacity: 20, lumberPerChop: 2, chopPeriod: 1, damagesTree: true, carryGold: 0, carryLumber: 0 } }));
    world.issueHarvest(id, "tree", tree.id);
  };
  const other = world.addTree(4000, 2000);
  chopper(1, "undead", 3200, far);
  chopper(2, "human", 4000, other);
  for (let i = 0; i < 100; i++) world.tick(0.05);
  check("a Ghoul's axe blights the tree it is chopping", far.blighted === true && far.hp < 50, `${far.hp}`);
  check("…a Peasant's leaves his alone", !other.blighted && other.hp < 50, `${other.hp}`);
  check("…and it is in the news of turned trees, for a player on another machine", world.drainBlightedForWire().some((t) => t.id === far.id));
}

// ---------------------------------------------------------------------------------------
console.log("`requirePlace` = blighted — the whole Undead placement rule, in one column");
{
  const world = newWorld();
  check("a Ziggurat needs rot under it", UNITS.uzig.requirePlace === "blighted");
  check("…and a Necropolis does not", UNITS.unpl.requirePlace === "");
  check("…nor a Haunted Gold Mine", UNITS.ugol.requirePlace === "");
  // A 6x6-cell Ziggurat is 192 units across; the check is per BUILD SQUARE, so half of it
  // hanging off the edge of the rot is refused.
  world.add(base({ id: 1, typeId: "uzig", x: 2000, y: 2000, hp: 600, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), BUILT(2000, 2000));
  bloom(world);
  check("a site well inside the disc is buildable", world.footprintBlighted(2000, 2000, 6, 6));
  check("…one hanging off its edge is not", !world.footprintBlighted(2000 + 704, 2000, 6, 6));
  check("…and one right outside it certainly is not", !world.footprintBlighted(2000 + 1200, 2000, 6, 6));
}

console.log("An Acolyte summons and WALKS AWAY — nothing can interrupt an Undead building");
{
  const world = newWorld();
  world.initStash(0, 500, 500);
  const zig = world.add(base({ id: 1, typeId: "uzig", x: 2000, y: 2000, hp: 60, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), RISING(2000, 2000, 10));
  world.add(acolyte(2, 2100, 2000));
  world.assignBuilder(2, 1);
  const aco = world.units.get(2);
  check("the Acolyte is released at once", aco.constructing === 0, `${aco.constructing}`);
  check("…and the structure was handed its own clock", zig.building.selfBuilds === true);
  check("…with nobody assigned to it", zig.building.builderIds.length === 0);
  // Send the Acolyte to the far side of the map and the building still rises.
  world.issueMove(2, 100, 100);
  for (let t = 0; t < 11 / 0.05; t++) world.tick(0.05);
  check("it finishes with the Acolyte long gone", zig.building.constructionLeft === 0);
  check("…at full hit points", zig.hp === zig.maxHp, `${Math.round(zig.hp)}/${zig.maxHp}`);
}

console.log("…from whichever side he came, and whatever border the building's texture has");
{
  // `12x12Simple` (Crypt) and `10x10Simple` (Altar) have a border two cells wide that is walkable and
  // only unbuildable; `6x6SimpleSolid` (Ziggurat) has none. An Acolyte walks up to the EDGE of the
  // texture, so straight on he is 96 from a Crypt's wall: he used to be sent on to it like a Peasant,
  // and the building stood still for good when he was given something else to do on the way.
  for (const [name, cells, rim] of [["Crypt", 12, 2], ["Altar of Darkness", 10, 2], ["Ziggurat", 6, 0]]) {
    const blocked = [];
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) blocked.push(x >= rim && x < cells - rim && y >= rim && y < cells - rim);
    const fp = { w: cells, h: cells, blocked, buildBlocked: blocked.map(() => true) };
    let clock = 0, done = 0;
    for (let k = 0; k < 8; k++) {
      const world = newWorld();
      world.initStash(0, 500, 500);
      world.buildHalfExtent = () => (cells * 32) / 2; // the renderer reads the texture in game
      const aco = world.add(acolyte(2, 2048 + Math.cos((k * Math.PI) / 4) * 900, 2048 + Math.sin((k * Math.PI) / 4) * 900));
      world.issueBuildNew(2, "uzig", 2048, 2048, 0, 0, true);
      for (let t = 0; t < 200 && (t < 2 || aco.moving); t++) world.tick(0.05);
      // What mapViewer's tickPendingBuild does when he gets there.
      const site = world.add(base({ id: 1, typeId: "uzig", x: 2048, y: 2048, hp: 60, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name }), RISING(2048, 2048, 10));
      stampFootprint(world.grid, fp, 2048, 2048);
      world.setPathStamp(1, fp, 2048, 2048);
      world.assignBuilder(2, 1);
      if (site.building.selfBuilds && aco.constructing === 0) clock++;
      for (let t = 0; t < 10; t++) world.tick(0.05);
      world.issueMove(2, 100, 100); // …and he is called off half a second later
      for (let t = 0; t < 11 / 0.05; t++) world.tick(0.05);
      if (site.building.constructionLeft === 0) done++;
    }
    check(`a ${name} has its own clock the moment it is laid, from all eight sides`, clock === 8, `${clock}/8`);
    check("…and finishes with him sent away at once", done === 8, `${done}/8`);
  }

  // A site standing still (one from a game saved before this) is set going by the Acolyte sent to it.
  const world = newWorld();
  const site = world.add(base({ id: 1, typeId: "uzig", x: 2000, y: 2000, hp: 60, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), RISING(2000, 2000, 30));
  world.add(acolyte(2, 2900, 2000));
  world.assignBuilder(2, 1);
  check("sent to a halted site from afar he walks there first", !site.building.selfBuilds && world.units.get(2).moving);
  for (let t = 0; t < 8 / 0.05; t++) world.tick(0.05);
  check("…and lets it go when he arrives", site.building.selfBuilds === true && world.units.get(2).constructing === 0 && site.building.stalled === false);
}

console.log("Haunted Gold Mine (`Abgm` 10 gold/s at DataC = 5 miners, in a DataD = 200 ring)");
{
  for (const crew of [1, 3, 5]) {
    const world = newWorld();
    world.initStash(0, 0, 0);
    const mine = world.addMine(4000, 4000, 12500, 128);
    world.add(base({ id: 50, typeId: "ugol", x: 4000, y: 4000, hp: 950, maxHp: 950, speed: 0, radius: 128, isBuilding: true, name: "Haunted Gold Mine" }), BUILT(4000, 4000));
    world.attachEntangled(50, mine.id, 0);
    for (let i = 0; i < crew; i++) {
      world.add(acolyte(60 + i, 4000 + 400, 4000 - 400 + i * 64));
      check(`Acolyte ${i + 1} takes the order`, world.issueHarvest(60 + i, "gold", mine.id));
    }
    const waves = new Set();
    for (let t = 0; t < 20 / 0.05; t++) {
      const before = world.stashOf(0).gold;
      world.tick(0.05);
      if (world.stashOf(0).gold !== before) waves.add(world.stashOf(0).gold - before);
    }
    const kneeling = [...world.units.values()].filter((u) => u.ringSlot > 0 && u.working).length;
    check(`${crew} Acolyte(s) kneeling in the ring`, kneeling === crew, `${kneeling}`);
    // 2 gold/sec each — the mine's 10 shared over its five stations, which is a Peasant's
    // 10-per-trip round trip exactly. Measured over the whole window, so the walk costs a
    // little; the floor allows for it.
    const rate = world.stashOf(0).gold / 20;
    check(`…paying ~${crew * 2} gold/sec`, rate > crew * 1.4 && rate <= crew * 2 + 0.5, `${rate.toFixed(2)}/s`);
    // …and always in whole waves of 10: a short crew waits longer for it, it is not paid less.
    check("…in waves of 10", waves.size === 1 && waves.has(10), [...waves].join(","));
    check("…and nobody is carrying anything", [...world.units.values()].every((u) => !u.worker || u.worker.carryGold === 0));
    check("…each on its own station", new Set([...world.units.values()].filter((u) => u.ringSlot).map((u) => u.ringSlot)).size === crew);
  }
}

console.log("…and the ring is a hard five: a sixth Acolyte is turned away");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  const mine = world.addMine(4000, 4000, 12500, 128);
  world.add(base({ id: 50, typeId: "ugol", x: 4000, y: 4000, hp: 950, maxHp: 950, speed: 0, radius: 128, isBuilding: true, name: "Haunted Gold Mine" }), BUILT(4000, 4000));
  world.attachEntangled(50, mine.id, 0);
  for (let i = 0; i < 6; i++) {
    world.add(acolyte(60 + i, 4000 + 400, 4000 - 400 + i * 48));
    world.issueHarvest(60 + i, "gold", mine.id);
  }
  for (let t = 0; t < 25 / 0.05; t++) world.tick(0.05);
  const held = [...world.units.values()].filter((u) => u.ringSlot > 0).length;
  check("five stations, and no more", held <= 5, `${held}`);
}

console.log("An Acolyte cannot mine a BARE gold mine — there is no ring until it is haunted");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  const mine = world.addMine(4000, 4000, 12500, 128);
  world.add(acolyte(1, 4300, 4000));
  check("the order is refused outright", !world.issueHarvest(1, "gold", mine.id));
  // …and once it IS haunted, the same order is taken.
  world.add(base({ id: 50, typeId: "ugol", x: 4000, y: 4000, hp: 950, maxHp: 950, speed: 0, radius: 128, isBuilding: true, name: "Haunted Gold Mine" }), BUILT(4000, 4000));
  world.attachEntangled(50, mine.id, 0);
  check("…and taken once the mine is haunted", world.issueHarvest(1, "gold", mine.id));
}

console.log("Unsummon (`Auns`) — half the cost back, in steps of 50");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  world.add(acolyte(1, 2100, 2000));
  world.add(base({ id: 2, typeId: "uzig", x: 2000, y: 2000, hp: 600, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), BUILT(2000, 2000));
  const ok = world.unsummonBuilding(world.units.get(1), world.units.get(2), 0.5, 50);
  check("the Ziggurat is unsummoned", ok && !world.units.has(2));
  // 150 gold and 50 lumber, halved to 75/25, each rounded to the nearest step of 50.
  check("…paying back half its gold, stepped", world.stashOf(0).gold === 100, `${world.stashOf(0).gold}`);
  check("…and half its lumber, stepped", world.stashOf(0).lumber === 50, `${world.stashOf(0).lumber}`);
  check("the handler is wired to the same code", typeof SPELL_HANDLERS.Auns === "function");

  // Somebody else's building is not yours to take back (`targs1 = structure,player`).
  const w2 = newWorld();
  w2.initStash(0, 0, 0);
  w2.initStash(1, 0, 0);
  w2.add(acolyte(1, 2100, 2000));
  w2.add(base({ id: 2, typeId: "uzig", owner: 1, team: 1, x: 2000, y: 2000, hp: 600, maxHp: 600, speed: 0, radius: 48, isBuilding: true, name: "Ziggurat" }), BUILT(2000, 2000));
  check("an enemy's building is refused", !w2.unsummonBuilding(w2.units.get(1), w2.units.get(2), 0.5, 50));
  check("…and it is still standing", w2.units.has(2));
}

console.log("An Acolyte kneels ON its mark, not near it (the UndeadMineCircle stations)");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  const mine = world.addMine(4000, 4000, 12500, 128);
  const host = world.add(base({ id: 50, typeId: "ugol", x: 4000, y: 4000, hp: 950, maxHp: 950, speed: 0, radius: 128, isBuilding: true, name: "Haunted Gold Mine" }), BUILT(4000, 4000));
  world.attachEntangled(50, mine.id, 0);
  const stations = world.mineRingStations(host);
  // Five of them, because `Abgm` DataC1 says five — never a count typed into the renderer.
  check("the mine publishes one station per miner", stations.length === 5, `${stations.length}`);
  check("…each at the DataD1 = 200 ring (or pushed straight out of solid ground)", stations.every(([x, y]) => Math.hypot(x - 4000, y - 4000) >= 200 - 1e-6));
  for (let i = 0; i < 3; i++) {
    world.add(acolyte(60 + i, 4000 + 400, 4000 - 400 + i * 64));
    world.issueHarvest(60 + i, "gold", mine.id);
  }
  for (let t = 0; t < 20 / 0.05; t++) world.tick(0.05);
  const crew = [...world.units.values()].filter((u) => u.ringSlot > 0 && u.working);
  check("three Acolytes arrived", crew.length === 3, `${crew.length}`);
  // EXACTLY on it: the marks are drawn from these same coordinates, so "close enough" would
  // read as three Acolytes standing beside three circles.
  const off = crew.map((u) => Math.hypot(u.x - stations[u.ringSlot - 1][0], u.y - stations[u.ringSlot - 1][1]));
  check("…each standing exactly on its own station", off.every((d) => d < 1e-6), off.map((d) => d.toFixed(1)).join(", "));
}

console.log("A worker RALLIED at a Haunted Gold Mine mines it (a ring is not a cargo hold)");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  const mine = world.addMine(4000, 4000, 12500, 128);
  world.add(base({ id: 50, typeId: "ugol", x: 4000, y: 4000, hp: 950, maxHp: 950, speed: 0, radius: 128, isBuilding: true, name: "Haunted Gold Mine" }), BUILT(4000, 4000));
  world.attachEntangled(50, mine.id, 0);
  world.add(acolyte(60, 4000 + 600, 4000));
  // The rally path (`sendToRally`) comes through here, and it used to answer a
  // building-over-a-mine with `issueGarrison` whatever kind of building it was — which a
  // Haunted Gold Mine, having no hold, refuses. The Acolyte then walked to a flag and stood.
  check("the rally order is taken", world.issueGoldWork(60, mine.id));
  check("…as a HARVEST", world.units.get(60).order === "harvest", world.units.get(60).order);
  for (let t = 0; t < 20 / 0.05; t++) world.tick(0.05);
  check("…and the Acolyte is kneeling in the ring", world.units.get(60).ringSlot > 0 && world.units.get(60).working);
  check("…with gold arriving", world.stashOf(0).gold > 0, `${Math.round(world.stashOf(0).gold)}`);
}

console.log("Return Resources — the Gather button's other face");
{
  const world = newWorld();
  world.initStash(0, 0, 0);
  world.add(base({ id: 1, typeId: "unpl", x: 2000, y: 2000, hp: 1500, maxHp: 1500, speed: 0, radius: 64, isBuilding: true, depotGold: true, depotLumber: true, name: "Necropolis" }), BUILT(2000, 2000));
  const w = world.add(acolyte(2, 2400, 2000));
  check("an empty-handed worker has nothing to return", !world.issueReturnResources(2));
  w.worker.carryGold = 10;
  check("…and a loaded one does", world.issueReturnResources(2));
  check("…heading home", world.units.get(2).order === "return", world.units.get(2).order);
}

console.log("Web (`Aweb`) — Ensnare aimed upward: pinned AND pulled to the ground");
{
  const world = newWorld();
  const fiend = world.add(
    base({ id: 1, typeId: "ucry", x: 2000, y: 2000, hp: 550, maxHp: 550, speed: 220, radius: 16, name: "Crypt Fiend" }),
    null,
    { abilities: [{ id: "Aweb", code: "Aweb", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  const gar = world.add(base({ id: 2, typeId: "ugar", owner: 1, team: 1, x: 2200, y: 2000, hp: 500, maxHp: 500, speed: 250, radius: 16, flying: true, flyHeight: 240, targetedAs: "air", name: "Gargoyle" }));
  check("it starts in the air", gar.flying && gar.flyHeight === 240 && !gar.webbed);
  check("the handler is wired", typeof SPELL_HANDLERS.Aweb === "function");
  check("the cast lands", world.issueCast(1, "Aweb", 2, 0, 0));
  for (let t = 0; t < 3 / 0.05; t++) world.tick(0.05);
  check("the Gargoyle is webbed", gar.webbed === true);
  check("…pulled down to the floor", gar.flyHeight === 0, `${gar.flyHeight}`);
  check("…and pinned where it stands", gar.speed === 0 || !gar.moving, `speed ${gar.speed}`);
  // …and it goes back up when the web expires (Dur1 = 12).
  for (let t = 0; t < 12 / 0.05; t++) world.tick(0.05);
  check("the web wears off", gar.webbed === false);
  check("…and it takes to the air again", gar.flyHeight === 240, `${gar.flyHeight}`);
  void fiend;
}

// ---------------------------------------------------------------------------------------
console.log("A replenish is an AREA pulse over up to six nearby friendlies, charged per unit");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpl", code: "Arpl", level: 1, cooldownLeft: 0, autocastOn: false }, { id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  // Eight wounded Ghouls in a line, all inside Area1 = 700. Nothing is aimed — the press is the
  // cast — so the six slots go to the six most in need, and the two least wounded (170, 160)
  // are the ones left out.
  const HP = [100, 110, 170, 120, 130, 140, 150, 160];
  const ghouls = HP.map((hp, i) => world.add(base({ id: 10 + i, typeId: "ugho", x: 2000 + 80 * (i + 1), y: 2000, hp, maxHp: 500, speed: 270, radius: 16, name: `Ghoul ${i + 1}` })));
  check("the handlers are wired", typeof SPELL_HANDLERS.Arpl === "function" && typeof SPELL_HANDLERS.Arpm === "function");
  check("the press lands, with no target", world.issueCast(1, "Arpl"));
  world.tick(0.05);
  const healed = ghouls.filter((g, i) => g.hp > HP[i] + 5).map((g) => g.name);
  check("six of the eight are replenished — Cast1 is a HEAD COUNT", healed.length === 6, `${healed.length}: ${healed.join(", ")}`);
  check("…and the two least in need of it left out", ghouls[2].hp === 170 && ghouls[7].hp === 160, `${ghouls[2].hp}/${ghouls[7].hp}`);
  check("each is restored DataA = 10 hit points", Math.abs(ghouls[0].hp - 110) < 0.5, `${ghouls[0].hp}`);
  // Cost1 = 2 for each of at most DataE = 5 of them, so a full six-unit pulse costs ten and
  // the sixth ally rides free. The cast path paid the first two before the handler ran.
  check("…and the statue paid 2 mana for five of the six", Math.abs(statue.mana - 90) < 0.1, `${statue.mana}`);
}

// ---------------------------------------------------------------------------------------
console.log("Spirit Touch restores DataB, and its DataA is empty on purpose");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  const banshee = world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 400, maxHp: 400, mana: 0, maxMana: 200, speed: 270, radius: 16, name: "Banshee" }));
  check("the cast lands", world.issueCast(1, "Arpm"));
  world.tick(0.05);
  // "Restores <Arpm,DataB1> mana to nearby friendly units." Three, not the ten a DataA read
  // falls through to — the bar moves by a third of what it used to.
  check("it gives DataB = 3 mana", banshee.mana >= 3 && banshee.mana < 4, `${banshee.mana}`);
  check("…and nobody else was in reach to charge for", Math.abs(statue.mana - 98) < 0.1, `${statue.mana}`);
}

// ---------------------------------------------------------------------------------------
console.log("`organic` beats `self`: a statue mends neither itself nor the one beside it");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 200, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpl", code: "Arpl", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  const other = world.add(base({ id: 2, typeId: "uobs", x: 2100, y: 2000, hp: 200, maxHp: 425, mana: 0, maxMana: 200, speed: 190, radius: 16, name: "Second Statue" }), null, { mechanical: true });
  const ghoul = world.add(base({ id: 3, typeId: "ugho", x: 2200, y: 2000, hp: 100, maxHp: 500, speed: 270, radius: 16, name: "Ghoul" }));
  // `targs1` lists `self`, and the statue is still refused — by `organic`, because
  // UnitBalance gives `uobs` type = Mechanical. The same clause is why a Meat Wagon
  // standing in the pulse gets nothing out of it.
  check("the pulse goes off for the Ghoul", world.issueCast(1, "Arpl"));
  world.tick(0.05);
  check("…and it is the only thing the pulse touched", Math.abs(ghoul.hp - 110) < 0.5 && other.hp === 200 && statue.hp === 200, `${ghoul.hp}/${other.hp}/${statue.hp}`);
}

// ---------------------------------------------------------------------------------------
console.log("Both hotkeys in one breath cast both — and only one of them may be left on");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, castPoint: 0.5, castBackswing: 0.51, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpl", code: "Arpl", level: 1, cooldownLeft: 0, autocastOn: false }, { id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  const ghoul = world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 400, maxHp: 500, mana: 0, maxMana: 200, speed: 270, radius: 16, name: "Ghoul" }));
  // The statue is walking somewhere when the player hits B and then C. Neither press is an
  // order, so it never stops — and neither press winds up, so the second does not land inside
  // the first and replace it. NO TICK between them: this is the same breath.
  world.issueMove(1, 2600, 2000);
  check("it is walking", statue.order === "move");
  check("Essence of Blight goes off", world.issueCast(1, "Arpl"));
  check("…and Spirit Touch right behind it", world.issueCast(1, "Arpm"));
  check("both landed, before a single tick", ghoul.hp === 410 && ghoul.mana === 3, `${ghoul.hp} hp / ${ghoul.mana} mana`);
  check("…paid for twice over", statue.mana === 96, `${statue.mana}`);
  check("…and the statue never broke stride", statue.order === "move");

  // The autocast slot is the engine's own, and it holds ONE. That limit is why the trick is
  // worth knowing: it binds the toggle and not the press.
  check("Essence of Blight can be left on", world.toggleAutocast(1, "Arpl") === true);
  check("…and switching Spirit Touch on switches it back off", world.toggleAutocast(1, "Arpm") === true
    && statue.abilities.find((a) => a.code === "Arpl").autocastOn === false);
}

// ---------------------------------------------------------------------------------------
console.log("Nobody short of the bar in reach: the press is refused, and nothing is paid");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 200, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpl", code: "Arpl", level: 1, cooldownLeft: 0, autocastOn: false }, { id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: false }] },
  );
  // Everything here is either full, unable to take it, or out of reach: a Banshee full on both
  // bars, a Ghoul with no mana bar at all, a wounded second statue (Mechanical — `organic`
  // refuses it, and the caster is hurt too), and a wounded caster 900 away, past Area1 = 700.
  world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 500, maxHp: 500, mana: 200, maxMana: 200, speed: 270, radius: 16, name: "Full Banshee" }));
  world.add(base({ id: 3, typeId: "ugho", x: 2150, y: 2000, hp: 500, maxHp: 500, speed: 270, radius: 16, name: "Full Ghoul" }));
  world.add(base({ id: 4, typeId: "uobs", x: 2200, y: 2000, hp: 100, maxHp: 425, mana: 0, maxMana: 200, speed: 190, radius: 16, name: "Hurt Statue" }), null, { mechanical: true });
  world.add(base({ id: 5, typeId: "ugho", x: 2900, y: 2000, hp: 100, maxHp: 500, mana: 0, maxMana: 200, speed: 270, radius: 16, name: "Far Banshee" }));
  check("Essence of Blight: \"Already at full health.\"", world.castError(1, "Arpl") === "UnitHPmaxed", `${world.castError(1, "Arpl")}`);
  check("Spirit Touch: \"Already at full mana.\"", world.castError(1, "Arpm") === "UnitManaMaxed", `${world.castError(1, "Arpm")}`);
  check("…and neither goes off", world.issueCast(1, "Arpl") === false && world.issueCast(1, "Arpm") === false);
  check("…so no mana and no cooldown were spent", statue.mana === 100 && statue.abilities.every((a) => a.cooldownLeft === 0), `${statue.mana}`);
  // One ally inside the reach short of life, another short of mana — each opens its own button,
  // and only its own.
  world.add(base({ id: 6, typeId: "ugho", x: 2300, y: 2000, hp: 450, maxHp: 500, speed: 270, radius: 16, name: "Scratched Ghoul" }));
  check("an ally short of life opens Essence of Blight", world.castError(1, "Arpl") === null, `${world.castError(1, "Arpl")}`);
  check("…but not Spirit Touch, for a unit with no mana bar", world.castError(1, "Arpm") === "UnitManaMaxed", `${world.castError(1, "Arpm")}`);
  world.add(base({ id: 7, typeId: "ugho", x: 2350, y: 2000, hp: 400, maxHp: 400, mana: 199, maxMana: 200, speed: 270, radius: 16, name: "Thirsty Banshee" }));
  check("…and one mana short of full opens Spirit Touch", world.castError(1, "Arpm") === null, `${world.castError(1, "Arpm")}`);
}

// ---------------------------------------------------------------------------------------
console.log("Both replenishes AUTOCAST — and only when somebody in reach is short of the bar");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: true }] },
  );
  // A caster at FULL LIFE and out of any fight — the unit the friendly unit-target search could
  // never pick, because it ranked allies by their hit points.
  const banshee = world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 400, maxHp: 400, mana: 200, maxMana: 200, speed: 270, radius: 16, name: "Banshee" }));
  // The statue REGENERATES mana, so "nothing was spent" is "the pool never went down on a tick",
  // not "the pool still reads 100".
  let spent = false;
  for (let i = 0; i < 40; i++) { const m = statue.mana; world.tick(0.05); if (statue.mana < m) spent = true; }
  check("with every mana bar full, Spirit Touch stays quiet", !spent, `${statue.mana}`);
  banshee.mana = 150;
  const before = statue.mana;
  for (let i = 0; i < 5; i++) world.tick(0.05);
  check("a full-health Banshee down on mana is topped up", banshee.mana > 150, `${banshee.mana}`);
  check("…and the statue paid for it", statue.mana < before - 1, `${before} -> ${statue.mana}`);
}
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 100, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpl", code: "Arpl", level: 1, cooldownLeft: 0, autocastOn: true }] },
  );
  const ghoul = world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 500, maxHp: 500, speed: 270, radius: 16, name: "Ghoul" }));
  let spent = false;
  for (let i = 0; i < 40; i++) { const m = statue.mana; world.tick(0.05); if (statue.mana < m) spent = true; }
  check("with every ally at full health, Essence of Blight stays quiet", !spent, `${statue.mana}`);
  ghoul.hp = 300;
  const before = statue.mana;
  for (let i = 0; i < 5; i++) world.tick(0.05);
  check("a wounded Ghoul is healed", ghoul.hp > 300, `${ghoul.hp}`);
  check("…and the statue paid for it", statue.mana < before - 1, `${before} -> ${statue.mana}`);
}

// ---------------------------------------------------------------------------------------
console.log("A DRAINED statue on autocast saves up for a pulse that reaches everyone");
{
  const world = newWorld();
  const statue = world.add(
    base({ id: 1, typeId: "uobs", x: 2000, y: 2000, hp: 425, maxHp: 425, mana: 2.5, maxMana: 200, speed: 190, radius: 16, mechanical: true, name: "Obsidian Statue" }),
    null,
    { mechanical: true, abilities: [{ id: "Arpm", code: "Arpm", level: 1, cooldownLeft: 0, autocastOn: true }] },
  );
  // The Destroyer is always the one furthest from full, so a statue that spent 2 mana the
  // moment it had it fed the Destroyer and nobody else, pulse after pulse.
  const destroyer = world.add(base({ id: 2, typeId: "ugho", x: 2100, y: 2000, hp: 900, maxHp: 900, mana: 0, maxMana: 400, speed: 270, radius: 16, name: "Destroyer" }));
  const banshees = [0, 1, 2, 3].map((i) => world.add(base({ id: 3 + i, typeId: "ugho", x: 2000, y: 2100 + i * 60, hp: 400, maxHp: 400, mana: 100, maxMana: 200, speed: 270, radius: 16, name: `Banshee ${i}` })));
  for (let i = 0; i < 20; i++) { statue.mana = 2.5; world.tick(0.05); }
  check("2.5 mana is not spent on the one worst off", destroyer.mana === 0, `${destroyer.mana}`);
  check("…though a press by hand still is", world.issueCast(1, "Arpm") === true && destroyer.mana === 3, `${destroyer.mana}`);
  for (let i = 0; i < 40; i++) { statue.mana = 1; world.tick(0.05); } // the cooldown runs out
  statue.mana = 10; // Cost1 = 2 for each of the five
  for (let i = 0; i < 3; i++) world.tick(0.05);
  check("ten mana restores all five of them", destroyer.mana >= 6 && banshees.every((b) => b.mana >= 103), `${destroyer.mana} / ${banshees.map((b) => b.mana.toFixed(1)).join(" ")}`);
  // Alone with one ally the price is one ally's, so nothing is held back that could be given.
  for (const b of banshees) b.mana = b.maxMana;
  for (let i = 0; i < 40; i++) { statue.mana = 1; world.tick(0.05); }
  const had = destroyer.mana;
  statue.mana = 2.5;
  for (let i = 0; i < 3; i++) world.tick(0.05);
  check("one ally short is served at the price of one", destroyer.mana >= had + 3, `${had} -> ${destroyer.mana}`);
}

console.log(failed ? `\nsim-undead: ${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
