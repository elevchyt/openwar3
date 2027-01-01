// What a player may be TOLD about ground they are not looking at.
//
// A refusal is information. A build order over a base somebody had raised in the fog was dropped
// within half a second of the click, with "Unable to build there." and the Peasant still across
// the map, because the host re-asks every pending site against the whole map: clicking a building
// about in the dark was a free scout (the developer's clip, 2026-12-31). So an order is refused
// from afar only for what its OWNER knows (`SimWorld.knownTo`, the same answer that decides what
// they are sent), and the truth is asked when the worker stands there.
//
// The same question comes up for a gold mine somebody else has claimed, for Entangle, for a worker
// sent at a mine wrapped in the dark, and for the image of an Ancient that got up and walked.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const load = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { SimWorld } = load("sim", "world.js");
const { PathingGrid } = load("sim", "pathing.js");
const { stampFootprint } = load("sim", "destructibles.js");
const { VisionSet } = load("game", "viewpoint.js");
const { GhostMemory } = load("game", "ghosts.js");
const { visibilityFor, snapshotFor } = load("game", "snapshot.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const SIZE = 256; // cells of 32: an 8192-unit field
const UNITS = {
  ogre: { abilities: [], classification: ["townhall"] },
  ugol: { abilities: ["Abgm"], classification: [] },
  etol: { abilities: [], classification: ["townhall"] },
};
const solidFp = (n) => ({ w: n, h: n, blocked: new Array(n * n).fill(true), buildBlocked: new Array(n * n).fill(true) });
const noAlliances = { sharesVisionWith: () => false, coAllied: () => null, get: () => false };

/** A world with two players' eyes on it, wired the way RtsController wires them. */
function field() {
  const grid = new PathingGrid({ width: SIZE, height: SIZE, flags: new Uint8Array(SIZE * SIZE) }, [0, 0]);
  const world = new SimWorld(grid, 1, { get: () => undefined }, undefined, { get: (id) => UNITS[id] });
  const eyes = new VisionSet(world, noAlliances, () => [], 0, 0, SIZE * 32, SIZE * 32);
  eyes.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  world.knownTo = (p, u) => eyes.knows(p, u);
  world.spotSeenBy = (p, x, y) => eyes.looksAt(p, x, y);
  const ghosts = new GhostMemory();
  world.onUprooting = (u) => ghosts.noteDestroyed(u, eyes.viewerSeats());
  const look = () => { for (const vp of eyes.rebuildAll()) ghosts.forgetSeen(vp.player, vp, (id) => world.units.get(id)); };
  return { grid, world, eyes, ghosts, look };
}

let nextId = 1;
function unit(world, over = {}) {
  const u = {
    id: nextId++, owner: 0, team: 0, hp: 220, x: 1024, y: 1024, prevX: 1024, prevY: 1024, typeId: "hpea", race: "human",
    detectRadius: 0, invisible: false, cloaked: false, uprooted: false, rootedFootprint: 0, radius: 16,
    inventory: [], buffs: [], footprint: 0, hasReservation: false, abilities: [], sightDay: 400, sightNight: 400,
    orderQueue: [], order: "idle", targetId: null, followLeaderId: null, resKind: null, resId: 0, inMine: false, inMineId: 0,
    inCombat: false, noCollision: false, stuckT: 0, stuckRetries: 0, acquireT: 0, building: null, pathStamp: null,
    rootedStamp: null, morphT: 0, rootPending: null, rootSettle: null, entanglePending: 0, entangleUproot: false,
    pendingCast: null, buildPending: null, path: [], moving: false, worker: null, devouredBy: 0,
    weapons: [], baseArmor: 0, baseMaxHp: 220, baseMaxMana: 0, baseSpeed: 270, baseSight: 1400,
    maxHp: 220, maxMana: 0, mana: 0, speed: 270, facing: 0, desiredFacing: 0, builtFacing: 0, turnRate: 0.5,
    ...over,
  };
  world.units.set(u.id, u);
  return u;
}
const peasant = (world, over) => unit(world, { worker: { gold: true, lumber: true, builds: true }, ...over });
function building(world, grid, over) {
  const fp = over.fp ?? solidFp(8);
  const b = unit(world, { owner: 1, team: 1, typeId: "ogre", building: { constructionLeft: 0, queue: [] }, radius: 72, sightDay: 900, ...over });
  stampFootprint(grid, fp, b.x, b.y);
  world.setPathStamp(b.id, fp, b.x, b.y);
  return b;
}

const FARM = solidFp(4);

console.log("a base in the fog does not refuse the click that lands on it");
{
  const { grid, world, look } = field();
  const w = peasant(world);
  const hall = building(world, grid, { x: 5120, y: 5120 });
  look();
  check("the ground is taken", world.siteFits(FARM, 5120, 5120), false);
  check("…and the player who never looked is not told", world.siteFits(FARM, 5120, 5120, 0), true);
  check("…while its own builder is", world.siteFits(FARM, 5120, 5120, 1), false);

  // The tick's own re-ask, as MapViewerScene.siteBlocked puts it.
  const blocked = (_def, x, y, owner) => !world.siteFits(FARM, x, y, owner);
  const order = { defId: "hhou", x: 5120, y: 5120, gold: 80, lumber: 20, paid: true };
  w.buildPending = { ...order };
  w.orderQueue = [{ kind: "buildnew", ...order }];
  check("the pending build and the queued one both stand", world.dropBlockedBuilds(w.id, blocked), 0);

  w.x = 4800; w.y = 5120; // the Peasant comes within sight of the hall
  look();
  check("seen, both are dropped", world.dropBlockedBuilds(w.id, blocked), 2);
  check("…and both prices come back", [world.stashOf(0).gold, world.stashOf(0).lumber], [160, 40]);

  w.x = 1024; w.y = 1024;
  look();
  check("walked away from, it is remembered and still refuses", world.siteFits(FARM, 5120, 5120, 0), false);
  world.units.delete(hall.id);
}

console.log("\nonly the hidden building is left out of account");
{
  const { grid, world, look } = field();
  peasant(world);
  building(world, grid, { x: 5120, y: 5120 });
  look();
  stampFootprint(grid, solidFp(2), 5120, 5120); // a tree's kind of stamp: everybody knows the map
  check("a tree under the same site still refuses it", world.siteFits(FARM, 5120, 5120, 0), false);
  check("bare ground beside it does not", world.siteFits(FARM, 5216, 5120, 0), true);
  grid.flags[(5120 / 32) * SIZE + 5248 / 32] = 0x08; // unbuildable terrain
  check("nor is unbuildable terrain forgiven", world.siteFits(FARM, 5248, 5120, 0), false);
  check("the hidden stamps are counted cell by cell", world.unseenOnSite(0, FARM, 5120, 5120).build.size, 64);
  check("…and there are none for the player who owns it", world.unseenOnSite(1, FARM, 5120, 5120), null);
}

console.log("\na player with no eyes of their own knows everything");
{
  const { grid, world, look } = field();
  const b = building(world, grid, { x: 5120, y: 5120 });
  look();
  check("nothing is hidden from a slot nobody seated", world.knownTo(7, b), true);
}

console.log("\na gold mine claimed in the dark");
{
  const { grid, world, look } = field();
  const acolyte = peasant(world);
  const mine = { id: 1, x: 5120, y: 5120, gold: 12500, radius: 128, entangledBy: 0 };
  world.mines.set(1, mine);
  const at = (known) => !!world.hauntTarget("ugol", 5120, 5120, 0, known ? 0 : -1);
  building(world, grid, { x: 5760, y: 5120, sightDay: 900 });
  look();
  check("an unseen hall beside it claims it in truth", at(false), false);
  check("…and says nothing to the click", at(true), true);

  acolyte.x = 5500; acolyte.y = 4900;
  look();
  check("with the hall in sight the click is refused", at(true), false);

  const f2 = field();
  const scout = peasant(f2.world);
  const m2 = { ...mine };
  f2.world.mines.set(1, m2);
  peasant(f2.world, { owner: 1, team: 1, inMine: true, inMineId: 1, x: 5120, y: 5120, sightDay: 400 });
  const at2 = () => !!f2.world.hauntTarget("ugol", 5120, 5120, 0, 0);
  f2.look();
  check("a worker inside it, unseen, says nothing either", at2(), true);
  scout.x = 5120; scout.y = 4900;
  f2.look();
  check("…until somebody is looking at the mine", at2(), false);
}

console.log("\na worker sent at a mine wrapped in the dark walks to it");
{
  const { grid, world, look } = field();
  const w = peasant(world);
  const mine = { id: 1, x: 5120, y: 5120, gold: 12500, radius: 128, entangledBy: 0 };
  world.mines.set(1, mine);
  mine.entangledBy = building(world, grid, { x: 5120, y: 5120, typeId: "ugol" }).id;
  let walked = null;
  world.issueMove = (id, x, y) => { walked = [id, x, y]; return true; };
  look();
  check("the order is taken", world.issueHarvest(w.id, "gold", 1), true);
  check("…as a walk", walked, [w.id, 5120, 5120]);
  walked = null;
  w.x = 5120; w.y = 4800;
  look();
  check("seen for what it is, it is refused where the worker stands", [world.issueHarvest(w.id, "gold", 1), walked], [false, null]);
}

console.log("\nan Ancient that walks off in the dark leaves its image behind");
{
  const { grid, world, eyes, ghosts, look } = field();
  const scout = peasant(world, { x: 5120, y: 4800 });
  const tree = building(world, grid, { x: 5120, y: 5120, typeId: "etol", ancient: true });
  const mine = eyes.viewpointFor(0);
  look();
  check("the tree is in sight", visibilityFor(mine, tree), "live");
  scout.x = 1024; scout.y = 1024;
  look();
  check("walked away from, it is remembered", visibilityFor(mine, tree), "remembered");

  // The uproot branch of toggleRoot: tell, then flip.
  world.onUprooting(tree);
  tree.uprooted = true;
  tree.x = 2560; tree.y = 5120; // over ground the scout never saw
  look();
  const image = () => ghosts.ghostsFor(0).map((g) => [g.id, g.x, g.y]);
  check("the walking tree itself is hidden", visibilityFor(mine, tree), "omit");
  check("its image stands where it was", image(), [[tree.id, 5120, 5120]]);

  tree.x = 5120; tree.y = 4800; // …and over ground the scout HAS seen
  look();
  check("nor does it show over ground once seen", visibilityFor(mine, tree), "omit");

  tree.uprooted = false; // planted again, unseen
  look();
  check("planted somewhere new, it is a building nobody has scouted", visibilityFor(mine, tree), "omit");
  const sent = () => snapshotFor(world, mine, 0, 0, ghosts.ghostsFor(0)).units.filter((u) => u.id === tree.id).map((u) => [u.remembered, u.x, u.y]);
  check("the player is sent the image", sent(), [[true, 5120, 5120]]);

  tree.x = 2560; tree.y = 1024;
  scout.x = 2400; scout.y = 1024;
  for (const vp of eyes.rebuildAll()) void vp; // sight first, the memory's sweep after it
  check("found again, one record is sent and it is the tree", sent(), [[false, 2560, 1024]]);
  look();
  check("…and the old image goes", image(), []);
}

console.log("\na tree that uproots while you watch leaves nothing");
{
  const { grid, world, ghosts, look } = field();
  peasant(world, { x: 5120, y: 4800 });
  const tree = building(world, grid, { x: 5120, y: 5120, typeId: "etol", ancient: true });
  look();
  world.onUprooting(tree);
  check("no image", ghosts.ghostsFor(0), []);
}

console.log("\na client's copy of an Ancient takes its footprint with it");
{
  const { grid, world } = field();
  const tree = building(world, grid, { x: 5120, y: 5120, typeId: "etol", ancient: true });
  tree.uprooted = true;
  world.followRootStamp(tree);
  check("the ground it left is open", world.siteFits(FARM, 5120, 5120), true);
  tree.x = 2560; tree.y = 2560; tree.uprooted = false; tree.morphT = 1;
  world.followRootStamp(tree);
  check("nothing is laid while it settles", world.siteFits(FARM, 2560, 2560), true);
  tree.morphT = 0;
  world.followRootStamp(tree);
  check("planted, it blocks where it stands", world.siteFits(FARM, 2560, 2560), false);
  tree.x = 5120; tree.y = 5120; // seen again somewhere else, never seen walking
  world.followRootStamp(tree);
  check("…and a plant nobody saw moves it", [world.siteFits(FARM, 2560, 2560), world.siteFits(FARM, 5120, 5120)], [true, false]);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
