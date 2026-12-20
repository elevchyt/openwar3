// Headless check of when Computer+ accepts it has lost (src/ai/plus/chatter.ts `hopeless`).
//
// The bug this exists for: an AI that never conceded. A player finished a game by razing the
// base building by building, minutes after it was decided, because BOTH of the original two
// clauses are vetoed by a surviving WORKER — clause 1 by "somebody could still put a hall back
// up", clause 2 by `workers === 0` — and a worker is precisely the last thing a player kills.
// Two Peons in a corner with gold banked held the concession open indefinitely.
//
// The bug BESIDE it, and the reason for the second half of the file: each of those clauses is a
// whole defeat, so a position two thirds of the way into three of them at once matched none and
// read as perfectly healthy — every hero dead and the hall razed is not itself any of the five.
// `despair` weighs the parts instead, and those two are the heavy terms.
//
// `hopeless` is pure — nine numbers in, a boolean out, no world — so the positions it has to
// read correctly are testable exactly as written. Both directions matter and the false one
// matters more: an AI that concedes a game it could still play is worse than one that never
// concedes at all, so every "plays on" case below is a position a real melee player recovers.
//
// None of these numbers are Warcraft III's — nothing in the install describes an AI that
// resigns (see docs/computer-plus.md) — so this pins OUR ruling, and a later edit to it is a
// deliberate one.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { hopeless, despair, goneShare, goneCount, teamLost, DESPAIR, CONCEDE_AT, WORKER_ECONOMY, ARMY_REMNANT, CONCEDE_NOT_BEFORE, LEAVE_AFTER, HERO_DEATHS_BEHIND, FIRST_HERO_LEVELS_BEHIND } = require(join(REPO, ".sim-build", "src", "ai", "plus", "chatter.js"));
const { PLUS_EASY, PLUS_NORMAL, PLUS_INSANE } = require(join(REPO, ".sim-build", "src", "ai", "plus", "profile.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// The Great Hall's own price, which is what `mannersPass` reads off the registry for an orc.
const HALL = 385;
const at = (o) => ({ halls: 0, structures: 0, workers: 0, armyFood: 0, armyUnits: 0, gold: 0, invaders: 0,
  invaderHeroes: 0, heroes: 0, heroesReviving: 0, heroesLost: 0, teamGone: 0, heroDeathLead: 0, firstHeroGap: 0, ...o });
// A position with a base and an army standing — what clause 4's cases vary the HEROES of, so
// that nothing in them can be passing for one of the first three clauses' reasons.
const holding = (o) => at({ halls: 1, structures: 6, workers: 5, armyFood: 30, armyUnits: 10, gold: 500, ...o });

console.log("\n-- positions that are still games ------------------------------------------");

check("a melee opening is not a defeat",
  hopeless(at({ halls: 1, structures: 3, workers: 5, gold: 200 }), HALL), false);
check("an army traded away, with the base intact",
  hopeless(at({ halls: 1, structures: 6, workers: 5, gold: 400 }), HALL), false);
// The line the third clause deliberately does NOT cross: a hall standing means it can rebuild.
check("the base is being razed, but the hall still stands",
  hopeless(at({ halls: 1, structures: 2, workers: 3, gold: 600, invaders: 8 }), HALL), false);
// `armyFood` counts production queues too, so a building still making soldiers is an answer.
check("hall gone and raiders in the base, but a Barracks is still training",
  hopeless(at({ structures: 2, workers: 2, armyFood: 6, armyUnits: 3, gold: 900, invaders: 6 }), HALL), false);
check("hall gone, but nothing is standing on the base — it can rebuild",
  hopeless(at({ structures: 2, workers: 2, gold: 900, invaders: 0 }), HALL), false);
check("no hall yet the purse and the builders are there (clause 1's own veto)",
  hopeless(at({ structures: 2, workers: 2, gold: 900 }), HALL), false);

console.log("\n-- positions with no move left ---------------------------------------------");

// THE REPORTED CASE. Before clause 3 this read "plays on" and the player had to raze the base.
check("hall razed, army dead, the enemy standing in the base, two peons and gold left",
  hopeless(at({ structures: 2, workers: 2, gold: 900, invaders: 6 }), HALL), true);
check("…one peon hiding in a corner changes nothing",
  hopeless(at({ structures: 1, workers: 1, gold: 1500, invaders: 8 }), HALL), true);
check("clause 1 still stands: no hall and nobody to build one",
  hopeless(at({ structures: 2, gold: 900 }), HALL), true);
check("clause 1 still stands: no hall and not the gold for one",
  hopeless(at({ structures: 2, workers: 2, gold: 50 }), HALL), true);
check("clause 2 still stands: raiders in the base, no army, no workers",
  hopeless(at({ halls: 1, structures: 4, gold: 900, invaders: 6 }), HALL), true);

console.log("\n-- clause 4: heroless against a live enemy hero in the base ----------------");

// The three parts of the rule, each removed in turn from a position that otherwise fires.
check("our hero is dead, theirs is alive and in our base",
  hopeless(holding({ heroesLost: 1, invaders: 9, invaderHeroes: 1 }), HALL), true);
check("…still true with a whole base and army standing: this clause reads the FIGHT",
  hopeless(holding({ halls: 3, structures: 14, armyFood: 60, armyUnits: 20, gold: 2000, heroesLost: 3, invaders: 12, invaderHeroes: 2 }), HALL), true);

check("…but not while one of ours is still on the field",
  hopeless(holding({ heroes: 1, heroesLost: 1, invaders: 9, invaderHeroes: 1 }), HALL), false);
// `standing()` counts a hero on an altar's clock into `heroes` — it is coming back, not gone.
check("…nor while ours is on the altar's revival clock",
  hopeless(holding({ heroes: 1, heroesLost: 1, invaders: 9, invaderHeroes: 1 }), HALL), false);
check("…nor when the raid has no hero in it",
  hopeless(holding({ heroesLost: 1, invaders: 9, invaderHeroes: 0 }), HALL), false);
check("…nor when their hero is not in our base (invaderHeroes counts only the group attacking)",
  hopeless(holding({ heroesLost: 1, invaders: 0, invaderHeroes: 0 }), HALL), false);

// The guard that keeps clause 4 off the opening. "We have no hero" is also true of every
// player who has not built one yet, so without `heroesLost` an early hero RUSH reads as a lost
// game. The fallen roster is empty here because there is nothing on it to be empty of.
check("a hero rush at the two-minute floor is NOT a lost game — we never had a hero to lose",
  hopeless(holding({ heroesLost: 0, invaders: 6, invaderHeroes: 1 }), HALL), false);

console.log("\n-- clause 5: no hero, no army, and them in your base -----------------------");

// The clause 4 case, minus the enemy hero — which is how a real game actually ends: the
// player's hero is off elsewhere while the rest of their army razes the base. Reported as
// "it took quite a while for the AI to leave even though it lost its hero and didn't have an
// army", and before clause 5 nothing fired at all in that position.
check("our hero dead, our army gone, and their ARMY (no hero) in our base",
  hopeless(at({ halls: 2, structures: 8, workers: 4, gold: 700, heroesLost: 1, invaders: 7 }), HALL), true);
check("…still true with a full purse and a base standing: there is nothing to spend it on",
  hopeless(at({ halls: 3, structures: 15, workers: 9, gold: 4000, heroesLost: 2, invaders: 4 }), HALL), true);

// …and the three ways out of it, each of which is a real route back.
check("…but not while an army of ours is still on the field",
  hopeless(at({ halls: 2, structures: 8, workers: 4, armyFood: 12, armyUnits: 4, gold: 700, heroesLost: 1, invaders: 7 }), HALL), false);
check("…nor once the raiders have left",
  hopeless(at({ halls: 2, structures: 8, workers: 4, gold: 700, heroesLost: 1, invaders: 0 }), HALL), false);
check("…nor while a hero of ours is up (or on the altar's clock)",
  hopeless(at({ halls: 2, structures: 8, workers: 4, gold: 700, heroes: 1, heroesLost: 1, invaders: 7 }), HALL), false);
// The same opening guard clause 4 carries: never having built a hero is not having lost one.
check("…and a hero rush against a player who has no hero YET is not a lost game",
  hopeless(at({ halls: 2, structures: 8, workers: 4, gold: 700, heroesLost: 0, invaders: 7 }), HALL), false);

console.log("\n-- half the team has gone ---------------------------------------------------");

// The other concession, and the one that is not a reading of this player's own board at all:
// `teamLost` (plus/chatter.ts). `team` is the roster as it started — every seat that has ever
// been an ally — and `allies` is who is still playing: a seat whose game is over
// (`PlusHost.playerOut`, since a leaver's units stay on the field shared with its team) or one
// with nothing left on the map. See docs/computer-plus.md.
check("a 1v1 can never concede for this reason", teamLost([], []), false);
// A 2v2 is the developer's ruling: the partner leaving ends it, at once and whatever the board.
check("a 2v2 with the partner still playing plays on", teamLost([1], [1]), false);
check("…and concedes the moment the partner goes", teamLost([1], []), true);
// Half or MORE, so one of two is already it — a 3v3 that is now a 2v3 has lost half its team.
check("a 3v3 concedes when one of its two teammates goes", teamLost([1, 2], [2]), true);
check("…and of course when both do", teamLost([1, 2], []), true);
// …while one of THREE is under half, which is the case the "or more" does not reach.
check("a 4v4 with one of its three gone plays on", teamLost([1, 2, 3], [2, 3]), false);
check("…and concedes at two of three", teamLost([1, 2, 3], [3]), true);
// The roster is latched precisely so this stays true: re-deriving it would drop the departed
// from both sides of the ratio at once and the rule would never fire.
check("a shrinking roster would never fire — the latched one does", teamLost([1, 2, 3], [1]), true);

// …and BELOW that bar a departure is not nothing either: it is a PER-HEAD weight
// (`DESPAIR.teamGone` for each teammate gone), counted off the same two lists.
check("a 1v1 has no team to lose", goneCount([], []), 0);
check("a 4v4 down one of its three has lost one teammate", goneCount([1, 2, 3], [2, 3]), 1);
check("…and the share is still a third, for the bar", goneShare([1, 2, 3], [2, 3]), 1 / 3);
check("each teammate gone is half a defeat by itself",
  despair(holding({ heroes: 1, workers: 12, teamGone: 1 }), HALL), 0.5);
// Below the hard rule (a 4v4 down one of three) one departure is half a defeat: healthy, it plays on…
check("a healthy player one teammate down plays on — one departure is half, not whole",
  hopeless(at({ halls: 1, structures: 9, workers: 12, armyFood: 40, armyUnits: 12, gold: 800, heroes: 2, teamGone: 1 }), HALL), false);
// …but half a defeat beside ANY heavy term is a whole one: the hero down, or the hall.
check("…and concedes once its heroes are down as well",
  hopeless(holding({ workers: 12, heroesLost: 1, teamGone: 1 }), HALL), true);
check("…or once its hall is razed as well",
  hopeless(at({ structures: 5, workers: 12, armyFood: 30, armyUnits: 10, gold: 800, heroes: 1, teamGone: 1 }), HALL), true);
// The one place it can change an answer in a 4v4: a position the hard rule and every clause
// are silent about, which a teammate walking out tips over.
// Hero dead, army traded, the raid seen off — 0.8, and every clause silent: the hall stands
// (1, 3), a worker is on it (2), and nobody is in the base (2, 3, 5) let alone a hero (4).
const wounded = { halls: 2, structures: 9, workers: 12, gold: 800, heroesLost: 1 };
check("no hero and no army left, in a 4v4 with the team intact — plays on",
  hopeless(at(wounded), HALL), false);
check("…and the same position concedes once one of the three teammates has gone",
  hopeless(at({ ...wounded, teamGone: 1 }), HALL), true);
check("a healthy player on a broken team still plays on — one departure does not carry a game alone",
  hopeless(at({ halls: 2, structures: 9, workers: 12, armyFood: 40, armyUnits: 12, gold: 800, heroes: 2, teamGone: 1 }), HALL), false);
check("…but two departures do, in a team too large for the hard rule (a 6v6 down two of five)",
  hopeless(at({ halls: 2, structures: 9, workers: 12, armyFood: 40, armyUnits: 12, gold: 800, heroes: 2, teamGone: 2 }), HALL), true);

console.log("\n-- the weighed reading -----------------------------------------------------");

// The second half of `hopeless`: the five clauses each describe a WHOLE defeat, so a position
// two thirds of the way into three of them at once matched none and read as healthy. `despair`
// adds the parts up instead, and the two heavy terms are the two the developer asked to weigh:
// no hero left alive, and no hall left standing. Either alone is half a lost game; both is one.
check("all heroes dead is half a lost game on its own, and not a concession",
  hopeless(holding({ heroesLost: 1 }), HALL), false);
check("…and so is the hall going down with the gold and the workers to put one back up",
  hopeless(at({ structures: 6, workers: 5, armyFood: 30, armyUnits: 10, gold: 900 }), HALL), false);
// THE ASK. No clause reaches this: a hall can be rebuilt (clause 1's veto), nobody is standing
// in the base (clauses 2, 3 and 5) and there is no enemy hero in it (clause 4) — and the army
// is still on the field. Together the two are a player who has been knocked out of their game.
check("…but every hero dead AND the hall razed is a concession, army or no army",
  hopeless(at({ structures: 6, workers: 5, armyFood: 30, armyUnits: 10, gold: 900, heroesLost: 1 }), HALL), true);
check("…and the heavier for a second and a third hero on the floor",
  despair(at({ structures: 6, workers: 5, armyFood: 30, armyUnits: 10, gold: 900, heroesLost: 3 }), HALL)
    > despair(at({ structures: 6, workers: 5, armyFood: 30, armyUnits: 10, gold: 900, heroesLost: 1 }), HALL), true);
// Neither heavy term is reachable by the light ones adding up — that is what CONCEDE_AT is for.
check("a bad position with a hero and a hall in it is still a game",
  hopeless(at({ halls: 1, structures: 4, workers: 3, gold: 0, invaders: 5, invaderHeroes: 1, heroes: 1 }), HALL), false);
check("an opening nowhere near a defeat scores nowhere near the line",
  despair(at({ halls: 1, structures: 3, workers: 5, gold: 200 }), HALL) < CONCEDE_AT, true);
// A WHOLE economy on it: `workersShort` is live below WORKER_ECONOMY, so five workers is not
// "nothing wrong" any more — it is a fifth of that term, which is the point of the ramp.
check("a healthy player scores nothing at all",
  despair(holding({ heroes: 2, workers: 12 }), HALL), 0);

// The worker term, which is the one thing in `DESPAIR` that is not a boolean. It is live below
// WORKER_ECONOMY and worth its full weight only at none left, in proportion between — a step at
// the same weight read an Easy computer (`PlusProfile.workers` is 8) as permanently short from
// its first minute, and flipped three positions a melee player plainly recovers.
check("ten workers is a working economy and costs nothing",
  despair(holding({ heroes: 1, workers: WORKER_ECONOMY }), HALL), 0);
check("…nine is a scratch, not a verdict",
  despair(holding({ heroes: 1, workers: 9 }), HALL) < 0.05, true);
check("…and the fewer are left the more it weighs",
  despair(holding({ heroes: 1, workers: 2 }), HALL) > despair(holding({ heroes: 1, workers: 8 }), HALL), true);
check("…but a mined-out economy is still not a concession on its own",
  hopeless(holding({ heroes: 1, workers: 0 }), HALL), false);
// The position the header calls "it can rebuild" — and the one a flat step at 10 flipped.
check("a razed hall with two workers and the gold for another still plays on",
  hopeless(at({ structures: 2, workers: 2, gold: 900 }), HALL), false);

// The army term is a bar on SOLDIERS, not on food: two stragglers left over from a traded army
// are not an army, and reading `armyFood === 0` let them un-latch the term that measures it.
check("three soldiers is still an army and costs nothing",
  despair(holding({ heroes: 1, workers: 12, armyUnits: ARMY_REMNANT }), HALL), 0);
check("…two is an army gone, whatever food they stand for",
  despair(holding({ heroes: 1, workers: 12, armyFood: 10, armyUnits: 2 }), HALL), DESPAIR.armyGone);
check("…and a hero with two soldiers beside it is an army gone too — the hero has its own terms",
  despair(holding({ heroes: 1, workers: 12, armyFood: 11, armyUnits: 2 }), HALL), DESPAIR.armyGone);
check("…but two stragglers alone do not carry a concession",
  hopeless(holding({ heroes: 1, workers: 12, armyUnits: 2 }), HALL), false);
// The reported shape: the hall razed and every hero dead is already a concession, so the case
// that moved is the lighter one — no hero left and the raid in the base, with two Grunts
// alive that used to hold it open (0.5 + 0.3 + 0.2, and a scratch on the economy).
check("no hero, a raid in the base, and two Grunts left is a lost game",
  hopeless(holding({ heroesLost: 1, workers: 8, armyFood: 4, armyUnits: 2, invaders: 6 }), HALL), true);
check("…where four Grunts were enough to play it on",
  hopeless(holding({ heroesLost: 1, workers: 8, armyFood: 8, armyUnits: 4, invaders: 6 }), HALL), false);

console.log("\n-- a hero on the altar is not a hero on the field ---------------------------");

// THE 1v1 REPORT: army gone, every hero dead, most of the workers dead and the hall razed — and
// no concession, because the AI had the gold to press Revive and a revival counted as a hero on
// the field. That read 0.5 (hall) + 0.3 (army) + a scratch on the economy: under the line for
// the whole revival, and again for the next one. `standing()` feeds it `heroesReviving`.
const razed = { structures: 5, workers: 4, gold: 600, heroesLost: 1, heroes: 1, heroesReviving: 1 };
check("no hall, no army, and the one hero on the altar's clock is a lost game",
  hopeless(at(razed), HALL), true);
check("…and it was not while a revival counted as a hero on the field",
  hopeless(at({ ...razed, heroesReviving: 0 }), HALL), false);
check("a revival is still worth something: it weighs less than a hero simply dead",
  despair(at(razed), HALL) < despair(at({ ...razed, heroes: 0, heroesReviving: 0 }), HALL), true);
// It is a LIGHT term, so it cannot carry a concession with the hall standing, or with an army.
check("…with the hall still standing it plays on",
  hopeless(at({ ...razed, halls: 1 }), HALL), false);
check("…and with an army and an economy still on the field it plays on, raid or no raid",
  hopeless(at({ ...razed, workers: WORKER_ECONOMY, armyFood: 20, armyUnits: 6, invaders: 5 }), HALL), false);
check("…and a hero on the field beside the one on the altar is a hero on the field",
  hopeless(at({ ...razed, heroes: 2, heroesLost: 1 }), HALL), false);

console.log("\n-- the rails ---------------------------------------------------------------");

// The floor exists because the failure it guards actually happened — see the constant.
check("nothing is decided inside the first two minutes", CONCEDE_NOT_BEFORE, 120);
check("it says gg before it goes", LEAVE_AFTER > 0, true);
// A weaker player takes longer to accept a lost game. This ordering IS the difficulty.
check("Easy takes longest to accept it", PLUS_EASY.concedeAfter > PLUS_NORMAL.concedeAfter, true);
check("…and Insane the least", PLUS_NORMAL.concedeAfter > PLUS_INSANE.concedeAfter, true);
// The dwell only ever pays for a position that was never lost, and every term of both readings
// un-latches the instant one recovers — so it is short. Half a minute of a decided game is half
// a minute nobody wants to play.
check("even the slowest of them accepts it inside half a minute", PLUS_EASY.concedeAfter <= 30, true);

console.log("\n-- the 1v1 fight record ------------------------------------------------------");

// Asked for in as many words: in a 1v1, two MORE hero deaths than the opponent, and the
// opponent's first hero two levels above ours, each lean a quarter towards conceding.
check("two more hero deaths than the opponent is a quarter",
  despair(holding({ heroes: 1, workers: 12, heroDeathLead: HERO_DEATHS_BEHIND }), HALL), DESPAIR.heroDeathsBehind);
check("…one more is nothing",
  despair(holding({ heroes: 1, workers: 12, heroDeathLead: HERO_DEATHS_BEHIND - 1 }), HALL), 0);
check("their first hero two levels up is a quarter",
  despair(holding({ heroes: 1, workers: 12, firstHeroGap: FIRST_HERO_LEVELS_BEHIND }), HALL), DESPAIR.firstHeroBehind);
check("…one level is nothing, and ours ahead is nothing",
  despair(holding({ heroes: 1, workers: 12, firstHeroGap: 1 }), HALL) + despair(holding({ heroes: 1, workers: 12, firstHeroGap: -3 }), HALL), 0);
check("both at once, behind a standing base and army, still plays on",
  hopeless(holding({ heroes: 1, workers: 12, heroDeathLead: 3, firstHeroGap: 2 }), HALL), false);
// Army gone (0.3) and a raid in the town (0.2) are 0.5 and nothing like a concession on their own —
// with the fight record behind them they are a lost 1v1.
const beaten = { halls: 1, structures: 6, workers: 12, gold: 500, heroes: 1, invaders: 6 };
check("army gone and a raid in the town plays on",
  hopeless(at(beaten), HALL), false);
check("…and says gg two deaths and two levels behind",
  hopeless(at({ ...beaten, heroDeathLead: 2, firstHeroGap: 2 }), HALL), true);

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
