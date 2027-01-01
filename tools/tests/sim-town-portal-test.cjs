// Headless check of the SCROLL OF TOWN PORTAL's five seconds.
//
// `AItp` is the only item ability in the whole install with a cast time — `Cast1 = 5` in
// AbilityData.slk, and every other `AI*` row is 0 — and Blizzard's own page says exactly what
// those five seconds are (classic.battle.net/war3/basics/townportalscrolls.shtml):
//
//   "When a Hero activates a Town Portal scroll they become invulnerable. During the
//    channeling, the Hero cannot do any action (such as move, attack, use any other item nor
//    his spell). Any nearby units are not invulnerable so they can still be destroyed. After a
//    short casting period (5 sec. cast time) the Hero will then transport with the surviving
//    units."
//
//   "You can also double click on the Town Portal Scroll which will automatically select the
//    highest (allied) Town Hall as a transport destination." … "Don't double click on your Town
//    Portal unless you want to go back to your Hall."
//
// Four clauses, each pinned below, and each of which an instant teleport gets wrong:
// the invulnerability (which is why a scroll is an escape rather than a gamble), the lock,
// "under no circumstances can the town portal be aborted once started", and **"the surviving
// units"** — the party is whoever is still standing when the clock runs out, not who was there
// when it was pressed.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const lvl = (over = {}) => ({
  cost: 0, cooldown: 0, duration: 0, heroDuration: 0, castRange: 0, area: 0, castTime: 0,
  data: D(), dataStr: [], buffs: [], summon: "", ...over,
});
const ability = (id, over = {}) => ({
  id, code: id, isHero: false, isItem: true, levels: 1, reqLevel: 0, levelSkip: 0,
  target: "none", targetFlags: [], autocast: false, name: id, icon: "", hotkey: "",
  researchHotkey: "", buttonX: 0, buttonY: 0, learnX: 0, learnY: 0, research: false,
  tips: [], uberTips: [], researchTip: "", researchUberTip: "",
  missileArt: "", targetArt: "", targetAttach: [], casterArt: "", specialArt: "", effectArt: "",
  areaArt: "", fxArt: "", effectSound: "", buffFx: [], buffArt: "", buffEffectArt: "",
  buffSpecialArt: "", lightning: [], animNames: [], order: "", orderOn: "", orderOff: "",
  levelData: [lvl()], ...over,
});

// `[AItp] targs1=structure,vuln,invu  Cast1=5  Area1=1100  Rng1=99999  DataA1=90  DataB1=1`
// — the row, verbatim. `Area1` is the party radius and `DataA1` the party cap.
const TP_TARGS = ["air", "ground", "friend", "self", "organic", "vuln", "invu"];
const ABILITIES = new Map([
  ["AItp", ability("AItp", {
    target: "point", targetFlags: TP_TARGS,
    levelData: [lvl({ castTime: 5, area: 1100, castRange: 99999, data: D(90, 1) })],
  })],
  // A map that has edited the cast away — the instant path still has to work.
  // `[AImt] code=AHmt targs1=ground,structure,vuln,invu,player,neutral,ally Area1=800
  // DataA1=24 DataB1=3` — the Staff of Teleportation, which is Mass Teleport on an item.
  ["AImt", ability("AImt", {
    code: "AHmt", target: "unit", targetFlags: ["ground", "structure", "friend", "vuln", "invu"],
    levelData: [lvl({ area: 800, castRange: 99999, data: D(24, 3) })],
  })],
  ["AItq", ability("AItq", {
    code: "AItp", target: "point", targetFlags: TP_TARGS,
    levelData: [lvl({ castTime: 0, area: 1100, castRange: 99999, data: D(90, 1) })],
  })],
]);
const item = (id, abil) => ({
  id, name: id, description: "", icon: "", tip: "", hotkey: "", buttonX: -1, buttonY: -1,
  model: "", scale: 1, gold: 350, lumber: 0, level: 3, classType: "Charged", abilities: [abil],
  charges: 1, cooldownGroup: "AItp", usable: true, perishable: true, powerup: false,
  droppable: true, sellable: true, pawnable: true, pickRandom: false, maxHp: 75,
  stockMax: 1, stockRegen: 120, stockStart: 0,
});
const ITEMS = new Map([["stwp", item("stwp", "AItp")], ["stwq", item("stwq", "AItq")], ["stel", { ...item("stel", "AImt"), charges: 0, perishable: false, cooldownGroup: "AImt" }]]);
// `buffType = "townhall"` is what a Town Portal resolves to — UnitData's own category, so a
// Great Hall, a Necropolis and a Tree of Life all answer without a per-race list.
const DEF = { priority: 0, buffType: "", abilities: [], upgradesUsed: [], classification: [], moveHeight: 0, defUp: 2, foodUsed: 0 };
const BUILDINGS = {
  htow: { ...DEF, priority: 6, buffType: "townhall" },
  hbar: { ...DEF, priority: 9, buffType: "factory" },
};
const UNITS = { get: (id) => BUILDINGS[id] ?? DEF, has: (id) => id in BUILDINGS };

// A tech registry that has never heard of anything, which is not the same as passing none:
// handing SimWorld one is what gives it a live `world.tech`, and it is asked all three of
// these mid-tick. See tools/tests/sim-undead-test.cjs, where this shape is argued.
const TECH = {
  requirements: () => [], satisfies: (id) => [id], producesUnits: () => false,
  get: () => ({ makeitems: [], sellitems: [], sellunits: [], trains: [], researches: [], builds: [], upgrade: [], revive: false }),
  has: () => false, all: () => [],
};
const UPGRADES = { get: () => undefined, has: () => false, all: () => [] };

const N = 256;
const newWorld = () =>
  new SimWorld(new PathingGrid({ width: N, height: N, flags: new Uint8Array(N * N).fill(0x40) }, [0, 0]), 1,
    { get: (id) => ABILITIES.get(id), has: (id) => ABILITIES.has(id), buffFx: () => [] },
    { get: (id) => ITEMS.get(id), has: (id) => ITEMS.has(id) },
    UNITS, TECH, UPGRADES);

let world = newWorld();
let nextId = 1;

// Units go in through `world.add`, the real door — so every internal field (including the
// portal channel's own) is initialised the way the sim initialises it, rather than by a
// fixture that has to be kept in step with SimUnit by hand.
const spec = (over) => ({
  owner: 0, team: 0, facing: 0, mana: 0, maxMana: 0, hpRegen: 0, manaRegen: 0, turnRate: 0.6,
  scale: 1, armor: 0, armorType: "medium", defUp: 0, weapon: null, weapons: [], oldWeapons: [],
  sight: 1400, nsight: 800, baseSight: 1400, sightDay: 1400, sightNight: 800, flying: false,
  mechanical: false, invulnerable: false, race: "human", isBuilding: false, foodCost: 0,
  goldCost: 0, lumberCost: 0, abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
  canFlee: true, targetedAs: "ground", deathTime: 2, name: "", worker: null,
  depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0,
  typeId: "hfoo", hp: 1000, maxHp: 1000, speed: 270, radius: 16, ...over,
});
const BUILT = (x, y) => ({ constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0,
  lumberCost: 0, queue: [], rallyX: x, rallyY: y, rallyKind: "point", rallyTargetId: 0, producesUnits: false });

const soldier = (x, y, over = {}) => world.add(spec({ id: nextId++, x, y, ...over }));
const heroAt = (x, y) => world.add(spec({ id: nextId++, typeId: "Hamg", x, y, isHero: true, name: "Archmage" }));
const hall = (x, y, owner = 0) =>
  world.add(spec({ id: nextId++, typeId: "htow", x, y, owner, hp: 1500, maxHp: 1500, speed: 0,
    radius: 48, isBuilding: true, name: "Town Hall" }), BUILT(x, y));
const give = (u, itemId) => { u.inventory[0] = { id: nextId++, itemId, charges: 1, cooldownLeft: 0 }; return u; };
const step = (secs) => { for (let i = 0; i < Math.round(secs * 60); i++) world.tick(1 / 60); };

let failed = 0;
/** Tick until `done()` or the clock runs out; true if it happened. */
const runUntil = (done, seconds = 30) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) { world.tick(1 / 60); if (done()) return true; }
  return false;
};
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${want}, got ${got}`}`);
}
/** "Is it standing at that spot" — with a tolerance, because a teleport lands a unit on the
 *  nearest free cell that fits its footprint rather than on the hall's own centre pixel. */
const at = (what, u, x, y) => {
  const d = Math.hypot(u.x - x, u.y - y);
  const ok = d <= 400;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want within 400 of (${x}, ${y}), got (${Math.round(u.x)}, ${Math.round(u.y)}) — ${Math.round(d)} away`}`);
};

/** …and the other way round: it did NOT arrive at that spot. */
const away = (what, u, x, y) => {
  const d = Math.hypot(u.x - x, u.y - y);
  const ok = d > 2000;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want nowhere near (${x}, ${y}), got (${Math.round(u.x)}, ${Math.round(u.y)}) — ${Math.round(d)} away`}`);
};

console.log("\n-- the five seconds ---------------------------------------------------------");

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000);
  // Used on the HERO HIMSELF: the nearest hall of the user, as a double-click takes.
  check("the scroll is accepted", world.useItem(h.id, 0, h.id, h.x, h.y), true);
  at("…and it does NOT teleport on the press", h, 6000, 6000);
  check("…it starts a five-second channel", h.portalLeft, 5);
  // The charge waits for the ARRIVAL: the portal cannot be aborted, but it can fail (its hall
  // knocked down inside the five seconds), and a scroll that took nobody anywhere is not used
  // up. The press starts the cooldown and nothing more (SimUnit.portalItem).
  check("…and the scroll is still in hand while it channels", h.inventory[0]?.itemId, "stwp");

  step(1);
  at("a second in, it is still standing there", h, 6000, 6000);
  check("…invulnerable", h.invulnerable, true);
  check("…rooted (speed 0)", h.speed, 0);
  // The lock every order path already consults. A hero mid-portal takes no orders at all.
  check("…and it refuses a move order", world.issueMove(h.id, 2000, 2000), false);
  check("…and an attack-move", world.issueAttackMove(h.id, 2000, 2000), false);
  check("…and it is still ON the field, not vanished", world.units.has(h.id), true);

  step(4.2);
  at("after five seconds it is at the hall", h, 1000, 1000);
  check("…and THEN the scroll is used up", h.inventory[0], null);
  check("…no longer channelling", h.portalLeft, 0);
  check("…and mortal again", h.invulnerable, false);
  check("…and able to move again", h.speed > 0, true);
}

console.log("\n-- nothing else, while it is channelling ------------------------------------");

{
  // "During the channeling, the Hero cannot do any action (such as move, attack, USE ANY OTHER
  // ITEM nor his spell)." The order lock (castLocked) is only a third of that sentence; the
  // other two thirds are the item door and the spell door, and both are reachable WITHOUT
  // going through an order — `Authority` calls `useItem` directly, and the command card asks
  // `itemReadyError`.
  world = newWorld();
  const h = heroAt(6000, 6000);
  h.inventory[0] = { id: nextId++, itemId: "stwp", charges: 1, cooldownLeft: 0 };
  h.inventory[1] = { id: nextId++, itemId: "stwp", charges: 1, cooldownLeft: 0 }; // a second scroll
  hall(1000, 1000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  check("it is channelling", h.portalLeft, 5);
  check("a second item cannot be pressed", world.useItem(h.id, 1, 0, h.x, h.y), false);
  check("…and the card is told so, silently", world.itemReadyError(h.id, 1), "");
  check("…and the second scroll is still in the belt", !!h.inventory[1], true);
  step(5.2);
  check("…and once it lands, the belt works again", world.itemReadyError(h.id, 1), null);
}

console.log("\n-- it takes the SURVIVING units --------------------------------------------");

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000);
  const lives = soldier(6200, 6000);
  const dies = soldier(6300, 6000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(1);
  // "Any nearby units are not invulnerable so they can still be destroyed."
  check("a soldier standing beside the channelling hero is NOT invulnerable", dies.invulnerable, false);
  dies.hp = 0;
  step(4.2);
  at("the hero went", h, 1000, 1000);
  at("…and so did the survivor", lives, 1000, 1000);
  at("…while the one that died did not", dies, 6300, 6000);
}

console.log("\n-- where it goes ------------------------------------------------------------");

{
  // The double-click rule: the hall nearest THE USER. A hero fleeing beside its own expansion
  // must not run past it to reach the main base.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000); // main base, far away
  hall(5200, 6000); // the expansion it is standing next to
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(5.2);
  at("double-clicked, it goes to the user's NEAREST hall", h, 5200, 6000);
}
{
  // …and the one-click form still aims: click near a hall, go to that one.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000);
  hall(5200, 6000);
  world.useItem(h.id, 0, 0, 1100, 1000); // a click on the main base
  step(5.2);
  at("clicked on a hall, it goes to THAT one", h, 1000, 1000);
}
{
  // WHERE round the hall: the spot itself, up to 1000 from its middle and no further (the 1.30.4
  // client, tools/items-lab K "aimed").
  const near = (what, u, x, y, by) => check(what, Math.hypot(u.x - x, u.y - y) <= by, true);
  const portal = (x, y, more = () => {}) => {
    world = newWorld();
    const h = give(heroAt(8000, 8000), "stwp");
    hall(4000, 4000);
    more();
    return { h, ok: world.useItem(h.id, 0, 0, x, y) };
  };
  for (const [x, y] of [[4700, 4000], [4000, 3200], [4999, 4000], [3300, 4700]]) {
    const { h, ok } = portal(x, y);
    check(`aimed ${Math.round(Math.hypot(x - 4000, y - 4000))} from the hall, it is taken`, ok, true);
    step(5.2);
    near("…and he stands on that very spot", h, x, y, 48);
  }
  let men;
  const { h } = portal(4700, 4000, () => { men = [soldier(8100, 8000), soldier(8000, 8100), soldier(7900, 8000)]; });
  step(5.2);
  near("his men land round the spot too, not round the hall", men[0], 4700, 4000, 200);
  near("…every one", men[2], 4700, 4000, 200);
  near("…with him in the middle", h, 4700, 4000, 48);
  const far = portal(5001, 4000);
  check("aimed 1001 from the hall, it is refused", far.ok, false);
  check("…with nothing started", far.h.portalLeft, 0);
  check("…the scroll kept", far.h.inventory[0]?.itemId, "stwp");
  check("…and the line said", world.itemPointRefusal(far.h.id, 0, 5001, 4000), "Nottownhall");
  check("…which a spot in reach does not draw", world.itemPointRefusal(far.h.id, 0, 4999, 4000), null);
  const own = portal(8000, 8000);
  check("aimed at the ground under his own feet, far from any hall, it is refused too", own.ok, false);
}
{
  // "If no valid location can be found, the units will be teleported to an area around the town hall."
  world = newWorld();
  const h = give(heroAt(8000, 8000), "stwp");
  hall(4000, 4000);
  const [cx, cy] = world.grid.worldToCell(4900, 4000);
  for (let y = cy - 24; y <= cy + 24; y++) for (let x = cx - 24; x <= cx + 24; x++) world.grid.flags[y * world.grid.width + x] |= 0x02;
  world.useItem(h.id, 0, 0, 4900, 4000);
  step(5.2);
  at("aimed at a spot with no ground near it, he lands by the hall", h, 4000, 4000);
  check("…and not on the cliff", Math.hypot(h.x - 4900, h.y - 4000) > 500, true);
}
{
  // A hall of somebody else's is not a destination.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(5200, 6000, 1); // the ENEMY's, and much nearer
  hall(1000, 1000, 0);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(5.2);
  at("it never ports to somebody else's hall", h, 1000, 1000);
}
{
  // No hall at all: the click is refused before the charge is spent — the game's own error.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  check("with no hall standing, the sim refuses it", world.itemUseError(h.id, 0, 0), "Notownportalhalls");
}
{
  // The hall dies DURING the channel. Nothing can abort the portal, so the hero simply finishes
  // the five seconds where it stands — and is mortal again at the end of them.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  const home = hall(1000, 1000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(1);
  home.hp = 0;
  step(4.2);
  at("the hall died mid-channel: the hero stays put", h, 6000, 6000);
  check("…and is mortal again", h.invulnerable, false);
  check("…and KEEPS the scroll — it took nobody anywhere", h.inventory[0]?.charges, 1);
}
{
  // …but with ANOTHER hall standing the army goes on to that one, and the scroll is spent. OURS, kept
  // on purpose: the 1.30.4 client ends the cast there and then and keeps the scroll (docs/items.md).
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  const home = hall(1000, 1000);
  hall(3000, 3000);
  world.useItem(h.id, 0, home.id, home.x, home.y);
  step(1);
  home.hp = 0;
  step(4.2);
  at("the hall died with another standing: on to that one", h, 3000, 3000);
  check("…and the scroll is spent", h.inventory[0], null);
}
{
  // …and a scroll with charges to spare keeps every one of them, then spends exactly one when
  // a second press does arrive.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  h.inventory[0].charges = 2;
  const home = hall(1000, 1000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(1);
  home.hp = 0;
  step(4.2);
  check("a failed portal spends no charge", h.inventory[0]?.charges, 2);
  hall(1500, 1500);
  h.inventory[0].cooldownLeft = 0;
  if (h.itemCooldowns) h.itemCooldowns.clear();
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(5.2);
  at("a portal that arrives…", h, 1500, 1500);
  check("…spends one", h.inventory[0]?.charges, 1);
}

console.log("\n-- a gatherer on the job is left on the job ---------------------------------");

// Liquipedia (Scroll_of_Town_Portal): the scroll "does not teleport worker units (Peasants,
// Peons, Wisps, Ghouls, and Acolytes) that were ordered to harvest Lumber or Gold." The rule is
// about the ORDER, not about the unit type — which is why the list is worth nothing as a list:
// a Ghoul is on it and is not a `Peon` in UnitBalance at all, and the GOBLIN SHREDDER is not on
// it and is exactly the same case. `SimWorld.atWork` is that predicate, and it is asked of
// every traveller alike.
//
// What it is FOR: a base is very often inside the scroll's 1100, and a teleport that scoops up
// the harvesting crew answers the emergency by wrecking the economy that pays for the next army.
{
  const HARVEST = { id: "Ahr3", code: "Ahrl", level: 1, cooldownLeft: 0, autocastOn: false };
  const chopper = (x, y, over = {}) => world.add(spec({
    id: nextId++, typeId: "ngir", x, y, name: "Goblin Shredder", abilities: [HARVEST],
    worker: { gold: false, lumber: true, harvestAbility: "Ahr3", lumberCapacity: 200,
      baseLumberCapacity: 200, lumberPerChop: 10, chopPeriod: 1.35, goldPerTrip: 0,
      damagesTree: true, deliversInPlace: false, minesInRing: false, carryGold: 0, carryLumber: 0 },
    ...over,
  }));

  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  const home = hall(1000, 1000);
  home.depotLumber = true; // …so a full load has somewhere to be carried
  const tree = world.addTree(6400, 6000, undefined, 0);
  // Three units inside the circle: one shredder chopping, one shredder standing about, and a
  // peasant carrying its load home (`return` is the other half of the round trip).
  const working = chopper(6300, 6000);
  const spare = chopper(6100, 6200);
  const hauling = chopper(5900, 6300, { typeId: "hpea", name: "Peasant", isPeon: true });
  world.issueHarvest(working.id, "lumber", tree.id);
  world.issueHarvest(hauling.id, "lumber", tree.id);
  hauling.worker.carryLumber = 200; // it fills on its first swing and sets off for the hall
  check("the shredder is on the trees", working.order, "harvest");
  check("…and the peasant sets off home with its load", runUntil(() => hauling.order === "return", 20), true);

  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(5.2);
  at("the hero went", h, 1000, 1000);
  at("…and the idle shredder went with it, like any other troop", spare, 1000, 1000);
  at("…while the one on the trees stayed in the forest", working, 6300, 6000);
  check("…still holding its job", working.order, "harvest");
  away("…and the peasant walking a load home is still walking it", hauling, 1000, 1000);
  check("…still carrying it", hauling.order, "return");
}

console.log("\n-- a ward stays where it was planted (issue #208) ----------------------------");

{
  // A ward is a planted gadget, not a troop, and neither `[AItp]` nor `[AHmt]` names the `ward`
  // target kind. A scroll pressed beside the Sentry Ward watching a creep camp used to carry the
  // ward home with the army.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000);
  const troop = soldier(6200, 6000);
  const ward = soldier(6100, 6100, { typeId: "oeye", name: "Sentry Ward", speed: 0 });
  ward.ward = true; // UnitBalance `type` = "ward" — what the unit registry sets in a real match
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(5.2);
  at("the hero went", h, 1000, 1000);
  at("…and the soldier with it", troop, 1000, 1000);
  at("…while the ward stayed where it was planted", ward, 6100, 6100);
}

console.log("\n-- a Staff of Teleportation holds its target, and is broken by a stun ---------");

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stel");
  const dest = soldier(1000, 1000);
  check("the staff is accepted", world.useItem(h.id, 0, dest.id, dest.x, dest.y), true);
  check("…it starts the three-second wait", h.portalLeft, 3);
  world.issueMove(dest.id, 3000, 1000);
  step(1);
  check("the unit it is aimed at cannot move meanwhile", dest.speed, 0);
  at("…and has not", dest, 1000, 1000);
  check("…while the caster is NOT invulnerable (that is the scroll's alone)", h.invulnerable, false);
  step(2.2);
  at("after the wait the caster is at the target", h, 1000, 1000);
  check("…and the target walks again", dest.speed > 0, true);
}

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stel");
  const dest = soldier(1000, 1000);
  world.useItem(h.id, 0, dest.id, dest.x, dest.y);
  step(1);
  h.buffs.push({ kind: "stun", group: "stun", timeLeft: 2, total: 2, sourceId: 0, value: 0, value2: 0, art: "", fx: [], buffId: "BPSE", delay: 0 });
  step(0.1);
  check("a stunned caster's teleport is broken", h.portalLeft, 0);
  check("…and the target is let go", dest.speed > 0, true);
  step(4);
  at("…and nobody went anywhere", h, 6000, 6000);
}

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stel");
  const dest = soldier(1000, 1000);
  world.useItem(h.id, 0, dest.id, dest.x, dest.y);
  step(1);
  h.buffs.push({ kind: "root", group: "ensnare", timeLeft: 2, total: 2, sourceId: 0, value: 1, value2: 0, art: "", fx: [], buffId: "Beng", delay: 0 });
  step(0.1);
  check("…and so is a ROOTED one's", h.portalLeft, 0);
}

{
  // …while the SCROLL cannot be broken at all: "under no circumstances can the town portal be
  // aborted once started" — a stun pushed onto the hero by force changes nothing.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwp");
  hall(1000, 1000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  step(1);
  h.buffs.push({ kind: "stun", group: "stun", timeLeft: 2, total: 2, sourceId: 0, value: 0, value2: 0, art: "", fx: [], buffId: "BPSE", delay: 0 });
  step(4.2);
  at("the scroll goes through regardless", h, 1000, 1000);
}

console.log("\n-- a disable on the CASTER breaks a Staff of Teleportation, one on the target does not --");

// The caster's half is the developer's rule: "anything that alters the state of the unit and
// disables it from moving must cancel teleportation". The target's is FunnyWarcraft3's "Everything
// about Staff of Teleportation", 0:08-1:17: sixteen spells on it, and the caster arrives. Each
// buff is pushed in the shape its spells.ts handler applies it (`Acyc` is a stun of group
// "cyclone" beside an invuln, Impale's toss a stun of group IMPALE_AIR_GROUP, Ensnare a root).
const buff = (kind, group, buffId) => ({ kind, group, timeLeft: 2, total: 2, sourceId: 0, value: kind === "root" ? 1 : 0, value2: 0, art: "", fx: [], buffId, delay: 0 });
const DISABLES = [
  ["Sleep", (u) => u.buffs.push(buff("sleep", "sleep", "BUsl"))],
  ["Cyclone", (u) => { u.buffs.push(buff("stun", "cyclone", "Bcyc")); u.buffs.push(buff("invuln", "cyclone", "Bcyc")); }],
  ["Ensnare", (u) => u.buffs.push(buff("root", "ensnare", "Beng"))],
  ["Impale", (u) => u.buffs.push(buff("stun", "impaleAir", "BUim"))],
  ["Hex", (u) => u.buffs.push(buff("hex", "hex", "BOhx"))],
  ["PauseUnit", (u) => { u.paused = true; }],
];
for (const who of ["caster", "target"]) {
  for (const [name, apply] of DISABLES) {
    world = newWorld();
    const h = give(heroAt(6000, 6000), "stel");
    const dest = soldier(1000, 1000);
    world.useItem(h.id, 0, dest.id, dest.x, dest.y);
    step(1);
    apply(who === "caster" ? h : dest);
    step(0.1);
    if (who === "target") {
      check(`${name} on the target breaks nothing`, h.portalLeft > 0, true);
      step(2.5);
      at("…and the caster arrives", h, 1000, 1000);
      continue;
    }
    check(`${name} on the ${who} breaks the teleport`, h.portalLeft, 0);
    check("…and the target is no longer held", world.isTeleportTarget(dest.id), false);
    step(4);
    at("…and nobody went anywhere", h, 6000, 6000);
  }
}

{
  // A Kodo Beast swallowing the unit the staff is aimed at: no body left to arrive at.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stel");
  const dest = soldier(1000, 1000);
  const kodo = soldier(1060, 1000, { owner: 1, team: 1, typeId: "okod", name: "Kodo Beast" });
  world.useItem(h.id, 0, dest.id, dest.x, dest.y);
  step(1);
  world.devourInternal(kodo, dest);
  step(0.1);
  check("a DEVOURED target breaks the teleport", h.portalLeft, 0);
  step(4);
  at("…and the caster stayed home", h, 6000, 6000);
}

console.log("\n-- the target has no actions for the wait --------------------------------------");

{
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stel");
  const dest = give(heroAt(1000, 1000), "stwp");
  world.useItem(h.id, 0, dest.id, dest.x, dest.y);
  step(0.5);
  check("the target is reported as held (its command card is emptied)", world.isTeleportTarget(dest.id), true);
  check("…the caster is not a target", world.isTeleportTarget(h.id), false);
  check("…a move order to it is refused", world.issueMove(dest.id, 3000, 1000), false);
  check("…its items are locked", world.itemsLockedFor(dest.id), true);
  check("…and pressing one does nothing", world.useItem(dest.id, 0, 0, dest.x, dest.y), false);
  check("…while it stands still", dest.speed, 0);
  step(2.7);
  check("after the wait it is free again", world.isTeleportTarget(dest.id), false);
  check("…takes orders", world.issueMove(dest.id, 3000, 1000), true);
  check("…and may use its items", world.itemsLockedFor(dest.id), false);
}

console.log("\n-- a map that edits the cast away -------------------------------------------");

{
  // `Cast1` is data like any other. With it at 0 the scroll is instant, as it was before the
  // channel existed — no channel to be invulnerable in, and no five seconds to wait.
  world = newWorld();
  const h = give(heroAt(6000, 6000), "stwq");
  hall(1000, 1000);
  world.useItem(h.id, 0, h.id, h.x, h.y);
  at("with Cast1 = 0 it teleports on the press", h, 1000, 1000);
  check("…with no channel", h.portalLeft, 0);
  check("…and the scroll is spent by the arrival", h.inventory[0], null);
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
