// Headless checks of the two Computer+ decisions that used to be made by arithmetic that did
// not mean anything: WHICH CREEP CAMP an army may walk into (src/ai/plus/power.ts) and WHICH
// WAY the scout walks to avoid one (src/ai/plus/index.ts `safeLeg`).
//
// What each is here to pin:
//
//   1. CAMPS ARE PRICED, NOT MEASURED IN FOOD. Creeping used to compare four fifths of the
//      army's FOOD against a camp's combined creep LEVEL — two different units of measurement
//      that happen to be numbers. At thirty food it read "camps between 14 and 24", which is
//      orange and red, and it sent whatever was standing around into them. Both directions
//      matter here and the false one matters more: a lone hero must not walk into a red camp.
//   2. NOTHING WAITS FOR EVER. A wave had no deadline of any kind, so any objective the group
//      could not reach froze the whole army — hero included — for the rest of the match, and a
//      camp it gave up on was handed straight back to it on the next pass.
//   3. THE SCOUT GOES ROUND. A melee map's creep camps sit on the ground between two bases, so
//      the straight line from home to the enemy's door runs through one — the scout walked in,
//      died, and because a lost scout LATCHES that one walk was the whole of what the AI ever
//      learnt about the map. Two halves of that were still missing after the first fix and are
//      pinned here too: a camp is a CLUSTER, so the berth has to clear its flanks and not merely
//      its centroid; and the tour's later legs are GOLD MINES, which every melee map guards, so
//      a goal sitting inside a camp has to be STOOD OFF rather than declared "not on the way".
//
// None of these numbers are Warcraft III's (nothing in the install describes an AI that creeps
// or scouts) so this pins OUR tuning. What IS the game's is the scale it is stated against: the
// camp levels, and the green/orange/red the client itself paints them in.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const {
  canClearCamp, maxCampLevel, armyPower, forcePower, CAMP_GREEN_MAX, CAMP_ORANGE_MAX, CAMP_HEALTH,
} = require(join(REPO, ".sim-build", "src", "ai", "plus", "power.js"));
const { safeLeg, backOffSpot, onGoldDuty, pushStalled, freezeStalled, isShunned, pullBackSpot, pullDue, pulledOut, marching, inContact, cohesionCall, stutterAim, healTripStep } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
const { PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// The three melee soldiers this file reasons in, on the GAME's own numbers (UnitBalance.slk /
// UnitWeapons.slk): a Grunt hits hard and has a lot of hit points, an Archer neither.
const GRUNT = { dps: 16, hp: 700, maxHp: 700 };
const FOOTMAN = { dps: 9.6, hp: 420, maxHp: 420 };
const ARCHER = { dps: 11, hp: 245, maxHp: 245 };
// …and the fourth, which is why the GREEN bar had to come down: the undead's soldier is also its
// lumberjack and it is the weakest body of the four (UnitBalance `realHP` 340, UnitWeapons 13
// damage over a 1.3-second cooldown).
const GHOUL = { dps: 10, hp: 340, maxHp: 340 };
const n = (unit, k) => Array.from({ length: k }, () => ({ ...unit }));

/** A party, in the terms plus/power.ts reads. Healthy unless said otherwise. */
const force = (fighters, heroLevel, health = 1, heroHealth = 1) =>
  ({ fighters, heroLevel, health, heroHealth });

// A camp of each colour, at the boundaries the minimap's own dot colours draw.
const GREEN = 6;
const ORANGE = 14;
const RED = 24;

// ==========================================================================================
console.log("\n-- FOOD IS NOT WHAT AN ARMY IS WORTH ------------------------------------");
// ==========================================================================================

// The whole reason this file replaced a food count. Three Grunts and three Archers are nine
// food and six food of the same "three units", and they are not the same army.
check("three grunts outrank three archers", armyPower(n(GRUNT, 3)) > armyPower(n(ARCHER, 3)), true);
check("…by a lot", armyPower(n(GRUNT, 3)) > armyPower(n(ARCHER, 3)) * 1.5, true);
check("a hurt army is worth less than a healthy one",
  armyPower([{ dps: 16, hp: 200, maxHp: 700 }]) < armyPower([GRUNT]), true);
check("nothing is worth nothing", armyPower([]), 0);
check("a unit that cannot swing adds nothing", armyPower([{ dps: 0, hp: 900, maxHp: 900 }]), 0);
// Quadrature: twice the army is not twice the power, it is √2 — which is what keeps the
// thresholds readable as "about this many soldiers".
check("power adds in quadrature", Math.round(armyPower(n(GRUNT, 4)) / armyPower([GRUNT])), 2);
// The hero is a multiplier on the party, not another body.
check("a levelled hero is worth more than a level-1 one",
  forcePower(force(n(GRUNT, 2), 5)) > forcePower(force(n(GRUNT, 2), 1)), true);
check("no hero, no power at all", forcePower(force(n(GRUNT, 4), 0)), 0);

// ==========================================================================================
console.log("\n-- a party is priced against the camp's colour ----------------------------");
// ==========================================================================================

// GREEN: the brief is "one hero and one or two fighters".
check("hero + two grunts takes a green camp", canClearCamp(force(n(GRUNT, 2), 1), GREEN), true);
check("…the hero alone does not", canClearCamp(force([], 1), GREEN), false);
check("…and neither do the grunts alone", canClearCamp(force(n(GRUNT, 4), 0), GREEN), false);
// …and an OPENING PARTY of the smaller bodies takes one too, which is the whole of the reported
// "it sits in its base instead of creeping": at the old bar of 150 neither of these cleared it,
// so every race stood at home waiting for a fourth soldier and the undead — whose soldier is the
// weakest body in the game — waited longest. `PlusProfile.creepFood` (10 on Normal) calls each
// of these a party, and the two gates have to agree.
check("hero + three footmen takes a green camp", canClearCamp(force(n(FOOTMAN, 3), 1), GREEN), true);
check("…and hero + three ghouls, the undead's own opening", canClearCamp(force(n(GHOUL, 3), 1), GREEN), true);
check("…but hero + two ghouls is still not a party", canClearCamp(force(n(GHOUL, 2), 1), GREEN), false);

// ORANGE: "about four of those units with the hero" — and this is the bar that was RAISED,
// because the AI was walking into orange camps with parties that had no chance.
check("hero + two grunts does NOT take an orange camp", canClearCamp(force(n(GRUNT, 2), 1), ORANGE), false);
check("four grunts and a level-3 hero does", canClearCamp(force(n(GRUNT, 4), 3), ORANGE), true);
// THE BAR IS THE PARTY, NOT THE HERO'S BADGE. Orange used to require level 3 as well, and that
// clause is a chicken and egg: the only thing that levels a hero is the camps, green is the rung
// out of it, and a map whose near camps are all orange has no such rung — so "big armies staying
// in the base with a level-1 hero" was the reported behaviour and the AI could never leave it.
// The level is already priced (`heroFactor`: 1.35 at level 1 against 2.05 at level 3), so a
// level-1 hero still has to bring about half an army again to clear the same power.
check("…and on a LEVEL-1 hero too, given four grunts", canClearCamp(force(n(GRUNT, 4), 1), ORANGE), true);
check("…but three grunts behind a level-1 hero is not four", canClearCamp(force(n(GRUNT, 3), 1), ORANGE), false);
check("…and four ARCHERS are not four grunts", canClearCamp(force(n(ARCHER, 4), 3), ORANGE), false);

// RED: "a pretty big army with a level 3-4+ hero". This is the case the whole file exists for.
check("four grunts and a level-3 hero does NOT take a red camp", canClearCamp(force(n(GRUNT, 4), 3), RED), false);
check("a lone hero never does, at any level", canClearCamp(force([], 10), RED), false);
check("eight grunts and a level-5 hero does", canClearCamp(force(n(GRUNT, 8), 5), RED), true);

// HEALTH — the term that stops a party clearing a camp and walking into the next one on what
// is left of it. Both halves: the army's, and the captain's own.
check("a hurt party stays home", canClearCamp(force(n(GRUNT, 8), 5, CAMP_HEALTH - 0.01), GREEN), false);
check("…a scratched one does not", canClearCamp(force(n(GRUNT, 8), 5, CAMP_HEALTH + 0.01), GREEN), true);
check("a hurt CAPTAIN stays home too", canClearCamp(force(n(GRUNT, 8), 5, 1, 0.5), GREEN), false);

// ==========================================================================================
console.log("\n-- …and the ceiling that becomes GetCreepCamp's `max` ---------------------");
// ==========================================================================================

check("nothing at all: not creeping", maxCampLevel(force([], 0)) < 0, true);
check("hero + two grunts: green only", maxCampLevel(force(n(GRUNT, 2), 1)), CAMP_GREEN_MAX);
check("four grunts + level 3: up to orange", maxCampLevel(force(n(GRUNT, 4), 3)), CAMP_ORANGE_MAX);
check("eight grunts + level 5: no ceiling", maxCampLevel(force(n(GRUNT, 8), 5)), Infinity);
// The reported lock, from the other end: an army with a level-1 hero is not held to green.
check("eight grunts + level 1: up to orange", maxCampLevel(force(n(GRUNT, 8), 1)), CAMP_ORANGE_MAX);
check("…a hurt army has no ceiling because it is not going", maxCampLevel(force(n(GRUNT, 8), 5, 0.4)) < 0, true);
// Footmen are between the two, which is the point of pricing rather than counting.
check("six footmen and a level-3 hero reach orange", maxCampLevel(force(n(FOOTMAN, 6), 3)), CAMP_ORANGE_MAX);

// ==========================================================================================
console.log("\n-- a wave that is going nowhere is written off ---------------------------");
// ==========================================================================================

// `PUSH_STUCK_AFTER` / `PUSH_PROGRESS` — 20 s without closing 300 units on the objective. The
// FALSE direction matters most: a wave written off while it is merely walking never arrives
// anywhere. The objective is far out along +x, so a step in +x is a step towards it.
const GOAL = { x: 20000, y: 0 };
const walk = (steps, { fighting = false, step = 400, from = 0 } = {}) => {
  const w = { gap: -1, since: 0 };
  let stuck = false;
  for (let i = 0; i < steps; i++) stuck = pushStalled(w, { x: from + i * step, y: 0 }, GOAL, i * 2, fighting);
  return stuck;
};

check("an army that is walking is never written off", walk(30), false);
check("…even at a crawl, so long as it is closing on the objective", walk(30, { step: 200 }), false);
check("an army standing still for twenty seconds is", walk(30, { step: 0 }), true);
check("…but not before that", walk(6, { step: 0 }), false);
// GROUND COVERED IS NOT PROGRESS. The captain that shuttles between the objective and the body
// it is held to walks half a screen every pass and arrives nowhere — the reading this watchdog
// used to make said "moving", and the army followed it up and down the map for the rest of the
// match. See `PUSH_PROGRESS`.
{
  const w = { gap: -1, since: 0 };
  let stuck = false;
  for (let i = 0; i <= 15; i++) {
    stuck = pushStalled(w, { x: i % 2 ? 900 : 0, y: 0 }, GOAL, i * 2, false);
  }
  check("an army shuttling back and forth IS written off", stuck, true);
}
// …and walking AWAY from it is not progress either.
check("nor does walking away from the objective count", walk(30, { step: -400 }), true);
// A fight is not a stall, however long the group stands in it — and the clock starts again
// from where the fight ends rather than from where the group first stopped.
check("a group in a fight is never written off", walk(60, { step: 0, fighting: true }), false);
{
  const w = { gap: -1, since: 0 };
  for (let t = 0; t < 30; t += 2) pushStalled(w, { x: 0, y: 0 }, GOAL, t, true); // thirty seconds of fighting
  check("…and the clock restarts when it ends", pushStalled(w, { x: 0, y: 0 }, GOAL, 30, false), false);
  let stuck = false;
  for (let t = 32; t <= 60; t += 2) stuck = pushStalled(w, { x: 0, y: 0 }, GOAL, t, false);
  check("…and then runs", stuck, true);
}

// ==========================================================================================
console.log("\n-- and a CAPTAIN that has stopped moving takes the party home -------------");
// ==========================================================================================

// `FREEZE_AFTER` (35 s) / `FREEZE_PROGRESS` (300). The last resort, and the only watchdog that
// is asked in every mode — because the freezes that reach a match happen on ERRANDS, which the
// wave passes skip by name. The FALSE direction matters most: a captain written off while it is
// merely walking takes an army that was winning home with it.
const stand = (steps, { still = true, step = 0 } = {}) => {
  const w = { was: null, since: 0 };
  let frozen = false;
  for (let i = 0; i < steps; i++) frozen = freezeStalled(w, { x: i * step, y: 0 }, still, i * 2);
  return frozen;
};

check("a captain that is walking is never written off", stand(40, { step: 400 }), false);
check("…nor one that is standing still ON PURPOSE", stand(40, { still: false }), false);
check("a captain rooted to one spot for thirty-five seconds is", stand(40), true);
check("…but not before that", stand(10), false);
check("…and a crawl is still walking, so long as it gets somewhere", stand(40, { step: 100 }), false);
// A SHUFFLE is not walking, though. Rocking between two spots inside `FREEZE_PROGRESS` never
// clears the last reading that stuck — the same thing `pushStalled` says about a whole wave.
{
  const w = { was: null, since: 0 };
  let frozen = false;
  for (let i = 0; i < 40; i++) frozen = freezeStalled(w, { x: i % 2 ? 200 : 0, y: 0 }, true, i * 2);
  check("…and a shuffle between two spots is not moving at all", frozen, true);
}
{
  // One step out of the freeze resets the clock in full — it is not a countdown to a decision
  // already taken, it is a question re-asked from wherever the hero ended up.
  const w = { was: null, since: 0 };
  for (let t = 0; t < 34; t += 2) freezeStalled(w, { x: 0, y: 0 }, true, t);
  check("…and one real step resets it", freezeStalled(w, { x: 900, y: 0 }, true, 34), false);
  let frozen = false;
  for (let t = 36; t <= 60; t += 2) frozen = freezeStalled(w, { x: 900, y: 0 }, true, t);
  check("…after which it runs again from there", frozen, false);
  for (let t = 62; t <= 110; t += 2) frozen = freezeStalled(w, { x: 900, y: 0 }, true, t);
  check("…and fires when the new spot is held just as long", frozen, true);
}

// ==========================================================================================
console.log("\n-- a camp it could not get to is left alone for a while -------------------");
// ==========================================================================================

// `CAMP_SHUN` (120 s) and `SHUN_MATCH` (200). Without the memory the watchdog is a loop: the
// wave gives up, `massing` asks for the nearest camp it can handle and gets the same one back.
const SHUN = [{ x: 1000, y: 1000, until: 120 }];
check("the camp it gave up on is not offered again", isShunned(SHUN, { x: 1000, y: 1000 }, 30), true);
check("…nor is the same camp under a little arithmetic drift",
  isShunned(SHUN, { x: 1050, y: 1050 }, 30), true);
check("its NEIGHBOUR still is offered", isShunned(SHUN, { x: 1000, y: 1700 }, 30), false);
check("and it comes back once the shun expires", isShunned(SHUN, { x: 1000, y: 1000 }, 121), false);
check("nothing is shunned by an empty list", isShunned([], { x: 1000, y: 1000 }, 30), false);
// …and the SAME list serves the assaults that were written off (`Brain.avoid`), matched at a
// base's own width rather than at a camp centroid's slack — see `GOAL_MATCH`. An enemy base is
// aimed at through whichever of its buildings happens to be nearest us, and that building can
// die or be overtaken by another, so a 200-unit match would hand the party the same unreachable
// base back under a different name on the very next pass.
check("an assault written off is not re-aimed at the building next door",
  isShunned(SHUN, { x: 1900, y: 1000 }, 30, 1200), true);
check("…but a base across the map still is", isShunned(SHUN, { x: 4000, y: 1000 }, 30, 1200), false);

// ==========================================================================================
console.log("\n-- the scout walks ROUND a creep camp, not through it ---------------------");
// ==========================================================================================

const HOME = { x: -3000, y: 0 };
const BASE = { x: 3000, y: 0 };
/** How near the leg passes a camp — the whole question. */
const nearest = (leg, camp) => {
  // Distance from the camp to the SEGMENT home→leg, which is what the scout actually walks.
  const dx = leg.x - HOME.x;
  const dy = leg.y - HOME.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((camp.x - HOME.x) * dx + (camp.y - HOME.y) * dy) / len2));
  return Math.hypot(HOME.x + dx * t - camp.x, HOME.y + dy * t - camp.y);
};

check("a clear line is walked straight", safeLeg(HOME, BASE, []).x, BASE.x);
check("…with a camp well off it, still straight", safeLeg(HOME, BASE, [{ x: 0, y: 4000 }]).x, BASE.x);

// A camp sitting exactly on the line between the two bases — the melee map's own layout.
const ON_THE_LINE = { x: 0, y: 0 };
const round = safeLeg(HOME, BASE, [ON_THE_LINE]);
check("a camp ON the line is detoured around", round.x === BASE.x && round.y === BASE.y, false);
check("…and the leg then clears it", nearest(round, ON_THE_LINE) > 800, true);

// A camp just to one side: the detour must go the OTHER way, not straight through it.
const OFF_LEFT = { x: 0, y: 400 };
const past = safeLeg(HOME, BASE, [OFF_LEFT]);
check("a camp off to the left is passed on the right", past.y < 0, true);
check("…clearing it", nearest(past, OFF_LEFT) > 800, true);

// Two camps: the FIRST one on the way is the one gone round, because clearing it changes
// where everything after it lies.
const two = safeLeg(HOME, BASE, [{ x: 1500, y: 0 }, { x: -1500, y: 0 }]);
check("the nearer camp is the one gone round", nearest(two, { x: -1500, y: 0 }) > 800, true);

// A camp BEHIND us, or past the destination, is not on the way at all.
check("a camp behind is ignored", safeLeg(HOME, BASE, [{ x: -4000, y: 0 }]).x, BASE.x);
check("…and one past the target too", safeLeg(HOME, BASE, [{ x: 5000, y: 0 }]).x, BASE.x);

// A CAMP IS A CLUSTER, and this is the half that was missing. `safeLeg` is handed every live
// creep rather than the camp's centroid (see ComputerPlusAi.safeStep), because linking guard
// posts up to CAMP_LINK (600) apart makes a six-creep camp 1200 across: a 900 berth around the
// CENTRE walks the scout 300 from the creep on the near edge, which is inside AcquisitionRange
// and one CreepCallForHelp shout from the whole camp. The detour has to clear the FLANKS too.
const SPREAD = [
  { x: 0, y: -600 }, { x: 0, y: -200 }, { x: 0, y: 200 }, { x: 0, y: 600 },
  { x: 400, y: 0 }, { x: -400, y: 0 },
];
const wide = safeLeg(HOME, BASE, SPREAD);
let closest = Infinity;
for (const c of SPREAD) closest = Math.min(closest, nearest(wide, c));
check("a spread-out camp is cleared by the berth, flanks and all", closest >= 900, true);

// THE DESTINATION ITSELF INSIDE A CAMP — every melee map's gold mines are guarded, and the
// tour's later legs ARE gold mines. The old routine only looked at camps the line ran PAST, so
// it walked the scout to the middle of the one sitting on the mine.
const ON_TARGET = [{ x: 3000, y: 0 }];
const off = safeLeg(HOME, BASE, ON_TARGET);
check("a camp sitting ON the waypoint is stood off, not walked into",
  Math.hypot(off.x - ON_TARGET[0].x, off.y - ON_TARGET[0].y) >= 900, true);
check("…and the stand-off is on the way there, not off to one side", off.y, 0);
check("…and it is as close as the berth allows", Math.round(off.x), 2100);

// A creep already on top of us cannot be avoided by any waypoint, and must not cancel the
// detour round the one ahead — every candidate would score equally badly and the scout would
// walk straight on into the camp it CAN still go round.
const ATFOOT = [{ x: -3000, y: 200 }, ON_THE_LINE];
const away = safeLeg(HOME, BASE, ATFOOT);
check("a creep at our feet does not cancel the detour round the next one",
  nearest(away, ON_THE_LINE) >= 900, true);

// BACKING OUT OF A CAMP THE SCOUT IS ALREADY INSIDE (plus/index.ts `backOffSpot`). `safeLeg`
// deliberately drops creeps that are within the berth of where the scout STANDS — no waypoint
// avoids them, and leaving them in scores every candidate equally badly — so the step it hands
// back is computed as though they were not there, and the scout walks straight on into them.
// That is the Wisp that hugged a camp and died on the way home, and the hole is on every leg.
const HOMEP = { x: -3000, y: -3000 };
function farther(spot, c) { return Math.hypot(spot.x - c.x, spot.y - c.y); }

check("nothing inside the bar is nothing to walk out of",
  backOffSpot({ x: 0, y: 0 }, [{ x: 2000, y: 0 }], HOMEP), null);
// The two bars are deliberately different numbers: it backs off under CREEP_PASS (750) and comes
// out beyond CREEP_BERTH (900), which is the hysteresis that stops it stepping out of routes it
// was just given — and is also what puts the camp back inside `safeLeg`'s own view, since that
// drops creeps within the BERTH of where the scout stands from its detour.
check("a graze of the berth is not an emergency",
  backOffSpot({ x: 0, y: 0 }, [{ x: 800, y: 0 }], HOMEP), null);
{
  const c = { x: 500, y: 0 };
  const out = backOffSpot({ x: 0, y: 0 }, [c], HOMEP);
  check("a creep 500 away is walked away from", out !== null, true);
  check("…out past the BERTH, not merely past the bar it tripped", farther(out, c) >= 950 - 1, true);
  check("…and directly away from it, not round it", Math.round(out.y), 0);
}
{
  // TWO MEMBERS OF ONE CAMP, which is the shape that actually occurs — `CreepCamps` links guard
  // posts up to CAMP_LINK (600) apart, so a scout that has walked up to a camp is inside the
  // berth of two or three of them at once. The POOLED bearing is one direction away from all of
  // them; "the nearest one" would alternate between their answers every pass and go nowhere.
  const a = { x: 500, y: 300 };
  const b2 = { x: 500, y: -300 };
  const out = backOffSpot({ x: 0, y: 0 }, [a, b2], HOMEP);
  check("two creeps of one camp are stepped away from on one bearing", out !== null, true);
  check("…further from the first than it was", farther(out, a) > Math.hypot(500, 300), true);
  check("…and further from the second too", farther(out, b2) > Math.hypot(500, 300), true);
  check("…straight back down the middle", Math.round(out.y), 0);
}
{
  // Surrounded: the pool cancels, so there is no "away" to name and it takes the way home.
  const ring = [{ x: 400, y: 0 }, { x: -400, y: 0 }, { x: 0, y: 400 }, { x: 0, y: -400 }];
  const out = backOffSpot({ x: 0, y: 0 }, ring, HOMEP);
  check("surrounded, it walks the way home rather than standing still", out !== null, true);
  check("…on the bearing of home", out.x < 0 && out.y < 0, true);
  check("…and it is a real point", Number.isFinite(out.x) && Number.isFinite(out.y), true);
}
check("a creep stood exactly on us cannot produce a NaN",
  Number.isFinite(backOffSpot({ x: 0, y: 0 }, [{ x: 0, y: 0 }], HOMEP).x), true);

// ASKED TWICE. `safeLeg` returns its BEST attempt rather than a guarantee, and against the wide
// berth "best" is under the berth surprisingly often — so the scout asks again for the clearance
// that actually matters (CREEP_PASS) rather than treating the wide arc's failure as "no route".
// A corridor between two camps is the shape: too narrow to keep 900 from both, wide open at 750.
{
  // A picket rather than a lone camp, so that swinging wider is no answer either — 1600 apart,
  // which leaves 800 of clearance at every gap in it and nowhere at all that keeps 900.
  const PICKET = [-4000, -2400, -800, 800, 2400, 4000].map((y) => ({ x: 0, y }));
  const worst = (leg) => Math.min(...PICKET.map((c) => nearest(leg, c)));
  const wide = safeLeg(HOME, BASE, PICKET);        // 900: not available anywhere on the line
  const pass = safeLeg(HOME, BASE, PICKET, 750);   // 750: straight through the middle gap
  check("a picket 1600 apart cannot be crossed keeping 900", worst(wide) < 900, true);
  check("…but asking for 750 crosses it", Math.round(pass.x), BASE.x);
  check("…through the gap", Math.round(pass.y), 0);
  check("…and that leg really does keep 750", worst(pass) >= 750, true);
}

// AND A WAYPOINT HAS TO BE SOMEWHERE THE SCOUT COULD STAND. The perpendicular `safeLeg` prefers
// is chosen by which side the CREEP is on, which says nothing about which side is MAP — so beside
// a camp pinned against the world's edge it threw the arc clean off it, and the pathfinder, aimed
// at a point it cannot reach, walked the unit at the nearest thing it can: the strip of ground
// the camp is standing on. (The Wisp that walked into a boundary camp on its way home instead of
// at its own Tree of Life.) The map's own answer is handed in, and a rejected arc is simply not a
// candidate.
{
  const NORTH_IS_OFF_MAP = (x, y) => y <= 0;
  const round2 = safeLeg(HOME, BASE, [ON_THE_LINE], undefined, undefined, NORTH_IS_OFF_MAP);
  check("the arc is thrown to the side that is on the map", round2.y <= 0, true);
  check("…and it still clears the camp", nearest(round2, ON_THE_LINE) > 800, true);
  // With NO arc standable the straight line stands: the pathfinder is a great deal better at
  // going round a cliff than a perpendicular is, and a reachable goal is what it needs.
  const none = safeLeg(HOME, BASE, [ON_THE_LINE], undefined, undefined, () => false);
  check("with nowhere to throw it, the straight line stands", none.x, BASE.x);
}
{
  // The back-off sweeps for a bearing that is on the map, for the same reason.
  const c = { x: 500, y: 0 };
  const WALL_TO_THE_WEST = (x) => x > -100;
  const out = backOffSpot({ x: 0, y: 0 }, [c], HOMEP, undefined, WALL_TO_THE_WEST);
  check("backed into a wall, it turns rather than walking at it", out !== null, true);
  check("…to a bearing that is on the map", out.x > -100, true);
  check("…and the turned bearing is still a back-off", farther(out, c) > 500, true);
  check("with no bearing at all it gives up rather than ordering a walk into a wall",
    backOffSpot({ x: 0, y: 0 }, [c], HOMEP, undefined, () => false), null);
}

console.log("\n-- who is sent to go and look ------------------------------------------------");

// WHO THE SCOUT IS (plus/index.ts `freeWorker`, via `onGoldDuty`). The spare worker first, then
// a lumberjack, and the gold crew last — a preference, not a filter, since a player with nothing
// but miners still sends one. `isOffField` used to be the whole of it, which works by accident on
// three races (their gold workers are literally inside something) and fails completely on the
// fourth: an Acolyte kneels in the OPEN around a Haunted Gold Mine, so the first Acolyte in
// iteration order — a member of the crew of five — was the scout, every undead game, while the
// SIXTH Acolyte the build ladder trains for exactly this job stood in the base all match.
check("an Acolyte holding a mark in a Haunted mine's ring is on gold",
  onGoldDuty({ ringSlot: 3 }), true);
check("…and the spare Acolyte beside it is not", onGoldDuty({ ringSlot: 0 }), false);
check("a worker walking to a mine is on gold before it arrives",
  onGoldDuty({ order: "harvest", resKind: "gold" }), true);
check("a worker down a shaft is on gold", onGoldDuty({ inMineId: 7 }), true);
// The haul home is the same job walked the other way — and re-sending it to the mine is a
// MANUAL order that restores the collision the auto round trip drops, which is how a crew of
// ghosts got one solid body walking against it every pass (AiPlayer.alreadyHarvesting).
check("a worker carrying its gold home is on gold", onGoldDuty({ order: "return", resKind: "gold" }), true);
check("a lumberjack is not", onGoldDuty({ order: "harvest", resKind: "lumber" }), false);
check("…nor one hauling lumber home", onGoldDuty({ order: "return", resKind: "lumber" }), false);
check("and neither is an idle worker", onGoldDuty({ order: "stop", resKind: null }), false);

console.log("\n-- the wounded walk out of the fight ------------------------------------------");

// THE PULL-BACK (plus/index.ts `pullPass`). A unit on its last quarter steps out of the line,
// stays out on a clock of its own, and goes back in — and the whole rule stands or falls on the
// SECOND half of that: a soldier released at a hair under the bar wants pulling again on the
// very next pass, and a rule with no memory is a unit that walks in and out of the battle
// instead of fighting in it. None of these numbers are Warcraft III's (see the file header).

// Easy does not do this at all — issue #124's easy computer gives an order and watches it happen.
check("easy never pulls a unit out", pullDue(undefined, 0.05, PLUS_EASY.pullOutHp, 100), false);
check("normal pulls one out at a quarter health", pullDue(undefined, 0.2, PLUS_NORMAL.pullOutHp, 100), true);
check("insane too", pullDue(undefined, 0.2, PLUS_INSANE.pullOutHp, 100), true);
check("…but not a unit that is merely scratched", pullDue(undefined, 0.5, PLUS_NORMAL.pullOutHp, 100), false);

// The see-saw guard, end to end: pulled at t=100, out until 110, and not pullable again until
// 145 however hurt it is when it rejoins.
const entry = { x: 0, y: 0, until: 110, next: 145 };
check("while it is out, it is OUT (commit and squadFood skip it)", pulledOut(entry, 105), true);
check("…and it rejoins when the hold expires", pulledOut(entry, 111), false);
check("it is not pulled again the instant it rejoins", pullDue(entry, 0.1, 0.25, 111), false);
check("…nor while it is still out", pullDue(entry, 0.1, 0.25, 105), false);
check("…and it may be, once its own cooldown is up", pullDue(entry, 0.1, 0.25, 146), true);

// WHERE it goes: behind the army, away from what is hitting it — and a screen away rather than
// a step ("around 800-1000", the developer's own distance).
const ENEMY = { x: 1000, y: 0 };
const LINE = { x: 0, y: 0 };      // the army's anchor, standing in the fight
const AHEAD = { x: 300, y: 0 };   // …and the wounded soldier, out in front of it
const back = pullBackSpot(AHEAD, ENEMY, LINE);
check("the spot is on the far side of the army from the enemy", back.x < LINE.x, true);
check("…a screen behind it", Math.round(Math.hypot(back.x - LINE.x, back.y - LINE.y)), 900);
check("…which is further still from the enemy", Math.round(Math.hypot(back.x - ENEMY.x, back.y - ENEMY.y)), 1900);

// Measured from the ARMY rather than from the unit's feet: a straggler already at the back does
// not walk another nine hundred units, and one out in front walks all the way past the line.
const BEHIND = { x: -800, y: 0 };
check("a unit already behind the line is sent to the same spot as one in front of it",
  Math.round(pullBackSpot(BEHIND, ENEMY, LINE).x), Math.round(back.x));

// …and with no army left to stand behind, it backs off its own line instead.
const alone = pullBackSpot(AHEAD, ENEMY, null);
check("with no army, it backs away from the enemy on its own line", Math.round(alone.x), -600);
check("a degenerate anchor cannot produce a NaN destination",
  Number.isFinite(pullBackSpot(ENEMY, ENEMY, ENEMY).x), true);

// ==========================================================================================
// A MARCH IS WALKED, NOT FOUGHT — `marching`.
//
// Reported: "some army units are distracted by creep camps and they stop following their
// captain." A column under an attack-move fights whatever its outside rank can reach, which on
// a melee map is every camp the road runs past — so while the party is travelling it moves
// instead, and only attack-moves once it is there. What has to be pinned is BOTH directions:
// an over-eager version of this is an army that walks straight through the fight it was sent to.
// ==========================================================================================
{
  const HERE = { x: 0, y: 0 };
  const FAR = { x: 4000, y: 0 };
  const NEAR = { x: 800, y: 0 }; // inside MARCH_DIRECT (900) — practically there

  check("a long leg is a march", marching("attacking", HERE, FAR.x, FAR.y), true);
  check("…and so is the walk to a creep camp", marching("massing", HERE, FAR.x, FAR.y), true);
  // The changeover is `MARCH_DIRECT`, the same bound `marchAim` stops detouring at.
  check("arriving is not", marching("attacking", HERE, NEAR.x, NEAR.y), false);
  check("…and neither is standing on the objective", marching("attacking", HERE, 0, 0), false);
  // A defence is a fight by definition, and a retreat already walks under its own orders.
  check("a base under attack is never a march", marching("defending", HERE, FAR.x, FAR.y), false);
  check("…nor is a retreat", marching("retreating", HERE, FAR.x, FAR.y), false);
  // THE ONE THING A COLUMN MUST NOT WALK PAST. Creeps are not in this — they stand where they
  // stand and they leash home — but a player's army chases, reinforces, and is why the wave is out.
  check("an enemy ARMY in reach ends the march", marching("attacking", HERE, FAR.x, FAR.y, true), false);
  // …and with no army at all there is nothing to anchor a march on.
  check("no anchor, no march", marching("attacking", null, FAR.x, FAR.y), false);
}

// ==========================================================================================
// CONTACT IS MEASURED AGAINST THE WHOLE COLUMN — `inContact`.
//
// Reported: "if the Computer+ AI is moving towards a different goal and they meet an opponent on
// the way, they must change their mind and commit to fighting the opponent that they just met
// instead of trying to pass through the opponent's army." Contact used to be measured from the
// anchor alone, and the anchor is the CAPTAIN — one point at the head of a column that on a long
// march is strung out behind it. An enemy beside the road met the TAIL while the hero was already
// past it: nothing registered, `marching` stayed true, and a plain move does not fight back.
// ==========================================================================================
{
  // A hero at the front and the army trailing two thousand units behind it — an ordinary march.
  const FRAME = {
    spots: [{ x: 4000, y: 0 }, { x: 3400, y: 0 }, { x: 2600, y: 0 }, { x: 2000, y: 0 }],
    minX: 2000 - 1400, maxX: 4000 + 1400, minY: -1400, maxY: 1400,
  };
  check("an enemy in front of the captain is contact", inContact(FRAME, 4600, 0), true);
  // The one this exists for: 2600 from the hero is nothing to the hero and 600 to the rear rank.
  check("…and so is one that has met the TAIL of the column", inContact(FRAME, 1400, 0), true);
  check("…which the captain alone could not see", Math.hypot(1400 - 4000, 0) > 1400, true);
  // Both bounds still mean something: the box rejects in O(1) and the bodies decide the rest.
  check("something a screen off the column's flank is not", inContact(FRAME, 3000, 1500), false);
  check("nor is one behind the whole column", inContact(FRAME, 500, 0), false);
}

// ==========================================================================================
// THE ARMY MOVES AS ONE BODY — `cohesionCall`.
//
// Reported: "there are a lot of stranded units during the mid to late game which are not
// sticking to their captain". Two of them were this function's own test ORDER:
//
//   1. LOST WAS ASKED AFTER FIGHTING. A unit that is in a fight is left in it, because pulling
//      one soldier out of a battle is not cohesion — but that rule was reached before the one
//      that says a unit a screen and a half from the army is not in a battle at all, it is on
//      its own. So one Grunt that picked something up on the walk was pinned out there for as
//      long as anything hostile stayed within 500 of it, which on a melee map is until it dies.
//   2. A HOLD HAD NO DEADLINE. "Wait for the body" only ever regroups an army while the body is
//      actually closing; when it is not — a straggler behind a treeline, half the group waiting
//      on the other half — the unit stood in a field for the rest of the match, and
//      `freezePass` deliberately does not watch a unit that was TOLD to stand still.
//
// Both directions matter here, and the false ones matter more: an over-eager version of this
// walks the whole army backwards every pass and arrives nowhere (see `COHESION_RESUME`).
// None of these numbers are Warcraft III's — nothing in the install describes an AI at all.
// ==========================================================================================
{
  // (off, waiting, heldFor, fighting, leading)
  const call = (off, waiting, heldFor, fighting, leading) =>
    cohesionCall(off, waiting, heldFor, fighting, leading);

  // WITH THE GROUP: nothing to do, whichever way it is facing.
  check("a unit with the army marches on", call(300, false, 0, false, true), "none");
  check("…and one exactly on the radius still is", call(600, false, 0, false, true), "none");
  // THE HYSTERESIS: a unit already holding waits until the body is properly with it (350),
  // not until it is a hair inside the 600 that stopped it — or the leader see-saws.
  check("a held unit is not released at the radius that stopped it", call(500, true, 1, false, true), "wait");
  check("…and is released once the body is properly with it", call(300, true, 1, false, true), "none");

  // OUT IN FRONT: it stands, and it is never walked backwards.
  check("a leader out in front waits for the body", call(900, false, 0, false, true), "wait");
  check("a straggler behind is carried forward by the wave's own order", call(900, false, 0, false, false), "none");

  // IN A FIGHT: left in it. Pulling one soldier out of a battle is not cohesion.
  check("a leader in a fight is left in it", call(900, false, 0, true, true), "none");

  // LOST — beyond FOLLOW_RADIUS (1400) there is no fight to be pulled out of, only itself and
  // whatever found it. This is the test order that stranded people.
  check("a lost unit goes and finds the army", call(1500, false, 0, false, false), "follow");
  check("…even while something is swinging at it", call(1500, false, 0, true, false), "follow");
  check("…and even if it was the one holding", call(1500, true, 1, true, true), "follow");
  check("…but 1400 is still merely trailing", call(1400, false, 0, false, false), "none");

  // THE DEADLINE. A hold that is not working ends in a REGROUP, never in "carry on": walking
  // on is what put the unit out here.
  check("a hold that is not working ends", call(900, true, 15, false, true), "follow");
  check("…but not before it has had its time", call(900, true, 14, false, true), "wait");
  check("…and a hold that is fighting is not on the clock at all", call(900, true, 60, true, true), "none");
}

// ==========================================================================================
console.log("\n-- winning, losing, and pressing on -----------------------------------------");
// ==========================================================================================
{
  const { noteHeroKills, heroesDown, losingFight } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
  // "When the enemy heroes are dead, the AI that won the fight must attack their base." What
  // counts is a hero that went down IN FRONT OF US — in contact within a few seconds of dying.
  const heroes = new Map([[1, { seen: 10 }], [2, { seen: 10 }]]);
  const killed = new Set();
  const table = new Map([[1, { hp: 0 }], [2, { hp: 300 }]]);
  noteHeroKills(heroes, killed, (id) => table.get(id), 11);
  check("a hero dead in the fight is counted", killed.has(1), true);
  check("…a live one is not", killed.has(2), false);
  check("…so their heroes are not all down yet", heroesDown(heroes, killed), false);
  table.set(2, { hp: 0 });
  noteHeroKills(heroes, killed, (id) => table.get(id), 30);
  check("a hero that died long after it left our sight is not a kill we saw", killed.has(2), false);
  heroes.set(2, { seen: 29 });
  noteHeroKills(heroes, killed, (id) => table.get(id), 30);
  check("…one that died in contact is", heroesDown(heroes, killed), true);
  table.delete(3);
  heroes.set(3, { seen: 30 });
  noteHeroKills(heroes, killed, (id) => table.get(id), 31);
  check("a hero gone from the table (its body decayed) is down too", killed.has(3), true);
  check("a fight that brought no heroes has none down", heroesDown(new Map(), new Set()), false);

  // "When a fight is being lost, the losing AI must fall back." Read off both armies, not only
  // off our own hit points — but only once the fight has cost us something.
  check("outweighed and bleeding: lost", losingFight(50, 80, 100), true);
  check("outweighed at first sight is contactPass's call, not this one", losingFight(100, 140, 100), false);
  check("bleeding but still the stronger army: fight on", losingFight(50, 40, 100), false);
  check("nothing in front of us: not lost", losingFight(10, 0, 100), false);
}

console.log("\n-- STUTTER-STEP (Insane's ranged micro between shots) -------------------");
{
  const archer = (o = {}) => ({ id: 1, x: 0, y: 0, radius: 16, speed: 270, swingLeft: -1, cooldownLeft: 1.2, targetId: 2, moving: false, weapon: { ranged: true, range: 500 }, ...o });
  const grunt = (o = {}) => ({ id: 2, x: 60, y: 0, radius: 16, speed: 270, swingLeft: -1, cooldownLeft: 0, targetId: 1, moving: false, weapon: { ranged: false, range: 100 }, ...o });
  check("PLUS_INSANE stutter-steps", PLUS_INSANE.stutterStep, true);
  check("…and nobody else does", PLUS_NORMAL.stutterStep || PLUS_EASY.stutterStep, false);
  const away = stutterAim(archer(), grunt());
  check("a melee unit on top of it: the archer steps AWAY", away !== null && away.x < 0, true);
  check("…no further than one step", away !== null && Math.abs(away.x) <= 200, true);
  check("not mid-swing", stutterAim(archer({ swingLeft: 0.1 }), grunt()), null);
  check("not with the weapon nearly ready (the turn back would cost the shot)", stutterAim(archer({ cooldownLeft: 0.3 }), grunt()), null);
  check("not from a melee unit that is hitting somebody else", stutterAim(archer(), grunt({ targetId: 9 })), null);
  check("not from a RANGED one", stutterAim(archer(), grunt({ weapon: { ranged: true, range: 400 } })), null);
  const after = stutterAim(archer(), grunt({ x: 480, moving: true, targetId: 7 }));
  check("a target backing off out of range: the archer steps AFTER it", after !== null && after.x > 0, true);
  check("…never closer than half its range", after !== null && 480 - 32 - after.x >= 250 - 1, true);
  check("a target standing in range: no step at all", stutterAim(archer(), grunt({ x: 300, targetId: 7 })), null);
  check("a melee unit (a Footman) never stutters", stutterAim(archer({ weapon: { ranged: false, range: 90 } }), grunt()), null);
}

console.log("\n-- the ranged line finishes the wounded in reach (finishWounded) ---------");
{
  // The developer's Insane: "must try to focus down targets with low health first (if directly
  // in range)". An Archer at the origin (range 500), a Rifleman's blow of ~20.
  const { finishPick, meanBlow } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
  const archer = { id: 1, x: 0, y: 0, radius: 16, hp: 245, maxHp: 245, weapon: { ranged: true, range: 500, damage: 16, dice: 1, sides: 3 } };
  const foe = (id, x, hp, maxHp = 400) => ({ id, x, y: 0, radius: 16, hp, maxHp });
  const yes = () => true;
  const near = [foe(2, 300, 380), foe(3, 400, 90), foe(4, 450, 60)];
  check("the weakest wounded body in reach is the one shot", finishPick(archer, near, new Map(), yes)?.id, 4);
  check("…a healthy one never is", finishPick(archer, [foe(2, 300, 380)], new Map(), yes), null);
  check("…nor a wounded one it would have to WALK to", finishPick(archer, [foe(5, 900, 40)], new Map(), yes), null);
  check("…nor one the blows already promised will kill", finishPick(archer, near, new Map([[4, 60]]), yes)?.id, 3);
  check("…nor one it may not touch (the sim's `weaponVs`, our eyes)", finishPick(archer, near, new Map(), (t) => t.id !== 4)?.id, 3);
  check("a melee unit picks nothing here", finishPick({ ...archer, weapon: { ...archer.weapon, ranged: false } }, near, new Map(), yes), null);
  check("a blow is the base and the mean of the dice", meanBlow({ damage: 16, dice: 1, sides: 3 }), 18);
  check("Insane finishes the wounded", PLUS_INSANE.finishWounded, true);
  check("…Normal does not", PLUS_NORMAL.finishWounded, false);
}

console.log("\n-- a melee hero swings at what it can reach (meleeHeroReach) ------------");
{
  // The developer's Insane: "we only focus casters if within the immediate attack range of the
  // hero, otherwise focus the best target within attack range (e.g ranged units first, melee
  // units then and heroes depending on what's the best to target e.g. a hero with lower health)".
  // A Blademaster at the origin, melee range 100.
  const { meleeHeroPick, MELEE_REACH } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
  const { aimCtx } = require(join(REPO, ".sim-build", "src", "ai", "plus", "targeting.js"));
  const ctx = aimCtx(PLUS_INSANE);
  const bm = { id: 1, x: 0, y: 0, radius: 32, hp: 800, maxHp: 800, isHero: true, targetId: 0,
    weapon: { ranged: false, range: 100, damage: 25, dice: 1, sides: 12, cooldown: 1.5, enabled: true } };
  let nid = 10;
  const body = (o) => ({ id: nid++, y: 0, radius: 16, hp: 400, maxHp: 400, mana: 0, maxMana: 0, isHero: false, isSummon: false,
    isPeon: false, building: null, level: 1, weapon: { ranged: false, range: 100, damage: 12, dice: 1, sides: 2, cooldown: 1.35, enabled: true }, ...o });
  const yes = () => true;
  const close = 100 + MELEE_REACH + 32 + 16 - 10; // centre distance just inside "immediate" reach
  const priestFar = body({ x: 600, maxMana: 200, mana: 200, weapon: { ranged: true, range: 600, damage: 8, dice: 1, sides: 2, cooldown: 2, enabled: true } });
  const footman = body({ x: close });
  const rifleman = body({ x: -close, weapon: { ranged: true, range: 500, damage: 21, dice: 1, sides: 6, cooldown: 1.5, enabled: true } });
  check("the group's focus — a Priest at the back — is NOT walked to",
    meleeHeroPick(bm, [priestFar, footman, rifleman], priestFar, ctx, 700, yes) === priestFar, false);
  check("…a ranged unit in reach comes first", meleeHeroPick(bm, [priestFar, footman, rifleman], priestFar, ctx, 700, yes)?.id, rifleman.id);
  check("…then a melee one", meleeHeroPick(bm, [priestFar, footman], priestFar, ctx, 700, yes)?.id, footman.id);
  const priestNear = { ...priestFar, id: nid++, x: 0, y: close };
  check("a caster IN reach is taken", meleeHeroPick(bm, [priestNear, footman, rifleman], null, ctx, 700, yes)?.id, priestNear.id);
  check("…and so is the group's focus once it is beside the hero",
    meleeHeroPick(bm, [priestNear, footman, rifleman], priestNear, ctx, 700, yes)?.id, priestNear.id);
  const heroLow = body({ x: 0, y: -close, isHero: true, hp: 150, maxHp: 700, level: 3 });
  const heroFull = body({ x: 0, y: -close, isHero: true, hp: 700, maxHp: 700, level: 3 });
  check("a hero in reach on low health beats a ranged unit", meleeHeroPick(bm, [heroLow, rifleman], null, ctx, 700, yes)?.id, heroLow.id);
  check("…a healthy one does not", meleeHeroPick(bm, [heroFull, rifleman], null, ctx, 700, yes)?.id, rifleman.id);
  const scratched = body({ x: 0, y: close, hp: 330 });
  check("what it is already swinging at is kept unless the best is clearly better",
    meleeHeroPick({ ...bm, targetId: footman.id }, [footman, scratched], null, ctx, 700, yes)?.id, footman.id);
  check("…and a ranged unit in reach IS clearly better",
    meleeHeroPick({ ...bm, targetId: footman.id }, [footman, rifleman], null, ctx, 700, yes)?.id, rifleman.id);
  const footFar = body({ x: 300 });
  check("nothing in reach: the nearest worthwhile body, not the Priest",
    meleeHeroPick(bm, [priestFar, footFar], priestFar, ctx, 700, yes)?.id, footFar.id);
  check("nothing it may hit within the look: no pick", meleeHeroPick(bm, [body({ x: 2000 })], null, ctx, 700, yes), null);
  check("a ranged hero is not this rule's", meleeHeroPick({ ...bm, weapon: { ...bm.weapon, ranged: true } }, [footman], null, ctx, 700, yes), null);
  check("Insane only", PLUS_INSANE.meleeHeroReach && !PLUS_NORMAL.meleeHeroReach, true);
}

console.log("\n-- INSANE-ONLY MICRO (rejoin on arrival, send home, dispel summons) ------");
{
  // The developer's: ranged soldiers walked out at low health rejoin once they reach the spot,
  // anything under 15 % — heroes and ranged units too — goes home and rejoins at 22 %, and
  // dispels go on enemy summons — "ONLY the Insane difficulty".
  check("Insane: a ranged pull-out rejoins on arrival", PLUS_INSANE.pullRejoin, true);
  check("Insane: a unit under 15 % goes home", PLUS_INSANE.sendHomeHp, 0.15);
  check("…and is safe to rejoin at 22 %", PLUS_INSANE.rejoinHp, 0.22);
  check("…below the pull-out bar, so it is the later of the two", PLUS_INSANE.sendHomeHp < PLUS_INSANE.pullOutHp, true);
  check("…and the rejoin bar above the trip's own", PLUS_INSANE.rejoinHp > PLUS_INSANE.sendHomeHp, true);
  check("Insane: dispels kill enemy summons", PLUS_INSANE.dispelSummons, true);
  for (const [name, p] of [["Normal", PLUS_NORMAL], ["Easy", PLUS_EASY]]) {
    check(`${name} does none of the three`, p.pullRejoin || p.sendHomeHp > 0 || p.dispelSummons, false);
  }
  check("Normal's whole-army ceiling is 17 food", PLUS_NORMAL.armyFood, 17);
}


// NORMAL'S CEILING COMES OFF AT 25:00 (`liveProfile`, `PlusProfile.unlockAt`) — the developer's
// "remove the food cap after minute 25 … so that games can finish in all-out brawls". Before it
// the profile is handed over untouched; after it the army may grow to the engine's own ceiling.
{
  const { liveProfile, PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));
  check("Normal keeps its ceiling before 25:00", liveProfile(PLUS_NORMAL, 1499).armyFood, PLUS_NORMAL.armyFood);
  check("…and the very same profile object", liveProfile(PLUS_NORMAL, 1499) === PLUS_NORMAL, true);
  check("Normal's ceiling comes off at 25:00", liveProfile(PLUS_NORMAL, 1500).armyFood >= 90, true);
  check("…and its waves wait for more army", liveProfile(PLUS_NORMAL, 1500).attackFood, PLUS_NORMAL.lateAttackFood);
  check("…which is more than before", PLUS_NORMAL.lateAttackFood > PLUS_NORMAL.attackFood, true);
  check("…and nothing else about it changes", liveProfile(PLUS_NORMAL, 1500).waveGap, PLUS_NORMAL.waveGap);
  check("no two seats of one difficulty keep one first-wave clock",
    [PLUS_EASY, PLUS_NORMAL, PLUS_INSANE].every((p) => p.firstAttackSpread > 0), true);
  check("Easy never unlocks", liveProfile(PLUS_EASY, 99999).armyFood, PLUS_EASY.armyFood);
  check("Insane never unlocks", liveProfile(PLUS_INSANE, 99999).armyFood, PLUS_INSANE.armyFood);
}

// WHAT A WON FIGHT IS SPENT ON (`winPlan`). The developer: winning used to mean attacking the
// loser's base every time; now it is a roll — expand FIRST, 40 % (50 % on one mine), then
// attack 30 % before 7:30 and 45 % after, and carrying on is whatever is left over. The
// developer: "give chance to the winning Computer+ AI to expand … instead of attacking".
{
  const { winPlan } = require(join(REPO, ".sim-build", "src", "ai", "plus", "index.js"));
  const share = (clock, canExpand, mines = 2) => {
    const n = { attack: 0, expand: 0, carryOn: 0 };
    const N = 10000;
    for (let i = 0; i < N; i++) n[winPlan(i / N, clock, canExpand, mines)]++;
    return { attack: n.attack / N, expand: n.expand / N, carryOn: n.carryOn / N };
  };
  const r2 = (x) => Math.round(x * 100) / 100;
  const early = share(300, true);
  check("before 7:30: expand 40 %", r2(early.expand), 0.4);
  check("before 7:30: attack 30 %", r2(early.attack), 0.3);
  check("before 7:30: carry on 30 %", r2(early.carryOn), 0.3);
  const late = share(450, true);
  check("from 7:30: expand 40 %", r2(late.expand), 0.4);
  check("from 7:30: attack 45 %", r2(late.attack), 0.45);
  check("from 7:30: carry on 15 %", r2(late.carryOn), 0.15);
  const oneMine = share(450, true, 1);
  check("on one mine the win is spent on the next one half the time", r2(oneMine.expand), 0.5);
  check("…and expanding outranks attacking there", oneMine.expand > oneMine.attack, true);
  const shut = share(600, false);
  check("an expansion it cannot take is carrying on instead", shut.expand === 0 && Math.round(shut.carryOn * 100) === 55, true);
}


console.log("\n-- a hero below 40 % goes home to heal, sometimes -----------------------------");
{
  const yes = () => true, no = () => false;
  check("a healthy hero never goes", healTripStep(-1, 0.6, true, false, yes).go, false);
  check("a hero at 35 % out on the map goes when the coin says so", healTripStep(-1, 0.35, true, false, yes).go, true);
  check("…and stays when it does not", healTripStep(-1, 0.35, true, false, no).go, false);
  check("…which is remembered for this wound", healTripStep(-1, 0.35, true, false, no).roll, 0);
  check("…so the same wound is not re-tossed", healTripStep(0, 0.2, true, false, yes).go, false);
  check("one wound, one trip — spent after it goes", healTripStep(2, 0.3, true, false, yes).go, false);
  check("never in the middle of a fight", healTripStep(-1, 0.3, true, true, yes).go, false);
  check("…but a fight does not spend the toss", healTripStep(-1, 0.3, true, true, yes).roll, -1);
  check("never from inside its own towns", healTripStep(-1, 0.3, false, false, yes).go, false);
  check("healed past the line re-arms it", healTripStep(2, 0.45, true, false, yes).roll, -1);
}

console.log(failed ? `\n${failed} FAILED\n` : "\nall ok\n");
process.exit(failed ? 1 : 0);
