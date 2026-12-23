// Headless check that terrain memory and eyewitness memory are two different facts.
//
// They were one bitmap. Nothing caught it, because every path that set one set the other —
// until the "start explored" lobby option handed out knowledge of the ground with nobody
// looking at it. Then `exploreAll()` marked every cell explored, the renderer's rule for a
// remembered BUILDING was "is this cell explored", and every opponent's town hall was on the
// minimap from turn 0 of a start-explored match. Found by booting two clients on Echo Isles
// (docs/multiplayer.md Phase D item 1), which is the only reason it was found at all: fog is
// invisible to a test that does not ask about it. So this file asks.
//
// WC3's own three fogstates name the distinction — FOG_OF_WAR_FOGGED is "explored, not seen".
// A building shows through fog because you REMEMBER it, not because the tile is grey.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { VisionMap, FogState } = require(join(REPO, ".sim-build", "src", "sim", "vision.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

// A 1024x1024 world at 64 units/cell = 16x16 cells. Origin 0 keeps world==cell*64.
const map = () => new VisionMap(0, 0, 1024, 1024);
const CELL = 64;
const cellOf = (w) => Math.floor(w / CELL);

console.log("a cell nobody has looked at");
{
  const v = map();
  check("is not explored", v.cellState(2, 2), FogState.Unexplored);
  check("has not been seen", v.hasSeen(2, 2), false);
}

console.log("\nreal sight explores AND sees");
{
  const v = map();
  v.beginFrame();
  v.reveal(128, 128, 200); // no height field installed → plain radial circle
  const [cx, cy] = [cellOf(128), cellOf(128)];
  check("the cell is Visible now", v.stateAt(128, 128), FogState.Visible);
  check("…and counts as seen", v.hasSeen(cx, cy), true);
  // Sight goes away; memory does not.
  v.beginFrame();
  check("after sight lapses it is Explored, not Visible", v.stateAt(128, 128), FogState.Explored);
  check("…and STILL counts as seen — a building stays remembered", v.hasSeen(cx, cy), true);
}

console.log("\nstart-explored gives terrain, not eyes  (the bug)");
{
  const v = map();
  v.exploreAll();
  check("far ground is Explored — grey, not black", v.stateAt(900, 900), FogState.Explored);
  check("but it was never SEEN, so no building is remembered there", v.hasSeen(cellOf(900), cellOf(900)), false);
  // The local player's own corner is no different until something of theirs looks at it.
  v.beginFrame();
  v.reveal(128, 128, 200);
  check("the corner a unit stands in IS seen", v.hasSeen(cellOf(128), cellOf(128)), true);
  check("the far corner still is not", v.hasSeen(cellOf(900), cellOf(900)), false);
}

console.log("\nfog modifiers follow the same split");
{
  const v = map();
  // FOGGED — "explored, not seen". Grey terrain, no memory of what stands on it.
  v.stampRect(0, 0, 256, 256, FogState.Explored);
  check("a FOGGED stamp explores", v.stateAt(128, 128), FogState.Explored);
  check("…and does NOT grant sight of what stands there", v.hasSeen(cellOf(128), cellOf(128)), false);

  // VISIBLE — real eyes handed out by a script (the TD showing you its whole maze).
  const w = map();
  w.stampRect(0, 0, 256, 256, FogState.Visible);
  check("a VISIBLE stamp does grant it", w.hasSeen(cellOf(128), cellOf(128)), true);

  // MASKED wipes both — re-masked ground goes properly black and forgets its buildings.
  w.stampRect(0, 0, 256, 256, FogState.Unexplored);
  check("a MASKED stamp blacks the ground again", w.stateAt(128, 128), FogState.Unexplored);
  check("…and forgets the buildings on it", w.hasSeen(cellOf(128), cellOf(128)), false);
}

console.log("\na rect stamps exactly the cells it covers  (issue #364)");
{
  // (0,0)-(256,256) is cells 0..3 on both axes; its high edges sit ON the 4th boundary.
  const v = map();
  v.stampRect(0, 0, 256, 256, FogState.Visible);
  check("its last column is lit", v.cellState(3, 0), FogState.Visible);
  check("its last row is lit", v.cellState(0, 3), FogState.Visible);
  check("the column past its +X edge is not", v.cellState(4, 0), FogState.Unexplored);
  check("the row past its +Y edge is not", v.cellState(0, 4), FogState.Unexplored);
  check("nor the corner cell past both", v.cellState(4, 4), FogState.Unexplored);
  // An edge INSIDE a cell still takes that whole cell.
  const w = map();
  w.stampRect(100, 100, 300, 300, FogState.Visible);
  check("a partly covered low cell is lit", w.cellState(1, 1), FogState.Visible);
  check("a partly covered high cell is lit", w.cellState(4, 4), FogState.Visible);
  check("the cell beyond it is not", w.cellState(5, 5), FogState.Unexplored);
}

console.log("\niseedeadpeople still shows everything");
{
  const v = map();
  v.setRevealAll(true);
  check("reveal-all reports unseen ground as seen", v.hasSeen(14, 14), true);
  v.setRevealAll(false);
  check("…and toggling it back off restores the truth", v.hasSeen(14, 14), false);
}

// --- the viewpoint registry (docs/multiplayer.md Phase D item 3) ----------------------
//
// The hazard this section exists for: mapViewer installs the fog's height field and tree
// blockers while the terrain loads, a good half-second BEFORE setLocalPlayer says who is
// playing. A viewpoint minted after that moment and handed out bare would see through every
// cliff and treeline on the map. So the SET replays world setup onto whatever it creates.
const { VisionSet } = require(join(REPO, ".sim-build", "src", "game", "viewpoint.js"));

const noWorld = { units: new Map(), isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
const noAlliances = { sharesVisionWith: () => false, coAllied: () => false };
const trees = [{ x: 320, y: 320, blockRadius: 64 }];
const setOf = () => new VisionSet(noWorld, noAlliances, () => trees, 0, 0, 1024, 1024);

console.log("\na viewpoint asked for twice is the same viewpoint");
{
  const set = setOf();
  check("same object back", set.viewpointFor(3) === set.viewpointFor(3), true);
  check("a different slot is a different object", set.viewpointFor(3) === set.viewpointFor(4), false);
}

console.log("\nworld setup reaches viewpoints created AFTER it  (the boot-order trap)");
{
  const set = setOf();
  set.initBlockers(() => 0); // flat terrain, but the field is now installed
  set.setStartFog("explored");
  // …now the lobby finally says who we are, and a fresh viewpoint is minted.
  const late = set.viewpointFor(7);
  check("the late viewpoint got the lobby's start-explored", late.vision.stateAt(900, 900), FogState.Explored);
  check("…and is still not SEEN there", late.vision.hasSeen(cellOf(900), cellOf(900)), false);
}

// The other half of the seen/explored split, and the one it is easy to get backwards: a map
// handed to you INCLUDES the furniture standing on it. Start-explored draws the shops and the
// taverns (the minimap has always drawn their glyphs — minimapIcons gates on `hasExplored`)
// while the opponent's base stays exactly as unscouted as it was.
console.log("\nstart-explored hands over the FURNITURE, not the enemy  (Viewpoint.fogHides)");
{
  const shop = { id: 1, owner: -1, team: -2, x: 900, y: 900, building: {}, neutralPassive: true };
  const foeHall = { id: 2, owner: 1, team: 1, x: 900, y: 900, building: {}, neutralPassive: false };
  const set = setOf();
  const vp = set.viewpointFor(0);
  vp.setTeam(0);
  check("normal fog: the shop is not drawn on ground nobody explored", vp.fogHides(shop), true);
  set.setStartFog("explored");
  check("start-explored: the shop IS drawn", vp.fogHides(shop), false);
  check("…but there are still no eyes on it — you cannot shop there", vp.fogBlocksClick(shop), true);
  check("…and it is drawn from MEMORY, so it is greyed like the ground", vp.showsFromMemory(shop), true);
  check("the enemy's town hall on the same cell stays hidden", vp.fogHides(foeHall), true);
}

// A building is remembered over its whole BODY. On a cliff only the near edge ever comes into
// sight: Founders of the North's watchtower (radius 72) was drawn while that edge was lit and
// vanished when the hero stepped back, because the memory was asked of its middle cell.
console.log("\na building seen only by its edge is remembered  (Viewpoint.fogHides)");
{
  // Its middle is in cell 8 (512..576) and its west edge reaches into cell 7.
  const tower = { id: 4, owner: 1, team: 1, x: 544, y: 480, radius: 72, building: {}, neutralPassive: false };
  const units = new Map();
  const scout = { id: 5, owner: 0, team: 0, x: 380, y: 480, radius: 16, hp: 1, sight: 128 };
  const vp = setOf().viewpointFor(0);
  vp.setTeam(0);
  vp.world = { units };
  check("never seen: not drawn", vp.fogHides(tower), true);
  vp.vision.beginFrame();
  vp.vision.reveal(scout.x, scout.y, scout.sight);
  units.set(tower.id, tower);
  vp.noteSeenBuildings();
  check("its middle was never in sight", vp.vision.hasSeen(cellOf(tower.x), cellOf(tower.y)), false);
  check("its edge in sight: drawn", vp.fogHides(tower), false);
  vp.vision.beginFrame();
  check("the scout gone: still drawn, from memory", vp.fogHides(tower), false);
}

// A DESTRUCTIBLE is the ground, not a garrison: once explored it is DRAWN in the fog, as the trees
// are — but the cursor finds it only in sight (the developer's rule, 2026-12-22: "must not be
// hoverable or clickable when inside the fog of war"). An attack order still reaches it there:
// RtsController.fogOrderable, which is the controller's exception and not the viewpoint's.
console.log("\na destructible in explored fog is drawn, and is not there to click  (Viewpoint.fogBlocksClick)");
{
  const crate = { id: 3, owner: -1, team: -2, x: 900, y: 900, building: null, neutralPassive: true, targetKey: "debris" };
  const set = setOf();
  const vp = set.viewpointFor(0);
  vp.setTeam(0);
  check("unexplored: the crate is not drawn", vp.fogHides(crate), true);
  check("…nor clickable", vp.fogBlocksClick(crate), true);
  set.setStartFog("explored");
  check("explored, nobody looking: drawn", vp.fogHides(crate), false);
  check("…but not clickable, nor hoverable", vp.fogBlocksClick(crate), true);
  vp.vision.reveal(crate.x, crate.y, 300);
  check("in sight: clickable", vp.fogBlocksClick(crate), false);
}

console.log("\nreveal-all is set both ways, so clearing it clears it");
{
  const set = setOf();
  const vp = set.viewpointFor(0);
  set.setStartFog("revealall");
  check("revealall on", vp.revealed, true);
  set.setStartFog(null);
  check("…and off again", vp.revealed, false);
}

console.log("\nan OBSERVER sees the whole map whatever the fog mode (VisionSet.setObserver)");
{
  // The Observers bench and a script-made observer (PLAYER_STATE_OBSERVER) share this door.
  const set = setOf();
  const player = set.viewpointFor(0);
  set.setObserver(1, true);
  const obs = set.viewpointFor(1);
  check("the observer's viewpoint is revealed", obs.revealed, true);
  check("…and nobody else's", player.revealed, false);
  set.setStartFog("explored");
  set.setStartFog(null);
  check("a fog-mode change does not take it away", obs.revealed, true);
  set.setObserver(1, false);
  check("un-made, it is back on the lobby's fog", obs.revealed, false);
  set.setStartFog("revealall");
  set.setObserver(1, true);
  set.setObserver(1, false);
  check("…which, under reveal-all, still reveals", obs.revealed, true);
  const late = setOf();
  late.setObserver(5, true);
  check("an observer named before its viewpoint exists gets the reveal", late.viewpointFor(5).revealed, true);
}

console.log("\neach viewpoint keeps its own rebuild clock");
{
  const set = setOf();
  const vp = set.viewpointFor(0);
  check("the first tick rebuilds (accum starts above the interval)", set.tick(0.016, []).length, 1);
  check("the very next frame does not", set.tick(0.016, []).length, 0);
  check("…nor the one after", set.tick(0.016, []).length, 0);
  let rebuilt = 0;
  for (let i = 0; i < 8; i++) rebuilt += set.tick(0.016, []).length;
  check("but ~0.1s later it does", rebuilt, 1);
  check("and it is the viewpoint we hold", set.tick(1, []).includes(vp), true);
}

console.log("\nexposure and one-shots resolve per RECIPIENT, not per 'local'");
{
  // Two players on two teams. Slot 0's viewpoint exists; slot 1's does not yet.
  const units = new Map([
    [1, { id: 1, owner: 0, team: 0, x: 0, y: 0 }],
    [2, { id: 2, owner: 1, team: 1, x: 900, y: 900 }],
  ]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  const zero = set.viewpointFor(0);
  zero.setTeam(0);

  const victim = units.get(2); // player 1's unit, far away in the dark

  check("player 1's unit is hidden from player 0 to begin with", zero.fogHides(victim), true);
  // CripplePlayer(1, [0], true): reveal player 1's units TO player 0.
  set.setExposed(0, 1, true);
  check("…and exposed once player 0 is a recipient", zero.fogHides(victim), false);
  set.setExposed(0, 1, false);
  check("…and hidden again when the cripple clears", zero.fogHides(victim), true);

  // The recipient that has no viewpoint yet must still inherit it when one is minted —
  // otherwise recording exposure would have to conjure twelve grids to hold a flag.
  set.setExposed(5, 1, true);
  const late = set.viewpointFor(5);
  late.setTeam(5);
  check("a viewpoint created later inherits its standing exposure", late.fogHides(victim), false);
  check("…and a bystander viewpoint does not", set.viewpointFor(6).fogHides(victim), true);
}

console.log("\nNeutral Extra shares its sight when the alliance says so  (Viewpoint.rebuild)");
{
  // A unit a script made for Neutral Extra (14) is filed as Neutral Passive (owner -1) but
  // remembers its slot (SimUnit.neutralSlot), so SetPlayerAlliance(Player(14), Player(0),
  // ALLIANCE_SHARED_VISION, true) lends player 0 its eyes. A plain Neutral Passive shop still
  // scouts for nobody.
  const units = new Map([
    [1, { id: 1, owner: -1, team: -2, x: 300, y: 300, sightDay: 600, sightNight: 600, neutralPassive: true, neutralSlot: 14 }],
    [2, { id: 2, owner: -1, team: -2, x: 800, y: 800, sightDay: 600, sightNight: 600, neutralPassive: true, neutralSlot: -1 }],
  ]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const shares = { sharesVisionWith: (from, to) => from === 14 && to === 0, coAllied: () => false };
  const set = new VisionSet(world, shares, () => [], 0, 0, 1024, 1024);
  const zero = set.viewpointFor(0);
  zero.setTeam(0);
  const one = set.viewpointFor(1);
  one.setTeam(1);
  set.tick(1, []);
  check("player 0 sees through Neutral Extra's unit", zero.vision.stateAt(300, 300), FogState.Visible);
  check("…player 1, who was not given it, does not", one.vision.stateAt(300, 300) === FogState.Visible, false);
  check("…and a Neutral Passive shop scouts for nobody", zero.vision.stateAt(800, 800) === FogState.Visible, false);
}

console.log("\na one-shot SetFogState reaches whoever renders that player's fog");
{
  const world = { units: new Map(), isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  const zero = set.viewpointFor(0);
  const one = set.viewpointFor(1);
  set.stampFor(0, { kind: "rect", minX: 0, minY: 0, maxX: 256, maxY: 256 }, FogState.Visible);
  check("the owning player's grid got it", zero.vision.hasSeen(cellOf(128), cellOf(128)), true);
  check("…and an unrelated player's did not", one.vision.hasSeen(cellOf(128), cellOf(128)), false);
}

// The memory a fogged building is drawn from is of the BUILDING, not of the ground. Asking only
// "did I ever see this cell" handed over every structure an opponent laid on ground you had
// scouted once — a Great Hall raised at an expansion your scout walked past at minute two was on
// your screen and your minimap the moment it went down.
console.log("\na building put up AFTER you looked is not remembered  (Viewpoint.fogHides)");
{
  const scout = { id: 1, owner: 0, team: 0, x: 900, y: 900, sightDay: 300, sightNight: 300, radius: 16, building: null };
  const units = new Map([[1, scout]]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  const vp = set.viewpointFor(0);
  vp.setTeam(0);
  const oldHall = { id: 2, owner: 1, team: 1, x: 880, y: 880, radius: 32, building: {}, neutralPassive: false, targetKey: "" };
  units.set(2, oldHall);
  vp.rebuild([]); // the scout is standing there: the hall is seen
  check("in sight: drawn", vp.fogHides(oldHall), false);
  scout.x = 100; scout.y = 100; // …and walks home
  vp.rebuild([]);
  check("the ground there is now only remembered", vp.vision.stateAt(900, 900), FogState.Explored);
  check("the hall it SAW stays drawn from memory", vp.fogHides(oldHall), false);
  const newHall = { id: 3, owner: 1, team: 1, x: 920, y: 920, radius: 32, building: {}, neutralPassive: false, targetKey: "" };
  units.set(3, newHall); // the expansion goes up behind its back
  vp.rebuild([]);
  check("a hall laid on scouted ground nobody is watching is NOT drawn", vp.fogHides(newHall), true);
  scout.x = 900; scout.y = 900; // look again
  vp.rebuild([]);
  check("…until somebody looks", vp.fogHides(newHall), false);
  scout.x = 100; scout.y = 100;
  vp.rebuild([]);
  check("…and from then on it is remembered", vp.fogHides(newHall), false);
}

console.log("\nevery team gets asked of its OWN grid  (item 7)");
{
  const units = new Map([
    [1, { id: 1, owner: 0, team: 0, x: 100, y: 100 }],
    [2, { id: 2, owner: -1, team: 9, x: 900, y: 900 }], // a creep, far away
  ]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  const mine = set.viewpointFor(0);
  mine.setTeam(0);

  check("a player's team is answered by that player's own viewpoint", set.viewpointForTeam(0), mine);
  const creeps = set.viewpointForTeam(9);
  check("…and a team with no player slot gets its own", creeps === mine, false);
  check("a team-only viewpoint carries no player slot", creeps.player, -1);
  check("asking twice does not mint a second", set.viewpointForTeam(9), creeps);

  // Rebuild everything, then ask what each side can see.
  set.tick(1, []);
  check("player 0 sees where its own unit stands", mine.vision.stateAt(100, 100), FogState.Visible);
  check("…and not where the creep stands", mine.vision.stateAt(900, 900) === FogState.Visible, false);
  check("the creep sees its own ground", creeps.vision.stateAt(900, 900), FogState.Visible);
  check("…and not the player's base", creeps.vision.stateAt(100, 100) === FogState.Visible, false);

  // The whole point: the two grids disagree. Under the old code every non-local team
  // short-circuited to "sees everything", so the creep's answer here was always true.
  check("the creep grid does NOT report the player's base visible", creeps.vision.stateAt(100, 100) === FogState.Visible, false);
}

console.log("\na unit sees through its OWNER's eyes, not its team's first player  (VisionSet.visibleToSide)");
{
  // NightElf05's force: Player 0 and Player 11 (the Druids of the Claw) are one TEAM without
  // shared vision. The team was answered by Player 0's grid, which holds no druid, so a bear
  // that took up a fight lost it the same tick ("it went into the fog") and never fought back.
  const units = new Map([
    [1, { id: 1, owner: 0, team: 1, x: 100, y: 100 }],
    [2, { id: 2, owner: 11, team: 1, x: 900, y: 900 }], // the bear, far from anything of Player 0's
    [3, { id: 3, owner: -1, team: 9, x: 500, y: 100 }], // a creep: no slot, so its team answers
  ]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  set.seat([{ player: 0, team: 1 }, { player: 11, team: 1 }]);
  set.viewpointForTeam(9); // the creep team's grid exists before the rebuild, as in a match
  set.tick(1, []);
  check("the TEAM's grid is Player 0's, and does not see the bear's ground", set.viewpointForTeam(1).vision.stateAt(900, 900) === FogState.Visible, false);
  check("the bear's own side sees where it stands", set.visibleToSide(1, 11, 900, 900), true);
  check("…and not Player 0's ground, since nobody shares vision", set.visibleToSide(1, 11, 100, 100), false);
  check("Player 0 is still answered by its own grid", set.visibleToSide(1, 0, 100, 100), true);
  check("a creep (no slot) is answered by its team", set.visibleToSide(9, -1, 500, 100), true);
  check("…and an unowned ask falls back on the team too", set.visibleToSide(1, undefined, 100, 100), true);
}

console.log("\na team is never rebuilt twice");
{
  const units = new Map([[1, { id: 1, owner: 0, team: 4, x: 100, y: 100 }]]);
  const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
  const set = new VisionSet(world, noAlliances, () => [], 0, 0, 1024, 1024);
  // A team-only viewpoint appears FIRST (the sim asked before the lobby seated anyone)…
  set.viewpointForTeam(4);
  check("one viewpoint so far", [...set.all()].length, 1);
  // …and then a player viewpoint takes that team over.
  set.viewpointFor(0).setTeam(4);
  check("the team-only one steps aside rather than double-rebuilding", [...set.all()].length, 1);
  check("and the survivor is the player's", [...set.all()][0].player, 0);
  check("viewpointForTeam now returns the player's", set.viewpointForTeam(4).player, 0);
}

console.log("\na felled tree stops blocking a TEAM viewpoint too  (#363)");
{
  // A creep looking along a row with a treeline across it, and the same with the trees gone.
  // The creeps' eyes live in `byTeam`, and the tree events used to reach `byPlayer` alone.
  const wall = [448, 512, 576].map((y) => ({ x: 512, y, blockRadius: 64 }));
  for (const early of [false, true]) {
    const standing = [...wall];
    const units = new Map([[1, { id: 1, owner: -1, team: 9, x: 256, y: 512, sightDay: 700, sightNight: 700, radius: 16, building: null }]]);
    const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
    const set = new VisionSet(world, noAlliances, () => standing, 0, 0, 1024, 1024);
    const label = early ? "made BEFORE initBlockers" : "made after initBlockers";
    let creeps = early ? set.viewpointForTeam(9) : null;
    set.initBlockers(() => 0);
    creeps = creeps ?? set.viewpointForTeam(9);
    set.tick(1, []);
    check(`creep (${label}): the treeline hides the ground behind it`, creeps.vision.stateAt(768, 512) === FogState.Visible, false);
    for (const t of wall) { set.onTreeFelled(t.x, t.y, t.blockRadius); standing.splice(standing.indexOf(t), 1); }
    set.tick(1, []);
    check(`creep (${label}): …and once it is felled the creep sees through`, creeps.vision.stateAt(768, 512), FogState.Visible);
    set.onTreePlanted(512, 512, 64);
    set.tick(1, []);
    check(`creep (${label}): …and a tree planted there blocks it again`, creeps.vision.stateAt(768, 512) === FogState.Visible, false);
  }
  // The second half of #363: the footprint cache is SHARED and keyed on (cell, sight) behind
  // the unit, so a creep grid still casting the old treeline wrote that footprint where a
  // player's scout arriving on the same cell, with the same sight, replays it.
  {
    const standing = [...wall];
    const units = new Map([[1, { id: 1, owner: -1, team: 9, x: 256, y: 512, sightDay: 700, sightNight: 700, radius: 16, building: null }]]);
    const world = { units, isDay: true, activeAttackReveals: () => [], activeDeathReveals: () => [], activeItemReveals: () => [], teamDetects: () => false };
    const set = new VisionSet(world, noAlliances, () => standing, 0, 0, 1024, 1024);
    set.initBlockers(() => 0);
    const creeps = set.viewpointForTeam(9);
    const mine = set.viewpointFor(0);
    mine.setTeam(0);
    set.tick(1, []);
    for (const t of wall) { set.onTreeFelled(t.x, t.y, t.blockRadius); standing.splice(standing.indexOf(t), 1); }
    set.tick(1, []); // the camp casts alone — the scout is not there yet
    units.set(2, { id: 2, owner: 0, team: 0, x: 256, y: 512, sightDay: 700, sightNight: 700, radius: 16, building: null });
    set.tick(1, []);
    check("a player's scout arriving at the camp sees through the felled treeline", mine.vision.stateAt(768, 512), FogState.Visible);
  }
}

// --- seating every slot at match start (docs/multiplayer.md Phase E item 2) ---------------
//
// The bug this exists for is not "a viewpoint is missing" — `viewpointFor` would mint one on
// demand anyway. It is that a lazily minted viewpoint has to GUESS its team: `teamOfPlayer`
// scans the world for a unit that player owns and falls back to the SLOT NUMBER. Before the
// first unit is seeded there is nothing to scan, so every player silently lands on a team of
// their own — and two ALLIED players on one team stop sharing vision with each other, which is
// the whole reason teams exist. Slot and team are equal in a plain 1v1, which is exactly why
// this has to be tested with a seating where they are not.
console.log("\nseating states the lobby's team instead of guessing it from units");
{
  const set = setOf();
  // Players 0 and 3 allied on team 0; player 5 alone on team 1. No units exist yet.
  set.seat([{ player: 0, team: 0 }, { player: 3, team: 0 }, { player: 5, team: 1 }]);
  check("player 3 is on the lobby's team, not its slot number", set.viewpointFor(3).team, 0);
  check("player 5 likewise", set.viewpointFor(5).team, 1);
  // The consequence that matters: seesFor is team membership, so the ally must be included.
  check("allies render each other's fog", set.viewpointFor(0).seesFor(3), true);
  check("…and the opponent's is not rendered", set.viewpointFor(0).seesFor(5), false);
  check("every seat exists from tick 0", [...set.all()].length, 3);
}

console.log("\nseating is idempotent and restates rather than duplicating");
{
  const set = setOf();
  const first = set.viewpointFor(2); // minted early, guessing team 2
  set.seat([{ player: 2, team: 0 }]);
  check("the same viewpoint object is kept", set.viewpointFor(2) === first, true);
  check("…and its team is corrected to the lobby's", first.team, 0);
  set.seat([{ player: 2, team: 0 }]);
  check("seating twice does not add a second", [...set.all()].length, 1);
}

// --- a pit is seen from back from its rim ---------------------------------------------
// Level ground at the viewer's own height hides nothing below it: only a cell that stands
// ABOVE the eye raises the horizon. Founders of the North's obelisks stand in sunken ponds
// 128 under the plain, and a hero a few steps back from the edge could neither hover nor
// click them.
{
  console.log("\nlow ground under a ledge");
  // A plain at 128 with a pit (0) across x 512..768; and a wall (400) at x >= 896.
  const height = (x) => (x >= 896 ? 400 : x >= 512 && x < 768 ? 0 : 128);
  const v = map();
  v.setHeightField(height);
  v.beginFrame();
  v.reveal(160, 480, 700); // three cells back from the pit's rim
  check("the pit floor is seen from back from the rim", v.stateAt(608, 480), FogState.Visible);
  check("…and so is the plain beyond the pit", v.stateAt(800, 480), FogState.Visible);
  check("the line-of-sight test agrees", v.hasLineOfSight(160, 480, 608, 480, 700), true);
  const w = map();
  w.setHeightField(height);
  w.beginFrame();
  w.reveal(608, 480, 700); // standing IN the pit
  check("from the pit, the plain above is still hidden", w.stateAt(160, 480) === FogState.Visible, false);
  const z = map();
  z.setHeightField(height);
  z.beginFrame();
  z.reveal(800, 480, 700);
  check("a wall above the eye still hides what is behind it", z.stateAt(990, 480) === FogState.Visible, false);
}

// --- "can this unit see that one" is the fog's own answer ------------------------------
// The acquisition gate (SimWorld.canSee) and the fog must be one fact: a unit standing lit in
// the watcher's fog that the watcher's own line-of-sight test refuses is on the screen and
// ignored. One ray against a fan of them parted beside every tree — Founders of the North's
// White Fang stood idle with a hero 200 units away in plain view.
{
  console.log("\nline of sight is the fog, cell for cell");
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let cells = 0;
  let differ = 0;
  let treeSide = 0;
  for (let round = 0; round < 40; round++) {
    const bumps = Array.from({ length: 6 }, () => [rnd() * 1024, rnd() * 1024, rnd() < 0.5 ? 128 : 0]);
    const height = (x, y) => bumps.reduce((h, [bx, by, bh]) => (Math.hypot(x - bx, y - by) < 200 ? Math.max(h, bh) : h), 0);
    const v = map();
    v.setHeightField(height);
    for (let i = 0; i < 12; i++) v.addTreeBlocker(rnd() * 1024, rnd() * 1024, 64);
    const ex = 96 + Math.floor(rnd() * 13) * 64;
    const ey = 96 + Math.floor(rnd() * 13) * 64;
    const R = 5 + Math.floor(rnd() * 6);
    v.beginFrame();
    v.reveal(ex, ey, R * CELL);
    for (let cy = 0; cy < 16; cy++) {
      for (let cx = 0; cx < 16; cx++) {
        const wx = cx * CELL + 32;
        const wy = cy * CELL + 32;
        const dx = cx - cellOf(ex);
        const dy = cy - cellOf(ey);
        if (Math.sqrt(dx * dx + dy * dy) > R) continue; // past the ring: the caller's question
        const fog = v.stateAt(wx, wy) === FogState.Visible;
        const los = v.hasLineOfSight(ex, ey, wx, wy, R * CELL);
        cells++;
        if (fog !== los) differ++;
        if (!fog) treeSide++;
      }
    }
  }
  check("forty random maps, every cell inside the sight: no cell differs", differ, 0);
  check("…and the maps really did hide some of them", treeSide > 200 && cells > 3000, true);
}

console.log(failed ? `\nvision: ${failed} FAILED` : "\nvision: all checks passed");
process.exit(failed ? 1 : 0);
