// Headless check of the MINIMAP queries (docs/multiplayer.md Phase E items 3 and 3b).
//
// Item 3 changed `dots()`/`creepCamps()` from walking the local client's render records to
// walking `sim.units`, and shipped with no test at all: they lived on `RtsController`, `rts.ts`
// imports `mdx-m3-viewer`, and the sim build cannot load it. The browser check proved only
// "nothing regressed", because on Echo Isles every model has loaded by the time the client is
// in-game, so "units I drew" and "units that exist" are the same set and the change is invisible.
//
// Item 3b moved them to `src/game/minimapView.ts` precisely so the property that MATTERS can be
// pinned: these answer for a viewpoint whose client rendered nothing. That is the case the whole
// move exists for and the one a single running client can never show.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { VisionSet } = require(join(REPO, ".sim-build", "src", "game", "viewpoint.js"));
const { minimapDots, hiddenFor, CreepCamps, minimapIcons, ICON_GOLD_MINE, ICON_NEUTRAL_BUILDING, dotsFromSnapshot } = require(join(REPO, ".sim-build", "src", "game", "minimapView.js"));
const { snapshotFor } = require(join(REPO, ".sim-build", "src", "game", "snapshot.js"));
const { SnapshotIndex } = require(join(REPO, ".sim-build", "src", "game", "renderView.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const noAlliances = { sharesVisionWith: () => false, coAllied: () => false };
/** A unit with every flag hiddenFor() reads, defaulted to "plainly visible". */
const unit = (o) => ({
  // `radius` is SimUnit's collision radius (0 = none). Every real unit carries one, and a
  // building's fog test reads it (`Viewpoint.fogHides` → `VisionMap.bestStateAt`).
  id: 0, owner: 0, team: 0, x: 0, y: 0, hp: 100, sight: 1400, radius: 0,
  inMine: false, insideBuild: false, inBurrow: false, devouredBy: 0, vanished: false, hidden: false,
  neutralPassive: false, invisible: false, cloaked: false, isCreep: false, level: 0,
  guardX: 0, guardY: 0, flying: false, building: null, weapons: [], ...o,
});

// A world seeded with units, and viewpoints that have never rendered anything — which is the
// point: no render records exist here at all, because there is no renderer.
function worldOf(units) {
  const m = new Map();
  for (const u of units) m.set(u.id, u);
  return { units: m, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
}

console.log("the minimap answers for a viewpoint that has rendered nothing");
{
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100 }),
    unit({ id: 2, owner: 1, team: 1, x: 900, y: 900 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  set.setStartFog("revealall"); // take fog out of the question; team membership is what is under test

  const p0 = minimapDots(world, set.viewpointFor(0));
  const p1 = minimapDots(world, set.viewpointFor(1));
  // This is the assertion item 3 could not make. Player 1's dots are computed on a machine that
  // drew nothing for player 1 — under the old `this.entries` walk this list was empty.
  check("player 0 sees both units", p0.length, 2);
  check("player 1 sees both units too (revealed)", p1.length, 2);
  check("…and the owners come back, not just positions", p0.map((d) => d.owner).sort(), [0, 1]);
}

console.log("\nyour own team survives the fog; the enemy does not");
{
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100, sightDay: 200 }),
    unit({ id: 2, owner: 1, team: 1, x: 900, y: 900, sightDay: 200 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  // Each sees only the ground around itself: the other side's unit is out in the dark.
  set.rebuildAll();
  const p0 = minimapDots(world, set.viewpointFor(0));
  check("player 0 sees its OWN unit, and not the enemy out in the dark", p0.map((d) => d.owner), [0]);
  const p1 = minimapDots(world, set.viewpointFor(1));
  check("and player 1 sees only its own", p1.map((d) => d.owner), [1]);
  // …walk away from it and the own unit's dot stays; the enemy's would not.
  world.units.get(1).x = 600;
  set.rebuildAll();
  check("an own unit is on the minimap wherever it walks", minimapDots(world, set.viewpointFor(0)).map((d) => d.x), [600]);
}

// "Reduces a target enemy unit's armor by 4 and gives vision of that unit" ([Afae] Ubertip): the
// caster sees the ground round the burning unit, out to the BUFF's radius (SimBuff.sight), until
// the buff is gone.
console.log("\nan enemy under your Faerie Fire is seen out in the fog, by you and nobody else");
{
  const lit = { group: "faeriefire", kind: "armor", reveals: { owner: 0, team: 0 }, sight: 300 };
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100, sightDay: 200 }),
    unit({ id: 2, owner: 1, team: 1, x: 900, y: 900, sightDay: 600, buffs: [lit] }),
    unit({ id: 3, owner: 2, team: 2, x: 100, y: 900, sightDay: 200 }),
    unit({ id: 4, owner: 1, team: 1, x: 700, y: 900, sightDay: 200 }),
    unit({ id: 5, owner: 1, team: 1, x: 500, y: 900, sightDay: 200 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }, { player: 2, team: 2 }]);
  set.rebuildAll();
  check("the caster's owner sees it, and who stands within its radius — not all the unit itself sees", minimapDots(world, set.viewpointFor(0)).map((d) => d.x), [100, 900, 700]);
  check("a third player does not", minimapDots(world, set.viewpointFor(2)).map((d) => d.owner), [2]);
  world.units.get(2).buffs = [];
  set.rebuildAll();
  check("…and it is gone with the buff", minimapDots(world, set.viewpointFor(0)).map((d) => d.owner), [0]);
}

// …except on ground nobody has EXPLORED, where only a 0-sight unit of ours can stand (anything
// that sees lifts the mask under itself). Measured on the real 1.30.4 client (2026-12-19): a
// 0-sight Footman of Player 0's on unexplored ground is drawn neither on the map nor on the
// minimap — With Courage to Battle's alchemy table, shut in a dungeon not yet opened.
console.log("\na 0-sight unit of ours on unexplored ground gets no dot (real client)");
{
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100, sightDay: 200 }),
    unit({ id: 2, owner: 0, team: 0, x: 900, y: 900, sightDay: 0, sightNight: 0 }),
    unit({ id: 3, owner: 0, team: 0, x: 150, y: 100, sightDay: 0, sightNight: 0 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }]);
  set.rebuildAll();
  const vp = set.viewpointFor(0);
  check("it lifts no mask of its own", vp.hasExplored(world.units.get(2)), false);
  check("so it is neither drawn nor clickable", [vp.fogHides(world.units.get(2)), vp.fogBlocksClick(world.units.get(2))], [true, true]);
  check("and has no dot — while one on explored ground keeps its", minimapDots(world, vp).map((d) => d.x).sort(), [100, 150]);
}

// FIXED (docs/multiplayer.md Phase E item 3c), and the fix waited on a measurement rather than
// on an argument. `Viewpoint.fogHides` already returns false for your own team, so the
// `|| u.team === vp.team` clause in minimapDots was never about fog — the only thing it could
// override was the VIEWPOINT-INDEPENDENT half of hiddenFor, which meant a friendly unit inside a
// gold mine or a burrow painted a dot at the spot it walked in from.
//
// The developer drove the real client and reported: no dot. So `isOffField` is now tested
// first and on its own, and the own-team clause does only the fog job it reads like.
console.log("\na unit that is off the field gets no dot, not even its owner's (item 3c)");
{
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0, inBurrow: true }),
    unit({ id: 2, owner: 0, team: 0, inMine: true }),
    unit({ id: 3, owner: 1, team: 1, inBurrow: true }),
    unit({ id: 4, owner: 0, team: 0, insideBuild: true }),
    unit({ id: 5, owner: 0, team: 0, devouredBy: 9 }),
    unit({ id: 6, owner: 0, team: 0, vanished: true }),
    unit({ id: 7, owner: 0, team: 0, x: 400, y: 400 }), // plainly on the field — the control
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  set.rebuildAll(); // the control has looked about it, as every unit with sight has
  const vp = set.viewpointFor(0);
  check("hiddenFor still says the burrowed friendly is hidden", hiddenFor(vp, world.units.get(1)), true);
  // Measured against the real client: a mining peasant's dot disappears while it is inside and
  // comes back when it pops out. Same for every other way of being off the field.
  check("all five off-field friendlies are gone from the minimap", minimapDots(world, vp).length, 1);
  check("…and the one left is the unit actually standing on the map", minimapDots(world, vp)[0].x, 400);
  check("an ENEMY inside a burrow gets no dot either", minimapDots(world, vp).every((d) => d.owner === 0), true);
  // `hideOnMinimap` (unitUI "Hide Minimap Display"): Risk Europe sets it on every unit and draws
  // its own marks, so a dot of ours beside one would be a second, wrong one.
  world.units.get(7).hideOnMinimap = true;
  check("a type that asks for no dot has none, on its owner's screen either", minimapDots(world, vp), []);
}

console.log("\nunits nobody can see are hidden for everyone, whatever the fog says");
{
  const set = new VisionSet(worldOf([]), noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }]);
  set.setStartFog("revealall");
  const vp = set.viewpointFor(0);
  // These are viewpoint-INDEPENDENT: a unit in a mine or a burrow (or hidden by a script) is off the map for
  // everybody, and conflating them with fog is what made Entry.hidden unusable for anyone else.
  for (const flag of ["inMine", "insideBuild", "inBurrow", "vanished", "hidden"]) {
    check(`${flag} hides it even under reveal-all`, hiddenFor(vp, unit({ [flag]: true })), true);
  }
  check("devoured hides it too", hiddenFor(vp, unit({ devouredBy: 7 })), true);
  check("…and a plain unit is not hidden", hiddenFor(vp, unit({})), false);
}

console.log("\nneutral-passive furniture never gets a dot");
{
  const world = worldOf([
    unit({ id: 1, owner: 0, team: 0 }),
    unit({ id: 2, owner: 15, team: 15, neutralPassive: true, x: 500, y: 500 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }]);
  set.setStartFog("revealall");
  check("the shop is not a dot", minimapDots(world, set.viewpointFor(0)).length, 1);
}

console.log("\ncreep camps cluster by guard post and step aside when seen");
{
  // Two creeps 200 apart (one camp, CAMP_LINK is 600) and a third 5000 away (its own camp).
  const world = worldOf([
    unit({ id: 1, isCreep: true, level: 3, x: 100, y: 100, guardX: 100, guardY: 100, owner: 12, team: -1 }),
    unit({ id: 2, isCreep: true, level: 4, x: 300, y: 100, guardX: 300, guardY: 100, owner: 12, team: -1 }),
    unit({ id: 3, isCreep: true, level: 9, x: 5000, y: 5000, guardX: 5000, guardY: 5000, owner: 12, team: -1 }),
  ]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }]);
  const vp = set.viewpointFor(0);
  const camps = new CreepCamps(world);
  // The lobby's "explored" start is what makes a camp marker public in the first place (see the
  // unexplored block below). The clustering is what is under test here.
  set.setStartFog("explored");

  const m = camps.markers(vp).sort((a, b) => a.x - b.x);
  check("two camps, not three creeps", m.length, 2);
  check("the near pair combined their levels", m[0].level, 7);
  check("…and the marker sits between their guard posts", m[0].x, 200);
  check("the lone creep is its own camp", m[1].level, 9);

  // A camp with a creep you can SEE yields — the creep speaks for itself, and dots() is already
  // drawing it. Showing both at once is the bug this rule exists to prevent.
  set.setStartFog("revealall");
  check("a visible camp shows no marker", camps.markers(vp).length, 0);

  // Killing the whole camp removes it for good — ONCE these eyes have been there to see it.
  // (revealall goes off; start-explored is sticky, so the viewpoint still knows the map and the
  // surviving camp still rates a marker.)
  set.setStartFog(null);
  world.units.delete(1);
  world.units.delete(2);
  check("cleared with nobody looking: the marker stands", camps.markers(vp).map((c) => c.level).sort((a, b) => a - b), [7, 9]);
  set.setStartFog("revealall"); // eyes on the empty ground
  camps.markers(vp);
  set.setStartFog(null);
  check("…and is gone for good once seen", camps.markers(vp).map((c) => c.level), [9]);
}

// A camp cleared inside the fog is somebody else's news. Dropping its marker the moment the
// last creep died told a start-explored minimap where an opponent's army was standing RIGHT NOW
// — the scouting the fog exists to make you go and do.
console.log("\na camp cleared in the fog keeps its marker until you go and look");
{
  const creeps = [
    unit({ id: 1, isCreep: true, level: 3, x: 100, y: 100, guardX: 100, guardY: 100, owner: 12, team: -1 }),
    unit({ id: 2, isCreep: true, level: 4, x: 300, y: 100, guardX: 300, guardY: 100, owner: 12, team: -1 }),
  ];
  // Two viewpoints: player 0 is far away, player 1 is the one doing the creeping.
  const scout = unit({ id: 3, owner: 0, team: 0, x: 7000, y: 7000, sightDay: 1400 });
  const raider = unit({ id: 4, owner: 1, team: 1, x: 200, y: 100, sightDay: 1400 });
  const world = worldOf([...creeps, scout, raider]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  set.setStartFog("explored"); // the lobby mode camp markers exist under at all
  const far = set.viewpointFor(0);
  const near = set.viewpointFor(1);
  const camps = new CreepCamps(world);
  far.rebuild([]);
  near.rebuild([]);

  // The far player gets the marker; the raider is standing in the camp, so for it the creeps
  // themselves are the dots and the marker steps aside.
  check("the far player is shown the camp", camps.markers(far).length, 1);
  check("the raider sees the creeps instead", camps.markers(near).length, 0);
  world.units.delete(1);
  world.units.delete(2); // the raider clears it, in the far player's fog
  far.rebuild([]);
  near.rebuild([]);
  check("the player who cleared it sees it go", camps.markers(near).length, 0);
  check("the player across the map is told nothing", camps.markers(far).length, 1);

  // Walk over and look: NOW it goes, and stays gone after walking away again.
  scout.x = 200;
  scout.y = 100;
  far.rebuild([]);
  check("standing in the empty camp: gone", camps.markers(far).length, 0);
  scout.x = 7000;
  scout.y = 7000;
  far.rebuild([]);
  check("…and it does not come back", camps.markers(far).length, 0);

  // The memory is per viewpoint, not per camp: a third pair of eyes that never looked is
  // still shown the marker. (Same clustering object — this is what the WeakMap buys.)
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }, { player: 2, team: 2 }]);
  const other = set.viewpointFor(2);
  set.setStartFog("explored");
  check("another player who never looked still has it", camps.markers(other).length, 1);

  // …and NO FOG ON THE GROUND is looking at it. `watching` asks `fogBlocksAt`, which is the
  // fog's own answer and not a unit's: with the fog switched off (`FogEnable(false)`, the
  // option, the dev `?fog=` flag) every explored cell reads Visible, so the player can see
  // there is nothing standing there and the marker goes — no scout required.
  set.setFogEnabled(false);
  check("fog off: the empty camp is plainly empty", camps.markers(other).length, 0);
  set.setFogEnabled(true);
  check("…and knowing it is sticky, as ever", camps.markers(other).length, 0);
}

// ISSUE #71. A camp marker is a difficulty rating for a camp you have NOT fought — map-public
// knowledge of the same kind as the loading-screen preview, not a memory of something you
// scouted. Under normal WC3 fog the map is not public, so there are no markers at all, and
// walking into a camp does not earn its dot: the creeps themselves are the only thing that shows.
console.log("\nunder normal fog a creep camp never rates a marker, discovered or not (#71)");
{
  const creeps = [
    unit({ id: 1, isCreep: true, level: 3, x: 100, y: 100, guardX: 100, guardY: 100, owner: 12, team: -1 }),
    unit({ id: 2, isCreep: true, level: 4, x: 300, y: 100, guardX: 300, guardY: 100, owner: 12, team: -1 }),
  ];
  const scout = unit({ id: 3, owner: 0, team: 0, x: 200, y: 100, sightDay: 1400 });
  const world = worldOf([...creeps, scout]);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }]);
  const vp = set.viewpointFor(0);
  const camps = new CreepCamps(world);

  check("black ground: no marker", camps.markers(vp).length, 0);
  vp.rebuild([]); // the scout is standing in the camp — it is now explored, and seen
  check("standing in it: still no marker (the creeps are the dots)", camps.markers(vp).length, 0);
  scout.x = 7000; // walk away: explored, no longer visible — the old rule painted a dot here
  scout.y = 7000;
  vp.rebuild([]);
  check("walked away again: STILL no marker", camps.markers(vp).length, 0);
  // …and the gate is the match setting, not the fog: hand the same viewpoint the map and the
  // markers come back. That is where they were always meant to come from.
  set.setStartFog("explored");
  check("a match played start-explored keeps its markers", camps.markers(vp).length, 1);
}

// Minimap GLYPHS. Phase D asked "should these be fog-gated?", Phase E item 4 closed it as "no
// gate, measured against the real client", and ISSUE #71 reopened and settled it the other way:
// that measurement was taken under the dev default `?dev&fog=explored`, where the whole map is
// explored from tick 0 and any gate is invisible. Under normal fog the real client shows
// no mine, no tavern and no fountain until you have been there — and once you have, the glyph
// stays put, because `explored` is sticky. So the gate is EXPLORED, not VISIBLE.
console.log("\nminimap glyphs appear on discovery and stay (#71)");
{
  const world = {
    ...worldOf([
      unit({ id: 1, owner: 15, team: 15, neutralPassive: true, building: {}, typeId: "ntav", x: 700, y: 700 }),
      unit({ id: 2, owner: 15, team: 15, neutralPassive: true, building: {}, typeId: "nhut", x: 800, y: 800 }),
      unit({ id: 3, owner: 1, team: 1, building: {}, typeId: "hkee", x: 900, y: 900 }),
    ]),
    mines: new Map([[1, { x: 300, y: 300 }]]),
  };
  const registry = { get: (id) => ({ ntav: { minimapIcon: true }, nhut: { minimapIcon: false }, hkee: { minimapIcon: true } })[id] };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }]);
  const vp = set.viewpointFor(0);

  // Nothing explored, nothing revealed, no rebuild — the fog is as black as it gets.
  check("nothing is on the minimap over black ground", minimapIcons(world, registry, vp).length, 0);

  // A scout with a short leash. Only what its sight has actually covered appears.
  const scout = unit({ id: 9, owner: 0, team: 0, x: 20, y: 1000, sightDay: 200 });
  world.units.set(9, scout);
  vp.rebuild([]);
  check("a scout in the far corner reveals none of them", minimapIcons(world, registry, vp).length, 0);
  scout.x = 300;
  scout.y = 300; // standing on the mine (the tavern at 700,700 is 565 away — outside 200)
  vp.rebuild([]);
  const found = minimapIcons(world, registry, vp);
  check("the gold mine appears once explored", found.filter((i) => i.icon === ICON_GOLD_MINE).length, 1);
  check("…and only it — the tavern is still black ground", found.length, 1);

  // Sticky: walk away and the glyph stays. This is the half that makes it a MAP MEMORY rather
  // than a live sighting, and the reason the gate is `explored` and not `visible`.
  scout.x = 20;
  scout.y = 1000;
  vp.rebuild([]);
  check("walking away does not take the mine glyph back", minimapIcons(world, registry, vp).filter((i) => i.icon === ICON_GOLD_MINE).length, 1);

  // Now hand the viewpoint the whole map, which is what the other two rules are about.
  set.setStartFog("explored");
  const all = minimapIcons(world, registry, vp);
  check("the tavern draws too (nbmmIcon set)", all.filter((i) => i.icon === ICON_NEUTRAL_BUILDING).length, 1);
  check("the murloc hut does not (no nbmmIcon)", all.some((i) => i.x === 800), false);
  check("an ENEMY building is not a neutral glyph", all.some((i) => i.x === 900), false);

  // Our own markers (src/ui/minimapMarkers.ts): the map's art always wins over them.
  const { ownMarker, campBeside } = require(join(REPO, ".sim-build", "src", "ui", "minimapMarkers.js"));
  const tavern = all.find((i) => i.icon === ICON_NEUTRAL_BUILDING), mine = all.find((i) => i.icon === ICON_GOLD_MINE);
  const no = () => false;
  check("a tavern wears the T house", ownMarker(tavern, [], no)?.key, "houseT");
  check("both fountains wear the F", ["nfoh", "nmoo"].map((typeId) => ownMarker({ ...tavern, typeId }, [], no)?.key), ["houseF", "houseF"]);
  check("a mercenary camp wears the M, a marketplace the merchant's S", ["nmer", "nmrf", "nmrk", "ngme"].map((typeId) => ownMarker({ ...tavern, typeId }, [], no)?.key), ["houseM", "houseM", "houseS", "houseS"]);
  check("a way gate wears the W", ownMarker({ ...tavern, typeId: "nwgt" }, [], no)?.key, "houseW");
  check("a dragon roost keeps the stock house", ownMarker({ ...tavern, typeId: "ndrr" }, [], no), null);
  check("a gold mine wears ours", ownMarker(mine, [], no)?.key, "gold");
  check("…unless the map ships the file", ownMarker(mine, [], (p) => p === ICON_GOLD_MINE), null);
  check("a script's icon on the building (tile-snapped) keeps ours off it", ownMarker(tavern, [{ x: tavern.x - 127, y: tavern.y - 127 }], no), null);
  check("…and one elsewhere does not", ownMarker(tavern, [{ x: tavern.x + 600, y: tavern.y }], no)?.key, "houseT");
  const g = { x: 50, y: 50, r: 7 };
  check("a camp on a building steps clear of it", Math.round(Math.hypot(campBeside({ x: 50, y: 50, r: 4 }, [g], 168, 168).x - 50, campBeside({ x: 50, y: 50, r: 4 }, [g], 168, 168).y - 50) * 10), 88);
  check("a camp well away from it stays where it is", (({ x, y }) => [x, y])(campBeside({ x: 70, y: 50, r: 4 }, [g], 168, 168)), [70, 50]);
  check("…and it never leaves the picture", campBeside({ x: 50, y: 166, r: 4 }, [{ ...g, y: 166 }], 168, 168).y < 168, true);
}

// ---------------------------------------------------------------------------------------
// Item 10c: a CLIENT draws its minimap dots from the AoI snapshot it was sent, not from its
// own sim + local fog. The load-bearing property is that the two produce the SAME dots for the
// same viewer — a client renders the authority's answer, and byte-for-byte it is the host's.
// ---------------------------------------------------------------------------------------

/** A SnapshotWorld from the same units (snapshotFor needs mines/items/time; the minimap ones
 *  don't matter to dots). */
const snapWorld = (units) => {
  const m = new Map();
  for (const u of units) m.set(u.id, u);
  return { units: m, mines: new Map(), items: new Map(), timeOfDay: 12, dawnDusk: true, stashOf: () => ({ gold: 0, lumber: 0 }) };
};

console.log("\nthe client's snapshot dots equal the host's sim+fog dots — revealed");
{
  const units = [
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100 }), // own — a dot
    unit({ id: 2, owner: 0, team: 0, x: 200, y: 200, inMine: true }), // own but off-field — no dot
    unit({ id: 3, owner: 15, team: 15, neutralPassive: true, x: 300, y: 300 }), // furniture — no dot
    unit({ id: 4, owner: 1, team: 1, x: 400, y: 400 }), // an enemy in the open — a dot
  ];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  set.setStartFog("revealall"); // everything visible: the snapshot carries all four
  const vp = set.viewpointFor(0);

  const fromSim = minimapDots(worldOf(units), vp);
  const fromSnap = dotsFromSnapshot(snapshotFor(snapWorld(units), vp, 0, 1).units);
  // THE check. If dotsFromSnapshot re-applied fog it would need a viewpoint it does not have;
  // the bugs it CAN have are dropping the neutral-passive or the off-field skip, and either
  // puts a dot in the snapshot list that the sim list does not have.
  check("client dots match host dots exactly", fromSnap, fromSim);
  check("and it is the two on-field, non-furniture units", fromSim.map((d) => `${d.x}:${d.owner}`), ["100:0", "400:1"]);
}

console.log("the client is shown no more than the authority sent — fogged");
{
  const units = [
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100 }), // own — always on the minimap
    unit({ id: 2, owner: 1, team: 1, x: 5000, y: 5000 }), // enemy far in the black — fogged
    unit({ id: 3, owner: 1, team: 1, building: { constructionLeft: 0 }, x: 6000, y: 6000 }), // never-seen enemy building
  ];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  // No revealall; one rebuild, so our unit has lit the ground around itself and nothing more.
  // The fog is black out there, so both the fogged enemy and the unseen building are dropped by
  // the sim minimap AND are absent from the snapshot entirely.
  set.rebuildAll();
  const vp = set.viewpointFor(0);
  const fromSim = minimapDots(worldOf(units), vp);
  const fromSnap = dotsFromSnapshot(snapshotFor(snapWorld(units), vp, 0, 1).units);
  check("a fogged enemy is a dot on neither side", fromSnap, fromSim);
  check("only the own unit shows", fromSim.map((d) => d.owner), [0]);
  // And the maphack guard: the snapshot the client draws from never CONTAINED the fogged
  // enemy, so no client-side code — correct or tampered — can turn it into a dot.
  const sent = snapshotFor(snapWorld(units), vp, 0, 1).units.map((u) => u.id);
  check("the fogged units were never sent", [sent.includes(2), sent.includes(3)], [false, false]);
}

// Item 10c-2c: a CLIENT decides whether to draw a MODEL from the payload it was sent, not from
// its own fog grid -- the same rule as the dots above, applied to the units themselves. The
// property is again an EQUALITY, and it is the only thing that makes the switch safe: if
// `hiddenFromSnapshot` and `hiddenFor` ever disagree, a client either loses a unit the host is
// drawing or draws one the host is hiding, and the second of those is a maphack.
// ---------------------------------------------------------------------------------------

console.log("\nthe client hides exactly what the host's fog hides");
{
  const units = [
    unit({ id: 1, owner: 0, team: 0, x: 100, y: 100 }), // own, in the open
    unit({ id: 2, owner: 0, team: 0, x: 150, y: 150, inMine: true }), // own but off-field: SENT, still not drawn
    unit({ id: 3, owner: 1, team: 1, x: 5000, y: 5000 }), // enemy in the black: never sent
    unit({ id: 4, owner: 1, team: 1, x: 200, y: 200 }), // enemy under our eyes
    unit({ id: 5, owner: 1, team: 1, x: 260, y: 260, invisible: true }), // undetected: never sent
    unit({ id: 6, owner: 15, team: 15, neutralPassive: true, x: 300, y: 300 }), // furniture, in sight
  ];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  const vp = set.viewpointFor(0);
  vp.rebuild([]);

  const idx = new SnapshotIndex();
  idx.update(snapshotFor(snapWorld(units), vp, 0, 1));

  // THE check. The host asks its grid; the client asks the payload; the frame is the same.
  check("client hides exactly what the host hides", units.map((u) => idx.hidden(u.id)), units.map((u) => hiddenFor(vp, u)));
  // ...and the equality is not the trivial one. Without this line a `hidden()` that always
  // returned true would pass above only if `hiddenFor` also did -- pin the actual answers.
  check("and that is a real mix, not hide-everything", units.map((u) => hiddenFor(vp, u)), [false, true, true, false, true, false]);
  // The off-field case is the one that cannot ride on absence: the snapshot deliberately SENDS
  // a mining worker to its own owner (a Burrow has to be able to list its garrison), so the
  // client is holding the record and must still refuse to draw it.
  check("the mining worker WAS sent, and is still not drawn", [idx.unit(2) !== undefined, idx.hidden(2)], [true, true]);
  // The maphack guard, restated for models: the fogged and the invisible are not in the payload
  // at all, so no client-side code -- correct or tampered -- can put them on screen.
  check("the fogged and the invisible were never sent", [idx.unit(3), idx.unit(5)], [undefined, undefined]);
}

console.log("a building you have SEEN keeps its image on the client too");
{
  // WC3 leaves the last-seen structure standing in the fog, which is the case `fogHides`
  // deliberately answers "draw" to -- and the reason the send rule is three-valued. A client
  // that treated "not currently visible" as "do not draw" would delete enemy buildings off the
  // player's screen the moment a scout walked away.
  const scout = unit({ id: 1, owner: 0, team: 0, x: 200, y: 200 });
  const hall = unit({ id: 2, owner: 1, team: 1, x: 300, y: 300, building: { constructionLeft: 0 } });
  const units = [scout, hall];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  const vp = set.viewpointFor(0);
  vp.rebuild([]); // the scout is standing next to it: seen AND visible
  const watched = new SnapshotIndex();
  watched.update(snapshotFor(snapWorld(units), vp, 0, 1));
  check("watched: drawn on both sides, off a LIVE record", [hiddenFor(vp, hall), watched.hidden(2), watched.unit(2).remembered], [false, false, false]);

  scout.x = 7000; // walk away
  scout.y = 7000;
  vp.rebuild([]); // seen, no longer visible -- remembered
  const idx = new SnapshotIndex();
  idx.update(snapshotFor(snapWorld(units), vp, 0, 1));
  check("remembered: the host still draws it", hiddenFor(vp, hall), false);
  check("...and so does the client, off a redacted record", [idx.hidden(2), idx.unit(2).remembered, idx.unit(2).hp], [false, true, 0]);
}

console.log("a SMALL building standing on a cell corner is seen like any other");
{
  // VisionMap.bestStateAt took only the cells whose CENTRES fall inside the building's radius,
  // and a radius under half a 64-unit cell centred on a cell corner holds no centre at all:
  // it answered Unexplored beside the scout, `seenBuildings` never took the building and it
  // was not drawn — Founders of the North's tutorial planted its wheat (`h009`, collision 16,
  // on the 4x4 grid) onto bare ground. The building's own cell counts now.
  const scout = unit({ id: 1, owner: 0, team: 0, x: 200, y: 200 });
  const field = unit({ id: 2, owner: 1, team: 1, x: 256, y: 256, radius: 16, building: { constructionLeft: 100 } });
  const units = [scout, field];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  const vp = set.viewpointFor(0);
  vp.rebuild([]);
  check("in sight beside the scout: drawn", hiddenFor(vp, field), false);
  scout.x = 7000;
  scout.y = 7000;
  vp.rebuild([]);
  check("…and remembered once the scout walks off", hiddenFor(vp, field), false);
}

console.log("the client dims and de-bars exactly what the host's fog does (item 10c-2c-2)");
{
  // `hidden` is only half the frame. The other half is "does the viewer KNOW this unit's live
  // state, or is it an image left in the fog" -- the bit WC3 uses to grey a scouted building
  // and take its health bar away (issue #62). On the host that is `fogBlocksClick`; on a client
  // it is the payload's `remembered`, and the renderer must be able to swap one for the other.
  const scout = unit({ id: 1, owner: 0, team: 0, x: 200, y: 200 });
  const hall = unit({ id: 2, owner: 1, team: 1, x: 300, y: 300, building: { constructionLeft: 0 } });
  const grunt = unit({ id: 3, owner: 1, team: 1, x: 320, y: 320 }); // a mobile enemy, in sight
  const units = [scout, hall, grunt];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  const vp = set.viewpointFor(0);
  vp.rebuild([]);

  /** For every unit the client actually DRAWS, does the payload's `remembered` agree with the
   *  host's `fogBlocksClick`? Scoped to the drawn ones on purpose: an off-field unit is sent to
   *  its owner with `remembered: false` while `fogBlocksClick` may say anything, and the frame
   *  never reaches the question because the model is hidden. */
  const agree = (idx) =>
    units
      .filter((u) => !idx.hidden(u.id))
      .map((u) => [u.id, idx.unit(u.id).remembered === true, vp.fogBlocksClick(u)]);

  const watching = new SnapshotIndex();
  watching.update(snapshotFor(snapWorld(units), vp, 0, 1));
  check("watched: nothing is a memory on either side", agree(watching), [[1, false, false], [2, false, false], [3, false, false]]);

  scout.x = 7000; // walk away: the building stays as an image, the grunt vanishes entirely
  scout.y = 7000;
  vp.rebuild([]);
  const away = new SnapshotIndex();
  away.update(snapshotFor(snapWorld(units), vp, 0, 1));
  // The scout is our own and always live; the hall is drawn but remembered on BOTH sides; the
  // grunt was never sent, so it is not drawn and not asked about.
  check("fogged: the building is a memory on both sides, and only it", agree(away), [[1, false, false], [2, true, true]]);
  // The redaction is what makes taking the bar away the right call rather than a nicety: a
  // remembered record's hp is zeroed, so a client that drew a bar would draw an empty one over
  // every building it had ever scouted.
  check("and its live numbers came across redacted", [away.unit(2).hp, away.unit(2).maxHp], [0, 0]);
}

console.log("the illusion wash is already resolved on the wire, so the client needs no viewpoint");
{
  // `applyFogTint` used to ask `seesFor(owner)` before painting the blue wash. On a client that
  // question is already answered -- item 5 masks the bit per recipient -- and asking it again
  // would mean a client deciding for itself which units are illusions, which is the tell the
  // whole design withholds from the enemy.
  const hero = unit({ id: 1, owner: 0, team: 0, x: 100, y: 100 });
  const image = unit({ id: 2, owner: 0, team: 0, x: 140, y: 140, isIllusion: true, illusionOf: 1 });
  const units = [hero, image];
  const set = new VisionSet(worldOf(units), noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }, { player: 1, team: 1 }]);
  set.setStartFog("revealall"); // both players can see both units; only the TELL differs
  const mine = new SnapshotIndex();
  mine.update(snapshotFor(snapWorld(units), set.viewpointFor(0), 0, 1));
  const foe = new SnapshotIndex();
  foe.update(snapshotFor(snapWorld(units), set.viewpointFor(1), 1, 1));
  check("the owner's payload marks the image, so it washes blue", mine.unit(2).isIllusion, true);
  check("the enemy's payload says it is an ordinary unit", foe.unit(2).isIllusion, false);
  check("and the enemy is drawing it, not missing it", foe.hidden(2), false);
}

console.log("\ncreeps a SCRIPT makes after the start are camps too, and a respawn is a new camp");
{
  // A map that places no creeps at all (DotA: every neutral is a CreateUnit, thirty seconds in).
  const units = [];
  const world = worldOf(units);
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 8192, 8192);
  set.seat([{ player: 0, team: 0 }]);
  const vp = set.viewpointFor(0);
  set.setStartFog("explored");
  const camps = new CreepCamps(world);
  check("no creeps, no camps — and the list is built", camps.markers(vp).length, 0);

  const add = (u) => { world.units.set(u.id, u); camps.arrived(); };
  add(unit({ id: 1, isCreep: true, level: 3, x: 4000, y: 4000, guardX: 4000, guardY: 4000, owner: 12, team: -1 }));
  add(unit({ id: 2, isCreep: true, level: 4, x: 4200, y: 4000, guardX: 4200, guardY: 4000, owner: 12, team: -1 }));
  let m = camps.markers(vp);
  check("the two that arrived are one camp", m.map((c) => c.level), [7]);

  // A reinforcement joins the camp that is standing there.
  add(unit({ id: 3, isCreep: true, level: 2, x: 4100, y: 4100, guardX: 4100, guardY: 4100, owner: 12, team: -1 }));
  m = camps.markers(vp);
  check("a third beside them joins it", m.map((c) => c.level), [9]);

  // The camp is cleared out of sight: the marker stands (nobody watched), and then the map
  // respawns it — ONE marker, the new camp's, not the stale one underneath it.
  for (const id of [1, 2, 3]) world.units.delete(id);
  check("cleared unseen, the marker stands", camps.markers(vp).map((c) => c.level), [9]);
  add(unit({ id: 4, isCreep: true, level: 5, x: 4000, y: 4000, guardX: 4000, guardY: 4000, owner: 12, team: -1 }));
  check("respawned: one marker, at the new camp's level", camps.markers(vp).map((c) => c.level), [5]);
  check("the AI's list has the living camp", camps.all().filter((c) => c.members.some((id) => world.units.has(id))).length, 1);
}

// A Neutral Hostile STRUCTURE is a creep (issue #463: Human03 is won by destroying the creep
// player's Grain Warehouse, so it must be a real unit of the creep slot) — but a camp is the
// creatures guarding it. On its own a building would be a level-0 "camp": a marker over a
// granary, and a target for every `GetCreepCamp(0, …)` a computer asks.
console.log("\na creep structure is no camp of its own, and joins none");
{
  const building = { constructionLeft: 0 };
  const world = worldOf([
    unit({ id: 1, isCreep: true, level: 0, building, x: 4000, y: 4000, guardX: 4000, guardY: 4000, owner: 12, team: -1 }),
    unit({ id: 2, isCreep: true, level: 2, x: 100, y: 100, guardX: 100, guardY: 100, owner: 12, team: -1 }),
    unit({ id: 3, isCreep: true, level: 0, building, x: 250, y: 100, guardX: 250, guardY: 100, owner: 12, team: -1 }),
  ]);
  const camps = new CreepCamps(world);
  const all = camps.all();
  check("one camp — the creature's", all.map((c) => c.level), [2]);
  check("…whose members are the creature alone", all.map((c) => c.members), [[2]]);
}

console.log(failed ? `\nminimap: ${failed} FAILED` : "\nminimap: all checks passed");
process.exit(failed ? 1 : 0);
