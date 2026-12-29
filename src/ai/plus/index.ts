import type { Command } from "../../game/commands";
import { MELEE } from "../../data/gameplayConstants";
import type { ChatLine, ChatScope } from "../../game/chat";
import type { PlayableRace } from "../../data/races";
import type { UnitDef } from "../../data/units";
import type { TechRegistry } from "../../data/techtree";
import { WeaponType } from "../../data/enums";
import { ITEM_REGEN_GROUP, isOffField, pathDomain, type SimUnit, type SimWeapon } from "../../sim/world";
import { simProfile, perfNow } from "../../sim/profile";
import { AiPlayer, type AiHost, REGROUP_HP_FRACTION, TOWN_RADIUS } from "../aiPlayer";
import { stripsOwnShield } from "../casting";
import { PlusCaster } from "./casting";
import { EnemyMemory, counterScore, type EnemyRead } from "./counter";
import {
  CONCEDE_AT, CONCEDE_NOT_BEFORE, CONCESSIONS, DESPAIR, GREETINGS, GREET_AT, GREET_SPREAD, GREET_STAGGER,
  LEAVE_AFTER, despairTerms, goneCount, hopeless, hopelessClause, teamLost,
  type Standing,
} from "./chatter";
import { PlusItems, type ItemCtx } from "./items";
import {
  LUMBER_FLOOR, activeStrategy, armyTarget, buildPlan, buildableMix, expansionOpen, harvestPlan, openingUnit, secondHeroHold, type PlusCtx,
} from "./plan";
import {
  ATTACK_TELL_GAP, BUSY_LINES, COLOUR_NAMES, COMING_LINES, COUNTER_TELL, HELP_ANSWER_GAP,
  HELP_ANSWER_STAGGER, HELP_CALLS, HELP_CALL_FOES, HELP_CALL_GAP, HELP_CLEAR, HELP_GRACE,
  HELP_TIMEOUT, JOIN_LINES, JOIN_STAGGER, JOIN_TIMEOUT, OPENER_AT, OPENER_UNITS, OVERRUN_BODIES,
  OVERRUN_EDGE, PORTAL_LINES, STRATEGY_TIER, SWITCH_MARGIN, TALK_GAP, attackLine,
  namedColour, namedPlayer, playerNames,
  openerLine, readAllyCall, switchLine,
  RALLY_ACCEPT_LINES, RALLY_ALREADY_LINES, RALLY_ANSWER_GAP, RALLY_BUSY_LINES,
  ESCORT_HOLD, ESCORT_NEAR, ESCORT_STAGE, ESCORT_WAIT, TEAM_FOCUS,
  FOLLOW_LINES, FOLLOW_TIMEOUT, UNFOLLOW_LINES,
  type PlayerName, type SwitchReason,
} from "./teamchat";
import { liveProfile, plusProfile, type PlusProfile } from "./profile";
import { aimCtx, type AimCtx, HERO_KILL_HP, heroKillable, isSiege, isTower, killValue, razeCost, razeValue, reachValue } from "./targeting";
import { MK_STORM_BOLT, MK_THUNDER_CLAP, PLUS_RACES, TAVERN_HEROES, insaneVariant, tableForDifficulty, rollStrategy, rollTransition, tableForEdition, type HeroCombo, type PlusRaceTable, type PlusStrategy } from "./races";
import { CRYPT_LORD, DREAD_LORD, DRUID_CLAW, MELEE_INSANE, MELEE_NEWBIE, MILITIA, MIRROR_IMAGE, MTN_KING, UPG_DRUID_CLAW } from "../ids";
import { isRoc } from "../../data/edition";
import { CAMP_GREEN_MAX, armyPower, maxCampLevel, preferredCampFloor, type CreepForce, type Fighter } from "./power";

// Computer+ — the improved melee AI (issue #124). Start at docs/computer-plus.md.
//
// **What this is, next to `src/ai/scriptAi.ts`.** The classic melee AI is Blizzard's own, run:
// four race scripts on `common.ai`'s library on ~150 engine natives (docs/melee-ai.md). This is
// a DIFFERENT PLAYER sitting at the same controls. It reuses the bottom two layers — `AiPlayer`
// is the library and the natives, and it is race-neutral bookkeeping (a census, a build array,
// placement, a harvest plan, hero skills) rather than a strategy — and replaces everything
// above them: which build it is playing and what that build wants (plus/races.ts + plus/plan.ts),
// how hard to play (plus/profile.ts), how to answer what the enemy turns out to be fielding
// (plus/counter.ts), when to cast (plus/casting.ts), and what to say (plus/chatter.ts for the
// manners, plus/teamchat.ts for a TEAM game — what it tells its allies, and what it does when
// one of them asks it for help).
//
// **What AMAI contributed.** AMAI (github.com/SMUnlimited/AMAI) is GPL and ships as JASS inside
// a map; it was STUDIED and never copied, which is the standing rule in AGENTS.md. Two of its
// ideas are here, both as shapes rather than as data: a race owns a weighted TABLE of named
// builds and each build carries its own expansion clock (plus/races.ts), and a beaten AI says
// so and leaves (plus/chatter.ts). Its personality profiles are deliberately not — issue #124
// rules them out.
//
// **It never touches the classic AI.** `ScriptAi` and `ComputerPlusAi` are two objects with no
// shared mutable state; `RtsController` seats a slot in exactly one of them, per seat, so a
// match can even hold both. Nothing in `src/ai/*.ts` imports anything from `src/ai/plus/`.
//
// **And it does not cheat, at any difficulty.** The two advantages the classic INSANE computer
// gets are engine cheats rather than skill — it is credited twice what its workers carry home,
// and it is told what is behind the fog — and Computer+ takes neither (`AiPlayer.bypassFog` is
// switched off here, and `RtsController.startMeleeAIFor` withholds the harvest bonus). Every
// difference between its three difficulties is a number in `PlusProfile`.
//
// **Where it runs, and why it cannot cheat even by accident.** Authority-side only, driven from
// `RtsController.tick` inside the branch a frozen LAN client never enters, and every decision
// leaves as a `Command` through `RtsController.execute` — the same door, and the same
// ownership/cost/tech/food judgement, a human player's click gets.

/** What the brain needs beyond the ordinary AI host: a voice, and a way out of the game. */
export interface PlusHost extends AiHost {
  /**
   * Say something. Routed exactly like a human player's chat (see plus/chatter.ts) — there is
   * no second channel for computers.
   *
   * The SCOPE is the ordinary chat channel and means what the two send keys mean: "all" is
   * Enter, "allies" is Ctrl+Enter. Manners are said to everybody (a gg is for the person who
   * beat you); everything in plus/teamchat.ts is said to allies, because that is who it is
   * about and because a computer announcing its build to the enemy would be scouting them for
   * free. Defaults to "all", so the two lines that predate teams are unchanged.
   */
  say(player: number, text: string, scope?: ChatScope): void;
  /**
   * Leave the game — the ORDINARY player-left path, `EVENT_PLAYER_LEAVE`, which the map's own
   * melee script is already listening for.
   *
   * This is the answer to the one thing issue #124 asks us NOT to copy from AMAI: "when the AI
   * leaves it destroys its buildings, which shouldn't be happening in our case". AMAI has no
   * choice — it ships as JASS inside a map, and a script's only way to end its own player is to
   * satisfy the defeat condition, which is "your team owns no structures". We are not
   * constrained that way, because the engine is ours: raising the event runs Blizzard's own
   * `MeleeTriggerActionPlayerLeft`, which shares the units with a surviving ally
   * (`ShareEverythingWithTeam`) or, with none, hands them to Neutral Passive
   * (`MakeUnitsPassiveForTeam`), and calls `MeleeDoLeave`. Nothing is destroyed, and the
   * remaining player is declared the winner by the map's own victory check rather than by us.
   */
  leave(player: number): void;
  /**
   * EVERY PLAYING SEAT'S START LOCATION — the lobby's, not the fog's.
   *
   * Map data, exactly as the creep camps are, and gated by nothing: "every melee player is
   * handed the start locations — that is what a melee map's start locations ARE" is already
   * the rule `AiPlayer.knows` states for the enemy's main base, and the classic AI's waves
   * have always walked to them. So reading them here is not a fog bypass; it is the same fact
   * the minimap prints for a person before the match starts.
   *
   * The SCOUT is what wants them (`scoutWaypoint`). A gold mine is a guarded expansion and a
   * building is wherever that player happened to put it; a start location is the one point on
   * the map that names an opponent's base before anybody has looked at it, and it is what a
   * person sends their first worker at.
   */
  startLocations(): ReadonlyArray<{ player: number; x: number; y: number }>;
  /**
   * What COLOUR a seat wears, as an index into `COLOUR_NAMES` (plus/teamchat.ts).
   *
   * How one player names another to a teammate — "im going to hit blue" — and it has to be
   * asked rather than assumed, because `SetPlayerColor` can move a slot's colour off its seat
   * number (`RtsController.playerColor`, and Rise of the Naga does exactly that). A colour is
   * also the only name an opponent HAS: it is what both players read off the minimap, and
   * "player 4" is not something anybody types.
   */
  playerColor(player: number): number;
  /**
   * What RACE a seat is playing, or null for a slot that is not playing one.
   *
   * The LOBBY's, exactly as `startLocations` is, and gated by nothing for the same reason: a
   * melee lobby prints every player's race beside their name before a unit has moved, so this
   * is not a fog bypass any more than knowing where the start locations are is. What wants it
   * is the NAMING (plus/teamchat.ts `playerNames`) — "im going to hit the undead" is how a
   * person points a teammate at an opponent, and a colour is what is left when this cannot
   * answer.
   */
  playerRace(player: number): PlayableRace | null;
  /**
   * Is this an ALTERED MELEE map — a custom map whose script runs the whole melee init
   * (world/mapKind.ts `runsMeleeInit`; in the install, exactly the four all-random "ATR" maps)?
   * What scopes the mercenary army to those maps (`mercSupplyPass`). Absent = no, which is every
   * headless test host and every ordinary melee map.
   */
  alteredMelee?(): boolean;
  /**
   * Is this seat's game OVER — defeated, or gone? Blizzard.j's `RemovePlayer` (reached through
   * `MeleeDoLeave` and the defeat check alike) is the one door every such seat goes out of.
   *
   * It has to be ASKED, because the field does not say it: a player who leaves a TEAM game
   * leaves their units behind. `MeleeTriggerActionPlayerLeft` hands a leaver's units to
   * Neutral Passive only when no ally is left; with one it calls `ShareEverythingWithTeam`,
   * the units stay the leaver's and stay co-allied, and a teammate who quit reads exactly like
   * one who is still playing. Optional so a headless host that seats no script answers "no".
   */
  playerOut?(player: number): boolean;
}

/** How many of an ally's soldiers beside our captain make its army "here" for `awaitEscort`
 *  when its hero is not among them. Ours. */
const ESCORT_BODIES = 4;
/** …and how close something hostile has to be to the waiting party for it to be in a fight
 *  rather than waiting outside one — a little over a tower's 700 reach. Ours. */
const ESCORT_CONTACT = 900;

/** How often the manners pass runs — greeting, conceding, leaving. Cheap, and none of it is
 *  time-critical, so it does not need the profile's reaction clock. */
const MANNERS_PERIOD = 1;

/** How often an attacking squad re-states its order to a member that has drifted. */
const REISSUE_PERIOD = 4;
/** How far the wave's objective must have DRIFTED before re-stating the order is worth a
 *  fresh search — see `commit`. Four pathing cells: a building's width, and below the
 *  REPATH_LOOKAHEAD (five cells) at which the sim itself decides a route has gone stale. */
const REISSUE_SLACK = 128;

/**
 * How far in front of the base the army waits.
 *
 * Small, and it has to be. A muster point a long way out towards the enemy is a muster point
 * on top of whatever creep camp sits between the two bases: an earlier value of half the town
 * radius walked an insane orc's Grunts into a camp one at a time as they were trained, and its
 * army SHRANK across the fourth and fifth minutes. Far enough to read as a defensive stance,
 * well inside the base's own radius. (The classic captain musters at home for the same reason.)
 */
const RALLY_OUT = 300;
/** How far BEHIND the hall the held Druids of the Claw wait (`deepSpot`), and how far from that
 *  spot one may stand before it is walked back (`druidPass`). Ours. */
const DEEP_BACK = 450;
const DEEP_HOLD_SLACK = 350;
/** The ROAM (`PlusProfile.roam`, `roamSpot`): how long the army dwells at each free mine before it
 *  walks on; how far off the rock it stands; how close a building or a living creep camp may be
 *  before the mine is not a place to stand; and, with no free mine on our half, how far toward the
 *  enemy it waits instead (a share of the distance, at most `ROAM_OUT`). All OURS. */
const ROAM_DWELL = 35;
const ROAM_STANDOFF = 350;
const ROAM_CAMP_CLEAR = 900;
const ROAM_SHARE = 0.3;
const ROAM_OUT = 2400;
const ROAM_REREAD = 5;
/** …and, when the fallback point toward the enemy is in a camp's notice, how far it is pulled
 *  back toward home per try — see `roamCircuit`. OURS. */
const ROAM_PULL_IN = 200;
/** Defend (`stancePass`): the ability code, and how close something armed must be for the
 *  shields to come up — just past the longest tower reach a Footman walks into (UnitWeapons
 *  `rangeN1`: `[owtw]` and `[hatw]` 800, `[hgtw]` 700), so they are up before the first shot. */
const DEFEND = "Adef";
const DEFEND_LOOK = 850;
/** …and how far along the line to the enemy a roam spot must be — see `roamCircuit`. OURS. */
const ROAM_AHEAD_MIN = 0.15;
/** …and how close to that spot counts as "there". */
const RALLY_SLACK = 320;

/** A wave is over when the group is standing on its objective and nothing hostile is within
 *  this of it. */
const CLEARED_RADIUS = 900;
/** How far a unit broken off a healthy hero will look for something else to hit. Deliberately
 *  short: the point is to swing at what is standing in this fight, not to go and find a better
 *  one somewhere else. */
const SWAP_LOOK = 700;

/**
 * HOW BROKEN THE DEFENCE HAS TO BE before the buildings become the point.
 *
 * The developer's *"prioritize killing army units and towers first until their army is
 * noticeably larger"*, stated as a ratio rather than as a head-count. Below this the army holds
 * its discipline and every unit that has wandered onto a Farm is re-aimed at something with a
 * pulse (`stuckOnBuilding`); above it the fight is over in all but name and the wave gets on
 * with the razing, which is what it walked here for.
 *
 * Priced with `armyPower` on both sides — the same √Σ(dps × current hp) every other comparison
 * in this file uses, so it is quadratic underneath: an edge of 2.5 in these units is about six
 * times the raw fighting weight, which is what "noticeably larger" has to mean before an army
 * turns its back on what is left of a defence. It is also why the gate is not a count — one
 * Tauren left standing is not one Peasant left standing.
 *
 * OURS, like everything else in this directory (docs/computer-plus.md).
 */
const RAZE_EDGE = 2.5;

/**
 * How far from the group a HEALTHY enemy hero may be and still be worth focusing.
 *
 * The anti-chase rule (`focusTarget`). A hero standing in the fight is a target like any other
 * and the ladder prices it (plus/targeting.ts); a hero that has walked out of it is bait, and
 * following it is exactly how Blizzard's own melee AI loses armies. About a screen's width at
 * the game's own camera — close enough that the group is still fighting the same fight.
 * A hero it can actually FINISH is exempt: that walk is worth taking.
 */
const HERO_CHASE = 700;

/** When the scout goes out, and how close to a waypoint counts as having looked at it. */
const SCOUT_AT = 60;
const SCOUT_ARRIVED = 400;
/**
 * How far off the enemy's town CENTRE the scout stops.
 *
 * A scout looks at a base; it does not walk into one. Two things this has to be measured
 * from, and getting either wrong is what put a worker in the middle of somebody's army:
 *
 *  • The CENTRE, which is the enemy's START LOCATION (`scoutWaypoint`) and not the enemy
 *    building nearest to us. `enemyBase()` hands back whatever structure is closest to OUR
 *    home — the near EDGE of the base, or a tower they put up facing us — so a ring drawn
 *    round it is a ring drawn round the doorstep: the stop on our own bearing is genuinely
 *    outside, and the two beside it are 900 from an edge building and therefore well INSIDE
 *    the base. That is the reported "the scout walks too deep and dies", and it is geometry
 *    rather than tuning. A start location does not move and does not depend on what the
 *    enemy has built.
 *  • Far enough out to be outside the base, near enough in to SEE it. A worker's sight is
 *    800 by day and 600 by night (UnitBalance.slk `sight`/`nsight`; a Wisp's is 1000/750) —
 *    NOT the 1400 an earlier comment here claimed — so a stop has to be about a base radius
 *    out, not a screen. A melee main's buildings sprawl to roughly 600-1000 from the hall
 *    (`AiPlayer`'s own placement rings), so from 1000 the scout stands at the edge of the
 *    sprawl with its near half inside its own eyes, and the tech is read off the buildings
 *    it can see rather than off the hall it cannot reach.
 *
 * It is also what a player does, and for the same reason.
 */
const SCOUT_STANDOFF = 1000;
/**
 * Radians between the stops it makes AROUND the base. Roughly 40 degrees, so three stops
 * sweep an arc of about 80 and the base is looked at from three angles on the side the scout
 * arrived from.
 *
 * NARROW on purpose. At 1.1 (63 degrees each way) the three stops spanned 126 degrees, which
 * is not a look from three sides — it is a lap, and a melee main sits on a plateau with one
 * ramp, so the walk from one stop to the next is routed by the pathfinder straight back
 * through the base it was standing off. Keeping the sweep on the approach side means every
 * leg of the tour is a walk the scout can make without crossing the enemy's front door.
 */
const SCOUT_ARC = 0.7;
/** Stops on the standoff ring before the tour moves on to the OTHER start locations. */
export const SCOUT_RING_LEGS = 3;

/**
 * Where leg `leg` of the ring puts the scout: a point `SCOUT_STANDOFF` from the enemy town
 * centre, never the centre itself.
 *
 * The first stop is on the bearing the scout is already coming from (our home), because that is
 * the side it reaches first and walking round to a far side to begin is a walk past the whole
 * base. The next two step off it by `SCOUT_ARC` either way, so the base is looked at from three
 * angles on that same side and the scout is never inside it — and never behind it either, which
 * is a walk through it on every map whose main sits on a plateau with one ramp.
 *
 * `base` is the enemy's START LOCATION (`scoutWaypoint`), which is what makes the ring mean
 * "outside the base": drawn round the enemy building nearest to US, which is what this used to
 * be handed, the two side stops sit 900 from the near EDGE and therefore inside the base.
 *
 * Pure, and exported, so the one thing that actually matters about it — that every stop is
 * OUTSIDE the base — is pinned by a test rather than by reading it (tools/ai-plus-items-test).
 */
export function scoutRing(
  base: { x: number; y: number },
  home: { x: number; y: number },
  leg: number,
): { x: number; y: number } {
  const approach = Math.atan2(home.y - base.y, home.x - base.x);
  const a = approach + (leg === 0 ? 0 : leg === 1 ? SCOUT_ARC : -SCOUT_ARC);
  return { x: base.x + Math.cos(a) * SCOUT_STANDOFF, y: base.y + Math.sin(a) * SCOUT_STANDOFF };
}
/**
 * HOW OFTEN THE SCOUT IS THOUGHT ABOUT — its own clock, not the army's.
 *
 * This used to run inside `armyPass`, whose period is the difficulty's reaction time:
 * three seconds on Easy, 1.5 on Normal. A worker walks 190-350 a second, so on Easy the
 * route was re-asked once every 600-1000 units of walking — wider than `CREEP_BERTH`
 * itself. Every arc round a camp was therefore decided once and then walked blind, which is
 * exactly the "it still aggroes creep camps sometimes" report: the berth was never wrong,
 * it was simply not being re-asked while the scout crossed it.
 *
 * One unit, one waypoint and one distance check, so it is cheap enough to ask twice a second
 * whatever the difficulty — and the difficulty has no business in it anyway. An easy computer
 * reacts to an ATTACK slowly; it does not walk into trees more often.
 */
const SCOUT_PERIOD = 0.5;

/**
 * HOW CLOSE SOMETHING THAT SHOOTS MAY COME BEFORE THE TOUR IS OVER.
 *
 * The other half of "it goes too deep and dies", and the half no amount of geometry fixes: a
 * standoff ring says where the scout MEANT to stand, and an army that walks out to meet it or
 * a tower that goes up while it is looking says where it actually is. A person pulls the
 * worker out the moment either happens; nothing in the tour did.
 *
 * Just outside a worker's own daylight sight (800, UnitBalance.slk `sight`), so this fires on
 * things the scout can genuinely see rather than on things the player happens to have eyes on
 * elsewhere — and comfortably outside the reach of everything that could kill it in the open.
 */
const SCOUT_DANGER = 700;

/**
 * HOW WIDE THE SCOUT GIVES A CREEP A BERTH.
 *
 * A scout is one worker with no escort, and a melee map's creep camps sit on exactly the ground
 * between two bases — so the straight line from home to the enemy's front door usually runs
 * through one or two of them. It walked into them, got acquired, and died; and because a lost
 * scout LATCHES (`Brain.scoutDone` — nobody follows it), that one walk was the whole of what the
 * AI ever learnt about the map.
 *
 * Comfortably outside a creep's own acquisition range so that passing outside this is passing
 * outside their notice rather than merely outside their reach. It also has to cover the gap
 * between passes: a worker walks 95-175 of it in a `SCOUT_PERIOD`.
 *
 * This is the AMBITION, not the requirement — see `CREEP_PASS`, which is what a step is actually
 * judged against. Every arc `safeLeg` draws is drawn for this number, and it settles for the
 * other one only when this one is not available.
 *
 * Measured from EVERY LIVE CREEP, never from a camp's centre — see `ComputerPlusAi.safeStep`.
 */
const CREEP_BERTH = 900;

/**
 * …AND HOW CLOSE IS ACTUALLY TOO CLOSE. The floor under `CREEP_BERTH`'s ambition, and the number
 * the scout's decisions are really made on: it backs out of anything nearer than this, and it
 * refuses a step that would bring it nearer than this.
 *
 * Separating the two is not a nicety — one number for both is what made the tour collapse.
 * `safeLeg` hands back its BEST attempt rather than a guarantee, and "best" against a 900 berth
 * is under 900 surprisingly often (a second camp beside the arc, a cliff on the roomy side).
 * Treating every one of those as "do not move" meant the scout stood still, at which point the
 * only thing that could happen to it was the stuck watchdog writing legs off eight seconds
 * apart until the tour was gone — three legs, twenty-four seconds, and a computer that turned
 * for home from the middle of the map having seen nothing. That is BOTH remaining reports at
 * once: the Wisp that "stood still in the enemy base" was doing it beside the camp guarding
 * their expansion, and the Acolyte that "came home half-way" was doing it beside the camp
 * between the two bases. The Orc's route simply had no camp on it, which is why its scouting
 * looked fine — none of this was ever a difference between the races.
 *
 * 750 is read off the game's own table. `SimWorld.acquireRange` gives a creep the map's placed
 * `targetAcquisition` and otherwise its weapon's `acquire` (UnitWeapons.slk), and that column
 * across the whole file is 500 on 510 rows, 600 on 142, 650 on 24 and 700 on 21 — everything
 * above that is siege engines and towers rather than anything standing in a camp. So a step that
 * keeps 750 is a step outside the notice of every creep a melee map's camps are built from,
 * while still being a number an arc can usually achieve.
 */
const CREEP_PASS = 750;

/** Extra margin thrown into a detour past what merely clearing the creep needs, so the arc is a
 *  walk round rather than a graze. Widened a step at a time — see `safeLeg`. */
const CREEP_DETOUR = 450;
/** How many widths of detour are tried, each side, before the best of them is taken.
 *
 *  Six rather than four, so the widest arc considered is `berth - gap + 2700` instead of
 *  `+ 1800`. It costs twelve clearance sums against a handful of points and it only changes
 *  the answer in the cases that were failing: `safeLeg` returns at the FIRST width that clears,
 *  so a camp it could already walk round is walked round exactly as narrowly as before. What it
 *  buys is the camp that spans wide enough that a perpendicular throw at the blocker still
 *  landed on a flank — which is the case that left the scout with no acceptable step at all. */
const DETOUR_TRIES = 6;

/** How near `p` comes to the SEGMENT `from`→`to` — the question "does this leg pass it". */
function gapToLeg(
  from: { x: number; y: number },
  to: { x: number; y: number },
  p: { x: number; y: number },
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1) return Math.hypot(p.x - from.x, p.y - from.y);
  const t = Math.max(0, Math.min(1, ((p.x - from.x) * dx + (p.y - from.y) * dy) / len2));
  return Math.hypot(from.x + dx * t - p.x, from.y + dy * t - p.y);
}

/** How near the WORST creep comes to this leg. `Infinity` when there are none. */
function clearance(
  from: { x: number; y: number },
  to: { x: number; y: number },
  creeps: ReadonlyArray<{ x: number; y: number }>,
): number {
  let worst = Infinity;
  for (const c of creeps) worst = Math.min(worst, gapToLeg(from, to, c));
  return worst;
}

/**
 * `to` pulled back along the approach until it is outside every creep's berth — or `to` itself
 * when it already is.
 *
 * This is the half of the problem the old routine did not have at all, and it is where scouts
 * actually died. It only ever looked at camps the line ran PAST (`along >= len` was skipped), so
 * a waypoint that was ITSELF inside a camp was walked straight to — and the tour's later legs
 * used to be GOLD MINES, every one of which a melee map guards, so the scout was aimed at the
 * middle of the camp guarding the expansion, every game. (Those legs are now the other START
 * LOCATIONS, which nothing guards — see `scoutWaypoint` — but this still earns its place: a
 * base whose owner has walled a camp in, and a mine the ARMY is sent to, are the same case.)
 *
 * Standing off instead is what a player does. It costs the tour some of the look rather than
 * none of it — a worker sees 800 by day and 600 by night (UnitBalance.slk `sight`/`nsight`;
 * a Wisp 1000/750), so from the edge of a 900 berth the camp itself is a step beyond its
 * eyes — and that trade is the right way round: the whole point of the leg is the ground it
 * is standing on being denied, which it has now learnt without dying to learn it.
 */
function standOff(
  from: { x: number; y: number },
  to: { x: number; y: number },
  creeps: ReadonlyArray<{ x: number; y: number }>,
  berth: number,
): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return to;
  const ux = dx / len;
  const uy = dy / len;
  let stop = len;
  for (const c of creeps) {
    if (Math.hypot(c.x - to.x, c.y - to.y) >= berth) continue; // the destination is not in this one
    const along = (c.x - from.x) * ux + (c.y - from.y) * uy;
    const side = (c.x - from.x) * -uy + (c.y - from.y) * ux;
    const gap = Math.abs(side);
    if (gap >= berth) continue; // can't happen while `to` is inside it, but the sqrt below needs it
    // Where the line first crosses this creep's berth. Negative when `from` is ALREADY inside
    // it, which clamps to "do not move" below — and that is the right answer: this is as close
    // as the leg may be approached, so there is nothing further to walk towards.
    stop = Math.min(stop, along - Math.sqrt(berth * berth - gap * gap));
  }
  if (stop >= len) return to;
  stop = Math.max(0, stop);
  return { x: from.x + ux * stop, y: from.y + uy * stop };
}

/** The first creep the line `from`→`to` walks inside the berth of, in `(along, side)` terms. */
function firstBlocker(
  from: { x: number; y: number },
  to: { x: number; y: number },
  creeps: ReadonlyArray<{ x: number; y: number }>,
  berth: number,
): { along: number; side: number; gap: number } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len;
  const uy = dy / len;
  let worst: { along: number; side: number; gap: number } | null = null;
  for (const c of creeps) {
    // Where the creep falls along the line, and how far off it — the ordinary point-to-segment
    // decomposition. One BEHIND us or beyond the destination is not on the way.
    const along = (c.x - from.x) * ux + (c.y - from.y) * uy;
    if (along <= 0 || along >= len) continue;
    const side = (c.x - from.x) * -uy + (c.y - from.y) * ux;
    const gap = Math.abs(side);
    if (gap >= berth) continue;
    if (!worst || along < worst.along) worst = { along, side, gap };
  }
  return worst;
}

/** The waypoint thrown out to `away`'s side of the line `from`→`to`, level with `worst`. */
function thrown(
  from: { x: number; y: number },
  to: { x: number; y: number },
  worst: { along: number; side: number; gap: number },
  away: number,
  push: number,
): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return {
    x: from.x + ux * worst.along + -uy * away * push,
    y: from.y + uy * worst.along + ux * away * push,
  };
}

/**
 * A waypoint on the way to `to` that does NOT walk into a creep's notice, or `to` itself when
 * the straight line is already clear.
 *
 * The route is re-asked at every step (`scoutPass` orders one leg at a time and re-issues on
 * arrival), so this does not have to be a path — it has to be a next STEP that is not into a
 * camp, and the pathfinder does the rest.
 *
 * Three things it does, in the order they matter:
 *
 *  1. **The destination is stood off** when it is itself inside a camp — see `standOff`. That is
 *     the case the old routine ignored, and the tour's gold-mine legs are all of them. Asked of
 *     EVERY creep, including one already on top of us: standing still is then the honest answer
 *     to "how much closer may I get", and `ComputerPlusAi.lookedAt` reads it as exactly that.
 *  2. **Creeps already this close are not the DETOUR's problem.** A creep within the berth of
 *     where we are standing has seen us or is about to; no arc changes that, and leaving them
 *     in would make every candidate below score equally badly and cancel the detour outright.
 *  3. **Then it goes round.** The creep that matters is the FIRST one the line runs near, since
 *     clearing it changes where everything after it lies; the detour is thrown out perpendicular
 *     to the line, preferring the side the creep is not on. The throw is then WIDENED a step at
 *     a time and the resulting leg is re-measured against every creep, because a single fixed
 *     push only ever cleared the one creep it was computed from — with the camp's other four
 *     standing 600 either side of it (`CAMP_LINK`, minimapView.ts), the arc that missed the
 *     centre walked into a flank. Both sides are tried at each width, so a camp against a cliff
 *     is passed on the open side rather than on the geometrically prettier one.
 *
 *  4. **And a waypoint has to be somewhere the scout could stand.** `standable` — the map's own
 *     answer, handed in by the caller — is asked of every arc before it is scored. Without it
 *     this geometry is happy to throw a detour clean off the edge of the world: the perpendicular
 *     it prefers is chosen by which side the creep is on, which says nothing about which side is
 *     MAP. Aimed at a point it cannot reach, the pathfinder walks the unit at the nearest thing
 *     to it that it can — and beside a boundary camp the nearest thing to "outside the map" is
 *     the strip of ground the camp is standing on. That is the Wisp that walked INTO a camp
 *     pinned against the map edge on its way home instead of walking at its own Tree of Life.
 *     A rejected arc simply is not a candidate; with none left, the straight line stands, and
 *     the pathfinder is a great deal better at going round a cliff than a perpendicular is.
 *
 * Pure, and exported, for the same reason `scoutRing` is: what actually matters about it — that
 * the leg it hands back clears every creep it was given — is then pinned by a test rather than
 * by reading it (tools/tests/ai-plus-army-test.cjs).
 */
export function safeLeg(
  from: { x: number; y: number },
  to: { x: number; y: number },
  creeps: ReadonlyArray<{ x: number; y: number }>,
  berth = CREEP_BERTH,
  detour = CREEP_DETOUR,
  standable?: (x: number, y: number) => boolean,
): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 1) return to;
  // (1)
  const goal = standOff(from, to, creeps, berth);
  // (2) — anything already inside the berth of where we stand is not avoidable from here.
  const ahead = creeps.filter((c) => Math.hypot(c.x - from.x, c.y - from.y) >= berth);
  // (3)
  const worst = firstBlocker(from, goal, ahead, berth);
  if (!worst) return goal;
  const sides = worst.side > 0 ? [-1, 1] : [1, -1];
  let best = goal;
  let bestGap = clearance(from, goal, ahead);
  for (let step = 1; step <= DETOUR_TRIES; step++) {
    const push = berth - worst.gap + detour * step;
    for (const away of sides) {
      const aim = thrown(from, goal, worst, away, push);
      if (standable && !standable(aim.x, aim.y)) continue; // (4) — off the map is not a detour
      const gap = clearance(from, aim, ahead);
      if (gap >= berth) return aim; // clears everything: nothing wider to look for
      if (gap > bestGap) { bestGap = gap; best = aim; }
    }
  }
  return best;
}

/**
 * Is this worker on GOLD — asked the way each race actually answers it, and NOT the way three
 * of the four happen to make easy.
 *
 * Three races put the worker inside something: a Peasant and a Peon go down the shaft
 * (`inMine`) and a Wisp climbs inside an Entangled Gold Mine (a garrison). `isOffField` covers
 * all of those, which is why "the first worker still standing on the field" used to be a
 * perfectly good way to find a lumberjack.
 *
 * **The undead breaks it.** An Acolyte does not go anywhere — it kneels in a ring in the OPEN
 * around a Haunted Gold Mine (`Abgm`, docs/undead.md), holding a mark in that mine's own ring
 * (`SimWorld.tickRingHarvest`), and is therefore on the field by every test `isOffField` has.
 * `ringSlot` is the fact that says so, and asking it is the whole difference between the scout
 * being the spare Acolyte the build ladder trained for the job and the scout being a fifth of
 * the undead's entire income.
 *
 * The harvest ORDER is the third clause and it catches everybody, in the moment between being
 * sent to a mine and arriving at it.
 *
 * Pure and exported for the same reason `scoutRing` is: this is a trap that is invisible from
 * the call site, so it is pinned by a test rather than by reading it.
 */
export function onGoldDuty(u: {
  ringSlot?: number; inMineId?: number; order?: string | null; resKind?: string | null;
}): boolean {
  if ((u.ringSlot ?? 0) > 0 || (u.inMineId ?? 0) > 0) return true;
  // …and the RETURN order is the same job walked the other way: a worker carrying its gold
  // home is a miner, and reading it as spare made the scout a fifth of the income again —
  // and, because `issueHarvest` restores the collision the auto round trip drops, put a solid
  // body back into a crew of ghosts (see AiPlayer.alreadyHarvesting).
  return (u.order === "harvest" || u.order === "return") && u.resKind === "gold";
}

/**
 * How far a back-off aims PAST the bar it was triggered by.
 *
 * Enough to put the scout back outside `CREEP_BERTH` (750 + 200 = 950), which is the whole
 * point of the manoeuvre: `safeLeg` drops creeps within the BERTH of where the scout stands
 * from its detour, so a scout that stops balanced on that rim gets a route computed as though
 * the camp beside it were not there. Walking out to where the arc can see it again is what
 * turns the back-off into a step of a journey rather than a twitch.
 *
 * It is also the hysteresis between the two bars: back off under `CREEP_PASS`, return to beyond
 * `CREEP_BERTH`, and there is no distance at which the scout wants to do both.
 */
const CREEP_BACKOFF = 200;
/** How far either way the back-off's bearing is swept, and in what steps, when the straight-out
 *  one is off the map or into a cliff. Four steps of twenty degrees reaches eighty each way —
 *  past that a "back-off" is walking along the camp's face rather than away from it, and every
 *  bearing has to still increase the distance to everything that triggered it anyway. */
const BACKOFF_TURN = Math.PI / 9;
const BACKOFF_SWEEP = 4;

/**
 * WHERE A SCOUT STANDING TOO CLOSE TO A CREEP WALKS TO — or null when nothing is too close.
 *
 * `safeLeg` cannot route round a creep that is already inside the berth of where the scout
 * stands: it drops those from the detour on purpose, since no waypoint avoids them and leaving
 * them in scores every candidate equally badly. So a scout that has blundered inside a camp's
 * notice is handed a step computed as though that camp were not there, and walks straight on
 * into it. This is the answer to that position, and it is the one a player gives: walk OUT.
 *
 * Away from the POOLED bearing of everything inside the bar rather than from the nearest one —
 * a scout standing between two creeps that alternated as "nearest" would alternate between
 * their two answers and go nowhere — and far enough out to clear the worst of them by
 * `CREEP_BACKOFF`. With creeps on every side the sum cancels and there is no "away" to name, so
 * it falls back to the bearing of `home`: not necessarily clear, but a direction, and standing
 * still is the one thing that is certainly wrong.
 *
 * The bar is `CREEP_PASS` and NOT `CREEP_BERTH`, which is the difference between a manoeuvre
 * and a twitch: the berth is what an arc is drawn FOR, and treating every graze of it as an
 * emergency would have the scout stepping out of routes it had just been given.
 *
 * AND IT HAS TO BE SOMEWHERE THE SCOUT COULD STAND. "Away from the camp" is a bearing, and a
 * camp pinned against a cliff or the map's edge is a camp whose away-bearing points off the
 * world; ordered there, the pathfinder walks the unit at the nearest reachable thing instead,
 * which is the ground the camp is standing on. So when the pooled bearing is not standable the
 * arc is SWEPT — the same distance, turned a step at a time either way — and the first bearing
 * that is both standable and still an improvement is taken. With none at all it gives up rather
 * than ordering a walk into a wall, and the ordinary routing runs instead.
 *
 * Pure and exported for the same reason `scoutRing` is — what matters about it is that the
 * point it hands back is genuinely further from every creep than the point it was given.
 */
export function backOffSpot(
  from: { x: number; y: number },
  creeps: ReadonlyArray<{ x: number; y: number }>,
  home: { x: number; y: number },
  bar = CREEP_PASS,
  standable?: (x: number, y: number) => boolean,
): { x: number; y: number } | null {
  let ax = 0;
  let ay = 0;
  let need = 0;
  for (const c of creeps) {
    const dx = from.x - c.x;
    const dy = from.y - c.y;
    const d = Math.hypot(dx, dy);
    if (d >= bar) continue;
    need = Math.max(need, bar + CREEP_BACKOFF - d);
    // A creep exactly underfoot has no bearing of its own to add; the pool carries the rest.
    if (d > 1) { ax += dx / d; ay += dy / d; }
  }
  if (need <= 0) return null;
  let len = Math.hypot(ax, ay);
  if (len < 0.001) {
    // Surrounded (or stood on): no "away" exists, so take the way home as the direction.
    ax = home.x - from.x;
    ay = home.y - from.y;
    len = Math.hypot(ax, ay);
    if (len < 1) return null; // …and if home is here too, there is nothing to walk out of
  }
  const a0 = Math.atan2(ay, ax);
  // The pooled bearing first, then the same distance swept either side of it. Ordered so the
  // straight-out answer wins whenever it is available and a turned one is only ever a fallback.
  for (let step = 0; step <= BACKOFF_SWEEP; step++) {
    for (const side of step === 0 ? [0] : [1, -1]) {
      const a = a0 + side * step * BACKOFF_TURN;
      const spot = { x: from.x + Math.cos(a) * need, y: from.y + Math.sin(a) * need };
      if (standable && !standable(spot.x, spot.y)) continue;
      // A TURNED bearing still has to BE a back-off: it may not end up nearer to anything than
      // where we already stand, or the sweep would walk the scout along the camp's face. Asked
      // of the turns only — the straight-out one is an improvement by construction, and in the
      // surrounded case (where it is the bearing of home instead) there is no improving answer
      // to hold out for and standing still is the one thing that is certainly wrong.
      if (step === 0) return spot;
      let ok = true;
      for (const c of creeps) {
        const d = Math.hypot(from.x - c.x, from.y - c.y);
        if (d >= bar) continue;
        if (Math.hypot(spot.x - c.x, spot.y - c.y) <= d) { ok = false; break; }
      }
      if (ok) return spot;
    }
  }
  return null;
}

/** How long the scout may make no PROGRESS before its waypoint is written off (seconds).
 *
 *  The bug this exists for: `scoutPass` returns early while the scout's order is still "move",
 *  so a worker that had been stopped by a cliff, wedged behind a building, or knocked off its
 *  route by a creep it survived was left standing with a stale order and a goal it would never
 *  reach — for the rest of the match, out of the economy, one worker of eleven. Nothing else
 *  ever looked at it again, because the tour only advances on ARRIVAL. */
const SCOUT_STUCK_AFTER = 8;
/** …and how far it has to have moved in that time to count as making progress. A worker's own
 *  `spd` is 190+ (UnitBalance.slk), so this is under two seconds' walk: generous enough that
 *  going round a cliff is not "stuck", short enough that standing still is. */
const SCOUT_PROGRESS = 300;
/**
 * HOW LONG THE WHOLE TOUR MAY TAKE (seconds from the moment the scout sets out).
 *
 * A scout is a WORKER, and a worker walking is a worker not harvesting. Every other way out of
 * `scoutPass` is an EVENT — it arrived, it got stuck, it died — so a tour whose events simply
 * never came (a leg it can approach but never reach, a stand-off it keeps re-deciding, an
 * enemy base on the far side of a map it must walk round) kept one worker out of the economy
 * for the rest of the match with nothing to show for it. That is the "fixated on scouting"
 * report, and it costs the night elf most: a Wisp is a lumberjack whose lumber is credited in
 * the tree (docs/night-elf.md), so the one the tour is holding is a chopper that has stopped.
 *
 * Generous — this is a backstop, not a schedule. A worker crosses a 128x128 melee map in about
 * a minute, and the tour is worth its while at twice that.
 */
const SCOUT_TOUR = 150;
/**
 * …and how long the WALK HOME may take, measured from when it STARTED (`Brain.scoutBackAt`).
 *
 * The walk home is a leg like any other (`headHome`), which means it can fail like any other —
 * a route the pathfinder cannot find, a camp that has parked itself between the scout and its
 * own base. A held worker that will never arrive is worth less than an idle one in the wrong
 * place, because the harvest plan can at least give the second one a job.
 *
 * A worker crosses a 128x128 melee map in about a minute, so this is one crossing. Measured
 * from the start of the WALK and not from the start of the tour, because the tour can end at
 * any point in it: a scout that turns for home at ninety seconds must not be held to a deadline
 * pinned to a `SCOUT_TOUR` it never reached.
 */
const SCOUT_HOME_BY = 60;
/** Below this, a "step" is not a step and ordering a walk to it is ordering nothing — see the
 *  end of `scoutPass`. Half a pathing cell: shorter than any walk worth issuing an order for. */
const SCOUT_STRIDE = 64;

// ITEMS live in plus/items.ts, not here — an item ability is not in `SimUnit.abilities` (it
// hangs off the inventory slot and dispatches through `useItem`), so neither this file's army
// manager nor plus/casting.ts's ability walk can see one. What this file owns is the CONTEXT the
// belt cannot know for itself: where home is, whether the army has decided it is losing, and
// whether a hero may walk off to a shop right now — see `itemCtx`.

/**
 * The forest's crew, and how fast a full bank returns it to the wave — `undead.ai`'s own two
 * numbers (205-219): ten lumberjacks, one fewer
 * per 120 lumber standing in the bank.
 */
const LUMBER_CREW = 10;
const LUMBER_PER_CHOPPER = 120;

/**
 * …and the SHARE of the ghouls the forest may take, which is OURS and is the half undead.ai
 * does not have (docs/computer-plus.md: a number here is ours unless a comment cites something).
 *
 * undead.ai's ten is not an opening. Its script has TWO branches and only the second one is the
 * decay above: in the OPENING the wave takes its six ghouls FIRST and *"the rest keep chopping"*
 * (undead.ai 205-219) — the split is stated from the WAVE's side, and the
 * forest gets the remainder. Computer+ has no opening branch, so it ran the late-game decay on
 * the opening, where it means the opposite of what it means late: a melee undead's first ghouls
 * arrive with 150 lumber in the bank, the decay asks for nine choppers, and there are five, so
 * EVERY ghoul chopped. The hero was then the only thing in the squad — five food against a
 * `creepFood` of eight or ten — and the reported symptom is exactly what falls out of that: the
 * undead hero stood in its own base until the bank had grown to about 600 lumber and the decay
 * released the fourth ghoul, minutes after every other race had left to creep.
 *
 * A THIRD, because two thirds of the ghouls are the army — this is the one race whose soldiers
 * and whose lumberjacks are the same body, and a rule that lets the forest bid for them by the
 * bank alone is a rule that puts the army in the trees. It is the developer's own reading of the
 * opening ("2-3 ghouls stay at home gathering lumber", the rest creeping) and it scales the way
 * a player's hand does: two on the trees behind a four-ghoul opening, three behind seven, four
 * behind ten — never the whole crypt, at any bank.
 */
const LUMBER_SHARE = 1 / 3;
/**
 * …and the share while a RUSHED tier 3 is being saved for (`PlusProfile.tier3Rush`, plus/plan.ts
 * `tier3Rushing`): two thirds. The Black Citadel is the dearest upgrade in lumber the race has,
 * and with a third of the ghouls in the trees the rush stood on it for five minutes with a
 * thousand gold banked (tools/tests/ai-plus-ladder-test.cjs). The army is held at its floor for exactly
 * that window anyway (`coreArmy`), so the ghouls the forest borrows are ones the wave was not
 * going to be given. Ours.
 */
const LUMBER_SHARE_RUSH = 2 / 3;

/**
 * How many of `choppers` the forest keeps.
 *
 * Two ceilings, and the LOWER one wins. `undead.ai`'s is the bank's — *"the forest keeps however
 * many the LUMBER stock says (10 minus a ghoul per 120 wood) and everything left over attacks"*
 * — which is what returns the crew to the wave as the wood piles up. Ours is the pool's
 * (`LUMBER_SHARE`), which is what stops the forest claiming the whole army before the bank has
 * had time to grow. Floored at `LUMBER_FLOOR` so a full bank still leaves somebody on the trees,
 * and never more choppers than there are ghouls.
 *
 * Pure and exported for the same reason `scoutRing` is: the thing that actually matters about it
 * — that it self-regulates, that a party is always left over for the hero to creep with, and
 * that none of them chop once the bank is full — is then pinned by a test rather than by
 * reading it. See `ComputerPlusAi.lumberCrew` for who is counted.
 */
/**
 * THE RELIEF, for the race whose soldiers are also its lumberjacks: a ghoul under this much
 * life is exchanged for one at least this fresh, and the pair swap jobs.
 *
 * The developer's own rule — "send hurt ghouls to mine lumber and get some healthy ghouls from
 * lumber" — and it is free healing rather than a rotation for its own sake: a Ghoul regenerates
 * 2 hp/s on BLIGHT and not one point off it (UnitBalance `regenType` = blight, docs/undead.md),
 * and the trees a base is chopping stand on the blight its own Necropolis painted. So the wave
 * is topped up and the wounded are healed by the same one order.
 *
 * The GAP between the two numbers is what stops it thrashing. A single threshold would swap a
 * ghoul out at 49 % for one at 51 % and swap it back the moment either ticked past the other;
 * with a half-dead one leaving and a nearly-whole one arriving, every exchange is worth making
 * and the loop runs out of pairs rather than out of patience. `RELIEVE_UNDER` is deliberately
 * below `RECOVER_TO` (0.65, the bar a unit under treatment is held back to) — this is not a
 * "hurt" ghoul, it is one about to die.
 */
const RELIEVE_UNDER = 0.5;
const RELIEVE_WITH = 0.9;

/** One unit's hit points over its own maximum. */
function health(u: SimUnit): number {
  return u.hp / Math.max(1, u.maxHp);
}

/**
 * WHERE A PLAIN MOVE IS ACTUALLY GOING — which every "is it already walking to about there?"
 * guard in this file has to ask before it re-states an order, since a fresh move RESTARTS the
 * path search (see `REISSUE_SLACK`).
 *
 * `chaseX`/`chaseY` and not the end of `path`: the sim writes the GOAL there on every route it
 * lays (`pathTo`) and re-aims at it whenever the way clears (`resumeRoute`), whereas a path is
 * only as far as the search got. Those differ exactly when it matters — a route round a crowd
 * stops short and the unit PARKS on the order it is still carrying ("fell short — hold it") —
 * so a guard reading the path end sees a destination hundreds of units from the one it asked
 * for, decides the order is stale and re-issues it, every pass, for as long as the way is
 * blocked. That is a straggler re-pathing instead of walking.
 */
function moveGoal(u: SimUnit): { x: number; y: number } | null {
  return u.order === "move" ? { x: u.chaseX, y: u.chaseY } : null;
}

/**
 * How many one-for-one RELIEFS to make, given the two sides already sorted: the crew serving in
 * the wave worst-off first, the crew resting in the forest best-off first.
 *
 * Pure and exported for the same reason `lumberCrew` is — what matters about it is that it
 * pairs the worst with the best, that it stops at the first pair not worth exchanging, and that
 * the gap between the two thresholds is what stops the same ghoul walking in and out of the
 * wave for the rest of the match. Pinned by a test rather than by reading it.
 */
export function reliefCount(serving: readonly number[], rested: readonly number[]): number {
  let k = 0;
  while (k < serving.length && k < rested.length) {
    if (serving[k] >= RELIEVE_UNDER || rested[k] < RELIEVE_WITH) break;
    k++;
  }
  return k;
}

export function lumberCrew(wood: number, choppers: number, rushing = false): number {
  if (choppers <= 0) return 0;
  const bank = LUMBER_CREW - Math.floor(wood / LUMBER_PER_CHOPPER);
  const share = Math.ceil(choppers * (rushing ? LUMBER_SHARE_RUSH : LUMBER_SHARE));
  const want = Math.max(LUMBER_FLOOR, Math.min(bank, share));
  return Math.max(0, Math.min(want, choppers));
}

/**
 * HOW FAR THE ARMY MAY SPREAD while it is walking.
 *
 * The army moves as ONE BODY, which is the thing every one of these constants is for. Without
 * it a wave is only a list of units that were all given the same destination: a Grunt walks at
 * 270 and a Meat Wagon at 190 (UnitBalance.slk `spd`), a hero that stopped to kill something
 * falls a screen behind, and what arrives at the camp — or at the enemy's base — is a file of
 * ones and twos being killed in the order they turn up. It is the same mistake as chasing a
 * hero, made by nobody in particular.
 *
 * A unit further than this from the group's centre AND ahead of it is walked back to the centre
 * instead of onward. Roughly a screen at the game's own camera (docs/camera.md), which is as
 * spread out as an army can be and still be one fight.
 */
const COHESION_RADIUS = 600;
/**
 * …and how close the body has to get before a unit that is WAITING for it walks on again.
 *
 * The hysteresis, and it is what turns the cohesion rule from a see-saw into a regroup. With
 * one radius the leader is released the instant it is a hair inside it, is the fastest thing in
 * the group, and is back outside it before the next pass — so the hero jogs forward and stops,
 * forward and stops, and the army behind it starts and stops with it. (Reported as "their
 * captain is moving towards a spot and then goes back and keeps being stuck on that loop while
 * its army is trying to follow".) Made to wait until the body is properly with it, the same
 * hero walks once. It is the see-saw guard `PULL_BACK_AGAIN` is, in distance rather than time.
 */
const COHESION_RESUME = 350;
/** How far out `standable` looks for ground a body can stand on, in pathing CELLS. A centre of
 *  mass lands inside a treeline or on a cliff by a body's width or two, never by a screen — and
 *  a snap that hunted further than this would answer with somewhere the group is not. */
const SNAP_SEARCH = 12;
/**
 * …except when it is already fighting. A unit with an enemy this close is IN the battle, and
 * pulling it back to a centre of mass is retreating one soldier at a time. Half the acquisition
 * range of a ranged soldier: close enough that its own acquisition already has something.
 */
const COHESION_COMBAT = 500;
/**
 * …and how far behind the captain a unit has to be before it goes to the CAPTAIN rather than to
 * the objective.
 *
 * The difference matters, and it is the one that was reported: within `COHESION_RADIUS` the
 * army is one body and only the leaders are held; beyond THIS it is not one body at all, and a
 * unit that far back walking to the objective under its own attack-move arrives at the fight
 * alone and dies in it. Set well past `COHESION_RADIUS` so an ordinary marching column is not
 * constantly re-aimed at its own hero — this is for the unit that was trained after the party
 * left, or that fell behind killing something.
 */
const FOLLOW_RADIUS = 1400;
/**
 * …and how long a unit that has been told to WAIT for the body may stand there before it goes
 * and finds it instead.
 *
 * The deadline every other state in this file has (`GATHER_PATIENCE`, `REGROUP_PATIENCE`,
 * `PUSH_STUCK_AFTER`) and the hold did not, which is why the hold was the one that stranded
 * people. Standing still only regroups an army when the body is actually closing: a body that
 * is itself held up — a straggler behind a treeline, a soldier fighting somewhere else, half
 * the group waiting on the other half — never arrives, and the unit stands in a field for the
 * rest of the match. Worse, `freezePass` deliberately does not count a waiting unit as still
 * (standing about is what it was TOLD to do), so nothing else was watching it either.
 *
 * When it expires the answer is "follow", never "carry on": the whole point is to end up
 * beside the army, and walking on is what put the unit out here. Long enough that an ordinary
 * column really does close up first — at a soldier's ~300 units a second this is four times
 * the `COHESION_RADIUS` it is waiting out — and short enough to be over well inside one wave.
 */
const HOLD_PATIENCE = 15;

/**
 * HAS THIS UNIT COME APART FROM THE ARMY — and if so, WHICH WAY? The cohesion rule as
 * arithmetic; `PlusArmy.strayed` is the world lookups it needs and the bookkeeping it does.
 *
 * Three answers, because the cases want opposite orders and folding them into one boolean is
 * what made the army shuttle:
 *
 *  · **"none"** — it is with the group, or it is in the fight, or it is a straggler already
 *    walking the right way. It gets the wave's own order.
 *  · **"wait"** — it has run out in FRONT. It stands where it is until the body reaches it,
 *    and it is NOT walked backwards: the anchor is itself moving forward under the same
 *    commit, so a unit ordered onto it turns round, meets it, is re-pointed at the objective,
 *    out-walks the group again and turns round again — a loop that covers ground in both
 *    directions and arrives nowhere (`COHESION_RESUME`, and `PUSH_PROGRESS` for the watchdog
 *    it also blinded).
 *  · **"follow"** — it is not with the army at all and has to go and find it.
 *
 * THE ORDER OF THE TESTS IS THE RULE, and two of them are the reported stranding:
 *
 *  1. the hysteresis, so a hold ends when the body is properly here rather than a hair inside
 *     the radius that stopped it;
 *  2. **LOST comes before FIGHTING.** A unit further than `FOLLOW_RADIUS` from the army is not
 *     "in the fight" — there is no fight where it is standing, only itself and whatever found
 *     it — so the rule that leaves a soldier in a battle must not reach it. Asked the other
 *     way round (which is how it was asked), one Grunt that aggroed a creep on the walk home
 *     was pinned out there for as long as anything hostile stayed within 500 of it, which on a
 *     melee map is "until it dies". That is most of "there are a lot of stranded units";
 *  3. a unit that is genuinely IN the fight is left in it — pulling it out is not cohesion, it
 *     is abandoning the fight one soldier at a time;
 *  4. **a hold has a deadline** (`HOLD_PATIENCE`). Standing still regroups an army only while
 *     the body is closing; when it is not, the unit goes and finds it instead;
 *  5. …and otherwise only the LEADERS wait.
 */
export function cohesionCall(
  off: number,
  waiting: boolean,
  heldFor: number,
  fighting: boolean,
  leading: boolean,
): "none" | "wait" | "follow" {
  if (off <= (waiting ? COHESION_RESUME : COHESION_RADIUS)) return "none";
  if (off > FOLLOW_RADIUS) return "follow";
  if (fighting) return "none";
  if (waiting && heldFor >= HOLD_PATIENCE) return "follow";
  return leading ? "wait" : "none";
}

/**
 * How much of the wave has to be AT the muster point before it may leave.
 *
 * A fraction of food rather than "everybody", so one straggler — a unit stuck behind a
 * building, a hero walking back from a shop — cannot hold the whole army at home for ever. Four
 * fifths is an army with its tail still coming; anything less is half an army setting off.
 */
const GATHER_SHARE = 0.8;
/** …and how close to the muster point counts as gathered. Wider than `RALLY_SLACK`, which is
 *  the "stop nudging me" radius for one unit; this is a question about the whole group. */
const GATHER_RADIUS = 700;
/** How long it waits for the stragglers before going anyway. A player gives their army a few
 *  seconds to bunch up at the rally point and then leaves with whatever came — see `gathered`
 *  for the deadlock this exists to break. */
const GATHER_PATIENCE = 12;

/**
 * Creep camps: the window `AiPlayer.creepCamp` is asked for.
 *
 * The floor is 0 — every camp this party can take is a camp worth taking, and the nearest of
 * them is what `creepCamp` hands back. The CEILING is the whole decision and it is not a food
 * number: it is `maxCampLevel` (plus/power.ts), which prices the party against the camp colours
 * the game itself paints. See that file for what this used to be and what it cost.
 */
const CREEP_FLOOR = 0;
/**
 * …and how far it will WALK to one, tried in order — measured from wherever the party is
 * standing (`creepTarget`), which is home while it is at home and the captain once it is out.
 *
 * Three rings rather than one sweep, so a camp beside the base is always taken before one
 * across the map — the developer's "target nearby creep camps first before expanding their
 * choices to further creep camps". The first is about the base and its own expansion, the
 * second is the middle of a melee map, and the last is "anywhere" for the late game, when the
 * army is big enough that the walk is affordable and the near camps are long gone.
 */
const CREEP_REACH = [3000, 6000, Infinity];
/** How near a creep camp's centre has to be to the body `expansionFoe` names for that camp to be
 *  the one GUARDING our next mine — `creepTarget`'s first question. The same slack a party's
 *  objective is matched to its camp with (`CAMP_MATCH`, one camp's radius plus drift), since the
 *  foe is one member of the camp standing somewhere inside it. OURS. */
const EXP_CAMP_REACH = 900;
/**
 * Hit-point fraction a unit heals up to before it is asked to fight again.
 *
 * A Healing Salve, a Scroll of Regeneration and a Moon Well all pour over TIME — 45 seconds for
 * the two scrolls — so a unit that walks back into a fight the moment it is dosed spends the
 * whole effect being hit for more than it is regaining. The heal is the point of the errand;
 * this is what makes the errand mean something.
 */
const RECOVER_TO = 0.65;
/** How far a hurt unit will walk to a Moon Well. Beyond this the trip costs more than the pour
 *  is worth and it heals where it stands. */
const WELL_WALK = 2000;
/** …and for an army only PASSING its wells (`wellPass`'s `passing`): how far off the march a well
 *  may be, the hit points under which a SOLDIER stops for one (a hero uses `RECOVER_TO`), and how
 *  close an enemy may be before nobody leaves the column. OURS. */
const WELL_PASS_REACH = 900;
const WELL_PASS_HP = 0.5;
const WELL_PASS_SAFE = 1200;
/**
 * THE STAVES THAT SEND A UNIT HOME (`staffPass`): the Staff of Preservation (`ANpr`) and the Staff
 * of Sanctuary (`ANsa`), told apart by their ability CODE so a map's re-skinned staff is the same
 * staff. The developer's: a unit *"under 15% health"* is sent home — HEROES first, then beefy melee
 * units (a bear), ranged units last. The 15 % is theirs; the rest of these numbers are OURS.
 */
const STAFF_CODES: ReadonlySet<string> = new Set(["ANpr", "ANsa"]);
const STAFF_HP = 0.15;
/** …and a unit Preservation sent home is walked to a Moon Well with mana for this long after the
 *  press — the teleport is instant, so this only covers a queued order and a well that was busy —
 *  and kept there until this much of its life is back (`recovering`), not the ordinary
 *  `RECOVER_TO`: *"restore as much health as possible to that unit"*. */
const STAFF_WELL_WINDOW = 30;
/** …and how long the item use is given to land before a unit still out in the field is let go
 *  (the press was refused or queued behind something). */
const STAFF_LAND = 3;
const STAFF_RECOVER_TO = 0.95;
/** The backline (`backlinePass`): how near a hostile body makes it a fight, how far from the hero
 *  our melee counts as its line, how far behind the line's centre the hero must stand, how close
 *  an enemy may come, how far behind the line it is walked, and how long it is left there.
 *  OURS, all of them. */
const BACKLINE_LOOK = 900;
const BACKLINE_LINE = 1000;
const BACKLINE_BEHIND = 100;
const BACKLINE_GAP = 350;
// 450, not the 300 it was: the spot is measured off our melee line, and the enemy is standing AT
// that line — so 300 behind it was inside `BACKLINE_GAP` of the enemy, and the hero was sent back
// again on the very next pass, for as long as the fight lasted (traced live: 101 step-backs of an
// Insane Shadow Hunter in one match). 450 is clear of the gap and still in a 600 range of the line.
const BACKLINE_STEP = 450;
const BACKLINE_HOLD = 1.5;
/** …and how far past its own range an enemy may stand for a READY shot to be fired before the
 *  step back (`backlinePass`) — the few units a target walking into range covers in a pass. OURS. */
const BACKLINE_SHOT_SLACK = 50;
/** …and the rest between two step-backs of one hero, unless something is swinging at him. OURS. */
const BACKLINE_REST = 3;
/** A Moon Well's pour, `[Ambt] Area1` — what a drinker must stand inside to be poured into. */
const WELL_POUR = 400;

/**
 * WHERE A RANGED HERO SHOULD BE STANDING, or null where it already is (`backlinePass`). `enemy` is
 * the centre of the hostile bodies in the fight, `nearest` the distance to the closest of them, and
 * `line` the centre of our own melee around the hero (null with none). Pure, for the test.
 */
export function backlineSpot(
  h: { x: number; y: number }, enemy: { x: number; y: number }, nearest: number, line: { x: number; y: number } | null,
): { x: number; y: number } | null {
  if (line) {
    const len = Math.hypot(line.x - enemy.x, line.y - enemy.y) || 1;
    const dx = (line.x - enemy.x) / len, dy = (line.y - enemy.y) / len; // from the enemy towards our side
    const behind = (h.x - line.x) * dx + (h.y - line.y) * dy; // >0: on our side of the line
    if (behind >= BACKLINE_BEHIND && nearest >= BACKLINE_GAP) return null;
    return { x: line.x + dx * BACKLINE_STEP, y: line.y + dy * BACKLINE_STEP };
  }
  if (nearest >= BACKLINE_GAP) return null;
  const len = Math.hypot(h.x - enemy.x, h.y - enemy.y) || 1;
  return { x: h.x + ((h.x - enemy.x) / len) * BACKLINE_STEP, y: h.y + ((h.y - enemy.y) / len) * BACKLINE_STEP };
}

/** Is this unit kept AT HOME, out of the army, for now — a Druid of the Claw before Bear Form
 *  (`Redc` rank 2; `recruit`)? The developer's "druids of the claw must join the army after their
 *  master training has been researched". Pure, for the test. */
export function heldAtHome(typeId: string, druidTraining: number): boolean {
  return typeId === DRUID_CLAW && druidTraining < 2;
}

/** Who a staff saves first (`staffPass`): a HERO, then a MELEE body, then a ranged one — and the
 *  bigger body of two in the same rung, which is the "beefy" in *"beefy melee units like bears"*. */
export function staffRank(t: SimUnit): number {
  const rung = t.isHero ? 3 : t.weapon && !t.weapon.ranged ? 2 : 1;
  return rung * 1e6 + t.maxHp;
}
/** Hit-point fraction the CAPTAIN must have before the party goes to the next camp. A hero
 *  that walks into a second camp on a third of its life is a hero the camp kills, and a dead
 *  hero is the most expensive thing on a melee map. It heals up at home first. */
const CREEP_HEALTH = 0.65;
/** …and the hero level past which creeping stops being worth the walk. A PREFERENCE rather than
 *  an ability — see `creepNext`, which only applies it when there is actually an attack to
 *  prefer over the camp. */
const CREEP_UNTIL_LEVEL = 5;
/** …and, for a HUNGRY computer (`PlusProfile.creepHunger`), the level up to which the ORANGE
 *  and RED camps are still worth it past that one — green ones are not. OURS. */
const HUNGRY_UNTIL_LEVEL = 9;
/** A MERCENARY CAMP (`[nmer]`, and the tileset twins `[nmr0]`…`[nmrf]` — every one is "Mercenary
 *  Camp" in NeutralUnitStrings.txt) — by its own id or by the stock id a map's custom camp was
 *  made from (`ComputerPlusAi.isMercCamp`) — how far from the cleared camp's centre it may stand
 *  to be that camp's, and how long the party has to hire there once the guards are dead. OURS. */
const isMercCampId = (typeId: string | undefined): boolean => !!typeId && (typeId === "nmer" || /^nmr[0-9a-f]$/.test(typeId));
const MERC_CAMP_REACH = 800;
/** On an ALTERED MELEE map, the share of the army ceiling (`PlusProfile.armyFood`, live) that
 *  MERCENARIES may hold ON TOP of it (`mercSupplyPass`). A portion of the army, never the army:
 *  the build order still owns the ceiling it was tuned to, and a camp restocks one body at a
 *  time, so a bigger share would only be the bank waiting on a shelf. OURS. */
const MERC_SHARE = 1 / 3;
/** …and how often it looks at the shelf at all — a camp restocks on a scale of minutes, and
 *  the walk is a worker off the economy. OURS. */
const MERC_SUPPLY_EVERY = 5;
/** …and how long one hire's errand may take before it is given up — a camp across half the map
 *  is ~4500 units, seventeen seconds at a Peasant's 270, so this is the walk twice over. OURS. */
const MERC_ERRAND = 40;
const MERC_WINDOW = 10;
/** The latest an Insane computer waits for its POWER SPIKE before its waves may go at a main
 *  anyway (`spikeHeld`). OURS. It was 18 minutes, which with the night elf's tier 3 arriving at
 *  16–17 meant the spike was never met at all — the waves went at expansions for the whole game.
 *  Fifteen is a few minutes past where the bears land now that tier 3 has a clock of its own
 *  (plus/plan.ts `tier3Due`). */
const SPIKE_LATEST = 900;
/** …and the ARMY that is a spike whatever it is made of: a wave this many food strong goes at a
 *  main whether or not the build's own clauses have been met. Reported: an Insane night elf with
 *  80+ food "was not attacking its opponent", only its expansion, because Master Training and
 *  four druids were still minutes away. OURS — sixty is three quarters of the tier-2 upkeep line. */
const SPIKE_ARMY_FOOD = 60;
/** TANK ORDER (`tankHold`): the ranks, how far off the fight a held hero and a held ranged unit
 *  stand, and the longest the hold lasts per objective. OURS — the standoffs are a little past a
 *  creep's own acquisition (Camp 200 asleep, ~500 awake) so the held line is not pulled in. */
const TANK_SUMMON = 0;
const TANK_MELEE = 1;
const TANK_HERO = 2;
const TANK_RANGED = 3;
const HOLD_BACK_HERO = 450;
const HOLD_BACK_RANGED = 650;
const HOLD_BACK_MELEE = 400;
/** `shieldPass`: the margin past an enemy Lightning Shield's `Area1` that counts as "touching
 *  nobody" (a body's own collision is about 30–50, and the army is moving), how far past that
 *  the first ring of candidate spots is, and the most room a spot is credited with. OURS. */
const SHIELD_CLEAR = 120;
const SHIELD_STEP = 200;
const SHIELD_ROOM_CAP = 2000;
const TANK_HOLD_MAX = 10;
/** …and how much further out than its standoff a held unit may stand and count as there. */
const HOLD_BACK_BAND = 250;
/** A unit's place in the TANK ORDER: summons, melee soldiers, heroes, then the ranged line. */
const tankRank = (u: SimUnit): number =>
  u.isSummon ? TANK_SUMMON : u.isHero ? TANK_HERO : u.weapon?.ranged ? TANK_RANGED : TANK_MELEE;

/**
 * THE FIRST TEN MINUTES BELONG TO THE CAMPS — how long, and the hero level that buys the party
 * out of it early.
 *
 * The developer's report is one sentence and it names both races it happens to: "Computer+ seems
 * to like to hit the enemy base very early with a really weak hero (especially Orc and Human
 * like to do that with a level 1 blademaster or level 1 archmage)". The mechanism is not that
 * the AI prefers the base — `massing` asks `creepNext` first and `pickTarget`'s rung 1 is a camp
 * — it is that BOTH of those answer null the moment `maxCampLevel` prices the party under even a
 * green camp (plus/power.ts), and the rung underneath them is the enemy's base. So the one state
 * in which the AI has no business attacking anybody, a level-1 hero with two soldiers, is
 * precisely the state in which nothing was left but the attack.
 *
 * This is the gate that says so, and it is a gate on the WAVE rather than a preference between
 * two targets: for the opening ten minutes a party whose captain has not been anywhere does not
 * leave for a player's base at all. What it does instead is what a ladder player does — it
 * creeps, because `waveReady` is also the clock `creepNext` asks before it gives the level cap
 * any weight, so a closed wave window is an OPEN creep window at any hero level.
 *
 * Level 3 is the same number `plus/power.ts` sets as the ORANGE bar, and deliberately: a hero
 * that has cleared its green camps is a hero at 3, so "has it been creeping" and "may it go and
 * fight a player" are the same question asked once. Ten minutes is the window the developer
 * named; after it the ordinary clocks (`firstAttack`, `waveGap`, `attackFood`) decide alone,
 * because a hero that is still level 1 at ten minutes is not going to get there by waiting.
 *
 * Easy is exempt by its own profile rather than by a test here: it does not creep at all
 * (`PlusProfile.creeps`), so there is nothing to prefer over the attack and its `firstAttack` of
 * seven minutes is already the whole of its opening.
 */
const EARLY_GAME = 600;
/** How far either side of `PlusProfile.waveGap` a wave's own gap is rolled (`rollWaveGap`) — a
 *  quarter, so Normal's two minutes is 90-150 s and two computers that fought each other do not
 *  both come back on one tick. OURS. */
const WAVE_GAP_SPREAD = 0.25;
/** The longest a wave waits for its siege unit (`siegeHeld`) — a Meat Wagon's training time
 *  (36 s, UnitBalance `bldtm`) and a few steps to the rally point. It was 90, and a wave
 *  standing at home for a minute and a half read as "not keen on attacking". OURS. */
const SIEGE_WAIT = 45;
/** The longest an Insane wave waits for a hero to carry a Town Portal (`portalHeld`) — long
 *  enough for the shopping pass to fetch one the purse is already saving for (items.ts
 *  `portalSaving`), short enough that a map with no scroll on any shelf still sees an attack.
 *  OURS. */
const PORTAL_WAIT = 150;
/** How long before a wave ENDED a win may have come and still count as that wave's win —
 *  `endWave` lands after the march home, the verdict `WON_QUIET` after the last enemy. OURS. */
const WON_RECENT = 120;
/** How far past its minimum range a siege gun backs off to (`siegeBackOff`) — enough that a
 *  step of the building's own footprint or a shove from the army does not put it straight back
 *  inside. OURS. */
const SIEGE_BACKOFF = 96;
const EARLY_HERO_LEVEL = 3;

/**
 * …AND AN UNDEAD OPPONENT'S BASE NEEDS A REAL ARMY — the multiplier on `attackFood`, and the
 * ceiling that keeps it reachable.
 *
 * The developer's own ask ("Computer+ AI should always require a very strong army to attack an
 * UNDEAD opponent's base"), and it is the one race-specific bar in the file. What is behind it
 * is that an undead base defends itself better than any other for the same gold: a Ziggurat is
 * supply that upgrades into a TOWER on the spot (docs/undead.md), the whole base sits on blight
 * that heals everything standing on it, and the Acolytes that would be a raid's easy kills are
 * standing in a ring in the open rather than down a shaft — which is to say the food that walks
 * in has to beat the food that is already there plus everything the ground gives it.
 *
 * A FOOD multiplier rather than a power comparison, because what the wave is short of is bodies
 * and because the AI must not be asked to price a base it has only half seen (Computer+ never
 * bypasses the fog). It applies to the enemy's BASE and expansions — a fight in the field is
 * `contactPass`'s, and it is symmetric there because both armies are in the open.
 *
 * `UNDEAD_CEILING` is what stops the bar being a bar nobody can clear: every difficulty caps its
 * own production (`PlusProfile.armyFood` is 12 on Easy), so 1.75 × `attackFood` is above what an
 * easy computer may ever own and would read as "never attack the undead at all". Four fifths of
 * the ceiling is the most that can be asked of a difficulty without asking for the impossible —
 * a wave is measured in the food that would actually LEAVE, and the wounded are not in it.
 */
const UNDEAD_ARMY = 1.75;
const UNDEAD_CEILING = 0.8;

/**
 * THE ILLUSIONS GO IN FIRST: how close to the camp the party is when the wand comes out.
 *
 * A Wand of Illusion makes a body that fights, is swung at, and hurts nothing (docs/
 * illusions.md) — so what it is worth against a creep camp is the opening exchange, the one the
 * camp's whole roster spends on whoever walked in first. That is a decision about a camp the
 * party has not reached yet, which is why it is the army manager's and not the belt's: by the
 * time the ladder's own `illusion` rung can see a fight, the creeps have already picked their
 * targets and the hero is one of them.
 *
 * It is pressed HERE rather than at the muster point because a double lasts sixty seconds
 * (`[AIil] Dur1`), and a vanguard conjured at home spends most of that walking. Wide enough to
 * be outside the camp's own notice — `MiscGame` AcquisitionRange is 500 — with room for the
 * copies to get in front, and narrow enough that they arrive with the clock barely started.
 */
const VANGUARD_RANGE = 1200;
/**
 * …and how long the body waits behind them, measured from the moment the copies SET OFF.
 *
 * From the press would be the wrong clock: the doubles do not exist yet when the wand is
 * pressed (spawning is asynchronous — docs/illusions.md) and the pass that orders them is the
 * next army pass, which is three seconds away on Easy and half of one on Insane. A lead counted
 * from the press is therefore a different lead per difficulty, and on the slow one it is spent
 * before the copies have taken a step.
 *
 * The head start is the only thing that puts them in front — a copy is exactly as fast as what
 * it copies — and at a soldier's ~300 units a second three seconds is most of the walk in from
 * `VANGUARD_RANGE`. Shorter and the party arrives with them and the camp spreads its blows over
 * everybody; much longer and the copies are fighting the camp alone for a fight they cannot
 * win — they deal no damage at all, and at DOUBLE damage taken a double is not a long wall.
 *
 * ONLY the orange and red camps get one. A green camp is a hero and a soldier or two against
 * something that was never going to hurt them (plus/power.ts), and the wand has three charges
 * for the whole match.
 */
const VANGUARD_LEAD = 3;
/**
 * …and how long the hold may stand before the copies have set off at all.
 *
 * The hold has to be up the moment the wand is pressed — the body must not walk on under the
 * order it is already carrying — but the lead itself cannot start until the copies exist, which
 * is the next army pass (`armyPeriod`, three seconds at its slowest). So the hold is armed for
 * the lead PLUS this, and `commit` brings it back in to `VANGUARD_LEAD` from the moment they
 * actually move. That direction matters: the clock only ever moves EARLIER once set off, so a
 * copy that arrives, idles and is re-ordered cannot push the deadline out in front of itself and
 * stand the whole army still for the rest of the match.
 */
const VANGUARD_SPAWN_GRACE = 4;

/**
 * A camp the party could not get to — how long it is left alone before it is offered again.
 *
 * The other half of the stall watchdog (`stalled`/`abandon`). Without it the watchdog is a loop
 * rather than a decision: the wave gives up on an unreachable camp, `massing` asks for the
 * nearest camp it can handle, gets the SAME one back, and walks at it again for ever. A camp is
 * shunned rather than struck off because "unreachable" is usually a statement about right now —
 * a building in the way, a camp on the far side of a fight — and the map's own geometry has not
 * changed.
 */
const CAMP_SHUN = 120;
/** How near a point has to be to a shunned camp to BE it. Both numbers are camp CENTROIDS off
 *  the same fixed table, so this is slack for the arithmetic and nothing else — wide enough to
 *  match and far narrower than the gap between two camps. */
const SHUN_MATCH = 200;

/**
 * …AND THE SAME THING FOR AN ASSAULT THE PARTY COULD NOT GET TO (`Brain.avoid`).
 *
 * A camp is written off because a camp is a place. A base is written off because the whole BASE
 * turned out to be somewhere the army has no road to — an island, the far side of a river the
 * pathfinder will not cross, ground walled off by the enemy's own buildings — and the objective
 * inside it is whatever structure happened to be nearest us when the wave was aimed
 * (`AiPlayer.enemyBase`). That building can die, or another can become the nearest one, and a
 * 200-unit match would then hand the party the same unreachable base under a different name on
 * the very next pass. So the match is a base's own width.
 *
 * The DURATION is shorter than a camp's for the opposite reason to what it looks like: "I cannot
 * reach that" is almost always a statement about right now (a building in the way, a fight in
 * the corridor, a burrow across the ramp), and an enemy's main base is not somewhere an AI may
 * decide to stop going. It is long enough to send the wave somewhere else — which is the whole
 * point, see `pickTarget`'s last rung — and short enough that a map whose geometry has changed
 * is re-tried within a wave or two.
 */
const GOAL_MATCH = 1200;
const GOAL_SHUN = 90;

/**
 * WHEN AN OBJECTIVE IS WRITTEN OFF: how long the group may fail to CLOSE ON it, and how much
 * closer it has to get to count as progress.
 *
 * The wave had no deadline of any kind, and every state without one eventually deadlocks — this
 * is `GATHER_PATIENCE` and `SCOUT_STUCK_AFTER` again, at the other end of the walk. A party
 * standing on ground it cannot leave (a camp across a cliff, a target behind its own base's
 * buildings, an objective the pathfinder will not route to) held the whole army — hero included
 * — for the rest of the match. Measured against where the group IS rather than against its
 * orders, because "has this order gone stale" is a question no order can answer about itself,
 * and never while there is something in front of it to fight.
 *
 * PROGRESS IS THE GAP SHRINKING, not ground covered — and that distinction is the whole of the
 * watchdog, exactly as it is for the sim's own `attackMoveStalled` ("a unit shuffling between
 * two spots it can reach covers plenty of ground and closes nothing"). It was ground covered,
 * and the case that got past it is the one that was reported: a captain shuttling back and
 * forth between the objective and the body it is held to (`strayed`) walks hundreds of units
 * every pass and never gets anywhere, so the clock restarted for ever and the army spent the
 * match following it up and down the same stretch of map.
 */
const PUSH_STUCK_AFTER = 20;
const PUSH_PROGRESS = 300;

/**
 * THE LAST RESORT: how long the CAPTAIN may stand on one spot, doing nothing, before the whole
 * party is walked home — and how far it has to move for that not to be standing still.
 *
 * Every watchdog above this one is about an OBJECTIVE: `stalled` asks whether the wave is
 * closing on what it was sent at, `gathered` whether the muster is filling, `REGROUP_PATIENCE`
 * whether the retreat is ending. Each of them is the right question for its own state, and each
 * of them is blind outside it — so the freezes that actually reach a match are the ones that
 * happen in the gaps between them, on an ERRAND rather than on a wave. A hero walking to a drop
 * carries the order `getitem`, which `commit` and `massing` both skip BY NAME so the errand is
 * not fought over; a hero walking to a shop is skipped the same way (`PlusItems.errand`). Neither
 * is a wave, so neither is watched, and one that cannot finish stands there for the rest of the
 * match. And because the army musters on its captain (`afieldAt`), the party parks around it.
 *
 * This is the watchdog that does not care WHY. It reads the one thing every freeze has in
 * common — the hero's feet have not moved and nothing is being swung at — and answers with the
 * one destination the AI can always be sure of a route to, which is the town hall it walked out
 * of. `abandon`'s own retreat, reached from outside a wave.
 *
 * Comfortably above `GATHER_PATIENCE` (12) and `PUSH_STUCK_AFTER` (20), because those two are
 * the specific answers and this must never fire before the specific answer has had its turn: an
 * army legitimately mustering afield on a stationary captain is standing still on purpose, and
 * so is one that has just been told to wait for its body (`COHESION_RESUME`). The distance is
 * `PUSH_PROGRESS`'s, since "did it get anywhere" means the same thing here as there.
 */
const FREEZE_AFTER = 35;
const FREEZE_PROGRESS = 300;

/**
 * The freeze watchdog itself, as arithmetic — see `FREEZE_AFTER` for what it is for.
 *
 * `still` is the caller's answer to "is this unit standing about on purpose"; everything else is
 * here. Pure and exported for the reason `pushStalled` is, and the FALSE direction matters most
 * for the same reason: a captain written off while it is merely walking takes an army that was
 * winning home with it (tools/tests/ai-plus-army-test.cjs).
 */
export function freezeStalled(
  w: { was: { x: number; y: number } | null; since: number },
  at: { x: number; y: number },
  still: boolean,
  clock: number,
): boolean {
  if (!still || !w.was || Math.hypot(at.x - w.was.x, at.y - w.was.y) > FREEZE_PROGRESS) {
    w.was = { x: at.x, y: at.y };
    w.since = clock;
    return false;
  }
  return clock - w.since >= FREEZE_AFTER;
}

/**
 * How long a broken army waits at home before it is put back on the board.
 *
 * `retreating` ends when everybody is home AND the group has healed to `REGROUP_HP_FRACTION`,
 * and there are two ways that never happens. One unit that cannot path home keeps `allHome`
 * false for ever; and — the one that actually bites — most of the game's units do not
 * REGENERATE at all (heroes do, the undead do on blight, the night elf does at night, a
 * Footman does not), so a human or orc group that came home at half health can sit in its own
 * base until fresh production alone lifts the average. Either way the party is out of the game.
 * `massing` is where the decision to creep, to attack or to keep waiting belongs, and it is a
 * much better place to wait than this one.
 */
const REGROUP_PATIENCE = 45;

/**
 * THE HERO'S HEAL TRIP — a captain below `HEAL_TRIP_HP` out on the map goes HOME to heal,
 * sometimes. Asked for in as many words: "Computer+ AI players whose hero is very low on health
 * (below 40%) must choose to go back to base and heal sometimes."
 *
 * "Sometimes" is a coin, `HEAL_TRIP_CHANCE`, tossed ONCE per wound (`Brain.healRoll`): a hero
 * that drops under the line out of a fight either takes the whole party home or plays on, and
 * the same wound is never asked about again until the hero is back above it — which is what
 * keeps a party from turning round between every two camps. It is never taken IN a fight (the
 * hurt hero is walked out of one by `pullPass`, and a lost one is `fightLost`'s) and never from
 * inside our own towns, where the hero already is home.
 *
 * The trip is the ordinary `retreating` walk with `retreatFrom` "heal", and it is not a lost
 * fight: no Scroll of Town Portal is spent on it (`itemCtx`), and it ends when the hero is back
 * to `HEAL_TRIP_DONE` — or after `HEAL_TRIP_PATIENCE`, since a hero regenerates a couple of hit
 * points a second and waiting for every one of them is a player out of the game. All four
 * numbers are ours; 40 % is the developer's, and is also `HERO_KILL_HP` — the line at which
 * our own targeting would start treating a hero as a kill.
 */
const HEAL_TRIP_HP = HERO_KILL_HP;
const HEAL_TRIP_CHANCE = 0.5;
const HEAL_TRIP_DONE = 0.8;
const HEAL_TRIP_PATIENCE = 90;

/**
 * One pass of the heal-trip decision, pure so it can be pinned (tools/tests/ai-plus-army-test.cjs).
 * `roll` is `Brain.healRoll` (-1 unasked, 0 stays, 1 goes, 2 gone), `hp` the captain's share
 * of its life, `away` whether it is outside our towns, and `coin` the one toss per wound.
 */
export function healTripStep(
  roll: number, hp: number, away: boolean, fighting: boolean, coin: () => boolean,
): { roll: number; go: boolean } {
  if (hp >= HEAL_TRIP_HP) return { roll: -1, go: false }; // past the line: the next wound is fresh
  if (roll === 0 || roll === 2) return { roll, go: false }; // this wound is already decided
  if (!away || fighting) return { roll, go: false }; // home already, or not now
  if (roll < 0 && !coin()) return { roll: 0, go: false };
  return { roll: 2, go: true }; // spent: one wound, one trip
}

/**
 * CONTACT: how near the army an enemy PLAYER's fighters have to be before the party has to make
 * a decision about them, and how much stronger than them it has to be to take the fight.
 *
 * Reported: *"when the AI sees their enemies' army they must either engage or fall back to
 * their base instead of ignoring them and letting them pass"* — and "ignoring" is exactly what
 * the manager did, because every rule it had about an enemy army was about a PLACE. `defendPass`
 * only ever looks inside our own towns (`isInvader`, `TOWN_RADIUS`), and `fightLost` only ever
 * asks whether a fight already joined is going badly. An army met in the middle of the map on
 * the way to a creep camp was in neither, so the wave walked past it under its attack-move and
 * the two groups slid by each other.
 *
 * `CONTACT_LOOK` is wider than the cohesion radius (600) and a good deal narrower than the walk
 * to the next camp: it is "we can see each other and one of us is about to be committed". The
 * bar is deliberately BELOW even — an even fight taken is a fight, and a party that runs from
 * every even fight never has one — and it is priced by the same `armyPower` metric everything
 * else here uses (plus/power.ts), on both sides, with heroes counted as the bodies they are.
 *
 * Ours, like every number in Computer+.
 */
const CONTACT_LOOK = 1400;
const CONTACT_ENGAGE = 0.9;

/**
 * WHAT A WON FIGHT IS — `victoryPass`. All three OURS.
 *
 *  · `WON_MIN_SHARE`: the enemy has to have brought at least this share of our own power
 *    (`armyPower`, the same √Σ(dps × hp) every other comparison here is in) for the meeting to
 *    be a fight at all. A quarter keeps a scouting Footman or a lone harass unit out of it
 *    while a real army that we simply outnumbered is in — beating a smaller army IS winning.
 *  · `WON_QUIET`: seconds with nothing of theirs in contact before the fight counts as over.
 *    Long enough that a unit stepping in and out of sight at the edge of the frame does not end
 *    it; short enough that the expansion goes down while their army is still walking home.
 *  · `WON_KEEP`: …and at least this share of the POWER we brought into the fight must still be
 *    standing. Trading two thirds of an army for theirs is a trade, not a window.
 *  · `WON_HEALTH`: our army's own hit-point share has to be at least this. An army down to its
 *    last third has won nothing it can protect a new hall with.
 */
const WON_MIN_SHARE = 0.25;
const WON_QUIET = 6;
const WON_KEEP = 0.5;
const WON_HEALTH = 0.4;

/**
 * PRESSING A WON FIGHT — `pressOn`. Both ours.
 *
 *  · `PRESS_WINDOW`: how long after the win the army is still "pressing" — sent on from one
 *    base to the loser's next rather than home. A hero's revive at an altar is its level × a
 *    few seconds (`MiscGame` `ReviveBaseFactor`/`ReviveLevelFactor`) and in practice a minute or
 *    so, and past that the enemy has its hero back and the push is just the next wave.
 *  · `HERO_DOWN_SEEN`: a hero counts as having gone down IN FRONT OF US only if it was in our
 *    contact frame within this long of being found dead — the army pass's own period and a
 *    blow's worth over. A hero that walked out of sight and died somewhere else is not a fact
 *    this army learnt.
 */
const PRESS_WINDOW = 60;
const HERO_DOWN_SEEN = 3;

/**
 * WHAT A WON FIGHT IS SPENT ON — `rollWin`. The developer's own odds, not the game's (nothing in
 * the install describes an improved AI):
 *
 *  · `WIN_EXPAND` — clear the nearest free mine and take it (`expandOnWin`): the tempo a won
 *    fight buys spent on a second base, while the army that could punish a new hall walks home.
 *    40 %, and `WIN_EXPAND_ONE_MINE` (50 %) for a player still living off ONE mine — and it is
 *    rolled FIRST, so the attack share no longer comes off the top of it. It was 25 % behind the
 *    attack, which past 7:30 left the army walking into the loser's base three times in five:
 *    *"after winning a fight we must also give chance to the winning Computer+ AI to expand
 *    (take a new gold mine under its control) instead of attacking the enemy base"* (the
 *    developer).
 *  · `WIN_ATTACK_EARLY` / `WIN_ATTACK_LATE` — press on at the loser's base (`pressOn`), 30 %
 *    before `WIN_LATE` (7:30) and 45 % after. Early on a won fight is two openings bumping into
 *    each other and a base is towers and a full militia; late, the army that just lost is most
 *    of what the other player had. They were 10 % and 40 %, raised on the developer's "after a
 *    fight is won, the Computer+ Normal doesn't seem very keen on attacking its opponent's base …
 *    I want there to be more velocity between fights", then 60 % late, and brought back to 45 %
 *    when the expansion was put first.
 *  · CARRY ON — the rest: the wave ends as it would have and the army goes back to creeping and
 *    to its own clocks, at a SHORTER wave gap (`PlusProfile.wonGap`).
 * An expansion the player cannot take (Easy, its ceiling reached, no free mine, before
 * `WON_EXPAND_FLOOR`) also falls back to carrying on.
 */
const WIN_EXPAND = 0.4;
const WIN_EXPAND_ONE_MINE = 0.5;
const WIN_ATTACK_EARLY = 0.3;
const WIN_ATTACK_LATE = 0.45;
const WIN_LATE = 450;
export type WinPlan = "expand" | "carryOn" | "attack";

/**
 * The roll itself, apart from the seat's stream so it can be checked (tools/tests/ai-plus-army-test.cjs):
 * `r` is a uniform draw in [0, 1), `clock` the game time and `canExpand` whether an expansion
 * could be taken at all (`expansionOpen`). See `WIN_EXPAND` for the odds.
 */
export function winPlan(r: number, clock: number, canExpand: boolean, minesOwned = 2): WinPlan {
  const expand = minesOwned <= 1 ? WIN_EXPAND_ONE_MINE : WIN_EXPAND;
  if (r < expand) return canExpand ? "expand" : "carryOn";
  const attack = clock < WIN_LATE ? WIN_ATTACK_EARLY : WIN_ATTACK_LATE;
  if (r < expand + attack) return "attack";
  // Carrying on: whatever the other two leave over.
  return "carryOn";
}

/**
 * How far from a fallen objective the NEXT building of that base may stand to be taken on as
 * part of the same assault (`objectiveDone`/`nextBuilding`). About a base's width; ours.
 */
const RAZE_SWEEP = 1600;

/**
 * TAKING A BASE APART FROM THE OUTSIDE — `peelPass`. The developer's *"when Computer+ is
 * sieging an enemy base, it should start from the outside and slowly destroy outside buildings
 * first instead of diving the enemy base"*. A wave is AIMED at a hall (`baseTarget` — a hall is
 * what names a base), and walking at that hall is the dive: through every tower and past every
 * Barracks, to the one building in the middle. So once the army is within `PEEL_RANGE` of the
 * base, the objective is re-picked off `razeCost` measured from the ARMY — the nearest building
 * on its side of the base, bent towards towers and production — and every building that falls
 * hands on to the next one the same way (`nextBuilding`), which eats the base from the edge in.
 *
 *  · `PEEL_RANGE`: about a base's width beyond `CLEARED_RADIUS`, where the outer ring starts to
 *    come into sight. Re-asked every pass while the army closes, because a base's outside is
 *    only SEEN (`knows`) as the army walks up to it.
 *  · `PEEL_LOCK`: …and no longer once the army is this near the one it picked: a target that
 *    changes under an army already swinging at it is how it ends up walking between two.
 *  · `PEEL_MARGIN`: a new pick has to be this much cheaper than the old one to replace it, so
 *    two buildings at about the same cost cannot trade places every pass.
 *
 * All three OURS.
 */
const PEEL_RANGE = 2600;
const PEEL_LOCK = 700;
const PEEL_MARGIN = 0.8;

/**
 * THE ENEMY UNITS FIRST — *"of course, it should focus the enemy units if they are close
 * instead of focusing buildings!"* A unit razing a building leaves it for a living enemy within
 * this of itself (`razePass`): a Footman at the Farm next door is in this fight, one across the
 * base is not worth turning round for. OURS; the same scale as `SWAP_LOOK`.
 */
const RAZE_CLOSE = 500;

/**
 * THE TOWERS ON THE EDGE OF A BASE — `towerDetail`. The developer's *"it's diving with units
 * inside a base with towers instead of first destroying the towers guarding it … they shouldn't
 * be focused too hard but it's a good idea to try to kill them early in the fight"*. The ladder
 * alone never did it: a tower is worth 1.5 soldiers to `killValue` and every caster and
 * killable hero outbids it, so the army fought the defenders under the guns and the guns were
 * never touched until the defence broke.
 *
 * So a DETAIL is told off onto the one tower nearest the army that can reach it (inside its own
 * range plus `TOWER_LOOK` of the squad's centre — the outskirts, never one deeper in the base):
 * `TOWER_SHARE` of the soldiers that can hit it, the nearest first, never fewer than
 * `TOWER_CREW_MIN`. The rest — and the heroes — keep fighting the defence. All three OURS.
 */
const TOWER_SHARE = 0.4;
const TOWER_CREW_MIN = 2;
const TOWER_LOOK = 400;

/** How much further than its own range a siege gun will look for a building of its own when
 *  the wave's target is out of its reach (`siegeReach`). A few steps; OURS. */
const SIEGE_STEP = 250;

/**
 * How far past the building a base assault is razing a defender has to be standing before it
 * counts as having fallen back behind the buildings (`assaultFrame`/`deepIn`) — about a Farm's
 * width, so the defender standing BESIDE the building is still fought. OURS.
 */
const DEEP_SLACK = 250;

/** A base assault's line — see `assaultFrame`. */
interface AssaultFrame {
  readonly from: { x: number; y: number };
  readonly line: number;
  readonly near: ReadonlyArray<{ x: number; y: number; id: number }>;
}

/**
 * A FIGHT BEING LOST, read off the two armies rather than off our own hit points alone
 * (`fightLost`). The old reading only asked whether the group was under 40 % of its hit points
 * or its hero nearly dead, so an army walking into one twice its size fought on until it was
 * both — and by then there was nothing left to walk home. Two ours:
 *
 *  · `LOSING_RATIO`: the enemy in contact outweighs what we have standing by this much
 *    (`armyPower`, both sides the same metric);
 *  · `LOSING_BLED`: …and the fight has already cost us this share of the power we brought into
 *    it (`battle.ours`). Without the second clause an army that merely MET a bigger one would
 *    turn round at first sight, which is `contactPass`'s decision and not this one's — this is
 *    about a fight that has been joined and is going the wrong way.
 */
const LOSING_RATIO = 1.3;
const LOSING_BLED = 0.8;

/**
 * THE EARLY GAME IS FOR KEEPING THE ARMY — the developer's: "especially within the first 6
 * minutes the Computer+ AI's main goal is to preserve its army (of course, it shouldn't avoid
 * picking off easy enemy units etc.)". Reported against it: a wave that "fully commits into the
 * enemy base until its hero is hurt enough to trigger a scroll of town portal" — the scroll's
 * 40 % (plus/items.ts `ESCAPE_HP`) was in practice the first bar it ever met, because every rule
 * above it was measured too late for a fight in somebody's base:
 *
 *  · the two armies were compared WITHOUT THE TOWERS — `oppositionPower` skips buildings, so a
 *    Guard Tower shooting the wave was not in the fight at all, and a defence of three Footmen
 *    under two towers read as three Footmen;
 *  · `contactPass` hands a base assault to `fightLost` wholesale (`assaulting`), and `fightLost`
 *    waited for a fifth of the power brought (`LOSING_BLED`) AND a 1.3× deficit, or for the group
 *    under 40 % / the hero under 20 % (`ABORT_GROUP_HP` / `ABORT_HERO_HP`).
 *
 * So for the first `EARLY_PRESERVE` seconds (`preserving`), against a PLAYER, on every rung that
 * retreats at all (`retreatHp` > 0 — Easy is the player who watches): the towers are counted,
 * an EVEN fight that has started to cost us is broken off (`EARLY_LOSING_RATIO` /
 * `EARLY_LOSING_BLED`), one we are plainly outgunned in is left before it costs anything
 * (`EARLY_OUTGUNNED`), the group leaves at `EARLY_RETREAT_HP` while anything is still shooting
 * at it, and a captain under `EARLY_HERO_HP` takes the army home while the other side still
 * holds `EARLY_HERO_CONTEST` of ours — a hero down at minute five is the game. Every one of
 * those asks about the OTHER side as well, which is what keeps "picking off easy units": a
 * stray Peasant, a lone scout or a fight we are clearly winning trips none of them. The tower is
 * counted only where it can actually reach the column — its own range plus `EARLY_TOWER_SLACK`.
 * All OURS.
 */
const EARLY_PRESERVE = 360;
const EARLY_LOSING_RATIO = 1.0;
const EARLY_LOSING_BLED = 0.9;
const EARLY_OUTGUNNED = 1.25;
const EARLY_RETREAT_HP = 0.55;
const EARLY_HERO_HP = 0.5;
const EARLY_HERO_CONTEST = 0.75;
const EARLY_TOWER_SLACK = 300;

/**
 * An enemy hall further than this from every start location is an EXPANSION (`noteHalls`).
 * A melee start location is the spot the main hall is placed on, so its own hall stands within
 * a few hundred of it; the nearest other mine on any melee map is several thousand away.
 */
const START_HALL = 1200;

/**
 * THE EXPANSION SWEEP (`sweepPass`) — ours.
 *
 *  · `SWEEP_STOPS`: mines per trip. Three is the likely naturals of one opponent, or one each of
 *    three — a tour a worker walks inside `SCOUT_TOUR`.
 *  · `SWEEP_LOOK`: close enough to a mine to have seen what is on it. A worker sees 800 by day;
 *    a hall's footprint is a few hundred across.
 *  · `SWEEP_GUARD`: a live creep this near a mine means nobody has taken it — a melee map guards
 *    every mine, and the camp has to die first. A mine still guarded is not worth the walk.
 *  · `SWEEP_START_MINE`: a mine this near a start location is that player's MAIN mine.
 */
const SWEEP_STOPS = 3;
const SWEEP_LOOK = 600;
const SWEEP_GUARD = 800;
const SWEEP_START_MINE = 1600;

/**
 * Did we SEE this hero go down? Marks every hero in `heroes` that is now dead (or gone from the
 * table) and was in our contact frame within `HERO_DOWN_SEEN` of `now`. Pure, for the test.
 */
export function noteHeroKills(
  heroes: ReadonlyMap<number, { seen: number }>,
  killed: Set<number>,
  unit: (id: number) => { hp: number } | undefined,
  now: number,
): void {
  for (const [id, h] of heroes) {
    if (killed.has(id)) continue;
    const u = unit(id);
    if ((!u || u.hp <= 0) && now - h.seen <= HERO_DOWN_SEEN) killed.add(id);
  }
}

/** Is every enemy hero that came to this fight down? False for a fight that brought none. */
export function heroesDown(heroes: ReadonlyMap<number, unknown>, killed: ReadonlySet<number>): boolean {
  if (!heroes.size) return false;
  for (const id of heroes.keys()) if (!killed.has(id)) return false;
  return true;
}

/**
 * Is a joined fight going the wrong way — see `LOSING_RATIO`. `ours`/`theirs` are what is in it
 * now, `brought` the most we had in it. Pure, for the test.
 */
export function losingFight(ours: number, theirs: number, brought: number): boolean {
  if (theirs <= 0) return false;
  return theirs > ours * LOSING_RATIO && ours < brought * LOSING_BLED;
}

/**
 * THE SAFETY NET ON A MARCH — the army's own version of the arc the scout walks (`safeLeg`).
 *
 * A wave sent at a camp on the far side of the map takes the straight line, and on a melee map
 * the straight line runs through two other camps. The party arrives at the objective it was
 * priced for having already fought the ones it was not, which is the same mistake the scout
 * used to make and is fixed the same way: the attack-move is aimed at a WAYPOINT that clears
 * every creep's berth rather than at the objective itself, and re-asked every re-issue, so it
 * is a next STEP rather than a route.
 *
 * Three things keep it from becoming a cage, and the third is the developer's own condition
 * (*"we must make sure that they never freeze because of that safety leg"*):
 *
 *  · the creeps AT the objective are not in the haystack (`liveCreeps`' `except`) — otherwise
 *    `standOff` pulls the destination back out of the very camp the wave was sent to clear, and
 *    an assault on a base guarded by a camp never reaches it;
 *  · a detour that does not actually move the army (`MARCH_STEP`) is discarded on the spot —
 *    geometry that answers "stand still" is not a leg;
 *  · and the WATCHDOG. If the anchor stops moving while a detour is in force, detours are
 *    switched off for `MARCH_IGNORE` seconds and the straight line stands. That is the fallback
 *    the brief asks for stated as a clock: the safety net may cost the party some walking, and
 *    it may never cost it the objective. The other four watchdogs (`stalled`, `freezePass`) are
 *    still behind it, so a party that is stuck for a reason detours cannot fix is still written
 *    off — this only makes sure the net is never the reason.
 */
const MARCH_DIRECT = 900;
const MARCH_STEP = 200;

/**
 * IS THE PARTY MARCHING — walking to somewhere, rather than arriving at it?
 *
 * The question `commit` asks to decide between a plain MOVE and an attack-move, and it is the
 * answer to "some army units are distracted by creep camps and they stop following their
 * captain". A `move` order does not auto-acquire (the sim runs `tickAttackMove` for an
 * attack-move and nothing of the sort for a move), so a column under one cannot be reached into
 * by a camp beside the road — and a soldier a camp has ALREADY taken is put back on the march by
 * the same order. It is also what a player does: you A-move when you arrive, not while you walk.
 *
 * Three clauses, each a way of saying "there is nothing here worth stopping for", and the third
 * arrives as a parameter because it is the only one that has to look at the world:
 *
 *  · not while DEFENDING or RETREATING. A defence is a fight by definition, and a retreat walks
 *    already (`retreating` issues its own moves); neither has a march to protect.
 *  · not once the objective is CLOSE. `MARCH_DIRECT` is the same "practically there" bound
 *    `marchAim` stops detouring at, so the two rules change over on the same line: outside it
 *    the army is walking a leg, inside it the army has arrived and what is in front of it is
 *    what it came for.
 *  · not while a PLAYER's army is in reach (`ComputerPlusAi.armyInReach`, measured on
 *    `CONTACT_LOOK` from the same anchor `contactPass` uses). This is the one thing a column
 *    must not walk past — an opponent's soldiers chase, they reinforce, and they are the reason
 *    the wave is out at all. Creeps are deliberately NOT in it: they stand where they stand,
 *    they leash home, and they are the whole reason this rule exists.
 *
 * Pure and exported for the same reason `safeLeg` and `pullDue` are: an over-eager version of
 * this is an army that walks through the fight it was sent to, so both directions are pinned by
 * a test rather than by reading it (tools/tests/ai-plus-army-test.cjs).
 */
export function marching(
  mode: Mode,
  anchor: { x: number; y: number } | null,
  x: number,
  y: number,
  armyInReach = false,
): boolean {
  if (!anchor || mode === "defending" || mode === "retreating") return false;
  if (Math.hypot(x - anchor.x, y - anchor.y) <= MARCH_DIRECT) return false;
  return !armyInReach;
}
/**
 * How long the army may fail to move while a detour is in force before the net is switched off,
 * and for how long — and `MARCH_STUCK` has to be well UNDER the two watchdogs that would
 * otherwise fire first, or lifting the net is a thing that only ever happens after the wave has
 * already been written off. `PUSH_STUCK_AFTER` is 20 and `FREEZE_AFTER` is 35; ten seconds is
 * two or three re-issues, which is enough to tell "walking round something" from "not walking".
 */
const MARCH_STUCK = 10;
const MARCH_PROGRESS = 200;
const MARCH_IGNORE = 30;
/**
 * How much ground around the OBJECTIVE counts as the objective's own camp, and is therefore not
 * an obstacle (`liveCreeps`' `except`).
 *
 * A berth plus a camp's own spread. `creepCamps` links guard posts up to `CAMP_LINK` (600)
 * apart and hands back their CENTROID (src/game/minimapView.ts), so a six-Gnoll camp reaches a
 * good six hundred out from the point the wave is aimed at — and a member outside the plain
 * `CREEP_BERTH` is a member the detour would try to walk the party round, which for the camp it
 * was sent to kill means walking round the objective.
 */
const MARCH_GOAL_CAMP = CREEP_BERTH + 600;

/**
 * FINISH THE WOUNDED IN REACH (`PlusProfile.finishWounded`, Insane) — the developer's *"must be
 * a bit more smart with its ranged units/heroes. it must try to focus down targets with low
 * health first (if directly in range)"*. All OURS.
 *
 * `FINISH_HP` is "low health": under this share of its life an enemy is a kill to be taken, and
 * one blow less on it is one body fewer swinging back. `FINISH_REACH` is "directly in range" —
 * hull to hull, the shooter's own `range` and this much more, so the pick never walks a ranged
 * unit forward into the melee to reach it (a unit that has to walk is the group focus's job).
 * Among the candidates the one with the FEWEST hit points goes first, because it is the one that
 * dies soonest — and blows already promised to it this pass are counted (`owed`), so five
 * archers do not all loose at a Ghoul the first two arrows kill.
 */
const FINISH_HP = 0.35;
const FINISH_REACH = 32;

type FinishUnit = Pick<SimUnit, "id" | "x" | "y" | "radius" | "hp" | "maxHp"> & {
  readonly weapon: Pick<SimWeapon, "ranged" | "range" | "damage" | "dice" | "sides"> | null;
};

/** One blow of `w`, on average — the base and the mean of the dice, and never less than nothing
 *  (three −50 % debuffs take a weapon below it, SimWorld.rollDamage). */
export function meanBlow(w: Pick<SimWeapon, "damage" | "dice" | "sides">): number {
  return Math.max(0, w.damage + (w.dice * (w.sides + 1)) / 2);
}

/**
 * The wounded enemy `u` should shoot NOW, or null — see `FINISH_HP`. `owed` is the damage
 * already promised to each target this pass; `canHit` is the sim's own "may this weapon touch
 * that" plus whatever else the caller asks (vision, a body worth a blow). Pure and exported so
 * the rule is pinned by a test (tools/tests/ai-plus-army-test.cjs).
 */
/**
 * A NETTED ENEMY IN REACH — the developer's *"ensnared targets must be focused more by ranged
 * units if it makes sense"*. A unit under Ensnare or Web (`ensnare`/`web`, the sim's own root
 * groups — spells.ts `Aens`, `Aweb`) cannot walk out of the arrows or back to a healer, and a
 * flyer pulled down by one can be hit by everything on the ground; it is the Raider's whole
 * reason for throwing the net.
 *
 * "If it makes sense" is the REACH: only what the unit can already shoot from where it stands
 * (`FINISH_REACH`, as `finishPick` reads it), so nothing walks out of the line for it. Among
 * several, the one with the least life left. Not a building, and nothing it cannot hurt (`canHit`).
 */
export function nettedPick<T extends FinishUnit & { building?: unknown; buffs: readonly { group: string }[] }>(
  u: FinishUnit,
  foes: readonly T[],
  canHit: (t: T) => boolean,
): T | null {
  const w = u.weapon;
  if (!w?.ranged) return null;
  let best: T | null = null;
  for (const t of foes) {
    if (t.hp <= 0 || t.building) continue;
    if (!t.buffs.some((f) => f.group === "ensnare" || f.group === "web")) continue;
    if (Math.hypot(t.x - u.x, t.y - u.y) - u.radius - t.radius > w.range + FINISH_REACH) continue;
    if (best && t.hp >= best.hp) continue;
    if (!canHit(t)) continue;
    best = t;
  }
  return best;
}

/**
 * WHAT A MELEE HERO SWINGS AT (`PlusProfile.meleeHeroReach`, Insane) — the developer's *"we only
 * focus casters if within the immediate attack range of the hero, otherwise focus the best
 * target within attack range"*. All OURS.
 *
 * `MELEE_REACH` is "immediate attack range": hull to hull, the hero's own `range` and this much
 * more — a step, not a walk. Three answers, in order:
 *
 *  1. The GROUP's focus, when it is already in reach — the whole army on one body is still the
 *     best kill, and that is where a caster standing beside the hero comes from.
 *  2. The best body in reach off `reachValue` — ranged, then melee, a hero by how hurt it is.
 *     What it is already swinging at is KEPT unless the best is clearly better
 *     (`MELEE_SWAP`), because every re-aim is a swing wound up again.
 *  3. Nothing in reach: the CHEAPEST walk — distance over worth, the same cost shape as
 *     `razeCost` — within `look`, with a caster priced as the ranged body it is. That is the
 *     nearest thing worth hitting, never the Priest at the back of the line.
 *
 * Null when nothing is within `look`: the caller then leaves the hero to the ordinary rules
 * minus the group focus. Pure and exported so the rule is pinned (tools/tests/ai-plus-army-test.cjs).
 */
export const MELEE_REACH = 48;
const MELEE_SWAP = 1.35;

export function meleeHeroPick<T extends SimUnit>(
  u: SimUnit,
  foes: readonly T[],
  focus: T | null,
  ctx: AimCtx,
  look: number,
  canHit: (t: T) => boolean,
): T | null {
  const w = u.weapon;
  if (!w || w.ranged) return null;
  const gap = (t: T): number => Math.hypot(t.x - u.x, t.y - u.y) - u.radius - t.radius;
  const reach = w.range + MELEE_REACH;
  if (focus && focus.hp > 0 && gap(focus) <= reach && canHit(focus)) return focus;
  let best: T | null = null;
  let bestScore = 0;
  let held: T | null = null;
  let heldScore = 0;
  let walk: T | null = null;
  let walkCost = Infinity;
  for (const t of foes) {
    if (t.hp <= 0) continue;
    // A building that does not shoot back is not what a hero is for while anything else is here.
    if (t.building && !isTower(t)) continue;
    const g = gap(t);
    if (g > look) continue;
    if (!canHit(t)) continue;
    if (g <= reach) {
      const s = reachValue(t, ctx, true);
      if (s > bestScore) { bestScore = s; best = t; }
      if (t.id === u.targetId) { held = t; heldScore = s; }
    } else {
      // The anti-chase rule: a healthy hero out of reach is not walked to.
      if (t.isHero && !heroKillable(t)) continue;
      const c = Math.max(reach, g) / reachValue(t, ctx, false);
      if (c < walkCost) { walkCost = c; walk = t; }
    }
  }
  if (held && best && heldScore * MELEE_SWAP >= bestScore) return held;
  return best ?? walk;
}

export function finishPick<T extends FinishUnit>(
  u: FinishUnit,
  foes: readonly T[],
  owed: ReadonlyMap<number, number>,
  canHit: (t: T) => boolean,
): T | null {
  const w = u.weapon;
  if (!w?.ranged) return null;
  let best: T | null = null;
  for (const t of foes) {
    if (t.hp <= 0 || t.hp / Math.max(1, t.maxHp) > FINISH_HP) continue;
    if (Math.hypot(t.x - u.x, t.y - u.y) - u.radius - t.radius > w.range + FINISH_REACH) continue;
    if ((owed.get(t.id) ?? 0) >= t.hp) continue; // already dead on the blows in flight
    if (best && (t.hp > best.hp || (t.hp === best.hp && Math.hypot(t.x - u.x, t.y - u.y) >= Math.hypot(best.x - u.x, best.y - u.y)))) continue;
    if (!canHit(t)) continue;
    best = t;
  }
  return best;
}

/**
 * THE WOUNDED WALK OUT OF THE FIGHT — how far back, how long for, and how long before the same
 * unit may do it again (`PlusProfile.pullOutHp` is the bar that starts it, and 0 on Easy).
 *
 * This is micro at the level of ONE unit and it is a different decision from `retreatHp`, which
 * is the whole army leaving: a wave that is winning still has a Grunt on its last quarter, and
 * that Grunt is one blow from being 200 gold and 2 food spent on nothing. A player pulls it
 * behind the line, lets the fight go on without it, and puts it back in.
 *
 * The distance is the developer's own ("around 800-1000 out of the fight"), measured from the
 * ARMY's anchor rather than from the unit — see `pullBackSpot`, and note that "out of the
 * fight" and "behind the owner's army" are the same point only when it is measured from there.
 * A ranged soldier's acquisition is 500 and a caster's cast range 700-800, so 900 is out of
 * everything that was about to land on it.
 *
 * `PULL_BACK_AGAIN` is the whole of "it must not go back and forth", and it is why this is a
 * per-unit clock rather than a test on hit points: a unit released at 24 % health wants to be
 * pulled again on the very next pass, and a rule with no memory is a unit that walks in and out
 * of the line for the rest of the battle instead of fighting in it. Measured from when the pull
 * STARTED, so the cooldown is the whole cycle rather than an extra wait bolted onto the hold.
 */
const PULL_BACK_DIST = 900;

/** One ranged soldier's step between shots (`stutterPass`). `order` is what it goes back to. */
interface Stutter {
  readonly targetId: number;
  readonly order: { kind: "attack"; targetId: number } | { kind: "attackmove"; x: number; y: number };
}
/**
 * STUTTER-STEP, all OURS (nothing in the install describes the micro, and it is Insane's alone).
 *
 * `STUTTER_MIN` — the cooldown that must be LEFT for a step to be worth taking: the unit has to
 * walk, then turn back to face its target before it can swing (the sim's `facesTarget` gate),
 * so a step squeezed into less than this costs the next shot instead of saving anything.
 * `STUTTER_LEAD` — how long before the weapon is ready the attack is re-issued, which is the
 * turn back. `STUTTER_KITE_GAP` — how close (hull to hull) a MELEE unit that is attacking this
 * one has to be before the step goes AWAY from it. `STUTTER_STEP_MAX` caps one step, so a long
 * cooldown (a Mortar Team's 3.5 s) is not a unit walking half a screen out of the fight.
 */
const STUTTER_MIN = 0.5;
const STUTTER_LEAD = 0.25;
const STUTTER_KITE_GAP = 160;
const STUTTER_STEP_MAX = 200;
const STUTTER_STEP_MIN = 40;

type StutterUnit = Pick<SimUnit, "x" | "y" | "radius" | "speed" | "swingLeft" | "cooldownLeft" | "id" | "targetId" | "moving"> & {
  readonly weapon: { readonly ranged: boolean; readonly range: number } | null;
};

/**
 * Where a ranged unit that has just fired should step while its weapon cools, or null for "stay
 * and shoot" (`stutterPass`). Pure, so the two steps and their gates are testable on their own.
 */
export function stutterAim(u: StutterUnit, t: StutterUnit): { x: number; y: number } | null {
  const w = u.weapon;
  if (!w?.ranged || u.swingLeft >= 0 || u.cooldownLeft < STUTTER_MIN || u.speed <= 0) return null;
  const dx = t.x - u.x;
  const dy = t.y - u.y;
  const d = Math.hypot(dx, dy) || 1;
  const gap = d - u.radius - t.radius;
  let step = Math.min(STUTTER_STEP_MAX, u.speed * (u.cooldownLeft - STUTTER_LEAD));
  let dir: number;
  if (t.weapon && !t.weapon.ranged && t.targetId === u.id && gap < STUTTER_KITE_GAP) {
    dir = -1; // the kite: out from under the melee unit that is hitting it
  } else if (t.moving && gap > w.range * 0.6) {
    dir = 1; // after a target backing off — but never closer than half the range
    step = Math.min(step, gap - w.range * 0.5);
  } else return null;
  if (step < STUTTER_STEP_MIN) return null;
  return { x: u.x + (dx / d) * step * dir, y: u.y + (dy / d) * step * dir };
}
const PULL_BACK_HOLD = 10;
const PULL_BACK_AGAIN = 45;
/** …and how close to the spot counts as arrived, so a unit that has got there is not re-ordered
 *  to it every pass. Wider than `RALLY_SLACK` for the same reason `GATHER_RADIUS` is: this is a
 *  question about roughly where a unit ended up, not about a pixel. */
const PULL_BACK_ARRIVE = 200;

/**
 * A unit under `PlusProfile.sendHomeHp` goes HOME instead of behind the line — and these
 * are that trip's clocks. All OURS.
 *
 * `SEND_HOME_NEAR` is how close to the hall counts as already home (a unit defending its own base
 * is not sent to the spot it is standing on). `SEND_HOME_REST` is how long it stands there AFTER
 * the walk before it may rejoin, unless it heals past `PlusProfile.rejoinHp` first: a Grunt's own 0.25 hit
 * points a second is slow, so the trip is bounded rather than left to the bar, or a night elf
 * soldier by day (no regeneration at all) would sit in the base for the rest of the match. The
 * walk itself is priced off the unit's own speed, so a Knight and a Ghoul both arrive with the
 * same rest in hand.
 */
const SEND_HOME_NEAR = 1200;
const SEND_HOME_REST = 45;

/**
 * …and the same two clocks for a HERO walked out of a CREEP CAMP, which is a different
 * withdrawal (`pullBar`).
 *
 * Ours, like the rest of this block. A soldier's ten seconds is a step out of range while the
 * fight goes on winning without it; the hero is the unit the creep run EXISTS for, and the
 * whole reason it is standing behind the line is that the alternative used to be spending a
 * Scroll of Town Portal on a camp. Twice as long out, so the walk back is not into the same
 * blows it left.
 *
 * The see-saw guard is deliberately the SAME number rather than `PULL_BACK_AGAIN`'s
 * three-quarters of a minute: a hero that rejoins a camp still under `HERO_KILL_HP` has to be
 * able to step straight back out, and a forty-five-second lockout is the hero dying in the
 * camp holding an unusable scroll — the exact failure this pass replaced. It is not a see-saw,
 * because coming back at all is what the hold is measuring: the fight it walks into is either
 * over by then or one `fightLost` pass away from a walk home.
 */
const HERO_PULL_HOLD = 20;

/**
 * How long a hero that WIND WALKED out of a fight stays out of it (`escapePass`).
 *
 * Much longer than `PULL_BACK_HOLD`, because the two are different withdrawals: a pull-back is a
 * step behind the line taken while the fight goes on winning without that soldier, and this is
 * the hero leaving the fight altogether — the whole walk home, which is what `[AOwk]`'s own
 * `Dur1` is sized for and what its Movement Speed Increase (DataB) makes survivable. Set inside
 * the shortest rank of that duration, so the hero is still invisible when it arrives rather than
 * being dropped back into the army's orders halfway there.
 */
const WINDWALK_OUT = 18;

/**
 * WHERE a unit pulled out of a fight goes: `PULL_BACK_DIST` behind the army, away from what is
 * hitting it.
 *
 * Measured from the ARMY's own anchor (its captain, or its centre of mass) rather than from the
 * unit's feet, which is what makes it "behind the owner's army" rather than merely "away from
 * the enemy": a soldier that had run out in front walks all the way back past the line, and one
 * that was already at the back does not walk twice as far as it needed to. It falls back to the
 * unit's own position when there is no army left to stand behind, and to the anchor itself when
 * the two points coincide and there is no direction to be had.
 *
 * Pure and exported for the same reason `safeLeg` and `pushStalled` are — the thing that
 * actually matters about it (that the spot is on the FAR side of the army from the enemy, and
 * that it is a screen away rather than a step) is then pinned by a test rather than by reading
 * it (tools/tests/ai-plus-army-test.cjs).
 */
export function pullBackSpot(
  at: { x: number; y: number },
  foe: { x: number; y: number },
  anchor: { x: number; y: number } | null,
): { x: number; y: number } {
  const from = anchor ?? at;
  let dx = from.x - foe.x;
  let dy = from.y - foe.y;
  let len = Math.hypot(dx, dy);
  if (len < 1) {
    // The anchor is standing on the enemy — back away along the unit's own line instead.
    dx = at.x - foe.x;
    dy = at.y - foe.y;
    len = Math.hypot(dx, dy);
  }
  if (len < 1) return { x: from.x, y: from.y };
  return { x: from.x + (dx / len) * PULL_BACK_DIST, y: from.y + (dy / len) * PULL_BACK_DIST };
}

/** One unit's pull-back clock: when it may come back, and when it may be pulled again. */
export interface PullBack {
  readonly x: number;
  readonly y: number;
  /** `clock` at which it rejoins the army. */
  readonly until: number;
  /** …and the earliest `clock` at which it may be pulled out a SECOND time. */
  readonly next: number;
  /** A melee soldier sent all the way HOME rather than behind the line (`sendHomeHp`) — held
   *  out until it has healed or `until` runs out, and never re-ordered off a well it is drinking at. */
  readonly home?: boolean;
  /** A unit walked away from its own side because it wears a CREEP's Lightning Shield
   *  (`shieldPass`) — held out until the shield is gone, and left to that pass alone. */
  readonly shield?: boolean;
}

/** Is this unit currently OUT of the line? The one question `commit` and `squadFood` ask, so
 *  that a withdrawn unit is neither ordered into the fight nor counted as part of the wave. */
export const pulledOut = (entry: PullBack | undefined, clock: number): boolean =>
  !!entry && clock < entry.until;

/**
 * Should this unit be walked out of the fight NOW?
 *
 * Four clauses and every one of them is load-bearing: the difficulty does this at all
 * (`threshold` — 0 on Easy), the unit is actually hurt, it is not already out, and its own
 * cooldown has expired. The last is the see-saw guard (`PULL_BACK_AGAIN`): without it a unit
 * released at a hair under the bar is pulled again on the very next pass and spends the battle
 * walking rather than fighting.
 *
 * Pure and exported so both directions are pinned by a test — and the FALSE one matters most,
 * exactly as it does for `pushStalled`: an over-eager rule is an army that never fights.
 */
export function pullDue(
  entry: PullBack | undefined,
  hpFraction: number,
  threshold: number,
  clock: number,
): boolean {
  if (threshold <= 0) return false;
  if (hpFraction >= threshold) return false;
  if (!entry) return true;
  return clock >= entry.until && clock >= entry.next;
}

/**
 * The stall watchdog itself, as arithmetic — see `PUSH_STUCK_AFTER` for what it is for.
 *
 * `w` is the wave's own memory of where it last made progress and when; it is written through,
 * so one call per army pass IS the watchdog. Pure and exported for the reason `safeLeg` is: both
 * directions have to be pinned by a test rather than by reading it, and the FALSE one matters
 * most — a wave written off while it is merely walking is an army that never arrives anywhere
 * (tools/tests/ai-plus-army-test.cjs).
 */
export function pushStalled(
  w: { gap: number; since: number },
  at: { x: number; y: number },
  goal: { x: number; y: number },
  clock: number,
  fighting: boolean,
): boolean {
  // A group in a fight is not stuck. Forgetting the reading is what makes the clock start
  // again from where the fight ENDS rather than from where it began.
  if (fighting) {
    w.gap = -1;
    return false;
  }
  const gap = Math.hypot(at.x - goal.x, at.y - goal.y);
  // The BEST gap so far, so a party that is pushed back and comes on again is not credited
  // with the same ground twice — and one that merely wanders is credited with none of it.
  if (w.gap < 0 || gap <= w.gap - PUSH_PROGRESS) {
    w.gap = gap;
    w.since = clock;
    return false;
  }
  return clock - w.since >= PUSH_STUCK_AFTER;
}

/**
 * IS THIS UNIT A PICTURE OF THE ARMY RATHER THAN PART OF IT?
 *
 * An illusion — a Blademaster's Mirror Image, or a double off a Wand of Illusion — is a body
 * that walks, is swung at and deals NO DAMAGE AT ALL (docs/illusions.md). It belongs in the
 * squad, because it has to be given orders like anything else; it belongs in none of the
 * arithmetic the squad is judged by, and every one of those readings is wrong in a way that
 * matters:
 *
 *  · **power** (`creepForce`, `oppositionHealthy`) — priced off `dps × hp`, and a copy's damage
 *    per second is zero however its weapon reads on the sheet. Counting it walks the party into
 *    a camp on strength it has not got, which is the very thing plus/power.ts was written for.
 *  · **health** (`creepForce`, `readiness`) — copies arrive at FULL hit points and are meant to
 *    die. Left in, the vanguard popping IS the army "breaking", and `fightLost` marches the
 *    party home from a camp it has not started fighting yet.
 *  · **food** (`squadFood`, `gathered`, `armyFood`) — a double occupies no food and lasts sixty
 *    seconds. Left in, a wave believes it is big enough to attack because of bodies that are
 *    about to vanish, and the production ceiling stops training the real ones.
 *  · **the line** (`squadCentre`, `pullPass`) — the copies are deliberately out in front, so
 *    they must not drag the army's anchor forward, and one on its last quarter is doing exactly
 *    what it is for and must not be walked out of the fight.
 */
function isCopy(u: SimUnit): boolean {
  return u.isIllusion;
}

/** The army as a shape rather than as a point — see `ComputerPlusAi.armyFrame`. */
export interface ArmyFrame {
  readonly spots: ReadonlyArray<{ x: number; y: number }>;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Is that point within `CONTACT_LOOK` of ANY body in the wave? The box first, because this is
 *  asked of every unit in the world on every army pass and nearly all of them fail it. Pure and
 *  exported for the same reason `marching` is: the two rules it serves — the march stops, and
 *  the wave re-aims — have to agree, and a test is what says they do. */
export function inContact(frame: ArmyFrame, x: number, y: number): boolean {
  if (x < frame.minX || x > frame.maxX || y < frame.minY || y > frame.maxY) return false;
  for (const p of frame.spots) {
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy <= CONTACT_LOOK * CONTACT_LOOK) return true;
  }
  return false;
}

/** Is this camp one the party gave up on recently (`CAMP_SHUN`)? Pure and exported for the same
 *  reason `pushStalled` is — an over-eager shun list is an AI that stops creeping.
 *
 *  `match` is how near a point has to be to BE the thing that was written off, and it is the
 *  caller's because the two lists it serves are drawn at two different scales: a camp is a
 *  centroid off a fixed table and `SHUN_MATCH` is arithmetic slack, while a written-off
 *  ASSAULT (`Brain.avoid`) is a whole base — see `GOAL_MATCH`. */
export function isShunned(
  list: ReadonlyArray<{ x: number; y: number; until: number }>,
  camp: { x: number; y: number },
  clock: number,
  match = SHUN_MATCH,
): boolean {
  return list.some((s) => s.until > clock && Math.hypot(camp.x - s.x, camp.y - s.y) <= match);
}

/**
 * When a FIGHT is broken off — see `ComputerPlusAi.fightLost`, which explains why these are so
 * much lower than the bars a creep run is STARTED at (plus/power.ts): that one asks "is this
 * party good enough to begin", and a party is always weaker once it has, so re-asking it
 * mid-fight would abort every run on the first scratch.
 *
 * All three are ours and all three are the developer's own numbers: leave when the group is
 * under 40 % of its hit points, or when the captain is under 20 % and what it is fighting is
 * still more than half up. They apply to a creep camp and to an opponent's army alike — only
 * the way "still more than half up" is MEASURED differs (`oppositionHealthy`).
 */
const ABORT_GROUP_HP = 0.4;
const ABORT_HERO_HP = 0.2;
const CAMP_STILL_UP = 0.5;

/** How often the ally list is rebuilt. An alliance changes about as often as a player leaves,
 *  and the answer costs a walk of the whole unit table — see `alliesOf`. */
const ALLY_REFRESH = 5;

/** The FINAL FIGHT (`noteMinedOut`): never before ten minutes, a wave every `FINAL_REGROUP`
 *  seconds once the last one is over (time to gather what came back, not to buy anything), and
 *  conceded once what is left is under `FINAL_LOST_SHARE` of what was brought (`finalLost`).
 *  OURS — nothing in the install describes an AI that runs out of gold. */
const FINAL_NOT_BEFORE = 600;
const FINAL_REGROUP = 15;
const FINAL_LOST_SHARE = 0.2;

/**
 * The Orc Burrow's own cargo-hold ability — `Abun` Load, off its `abilList`.
 *
 * What tells a burrow from the other worker-only hold in the game, the Entangled Gold Mine's
 * `Aenc`. See `burrowPass`, which is the one place it matters and the one place it cost a bug.
 */
const BURROW_HOLD = "Abun";

/** The `buffType` category a town hall carries — UI\UnitEditorData.txt's pickFlags, the first
 *  of the four, and the same one `SimWorld.nearestHall` ranks a Town Portal's destination by. */
const HALL_CATEGORY = "townhall";

/** The Moon Well / Obsidian Statue battery (`Ambt`, "Mana Battery"), and the statue's own two
 *  autocasts — `Arpl` Essence of Blight (life) and `Arpm` Spirit Touch (mana), straight off
 *  `uobs`'s UnitAbilities row. See `wellPass` and `statuePass`. */
const REPLENISH_CODE = "Ambt";
const STATUE_LIFE = "Arpl";
const STATUE_MANA = "Arpm";

/**
 * THE RECALL — a Scroll of Town Portal spent to DEFEND the base (`recallPass`).
 *
 * The developer's own rule and the developer's own number: when one of our towns is under
 * attack and the army's hero is "very far away (more than 2200 units away)", the hero reads the
 * scroll home instead of walking, and the army is kept CLOSE to it first, so that every unit —
 * or as many as can be got there — is standing in the circle when the channel ends. The scroll
 * takes "the surviving units" at the END of its wait (SimWorld `resolveTeleport`), inside its
 * own `Area1` (1100) of the hero, so the gather is a question about where each soldier WILL be
 * in `Cast1` (5 s) of walking at the hero, not where it is now.
 *
 * Everything below `RECALL_FAR` is OURS and says so:
 *  · `RECALL_FAR` — the developer's 2200, measured from the hero to the invader.
 *  · `RECALL_INNER` — how deep inside the scroll's circle a unit must be predicted to finish, so
 *    a soldier that arrives on the rim a frame late is not the one left behind.
 *  · `RECALL_PACE` — the share of its speed a unit is credited with while it walks in: a column
 *    closing on one point jams, and a path round a tree is longer than the straight line.
 *  · `RECALL_PATIENCE` — after this long gathering, the scroll is read once `RECALL_QUORUM` of
 *    the soldiers will make it; `RECALL_DEADLINE` reads it regardless. The base is burning while
 *    the army gathers, and the channel is itself five more seconds of gathering.
 *  · `RECALL_RETRY` — how long after a recall (read, refused, or abandoned) before another is
 *    considered, so a refused press is not re-tried every army pass.
 */
const RECALL_FAR = 2200;
const RECALL_INNER = 0.8;
const RECALL_PACE = 0.75;
const RECALL_PATIENCE = 4;
const RECALL_QUORUM = 0.8;
const RECALL_DEADLINE = 9;
const RECALL_RETRY = 20;

export type Mode = "massing" | "attacking" | "retreating" | "defending";

interface Brain {
  readonly ai: AiPlayer;
  readonly profile: PlusProfile;
  readonly table: PlusRaceTable;
  /** The build it rolled at seat time and plays for the whole match (plus/races.ts). */
  readonly strategy: PlusStrategy;
  readonly caster: PlusCaster;
  /** What it buys and what it drinks (plus/items.ts). Separate from the caster because an item
   *  ability is NOT in `SimUnit.abilities` — it hangs off the inventory slot and dispatches
   *  through `useItem` — so the caster's ability walk cannot see one (docs/items.md). */
  readonly items: PlusItems;
  /** What it has seen of the enemy army, and the read taken off it — the input to countering
   *  (plus/counter.ts). Refreshed on the army pass, since that is when it is looking anyway. */
  readonly memory: EnemyMemory;
  enemy: EnemyRead;
  /** Seconds since this computer was seated. */
  clock: number;
  /** Can this player's ordinary worker chop? Null until one has been looked at — a property of
   *  the unit data, so it is answered once and held (`ComputerPlusAi.workerChops`). */
  chops: boolean | null;
  buildIn: number;
  armyIn: number;
  castIn: number;
  mannersIn: number;
  /** Movement orders a pass decided but this step could not afford — see `issue`. */
  orderQueue: Command[];
  /** Movement orders already sent this step, against ORDERS_PER_STEP. */
  ordersThisStep: number;
  /** The whole army. Computer+ fields ONE group and fights with all of it, which is what a
   *  player does — there is no muster list to satisfy, unlike the classic captain. */
  readonly squad: Set<number>;
  /** Everyone the ECONOMY may not re-task: the army, plus the scout. Handed to
   *  `AiPlayer.captainHeld` once and mutated in place, so `applyHarvest` sees a live view. */
  readonly held: Set<number>;
  /** The LUMBERJACKS this player rang the town bell on — the peons `burrowPass` put into an Orc
   *  Burrow, remembered so that the stand down can check they actually went back to the trees.
   *  See `burrowPass` for why the sim's own memory is not always enough. */
  readonly burrowCrew: Set<number>;
  /** The worker sent to go and look, and how far round its tour it is. ONE of them, ever:
   *  `scoutDone` latches when the tour ends, when it runs out of time, and — this is the whole
   *  rule — the moment the scout dies, because a player who loses a scout sends their workers
   *  back to work rather than feeding a second one to the same creeps. */
  scoutId: number;
  scoutLeg: number;
  scoutGoal: { x: number; y: number } | null;
  scoutDone: boolean;
  /** Where the scout was when it was last seen to have MOVED, and how long it has been standing
   *  there since. The watchdog on a tour that only ever advanced on arrival — see `scoutPass`. */
  scoutWas: { x: number; y: number } | null;
  scoutStill: number;
  /** `b.clock` when the scout set out — the tour's own deadline (`SCOUT_TOUR`). */
  scoutSince: number;
  /** What the scout's health was last pass. A drop means somebody is shooting at it, which
   *  ends the tour — see `scoutPass`. */
  scoutHp: number;
  /** The scout's own clock, which is NOT the army's — see `SCOUT_PERIOD`. */
  scoutIn: number;
  /** Is the tour over and the scout on its way HOME? The walk back is a leg like any other —
   *  arc'd round the creeps, re-aimed every pass, and the worker is not handed back to the
   *  economy until it arrives. See `headHome`. */
  scoutBack: boolean;
  /** `b.clock` when the walk home began — its own deadline (`SCOUT_HOME_BY`), measured from
   *  there rather than from the tour's start, because the tour can end at any point in it. */
  scoutBackAt: number;
  mode: Mode;
  /** When the wave first found itself short at the muster point (-1 = it is gathered). The
   *  deadline on `gathered`, without which one stuck soldier holds the army at home for ever. */
  gatherSince: number;
  /** The ROAM circuit — which free mine the army is massing at, and since when (`roamSpot`). */
  roamIdx: number;
  roamSince: number;
  /** …and the circuit itself, re-read every `ROAM_REREAD` seconds rather than every ask: it is a
   *  scan of every mine against every building, and `rally` is asked several times a pass. */
  roamSpots: { at: number; spots: Array<{ x: number; y: number }> } | null;
  /** WHAT this retreat is running from, which is what decides whether the hero spends its
   *  Scroll of Town Portal on it. Null while nothing is retreating. */
  retreatFrom: "creeps" | "player" | "stuck" | "heal" | null;
  /** When this retreat began — the deadline on it (`REGROUP_PATIENCE`). */
  retreatSince: number;
  /** The CLOSEST the group has been to its objective (-1 = no reading yet), and when. The
   *  watchdog on a wave that is going nowhere — see `PUSH_STUCK_AFTER` and `pushStalled`. */
  push: { gap: number; since: number };
  /** Camps this party gave up on, and when each may be offered again (`CAMP_SHUN`). */
  shunned: Array<{ x: number; y: number; until: number }>;
  /** …and the ASSAULTS it gave up on: a player's base or expansion the wave could not get to
   *  (`GOAL_SHUN`/`GOAL_MATCH`). Kept apart from `shunned` because the two are matched at
   *  different scales and offered again on different clocks, and because a camp is written off
   *  by the party that was standing in front of it while this is written off by a march that
   *  never arrived. `pickTarget` reads it, and its last rung is what the party does instead. */
  avoid: Array<{ x: number; y: number; until: number }>;
  /** Where the CAPTAIN was when it was last seen to have moved, and when — the last-resort
   *  freeze watchdog (`FREEZE_AFTER`), which unlike `push` is asked in every mode. */
  freeze: { was: { x: number; y: number } | null; since: number };
  /**
   * The wounded that have been walked OUT of the fight, by unit id — where each was sent, when
   * it rejoins, and when it may be pulled again (`pullBack`, `PULL_BACK_AGAIN`).
   *
   * Empty at every rung that does not do this (`PlusProfile.pullOutHp` is 0 on Easy), and
   * cleared outright whenever the whole army is going home or waiting at the rally point: a
   * general retreat and a rally both supersede one soldier's errand, and a stale entry would
   * hold that soldier out of the next wave.
   */
  readonly pulls: Map<number, PullBack>;
  /** Ranged soldiers mid STUTTER-STEP (`stutterPass`): unit → what to go back to when the
   *  weapon is ready — the target it was shooting, and the order it was on. */
  readonly stutters: Map<number, Stutter>;
  /** Ranged heroes `backlinePass` has just walked behind the line, and until when they are left
   *  alone there (brain clock). */
  readonly backline: Map<number, number>;
  /** Our units on the RECEIVING end of one of our own Blood Mages' Siphon Mana this step — held
   *  in place and refused the army's walks (`tetherPass`). */
  readonly tethered: Set<number>;
  /** …and the earliest `clock` at which `backlinePass` may step that hero back AGAIN, unless
   *  something is swinging at him (`BACKLINE_REST`). */
  readonly backlineNext: Map<number, number>;
  /**
   * The SECOND HERO's gold while the build order banks for it (plus/plan.ts `secondHeroHold`) —
   * 0 the rest of the time. The belt shops out of the bank minus this, because the shop is the
   * one buyer that never reads the build ladder: a hero who wandered to a shop while the plan was
   * holding 425 gold for the altar spent it on potions, and the hero row waited another lap.
   */
  readonly heroHold: { gold: number };
  /** Who is standing still WAITING for the rest of the army to catch up (`strayed` → "wait"),
   *  and WHEN each of them was stopped.
   *
   *  Held here rather than derived every pass because the rule has hysteresis: a unit is let go
   *  only once the body is inside `COHESION_RESUME`, and "am I already waiting" is the question
   *  that asks. The clock is the second half of the same answer — a hold that is not working
   *  has to end (`HOLD_PATIENCE`), and "how long has this one been standing here" is the only
   *  way to know. Cleared with `pulls`, and for the same reason. */
  readonly waiting: Map<number, number>;
  /** Is the army mustering IN THE FIELD — on its captain, with another camp in front of it —
   *  rather than at home? Written by `muster` on every massing pass, and read by the errands
   *  that only make sense at home (the shop, `itemCtx.mayShop`). */
  afield: boolean;
  target: { id: number; x: number; y: number } | null;
  reissueIn: number;
  /** This wave's GAP, rolled off the seat's own stream each time a wave ends (`rollWaveGap`) —
   *  `PlusProfile.waveGap` give or take `WAVE_GAP_SPREAD`. */
  waveGapNow: number;
  /** When the last wave came home — `waveGap` is measured from it. */
  lastWaveEnd: number;
  /** THIS seat's first-wave clock: the difficulty's `firstAttack` floor plus its own roll of
   *  `firstAttackSpread`. Every reading of "may the first wave leave yet" asks this, never the
   *  profile's number, or the seats go back to keeping one clock. */
  firstAttackAt: number;
  /** The army FELL BACK and has not been rebuilt since — the next wave waits for the whole of
   *  it (`PlusProfile.refill`, `refilled`). Set by `retreat` and by a wave wiped out to the
   *  last body; cleared by the next wave that leaves. */
  refill: boolean;
  /** Waves sent at a PLAYER so far (a creep run is not one) — what `siegeHeld` reads "the
   *  second wave" off. */
  assaults: number;
  /** When the wave first stood waiting for its siege unit (`siegeHeld`), -1 = not waiting. */
  siegeWaitFrom: number;
  /** When the wave first stood waiting for a Town Portal (`portalHeld`), -1 = not waiting. */
  portalWaitFrom: number;
  /** When this army last WON a fight against a player's army (`victoryPass`'s verdict), -1 =
   *  never. The next wave's gap is shortened off it (`PlusProfile.wonGap`). */
  lastWon: number;
  /** Creep runs set off on so far — what `PlusProfile.creepCamps` limits. */
  creepRuns: number;
  /** When the last creep run ENDED (`endWave` with `creeping` set), -1 = never — what
   *  `PlusProfile.creepRest` is measured from. */
  lastCreepEnd: number;
  /** When something hostile first appeared in one of our towns (-1 = nothing there). The
   *  difficulty's `defendDelay` is measured off this: an easy computer lets you kill four
   *  workers before it looks up. */
  threatSince: number;
  /** A Scroll of Town Portal being spent to come home and DEFEND (`recallPass`): the hero that
   *  reads it, when the gather began, and when it was read (-1 = still gathering). Null while
   *  no recall is under way. */
  recall: { heroId: number; since: number; readAt: number } | null;
  /** No new recall is considered before this `b.clock` — see `RECALL_RETRY`. */
  recallNext: number;
  /** When an enemy PLAYER's army first came into contact with the wave in the FIELD (-1 = it
   *  hasn't). The same `defendDelay` is measured off it, so a difficulty is as slow to notice an
   *  army in front of it as it is to notice one in its base — see `contactPass`. */
  contactSince: number;
  /**
   * A FIGHT WITH A PLAYER'S ARMY that is still being watched to see how it ENDS — see
   * `victoryPass`. `peak` is the most power the enemy has shown in contact with us during it and
   * `ours` the most WE had, `lastSeen` the last pass anything of theirs was there and (x, y)
   * where it was — the field the fight was fought on. Null while there is no such fight.
   */
  battle: {
    peak: number; ours: number; lastSeen: number; x: number; y: number;
    /** Every enemy HERO seen in contact during it, by sim id → the last clock it was seen
     *  alive there, and its owner. What "their heroes are dead" is read off — see
     *  `victoryPass`. */
    heroes: Map<number, { owner: number; seen: number }>;
    /** How many of those it has SEEN go down (a body dead on the field while it was still in
     *  our contact frame). */
    killed: Set<number>;
    /** Has this fight already been PRESSED (`pressOn`)? Once a fight — see there. */
    pressed: boolean;
    /** What winning it is to be spent on (`rollWin`) — rolled ONCE a fight, at the first sign
     *  of a win (the heroes down, or the verdict), so the two cannot disagree. Null until then. */
    plan: WinPlan | null;
  } | null;
  /**
   * PRESS THE ADVANTAGE: a won fight — or one whose enemy heroes have all gone down in front of
   * us — that rolled "attack" (`rollWin`) sends the army straight on at the loser's base rather
   * than home to wait out
   * `waveGap` (`pressOn`). `foe` is the seat it is aimed at and `until` the clock the window
   * closes on: a hero revives in under a minute, and a push that sets off after that is just the
   * next wave.
   */
  press: { foe: number; until: number } | null;
  /** The BASE objective a wave was walking at when an enemy army met it on the way and it
   *  turned to fight (`contactPass`) — gone back to once that fight is over (`objectiveDone`),
   *  instead of the wave ending on the empty field and walking home. */
  resume: { id: number; x: number; y: number } | null;
  /**
   * Every enemy EXPANSION structure this player has seen with its own eyes — a hall, a Haunted
   * Gold Mine or an Entangled Gold Mine standing away from every start location — by sim id.
   * A building does not walk, so a remembered one is where the game's own fog still DRAWS it,
   * and forgetting it the moment the scout turned round is what made `enemyExpansion` (which
   * asks for one under our eyes NOW) all but never answer. Dropped when we look at the spot and
   * it is gone. See `noteHalls`.
   */
  halls: Map<number, { x: number; y: number; owner: number }>;
  /** When each gold mine was last under our eyes (mine id → clock) — what an expansion sweep
   *  skips, since a mine we looked at a minute ago has nothing new to say. */
  minesSeen: Map<number, number>;
  /** The legs of the EXPANSION SWEEP the scout is walking (null = it is on the opening tour, or
   *  not out), and when the next one may set off. See `sweepPass`. */
  sweep: Array<{ x: number; y: number }> | null;
  sweepAt: number;
  /** When this player last WON a fight against a player's army AND rolled to spend it on an
   *  expansion (-1 = never) — see `rollWin`/`expandOnWin`. The expansion row reads it
   *  (plus/plan.ts `expand`): the clock is lifted and the row moves up the ladder. */
  wonAt: number;
  /** The march's own freeze watchdog, and the clock that switches the safety net off when it
   *  fires — see `MARCH_DIRECT`. */
  leg: { was: { x: number; y: number } | null; since: number };
  legOffUntil: number;
  greeted: boolean;
  /** WHEN this seat says its "glhf" — drawn once, off its own stream, inside the window
   *  `GREET_AT`…`GREET_AT + GREET_SPREAD` (plus/chatter.ts). A moment rather than a slot beat,
   *  so the lobby's greetings arrive in a different order and at different gaps each match. */
  greetAt: number;
  /** When the position first looked unwinnable (-1 = it doesn't). */
  hopelessSince: number;

  // --- the team game (plus/teamchat.ts). All of it is inert in a 1v1: `allies` is empty and
  // every branch below reads it first.
  /** Who this computer is co-allied with, as of `alliesAt`. Refreshed on a slow clock of its
   *  own because an alliance changes about as often as a player leaves, and the answer costs a
   *  walk of the whole unit table. */
  allies: number[];
  alliesAt: number;
  /** …and every seat that has EVER been in `allies` — the team as it started, which is what
   *  `teamCollapsed` counts the departed against. It only ever grows: an ally who leaves stops
   *  being in `allies` (that is how leaving is seen at all — their units go to Neutral Passive)
   *  and must not quietly leave the denominator with them. */
  team: number[];
  /** Has it told its allies what it is building yet (`openerLine`)? Once a match, near the top
   *  of it — and only ever reached with an audience, since `teamPass` returns on an empty
   *  `allies` before anything here runs. */
  opened: boolean;
  /** The unit at the top of the production mix as last ANNOUNCED, so a change is a change
   *  rather than a re-statement. "" until it has said anything at all — and the opener SEEDS
   *  it, so the first thing `mixTalk` reports is a change from the build rather than the build
   *  said twice. */
  said: string;
  /** When it last said anything to its allies (TALK_GAP), last asked for help (HELP_CALL_GAP),
   *  and last answered somebody else's call (HELP_ANSWER_GAP). */
  spokeAt: number;
  askedAt: number;
  answeredAt: number;
  /** An ally's call for help that has not been acted on yet (-1 = none).
   *
   *  Taken in by `heard` and acted on by the manners pass, never inside `heard` itself: that is
   *  called from the middle of chat delivery, and answering there would re-enter `deliverChat`
   *  from inside its own routing. */
  called: number;
  /** When that call may be ANSWERED. One "help" reaches every allied computer on the same
   *  frame; `HELP_ANSWER_STAGGER` gives each of them its own turn to speak and to decide. */
  answerAt: number;
  /** The PLAYER this wave's attack was announced for (-1 = nothing announced yet), and when it
   *  was said. Both so a wave that re-aims at the same base mid-push does not say it twice —
   *  see `attackTalk` and `ATTACK_TELL_GAP`. */
  attackSaid: number;
  attackSaidAt: number;
  /** An ally's ATTACK announcement that has not been acted on yet (null = none): who said it,
   *  and which player they named. Parked by `heard` and answered by the manners pass, for the
   *  same reason `called` is — see `Brain.called`. */
  joinCall: { from: number; foe: number; ask: boolean } | null;
  /** …and when this computer's turn to answer it comes (`JOIN_STAGGER`). `ask` is a RALLY
   *  ("attack!", "lets hit the undead") rather than an announcement, and `foe` is -1 when the
   *  rally named nobody — see `answerAttack`. */
  joinAt: number;
  /** When this computer last answered a rally (`RALLY_ANSWER_GAP`). */
  rallyAnsweredAt: number;
  /** The player this computer said it was coming with (-1 = none), and the clock that promise
   *  runs out on. */
  joining: number;
  joinUntil: number;
  /** The opponent an ally last said it was attacking (-1 = none), and when — what `teamFocus`
   *  steers our own next wave at for `TEAM_FOCUS` seconds. */
  allyFoe: number;
  allyFoeAt: number;
  /** An ally that answered OUR announcement with "im coming with you" (null = none): who, when
   *  it said so, and when this wave began waiting for it at the staging point (-1 = not yet).
   *  See `awaitEscort`. */
  escort: { ally: number; at: number; holdSince: number } | null;
  /** The heal trip's roll for the hero's CURRENT spell under `HEAL_TRIP_HP`: -1 not rolled, 0
   *  it stays, 1 it goes home. Re-armed only once the captain is back above the line, so one
   *  wound is one decision — see `healTrip`. */
  healRoll: number;
  /** A "follow me" not yet answered (-1 = none): who asked, and when this computer's turn to
   *  answer comes (`HELP_ANSWER_STAGGER`). Parked by `heard` like `called`. */
  followCall: number;
  followAt: number;
  /** The player whose army this one is walking WITH (-1 = none), and when that runs out
   *  (`FOLLOW_TIMEOUT`). See `answerFollow` / `followWave`. */
  following: number;
  followUntil: number;
  /** The ally this relief wave is for (-1 = none), and the clock it gives up on. */
  helping: number;
  helpUntil: number;
  /** When this rescue set off (`HELP_GRACE` is measured from it) and when the ally last looked
   *  to be in danger — the two clocks that let a rescue be CALLED OFF. See `helpWave`. */
  helpSince: number;
  helpDangerAt: number;
  /** What the wave was doing when the call came, so a cancelled rescue can go back to it rather
   *  than standing in the middle of the map wondering. Null when there was nothing to go back
   *  to (it was at home). */
  helpResume: { mode: Mode; target: { id: number; x: number; y: number } | null; creeping: boolean } | null;
  /** A Scroll of Town Portal being spent to REACH that ally (`helpPortalPass`) — the recall's
   *  twin, aimed at somebody else's town: the hero that reads it, when the gather began, when it
   *  was read (-1 = still gathering), and the point it is aimed at, which the scroll resolves to
   *  the friendly hall nearest it. Null while the rescue is walking, or has landed. */
  helpPortal: { heroId: number; since: number; readAt: number; x: number; y: number } | null;
  /** When it said gg (-1 = it hasn't). It leaves LEAVE_AFTER seconds later. */
  /** Is the wave in the field a CREEPING party rather than an attack? The two end on
   *  different terms — a creep run is over the moment the captain is gone (see `attacking`). */
  creeping: boolean;
  /** …and the combined LEVEL of the camp it is on, which is what plus/power.ts prices the party
   *  against — both to set off and, every pass after that, to decide it is still winning. */
  creepLevel: number;
  /** Until when the BODY holds while its illusions walk into the camp ahead of it — 0 when
   *  there is no vanguard out. See `VANGUARD_LEAD` and `vanguardPass`. */
  vanguardUntil: number;
  /** …and whether this run has already had its one attempt at throwing one. Without it a hero
   *  standing outside a camp with no wand asks the belt the same question every army pass, and
   *  one WITH a wand pops a fresh double every few seconds instead of a vanguard. */
  vanguardDone: boolean;
  /** A Mercenary Camp whose guards this party has just killed, and until when it may still hire
   *  there (`mercPass`); and every camp already rolled for, so each is rolled ONCE a match. */
  merc: { shopId: number; count: number; until: number } | null;
  mercRolled: Set<number>;
  /** On an ALTERED MELEE map: the mercenary a worker has been sent to hire (`mercSupplyPass`),
   *  renewed every pass until it lands, and the clock of the next look at the shelf. */
  mercHire: { shopId: number; unitId: string; until: number } | null;
  mercNext: number;
  /** Has this player reached its POWER SPIKE (`spikeHeld`)? Latched. */
  spikeMet: boolean;
  /** When the map was found MINED OUT and the FINAL FIGHT began (`noteMinedOut`), -1 before.
   *  Latched: a mined-out map does not grow a mine back. */
  finalSince: number;
  /** How the final fight has gone, from its first contact on (`victoryPass`): the most power
   *  this army brought to it, and the opposition's at the LAST contact — what was left of theirs
   *  when the fighting stopped, as our own eyes last saw it. null until the armies meet. What
   *  `finalLost` reads. */
  finalFought: { ours: number; theirs: number } | null;
  /** The objective the TANK-ORDER hold is timed against, and since when (`tankHold`). */
  tankHoldAt: { x: number; y: number; since: number } | null;
  /** The one opponent of a 1v1, -1 in any other game, and undefined until first asked — the
   *  seat the two 1v1 concession terms compare against (`duelFoe`). */
  duelFoe: number | undefined;
  /** Each duellist's FIRST hero, by TYPE (a revived hero is a new sim id, and a melee player
   *  cannot own two of one type): ours and the 1v1 opponent's, noted once each on the manners
   *  pass (`noteFirstHeroes`). What `DESPAIR.firstHeroBehind` compares. */
  firstHero: Map<number, string>;
  concededAt: number;
  gone: boolean;
}

/**
 * Movement orders one computer may SEND in one sim step. Everything else about a pass is
 * arithmetic; a movement order is a path search — `issueAttackMove`/`issueMove` call `pathTo`,
 * a floor search of up to 8,192 expansions — and a wave commit sends one per soldier. Fifty
 * soldiers re-aimed at a new objective was fifty searches in one step, which is the 200 ms
 * `aiAttackPass` in the 2026-09-07 Feralas logs, and the last thing left in their tail after
 * the pathfinder's own floods were gone. So the pass DECIDES in one step and the orders go out
 * this many a step (`issue`, drained in `tick`): a wave sets off as a ripple over a few steps
 * — a tenth of a second for fifty — which is Warcraft III's own "stand and stare" under load
 * in miniature (docs/REFERENCES.md), and no step pays more for a computer's orders than it
 * pays for one plan and one slice of a detour. Ours; six is REPATH_BUDGET_PER_STEP's four
 * with a little room, and the recorder's `aiOrderDrain` gauge is what it is judged by.
 */
const ORDERS_PER_STEP = 6;

/**
 * The CHANNELLED ULTIMATES the army's orders must never break — Starfall (`AEsf`), Tranquility
 * (`AEtq`), Big Bad Voodoo (`AOvd`), and for the same reason the other three ultimates that are
 * channels: Death and Decay (`AUdd`), Earthquake (`AOeq`) and Stampede (`ANst`). Every one of
 * them is a CHANNEL in the sim (world.ts `CHANNELED`): the next order the caster takes ends it,
 * and a stop, a move or an attack-move is an order.
 *
 * Reported: the Priestess, the Keeper and the Shadow Hunter cancelling their own ultimates "to
 * do things such as attack, move etc." The caster already leaves a unit that is casting alone
 * (plus/casting.ts `canAct`) and so does the belt (`holdsChannel`), but the ARMY passes did not
 * — `commit` re-aims every soldier in the squad every `REISSUE_PERIOD`, the hero included, and
 * cohesion stops a hero that is out in front — so a 60-second ultimate lasted until the next
 * re-issue. A hero at level 6 spent its whole cooldown on four seconds of it.
 *
 * Only the ultimates, and not every channel: a Blizzard or a Drain is a short press the hero
 * can afford to give up to walk out of a lost fight, while an ultimate is a two- or three-minute
 * cooldown and, for Tranquility and Big Bad Voodoo, the very thing that is WINNING the fight.
 * A Scroll of Town Portal still breaks one — that press is the belt's (`portalTo`), and leaving
 * IS the decision there.
 */
const HELD_CHANNELS: ReadonlySet<string> = new Set(["AEsf", "AEtq", "AOvd", "AUdd", "AOeq", "ANst", "ANvc"]);

/**
 * …and the one NON-ultimate channel held the same way, with a way out: the Blood Mage's SIPHON
 * MANA (`AHdr`). Beside a Paladin it is what the pair is FOR (plus/casting.ts `siphonMana` — he
 * drains whoever has mana and pours it into the Paladin's Holy Light), and it is a channel like
 * the rest: the army's next re-issue, an attack-move to keep up with the column or a cohesion
 * stop broke it a second after it began. The developer: *"the AI of Blood Mage must not stop
 * channeling siphon mana to attack a unit or to simply follow its army. it should only
 * interrupt its casting by itself if blood mage needs to run away due to danger/low health"*.
 *
 * So it is held while he is healthy and the army is not running, and let go the moment either
 * changes (`SIPHON_LET_GO_HP`, the army's `retreating` mode): those are exactly the orders that
 * walk him out of danger — the pull-out at `pullOutHp`, the heal trip at 40 %, the retreat.
 */
const HELD_UNLESS_DANGER: ReadonlySet<string> = new Set(["AHdr"]);
/** …below this share of his life the Blood Mage's Siphon Mana is his to break. OURS: the heal
 *  trip's 40 % with a little room, so every order that walks a hurt hero home gets through. */
const SIPHON_LET_GO_HP = 0.5;

/** Every Computer+ player in the match. */
/** How coarse a spot target is for the match log's "did the aim change" (`PlusLogReading.targetKey`). Ours. */
const LOG_TARGET_GRID = 1500;

/** One Computer+ seat as the MATCH LOG reads it (src/game/matchLog.ts) — `ComputerPlusAi.logReport`. */
export interface PlusLogReading {
  player: number;
  /** The rolled build, and what it has grown into when that differs ("rifles>rifleknights"). */
  build: string;
  mode: Mode;
  /** In the FINAL FIGHT of a mined-out map (`PlusProfile.finalFight`). */
  final: boolean;
  creeping: boolean;
  retreat: string | null;
  /** What the wave is aimed at, in words ("P1 Town Hall", "camp at 1200,-3400"), or "". */
  target: string;
  /** …and as a KEY that only changes when the aim really does: the unit's id, or a spot
   *  rounded to `LOG_TARGET_GRID` — a fight drifts the army's aim a few hundred units every
   *  pass, and the log must not write a line for each. */
  targetKey: string;
  squadFood: number;
  /** What it has scouted of the enemy — the sample, the air it counts, the ranged. */
  enemy: string;
}

/** One Computer+ seat's concession state — `ComputerPlusAi.concedeReport`. */
export interface ConcedeReading {
  player: number;
  /** The weighed reading (`despair`), against `concedeAt`. */
  despair: number;
  concedeAt: number;
  /** The live `DESPAIR` terms that make up `despair`. */
  terms: Array<[keyof typeof DESPAIR, number]>;
  /** The `hopeless` clause that holds (1-5), or 0. */
  clause: number;
  hopeless: boolean;
  /** Half the team gone — the concession that skips the reading (`teamCollapsed`). */
  teamLost: boolean;
  clock: number;
  /** `CONCEDE_NOT_BEFORE`: nothing but `teamLost` is decided before it. */
  notBefore: number;
  /** Seconds the position has held hopeless (-1 = it doesn't), against `concedeAfter`. */
  dwell: number;
  concedeAfter: number;
  conceded: boolean;
  gone: boolean;
}

export class ComputerPlusAi {
  private readonly brains: Brain[] = [];
  /** Units a staff has sent home (`staffPass`), and the brain clock it happened at — held at a
   *  Moon Well to `STAFF_RECOVER_TO` rather than the ordinary `RECOVER_TO` (`recovering`). */
  private readonly sentHome = new Map<number, number>();
  /** …and the wells each of them has already been sent to and could not reach (`staffPass`). */
  private readonly sentHomeTried = new Map<number, Set<number>>();

  constructor(private readonly host: PlusHost) {}

  /** Seat one Computer+ slot. Same signature as `ScriptAi.add`, and called from the same place
   *  (`StartMeleeAI`, i.e. the map's own Melee Initialization) — the checkbox decides which of
   *  the two objects the seat lands in, and nothing else changes. */
  add(player: number, race: PlayableRace, difficulty: number, startX: number, startY: number, seed: number): void {
    const base = PLUS_RACES[race];
    if (!base) return;
    // THE EDITION'S TABLE. Every row in plus/races.ts was written against The Frozen Throne's
    // data; under Reign of Chaos the race has no fourth hero, no shop and a handful of units that
    // arrive a tier later, and a hero order that opens on a Blood Mage never produces a hero at
    // all. `tableForEdition` reads what the loaded tech tree (`Melee_V0\Units\*`) actually has.
    const tech = this.host.tech;
    const edition = isRoc()
      ? tableForEdition(base, {
        // "does this edition MAKE it" — see TechRegistry.produces (never `has`, which answers
        // a different question and loses the Moon Well).
        has: (id) => tech.produces(id),
        requires: (id) => tech.requirements(id).map((r) => r.tech),
        builds: (id) => tech.builds(id),
      })
      : base;
    // …and as this DIFFICULTY plays it (`UnitRow.insaneTier` — the night elf's early druids).
    const table = tableForDifficulty(edition, difficulty === MELEE_INSANE);
    // ONE BRAIN PER SEAT. `StartMeleeAI` is the map script's to call and nothing here can stop
    // it being called twice — a melee init that ran and a fallback that ran on top of it did
    // exactly that (see `MapViewerScene.startMelee`), and two brains on one seat is not a
    // slightly wrong AI: it is two of them fighting over the same units, the same build ladder
    // and the same chat, which is how it was noticed ("the AIs sent the greeting twice").
    if (this.brains.some((b) => b.ai.player === player)) return;
    const profile = plusProfile(difficulty);
    const ai = new AiPlayer(player, race, difficulty, this.host, startX, startY, seed);
    // No fog cheat at any difficulty — see the file header.
    ai.bypassFog = false;
    // …and it mends what it owns, at every difficulty. `SetPeonsRepair(true)` is unconditional
    // in `StandardAI` (common.ai 792), so this is one of the few places Computer+ has nothing to
    // improve on: a ladder player repairs, and a hall being chewed on is the whole reason.
    // Two workers is the ceiling, and the hall outranks everything — `AiPlayer.applyRepairs`.
    ai.peonsRepair = true;
    // WHICH BUILD this computer is playing, rolled once off its own stream and held for the
    // match. Two Computer+ players on one map open differently; the same seat on the same seed
    // opens the same way twice.
    // …and on INSANE, the build it turns into for its opening hero (`PlusStrategy.replaces`: the
    // undead's fast expansion behind a Crypt Lord or a Dreadlord), from a table without the builds
    // Insane does not play (`PlusStrategy.notInsane`). Rolled off the same stream, so the same
    // seed opens the same way.
    const insane = profile.difficulty === MELEE_INSANE;
    const rolled = rollStrategy(table, profile.techTier, (lo, hi) => ai.randomInt(lo, hi), insane);
    // …and which tier-3 transition it grows into, where the build names more than one
    // (`PlusStrategy.thenAt3Or`).
    const played = rollTransition(insane
      ? insaneVariant(table, rolled, () => ai.randomInt(0, 999) / 1000)
      : rolled, (lo, hi) => ai.randomInt(lo, hi));
    // …and its CARRY, which a hero pairing may name as "whoever came second" (`HeroCombo.carry`)
    // where the build itself cannot: the Priestess opening's second is rolled.
    const carry = this.pickHeroes(ai, table, played);
    const strategy = carry && carry !== played.carry ? { ...played, carry } : played;
    const squad = new Set<number>();
    // The harvest plan has to know who is spoken for, or an undead computer marches its attack
    // ghouls straight back into the forest a second after mustering them — and the scout would
    // be sent back to the mine before it reached the first waypoint.
    const held = new Set<number>();
    ai.captainHeld = held;
    // An ALLIED PLAYER's unit — a seat, co-allied with ours, that is not us. `coAllied` is the
    // same question the chat router asks (src/game/chat.ts), so "my ally" means one thing across
    // the whole AI. Neutrals are excluded by the seat range: a Goblin Merchant is not somebody a
    // Paladin heals. Declared once because BOTH the caster and the belt ask it — a Paladin who
    // heals an ally's Footman and a hero who will not pour a salve on it are one AI disagreeing
    // with itself.
    const allied = (u: SimUnit): boolean =>
      u.owner !== player && u.owner >= 0 && u.owner < MELEE.MAX_PLAYERS && this.host.coAllied(player, u.owner);
    // The gold the build order is BANKING for the second hero (`heroHold`), written by each
    // build pass and read by the belt below — see `Brain.heroHold`.
    const heroHold = { gold: 0 };
    this.brains.push({
      ai, profile, table, strategy,
      memory: new EnemyMemory(),
      enemy: { seen: 0, air: 0, armor: {}, pierce: 0 },
      caster: new PlusCaster({
        world: this.host.world,
        player,
        def: (id) => this.host.abilities.get(id),
        hostile: (u) => ai.hostileTo(u),
        allied,
        order: (cmd) => ai.order(cmd),
        // The AI's OWN random stream, so a misclick (`PlusProfile.castMistake`) is as
        // deterministic as every other decision it takes.
      }, profile, () => ai.randomInt(0, 9999) / 10000),
      items: new PlusItems({
        world: this.host.world,
        player,
        def: (id) => this.host.abilities.get(id),
        hostile: (u) => ai.hostileTo(u),
        // The BELT asks it too, and for the same reason the caster does: every beneficial item
        // row in the game says `friend`, and `friend` means our SIDE (plus/items.ts, fact 4).
        allied,
        order: (cmd) => ai.order(cmd),
        item: (id) => this.host.items.get(id),
        // A shop's shelf from the buyer's side: `Makeitems` is a race shop's and `Sellitems` a
        // neutral one's, and nothing that shops cares which column it came out of.
        wares: (typeId) => {
          const t = this.host.tech.get(typeId);
          return [...t.makeitems, ...t.sellitems];
        },
        gold: () => Math.max(0, ai.gold() - heroHold.gold),
        // WHOSE SHELF this is — the race's own first buys (plus/items.ts `RACE_FIRST`).
      }, profile, race),
      clock: 0,
      chops: null,
      // Staggered across the interval, so twelve computers never all think on one frame.
      buildIn: profile.buildPeriod * (1 + player / 12),
      armyIn: profile.armyPeriod * (1 + player / 12),
      castIn: profile.castPeriod * (1 + player / 12),
      mannersIn: MANNERS_PERIOD,
      orderQueue: [],
      ordersThisStep: 0,
      squad,
      held,
      burrowCrew: new Set<number>(),
      scoutId: 0,
      scoutLeg: 0,
      scoutGoal: null,
      scoutDone: false,
      scoutWas: null,
      scoutHp: 0,
      scoutIn: 0,
      scoutBack: false,
      scoutBackAt: 0,
      scoutStill: 0,
      scoutSince: 0,
      mode: "massing",
      gatherSince: -1,
      roamIdx: 0,
      roamSince: -1,
      roamSpots: null,
      retreatFrom: null,
      retreatSince: 0,
      push: { gap: -1, since: 0 },
      shunned: [],
      avoid: [],
      freeze: { was: null, since: 0 },
      pulls: new Map(),
      stutters: new Map(),
      backline: new Map(),
      backlineNext: new Map(),
      tethered: new Set(),
      heroHold,
      waiting: new Map(),
      afield: false,
      target: null,
      reissueIn: 0,
      lastWaveEnd: 0,
      waveGapNow: profile.waveGap,
      // Whole seconds off the seat's own stream (`PlusProfile.firstAttackSpread`).
      firstAttackAt: profile.firstAttack + (profile.firstAttackSpread > 0 ? ai.randomInt(0, profile.firstAttackSpread) : 0),
      refill: false,
      assaults: 0,
      siegeWaitFrom: -1,
      portalWaitFrom: -1,
      lastWon: -1,
      creepRuns: 0,
      lastCreepEnd: -1,
      threatSince: -1,
      recall: null,
      recallNext: 0,
      contactSince: -1,
      battle: null,
      wonAt: -1,
      press: null,
      resume: null,
      halls: new Map(),
      minesSeen: new Map(),
      sweep: null,
      sweepAt: Infinity,
      leg: { was: null, since: 0 },
      legOffUntil: 0,
      greeted: false,
      // Tenths of a second off the seat's own stream, so it is as deterministic-per-seed as
      // every other Computer+ decision and as unpredictable between matches as the seed is.
      greetAt: GREET_AT + ai.randomInt(0, GREET_SPREAD * 10) / 10,
      hopelessSince: -1,
      allies: [],
      alliesAt: -Infinity,
      team: [],
      opened: false,
      said: "",
      spokeAt: -Infinity,
      askedAt: -Infinity,
      answeredAt: -Infinity,
      called: -1,
      answerAt: 0,
      attackSaid: -1,
      attackSaidAt: -Infinity,
      joinCall: null,
      joinAt: 0,
      rallyAnsweredAt: -Infinity,
      joining: -1,
      joinUntil: 0,
      allyFoe: -1,
      allyFoeAt: -Infinity,
      escort: null,
      healRoll: -1,
      followCall: -1,
      followAt: 0,
      following: -1,
      followUntil: 0,
      helping: -1,
      helpUntil: 0,
      helpSince: 0,
      helpDangerAt: 0,
      helpResume: null,
      helpPortal: null,
      creeping: false,
      creepLevel: 0,
      vanguardUntil: 0,
      vanguardDone: false,
      merc: null,
      mercRolled: new Set(),
      mercHire: null,
      mercNext: 0,
      spikeMet: false,
      finalSince: -1,
      finalFought: null,
      tankHoldAt: null,
      duelFoe: undefined,
      firstHero: new Map(),
      concededAt: -1,
      gone: false,
    });
  }

  get active(): boolean {
    return this.brains.some((b) => !b.gone);
  }

  /**
   * Every seat's concession reading as `mannersPass` would make it this instant — for the dev
   * tools' concede readout (ui/devTools.ts) and nothing else. Read-only: it asks `standing` and
   * the pure rules in plus/chatter.ts, and touches no clock, so looking cannot change when a
   * computer says gg.
   */
  concedeReport(): ConcedeReading[] {
    return this.brains.map((b) => {
      const s = this.standing(b);
      const hallCost = this.host.registry.get(b.table.halls[0])?.goldCost ?? 0;
      const terms = despairTerms(s, hallCost);
      return {
        player: b.ai.player,
        despair: terms.reduce((d, [, w]) => d + w, 0),
        concedeAt: CONCEDE_AT,
        terms,
        clause: hopelessClause(s, hallCost),
        hopeless: hopeless(s, hallCost),
        teamLost: teamLost(b.team, b.allies),
        clock: b.clock,
        notBefore: CONCEDE_NOT_BEFORE,
        dwell: b.hopelessSince >= 0 ? b.clock - b.hopelessSince : -1,
        concedeAfter: b.profile.concedeAfter,
        conceded: b.concededAt >= 0,
        gone: b.gone,
      };
    });
  }

  /**
   * Every seat's state as the MATCH LOG writes it (src/game/matchLog.ts): the build it is playing,
   * what the army is doing and at what. Read-only like `concedeReport` — `activeStrategy` and
   * `squadFood` are both pure readings — so recording a match cannot change how it is played.
   */
  logReport(): PlusLogReading[] {
    const name = (id: string): string => this.host.registry.get(id)?.name ?? id;
    return this.brains.filter((b) => !b.gone).map((b) => {
      const active = activeStrategy(this.ctx(b));
      const t = b.target;
      const unit = t?.id ? this.host.world.units.get(t.id) : undefined;
      const target = !t ? ""
        : unit ? `${unit.owner >= 0 && unit.owner < MELEE.MAX_PLAYERS ? `P${unit.owner}` : "creep"} ${name(unit.typeId)}`
          : `${b.creeping ? "camp" : "spot"} at ${Math.round(t.x)},${Math.round(t.y)}`;
      const e = b.enemy;
      return {
        player: b.ai.player,
        build: active.id === b.strategy.id ? b.strategy.id : `${b.strategy.id}>${active.id}`,
        mode: b.mode,
        final: b.finalSince >= 0,
        creeping: b.creeping,
        retreat: b.retreatFrom,
        target,
        targetKey: !t ? "" : t.id ? `u${t.id}` : `${Math.round(t.x / LOG_TARGET_GRID)},${Math.round(t.y / LOG_TARGET_GRID)}`,
        squadFood: this.squadFood(b),
        enemy: `seen ${e.seen} air ${e.airBodies ?? 0} ranged ${e.pierce ?? 0}`,
      };
    });
  }

  /**
   * A line was said, and `recipients` is who heard it — `RtsController.heardChat`, which is the
   * routing `chatRecipients` already did rather than a second opinion.
   *
   * The ONE way anything from outside this player's own eyes reaches it, and it is fenced three
   * ways so that stays true: the line must have been addressed to this computer (it cannot read
   * chat it was not a recipient of, any more than it can see through the fog), it must come from
   * somebody it is actually co-allied with (an enemy typing "help" on the all-channel is
   * taunting), and it must not be its own (every line this file says is in the same vocabulary
   * `readAllyCall` reads).
   *
   * Nothing is DONE here — the call is parked on the brain and answered by the manners pass. See
   * `Brain.called` for why that separation is not optional.
   */
  heard(line: ChatLine, recipients: readonly number[]): void {
    const call = readAllyCall(line.text);
    // "im coming with you" — an ally answering an attack. Only the computer whose wave is out at
    // a PLAYER has anything to do with it: it will wait for them short of the target
    // (`awaitEscort`). Every such listener takes it; the one that did not announce anything is
    // simply not attacking, and the latest announcer is the one it is almost always meant for.
    if (call === "joining") {
      for (const b of this.brains) {
        if (b.gone || b.concededAt >= 0) continue;
        const me = b.ai.player;
        if (line.from === me || !recipients.includes(me) || !this.host.coAllied(me, line.from)) continue;
        if (b.mode !== "attacking" || b.creeping || this.targetOwner(b) < 0) continue;
        b.escort = { ally: line.from, at: b.clock, holdSince: -1 };
      }
      return;
    }
    // "follow me" / "stop following me" — a PERSON asking for the army at their side. Parked like a
    // call for help, each listener on its own turn, and only ever from somebody co-allied.
    if (call === "follow" || call === "unfollow") {
      let turn = 0;
      for (const b of this.brains) {
        if (b.gone || b.concededAt >= 0) continue;
        const me = b.ai.player;
        if (line.from === me || !recipients.includes(me) || !this.host.coAllied(me, line.from)) continue;
        if (call === "unfollow") {
          if (b.following === line.from) this.dropFollow(b, true, true);
          if (b.followCall === line.from) b.followCall = -1;
          continue;
        }
        b.followCall = line.from;
        b.followAt = b.clock + HELP_ANSWER_STAGGER * turn++;
      }
      return;
    }
    if (call !== "help" && call !== "attack" && call !== "rally") return;
    // WHO an attack announcement named, resolved once for every listener. The RACE is what these
    // computers say ("the undead at the top", `playerNames`) and a COLOUR is what a person still
    // types, so both readings are tried — either way what comes out is a seat, which is the only
    // thing an army can be pointed at. A RALLY may name nobody at all ("attack!"), and then -1
    // travels on to `answerAttack`, where each listener aims it from its own side (`rallyFoe`).
    const foe = call !== "help"
      ? (() => {
        const named = namedPlayer(line.text, this.namesFor(line.from));
        return named >= 0 ? named : this.playerWearing(namedColour(line.text));
      })()
      : -1;
    if (call === "attack" && foe < 0) return;
    // How many computers have already taken a turn at this ONE line. Every allied Computer+
    // player hears it on the same frame, so without a turn each they all typed "omw" onto the
    // same frame as well — see `HELP_ANSWER_STAGGER`. Counted here rather than derived from the
    // slot number so the offsets are 0, 1, 2 for whoever actually heard it, not 0, 3, 7 for
    // wherever they happen to sit in the lobby.
    let turn = 0;
    for (const b of this.brains) {
      if (b.gone || b.concededAt >= 0) continue; // a computer on its way out answers nobody
      const me = b.ai.player;
      if (line.from === me || !recipients.includes(me)) continue;
      if (!this.host.coAllied(me, line.from)) continue;
      if (call === "help") {
        b.called = line.from;
        b.answerAt = b.clock + HELP_ANSWER_STAGGER * turn++;
        continue;
      }
      // …and an ATTACK call is only worth answering if the player named is somebody THIS
      // computer is also at war with. An ally announcing a target we are allied to is not an
      // invitation to break an alliance.
      if (foe >= 0 && (foe === me || this.host.coAllied(me, foe))) continue;
      // Whoever it named is the TEAM's target now, whether or not this computer can come — its
      // next wave goes there too (`teamFocus`).
      if (foe >= 0) {
        b.allyFoe = foe;
        b.allyFoeAt = b.clock;
      }
      b.joinCall = { from: line.from, foe, ask: call === "rally" };
      b.joinAt = b.clock + JOIN_STAGGER * turn++;
    }
  }

  /** The seat wearing this colour, or -1 — the inverse of `PlusHost.playerColor`, which is the
   *  only direction the host offers. Walked over the seats rather than cached because a colour
   *  can move mid-match (`SetPlayerColor`) and the answer is wanted about twice a minute. */
  private playerWearing(colour: number): number {
    if (colour < 0) return -1;
    for (let p = 0; p < MELEE.MAX_PLAYERS; p++) if (this.host.playerColor(p) === colour) return p;
    return -1;
  }

  reset(): void {
    this.brains.length = 0;
  }

  /**
   * Heroes: the opening one off the build, the SECOND and THIRD off the developer's pairings.
   *
   * `PickMeleeHero` draws three of the four at random, which is common.ai's own behaviour and
   * is why the classic AI opens with a Blood Mage as often as an Archmage. A human opens with
   * the hero their BUILD wants, so Computer+ takes the strategy's own order where it states one
   * (a Tauren build opens Tauren Chieftain, a Bear build opens Keeper of the Grove) and the
   * race's otherwise.
   *
   * What follows the opener is the race's `combos` row for it (plus/races.ts `HeroCombo` — a
   * Paladin is followed by the Blood Mage, a Blademaster by the Shadow Hunter, a Death Knight by
   * the Lich), or the BUILD's own when it states one (the Head Hunter rush hires its second from
   * the Tavern). A row that says nothing about a slot falls back on the build's own order,
   * exactly as written (`pickHeroOrder`). A Tavern hero the map has no Tavern to sell (`tavernSells`) is
   * passed over like one already fielded.
   *
   * …and each hero's SKILL BUILD, which is the other half of "not identical": half of the
   * twelve melee heroes have more than one real answer on the card (see
   * `PlusRaceTable.skills`), so the table carries a list and one is rolled here — unless the
   * pairing names the build it needs (the Blood Mage beside a Paladin takes Siphon Mana first).
   */
  private pickHeroes(ai: AiPlayer, table: PlusRaceTable, strategy: PlusStrategy): string | undefined {
    const { first, second, third, combo, carry } = pickHeroOrder(table, strategy, (id) => this.tavernSells(id), (lo, hi) => ai.randomInt(lo, hi));
    ai.heroId = first;
    ai.heroId2 = second;
    ai.heroId3 = third;
    // …and each hero's SKILL BUILD, rolled from the list its row carries (PlusRaceTable.skills).
    // Rolled ONCE per seat rather than per slot: `setSkillArray` only writes under the hero this
    // player actually drew, so the three calls are the same decision offered to three slots, and
    // rolling inside the loop would let a Blademaster's build depend on which slot he came out
    // of. Off the AI's own stream, so a replay of the same seed picks the same build.
    for (const [hero, builds] of Object.entries(table.skills)) {
      if (!builds.length) continue;
      const rolled = combo.skills?.[hero] ?? builds[builds.length === 1 ? 0 : ai.randomInt(1, builds.length) - 1];
      // …except the OPENING hero's own build where the race names one (`openerSkills`), asked
      // after the roll so the stream is drawn the same either way.
      const build = (hero === first ? table.openerSkills?.[hero] : undefined) ?? rolled;
      for (const slot of [1, 2, 3]) ai.setSkillArray(slot, hero, build);
    }
    return carry;
  }

  /**
   * THE ALTAR'S OWN FALLBACK for the three hero slots, run every build pass ahead of the plan.
   *
   * The slots name heroes by TYPE, picked at seat time off the race's own four (`pickHeroes`),
   * and every hero row counts the slot by that type — so a map that hands out its heroes some
   * other way leaves a slot that can never be filled, and its row stands at the top of the
   * ladder for the whole match. The "ATR" (all-random) melee maps are the case that was seen:
   * (2)SunhoofMesa_v1.4_ATR's altars train three placeholder units instead of heroes (`h001`,
   * then `h000`, then `h002`, each enabled by the last through `SetPlayerTechMaxAllowed`), and
   * its own trigger swaps the one trained for a random hero of all 24 the moment it is done.
   * Computer+ asked that altar for a Death Knight it does not train, and fielded no hero at all.
   * Two rules, the developer's — the first is ours to make the second work:
   *
   *  · A HERO OF OURS IN NO SLOT is ADOPTED into the first slot we do not have a hero for. What
   *    the map's script made out of a placeholder is that slot's hero from then on: the rows see
   *    it, and it is revived like any other (`reviveFirst`). Its skills fall through to what it
   *    can learn (`AiPlayer.spendSkillPoints`), since no table names a build for it.
   *  · A SLOT WHOSE HERO CANNOT BE HAD — no altar of ours could train it, no Tavern sells it, or
   *    the map has withdrawn it (`maxAllowed` 0) — trains a RANDOM entry of the altar's own list
   *    that the map still allows instead, off the AI's own stream. On a stock map the planned
   *    hero is always on the list, so nothing here ever fires there.
   */
  private settleHeroSlots(b: Brain): void {
    const { ai, table } = b;
    const world = this.host.world;
    const slots = ["heroId", "heroId2", "heroId3"] as const;
    // Living, dead, or already on its way back from an altar: a slot with any of those is FILLED
    // (`heroFallen` alone skips the one being revived, which would re-roll the slot mid-revive).
    const owned = new Set<string>();
    for (const u of world.units.values()) {
      if (u.owner === ai.player && u.hp > 0 && u.isHero && !u.isIllusion && !u.isSummon) owned.add(u.typeId);
    }
    for (const f of world.fallenHeroesOf(ai.player)) owned.add(f.typeId);
    const filled = (id: string): boolean => !!id && (ai.count(id) > 0 || owned.has(id));
    for (const type of owned) {
      if (slots.some((k) => ai[k] === type)) continue;
      const free = slots.find((k) => !filled(ai[k]));
      if (!free) break;
      ai[free] = type;
    }
    const altar = this.host.tech.get(table.altar);
    const allowed = (id: string): boolean => (world.tech?.maxAllowed(ai.player, id) ?? -1) !== 0;
    const obtainable = (id: string): boolean => {
      if (!id || !allowed(id)) return false;
      if (altar.trains.includes(id)) return true;
      for (const u of world.units.values()) {
        if (u.owner !== ai.player || u.hp <= 0 || !u.building) continue;
        if (this.host.tech.get(u.typeId).trains.includes(id)) return true;
      }
      return this.tavernSells(id);
    };
    for (const k of slots) {
      if (!ai[k] || filled(ai[k]) || obtainable(ai[k])) continue;
      const pool = altar.trains.filter((id) => allowed(id) && !slots.some((s) => ai[s] === id));
      if (pool.length) ai[k] = pool[pool.length === 1 ? 0 : ai.randomInt(1, pool.length) - 1];
    }
  }

  /** Does a Tavern on this map — a neutral building whose `Sellunits` lists the hero — sell
   *  `heroId` to anybody? Asked at seat time, when the map's own units are already placed. */
  private tavernSells(heroId: string): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || !u.neutralPassive) continue;
      if (this.host.tech.get(u.typeId).sellunits.includes(heroId)) return true;
    }
    return false;
  }

  /**
   * Send an order — now, if it is not a walk or this step still has room for one; else it
   * joins the brain's queue and goes out on a later step (`drainOrders`). See ORDERS_PER_STEP.
   * Queued means accepted, which is what every caller here treats the answer as.
   */
  private issue(b: Brain, cmd: Command): boolean {
    if (cmd.c === "order") {
      // AN ULTIMATE BEING CHANNELLED IS NOT INTERRUPTED — see `HELD_CHANNELS`. Refused here, at
      // the one door every army pass leaves through, rather than at each of the dozen call
      // sites that re-aim a squad: a pass that forgets to ask is one Starfall thrown away.
      if (this.holdsUltimate(cmd.unitId) || this.holdsSiphon(b, cmd.unitId)) return true;
      const kind = cmd.order.kind;
      // …and the FRIENDLY end of a Siphon Mana stays where the tether reaches it — see `tetherPass`.
      if (b.tethered.has(cmd.unitId) && (kind === "move" || kind === "attackmove" || kind === "attack" || kind === "patrol")) return true;
      // …and a unit a STAFF has just sent home is not walked anywhere until it is healed
      // (`staffPass`, `sentHomeHeld`) — the same door, for the same reason: a pass that forgets to
      // ask `recovering` walks it straight back into the fight at a tenth of its life.
      if (kind !== "stop" && kind !== "hold" && this.sentHomeHeld(cmd.unitId)) return true;
      // …and a ranged hero `backlinePass` is walking behind the line, for its short hold —
      // except the backline pass's own walk, which is the only one issued as a plain move to a
      // spot while the hold is being set.
      if (b.backline.has(cmd.unitId) && b.clock < (b.backline.get(cmd.unitId) ?? 0)) return true;
      if (kind === "move" || kind === "attackmove" || kind === "attack" || kind === "patrol") {
        if (b.ordersThisStep >= ORDERS_PER_STEP * (this.host.world.stepMul ?? 1)) {
          b.orderQueue.push(cmd);
          simProfile.tally("aiOrdersQueued");
          return true;
        }
        b.ordersThisStep++;
      }
    }
    return b.ai.order(cmd);
  }

  /**
   * The step's share of what earlier steps decided. Newest wins per unit — a soldier the last
   * pass re-aimed does not first walk off toward where the pass before sent it — and an order
   * for a unit that is gone is dropped. FIFO otherwise, so it is the same ripple on every
   * machine.
   */
  private drainOrders(b: Brain): void {
    b.ordersThisStep = 0;
    if (!b.orderQueue.length) return;
    simProfile.begin("sim.ai.orders");
    const t0 = perfNow();
    const latest = new Map<number, Command>();
    for (const cmd of b.orderQueue) if (cmd.c === "order") latest.set(cmd.unitId, cmd);
    const rest: Command[] = [];
    for (const cmd of b.orderQueue) {
      if (cmd.c !== "order" || latest.get(cmd.unitId) !== cmd) continue; // superseded
      if (b.ordersThisStep >= ORDERS_PER_STEP * (this.host.world.stepMul ?? 1)) { rest.push(cmd); continue; }
      const u = this.host.world.units.get(cmd.unitId);
      if (!u || u.hp <= 0) continue; // gone
      // …and asked again on the way out: the order was queued before the channel began.
      if (this.holdsUltimate(u.id) || this.holdsSiphon(b, u.id)) continue;
      // …and one queued before a staff sent the unit home (`sentHomeHeld`). Measured live: a
      // rejoin order queued in the field was delivered the second after the teleport.
      if (this.sentHomeHeld(u.id)) continue;
      b.ordersThisStep++;
      b.ai.order(cmd);
      simProfile.tally("aiOrdersIssued");
    }
    b.orderQueue = rest;
    simProfile.end("sim.ai.orders");
    simProfile.gauge("aiOrderDrain", perfNow() - t0);
  }

  /** Is this unit one a staff has sent home and that is not yet healed (`staffPass`)? */
  private sentHomeHeld(unitId: number): boolean {
    if (!this.sentHome.has(unitId)) return false;
    const u = this.host.world.units.get(unitId);
    return !!u && u.hp > 0 && u.hp / Math.max(1, u.maxHp) < STAFF_RECOVER_TO;
  }

  /** Is this unit channelling one of the `HELD_CHANNELS` ultimates right now? */
  private holdsUltimate(id: number): boolean {
    const world = this.host.world;
    if (!world.holdsChannel(id)) return false;
    const code = world.units.get(id)?.pendingCast?.code;
    return !!code && HELD_CHANNELS.has(code);
  }

  /** Is this unit channelling a `HELD_UNLESS_DANGER` spell, healthy, with its army not running? */
  private holdsSiphon(b: Brain, id: number): boolean {
    const world = this.host.world;
    if (!world.holdsChannel(id)) return false;
    const u = world.units.get(id);
    const code = u?.pendingCast?.code;
    if (!u || !code || !HELD_UNLESS_DANGER.has(code)) return false;
    if (b.mode === "retreating") return false;
    return u.hp / Math.max(1, u.maxHp) >= SIPHON_LET_GO_HP;
  }

  /**
   * THE FRIENDLY END OF A SIPHON MANA STANDS STILL FOR IT. The developer: *"while the human army
   * is moving the unit that the Blood Mage is restoring mana to using Siphon Mana some times
   * ignores the fact that it is being restored mana and it breaks the tether … let's fix that so
   * that the FRIENDLY unit that the blood mage is siphoning mana to stops within range to allow the
   * blood mage to continue his casting of siphon mana until it's over"*.
   *
   * `holdsSiphon` already keeps the BLOOD MAGE in his channel, but the link is a pair: past the
   * row's `Area1` (800 — `SimWorld.drains`' leash) it snaps whichever end did the walking, and the
   * receiving end — a Paladin, a Priest — is a squad member like any other, re-ordered on the next
   * march, attack-move or cohesion pass. So while one of our Blood Mages channels `AHdr` into one of
   * OUR OWN units (`pendingCast.targetId`), that unit is put on HOLD POSITION if it is walking —
   * it still fights what reaches it, it just does not chase — and the army's walks for it are
   * refused at `issue` (`Brain.tethered`). Let go on exactly the terms the caster is
   * (`holdsSiphon`): the Blood Mage healthy and the army not running — and the receiver itself
   * above `SIPHON_LET_GO_HP`, so the orders that walk a hurt unit out of the fight get through.
   * Rebuilt every step, so the moment the channel ends the army has the unit back.
   */
  private tetherPass(b: Brain): void {
    b.tethered.clear();
    const world = this.host.world;
    for (const c of world.units.values()) {
      if (c.owner !== b.ai.player || c.hp <= 0 || !this.holdsSiphon(b, c.id)) continue;
      const t = c.pendingCast?.targetId ? world.units.get(c.pendingCast.targetId) : undefined;
      if (!t || t === c || t.hp <= 0 || t.owner !== b.ai.player || t.building || t.speed <= 0) continue;
      if (t.hp / Math.max(1, t.maxHp) < SIPHON_LET_GO_HP) continue;
      b.tethered.add(t.id);
      if (t.order !== "hold" && (t.moving || t.order === "move" || t.order === "attackmove" || t.order === "patrol")) {
        this.issue(b, { c: "order", unitId: t.id, order: { kind: "hold" }, queued: false });
      }
    }
  }

  /** `PauseCompAI` — seats whose AI stands still (it decides nothing and issues nothing; what
   *  it already ordered plays out). blizzard.j's PauseAllCompAI freezes every computer for a
   *  cinematic and lets them go at its end. */
  private readonly paused = new Set<number>();
  setPaused(player: number, pause: boolean): void {
    if (pause) this.paused.add(player);
    else this.paused.delete(player);
  }

  tick(dt: number): void {
    for (const b of this.brains) {
      if (b.gone || this.paused.has(b.ai.player)) continue;
      b.clock += dt;
      this.drainOrders(b); // last step's leftovers go first, then this step's passes
      b.items.tickGrabs(b.clock); // a drop at a hero's feet, picked up once its pause is over
      this.stutterPass(b); // Insane's ranged micro between shots — every step, it is timed to the cooldown
      this.backlinePass(b); // …and the ranged HEROES kept behind the melee line
      this.tetherPass(b); // …and whoever the Blood Mage is pouring mana INTO stands still for it
      if ((b.buildIn -= dt) <= 0) {
        b.buildIn = b.profile.buildPeriod;
        simProfile.begin("sim.ai.build");
        const t0 = perfNow();
        this.buildPass(b);
        simProfile.end("sim.ai.build");
        simProfile.gauge("aiBuildPass", perfNow() - t0);
      }
      if ((b.armyIn -= dt) <= 0) {
        b.armyIn = b.profile.armyPeriod;
        simProfile.begin("sim.ai.attack");
        const t0 = perfNow();
        this.armyPass(b);
        simProfile.end("sim.ai.attack");
        simProfile.gauge("aiAttackPass", perfNow() - t0);
      }
      if ((b.castIn -= dt) <= 0) {
        b.castIn = b.profile.castPeriod;
        simProfile.begin("sim.ai.cast");
        const t0 = perfNow();
        // The belt's one answer the caster needs and cannot reach for itself: Wind Walk's exit
        // is the escape a hero takes when it has no Scroll of Town Portal (plus/casting.ts
        // `windWalkRole`), and an item ability is not in `SimUnit.abilities` at all.
        // …and the camp a summon is asked against (`campSpent`): a map's creep camps are the
        // AiPlayer's table, which the caster cannot reach from its view of the world.
        b.caster.pass(b.clock, {
          holdsPortal: (u) => b.items.holdsEscape(u),
          home: b.ai.home(),
          campLeft: (creep) => b.ai.campStanding(creep.guardX, creep.guardY),
          campKey: (creep) => {
            const camp = b.ai.campAt(creep.guardX, creep.guardY);
            return camp ? `${Math.round(camp.x)},${Math.round(camp.y)}` : null;
          },
          creepAim: b.creeping && b.target ? { x: b.target.x, y: b.target.y } : null,
        });
        simProfile.end("sim.ai.cast");
        simProfile.gauge("aiCastPass", perfNow() - t0);
        // The BELT, on the same clock as the buttons — it is the same kind of decision, and a
        // hero whose spells and whose potions were considered at different rates would drink
        // late in exactly the fights its casting is fast enough for. Its own span (and its own
        // `worst` gauge) because it also does the shopping, which is a walk rather than a
        // press and costs something quite different — see docs/perf-logging.md on why a pass
        // that fires on its own period needs a maximum and not only a mean.
        simProfile.begin("sim.ai.items");
        const t1 = perfNow();
        b.items.pass(b.clock, this.itemCtx(b));
        simProfile.end("sim.ai.items");
        simProfile.gauge("aiItemPass", perfNow() - t1);
      }
      // THE SCOUT, on its OWN clock rather than the army's — see `SCOUT_PERIOD`. `hold` after
      // it, because the pass is what decides whether there IS a scout, and the economy may not
      // re-task one; leaving that to the next army pass handed the worker back to the mine for
      // up to three seconds on Easy.
      if ((b.scoutIn -= dt) <= 0) {
        b.scoutIn = SCOUT_PERIOD;
        this.scoutPass(b);
        this.hold(b);
      }
      if ((b.mannersIn -= dt) <= 0) {
        b.mannersIn = MANNERS_PERIOD;
        this.mannersPass(b);
      }
    }
  }

  // ======================================================================================
  //  Economy and production
  // ======================================================================================

  private buildPass(b: Brain): void {
    const { ai } = b;
    ai.refresh();
    const ctx = this.ctx(b);
    // `SetPeonsRepair` — ahead of the harvest split, so the two workers it may hire are already
    // spoken for when the slices are filled and the rest of the crew is redistributed around
    // them (`applyHarvest` passes over a worker on a repair job).
    ai.applyRepairs();
    // …and a scaffold whose builder is gone gets one sent back to it (`resumeOrphans`) — before
    // the harvest plan, for the same reason as the repair crew.
    ai.resumeOrphans();
    // Workers first, then the list they will be spending on — the same order the classic AI
    // runs its two halves in (`peon_assignment` fills the harvest plan, `OneBuildLoop` spends).
    harvestPlan(ctx);
    ai.applyHarvest();
    // …AND NOBODY IS LEFT STANDING ABOUT. The plan is a list of slices and a worker no slice
    // reached has no job at all — the commonest of them being an Acolyte past its mine's fifth
    // mark, since the plan's catch-all last slice is the FOREST and the undead's worker cannot
    // chop. The fallback is the developer's own: fill a mine that is short of its five,
    // otherwise go to the trees. Computer+ only — see `AiPlayer.workIdleWorkers`, which is
    // written to be unable to touch a worker that already has something to do.
    ai.workIdleWorkers();
    // …AND NOBODY STANDS ABOUT WITH AN ORDER, EITHER. A crew whose mine has stopped paying is
    // sent back in — the one case neither pass above can see, because every worker in it holds
    // a harvest order. See `AiPlayer.kickStalledMines` for the match it was seen in.
    ai.kickStalledMines(b.clock);
    // The three hero slots, squared with the map before the plan reads them (`settleHeroSlots`).
    this.settleHeroSlots(b);
    buildPlan(ctx);
    b.heroHold.gold = secondHeroHold(ctx);
    // What it is building is worth telling a TEAMMATE, and this is where the answer is already
    // in hand. Said after the plan rather than before it, so the line and the build array are
    // the same decision read twice.
    this.mixTalk(b, ctx);
    ai.runBuildLoop();
    ai.spendSkillPoints();
    ai.entangleMines(true); // the night elf's gold — walked in and rooted ADJACENT to the rock first
  }

  /**
   * What the belt needs to know that only the army manager does.
   *
   * `losing` is the manager's OWN read rather than a second opinion — it is the retreat it has
   * already decided on. That matters: a Town Portal and a walk home are one decision, and a
   * hero that judged the fight separately would scroll out of fights the army was winning, or
   * stay in ones it had already given up on.
   *
   * `mayShop` is false whenever there is a wave in the field, which is what keeps the errand
   * off the battlefield: a hero is only ever sent to a shop from the muster point.
   */
  private itemCtx(b: Brain): ItemCtx {
    return {
      home: b.ai.home(),
      // Either the group is walking home broken, or this wave is already over and what is left
      // of it is standing in somebody else's base.
      // A HEAL TRIP is neither (see `HEAL_TRIP_HP`): nothing is lost, the hero is just walking
      // home to get its life back, and a 350-gold scroll is not spent to save the walk.
      losing: b.mode === "retreating" && b.retreatFrom !== "heal",
      // …and whether that retreat is worth a Scroll of Town Portal, which turns entirely on
      // WHAT it is running from (see `ItemCtx.portalWorthIt` and `Brain.retreatFrom`). Creeps
      // do not chase; an army does.
      portalWorthIt: b.retreatFrom === "player",
      // The same judgement asked of the fight the hero is STANDING in rather than of a retreat
      // already ordered, which is what holds the hero's own scroll back in a creep camp
      // (`ItemCtx.creeping`). Both flags are read, because `creeping` is cleared by `endWave`
      // while a party walking home from a camp is still running from creeps.
      creeping: b.creeping || b.retreatFrom === "creeps",
      // MASSING AT HOME only. "Defending" is the base under attack, which is the one moment a
      // hero walking off to buy a potion is worse than having no potion at all — and a party
      // mustering in the FIELD between two creep camps (`muster`) is not at home either: the
      // shop is behind it, and sending the captain back to it walks the army's anchor off the
      // map while the rest of the party stands on a cleared camp waiting for it.
      mayShop: b.mode === "massing" && !b.afield,
      // …and the wider door for a missing Town Portal (`PlusItems.portalChance`): any muster,
      // the field's included, since that is where the Goblin Merchants are — and a RETREAT whose
      // hero is back inside its own town. A beaten army sits out `retreating` at home until it has
      // its health back (`REGROUP_HP_FRACTION`), and measured on an observed Insane match that
      // was a minute and more of a hero standing 700 from its own race shop with 500 gold and no
      // scroll, because neither door opened in that mode. Not on the road home: a retreat is
      // usually being chased.
      mayDetour: b.mode === "massing" || (b.mode === "retreating" && this.heroHome(b)) || b.mode === "attacking",
      // …and on a WAVE that door is the scroll's alone, on a short leash (`PORTAL_DETOUR_WAVE`):
      // a Goblin Merchant a few hundred off the line of march, not a trip.
      wave: b.mode === "attacking",
      // The one purchase a DEFENCE makes (`PlusItems.defenceChance`): a Potion of Healing, from
      // our own shop, once the second tier stands.
      defending: b.mode === "defending",
      tier: this.tier(b),
      carry: b.strategy.carry,
      // A Scroll of Healing in EVERY hero's belt, high on the list — an Insane orc always, and
      // any Insane race facing an undead opponent (plus/items.ts `ItemCtx.healScrolls`).
      healScrolls: b.profile.difficulty === MELEE_INSANE && (b.table.race === "orc" || this.facesUndead(b)),
      vsUndead: b.profile.difficulty === MELEE_INSANE && this.facesUndead(b),
    };
  }

  /** Is the squad's hero back inside its own main town (`TOWN_RADIUS` of the hall)? */
  private heroHome(b: Brain): boolean {
    const hero = this.squadHero(b);
    if (!hero) return false;
    const home = b.ai.home();
    return Math.hypot(hero.x - home.x, hero.y - home.y) <= TOWN_RADIUS;
  }

  /** The world as the plan reads it, assembled once per pass. */
  private ctx(b: Brain): PlusCtx {
    return {
      ai: b.ai,
      // …with its army ceiling lifted once the match is old enough (`PlusProfile.unlockAt`).
      profile: liveProfile(b.profile, b.clock),
      table: b.table,
      strategy: b.strategy,
      enemy: b.enemy,
      clock: b.clock,
      armyFood: this.armyFood(b),
      tier: this.tier(b),
      threatened: b.ai.townThreatened(),
      workerChops: this.workerChops(b),
      // The Ghouls actually kept in the trees — the rest are the wave's (`recruit`), and the
      // plan's whole-army ceiling prices them as soldiers (plus/plan.ts `soldiers`).
      lumberCrew: this.lumberCrew(b),
      portalReserve: b.items.portalSaving(this.itemCtx(b)),
      kitReserve: b.items.kitSaving(this.itemCtx(b)),
      fightReserve: b.items.fightSaving(this.itemCtx(b)),
      wonAt: b.wonAt,
      foodOf: (id) => this.host.registry.get(id)?.foodUsed ?? 0,
      defOf: (id) => this.host.registry.get(id),
    };
  }

  /**
   * Can this player's ordinary worker CHOP?
   *
   * The same question `lumberCrew` asks and asked the same way — of a worker standing on the
   * field (`WorkerState.lumber`) rather than of the race — so a custom map that hands its
   * Acolytes an axe is answered correctly with no list of races anywhere. What it decides is how
   * many workers the plan asks for at all, which for the undead is a mine's crew rather than an
   * economy's worth (plus/plan.ts `workers`).
   *
   * CACHED once an answer has been seen, because it is a property of the unit DATA and cannot
   * change — and because the alternative is a wrong answer at the one moment it matters most:
   * with every worker dead or down a mine the scan finds nothing, and defaulting to "yes" would
   * put an undead computer straight back onto its thirty-eight Acolytes.
   */
  private workerChops(b: Brain): boolean {
    if (b.chops !== null) return b.chops;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || !u.worker || !u.isPeon) continue;
      b.chops = u.worker.lumber;
      return b.chops;
    }
    return true; // nothing seen yet: the ordinary case, and re-asked next pass
  }

  /**
   * Food spent on FIGHTERS — the number every ceiling in `PlusProfile` is stated in.
   *
   * Workers and buildings are left out (they are the economy, not the army) and production
   * queues are counted in (a Grunt half-trained is a Grunt you have decided to have, and
   * counting only what is standing makes the AI order the same wave twice).
   */
  private armyFood(b: Brain): number {
    let food = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0) continue;
      const def = this.host.registry.get(u.typeId);
      if (!def) continue;
      if (!u.building && !u.isPeon && !isCopy(u)) food += def.foodUsed;
      for (const job of u.building?.queue ?? []) {
        if (job.kind !== "unit") continue;
        const made = this.host.registry.get(job.unitId);
        // `UnitDef` carries the classification list rather than a flag — "peon" in
        // UnitBalance.slk's `type` column is the same fact `SimUnit.isPeon` is derived from.
        if (made && !made.classification.includes("peon")) food += made.foodUsed;
      }
    }
    return food;
  }

  /** The highest hall tier STANDING (1/2/3). */
  /** The army food a WAVE waits for now: the live profile's `attackFood`, grown by
   *  `attackFoodPerTier` for each hall tier standing above the first (Insane's 16/26/36). */
  private waveFood(b: Brain): number {
    const profile = liveProfile(b.profile, b.clock);
    return profile.attackFood + profile.attackFoodPerTier * Math.max(0, this.tier(b) - 1);
  }

  private tier(b: Brain): number {
    const [t1, t2, t3] = b.table.halls;
    if (b.ai.countDone(t3) > 0) return 3;
    if (b.ai.countDone(t2) > 0) return 2;
    return b.ai.countDone(t1) > 0 ? 1 : 0;
  }

  // ======================================================================================
  //  The army
  // ======================================================================================

  private armyPass(b: Brain): void {
    this.noteMinedOut(b);
    this.prune(b);
    this.scoutEnemy(b);
    this.noteHalls(b);
    this.recruit(b);
    this.druidPass(b);
    this.hold(b);
    // The base's own defences, and the wounded, before anything is aimed anywhere: a peon in a
    // burrow and a Grunt at a well are both decisions about home, and both are wrong to take
    // after the wave has already been pointed at something.
    const threatened = !!this.nearestThreat(b);
    this.burrowPass(b, threatened);
    // The statues are split EVERY pass, whatever the army is doing: a statue's job is to heal
    // the fight it is standing in, so unlike the Moon Well trip below this is not a decision
    // about being at home. (A statue trained mid-battle arrives with both autocasts off.)
    this.statuePass(b);
    this.mercPass(b);
    this.mercSupplyPass(b);
    // Only while MASSING. A well trip replaces whatever the unit was doing, so running this
    // during a fight would walk a Grunt at 60 % out of the battle line and across the base —
    // which is not healing, it is leaving. "When it returned to the base" is the whole
    // condition, and `massing` is what that is called here.
    if (b.mode === "massing" && !threatened) this.wellPass(b);
    // …and an army that is only PASSING the wells — a march out past its own base, or the walk
    // home from a lost fight — stops at one on the way for the units that need it (`wellPass`'s
    // `passing` reading: a short detour, and never with an enemy in sight).
    else if (!threatened && b.mode !== "defending") this.wellPass(b, true);
    // …and a unit about to DIE is sent home by a staff, if a hero carries one — see `staffPass`.
    // Every mode: the staff is for the fight, and the units it saves are the ones in it.
    this.staffPass(b);
    this.mountainKingSkills(b);
    // THE WOUNDED WALK OUT OF THE FIGHT, one at a time — before anything is aimed, because who
    // is in the line is what the aiming below is about. Above `defendPass` rather than inside a
    // mode branch: a Grunt on its last quarter is worth pulling out of a fight in the enemy's
    // base and out of one in its own, and `pullPass` reads the fight itself rather than the
    // mode. Inert on Easy (`pullOutHp` 0).
    this.pullPass(b);
    // …and a unit wearing a CREEP's Lightning Shield is walked clear of everybody on our side
    // (`shieldPass`, Insane) — after `pullPass`, whose retreat clears the withdrawals it rebuilds.
    this.shieldPass(b);
    // …and the Footmen raise their shields for the fight and lower them for the walk — after
    // `pullPass`, which is what decides who is walking out of it. See `stancePass`.
    this.stancePass(b);
    // …and so does a hero that has just WIND WALKED out of one, which is the same withdrawal
    // taken with a spell instead of with a pair of feet. After `pullPass`, so that the escape's
    // own entry is the one that stands rather than being overwritten by a pull-back a pass
    // later.
    this.escapePass(b);
    // THE LAST RESORT, above every mode because it is about none of them — see `FREEZE_AFTER`.
    // It runs before `defendPass` for the same reason `pullPass` does: a hero frozen on an
    // errand is frozen whether or not something has walked into the base, and a defend order it
    // cannot execute is one more order stacked on a unit that is not moving.
    this.freezePass(b);
    // …and HOW THE LAST FIGHT ENDED, above every mode for the reason `pullPass` is: a fight is
    // won in the enemy's base, in the field and in our own town alike, and `defendPass` below
    // returns early in exactly the last of those.
    this.victoryPass(b);
    if (this.defendPass(b)) return;
    // …a rescue that is gathering on its hero to read a Scroll of Town Portal owns the army until
    // the scroll lands. Below `defendPass` (our own base still wins) and above `contactPass`,
    // which would otherwise walk a party that is waiting for the channel off to a fight.
    if (this.helpPortalPass(b)) return;
    // …and the same decision taken OUT ON THE MAP: an enemy army in front of the wave is either
    // fought or walked away from, never walked past. Below `defendPass` because the base always
    // wins — a party that turns to fight in the field while its own hall is being killed has
    // made the wrong call — and above the mode switch because it may change the mode.
    if (this.contactPass(b)) return;
    switch (b.mode) {
      case "defending": return void this.setMode(b, "massing"); // the threat is gone
      case "massing": return this.massing(b);
      case "attacking": return this.attacking(b);
      case "retreating": return this.retreating(b);
    }
  }

  /**
   * Everything that fights joins the army.
   *
   * Computer+ has no muster list: a ladder player attacks with what they have, and the size of
   * the attack is decided by the PRODUCTION ceiling (`PlusProfile.armyFood`) rather than by a
   * list of how many of each type a wave wants.
   *
   * The one exception is the unit that is both a soldier and a lumberjack — the Ghoul, which
   * is not `isPeon` and so is a fighter by every other test in the sim. The FOREST's crew is
   * held back (`lumberCrew`) and everything above it joins, which is undead.ai's own `AG`/`WG`
   * split (attack ghouls / wood ghouls) arrived at from the other direction.
   *
   * That crew is the ONLY thing held back, and it used to be two things. There was a second cap
   * here — a chopper was taken only while the squad was under `attackFood` — from before
   * `lumberCrew` existed, when it was the sole protection for the forest. Left in beside it, it
   * capped the undead's ARMY at a wave: every ghoul past the fourteen or sixteen food was left
   * standing in the trees, so the one race that pays for its army out of its forest was the one
   * race that could not attack with what it had built. It is also the rule this file's first paragraph
   * says it does not have. The forest's share is a share of the POOL now (`LUMBER_SHARE`), which
   * is what that cap was reaching for and states properly.
   */
  private recruit(b: Brain): void {
    const spare: SimUnit[] = [];
    for (const u of b.ai.army()) {
      // …nor a MILITIA. It is a Peasant on Call to Arms' clock (`[Amil]` HeroDur 40), raised by
      // the town bell to defend the town (plus/casting.ts `townBell`), and it turns back into a
      // Peasant where it stands. Recruited, it marched out with the wave and — once it was a
      // Peasant again — stayed in the squad, spoken for, until it died (see `prune`).
      if (b.squad.has(u.id) || u.isPeon || u.typeId === MILITIA) continue;
      // …nor a DRUID OF THE CLAW before Bear Form (`Redc` rank 2): an Insane night elf trains
      // them from tier 2 (`UnitRow.insaneTier`) and keeps them at home, out of every fight, so
      // they are alive and standing the moment Master Training lands — the developer's "protect
      // them so that they stay alive until master training has been reached".
      if (heldAtHome(u.typeId, b.ai.upgradeLevel(UPG_DRUID_CLAW))) continue;
      if (u.worker) spare.push(u);
      else b.squad.add(u.id);
    }
    // A worker that cannot chop is not the forest's business at all: it is in the wave or it is
    // nothing. (Nobody's ordinary worker reaches here — `isPeon` took them out above.)
    for (const u of spare) if (!u.worker?.lumber) b.squad.add(u.id);
    // THE TWO ENDS OF ONE EXCHANGE, and every move below is between them: the choppers OUTSIDE
    // the wave with the freshest first, and the ones inside it with the most hurt first. Sorted
    // by health rather than taken in whatever order the world happened to yield them, because
    // WHICH ghoul walks each way is the developer's own rule — "send hurt ghouls to mine lumber
    // and get some healthy ghouls from lumber". A hurt ghoul is worth more on the trees than in
    // the line twice over: the party it leaves is priced off CURRENT hit points (plus/power.ts),
    // so the wave is stronger the moment the exchange is made rather than in the minute and a
    // half a Ghoul takes to heal itself — and it heals while it chops, since a Ghoul regenerates
    // 2 hp/s on BLIGHT and nowhere else (UnitBalance `regenType`) and the blight is where its
    // base is.
    const rested = spare.filter((u) => !!u.worker?.lumber).sort((x, y) => health(y) - health(x));
    const serving: SimUnit[] = [];
    // …AND ONLY THE ONES STANDING AT HOME. A chopper in the squad that is out on the map is in
    // a creep camp or on the walk to one, and handing it back to the forest does two things at
    // once: it drops it out of the squad (so `commit` stops moving it and the wave it was in
    // fights one body short) and the harvest plan then walks it home ALONE across a melee map,
    // wounded — `serving` is sorted worst-health first, so it is always the ghoul in the
    // thickest of it that gets recalled. That is the reported "the undead leaves its army
    // behind", produced by the forest bidding for the wave mid-run: `lumberCrew` moves whenever
    // the lumber bank does, and the bank moves every time the build order spends.
    //
    // The forest simply waits. Everything above the crew is still handed to it the moment the
    // party comes home, which is when a player does the same thing.
    const home = b.ai.home();
    for (const u of this.squadUnits(b)) {
      if (!u.worker?.lumber) continue;
      if (Math.hypot(u.x - home.x, u.y - home.y) > TOWN_RADIUS) continue;
      serving.push(u);
    }
    serving.sort((x, y) => health(x) - health(y));
    // Choppers currently outside the wave. Both directions below are stated against this one
    // number, so "let one go back to the forest" and "take one into the wave" are one rule
    // rather than two that can disagree.
    const want = this.lumberCrew(b);
    let free = rested.length;
    // Short of the crew — take them back OUT of the wave, the most hurt first.
    let out = 0;
    while (free < want && out < serving.length) {
      b.squad.delete(serving[out++].id);
      free++;
    }
    // …and everything above the crew joins it, the freshest first.
    let inn = 0;
    while (free > want && inn < rested.length) {
      b.squad.add(rested[inn++].id);
      free--;
    }
    // THE RELIEF: one for one, a hurt ghoul goes back to the trees and a rested one takes its
    // place. The crew is the same size afterwards, so this is not the rule above in another
    // guise — it is which BODIES are on which side of it, and it is the whole of what a player
    // is doing when they pull a ghoul at half health out of the party and send a fresh one.
    //
    // Only at HOME, and that is not a detail: a relief in the field is two lone ghouls walking
    // in opposite directions across a melee map, one of them wounded, and the creep camp between
    // them eats both. `massing` at home is also exactly when a player does it.
    //
    // The lists are sorted, so the exchange is always the worst-off for the best-off and the
    // loop stops of its own accord at the first pair not worth swapping. `out`/`inn` are where
    // the two rules above left off, so nobody is moved twice in one pass.
    if (b.mode === "massing" && !b.afield) {
      const swaps = reliefCount(serving.slice(out).map(health), rested.slice(inn).map(health));
      for (let k = 0; k < swaps; k++) {
        b.squad.delete(serving[out + k].id);
        b.squad.add(rested[inn + k].id);
      }
    }
  }

  /**
   * How many LUMBERJACKS the forest keeps back from the wave — the undead's Ghoul, and nobody
   * else's anything.
   *
   * The BANK's half of it is `undead.ai`'s own rule and its number is the game's: *"the forest
   * keeps however many the LUMBER stock says (10 minus a ghoul per 120 wood) and everything left
   * over attacks"* (undead.ai 205-219). It
   * self-regulates, which is why it is worth taking whole rather than picking a constant: by the
   * time there is a thousand lumber in the bank every ghoul fights. The other half — never more
   * than a THIRD of the ghouls, whatever the bank says — is ours, and is what undead.ai states
   * from the wave's side in its opening branch instead. See `LUMBER_SHARE`, and note that
   * without it this rule read "with nothing banked every ghoul chops", which in an OPENING is
   * the whole army standing in the forest and a hero with nobody to creep with.
   *
   * Without it Computer+ had NO ghoul split at all. `recruit` takes anything that fights, a
   * Ghoul is not `isPeon` and so is a fighter by every test in the sim, and the undead opens
   * with one — so the wave claimed every ghoul the moment it was trained, `captainHeld` kept
   * `applyHarvest` off it, and an undead computer chopped no lumber for the entire match. It is
   * the one race whose lumber comes out of its army, and the one race that has to say so.
   *
   * Asked of the DATA rather than of the race: if this player's ordinary workers can chop
   * (`WorkerState.lumber` — a Peasant, a Peon, a Wisp), nothing has to be held back and the
   * answer is zero. Only a race whose worker cannot — the Acolyte, `uaco` `lumber: false` — ever
   * reaches the formula, so a custom map that gives its acolytes an axe is answered correctly
   * without a list of races anywhere.
   */
  private lumberCrew(b: Brain): number {
    let choppers = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || !u.worker?.lumber) continue;
      if (u.isPeon) return 0; // the ordinary workers chop — this is not that race's problem
      choppers++;
    }
    const rushing = b.profile.tier3Rush && this.tier(b) === 2 && b.ai.count(b.table.halls[2]) < 1;
    return lumberCrew(b.ai.wood(), choppers, rushing);
  }

  /**
   * Look at the enemy — and remember it.
   *
   * Every hostile unit currently under this player's OWN eyes is noted (`AiPlayer.knows`, which
   * for Computer+ is never the fog cheat), and the read taken off that memory is what
   * `buildableMix` re-weights the army against. So the countering is only ever as good as the
   * scouting: an opponent this computer has not looked at is an opponent it does not counter.
   *
   * Skipped entirely at a difficulty that does not counter, since nothing would read it.
   */
  private scoutEnemy(b: Brain): void {
    if (b.profile.counterWeight <= 0) return;
    // Who to pass a sighting on to, worked out once rather than per sighting — see `teammates`.
    const team = this.teammates(b);
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === b.ai.player || u.building) continue;
      // A PLAYER's army, not the map's. `hostileTo` is true of creeps too — and it should be,
      // they are hostile — but a creep camp is not a build order to answer: reading them in
      // made Echo Isles look like a seventy-unit Heavy-armour army before either player had
      // made a soldier, and the whole mix would have been re-weighted against the map.
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (!b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      b.memory.note(u, b.clock);
      for (const other of team) {
        // A sighting is only news to somebody it is an enemy OF. Always true on a team, and
        // not in a free-for-all with a lopsided matrix, where an ally's enemy may be our
        // friend — countering a player we are not fighting is countering nothing.
        if (other.ai.hostileTo(u)) other.memory.note(u, other.clock);
      }
    }
    b.memory.forget(b.clock, b.profile.counterMemory);
    b.enemy = b.memory.read(b.profile.counterShare, (id) => this.host.registry.get(id));
  }

  /**
   * SCOUTING INTELLIGENCE: what one ally has seen, the whole team has seen.
   *
   * Without this, every computer on a team pays for the same scout — three of them each walk a
   * worker into the same base to learn the same thing, and the one that dies on the way (which
   * latches `scoutDone`, see `Brain.scoutId`) plays the rest of the match against an opponent it
   * never looked at. A team that shares what it knows is most of what a team IS, and it is what
   * a person does the moment they see something: they say so.
   *
   * This is NOT a fog bypass, and the distinction is the one the whole file turns on. The
   * sighting being passed on was made through somebody's own eyes — `knows`, and Computer+ never
   * sets `bypassFog` — so what travels here is a fact one player LEARNED, exactly as a typed
   * "they're going gryphons" would be. Nothing is learned that nobody saw.
   *
   * It only runs between COMPUTER+ players, because they are the only ones with a memory to pour
   * into. A human teammate's scouting reaches an AI ally by the engine's own route instead: a
   * melee force grants ALLIANCE_SHARED_VISION, so `AiPlayer.knows` is already looking through
   * the human's units as well as its own, and the loop above notes what it finds there.
   *
   * Timestamped with the RECEIVER's clock rather than the sharer's. They are the same number
   * today (every seat is seated on the same frame), and writing it this way means they do not
   * have to be — a sighting always ages out on the clock of the memory holding it.
   *
   * This half is the ADDRESS BOOK — which computers a sighting travels to. The passing on itself
   * is one line in `scoutEnemy`, where the sighting is made.
   */
  private teammates(b: Brain): Brain[] {
    const me = b.ai.player;
    const out: Brain[] = [];
    for (const other of this.brains) {
      if (other === b || other.gone) continue;
      // A difficulty that does not counter has no use for a sighting and no memory to keep it
      // in — `scoutEnemy` returns before reading one for the same reason (Easy, `counterWeight`).
      if (other.profile.counterWeight <= 0) continue;
      if (this.host.coAllied(me, other.ai.player)) out.push(other);
    }
    return out;
  }

  /** Who the economy may not touch: the army and the scout, in one live set. */
  private hold(b: Brain): void {
    b.held.clear();
    for (const id of b.squad) b.held.add(id);
    if (b.scoutId) b.held.add(b.scoutId);
  }

  /**
   * Go and LOOK.
   *
   * Computer+ never bypasses the fog (see the file header), so this is the only way it can
   * find out about an enemy expansion — `AiPlayer.enemyExpansion` is gated on `knows`, and
   * `knows` for this AI means "under my own eyes". One worker, one tour: round the outside of
   * the nearest enemy's main base, then the other enemy START LOCATIONS, then home
   * (`scoutWaypoint`). It is not replaced when it dies, which is both what a player does and
   * what stops a computer feeding workers to a creep camp.
   *
   * AND IT COMES HOME ALIVE. Three separate rules, because the scout was dying three separate
   * ways: it stands off a base's CENTRE rather than its doorstep (`SCOUT_STANDOFF`), it gives
   * the leg up rather than walking a step that is inside a creep's notice (`CREEP_BERTH`), and
   * it abandons the tour the moment it is shot at or something that shoots comes near
   * (`SCOUT_DANGER`). The third is the one no geometry could have covered: where the scout
   * MEANT to stand says nothing about where the enemy army decided to walk.
   */
  private scoutPass(b: Brain): void {
    if (!b.profile.scout) return;
    if (b.scoutDone && !this.sweepPass(b)) return;
    const scout = b.scoutId ? this.host.world.units.get(b.scoutId) : null;
    if (b.scoutId && (!scout || scout.hp <= 0 || scout.owner !== b.ai.player)) {
      // NOBODY FOLLOWS IT. One scout is sent, ever, and a scout that does not come back is not
      // replaced — which is what a player does, and what stops a computer feeding its economy
      // to the same creep camp one worker at a time. This briefly allowed a second (the map is
      // worth 75 gold, went the argument) and the second walked into whatever killed the first:
      // the tour is the same tour, so the replacement dies at the same camp, and the cost is
      // paid by whoever can least afford it. A WISP is a 120-hitpoint lumberjack whose lumber
      // is credited in the tree it is standing at (docs/night-elf.md), so a night elf lost a
      // third of its forest crew to a walk it had already learnt nothing from.
      //
      // What the AI loses by not looking again is countering, expanding and creeping running
      // off an older read of the enemy — and that is `EnemyMemory`'s whole job, plus a
      // teammate's sightings arriving through `shareIntel`.
      b.scoutId = 0;
      b.scoutDone = true;
      b.scoutGoal = null;
      b.scoutWas = null;
      b.scoutBack = false;
      // …not for the OPENING tour. An expansion sweep is a different walk to different places
      // (`sweepPass`), and it is still worth taking later — just not soon: whatever killed this
      // worker is still out there, so the next one waits twice the usual gap.
      b.sweep = null;
      b.sweepAt = b.clock + 2 * b.profile.sweepEvery;
      return;
    }
    if (!scout) {
      if (b.clock < SCOUT_AT) return;
      const worker = this.freeWorker(b);
      if (!worker) return;
      b.scoutId = worker.id;
      b.scoutLeg = 0;
      b.scoutGoal = null;
      b.scoutWas = { x: worker.x, y: worker.y };
      b.scoutStill = 0;
      b.scoutSince = b.clock;
      b.scoutHp = worker.hp;
      return;
    }
    // IT RUNS AT THE FIRST SCRATCH. A worker has no answer to anything it can meet out there,
    // so the only question a hit raises is whether the tour is worth dying for, and it never
    // is: what is left to look at is worth less than the worker, and a scout that walks home
    // hurt has already delivered everything it saw on the way in. Read off the HP falling
    // rather than off a damage event, because "am I being shot at" is a question the order
    // system cannot answer and a comparison against last pass can.
    //
    // ONLY ONCE IT HAS LEFT, and that clause is not a detail: a rush standing in our own base at
    // the sixtieth second would otherwise end the tour before the worker had taken a step, and
    // a tour ended at home is a tour that never happened. Being shot at at home is the defence
    // pass's business (`defendPass`), not the tour's. It also means the scan below is only ever
    // run by a scout that is actually out.
    const home = b.ai.home();
    const away = Math.hypot(scout.x - home.x, scout.y - home.y) > TOWN_RADIUS;
    if (away) {
      if (scout.hp < b.scoutHp) this.headHome(b);
      // …and it does not wait to be hit when it can see what is coming — see `SCOUT_DANGER`.
      else if (this.scoutInDanger(b, scout)) this.headHome(b);
    }
    b.scoutHp = scout.hp;
    // THE TOUR HAS A DEADLINE — see `SCOUT_TOUR`. Every other way out of this routine is an
    // event, so a tour whose events never arrive holds a worker out of the economy for the
    // rest of the match. Written as "start walking home" rather than as a special case, so it
    // goes back to work exactly as a finished tour does.
    if (b.clock - b.scoutSince >= SCOUT_TOUR) this.headHome(b);
    // …and the WALK HOME has one of its own, because it is a walk and walks can fail. Measured
    // from when the walk STARTED rather than from the tour's start, since the tour can end at
    // any point in it — a scout that turns for home at ninety seconds must not be held to a
    // deadline pinned to the two-and-a-half-minute one it never reached. Past this the worker is
    // simply let go wherever it is standing: an idle worker in the wrong place is worth more
    // than a held one, and the harvest plan will at least give it a job.
    if (b.scoutBack && b.clock - b.scoutBackAt >= SCOUT_HOME_BY) return this.release(b);
    // IS IT ACTUALLY MOVING? The tour only ever advanced on arrival, so a scout that stopped
    // short of a waypoint — wedged behind a building, turned round by a creep it survived, left
    // holding a stale order — stood there for the rest of the match. See `SCOUT_STUCK_AFTER`.
    // Measured against the last position rather than against the order, because "has the order
    // gone stale" is a question no order can answer about itself.
    const moved = b.scoutWas ? Math.hypot(scout.x - b.scoutWas.x, scout.y - b.scoutWas.y) : Infinity;
    if (moved >= SCOUT_PROGRESS) {
      b.scoutWas = { x: scout.x, y: scout.y };
      b.scoutStill = 0;
    } else {
      b.scoutStill += SCOUT_PERIOD;
    }
    const stuck = b.scoutStill >= SCOUT_STUCK_AFTER;
    if (stuck) {
      // Write the waypoint off and take the next one. A leg it cannot reach in eight seconds is
      // a leg something is in the way of, and the tour's whole value is the ones after it.
      b.scoutLeg++;
      b.scoutGoal = null;
      b.scoutWas = { x: scout.x, y: scout.y };
      b.scoutStill = 0;
    } else if (b.scoutGoal) {
      // LOOKING AT a place and GETTING TO it are different questions, and the walk home is the
      // second one. `lookedAt` counts "the next safe step is nowhere" as arrival, which is
      // right for a leg whose whole purpose is the look — and catastrophic for the walk home,
      // where it would release the worker in the middle of the map the first time a camp stood
      // between it and its own base. Home is a place it has to actually reach.
      const there = b.scoutBack
        ? Math.hypot(scout.x - b.scoutGoal.x, scout.y - b.scoutGoal.y) <= SCOUT_ARRIVED
        : (b.sweep && Math.hypot(scout.x - b.scoutGoal.x, scout.y - b.scoutGoal.y) <= SWEEP_LOOK)
          || this.lookedAt(scout, b.scoutGoal);
      if (there) {
        if (b.scoutBack) return this.release(b);
        b.scoutLeg++;
      } else if (scout.order === "move") return; // still walking
    }
    let goal = b.scoutBack ? b.ai.home() : this.scoutWaypoint(b);
    // NO WAYPOINT is two different things and only one of them ends the tour. A tour that has
    // run off the end of its legs is finished; a tour that cannot name leg 0 because there is
    // nothing to look at yet (no start location, no enemy building this player can find) is
    // simply not ready — and latching on THAT, which is what this used to do, switched
    // scouting off for the whole match on the first pass it ran.
    if (!goal) {
      if (b.scoutLeg === 0) { b.scoutGoal = null; return; }
      this.headHome(b);
      goal = b.ai.home();
    }
    b.scoutGoal = goal;
    // THE STEP, in four parts — and the GOAL is unchanged by all of them: the tour still visits
    // what it set out to visit, and what is re-decided every `SCOUT_PERIOD` is only the next
    // stride towards it.
    const creeps = this.liveCreeps();
    // (1) BACK OUT OF WHAT IS ALREADY TOO CLOSE, before anything else is decided.
    //
    // `safeLeg` cannot route round a creep that is already inside the berth of where we stand —
    // it deliberately drops those from the detour (no waypoint avoids them, and leaving them in
    // scores every candidate equally badly), so a scout that has blundered inside a camp's
    // notice is handed a step computed as though that camp were not there, and walks straight
    // on into it. That is the Wisp that "hugged a creep camp and died on the way home", and it
    // is not a walk-home bug: the same hole is on every leg.
    //
    // A player turns and walks OUT. So does this: away from the pooled bearing of everything
    // inside the berth — pooled rather than nearest, so a scout between two of them steps out
    // on one consistent bearing instead of alternating between their two answers — and far
    // enough that the next pass is comfortably clear, at which point `safeLeg` can see the
    // camp again and will arc round it properly.
    //
    // Only once it has left home (`away`), for the same reason the retreat rules are: a camp
    // near our own base must not stop the tour before it starts.
    const out = away ? backOffSpot(scout, creeps, home, CREEP_PASS, this.standable) : null;
    if (out) {
      this.issue(b, { c: "order", unitId: scout.id, order: { kind: "move", ...out }, queued: false });
      return;
    }
    // (2) ROUND the creep camps, not through them — see `safeLeg`. The GOAL is unchanged (the
    // tour still visits what it set out to visit); what is re-aimed is the step taken towards
    // it, which is re-asked every `SCOUT_PERIOD`, so the scout walks an arc round a camp rather
    // than a line into one.
    //
    // ASKED TWICE, and that is the fix for the two reports this routine was left with. `safeLeg`
    // hands back its BEST attempt rather than a guarantee, and against a 900 berth "best" is
    // under 900 surprisingly often — a second camp beside the arc, a cliff on the roomy side.
    // Treating those as "no route" is what left the scout standing still, and standing still is
    // the one position it cannot recover from (see (3)). So the wide arc is an AMBITION: when it
    // does not come back clear, ask again for the clearance that actually matters
    // (`CREEP_PASS`), which is a much easier arc to draw and is still outside the notice of
    // every creep a melee camp is built from.
    let step = safeLeg(scout, goal, creeps, CREEP_BERTH, CREEP_DETOUR, this.standable);
    if (clearance(scout, step, creeps) < CREEP_PASS) {
      step = safeLeg(scout, goal, creeps, CREEP_PASS, CREEP_DETOUR, this.standable);
    }
    // (3) …AND ONLY THEN, ON THE WAY OUT, DOES IT TAKE NO FOR AN ANSWER. A step that cannot even
    // keep `CREEP_PASS` is a step into a camp's notice, and the scout does not take it. (1) has
    // already put us clear of everything, so this is only ever about the ground ahead.
    //
    // IT WAITS; IT DOES NOT BURN THE LEG. Giving the leg up here is what made the tour
    // evaporate: nothing about the position changes when the scout stands still, so the very
    // next pass re-decided the same refusal for the NEXT leg, half a second later, and the
    // whole itinerary was spent in about a second and a half. `SCOUT_STUCK_AFTER` is the right
    // answer to "this waypoint is not happening": eight seconds of no progress writes ONE leg
    // off, at a rate a tour survives. Even that is only tolerable because (2) makes reaching
    // here rare — three legs written off eight seconds apart is still a scout that turned for
    // home from the middle of the map having seen nothing, which is what was reported twice.
    //
    // THE WALK HOME IS EXEMPT, and it has to be. There is no next leg to fall through to and no
    // watchdog that can help — it writes off a waypoint, and the waypoint was never the problem
    // — so refusing here meant refusing to move at all, for ever, which is the "all the scouts
    // froze in the middle of the map" report. Between walking past a camp and standing in the
    // open until the match ends, a player walks past the camp; (1) is what keeps that honest,
    // and the retreat rule above is already pointed at home if it costs a hit.
    if (!b.scoutBack && clearance(scout, step, creeps) < CREEP_PASS) return;
    // (4) A STEP OF NOWHERE IS NOT AN ORDER. `standOff` clamps a goal that is itself inside a
    // creep's berth back to "do not move" (which is the honest answer for a leg whose whole
    // purpose was to approach that goal), and a camp parked near our own base makes it the
    // answer for HOME too — so the walk home was ordered to the spot it was already standing
    // on, completed instantly, and re-decided identically next pass. Walking straight at the
    // hall and letting the pathfinder deal with it is the right trade here for the same reason
    // (3)'s exemption is.
    const stride = Math.hypot(step.x - scout.x, step.y - scout.y);
    const aim = b.scoutBack && stride < SCOUT_STRIDE ? goal : step;
    this.issue(b, { c: "order", unitId: scout.id, order: { kind: "move", ...aim }, queued: false });
  }

  /**
   * Is something that could kill the scout within `SCOUT_DANGER` of it?
   *
   * A PLAYER's armed unit — the enemy army walking out to meet it, a tower that went up while
   * it was looking. A worker is not a threat (it is what the scout itself is) and neither is an
   * unarmed building, or the tour would abandon itself on the first Farm it saw.
   *
   * **CREEPS ARE NOT ASKED ABOUT HERE**, and leaving them in was what made the whole tour
   * pointless: a melee map's camps sit on exactly the ground between two bases, `safeLeg` gives
   * them a 900 berth but hands back its BEST attempt rather than a guarantee, and 700 of best
   * effort is a very ordinary result — so the scout turned round and went home on the first
   * camp it walked past, every game, usually before it had seen anything. Creeps already have
   * two rules of their own and they are the right two: the berth arcs the route round them
   * (`safeLeg`, re-asked twice a second), and if one does acquire the scout anyway its health
   * goes down and `scoutPass`'s first rule sends it home. What this rule is FOR is the thing no
   * berth can be computed against — a player's army, which chose to be there.
   *
   * Gated on `knows` like everything else this AI decides on: at 700 the scout's own eyes
   * (sight 800) already cover it, so this is honest by construction rather than by promise —
   * but saying it in the code means a later change to the radius cannot quietly turn it into
   * a fog bypass.
   */
  private scoutInDanger(b: Brain, scout: SimUnit): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === b.ai.player || u.weapons.length === 0) continue;
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue; // see above
      if (u.isPeon || !b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      if (Math.hypot(u.x - scout.x, u.y - scout.y) <= SCOUT_DANGER) return true;
    }
    return false;
  }

  /**
   * Tour over: WALK HOME. Not "released", and not one move order either.
   *
   * This used to fire a single `safeStep` toward home and latch `scoutDone` on the same line,
   * and both halves of that were wrong in the same way — the tour stopped being managed at the
   * exact moment the scout still had the whole map to cross:
   *
   *  • `safeStep` hands back a STEP, and when a camp is on the way that step is a detour
   *    waypoint thrown out SIDEWAYS from the line home. So the order the scout was released
   *    with was not "go home" at all: it was "walk to a point in the middle of the map", and
   *    that is where the worker stopped and where the harvest plan then found it. That is the
   *    "they came back and started chopping miles from the hall" report — the scout never came
   *    back at all.
   *  • Nothing re-asked the route, so every creep camp the walk home passed was passed blind.
   *    The way OUT was arc'd round camps twice a second and the way BACK was a straight line
   *    through them, which is the "scouts don't avoid creeps on the way home" report, and it is
   *    the more expensive direction: a scout that dies on the way out has at least looked.
   *
   * So the walk home is a LEG like any other. It keeps the scout `held` (the economy may not
   * re-task a worker that is halfway across the map), it is re-aimed every `SCOUT_PERIOD`
   * through the same `safeLeg` arcs, and the worker is handed back to the harvest plan only by
   * `release`, standing at its own hall, where the plan is good at placing it.
   *
   * Idempotent: the deadline and both retreat rules re-fire every pass while the scout is on
   * its way, and a second call must not restart the leg it is already walking.
   */
  private headHome(b: Brain): void {
    if (b.scoutBack) return;
    b.scoutBack = true;
    b.scoutBackAt = b.clock;
    b.scoutGoal = null;
    b.scoutStill = 0;
  }

  /** Home, or out of patience: hand the worker back to the economy — and put the next
   *  expansion sweep on the clock (`sweepPass`). */
  private release(b: Brain): void {
    b.scoutId = 0;
    b.scoutDone = true;
    b.scoutGoal = null;
    b.scoutWas = null;
    b.scoutBack = false;
    b.sweep = null;
    b.sweepAt = b.clock + b.profile.sweepEvery;
  }

  /**
   * GO AND LOOK AGAIN — at the mines an opponent could have taken since.
   *
   * The opening tour looks at the enemy MAINS, which a melee player is handed anyway; an
   * expansion is the one thing a scout can find out that the map does not say, and it goes up
   * minutes after that tour is home. So every `PlusProfile.sweepEvery` the same machinery walks
   * a worker round up to `SWEEP_STOPS` mines (`sweepStops`), with every rule the tour has — the
   * arcs round the camps, the retreat at the first scratch, the deadline, the walk home — and
   * whatever it sees there lands in `Brain.halls` through the army pass's own `noteHalls`.
   *
   * Starts a sweep and returns true when one is due and there is somewhere worth looking; false
   * otherwise, which leaves `scoutPass` idle exactly as a finished tour always did.
   */
  private sweepPass(b: Brain): boolean {
    if (b.clock < b.sweepAt) return false;
    const stops = this.sweepStops(b);
    if (!stops.length) {
      b.sweepAt = b.clock + b.profile.sweepEvery / 2; // nothing to look at yet — ask again soon
      return false;
    }
    b.sweep = stops;
    b.sweepAt = Infinity; // re-armed by `release`, or by the scout dying
    b.scoutDone = false;
    b.scoutId = 0;
    b.scoutLeg = 0;
    b.scoutGoal = null;
    b.scoutBack = false;
    return true;
  }

  /**
   * The mines worth a sweep, in walking order: every mine that is not a start location's own
   * (`SWEEP_START_MINE`), not ours, not already known to be taken (`Brain.halls`), not looked at
   * inside the last `sweepEvery`, and no longer guarded (`SWEEP_GUARD` — a live camp on a mine
   * means nobody has taken it). The `SWEEP_STOPS` NEAREST AN ENEMY START are kept, since that is
   * where a player expands to first, and then walked nearest-first from home.
   */
  private sweepStops(b: Brain): Array<{ x: number; y: number }> {
    const world = this.host.world;
    const me = b.ai.player;
    const starts = this.host.startLocations();
    const foes = starts.filter((st) => st.player !== me && !this.host.coAllied(me, st.player));
    if (!foes.length) return [];
    const ours: Array<{ x: number; y: number }> = [];
    for (const u of world.units.values()) {
      if (u.hp > 0 && u.building && u.owner === me && (u.depotGold || world.hauntsMines(u.typeId))) ours.push(u);
    }
    const creeps = this.liveCreeps();
    const halls = [...b.halls.values()];
    const near = (p: { x: number; y: number }, list: ReadonlyArray<{ x: number; y: number }>, r: number): boolean =>
      list.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= r);
    const picks: Array<{ x: number; y: number; d: number }> = [];
    for (const m of world.mines.values()) {
      if (m.gold <= 0 || m.entangledBy && world.units.get(m.entangledBy)?.owner === me) continue;
      if (near(m, starts, SWEEP_START_MINE) || near(m, ours, SWEEP_START_MINE / 2)) continue;
      if (near(m, halls, SWEEP_START_MINE / 2) || near(m, creeps, SWEEP_GUARD)) continue;
      const seen = b.minesSeen.get(m.id);
      if (seen !== undefined && b.clock - seen < b.profile.sweepEvery) continue;
      const d = Math.min(...foes.map((st) => Math.hypot(m.x - st.x, m.y - st.y)));
      picks.push({ x: m.x, y: m.y, d });
    }
    picks.sort((p, q) => p.d - q.d);
    const chosen = picks.slice(0, SWEEP_STOPS);
    // Walked as a route rather than in priority order: nearest to where the worker is, each leg.
    const route: Array<{ x: number; y: number }> = [];
    let at = b.ai.home();
    while (chosen.length) {
      let k = 0;
      for (let i = 1; i < chosen.length; i++) {
        if (Math.hypot(chosen[i].x - at.x, chosen[i].y - at.y) < Math.hypot(chosen[k].x - at.x, chosen[k].y - at.y)) k = i;
      }
      const [next] = chosen.splice(k, 1);
      route.push({ x: next.x, y: next.y });
      at = next;
    }
    return route;
  }

  /**
   * Has the scout LOOKED at this leg — which is not the same question as "has it stood on it".
   *
   * Two ways to have looked, and the second is the one the tour needs. Standing within
   * `SCOUT_ARRIVED` of the waypoint is the obvious one. The other is standing as close to it as
   * the creeps guarding it allow: `safeStep` stands the walk OFF a camp sitting on the
   * destination rather than walking into it (see `standOff`), so a leg something has camped on
   * hands back a step of nowhere once the scout has reached the edge of the berth. Reading that
   * as arrival is what makes standing off a decision instead of a stall: without it the scout
   * stood at the edge of the camp doing nothing until `SCOUT_STUCK_AFTER` wrote the leg off
   * eight seconds later, every leg, every game.
   */
  private lookedAt(scout: SimUnit, goal: { x: number; y: number }): boolean {
    if (Math.hypot(scout.x - goal.x, scout.y - goal.y) <= SCOUT_ARRIVED) return true;
    const step = this.safeStep(scout, goal);
    return Math.hypot(scout.x - step.x, scout.y - step.y) <= SCOUT_ARRIVED;
  }

  /**
   * The next step towards `to` that does not walk into a creep camp.
   *
   * `safeLeg` does the geometry; this is the half that has the host and can say where the creeps
   * are. Only ones still ALIVE count — a cleared camp is ground — and their positions are map
   * data rather than anything this player has had to see (the AI is on the authority's side of
   * the fog for creep camps exactly as the engine always was; `AiPlayer.creepCamp` reads the
   * same table).
   *
   * EVERY CREEP, not the camp's centre, and that one word is most of why the berth was not
   * working. A camp is a CLUSTER — `CreepCamps` links guard posts up to `CAMP_LINK` (600) apart
   * and hands back their centroid (src/game/minimapView.ts) — so a six-Gnoll camp spans a good
   * 1200, and giving its CENTRE a 900 berth walks the scout 300 from the Gnoll on the near edge.
   * That is well inside `MiscGame` AcquisitionRange, one of them shouts (`CreepCallForHelp`) and
   * the whole camp comes. Asking the same 900 of each creep in turn is the berth the constant
   * always claimed to be.
   *
   * Their CURRENT position rather than their guard post, because a creep chasing something else
   * is a creep whose acquisition circle has moved with it.
   */
  private safeStep(from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
    return safeLeg(from, to, this.liveCreeps(), CREEP_BERTH, CREEP_DETOUR, this.standable);
  }

  /**
   * COULD A GROUND UNIT STAND THERE — the map's own answer, for the waypoint geometry.
   *
   * Two questions and both are needed. `walkable` is the terrain and everything stamped on it
   * (a cliff, water, a tree, a building); `playable` is the map's BOUNDARY, which is a separate
   * bit (`Unflyable`, 0x04 — see docs/unplayable-area.md) and is set on nothing else. A point
   * in the unplayable margin can be perfectly walkable ground, so asking only the first would
   * still let an arc be thrown into the strip beyond the world's edge.
   *
   * Bound as a field rather than written as a method so it can be handed to `safeLeg` and
   * `backOffSpot` — which are pure geometry and must stay that way — without a wrapper closure
   * being allocated on every scout pass.
   */
  private readonly standable = (x: number, y: number): boolean => {
    const grid = this.host.world.grid;
    const [cx, cy] = grid.worldToCell(x, y);
    return grid.walkable(cx, cy) && grid.playable(cx, cy);
  };

  /** Every creep still standing, as points — the haystack `safeStep` and `scoutPass` both
   *  measure a berth against. See `safeStep` for why it is every MEMBER and not the camp. */
  private liveCreeps(except?: { x: number; y: number } | null): Array<{ x: number; y: number }> {
    const creeps: Array<{ x: number; y: number }> = [];
    for (const camp of this.host.creepCamps()) {
      for (const id of camp.members) {
        const c = this.host.world.units.get(id);
        if (!c || c.hp <= 0) continue;
        // THE CREEPS AT THE DESTINATION ARE NOT AN OBSTACLE — see `MARCH_DIRECT`. `safeLeg`
        // stands a leg OFF anything within a berth of where it ends (`standOff`), so leaving
        // the objective's own camp in the haystack would stop the wave a berth short of the very
        // thing it was sent to kill, every pass, for ever. `MARCH_GOAL_CAMP` is how far that
        // camp reaches. The scout passes nothing here and is unaffected: nothing sends a scout
        // AT a camp.
        if (except && Math.hypot(c.x - except.x, c.y - except.y) <= MARCH_GOAL_CAMP) continue;
        creeps.push({ x: c.x, y: c.y });
      }
    }
    return creeps;
  }

  /**
   * THE ITINERARY: every enemy START LOCATION, nearest to us first.
   *
   * This is what a melee player's first worker walks, and it is the map's own list rather
   * than anything this player has had to see — `PlusHost.startLocations` says at length why
   * reading it is not a fog bypass (`AiPlayer.knows` already exempts the enemy main for
   * exactly the same reason, and the classic AI's waves have always walked to them).
   *
   * Ordered by distance from HOME rather than from the scout, so the list a leg is indexed
   * into does not reshuffle underneath the tour as the worker walks along it.
   */
  private scoutStops(b: Brain): Array<{ x: number; y: number }> {
    const me = b.ai.player;
    const home = b.ai.home();
    return this.host.startLocations()
      .filter((s) => s.player !== me && !this.host.coAllied(me, s.player))
      .map((s) => ({ x: s.x, y: s.y, d: Math.hypot(s.x - home.x, s.y - home.y) }))
      .sort((p, q) => p.d - q.d)
      .map(({ x, y }) => ({ x, y }));
  }

  /**
   * The tour: around the OUTSIDE of the nearest enemy's main base, then the OTHER enemy start
   * locations.
   *
   * The first `SCOUT_RING_LEGS` legs are points on a ring of `SCOUT_STANDOFF` about that base's
   * centre — never the centre itself, which is the middle of somebody's army. The first is on
   * the bearing the scout is already coming from (our home), because that is the side it
   * reaches first and walking round to a far side to begin is a walk past the whole base; the
   * next two step off it by `SCOUT_ARC` either way, so the base is looked at from three angles
   * on the side it arrived from.
   *
   * THEN THE OTHER START LOCATIONS, and this replaces the GOLD MINES the tour used to finish
   * on. Two things were wrong with the mines and only one of them was tuning:
   *
   *  • A melee map's gold mines are GUARDED, every one of them. The tour therefore ended by
   *    aiming a lone worker at a creep camp — `standOff` was written to stop it walking all
   *    the way in, but a leg whose whole purpose is to approach a camp is a leg spent standing
   *    at the edge of one, and every pass that misjudged the berth was paid for with the scout.
   *  • They are not what the scout is FOR. What a person wants out of the first worker is the
   *    opponents' bases — who is where, what race, what they have built — and on a melee map
   *    that is precisely the start locations. An expansion is read off the same walk anyway:
   *    an enemy hall standing somewhere the map promised nobody is what `AiPlayer.knows` and
   *    `enemyExpansion` are looking for, and the route between two start locations passes the
   *    ground between them.
   *
   * Each of them is STOOD OFF exactly as the first base is (`scoutRing` leg 0), so the rule
   * "a scout looks at a base, it does not walk into one" holds for the whole tour and not only
   * for its opening.
   */
  private scoutWaypoint(b: Brain): { x: number; y: number } | null {
    // An expansion sweep walks its own legs — the mines themselves (`sweepStops`).
    if (b.sweep) return b.sweep[b.scoutLeg] ?? null;
    const home = b.ai.home();
    const stops = this.scoutStops(b);
    // A custom map with no start locations to read, or a lobby that named none: fall back to
    // whatever enemy building this player can name, and the ring is then the whole tour.
    let base: { x: number; y: number } | null = stops[0] ?? null;
    if (!base) {
      const found = b.ai.enemyBase();
      base = found ? { x: found.x, y: found.y } : null;
    }
    if (!base) return null;
    if (b.scoutLeg < SCOUT_RING_LEGS) return scoutRing(base, home, b.scoutLeg);
    // Leg SCOUT_RING_LEGS is the SECOND start location — the first one is what the ring was
    // drawn round — and so on until the map runs out of enemies, which ends the tour.
    const next = stops[b.scoutLeg - SCOUT_RING_LEGS + 1];
    return next ? scoutRing(next, home, 0) : null;
  }

  /**
   * A worker with nothing important in its hands — who gets sent to go and look.
   *
   * "Off the field" rather than `inMine` alone (`isOffField`, the sim's own answer): a Wisp
   * inside an Entangled Gold Mine and a Peon inside a Burrow are as busy as a Peasant down a
   * shaft, and pulling one of THEM out to walk across the map is the same mistake
   * `AiPlayer.freeWorker` made with the builder.
   *
   * THE SPARE FIRST, THEN THE FOREST, AND THE GOLD CREW LAST — a preference and not a filter,
   * because a player with nothing but miners still sends one. It used to be "the first worker
   * this player owns", with a comment claiming a scout comes off the trees, and on three races
   * that comment happened to be true: a gold worker is inside the shaft or inside the Entangled
   * Gold Mine, so `isOffField` had already skipped it and the first body left standing was a
   * lumberjack.
   *
   * THE UNDEAD IS THE RACE THAT BREAKS IT, and it breaks it completely. An Acolyte does not go
   * anywhere — it kneels in a ring in the OPEN around a Haunted Gold Mine (`Abgm`,
   * docs/undead.md), so it is on the field by every test this had, and the first Acolyte in the
   * world's own iteration order is Acolyte number one, a member of the crew of five. The tour
   * therefore took a fifth of the undead's entire income and left the SIXTH Acolyte — the spare
   * the build ladder trains for exactly this (`SPARE_WORKERS`, plan.ts: *"the one a player keeps
   * out of the mine to put up buildings with and to send to go and look"*) — standing in the
   * base for the whole match. `onGold` is what closes that hole, and it asks the question the
   * undead's way as well as everybody else's.
   *
   * A WORKER THAT IS MENDING IS NOT A SPARE either, and it looks like the best one there is: it
   * holds no harvest order and is standing still in the middle of the base. So the tour was
   * handed the crew off a damaged building — `applyRepairs` hired a replacement on the next
   * pass and the tour would have taken that one too, had it not already left — which is the
   * same hole `AiPlayer.freeWorker` had on the BUILD side. Last, not banned: a player whose
   * every worker is on a job still sends one.
   */
  private freeWorker(b: Brain): SimUnit | null {
    let spare: SimUnit | null = null;
    let chopper: SimUnit | null = null;
    let miner: SimUnit | null = null;
    let mending: SimUnit | null = null;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || !u.isPeon) continue;
      if (u.buildPending || u.constructing || isOffField(u)) continue;
      if (b.held.has(u.id)) continue; // already the scout, or standing in the wave
      if (u.repair) mending ??= u;
      else if (onGoldDuty(u)) miner ??= u;
      else if (u.order === "harvest" || u.order === "return") chopper ??= u; // a haul home is still the axe
      else spare ??= u;
    }
    return spare ?? chopper ?? miner ?? mending;
  }



  /**
   * Something is in one of our towns.
   *
   * The DELAY is the difficulty: `defendDelay` is fifteen seconds on Easy and one on Insane, so
   * the same raid gets you four workers against one computer and nothing against another. Once
   * it does look up, everything comes home — including a wave that was halfway to the enemy,
   * because a base is worth more than a trade.
   */
  private defendPass(b: Brain): boolean {
    const threat = this.nearestThreat(b);
    if (!threat) {
      b.threatSince = -1;
      // A scroll already being read cannot be taken back ("under no circumstances can the town
      // portal be aborted once started"), so only a GATHER is called off with the threat.
      if (b.recall) this.endRecall(b);
      return false;
    }
    if (b.threatSince < 0) b.threatSince = b.clock;
    if (b.clock - b.threatSince < b.profile.defendDelay) return false;
    if (b.mode !== "defending") {
      this.setMode(b, "defending"); // …which zeroes the re-issue clock, so the turn is immediate
      b.target = null;
    }
    // …by SCROLL, when the army is too far away to walk — see `RECALL_FAR`.
    if (this.recallPass(b, threat)) return true;
    this.recommit(b, threat.x, threat.y);
    return true;
  }

  /**
   * COME HOME BY SCROLL — the base is under attack and the army is out on the map.
   *
   * Three phases, one per army pass, and the pass returns true for as long as it owns the army
   * (so `defendPass` does not send the same soldiers WALKING home over the top of it):
   *
   *  1. **Decide.** The captain (`squadHero`) holds a Scroll of Town Portal it could press now
   *     and is more than `RECALL_FAR` from the invader. Nothing else is asked: this is the one
   *     trip the scroll is for (see `answerCall`, where the same scroll is spent on an ALLY's
   *     base for the same reason).
   *  2. **Gather.** Every soldier that is not already home is walked AT the hero, and the hero
   *     is stopped where it is, so the circle closes on a point that is not moving. The scroll
   *     is read as soon as every one of them will be inside `RECALL_INNER` of its `Area1` by the
   *     time the channel ends (`recallComing`) — which on a party that was already marching
   *     together is the very first pass — or at `RECALL_PATIENCE` with `RECALL_QUORUM` of them,
   *     or at `RECALL_DEADLINE` with whoever made it.
   *  3. **Channel.** The hero is rooted and invulnerable for `Cast1`; the stragglers keep
   *     walking in, because the scroll counts the units standing in the circle at the END of the
   *     wait. When the channel is over the recall is over, and `defendPass` takes the army —
   *     now standing at the hall nearest the invader — straight at it.
   *
   * The units already defending are left to fight: a soldier within `TOWN_RADIUS` of the
   * invader is attack-moved onto it rather than called out to the hero to be carried home.
   *
   * The scroll is AIMED at the invader, and `SimWorld.nearestHall` resolves that to our hall
   * nearest it — so an expansion under siege is where the army lands, not the main.
   */
  private recallPass(b: Brain, threat: SimUnit): boolean {
    const world = this.host.world;
    if (!b.recall) {
      if (b.clock < b.recallNext) return false;
      const hero = this.squadHero(b);
      if (!hero || isOffField(hero) || hero.portalLeft > 0) return false;
      if (Math.hypot(hero.x - threat.x, hero.y - threat.y) <= RECALL_FAR) return false;
      if (!b.items.portalReach(hero)) return false;
      b.recall = { heroId: hero.id, since: b.clock, readAt: -1 };
    }
    const r = b.recall;
    const hero = world.units.get(r.heroId);
    if (!hero || hero.hp <= 0 || hero.owner !== b.ai.player) return this.endRecall(b);
    if (r.readAt >= 0) {
      // READ: gather for as long as the channel runs, then hand the army back to `defendPass`.
      if (hero.portalLeft <= 0) return this.endRecall(b);
      this.recallGather(b, hero, threat, Infinity);
      return true;
    }
    const reach = b.items.portalReach(hero);
    if (!reach) return this.endRecall(b); // spent, sold, dropped or on cooldown — walk instead
    const { coming, total } = this.recallGather(b, hero, threat, reach.area * RECALL_INNER, reach.wait);
    if (!this.recallReady(b, hero, r.since, coming, total)) return true;
    if (!b.items.portalTo(hero, threat.x, threat.y)) return this.endRecall(b);
    r.readAt = b.clock;
    return true;
  }

  /**
   * Is the gather DONE — may the scroll be read now? Every soldier will make the circle, or
   * `RECALL_QUORUM` of them after `RECALL_PATIENCE`, or whoever made it by `RECALL_DEADLINE`.
   * Until then the hero is held still, so the circle closes on a point that is not moving — a
   * hero that is WALKING is stopped; one that is swinging at something is left to swing where
   * it stands. Shared by both trips the scroll is spent on (`recallPass`, `helpPortalPass`).
   */
  private recallReady(b: Brain, hero: SimUnit, since: number, coming: number, total: number): boolean {
    const waited = b.clock - since;
    const ready = coming >= total
      || (waited >= RECALL_PATIENCE && coming >= total * RECALL_QUORUM)
      || waited >= RECALL_DEADLINE;
    if (!ready && (hero.order === "move" || hero.order === "attackmove" || hero.order === "patrol" || hero.order === "follow")) {
      this.issue(b, { c: "order", unitId: hero.id, order: { kind: "stop" }, queued: false });
    }
    return ready;
  }

  /**
   * Walk every soldier of this wave that is not already defending AT the hero, and count how
   * many of them will be inside `reach` of it when a `wait`-second channel ends. The units
   * within `TOWN_RADIUS` of the invader are the defence itself and are sent AT the invader
   * instead — as is one that is simply NEARER the invader than the hero (a soldier left at home,
   * a straggler already on the road back), which the scroll could only carry away from the
   * fight. Neither is in the count, since the scroll has nothing to do for them.
   *
   * On a trip to an ALLY (`helpPortalPass`) the "invader" is the spot the help is needed at, and
   * the rule reads the same: a soldier already nearer the fight than the hero walks to it.
   */
  private recallGather(
    b: Brain, hero: SimUnit, threat: { x: number; y: number }, reach: number, wait = 0,
  ): { coming: number; total: number } {
    let coming = 0;
    let total = 0;
    for (const u of this.squadUnits(b)) {
      if (u.id === hero.id || u.hp <= 0 || u.isPeon || isOffField(u)) continue;
      const toThreat = Math.hypot(u.x - threat.x, u.y - threat.y);
      const d = Math.hypot(u.x - hero.x, u.y - hero.y);
      if (toThreat <= TOWN_RADIUS || toThreat < d) {
        if (this.recovering(u)) continue; // healing in the base — `commit` leaves it alone too
        if (u.order === "attackmove" && Math.hypot(u.amDestX - threat.x, u.amDestY - threat.y) <= REISSUE_SLACK) continue;
        if (u.targetId) continue; // already swinging at somebody in the base
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "attackmove", x: threat.x, y: threat.y }, queued: false });
        continue;
      }
      total++;
      if (d - u.speed * wait * RECALL_PACE <= reach) coming++;
      // Close enough to be taken whatever it does: left alone, so it is not jammed into the
      // crowd at the hero's feet. Otherwise walked in — a MOVE, not an attack-move, because a
      // soldier that stops to trade blows on the way is the one the scroll leaves behind.
      if (d <= reach * 0.5) continue;
      const goal = moveGoal(u);
      if (goal && Math.hypot(goal.x - hero.x, goal.y - hero.y) <= REISSUE_SLACK) continue;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: hero.x, y: hero.y }, queued: false });
    }
    return { coming, total };
  }

  /** The recall is over — read and landed, or abandoned. Always `false`, so a caller can hand
   *  the army straight back to `defendPass` with `return this.endRecall(b)`; and the re-issue
   *  clock is zeroed so the defence's first order goes out on this very pass. */
  private endRecall(b: Brain): false {
    b.recall = null;
    b.recallNext = b.clock + RECALL_RETRY;
    b.reissueIn = 0;
    return false;
  }

  /**
   * ENGAGE, OR GO HOME — but never walk past an army.
   *
   * See `CONTACT_LOOK` for the report and for why nothing already here covered it: every other
   * rule about an enemy army is about a PLACE (our towns) or about a fight already joined.
   *
   * Four states, in the order they are asked:
   *
   *  · **At home** — `defendPass` owns the base and has already run. Nothing here.
   *  · **Nothing in front of us** — the clock is cleared, and that is what makes the dwell below
   *    a REACTION rather than a cooldown.
   *  · **Already going for them** — the aim is kept fresh on their centre and `attacking` is
   *    left to run. This is the branch that stops the rule fighting itself: a decision re-taken
   *    every pass would call `setMode` every pass, which zeroes the re-issue clock, which
   *    re-paths the whole army twice a second (see `recommit`).
   *  · **A decision.** Priced by `armyPower` on both sides — the same metric plus/power.ts
   *    prices a creep camp by, over the bodies each side actually has in the field — and it is
   *    only ever taken once the difficulty has had time to NOTICE (`defendDelay`, the same dwell
   *    an easy computer takes to look up when something walks into its base).
   *
   * Creeps are deliberately not in it. A camp on the way is what `marchAim` walks round and what
   * `creepTarget` prices; this is about the other player, whose army chases, reinforces and is
   * the reason a wave is out at all.
   */
  private contactPass(b: Brain): boolean {
    if (b.mode === "retreating" || b.mode === "defending") return false;
    const anchor = this.armyAnchor(b) ?? this.squadCentre(b);
    if (!anchor) return false;
    const home = b.ai.home();
    if (Math.hypot(anchor.x - home.x, anchor.y - home.y) <= TOWN_RADIUS) {
      b.contactSince = -1;
      return false;
    }
    const foes: SimUnit[] = [];
    let cx = 0;
    let cy = 0;
    // MEASURED AGAINST THE WHOLE COLUMN, not only against the captain — see `armyFrame`.
    const frame = this.armyFrame(b, anchor);
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon || u.owner === b.ai.player) continue;
      // A PLAYER's soldier, seen with our own eyes. Creeps and neutral hostiles are not an
      // army — they stand where they stand — and `knows` is what keeps this on our side of the
      // fog, exactly as `scoutEnemy` is.
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      // How far off, before who — see `enemyNear`. `knows` is a fog-grid lookup and `hostileTo`
      // an alliance one, and this walks every unit in the world on every army pass.
      if (!inContact(frame, u.x, u.y)) continue;
      if (isCopy(u)) continue; // a picture of an army is not one (docs/illusions.md)
      if (!b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      foes.push(u);
      cx += u.x;
      cy += u.y;
    }
    if (!foes.length) {
      b.contactSince = -1;
      return false;
    }
    cx /= foes.length;
    cy /= foes.length;
    // A BASE BEING RAZED IS NOT A FIELD FIGHT. Its defenders are "in contact" with the wave
    // wherever in the base they stand — `CONTACT_LOOK` is wider than most bases — and re-aiming
    // the wave at their centre is walking it past every building to wherever they fell back to:
    // exactly the chase the developer ruled out (*"continue attacking the buildings and work its
    // way inside instead of chasing the enemy's units deep into the enemy's base"*). The wave
    // keeps its building; the defenders that come OUT are fought where they meet it (`commit`'s
    // `deepIn`), and a fight going badly is still `fightLost`'s to call.
    if (this.assaulting(b)) {
      b.contactSince = -1;
      return false;
    }
    if (b.mode === "attacking" && !b.creeping && b.target
        && Math.hypot(b.target.x - cx, b.target.y - cy) <= CONTACT_LOOK) {
      b.target.x = cx;
      b.target.y = cy;
      return false; // already committed to them — `attacking` runs
    }
    if (b.contactSince < 0) b.contactSince = b.clock;
    if (b.clock - b.contactSince < b.profile.defendDelay) return false;
    b.contactSince = -1;
    // …and in the first six minutes the TOWERS they are standing under are part of what we would
    // be fighting (`EARLY_PRESERVE`): a defence that has fallen back under its Guard Towers is
    // not the same fight as one standing in the open.
    const theirs = this.preserving(b) ? this.powerWithTowers(foes, this.towersOnUs(b)) : this.powerOf(foes);
    // …and in the FINAL FIGHT there is nothing to walk home to — no income will ever rebuild what
    // a retreat saves, so whatever is in front of the army is the fight (`noteMinedOut`).
    if (b.finalSince >= 0 || theirs * CONTACT_ENGAGE <= this.powerOf(this.squadUnits(b))) {
      // Remember the base this wave was on its way to, if it was — see `Brain.resume`.
      if (b.mode === "attacking" && !b.creeping && b.target?.id) b.resume = { ...b.target };
      b.creeping = false;
      b.vanguardDone = false;
      b.target = { id: 0, x: cx, y: cy };
      this.setMode(b, "attacking");
      this.commit(b, cx, cy);
      return true;
    }
    // Outgunned: home, which is where the towers and the production are. `"player"` so the
    // hero's Scroll of Town Portal is on the table — this is exactly the retreat it is for
    // (`ItemCtx.portalWorthIt`), and the one thing a creep camp's is not.
    this.retreat(b, "player");
    return true;
  }

  /**
   * DID WE JUST WIN A FIGHT? — and if so, what the win is spent on (`rollWin`): the loser's
   * base (`pressOn`), the next mine (`expandOnWin`, which leaves `Brain.wonAt` for the expansion
   * row in plus/plan.ts to spend), or nothing special.
   *
   * Reported: the night elf "rarely expands", and the moment it most obviously should have was
   * straight after beating the other army — the enemy wiped, fled or Town-Portalled out, and
   * ours standing on the field with nothing in front of it. That is when a ladder player takes
   * the next mine: the one army that could have punished a hall standing exposed at a rock has
   * just been sent home, and it is minutes before it is back.
   *
   * What counts as a FIGHT is contact with a PLAYER's soldiers — the same filter and the same
   * frame `contactPass` measures a meeting by (`armyFrame`/`inContact`: every body in the wave,
   * not only the captain; no creeps, no workers, no buildings, no illusions, nothing the fog
   * hides) — whose power was at least `WON_MIN_SHARE` of ours at some point. A lone scout
   * wandering past is not a fight and walking it off is not a victory.
   *
   * What counts as WINNING is that fight ending with THEM gone and US not, and "us not" is three
   * tests, each of which a live match failed without (Echo Isles, an Insane night elf against a
   * human, seed 3 — both armies creeping the same camp, and BOTH read as having won it):
   *
   *  · WE HOLD THE FIELD: our anchor is still within `CONTACT_LOOK` of where their army was last
   *    seen. Contact also ends when WE leave — the night elf's hero read its Scroll of Town
   *    Portal out of that fight, the column lost contact from the other end of the map, and it
   *    "won". Their army fleeing, teleporting out or dying all leave us standing there; ours
   *    doing any of those does not.
   *  · WE STILL HAVE AN ARMY: at least `WON_KEEP` of the power we brought into it (`ours`). The
   *    same army walked into the human's base with twelve and came out with three healthy ones,
   *    which the hit-point share alone scores as a fine day.
   *  · …and what is left is not on its last legs: `WON_HEALTH` of its own hit points.
   *
   * A fight we broke off (`retreating`) ends the reading with no verdict — that is a loss, or at
   * best a draw, and neither is a reason to expand. The camp fights are deliberately not in it:
   * a creep camp is the routine, and the expansion clock already knows about those.
   */
  private victoryPass(b: Brain): void {
    if (b.mode === "retreating") {
      b.battle = null;
      return;
    }
    const anchor = this.armyAnchor(b) ?? this.squadCentre(b);
    if (!anchor) {
      b.battle = null;
      return;
    }
    const frame = this.armyFrame(b, anchor);
    const foes: SimUnit[] = [];
    let fx = 0;
    let fy = 0;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon || u.owner === b.ai.player) continue;
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (!inContact(frame, u.x, u.y)) continue;
      if (isCopy(u) || !b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      foes.push(u);
      fx += u.x;
      fy += u.y;
    }
    const mine = this.powerOf(this.squadUnits(b));
    // WHICH OF THEIR HEROES WENT DOWN IN FRONT OF US — asked before the scan below decides
    // anything, because a hero that died since the last pass is no longer among `foes`.
    if (b.battle) noteHeroKills(b.battle.heroes, b.battle.killed, (id) => this.host.world.units.get(id), b.clock);
    if (foes.length) {
      const theirs = this.powerOf(foes);
      if (!b.battle && theirs < WON_MIN_SHARE * mine) return; // a scout, not an army
      const battle = b.battle ?? { peak: 0, ours: 0, lastSeen: 0, x: 0, y: 0, heroes: new Map(), killed: new Set<number>(), pressed: false, plan: null };
      battle.peak = Math.max(battle.peak, theirs);
      battle.ours = Math.max(battle.ours, mine);
      battle.lastSeen = b.clock;
      battle.x = fx / foes.length;
      battle.y = fy / foes.length;
      for (const u of foes) if (u.isHero) battle.heroes.set(u.id, { owner: u.owner, seen: b.clock });
      b.battle = battle;
      // The FINAL FIGHT's own record — kept apart from `battle`, which is dropped the moment the
      // army is gone or walks off, because that is exactly the moment `finalLost` has to read it.
      if (b.finalSince >= 0) {
        b.finalFought = { ours: Math.max(b.finalFought?.ours ?? 0, mine), theirs };
      }
      // THEIR HEROES ARE DOWN, and what is left of their army is no match for ours: the fight is
      // won even though it is not over, and the army walks on into their base through what is
      // left of it (the march is an attack-move, so the stragglers are fought on the way). See
      // `pressOn`, and note it takes no verdict from `WON_QUIET` — a player does not wait six
      // seconds for the last Footman to die before turning on the town.
      //
      // …IF that is what this win is spent on (`rollWin`). The other two answers wait for the
      // verdict below: an expansion is not taken, and a wave not ended, with their army still
      // standing in front of ours.
      if (!battle.pressed && heroesDown(battle.heroes, battle.killed) && theirs < mine) {
        battle.pressed = true; // once a fight: see `pressOn` on what re-deciding it every pass did
        b.lastWon = b.clock;
        battle.plan ??= this.rollWin(b);
        if (battle.plan === "attack") this.pressOn(b, this.pressFoe(battle));
      }
      return;
    }
    const battle = b.battle;
    if (!battle || b.clock - battle.lastSeen < WON_QUIET) return;
    b.battle = null;
    if (Math.hypot(anchor.x - battle.x, anchor.y - battle.y) > CONTACT_LOOK) return; // WE left
    if (mine < WON_KEEP * battle.ours) return; // it cost us the army
    if (this.creepForce(b).health < WON_HEALTH) return; // …or what is left is on its last legs
    b.lastWon = b.clock;
    switch (battle.plan ?? this.rollWin(b)) {
      case "attack": return this.pressOn(b, this.pressFoe(battle));
      case "expand": return this.expandOnWin(b);
      case "carryOn": return; // the wave ends as it would have — see `objectiveDone`
    }
  }

  /**
   * WHAT IS THIS WIN SPENT ON? — rolled once a fight, off the seat's own stream.
   *
   * Reported: winning a fight used to mean attacking the loser's base, EVERY time — *"we must
   * make it so that the Computer+ AI can decide different things"*. So it is a roll between
   * the three things a player does with a won fight, at the developer's odds (`WIN_EXPAND`,
   * carrying on, `WIN_ATTACK_EARLY`/`WIN_ATTACK_LATE`). An expansion this player could not
   * take anyway is carrying on instead (`expansionOpen`), rather than a wasted roll that then
   * does nothing with the army either.
   */
  private rollWin(b: Brain): WinPlan {
    // …except in the FINAL FIGHT, where there is no mine to take and nothing to carry on to: a
    // won fight walks on into their base.
    if (b.finalSince >= 0) return "attack";
    return winPlan(b.ai.randomInt(0, 9999) / 10000, b.clock, expansionOpen(b.ai, b.profile, b.clock), b.ai.minesOwned());
  }

  /**
   * SPEND A WON FIGHT ON THE NEXT MINE — clear it, and found the town on it.
   *
   * Two halves, one for each thing that stops a computer expanding:
   *
   *  · the BUILD ORDER: `wonAt` lifts the expansion row's clock and moves it up the ladder for
   *    `WON_EXPAND_WINDOW` (plus/plan.ts `wonExpansion`), so the hall is paid for now rather
   *    than at the strategy's own minute;
   *  · the CAMP: whatever is sitting on the mine it is going to take (`AiPlayer.townGuarded` —
   *    the same reading `startExpansion` holds the hall back on) is where the army goes next,
   *    straight from the field, instead of waiting for the ladder to set `takeExp` and a later
   *    wave to reach `pickTarget`'s rung 0. It is that rung's objective, taken the same way,
   *    and refused for the same reasons: a mine the party cannot walk to or has written off, an
   *    army that is itself on its last legs (`WON_HEALTH`), or a party already out creeping.
   *
   * `nextExpansion` CLAIMS the town when it picks it, exactly as the build row would a pass later,
   * so the army and the row are aimed at the same rock.
   */
  private expandOnWin(b: Brain): void {
    const { ai } = b;
    const town = ai.nextExpansion();
    if (town < 0) return;
    b.wonAt = b.clock;
    if (b.creeping || b.mode === "retreating" || b.mode === "defending") return;
    if (this.readiness(b) < WON_HEALTH || !b.squad.size) return;
    const foe = ai.townGuarded(town);
    b.press = null;
    b.resume = null;
    b.vanguardDone = false;
    if (!foe) {
      // AN OPEN ROCK, and the wave does NOT walk on. Left alone, the wave's own objective was
      // still whatever it set out for — very often the loser's base, the fight having been the
      // meeting on the way there — so "expand" read as "attack" with a hall going up behind it.
      // The army walks to the new town instead and stands there while the builder arrives (a
      // spot objective: reaching it with nothing hostile in sight ends the wave, `objectiveDone`).
      const spot = ai.townAtIndex(town);
      if (!spot) return;
      b.target = { id: 0, x: spot.x, y: spot.y };
      this.setMode(b, "attacking");
      this.commit(b, spot.x, spot.y);
      return;
    }
    if (isShunned(b.avoid, foe, b.clock, GOAL_MATCH) || !this.reachable(b, foe, foe)) return;
    b.target = { id: foe.id, x: foe.x, y: foe.y };
    this.setMode(b, "attacking");
    this.commit(b, foe.x, foe.y);
  }

  /** Whose army that was — the owner of most of the heroes it brought, which in a melee fight
   *  is the player whose army it was; -1 when it brought none (the caller then picks whoever
   *  `pickTarget` would have). */
  private pressFoe(battle: NonNullable<Brain["battle"]>): number {
    const count = new Map<number, number>();
    for (const h of battle.heroes.values()) count.set(h.owner, (count.get(h.owner) ?? 0) + 1);
    let best = -1;
    let most = 0;
    for (const [owner, n] of count) if (n > most) { most = n; best = owner; }
    return best;
  }

  /**
   * PRESS THE ADVANTAGE — the army that just won a fight goes straight on at the loser's base.
   *
   * ONE of three answers to a won fight now, not the only one — `rollWin` decides, and this is
   * what its "attack" runs.
   *
   * Reported: *"when the enemy heroes are dead, the Computer+ AI that won the fight must attack
   * their enemy's base"*. What it did instead was the wave's own ending: the contact objective
   * was a spot on the ground, reaching it with nothing standing there ended the wave, and
   * `endWave` walked the army home to wait out `waveGap` — which is exactly the window, with the
   * enemy's heroes in the altar queue and its army dead, that a player spends in the other
   * player's base. `PRESS_WINDOW` is that window, measured on a hero's revive.
   *
   * Refused while the army is itself on its last legs (`WON_HEALTH` of its hit points, the same
   * bar a won fight is judged by) and never taken from a creep camp. A fight won in our OWN base
   * is pressed too, once `defendPass` has let go (the verdict lands `WON_QUIET` after the last
   * invader, and the mode is `massing` by then): that is the counter-attack.
   */
  private pressOn(b: Brain, foe: number): void {
    if (b.creeping || b.mode === "retreating" || b.mode === "defending") return;
    if (this.readiness(b) < WON_HEALTH || !b.squad.size) return;
    // Already walking at that player's BUILDINGS — nothing to change, and re-committing would
    // re-path the whole army for the same destination.
    const owner = this.targetOwner(b);
    if (b.mode === "attacking" && owner >= 0 && (foe < 0 || owner === foe)) {
      b.press = { foe: owner, until: b.clock + PRESS_WINDOW };
      return;
    }
    // STILL IN THE FIELD FIGHT (aimed at the spot `contactPass` chose): the press is ARMED, not
    // taken. Re-aiming the army at the base here while stragglers are still in contact made the
    // two passes flip the objective every pass — base, stragglers, base — re-pathing the whole
    // army each time until the stall watchdog wrote the push off (seen live, Echo Isles). The
    // fight finishes first; `objectiveDone` then walks the army on at the base.
    if (b.mode === "attacking" && !b.target?.id) {
      if (foe >= 0) b.press = { foe, until: b.clock + PRESS_WINDOW };
      return;
    }
    const target = this.baseTarget(b, foe);
    if (!target) return;
    b.press = { foe: this.ownerOf(target.id), until: b.clock + PRESS_WINDOW };
    b.creeping = false;
    b.vanguardDone = false;
    b.target = target;
    this.setMode(b, "attacking");
    this.commit(b, target.x, target.y);
  }

  /** Is this unit still standing and still an enemy of ours? */
  private alive(b: Brain, id: number): boolean {
    const u = this.host.world.units.get(id);
    return !!u && u.hp > 0 && b.ai.hostileTo(u);
  }

  /** The seat that owns this unit, or -1. */
  private ownerOf(id: number): number {
    const u = id ? this.host.world.units.get(id) : null;
    return u && u.owner >= 0 && u.owner < MELEE.MAX_PLAYERS ? u.owner : -1;
  }

  /**
   * WHAT TO DO WHEN AN OBJECTIVE FALLS — instead of going straight home.
   *
   * The wave used to end the moment its target building died (or the spot it was sent to was
   * clear), and `endWave` walks the army back to the rally point: so a Computer+ army that had
   * fought its way into a base killed the Town Hall and turned round, leaving the Barracks, the
   * Altar and every tower standing to rebuild from. A player razes what they came for. So, in
   * order, while the army is still fit to fight (`retreatHp`'s own bar, or `WON_HEALTH` on the
   * rung that has none):
   *
   *  1. the NEXT BUILDING of that base — the nearest one of the same owner we can see within
   *     `RAZE_SWEEP` of where the last one stood;
   *  2. while a press is on (`pressOn`), that player's next base — its expansion or its main;
   *  3. and only then home.
   */
  private objectiveDone(b: Brain): void {
    const fit = this.readiness(b) >= Math.max(b.profile.retreatHp, WON_HEALTH) + 0.1;
    const last = b.target;
    if (fit && last && !b.creeping) {
      const owner = b.press && b.clock < b.press.until ? b.press.foe : this.lastOwner(b, last);
      const next = owner >= 0 ? this.nextBuilding(b, owner, last.x, last.y) : null;
      // …then the press, and then the base the wave was walking at before an army met it.
      const resume = b.resume && this.alive(b, b.resume.id) ? b.resume : null;
      b.resume = null;
      const target = next ?? (b.press && b.clock < b.press.until ? this.baseTarget(b, b.press.foe) : null) ?? resume;
      if (target && !(target.id && target.id === last.id)) {
        b.target = target;
        b.push.gap = -1;
        b.push.since = b.clock;
        b.reissueIn = 0;
        this.recommit(b, target.x, target.y);
        return;
      }
    }
    b.press = null;
    this.endWave(b);
  }

  /** Who owned the objective that just fell — read off the building if it is still in the
   *  table (a corpse keeps its owner), else off the nearest enemy building we can see there. */
  private lastOwner(b: Brain, last: { id: number; x: number; y: number }): number {
    const was = this.ownerOf(last.id);
    if (was >= 0 && was !== b.ai.player) return was;
    let best = -1;
    let bestD = RAZE_SWEEP;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (!b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      const d = Math.hypot(u.x - last.x, u.y - last.y);
      if (d < bestD) { bestD = d; best = u.owner; }
    }
    return best;
  }

  /**
   * The next building of `owner`'s to knock down near (x, y), or null — one we can SEE
   * (`knows`), within `RAZE_SWEEP` (a base's width: past it is somewhere else, and that is the
   * press's decision rather than this one's), cheapest by `razeCost` measured from the ARMY.
   *
   * From the army and not from the building that just fell: the one nearest the army is the one
   * on the OUTSIDE of what is left, so a base is eaten from the edge in (`PEEL_RANGE`) rather
   * than walked through — and the cost's rungs put a tower, then a Barracks or a Blacksmith,
   * ahead of a Farm at about the same distance.
   */
  private nextBuilding(b: Brain, owner: number, x: number, y: number): { id: number; x: number; y: number } | null {
    const from = this.armyAnchor(b) ?? { x, y };
    let best: SimUnit | null = null;
    let bestCost = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner !== owner || u.invulnerable) continue;
      if (Math.hypot(u.x - x, u.y - y) > RAZE_SWEEP || !b.ai.knows(u)) continue;
      const cost = razeCost(u, Math.hypot(u.x - from.x, u.y - from.y), this.producing(u));
      if (cost < bestCost) { bestCost = cost; best = u; }
    }
    return best ? { id: best.id, x: best.x, y: best.y } : null;
  }

  /**
   * Does this building PRODUCE — train units, research upgrades or revive heroes? The middle rung
   * of the raze ladder (plus/targeting.ts `razeValue`), read off the building's own
   * `Trains`/`Researches`/`Revive` (the tech registry, so a custom map's overlay answers too).
   * A TOWN HALL is left out: it trains the workers and researches the tier, and it is also the
   * middle of the base — ranking it with the Barracks is ranking the dive. A host with no
   * registry (the headless stubs in tools/) says no.
   */
  private producing(u: SimUnit): boolean {
    if (u.depotGold) return false;
    const tech = this.host.tech as Partial<TechRegistry> | undefined;
    if (typeof tech?.get !== "function") return false;
    const def = tech.get(u.typeId);
    return def.trains.length > 0 || def.researches.length > 0 || def.revive;
  }

  /**
   * RE-AIM A BASE ASSAULT AT ITS OUTSIDE — see `PEEL_RANGE`. Called every attack pass while the
   * objective is a building; changes `b.target` in place and says whether it did.
   *
   * Only for an objective the army has not reached yet (`PEEL_LOCK`), and only for a pick
   * cheaper than the current objective by `PEEL_MARGIN` measured the same way — so it settles on
   * the outer ring as that ring comes into sight, and then holds still while the army works.
   */
  private peelPass(b: Brain, target: { id: number; x: number; y: number }): boolean {
    const cur = this.host.world.units.get(target.id);
    if (!cur || !cur.building) return false;
    const owner = this.ownerOf(cur.id);
    if (owner < 0) return false;
    const from = this.armyAnchor(b);
    if (!from) return false;
    const d = Math.hypot(cur.x - from.x, cur.y - from.y);
    if (d > PEEL_RANGE || d <= PEEL_LOCK) return false;
    const next = this.nextBuilding(b, owner, cur.x, cur.y);
    if (!next || next.id === cur.id) return false;
    const nu = this.host.world.units.get(next.id);
    if (!nu) return false;
    const was = razeCost(cur, d, this.producing(cur));
    const now = razeCost(nu, Math.hypot(nu.x - from.x, nu.y - from.y), this.producing(nu));
    if (now > was * PEEL_MARGIN) return false;
    b.target = next;
    b.push.gap = -1;
    b.push.since = b.clock;
    b.reissueIn = 0;
    return true;
  }

  /**
   * A GROUP, PRICED — `armyPower` over the bodies that can actually fight (plus/power.ts).
   *
   * Symmetric, which is why it is not `creepForce`: that one holds the hero out of the fighters
   * and multiplies the rest by its level (`heroFactor`), which is the right shape for "can this
   * party clear a camp" and the wrong one for comparing two armies — the enemy's hero is a body
   * on the field like ours, and `heroFactor(0)` would price an army with no hero at nothing at
   * all.
   */
  private powerOf(units: Iterable<SimUnit>): number {
    const fighters: Fighter[] = [];
    for (const u of units) {
      if (isCopy(u) || u.isPeon || u.building || u.hp <= 0) continue;
      fighters.push({ dps: this.dpsOf(u), hp: Math.max(0, u.hp), maxHp: Math.max(1, u.maxHp) });
    }
    return armyPower(fighters);
  }

  /**
   * Waiting with the army, until there is enough of it and the clock allows.
   *
   * **Not always at home.** The muster point is the captain's own feet whenever the party is
   * already out with another camp in front of it (`muster`), which is what turns creeping into
   * a tour rather than a series of round trips: a party that has just cleared a camp used to be
   * walked all the way back to the rally point, re-gathered there and sent out again, so most
   * of a Computer+ army's match was spent walking past its own base. Home is what it falls back
   * to — when the captain is hurt, when the party is not strong enough for anything left on the
   * map, or when there is nothing left to take.
   */
  private massing(b: Brain): void {
    // A party MUSTERING IN THE FIELD between two camps may take its hurt hero home as well — the
    // moment the heal trip is most often wanted, since a camp has just been fought.
    if (b.afield && this.healTrip(b)) return void this.retreat(b, "heal");
    // Asked BEFORE the rally orders, because what it answers is what those orders are for.
    const camp = this.creepNext(b);
    const rally = this.muster(b, camp);
    for (const u of this.squadUnits(b)) {
      // A hero walking to a shop is left alone. The errand is only re-issued every SHOP_PERIOD,
      // so a rally order in between would send it back and it would arrive at neither. Same for
      // one walking to a DROP (`getitem`): the loot pass re-issues on its own clock, and a
      // rally order in between is what left the tomes on the grass.
      if (u.id === b.items.errand || u.order === "getitem") continue;
      // …and neither is one with its head in a MOON WELL or a Salve on it, nor one walked out
      // of a fight on `pullPass`'s own clock. Both are `commit`'s skips, and both used to be
      // covered here by accident: the blanket "it has a move order" below caught the walk to
      // the well along with everything else. Recalling a unit mid-heal is what makes the heal
      // pointless, and re-stating the muster over a pull-back is how a withdrawal see-saws.
      if (this.recovering(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      const off = Math.hypot(u.x - rally.x, u.y - rally.y);
      if (off <= RALLY_SLACK) continue;
      // FIGHTING WHERE THE ARMY IS is left alone; fighting anywhere ELSE is recalled.
      //
      // The skip used to be `u.order === "attack"` flat, wherever the unit happened to be, and
      // that is a soldier stranded by definition: the muster is the one pass that gathers the
      // army back up, and it was the one pass that could not reach the units that had most come
      // apart from it. A Grunt that picked something up on the walk home, a straggler that
      // walked into the camp beside the road, anything left standing in a cleared base — each
      // of them fights on alone, wins or dies, and is never asked to come back either way,
      // because a fight in the sim ends with the unit still carrying its attack order. It is
      // the same mistake `strayed` made at the other end of the walk, and the same answer: at
      // the muster point there is a body to be part of, and beyond it there is not.
      if (u.order === "attack" && off <= GATHER_RADIUS) continue;
      // …and one already walking to about the muster point is left to walk. Only "about": the
      // point MOVES whenever the party is mustering on its own captain (`muster` → `afieldAt`),
      // so a unit still walking to where the captain stood a minute ago is walking at nothing,
      // and the blanket "it has a move order" this replaces is what let it keep doing so.
      const end = moveGoal(u);
      if (end && Math.hypot(end.x - rally.x, end.y - rally.y) <= RALLY_SLACK) continue;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: rally.x, y: rally.y }, queued: false });
    }
    // NOTHING LEAVES UNTIL THE ARMY IS TOGETHER. This gate is above both the creep run and the
    // wave because it is the same rule for both, and because the creep run is where its absence
    // actually hurt: `creepFood` is eight food on Insane, which is reached the moment the
    // fourth soldier is TRAINED — so the party set off from the production line rather than
    // from the muster point, with the hero somewhere behind it, and walked into a camp in
    // ones. See `COHESION_RADIUS` for the other half of the same idea, on the road.
    if (!this.gathered(b, rally)) return;
    // Creeping is NOT an attack and does not wait behind the attack's clocks — see
    // `PlusProfile.creepAt` for what waiting behind them did to it.
    if (camp) return void this.creepGo(b, camp);
    if (!this.waveReady(b)) return;
    // The reset goes BEFORE the ask rather than after it. `pickTarget`'s rung 1 answers with a
    // CAMP and marks the wave a creeping party when it does, and clearing the flag on the line
    // after the call quietly undid that: a wave sent to a camp was then priced, ended and
    // retreated from as if it were an assault on a player — including spending the hero's
    // Scroll of Town Portal to leave creeps, which `ItemCtx.portalWorthIt` exists to prevent.
    b.creeping = false;
    const target = this.pickTarget(b);
    if (!target) return;
    // …and one last question, about the OPPONENT rather than about us: an undead base needs a
    // real army (`mayAssault`). Refusing here leaves the party massing at the rally point, which
    // is what "wait until you have one" looks like — and the creep rungs above have already had
    // their say, so nothing that could have been doing something else is held back by it.
    if (!this.mayAssault(b, target)) return;
    b.target = target;
    if (!b.creeping) b.assaults++; // a wave at a player — `siegeHeld` counts these
    b.refill = false; // the army is whole again, and this is the wave it was rebuilt for
    this.setMode(b, "attacking");
    this.commit(b, target.x, target.y);
  }

  /** Are the WAVE's own clocks open — is there an attack to be preferred over a camp? One
   *  question in one place, because `creepNext` has to ask it too and the two must agree. */
  private waveReady(b: Brain): boolean {
    // LIVE — after `PlusProfile.unlockAt` a wave waits for a bigger army (`lateAttackFood`).
    const profile = liveProfile(b.profile, b.clock);
    // THE FINAL FIGHT lifts every gate below — see `noteMinedOut`. Each of them waits for
    // something more to be BOUGHT (a bigger army, the siege, a Town Portal, a refill), and on a
    // mined-out map nothing ever will be: two Insane computers sat at 28–32 food under a tier-3
    // wave of 36 for the last ten minutes of a match. What is left is what goes, once it has
    // had `FINAL_REGROUP` to gather after the last wave.
    if (b.finalSince >= 0) return b.clock - b.lastWaveEnd >= FINAL_REGROUP && this.squadFood(b) > 0;
    if (b.clock < b.firstAttackAt) return false;
    // …and a WON fight shortens the gap (`PlusProfile.wonGap`): the army that just beat theirs
    // is back out while their heroes are still in the altar, rather than a full gap later. The
    // gap itself is this seat's own roll for this wave (`Brain.waveGapNow`), not the profile's.
    const won = b.lastWon >= 0 && b.lastWon >= b.lastWaveEnd - WON_RECENT;
    if (b.clock - b.lastWaveEnd < b.waveGapNow * (won ? profile.wonGap : 1)) return false;
    // THE OPENING BELONGS TO THE CAMPS — see `EARLY_GAME`. A closed wave window is an OPEN creep
    // window, because this is the same question `creepNext` asks before it lets the hero's level
    // cap refuse a camp: for the first ten minutes a party led by a hero that has been nowhere
    // goes creeping instead of walking at a player's base with a level-1 Blademaster.
    // A computer that creeps only a LITTLE (`PlusProfile.creepCamps` — Easy's two green camps)
    // is not held to the camps: two camps are not ten minutes of them, and its waves keep the
    // difficulty's own clock.
    // …unless the build is a RUSH (`PlusStrategy.rush`, the orc's Head Hunter rush), whose whole
    // point is to arrive before the camps would have paid for themselves.
    if (profile.creeps && profile.creepCamps === Infinity && b.clock < EARLY_GAME && !b.strategy.rush) {
      const captain = this.squadHero(b);
      if (!captain || captain.level < EARLY_HERO_LEVEL) return false;
    }
    // …measured at the MUSTER POINT — see `mustered`. A wave is what sets off, not what exists.
    const at = this.mustered(b);
    if (this.squadFood(b, at) < this.waveFood(b)) return false;
    // …and from the SECOND wave on, the race's siege if it is on its way — see `siegeHeld`.
    if (this.siegeHeld(b)) return false;
    // …and on Insane, a Town Portal in some hero's belt — see `portalHeld`. A held wave is an
    // OPEN creep window, so the army creeps (and the hero shops) rather than standing about.
    if (this.portalHeld(b)) return false;
    // …and after a FALL-BACK, the WHOLE army, not merely a wave's worth of it — see
    // `PlusProfile.refill`. Asked last because it is the one gate that prices the plan.
    return this.refilled(b, at);
  }

  /** Is this building at its owner's START LOCATION — part of a main base, not an expansion? */
  private atStart(u: SimUnit): boolean {
    const start = this.host.startLocations().find((s) => s.player === u.owner);
    return !!start && Math.hypot(u.x - start.x, u.y - start.y) <= TOWN_RADIUS;
  }

  /** Does this player face an UNDEAD opponent — any seat at war with it whose race is undead?
   *  The lobby's races, as `startLocations` and `playerRace` give them (the team chat names
   *  players by the same reading). */
  private facesUndead(b: Brain): boolean {
    const me = b.ai.player;
    return this.host.startLocations().some((s) => s.player !== me && !this.host.coAllied(me, s.player)
      && this.host.playerRace(s.player) === "undead");
  }

  /**
   * RANGED HEROES STAND BEHIND THE LINE — the developer's *"make sure that ranged heroes such as
   * archmage and far seer are also keeping their distance when a team fight is happening behind
   * (they must stay behind their frontline ALWAYS so that they don't get nuked)"*.
   *
   * In a fight (a hostile body within `BACKLINE_LOOK`), a ranged hero of the squad that is AHEAD
   * of our own melee line — closer to the enemy than the line's centre is, by the line's own
   * axis — or that has an enemy within `BACKLINE_GAP`, is walked to `BACKLINE_STEP` behind the
   * line's centre, along the axis from the enemy to the line, and left alone for
   * `BACKLINE_HOLD` (`issue` refuses the army's walks for it meanwhile, as for a unit a staff
   * sent home). With no melee line at all it simply steps back out of `BACKLINE_GAP`.
   *
   * Never a hero CHANNELLING (a Starfall, a Blizzard: `holdsChannel`), nor one the pull-out pass
   * already has (`pulledOut`). Normal and Insane; the numbers are OURS.
   */
  private backlinePass(b: Brain): void {
    if (b.profile.difficulty === MELEE_NEWBIE) return;
    const world = this.host.world;
    for (const [id, until] of b.backline) if (b.clock >= until || !world.units.get(id)) b.backline.delete(id);
    for (const [id, next] of b.backlineNext) if (b.clock >= next || !world.units.get(id)) b.backlineNext.delete(id);
    const squad = [...this.squadUnits(b)];
    for (const h of squad) {
      if (!h.isHero || h.hp <= 0 || isCopy(h) || !h.weapon?.ranged || b.backline.has(h.id)) continue;
      if (world.holdsChannel(h.id) || pulledOut(b.pulls.get(h.id), b.clock)) continue;
      let ex = 0, ey = 0, en = 0, nearest = Infinity;
      let player = false, onHim = false;
      const foes: SimUnit[] = [];
      for (const t of world.units.values()) {
        if (t.hp <= 0 || t.building || t.isPeon || t.owner === b.ai.player) continue;
        const d = Math.hypot(t.x - h.x, t.y - h.y);
        if (d > BACKLINE_LOOK || !b.ai.hostileTo(t) || !b.ai.knows(t)) continue;
        ex += t.x; ey += t.y; en++;
        foes.push(t);
        if (d < nearest) nearest = d;
        if (!t.isCreep && t.owner >= 0 && t.owner < MELEE.MAX_PLAYERS) player = true;
        if (t.targetId === h.id && d < BACKLINE_GAP) onHim = true;
      }
      if (!en) continue;
      // A CREEP CAMP IS NOT A TEAM FIGHT. The rule is the developer's for a fight against a
      // PLAYER ("so that they don't get nuked"), and a camp has no nukes worth standing off — it
      // has melee bodies walking at whoever is nearest. Applied there it was the reported "the
      // Archmage is standing out of fights quite a lot, not doing anything … on some creep camps
      // as well": every creep that came within `BACKLINE_GAP` walked him another 300 back, under
      // a plain MOVE that does not acquire, and the hold then refused the army's orders for him.
      // Traced live (Insane human, Echo Isles): 96 of his move orders in six minutes were this
      // pass's, with creeps 100–300 from him and four of his soldiers swinging. So against creeps
      // alone he steps back only from a creep that is actually SWINGING AT HIM.
      if (!player && !onHim) continue;
      if (!onHim && b.clock < (b.backlineNext.get(h.id) ?? -Infinity)) continue;
      // …AND A SHOT THAT IS READY IS FIRED FIRST. Reported next: *"far seer and shadow hunter are
      // also not having much uptime attacking from afar during fights … especially when sieging a
      // city"*. Traced live (Insane orc, Echo Isles, 15 minutes): 58 of the Shadow Hunter's move
      // orders were this pass's, in player fights with enemy bodies 100–350 from him — every
      // Grunt that closed walked him another 300 and the fight went on without his weapon. The
      // step back is the stutter-step a player makes: taken while the weapon is COOLING DOWN, and
      // never instead of a shot it could take right now at something already in its reach.
      if (h.cooldownLeft <= 0 && foes.some((t) => Math.hypot(t.x - h.x, t.y - h.y) <= (h.weapon?.range ?? 0) + BACKLINE_SHOT_SLACK)) continue;
      ex /= en; ey /= en;
      let fx = 0, fy = 0, fn = 0;
      for (const u of squad) {
        if (u === h || u.hp <= 0 || u.isHero || u.weapon?.ranged || !u.weapon) continue;
        if (Math.hypot(u.x - h.x, u.y - h.y) > BACKLINE_LINE) continue;
        fx += u.x; fy += u.y; fn++;
      }
      const spot = backlineSpot(h, { x: ex, y: ey }, nearest, fn ? { x: fx / fn, y: fy / fn } : null);
      if (!spot) continue;
      this.issue(b, { c: "order", unitId: h.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
      // …AND SHOOTS AGAIN FROM THERE. The step back is a MOVE, so it ends with the hero standing
      // idle at the spot until something re-orders him — and for `BACKLINE_HOLD` nothing may.
      // Queued behind the walk: what he was shooting at if it is still there, else whatever is
      // nearest the spot — a ranged hero 300 behind his line still reaches the fight in front of it.
      const was = h.targetId !== null ? world.units.get(h.targetId) : undefined;
      const aim = was && was.hp > 0 && foes.includes(was) ? was
        : foes.reduce<SimUnit | null>((best, t) => (!best || Math.hypot(t.x - spot.x, t.y - spot.y) < Math.hypot(best.x - spot.x, best.y - spot.y) ? t : best), null);
      if (aim) this.issue(b, { c: "order", unitId: h.id, order: { kind: "attack", targetId: aim.id }, queued: true });
      b.backline.set(h.id, b.clock + BACKLINE_HOLD);
      b.backlineNext.set(h.id, b.clock + BACKLINE_REST);
    }
  }

  /**
   * THE UNDEAD'S SECOND WAVE BRINGS ITS MEAT WAGON — the developer's: "we must also add the Meat
   * Wagon to the undead's second wave". For a race whose siege row is EARLY
   * (`PlusRaceTable.siegeEarly`), the SECOND wave waits while a siege unit is ON ITS WAY —
   * ordered, or its producer standing or going up — and none is finished yet.
   *
   * On its way, never merely wanted: with no Slaughterhouse and none ordered there is nothing to
   * wait FOR, and the wave goes as it always did. And for at most `SIEGE_WAIT`, measured from
   * the first pass it held, so a razed Slaughterhouse or a lumber-starved base costs one wave
   * under a minute rather than the rest of the game; the clock re-arms once a siege unit
   * stands, so a lost wagon is waited for again. A held wave is an open CREEP window (the same
   * question `creepNext` asks), so the army is not idle while it waits.
   */
  private siegeHeld(b: Brain): boolean {
    const unit = b.table.siegeUnit;
    if (!b.table.siegeEarly || !unit || b.profile.siegeUnits <= 0) return false;
    if (b.ai.countDone(unit) > 0) {
      b.siegeWaitFrom = -1;
      return false;
    }
    // The SECOND wave alone, and never straight after a WON fight — a wave that waits for a
    // wagon while the loser's heroes revive throws away the very window the win bought (the
    // developer: "after a fight is won … not very keen on attacking"). Every later wave goes as
    // it is; the plan keeps the wagon coming whether or not anybody waits for it.
    if (b.assaults !== 1) return false;
    if (b.lastWon >= 0 && b.clock - b.lastWon < PRESS_WINDOW * 2) return false;
    const from = b.table.units[unit]?.from;
    if (b.ai.count(unit) < 1 && !(from && b.ai.count(from) > 0)) return false;
    if (b.siegeWaitFrom < 0) b.siegeWaitFrom = b.clock;
    return b.clock - b.siegeWaitFrom < SIEGE_WAIT;
  }

  /**
   * NO SCROLL, NO ATTACK — `PlusProfile.portalToAttack`, Insane's: a wave at a PLAYER waits while
   * none of our heroes carries a Town Portal it could press (`PlusItems.holdsEscape`, the sim's
   * own readiness), because the scroll is how a lost assault ends with the army alive.
   *
   * Only as the attacker: this is one of the WAVE's clocks (`waveReady`), which is also what an
   * ally's call is joined on too (`answerAttack` asks it beside the first-attack floor), so both doors that start a fight with
   * a player are held, and nothing else is — a base under attack is defended, a fight already in
   * the field is fought, a camp is crept. For at most `PORTAL_WAIT` from the first pass it held,
   * re-armed the moment a scroll is carried again, so one that cannot be bought costs a wave a
   * couple of minutes rather than the match.
   */
  private portalHeld(b: Brain): boolean {
    if (!b.profile.portalToAttack) return false;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || !u.isHero || u.hp <= 0 || isCopy(u)) continue;
      if (b.items.holdsEscape(u)) {
        b.portalWaitFrom = -1;
        return false;
      }
    }
    if (b.portalWaitFrom < 0) b.portalWaitFrom = b.clock;
    return b.clock - b.portalWaitFrom < PORTAL_WAIT;
  }

  /**
   * Has an army that FELL BACK been rebuilt — are the SOLDIERS standing at the muster point the
   * whole army the plan is training (plus/plan.ts `armyTarget`)?
   *
   * The soldiers alone, because the plan's number is: the heroes are their own rows, and a
   * revived hero walking back into the rally point is not the four Archers that died. And the
   * plan's number rather than `PlusProfile.armyFood`, because that one is a budget the shares
   * ROUND DOWN under — a bar above what will ever be trained is a computer that never attacks
   * again. Read live, so a razed Hunter's Hall takes the Huntresses out of both the plan and
   * the bar at once.
   *
   * Less whatever the economy keeps out of the squad: the plan's rows are ABSOLUTE counts, so a
   * Ghoul in the trees (`lumberCrew`) is one of the Ghouls the army row asked for and will not
   * be trained twice — measured against the squad alone, an undead army that fell back could
   * never be whole again.
   */
  private refilled(b: Brain, at: { x: number; y: number }): boolean {
    if (!b.refill || !b.profile.refill) return true;
    const foodOf = (u: SimUnit): number => this.host.registry.get(u.typeId)?.foodUsed ?? 0;
    let food = 0;
    for (const u of this.squadUnits(b)) {
      if (u.isHero || isCopy(u) || this.recovering(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      if (Math.hypot(u.x - at.x, u.y - at.y) > GATHER_RADIUS) continue;
      food += foodOf(u);
    }
    let kept = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || b.squad.has(u.id)) continue;
      if (u.building || u.isPeon || u.isHero || isCopy(u)) continue;
      kept += foodOf(u);
    }
    return food >= armyTarget(this.ctx(b)) - kept;
  }

  /**
   * MAY THIS WAVE SET OFF AT *THAT*? The one bar that is about WHO is being attacked.
   *
   * Everything else in the wave's clocks is about us — how long since the last one, how much
   * food is standing at the muster point. This is the developer's undead rule (`UNDEAD_ARMY`):
   * an undead base is towers that were supply a moment ago, on ground that heals what stands on
   * it, so the wave that walks into one has to be a real army rather than the wave that would
   * have done against anybody else.
   *
   * The race is read off the BUILDING the wave is aimed at (`UnitDef.race`) rather than off the
   * lobby, which keeps it honest in the one way that matters here: what the AI is answering is
   * "the thing I am about to attack is an undead structure", which is a fact about something it
   * has seen. A creep camp has no owner and no race and is never gated — `b.creeping` and the
   * missing `id` both say so — and neither is a fight in the field, which is `contactPass`'s and
   * is symmetric because both armies are in the open.
   */
  private mayAssault(b: Brain, target: { id: number; x: number; y: number }): boolean {
    if (b.creeping || !target.id || b.finalSince >= 0) return true;
    const u = this.host.world.units.get(target.id);
    if (!u || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) return true;
    if (this.host.registry.get(u.typeId)?.race !== "undead") return true;
    // …and on Insane an undead EXPANSION is worth pushing with the wave as it is — the developer's
    // "it's fine to push the expansion to try and destroy the haunted gold mine earlier". (A 70-food
    // hold on the undead MAIN was tried beside this and taken back out: over 48 observed Insane
    // matches 16 of the 24 players facing undead never reached 70 food and undead won 21 of 23.)
    if (b.profile.difficulty === MELEE_INSANE && !this.atStart(u)) return true;
    const profile = liveProfile(b.profile, b.clock);
    const bar = Math.min(this.waveFood(b) * UNDEAD_ARMY, profile.armyFood * UNDEAD_CEILING);
    return this.squadFood(b, this.mustered(b)) >= bar;
  }

  /**
   * Where the army waits — its own captain while it is out creeping, the home rally otherwise.
   *
   * Also WRITES `Brain.afield`, because the same fact decides the errands that only make sense
   * at home: a hero sent shopping from the middle of the map walks away from the party it is
   * leading (`itemCtx.mayShop`).
   */
  private muster(b: Brain, camp: { x: number; y: number } | null): { x: number; y: number } {
    const at = camp ? this.afieldAt(b) : null;
    // A party ROAMING is out on the map too — the errands that only make sense at home (a hero
    // sent shopping, the Ghoul relief) must not fire from the middle of it.
    b.afield = !!at || this.roaming(b);
    return at ?? this.rally(b);
  }

  /**
   * Is the army massing OUT ON THE MAP right now (`PlusProfile.roam`)? Only while it is massing
   * with nothing better to do, and only with a hero fit to lead it: the same captain gates a creep
   * run asks (`creepNext` — the creep clock, `CREEP_HEALTH`, `creepFood`), because the roam goes
   * where the camps are. A threat at home is `defendPass`'s, above every mode.
   */
  private roaming(b: Brain): boolean {
    const { profile } = b;
    if (!profile.roam || b.mode !== "massing" || b.clock < profile.creepAt) return false;
    const hero = this.squadHero(b);
    if (!hero || hero.hp / Math.max(1, hero.maxHp) < CREEP_HEALTH) return false;
    if (this.squadFood(b) < profile.creepFood) return false;
    // …AND NOT WITHOUT A TOWN PORTAL IT COULD BUY. Reported: Insane "is still not making a big
    // effort to always try to buy a scroll of town portal when it doesn't have one". Measured on
    // an observed Lost Temple match once the bank was holding the price (plan.ts `portalSaving`):
    // three of the four players stood 4000–6000 from any shop with 400–1200 gold for one to three
    // minutes, because a ROAM is a muster out on the map, the replacement detour only reaches
    // `PORTAL_DETOUR` (2000) off the hero, and the shopping trip only starts from a muster AT
    // HOME (`mayShop`). So while a scroll is missing, the purse covers it and some shop we would
    // walk to sells one (`portalSaving` — stock on the shelf, unguarded, in reach), the party
    // musters at home instead, where the race shop is a few steps away and both doors open. A
    // dozen seconds of mustering in the base for the one item that saves an army.
    const portal = b.items.portalSaving(this.itemCtx(b));
    if (portal > 0 && b.ai.gold() >= portal) return false;
    // …AND NOT WITH THE HEROES' MANA SPENT. Reported: the computers "don't seem to buy and use
    // clarity potions", the orc above all, and the roam is why — the shopping trip only starts
    // from a muster at home, which a roaming army never is. The scroll's trade again: while the
    // belt is short of the race's mana (`PlusItems.manaSaving`) and the purse covers it, muster
    // at home for the pass it takes to buy.
    const mana = b.items.manaSaving(this.itemCtx(b));
    if (mana > 0 && b.ai.gold() >= mana) return false;
    return true;
  }

  /**
   * WHERE A ROAMING ARMY MASSES: the free gold mines on our own half of the map, in turn.
   *
   * A mine is where the map is contested — an expansion is taken there, and a ladder player's army
   * stands between its base and the enemy's, on the ground it means to hold. "Our half" is a mine
   * nearer our hall than the enemy's; "free" is one with nobody's building beside it (ours is a
   * town, theirs is a target for the wave, not a place to stand) and no living creep camp within
   * `ROAM_CAMP_CLEAR` (a muster point inside a camp's acquisition is a fight with creeps the party
   * was not priced for). The army dwells `ROAM_DWELL` at each and moves on, and with no such mine
   * on the map it stands part of the way toward the enemy instead.
   */
  private roamSpot(b: Brain): { x: number; y: number } {
    const home = b.ai.home();
    if (!b.roamSpots || b.clock - b.roamSpots.at >= ROAM_REREAD) b.roamSpots = { at: b.clock, spots: this.roamCircuit(b) };
    const spots = b.roamSpots.spots;
    if (!spots.length) return this.homeRally(b);
    if (b.roamSince < 0) b.roamSince = b.clock;
    if (b.clock - b.roamSince >= ROAM_DWELL) {
      b.roamIdx++;
      b.roamSince = b.clock;
    }
    const at = spots[b.roamIdx % spots.length];
    // …a few hundred units off the rock, toward home: the mine itself is unwalkable, and an army
    // mustering ON it lines up against it and never reads as gathered (the trap `homeRally`
    // snaps around too).
    const dx = home.x - at.x;
    const dy = home.y - at.y;
    const len = Math.hypot(dx, dy) || 1;
    return this.walkableNear({ x: at.x + (dx / len) * ROAM_STANDOFF, y: at.y + (dy / len) * ROAM_STANDOFF }) ?? this.homeRally(b);
  }

  /** The ROAM circuit, nearest first — see `roamSpot`. */
  private roamCircuit(b: Brain): Array<{ x: number; y: number }> {
    const world = this.host.world;
    const home = b.ai.home();
    const foe = b.ai.enemyBase();
    const spots: Array<{ x: number; y: number }> = [];
    // IN FRONT of the base, never behind or beside it: "our half" alone (nearer our hall than
    // theirs) took in every mine and cleared camp BEHIND our own base too, and reported was an
    // orc's Blademaster and Grunt "standing at the back of its base for a while for no reason".
    // A spot qualifies when its projection on the line from our hall to theirs lies between
    // `ROAM_AHEAD_MIN` and half of that line — between the two bases, on our side of the middle.
    if (!foe) return spots;
    const fx = foe.x - home.x;
    const fy = foe.y - home.y;
    const len2 = fx * fx + fy * fy || 1;
    const ahead = (p: { x: number; y: number }): boolean => {
      const t = ((p.x - home.x) * fx + (p.y - home.y) * fy) / len2;
      return t >= ROAM_AHEAD_MIN && t <= 0.5;
    };
    // …AND NOWHERE A CREEP WILL NOTICE, NOR PAST ONE. Reported: on Lost Temple an Insane computer
    // "triggered the aggro of a red camp at the start of the game because it decided to walk next
    // to it for no reason". It was this circuit. With no free mine ahead, the fallback below is a
    // bare projection toward the enemy, and nothing asked what stood there: from the top base
    // against the left one (or the bottom against the right) that point is ~150 from the centre
    // of the level-21 ogre camp guarding the Goblin Laboratory, so the first roam of the match
    // walked a hero and two Ghouls into it at 2:40 under a plain MOVE order (reproduced live).
    // The mine test was only ever asked of camp CENTRES and of the spot itself, never of the
    // walk there. So every spot is asked both, of every living creep (`liveCreeps`, the scout's
    // haystack): no creep within `ROAM_CAMP_CLEAR` of it, and none within `CREEP_PASS` — the
    // farthest a melee camp's creep acquires — of the straight line out from home. The line is
    // the pathfinder's to bend, but a spot whose straight line crosses a camp is one the walk
    // there almost always grazes.
    const creeps = this.liveCreeps();
    const quiet = (p: { x: number; y: number }): boolean => {
      for (const c of creeps) if (Math.hypot(c.x - p.x, c.y - p.y) < ROAM_CAMP_CLEAR) return false;
      return clearance(home, p, creeps) >= CREEP_PASS;
    };
    for (const m of world.mines.values()) {
      const dHome = Math.hypot(m.x - home.x, m.y - home.y);
      if (dHome <= TOWN_RADIUS) continue; // our own town's mine — that is home
      if (!ahead(m)) continue;
      let taken = false;
      for (const u of world.units.values()) {
        if (u.hp <= 0 || !u.building || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
        if (Math.hypot(u.x - m.x, u.y - m.y) <= ROAM_CAMP_CLEAR) { taken = true; break; }
      }
      if (taken) continue;
      for (const camp of this.host.creepCamps()) {
        if (Math.hypot(camp.x - m.x, camp.y - m.y) > ROAM_CAMP_CLEAR) continue;
        if (camp.members.some((id) => (world.units.get(id)?.hp ?? 0) > 0)) { taken = true; break; }
      }
      if (!taken && quiet(m)) spots.push({ x: m.x, y: m.y });
    }
    // NOT the camps already cleared. They used to be on the circuit — "the ground a ladder
    // player's army stands on between fights is where it has just fought" — and that is exactly
    // what was reported against it: Insane *"likes to revisit camps (especially green ones) even
    // after beating them and chilling/standing at them for a while which looks bad"*. The green
    // camps are the nearest ground ahead of the base and the first to be cleared, so the circuit
    // walked the army back to them for `ROAM_DWELL` at a time.
    spots.sort((p, q) => Math.hypot(p.x - home.x, p.y - home.y) - Math.hypot(q.x - home.x, q.y - home.y));
    if (!spots.length) {
      // The point toward the enemy — pulled back toward home a step at a time until it is quiet,
      // and NOTHING if it never is: an empty circuit is `homeRally`, which is where a party with
      // no safe ground ahead of it should be waiting anyway.
      const d = Math.hypot(foe.x - home.x, foe.y - home.y) || 1;
      for (let out = Math.min(ROAM_OUT, d * ROAM_SHARE); out > RALLY_OUT; out -= ROAM_PULL_IN) {
        const f = out / d;
        const p = { x: home.x + (foe.x - home.x) * f, y: home.y + (foe.y - home.y) * f };
        if (quiet(p)) { spots.push(p); break; }
      }
    }
    return spots;
  }

  private walkableNear(spot: { x: number; y: number }): { x: number; y: number } | null {
    const grid = this.host.world.grid;
    const [cx, cy] = grid.worldToCell(spot.x, spot.y);
    if (grid.walkable(cx, cy)) return spot;
    const free = grid.nearestWalkable(cx, cy, SNAP_SEARCH);
    if (!free) return null;
    const [wx, wy] = grid.cellToWorld(free[0], free[1]);
    return { x: wx, y: wy };
  }

  /**
   * Where the party IS, once it has left town — the captain's feet, or null while it is home.
   *
   * "Out" is measured against the town's own radius rather than against the rally point: a
   * party standing among its own buildings is at home whatever it is doing, and one that is a
   * screen past them is on the map.
   */
  private afieldAt(b: Brain): { x: number; y: number } | null {
    const captain = this.squadHero(b);
    if (!captain) return null;
    const home = b.ai.home();
    if (Math.hypot(captain.x - home.x, captain.y - home.y) <= TOWN_RADIUS) return null;
    return { x: captain.x, y: captain.y };
  }

  /**
   * Is enough of the wave standing at the muster point to set off?
   *
   * Measured in FOOD rather than in bodies, like every other size question here, and against
   * the food that would actually leave (`squadFood` — the wounded are not in it, and neither is
   * a unit that is still healing). A squad with nothing in it is not "gathered": the callers
   * have their own size gates and this must not answer yes to an empty field.
   */
  private gathered(b: Brain, rally: { x: number; y: number }): boolean {
    let total = 0;
    let here = 0;
    for (const u of this.squadUnits(b)) {
      if (isCopy(u) || this.recovering(u)) continue;
      const food = this.host.registry.get(u.typeId)?.foodUsed ?? 0;
      total += food;
      if (Math.hypot(u.x - rally.x, u.y - rally.y) <= GATHER_RADIUS) here += food;
    }
    if (total <= 0) return false;
    if (here >= total * GATHER_SHARE) {
      b.gatherSince = -1;
      return true;
    }
    // IT GIVES UP WAITING. A gate with no deadline is a deadlock, and this one deadlocked in
    // the way that costs the most: a single soldier that cannot reach the muster point — stuck
    // behind a building, walled in by its own base, chasing something — holds the WHOLE army at
    // home, hero included, and the reported symptom was exactly that ("the AI is moving the
    // hero to its base and locking it there instead of going out to creep"). A player waits a
    // few seconds for their army to bunch up and then leaves with what came.
    if (b.gatherSince < 0) b.gatherSince = b.clock;
    return b.clock - b.gatherSince >= GATHER_PATIENCE;
  }

  /**
   * Take the hero creeping — the GATES and the camp in one question.
   *
   * Asked twice on a massing pass and deliberately so: once to decide where the army musters (a
   * party with another camp in front of it does not walk home first — `muster`) and once to set
   * off with it. It answers null the moment any gate closes, so the two askings cannot disagree.
   *
   * Everything here is a gate on the CAPTAIN, because that is what the run is for: a creep camp
   * is experience, and experience goes on the hero. A party without one is a party trading
   * soldiers for nothing, which is the state this used to reach whenever the hero was dead or
   * still in the altar — so `squadHero` is required rather than merely preferred, and the run
   * ends the moment it is gone (`attacking`). It also refuses to start on a hurt hero: a camp
   * entered at a third life is a dead hero, and a dead hero is the most expensive thing on a
   * melee map. It heals at home and goes again.
   *
   * WHICH camp is `creepTarget`'s business, and it is priced rather than measured in food:
   * a party is compared against the camp COLOUR the game itself paints (plus/power.ts), so a
   * hero and two soldiers go to a green camp and nobody walks into a red one.
   */
  private creepNext(b: Brain): { x: number; y: number; level: number } | null {
    const { profile } = b;
    if (!profile.creeps || b.clock < profile.creepAt || this.creepResting(b)) return null;
    if (b.finalSince >= 0) return null; // the final fight is with a player — `noteMinedOut`
    const hero = this.squadHero(b);
    if (!hero) return null;
    // THE LEVEL CAP IS A PREFERENCE, not an ability. Past it a camp is worth less to the hero
    // than the enemy's base is — so the party goes to the base, but only when it can actually
    // go NOW. Applied unconditionally it produced the thing the developer asked us to stop: a
    // level-six hero standing at the rally point behind `waveGap` with three camps still on the
    // map and nothing whatever to do for two minutes.
    //
    // …unless it is HUNGRY: then past the cap the big camps are still worth the walk and the
    // green ones are not (`creepFloor`).
    const floor = this.creepFloor(b, hero);
    if (floor < 0) return null;
    if (hero.hp / Math.max(1, hero.maxHp) < CREEP_HEALTH) return null;
    if (this.squadFood(b, this.mustered(b)) < profile.creepFood) return null;
    return this.creepTarget(b, floor);
  }

  /** The easiest camp still worth a run for this captain, or -1 for none: every camp below
   *  `CREEP_UNTIL_LEVEL` (or with no wave to prefer), only ORANGE and RED past it for a hungry
   *  computer (`PlusProfile.creepHunger`, `HUNGRY_UNTIL_LEVEL`). */
  private creepFloor(b: Brain, hero: SimUnit): number {
    if (hero.level < CREEP_UNTIL_LEVEL || !this.waveReady(b)) return CREEP_FLOOR;
    return b.profile.creepHunger > 1 && hero.level < HUNGRY_UNTIL_LEVEL ? CAMP_GREEN_MAX + 1 : -1;
  }

  /** Is the party still RESTING at home after its last creep run (`PlusProfile.creepRest`)?
   *  Asked where creeping is a CHOICE — a run set off on, or a wave preferring a camp to a
   *  base — and not by `pickTarget`'s last rung, where the alternative is standing still. */
  private creepResting(b: Brain): boolean {
    return b.lastCreepEnd >= 0 && b.clock - b.lastCreepEnd < b.profile.creepRest;
  }

  /** Set off — the commit half of a creep run, once `creepNext` has said which camp. */
  private creepGo(b: Brain, camp: { x: number; y: number; level: number }): void {
    b.creepRuns++;
    b.target = { id: 0, x: camp.x, y: camp.y };
    b.creeping = true;
    b.creepLevel = camp.level;
    this.setMode(b, "attacking");
    this.commit(b, camp.x, camp.y);
  }

  /**
   * The camp this party may actually take, or null.
   *
   * Two halves, and the second one is new. `creepForce` prices the party — fighter food behind
   * the hero, the hero's level, and how healthy the whole thing is — and `maxCampLevel`
   * (plus/power.ts) turns that into the hardest camp COLOUR it is allowed to walk into. The
   * ceiling then goes to `AiPlayer.creepCamp` exactly as the old food number did, so the AI
   * still takes the NEAREST camp it can handle rather than shopping around.
   *
   * Asked from both places a camp is chosen (`creepNext` starts a run, `pickTarget` aims a wave
   * that has no better idea) so the two cannot disagree — which they did, and which is how a
   * party that `creepNext` had refused to send was sent anyway a moment later.
   */
  private creepTarget(b: Brain, minLevel = CREEP_FLOOR): { x: number; y: number; level: number } | null {
    // A computer that creeps only a little has its own three limits — see
    // `PlusProfile.creepCamps`: so many runs, so hard a camp, so far from home.
    const { profile } = b;
    if (b.creepRuns >= profile.creepCamps) return null;
    // Priced off the party that is actually STANDING at the muster point — see `mustered`. A
    // camp chosen for an army that is still in the forest is a camp the hero walks into alone.
    const force = this.creepForce(b, this.mustered(b));
    const ceiling = Math.min(
      maxCampLevel(force, profile.creepHunger),
      profile.creepCampMax,
      b.clock < profile.creepGreenUntil ? CAMP_GREEN_MAX : Infinity,
    );
    if (ceiling < minLevel) return null;
    const air = this.hasAir(b);
    if (profile.creepRange < Infinity) {
      const home = b.ai.home();
      const skipOnly = (camp: { x: number; y: number }): boolean => isShunned(b.shunned, camp, b.clock);
      for (;;) {
        const camp = b.ai.creepCamp(minLevel, ceiling, air, profile.creepRange, home, skipOnly);
        if (!camp) return null;
        const aim = this.campAim(b, camp);
        if (aim) return { x: aim.x, y: aim.y, level: camp.level };
        b.shunned.push({ x: camp.x, y: camp.y, until: b.clock + CAMP_SHUN });
      }
    }
    // NEAREST TO THE PARTY, not to the base it left. A party that has just cleared a camp is
    // standing on the map, and "the camp nearest home" from out there is usually the one it
    // has to walk past its own front door to reach — which is most of why a Computer+ army
    // spent its match commuting. Home is still the answer while it is at home.
    const from = this.afieldAt(b) ?? b.ai.home();
    if (b.shunned.length) b.shunned = b.shunned.filter((s) => s.until > b.clock);
    const skip = (camp: { x: number; y: number }): boolean => isShunned(b.shunned, camp, b.clock);
    // THE CAMP ON OUR NEXT MINE FIRST, wherever it is — see `EXP_CAMP_REACH`.
    //
    // Watched on Echo Isles, an Insane night elf against a human: the night elf's build claimed
    // its expansion at 5:39 (`expand` registers the town, then `expansionFoe` holds the hall back
    // for the Forest Trolls standing on it), and the trolls were still there at 12:36. The camp
    // was well inside what the party could take and one route away; it simply was not the
    // NEAREST camp, and every creep run in the first ten minutes starts HERE (`creepNext`),
    // while the only rung that aims at an expansion's guards (`pickTarget` rung 0) is read when
    // a WAVE is aimed — which the ten-minute creep window (`waveReady`) holds back for exactly
    // that long. The human beside it expanded at 10:47 only because its own expansion camp
    // happened to be nearest. A ladder player creeps the camp on the mine it means to take
    // first; so does this, priced and reached like any other camp, and only a CREEP guard counts
    // (an enemy army on the rock is a wave's business, not a creep run's).
    const foe = b.ai.expansionFoe();
    if (foe?.isCreep) {
      const guard = b.ai.creepCamp(minLevel, ceiling, air, EXP_CAMP_REACH, foe, skip);
      const aim = guard && this.campAim(b, guard);
      if (guard && aim) return { x: aim.x, y: aim.y, level: guard.level };
    }
    // NEAREST FIRST, and the search widens rather than being one sweep of the whole map.
    // `creepCamp` already answers with the nearest camp inside the level window, but "nearest"
    // over the whole map still walks a party clean across it when the two camps beside home are
    // one point too hard — and a party that is walking is a party that is neither creeping nor
    // defending. Stepping the radius out means a camp next door is always taken first, and the
    // long walk is only ever offered once nothing closer is left.
    // A HUNGRY party (`PlusProfile.creepHunger`) asks each ring for the harder colours FIRST —
    // `preferredCampFloor`, which rises with the army and the hero — and only then for anything
    // it can take, so a camp next door still beats a long walk but an orange camp beats a green
    // one beside it.
    const want = Math.max(minLevel, preferredCampFloor(force, profile.creepHunger));
    const preferred = want <= ceiling ? want : minLevel;
    const floors = [...new Set([preferred, CAMP_GREEN_MAX + 1, minLevel])]
      .filter((f) => f >= minLevel && f <= preferred)
      .sort((p, q) => q - p);
    for (const reach of CREEP_REACH) for (const floor of floors) {
      // …and it must be somewhere the party can actually WALK TO. `creepCamp` answers off the
      // map's fixed camp table and a straight-line distance, neither of which knows about the
      // river between here and there — so the nearest camp on the list is quite often one no
      // route reaches, and the whole army would then walk at the treeline nearest it and stand
      // there until the stall watchdog wrote the objective off twenty seconds later. Asked of
      // the terrain alone (`canWalkTo`), so a camp merely screened by bodies right now is not
      // condemned; and an unreachable one is SHUNNED rather than skipped in place, which both
      // ends this loop and stops the next massing pass paying for the same search again.
      for (;;) {
        const camp = b.ai.creepCamp(floor, ceiling, air, reach, from, skip);
        if (!camp) break;
        const aim = this.campAim(b, camp);
        if (aim) return { x: aim.x, y: aim.y, level: camp.level };
        b.shunned.push({ x: camp.x, y: camp.y, until: b.clock + CAMP_SHUN });
      }
    }
    return null;
  }

  /**
   * WHERE TO SEND the party to fight this camp, or null when it cannot get there — the camp's
   * centre if that is open ground, else the post of the camp's creep nearest that centre that
   * the party can walk up to.
   *
   * The centre is the mean of the guard posts and can sit inside a building: the camp guarding
   * each Echo Isles Mercenary Camp has its centre in the camp building's footprint, so
   * `canWalkTo` on the centre was false for every party on the map, the camp was shunned as
   * unreachable every time it came up, and no army ever took it however strong. A creep's own
   * post is where the fight is, and its campmates answer its call for help (`CAMP_LINK`), so
   * aiming there takes the whole camp — and sooner: measured on Echo Isles, eight Tauren sent
   * from the orc base engaged ~4 s after an attack-move at a post and ~36 s after one at the
   * centre, which they had to find their way round the building to. The aim still names the camp:
   * it is well inside `CAMP_MATCH`, which is how `campHealthAt`/`campAt` find a camp from a
   * party's objective, and `writeOff` shuns the camp's CENTRE rather than the aim.
   */
  private campAim(b: Brain, camp: { x: number; y: number }): { x: number; y: number } | null {
    if (this.reachable(b, camp)) return camp;
    const posts = b.ai.campCreepsAt(camp.x, camp.y)
      .filter((u) => !u.flying)
      .map((u) => ({ x: u.guardX, y: u.guardY }))
      .sort((p, q) => Math.hypot(p.x - camp.x, p.y - camp.y) - Math.hypot(q.x - camp.x, q.y - camp.y));
    for (const p of posts) if (this.reachable(b, p)) return p;
    return null;
  }

  /**
   * Can the party's own bodies get there through the TERRAIN?
   *
   * Asked of the captain, and of one ordinary soldier behind it: the hero is what the run is
   * for, and a hero that can fly (a Demon Hunter cannot, but a summoned mount or an air-borne
   * hero could) would otherwise pass a camp the rest of the army has no road to. A full A* per
   * call — see `SimWorld.canWalkTo` — so it belongs here, at the once-per-objective decision,
   * and nowhere near the per-frame passes.
   */
  private reachable(b: Brain, to: { x: number; y: number }, thing?: SimUnit): boolean {
    const world = this.host.world;
    // A THING — a hall, whatever stands on our next mine — is asked about up to its EDGE
    // (`SimWorld.canReachUnit`): its centre is inside its own footprint, and asked as a point
    // every building on the map is unreachable.
    const can = (id: number): boolean => thing ? world.canReachUnit(id, thing.id) : world.canWalkTo(id, to.x, to.y);
    const hero = this.squadHero(b);
    if (hero && !can(hero.id)) return false;
    for (const u of this.squadUnits(b)) {
      if (u.isPeon || u.flying || isCopy(u) || u.id === hero?.id) continue;
      return can(u.id);
    }
    return true;
  }

  /**
   * The party, priced — what plus/power.ts reads.
   *
   * The wounded are left out of the food for the same reason `squadFood` leaves them out: a unit
   * `commit` will not move is not in the party. They ARE in the health fraction, because a squad
   * that is half-hurt is exactly the squad that should not be walking into a camp — leaving them
   * out of both would let a party heal itself by ignoring its casualties.
   */
  private creepForce(b: Brain, at?: { x: number; y: number }): CreepForce {
    const fighters: Fighter[] = [];
    let hp = 0;
    let maxHp = 0;
    const captain = this.squadHero(b);
    for (const u of this.squadUnits(b)) {
      if (isCopy(u)) continue;
      // `at` is the MUSTER POINT when the question is "may this party set off" (`creepTarget`)
      // and absent when it is "is this fight going badly" (`fightLost`) — a party in a camp is
      // all present by definition, and pricing THAT by a radius would write off the stragglers
      // twice. See `mustered`.
      if (at && Math.hypot(u.x - at.x, u.y - at.y) > GATHER_RADIUS) continue;
      hp += Math.max(0, u.hp);
      maxHp += Math.max(1, u.maxHp);
      if (u.isHero || this.recovering(u)) continue;
      fighters.push({ dps: this.dpsOf(u), hp: Math.max(0, u.hp), maxHp: Math.max(1, u.maxHp) });
    }
    return {
      fighters,
      heroLevel: captain?.level ?? 0,
      heroHealth: captain ? captain.hp / Math.max(1, captain.maxHp) : 0,
      health: maxHp > 0 ? hp / maxHp : 0,
    };
  }

  /**
   * A unit's damage per second, as the party's power is priced from (plus/power.ts).
   *
   * The mean of the weapon's own roll (`damage` + `dice` × (`sides` + 1) / 2 — WC3's base plus
   * NdS, which is why an upgrade that adds a DIE widens the spread) over its cooldown, off the
   * unit's LIVE `SimWeapon`, so upgrades, auras and buffs are all already in it.
   *
   * The best enabled slot rather than the sum: a unit does not fire both weapons at once, and
   * a Dragonhawk's dormant second attack is not damage it is dealing. A worker's harvest
   * "weapon" scores near nothing on its own and needs no special case.
   */
  private dpsOf(u: SimUnit): number {
    let best = 0;
    for (const w of u.weapons) {
      if (!w.enabled || w.cooldown <= 0) continue;
      best = Math.max(best, meanBlow(w) / w.cooldown);
    }
    return best;
  }

  /**
   * Is this creep run lost — break off and walk home?
   *
   * **A different question from `canClearCamp`, and deliberately a much lower bar.** That one
   * asks "is this party good enough to START this fight", and re-asking it mid-fight aborts
   * every run the moment the first soldier is scratched: a party is always weaker after it has
   * begun, so a run judged by the starting bar can never be finished. This one asks the thing a
   * player actually asks — *is this going badly enough to leave?* — and there are two ways to
   * answer yes:
   *
   *  · **the GROUP is broken** (under `CREEP_ABORT_HP` of its hit points). At that point the
   *    party is losing units rather than trading them, whatever the camp has left.
   *  · **the CAPTAIN is nearly dead and the camp is not** — under `CREEP_ABORT_HERO` while the
   *    camp still holds more than `CAMP_STILL_UP` of its own hit points. The second half is
   *    what stops it running from a fight it has all but won: a hero at 15 % standing over the
   *    last creep on a sliver finishes it and collects the experience, where the same hero at
   *    15 % in front of a fresh camp is a dead hero. A dead hero is the most expensive thing on
   *    a melee map, and it is also the whole reason the party was there.
   */
  private fightLost(b: Brain): boolean {
    if (b.mode !== "attacking") return false;
    const force = this.creepForce(b);
    if (force.health < ABORT_GROUP_HP) return true;
    // THE FIRST SIX MINUTES — see `EARLY_PRESERVE`. Before every later bar, because each of
    // these is a stricter version of one of them.
    if (this.preserving(b) && this.earlyLost(b, force)) return true;
    // AGAINST A PLAYER, THE TWO ARMIES ARE COMPARED — see `LOSING_RATIO`. Our own hit points
    // are a late reading: an army that has met one twice its size is losing long before it is
    // under 40 %, and waiting for that is waiting until there is nothing left to bring home.
    if (!b.creeping && b.battle && b.clock - b.battle.lastSeen <= WON_QUIET) {
      const ours = this.powerOf(this.squadUnits(b));
      if (losingFight(ours, this.oppositionPower(b), b.battle.ours)) return true;
    }
    // No captain at all: for a creep run `attacking` has already ended it; for an assault on a
    // player it is a broken army in somebody else's base whenever what it is fighting still
    // outweighs it — the hero was half of what made the fight worth taking.
    if (force.heroLevel < 1) return b.creeping || this.oppositionHealthy(b);
    if (force.heroHealth >= ABORT_HERO_HP) return false;
    return this.oppositionHealthy(b);
  }

  /** Are we in the early game, against a player, on a rung that retreats? — `EARLY_PRESERVE`. */
  private preserving(b: Brain): boolean {
    return b.profile.retreatHp > 0 && !b.creeping && b.clock < EARLY_PRESERVE;
  }

  /**
   * The early game's own `fightLost` — the four stricter bars `EARLY_PRESERVE` lists, every one
   * of them read against the other side WITH ITS TOWERS. Nothing in front of us (or nothing that
   * can hurt us) is never a reason to leave: that is the "picking off easy units" half.
   */
  private earlyLost(b: Brain, force: CreepForce): boolean {
    const ours = this.powerOf(this.squadUnits(b));
    const theirs = this.oppositionPower(b, true);
    if (theirs <= 0) return false;
    if (theirs > ours * EARLY_OUTGUNNED) return true;
    const brought = Math.max(ours, b.battle?.ours ?? 0);
    if (theirs > ours * EARLY_LOSING_RATIO && ours < brought * EARLY_LOSING_BLED) return true;
    if (force.health < EARLY_RETREAT_HP && theirs >= ours * EARLY_HERO_CONTEST) return true;
    return force.heroLevel >= 1 && force.heroHealth < EARLY_HERO_HP && theirs >= ours * EARLY_HERO_CONTEST;
  }

  /**
   * The enemy's armed BUILDINGS that can reach the column — a tower within its own range (plus
   * `EARLY_TOWER_SLACK`) of any of our soldiers, standing, finished, and under our own eyes. The
   * towers `EARLY_PRESERVE` counts into the other side.
   */
  private towersOnUs(b: Brain): SimUnit[] {
    const out: SimUnit[] = [];
    const ours = [...this.squadUnits(b)].filter((u) => !u.isPeon && !isCopy(u) && u.hp > 0);
    if (!ours.length) return out;
    for (const t of this.host.world.units.values()) {
      if (t.hp <= 0 || !t.building || t.owner === b.ai.player) continue;
      if (t.building.constructionLeft > 0) continue;
      const w = t.weapons.find((x) => x.enabled);
      if (!w) continue;
      const reach = w.range + EARLY_TOWER_SLACK;
      if (!ours.some((u) => Math.abs(u.x - t.x) <= reach && Math.abs(u.y - t.y) <= reach && Math.hypot(u.x - t.x, u.y - t.y) <= reach)) continue;
      if (!b.ai.hostileTo(t) || !b.ai.knows(t)) continue;
      out.push(t);
    }
    return out;
  }

  /** `powerOf` with the TOWERS in it — the one reading of an enemy army that counts the
   *  buildings shooting at us (`EARLY_PRESERVE`). The same `armyPower` metric, so the two
   *  sides are still priced alike. */
  private powerWithTowers(units: Iterable<SimUnit>, towers: readonly SimUnit[]): number {
    const fighters: Fighter[] = [];
    for (const u of units) {
      if (isCopy(u) || u.isPeon || u.building || u.hp <= 0) continue;
      fighters.push({ dps: this.dpsOf(u), hp: Math.max(0, u.hp), maxHp: Math.max(1, u.maxHp) });
    }
    for (const t of towers) fighters.push({ dps: this.dpsOf(t), hp: Math.max(0, t.hp), maxHp: Math.max(1, t.maxHp) });
    return armyPower(fighters);
  }

  /** The power of the enemy we can see around the group — `oppositionHealthy`'s reading, as a
   *  number, for `losingFight`. Players only: a creep that wandered in is not their army.
   *  `towers` adds the buildings shooting at us (`EARLY_PRESERVE`). */
  private oppositionPower(b: Brain, towers = false): number {
    const centre = this.armyAnchor(b) ?? this.squadCentre(b);
    if (!centre) return 0;
    const frame = this.armyFrame(b, centre);
    const foes: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon || u.owner === b.ai.player) continue;
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (!inContact(frame, u.x, u.y)) continue;
      if (isCopy(u) || !b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      foes.push(u);
    }
    return towers ? this.powerWithTowers(foes, this.towersOnUs(b)) : this.powerOf(foes);
  }

  /**
   * Is what we are fighting still strong enough that leaving is the right answer?
   *
   * The second half of `fightLost`, and it is what stops the army running from a fight it has
   * all but won: a hero at 15 % standing over the last creep on a sliver finishes it and
   * collects the experience, where the same hero at 15 % in front of a fresh camp is a dead
   * hero. Two ways of asking it, because the two kinds of opposition report themselves
   * differently:
   *
   *  · a CREEP CAMP is a fixed roster, so it can be measured directly — `campHealthAt` is the
   *    fraction of its own hit points still standing;
   *  · a PLAYER's army is not a roster we can enumerate (their dead units are simply gone), so
   *    it is priced instead: the enemy we can SEE around the group, through the same
   *    `armyPower` metric the party itself is priced by (plus/power.ts). Still outgunning us is
   *    what "still healthy" means about an opponent.
   */
  private oppositionHealthy(b: Brain): boolean {
    if (b.creeping) {
      const camp = b.target;
      return !camp || b.ai.campHealthAt(camp.x, camp.y) > CAMP_STILL_UP;
    }
    const centre = this.squadCentre(b) ?? this.squadHero(b);
    if (!centre) return true;
    const foes: Fighter[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.owner === b.ai.player) continue;
      if (!b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      if (Math.hypot(u.x - centre.x, u.y - centre.y) > CLEARED_RADIUS) continue;
      foes.push({ dps: this.dpsOf(u), hp: Math.max(0, u.hp), maxHp: Math.max(1, u.maxHp) });
    }
    if (!foes.length) return false; // nothing left in front of us: the fight is over, not lost
    return armyPower(foes) > armyPower(this.creepForce(b).fighters);
  }

  /** Break off, and REMEMBER WHAT FROM — the one thing the hero's Scroll of Town Portal turns
   *  on (`itemCtx`). Creeps do not chase and will still be there in two minutes; an army does,
   *  and a hero walking away from one usually does not get home. */
  private retreat(b: Brain, from: "creeps" | "player" | "stuck" | "heal"): void {
    b.press = null; // a push that has to turn round is over
    b.resume = null;
    b.retreatFrom = from;
    b.retreatSince = b.clock;
    // A FALL-BACK, unless all it is walking away from is ground it could not cross — a stall
    // lost nothing, and its army is the one it set out with. See `PlusProfile.refill`.
    if (from !== "stuck") b.refill = true;
    this.setMode(b, "retreating");
  }

  /** On the way, and once there. */
  private attacking(b: Brain): void {
    // Nobody left to call back is the hardest fall-back there is — see `PlusProfile.refill`.
    if (!b.squad.size) {
      b.refill = true;
      return void this.endWave(b);
    }
    // A creep run is FOR the hero, so it is over the moment the hero is not in it — dead, or
    // pulled home by something else. Carrying on would be trading soldiers for experience
    // nobody is left to collect.
    // THE CAPTAIN IS DEAD: fall back. A creep run is FOR the hero, so with the hero gone the
    // party is trading soldiers for experience nobody is left to collect — and it is standing in
    // a camp that has just proved it can kill a hero. `retreating` rather than `endWave`, which
    // is the difference between WALKING HOME and merely being told the wave is over: `endWave`
    // drops the party into `massing`, whose rally order is skipped for anything already fighting
    // (`u.order === "attack"`), so the soldiers stayed in the camp and died in it one by one.
    if (b.creeping && !this.squadHero(b)) {
      this.retreat(b, "creeps");
      return;
    }
    // …and it BREAKS OFF a fight that has gone badly — the other half of not suiciding into
    // one. ONE rule for both kinds of fight (`fightLost`), and note it is a different question
    // from `canClearCamp`, which is the bar for STARTING a creep run.
    //
    // …NONE of which applies to the FINAL FIGHT (`noteMinedOut`): a retreat saves an army for a
    // later fight, and on a mined-out map there is no later fight it could be rebuilt for. The
    // army fights it out, and `finalLost` reads how it went.
    const allIn = b.finalSince >= 0 && !b.creeping;
    if (!allIn && this.fightLost(b)) {
      this.retreat(b, b.creeping ? "creeps" : "player");
      return;
    }
    if (!allIn && b.profile.retreatHp > 0 && this.readiness(b) < b.profile.retreatHp) {
      this.retreat(b, b.creeping ? "creeps" : "player");
      return;
    }
    // …and a hero low enough that it would rather go home and heal — sometimes. See `healTrip`.
    if (!allIn && this.healTrip(b)) return void this.retreat(b, "heal");
    const target = b.target;
    if (!target) return void this.endWave(b);
    // FOLLOWING an ally (`answerFollow`): the objective is wherever their army is NOW, so it is
    // re-aimed every pass and never "done" by arriving — standing beside them IS the job, and the
    // stall watchdog would read that as a party that cannot get anywhere. Everything above (a
    // fight gone bad, a hero going home to heal) still applies: following is not dying for them.
    if (b.following >= 0) {
      const lead = this.followSpot(b, b.following);
      if (lead) {
        target.x = lead.x;
        target.y = lead.y;
      }
      return void this.recommit(b, target.x, target.y);
    }
    if (b.creeping) {
      // A CREEP RUN IS OVER WHEN THE CAMP IS DEAD, and that is a question about the CAMP rather
      // than about a radius drawn round where it stood. Asked the generic way — "is anybody
      // standing at the goal, and is nothing hostile within `CLEARED_RADIUS` of it" — the run
      // could not end at all in two ordinary cases, and the party then stood on the cleared
      // camp for the rest of the match:
      //
      //  · the camps NEXT DOOR. Clustering links creeps whose guard posts are within 600
      //    (`CAMP_LINK`), so two distinct camps only have to be a little further apart than
      //    that — well inside the 900 this was asking about. The neighbours are outside their
      //    own acquisition range (500) and nobody walks at anybody: the wave is neither
      //    fighting nor finished, for ever. Orange camps are the ones this happens to because
      //    they are the big sprawling ones, and on a melee map they are the ones with a second
      //    camp beside them guarding a shop or an expansion.
      //  · a party that STOPPED SHORT of the centroid — a camp in a nook, cohesion holding the
      //    leaders behind a captain that is itself blocked — so no unit is ever within the 600
      //    `atGoal` wants and the run never ends however dead the camp is.
      //
      // `campHealthAt` is the same measure `oppositionHealthy` already prices a run by, off the
      // fixed camp table, so this cannot disagree with what the run was sent at.
      if (b.ai.campHealthAt(target.x, target.y) <= 0) {
        this.mercRoll(b, target);
        return void this.endWave(b);
      }
      // …or when what is LEFT of it has melded into the night and nothing of ours can see it
      // (`campHidden`). There is nobody to swing at, so the party is on to the next camp at once
      // instead of standing here until the stall watchdog walks it home; the camp is shunned
      // (`CAMP_SHUN`) rather than finished with, since the night ends.
      if (this.atGoal(b, target) && b.ai.campHidden(target.x, target.y)) {
        this.writeOff(b);
        return void this.endWave(b);
      }
    } else if (target.id) {
      const u = this.host.world.units.get(target.id);
      // …and an objective that FALLS is the next building, or the press, before it is home —
      // see `objectiveDone`. A building that changed hands (a Charm, a shared unit) is fallen too.
      if (!u || u.hp <= 0 || !b.ai.hostileTo(u)) return void this.objectiveDone(b);
      target.x = u.x;
      target.y = u.y;
      // …and a BASE is taken apart from its outside, not dived — see `PEEL_RANGE`.
      if (this.peelPass(b, target) && b.target) return void this.recommit(b, b.target.x, b.target.y);
    } else if (this.atGoal(b, target) && !this.enemyNear(b, target.x, target.y, CLEARED_RADIUS)) {
      return void this.objectiveDone(b);
    }
    // …an ally that said it is coming is WAITED FOR, short of the target — see `awaitEscort`.
    // Above the watchdog, which it would otherwise trip by design: a party standing still on
    // purpose is not a party that cannot get anywhere.
    if (!b.creeping && target.id && this.awaitEscort(b, target)) return;
    // …AND NOTHING WAITS FOR EVER. Every end condition above is a statement about the objective,
    // and none of them can answer "we are never going to get there" — see `PUSH_STUCK_AFTER`.
    if (this.stalled(b, target)) return void this.abandon(b);
    // Asked BEFORE the re-commit, because what it decides is what that commit does: while a
    // vanguard is out, `commit` walks the copies in and leaves the body standing.
    this.vanguardPass(b, target);
    this.recommit(b, target.x, target.y);
  }

  /**
   * THE ILLUSIONS GO IN FIRST.
   *
   * A Wand of Illusion (`will`, `[AIil]`) makes a double that fights, is swung at, and hurts
   * nothing whatever — `DataA "Damage Dealt (%)"` is 0 and `DataB "Damage Received"` is 2
   * (docs/illusions.md). So the one thing it is worth is the OPENING of a fight: a camp's whole
   * roster acquires whoever walked in first, and for `VANGUARD_LEAD` that is a copy rather than
   * the hero the run is for. This throws them, and holds the party back long enough for it to mean
   * something.
   *
   * Four conditions, and each is a different way of wasting a charge:
   *
   *  · **A creep run, and an ORANGE or RED one.** A green camp is priced at a hero and a soldier
   *    or two (plus/power.ts) and takes no casualties worth a charge; the wand has three for the
   *    whole match. `creepLevel` is the camp's own combined level, which is the number the game
   *    itself paints the minimap dot with.
   *  · **Once per run.** Marked done whether or not anything was pressed, so a hero with no wand
   *    is not re-asked every army pass and a hero with one does not dribble a fresh double into
   *    the walk every few seconds. What happens INSIDE the fight is the belt's own `illusion`
   *    rung (plus/items.ts), which has its own bar and its own cap.
   *  · **Near the camp.** A double lasts sixty seconds and conjuring one at the muster point
   *    spends most of that walking — see `VANGUARD_RANGE`.
   *  · **Something actually went in.** No press, no hold: standing the army still in front of a
   *    camp buys nothing at all if there is no vanguard to buy it for.
   *
   * The body is STOPPED rather than merely left out of the commit. Skipping it would leave every
   * soldier walking on under the attack-move it was already carrying, which is the party
   * arriving with the copies instead of behind them — the same order the hold is there to undo.
   * Anything already swinging is left alone: a unit in a fight is not walking into the camp, it
   * is in one, and stopping it is how a Grunt turns its back on something.
   */
  private vanguardPass(b: Brain, target: { x: number; y: number }): void {
    if (!b.creeping || b.vanguardDone) return;
    const hero = this.squadHero(b);
    if (!hero || Math.hypot(hero.x - target.x, hero.y - target.y) > VANGUARD_RANGE) return;
    b.vanguardDone = true;
    // The WAND for an orange or red camp (its charges are the match's), else MIRROR IMAGE at any
    // camp (`mirrorVanguard` — its price is mana, and it comes back).
    const caster = (b.creepLevel > CAMP_GREEN_MAX && b.items.makeIllusions(hero) > 0) ? null : this.mirrorVanguard(b);
    if (caster === undefined) return;
    // Armed, but the clock is not started here — `commit` restarts it when the copies actually
    // set off, which is a pass later (see `VANGUARD_LEAD`). This value is only what keeps the
    // hold up until then. The re-issue clock is zeroed so that pass is the very next army pass
    // rather than up to `REISSUE_PERIOD` away.
    b.vanguardUntil = b.clock + VANGUARD_LEAD + VANGUARD_SPAWN_GRACE;
    b.reissueIn = 0;
    for (const u of this.squadUnits(b)) {
      // …and never the hero CASTING the images: a stop order is the one thing that throws the
      // cast away before it lands.
      if (isCopy(u) || u.inCombat || u === caster) continue;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
    }
  }

  /**
   * MIRROR IMAGE AS A VANGUARD — the Wand of Illusion's job done with the Blademaster's own button.
   *
   * Reported: the Computer+ Blademaster "uses mirror images and attacks with the real blademaster
   * + grunts instead of attacking with the illusion it created so that the illusion tanks the creep
   * camp". `[AOmi]` makes 1/2/3 images (`DataA`) that are copies like a wand's — they deal no
   * damage and take double (`DataB`/`DataC`, docs/illusions.md) — so what they are worth against a
   * camp is the same opening exchange, and the caster's own rung (plus/casting.ts, `engaged`)
   * only ever pressed it once the camp had already picked the real hero. So the hero presses it a
   * few seconds out, the images walk in for `VANGUARD_LEAD`, and the body waits — the hold
   * `vanguardPass` already has. At ANY camp, unlike the wand: Mirror Image is paid in mana and
   * `Cool1` 3 brings it back, where a wand's three charges are the match's.
   *
   * Returns the hero that pressed it, or undefined when nobody could (no rank, cooldown, mana —
   * `castUseError`, the click's own door).
   */
  private mirrorVanguard(b: Brain): SimUnit | undefined {
    const world = this.host.world;
    for (const u of this.squadUnits(b)) {
      if (!u.isHero || isCopy(u) || u.hp <= 0 || u.inCombat) continue;
      const ab = u.abilities.find((a) => a.code === MIRROR_IMAGE && a.level > 0);
      if (!ab || world.castUseError(u.id, ab.code) !== null) continue;
      if (stripsOwnShield(ab.code, u)) continue; // it would dispel his own invulnerability
      if (this.issue(b, { c: "cast", unitId: u.id, code: ab.code, targetId: 0, x: u.x, y: u.y, queued: false })) return u;
    }
    return undefined;
  }

  /**
   * Is this wave going nowhere?
   *
   * The watchdog `gathered` has at the other end of the walk, and it is measured the same way:
   * against where the group IS over time rather than against its orders, because an order cannot
   * tell you it has gone stale. The anchor is the captain for the same reason the cohesion rule
   * uses it — the centroid of a hero at a camp and six soldiers at home is a point nobody is
   * standing on.
   *
   * What it watches is the GAP to the objective closing (`PUSH_PROGRESS`), which is not the same
   * as the anchor moving: see that constant for the shuttling captain that walked half a screen
   * every pass and defeated the old reading entirely.
   *
   * A group that is FIGHTING is not stuck, and the clock is reset for it — but that is asked of
   * the group's own swings (`fighting`) rather than of what is standing within a radius, because
   * the standoff is precisely the case where something IS nearby and nobody is walking at it.
   */
  private stalled(b: Brain, goal: { x: number; y: number }): boolean {
    const anchor = this.squadHero(b) ?? this.squadCentre(b);
    if (!anchor) return false;
    return pushStalled(b.push, anchor, goal, b.clock, this.fighting(b));
  }

  /**
   * Is any of this group actually in a fight?
   *
   * Asked of the units rather than of a radius, because an attack-move does NOT change a unit's
   * order when it engages — `tickAttackMove` swings with `order` still "attackmove" — so "is it
   * fighting" is what the sim itself records at the blow: `inCombat` (planted inside weapon
   * range, which is the only state a WC3 unit swings from) or a swing already in flight.
   *
   * IT IS CONTACT, NOT PROXIMITY, and that is the whole of it. This used to answer true for a
   * live `targetId` and, failing that, for anything hostile within `COHESION_COMBAT` of the
   * anchor — and both are true of a STANDOFF, which is precisely the thing the watchdog above
   * exists to catch. An army stopped at a treeline with the camp it was sent at eight hundred
   * units away through the trees acquires those creeps (nothing blocks sight), fails to reach
   * them, drops them, acquires them again half a second later — so `fighting` said yes on every
   * pass, the stall clock restarted on every pass, and the wave was never written off at all.
   * The hero stood there for the rest of the match and the army mustered around it.
   *
   * Nothing is lost by the narrower reading. A group walking IN to a fight is closing, so the
   * gap watchdog is satisfied without this; a group being shot at by something it cannot reach
   * is not in a fight in any sense that should buy it another twenty seconds of standing still.
   */
  private fighting(b: Brain): boolean {
    for (const u of this.squadUnits(b)) {
      if (u.inCombat || u.swingLeft >= 0) return true;
    }
    return false;
  }

  /**
   * Write this objective off — and WALK HOME.
   *
   * The objective is REMEMBERED first, or the next massing pass hands the party the same
   * unreachable camp and the watchdog is a loop instead of a decision (`CAMP_SHUN`). Only a camp
   * is shunned: the enemy's base is not somewhere the AI may decide to stop going.
   *
   * **Going home is the point, and `endWave` was not it.** `endWave` drops the party into
   * `massing`, and `massing`'s muster point is the CAPTAIN'S OWN FEET whenever the party is out
   * of town (`muster` → `afieldAt`) — which is the tour that makes creeping a tour. On a party
   * that has just been written off for going nowhere it is a trap that closes on itself: the
   * army gathers on the very spot it could not leave, `gathered` goes true because everybody is
   * standing on it, another camp is chosen from there, the same ground is in the way, and the
   * hero stands at the same treeline for the rest of the match with its army parked around it.
   * That is the reported freeze, and no amount of writing the OBJECTIVE off fixes it while the
   * MUSTER POINT is the stuck hero.
   *
   * So a stall retreats: `retreating` hands every unit a move order to the town hall — ground
   * the party demonstrably has a route to, since it walked out of it — and `REGROUP_PATIENCE`
   * bounds even that. Its reason is its own ("stuck") rather than "creeps" or "player", because
   * `ItemCtx.portalWorthIt` reads that field and a Scroll of Town Portal is for leaving a fight,
   * not for leaving a walk that did not work out.
   */
  private abandon(b: Brain): void {
    this.writeOff(b);
    this.retreat(b, "stuck");
  }

  /**
   * REMEMBER WHAT COULD NOT BE REACHED, whichever kind of objective it was.
   *
   * A camp goes on `shunned` and everything else on `avoid`, and the second half of that used to
   * be nothing at all — the comment here said the enemy's base is not somewhere the AI may decide
   * to stop going, which is true of the DECISION and says nothing about the WALK. What actually
   * happened was the loop that rule was written to prevent, one rung further down: the wave was
   * written off for going nowhere, `massing` re-aimed at the same base on the next pass because
   * nothing had changed, and the party spent the match walking at the same cliff. The developer's
   * report is that behaviour from the outside — "give up on trying to reach unreachable areas via
   * pathfinding if not possible and move to another task (e.g. pick another creep camp)".
   *
   * So both are written off, on their own clocks, and `pickTarget` is where "another task" is
   * actually chosen: past the base rung it falls through to a CAMP at any hero level, which is
   * the one objective a party with nothing to attack can always be doing something about.
   */
  private writeOff(b: Brain): void {
    if (!b.target) return;
    const seen = { x: b.target.x, y: b.target.y };
    // A camp is shunned at its CENTRE, the point `creepTarget`'s skip test is asked of — the
    // objective may be one of its creeps' posts instead (`campAim`), a few hundred units off.
    const camp = b.creeping ? b.ai.campAt(seen.x, seen.y) : null;
    if (b.creeping) b.shunned.push({ x: camp?.x ?? seen.x, y: camp?.y ?? seen.y, until: b.clock + CAMP_SHUN });
    else b.avoid.push({ ...seen, until: b.clock + GOAL_SHUN });
  }

  /**
   * THE LAST RESORT: a captain that has stopped moving takes the party home.
   *
   * See `FREEZE_AFTER` for why this exists beside four other watchdogs — in short, because all
   * four of those are questions about a WAVE, and the freezes that survive them happen on
   * errands, which the wave passes skip by name.
   *
   * The clock is reset by three things, and each of them is a different way of legitimately
   * standing still:
   *
   *  · **it moved** — `FREEZE_PROGRESS`, the same distance `pushStalled` calls progress;
   *  · **it is fighting** — the same `fighting` the stall watchdog reads, which after that fix
   *    means contact rather than proximity and so cannot be satisfied by a standoff;
   *  · **it is meant to be still** — healing (`recovering`, which is the whole point of a Moon
   *    Well trip), walked out of the line on its own clock (`pullPass`), holding for the body to
   *    catch up (`b.waiting`), mid-cast, or simply AT HOME, where standing about is what an army
   *    between waves does. Each of those four has a clock of its own, which is what keeps this
   *    watchdog from being blinded by them — the hold's is `HOLD_PATIENCE`, and before it had
   *    one a captain waiting for a body that could never arrive was invisible to every watchdog
   *    in the file, this one included.
   *
   * What it does is deliberately blunt. It does not diagnose the order — it cannot, since the
   * whole point is that the cause is something nobody thought of — so it STOPS the hero, which
   * ends whatever errand it was on, shuns the objective if there was one, and retreats. The
   * town hall is the one destination the party is certain of a route to, because it walked out
   * of it.
   */
  private freezePass(b: Brain): void {
    const captain = this.squadHero(b);
    if (!captain) {
      b.freeze.was = null;
      return;
    }
    const home = b.ai.home();
    const still =
      !this.recovering(captain) &&
      !pulledOut(b.pulls.get(captain.id), b.clock) &&
      !b.waiting.has(captain.id) &&
      captain.order !== "cast" &&
      !this.fighting(b) &&
      Math.hypot(captain.x - home.x, captain.y - home.y) > TOWN_RADIUS;
    if (!freezeStalled(b.freeze, captain, still, b.clock)) return;
    b.freeze.was = null;
    // STOP FIRST. The errand is whatever it is — a drop it cannot reach, a shop, an order this
    // file has never heard of — and the one thing they have in common is that the retreat below
    // must not be skipped by the pass that owns it. `PlusItems.forget` releases the shopping
    // errand for the same reason.
    b.items.forget(captain.id);
    this.issue(b, { c: "order", unitId: captain.id, order: { kind: "stop" }, queued: false });
    this.writeOff(b);
    this.retreat(b, "stuck");
  }

  /** Broken, and going home to heal. */
  private retreating(b: Brain): void {
    const home = b.ai.home();
    // …round the camps, like every other march (`marchAim`). A broken army walking home in a
    // straight line through the camp it just failed to clear is the retreat killing what the
    // fight did not. The real destination is still home, so the watchdogs below are unchanged.
    const aim = this.marchAim(b, home.x, home.y, this.armyAnchor(b) ?? this.squadCentre(b));
    let allHome = true;
    for (const u of this.squadUnits(b)) {
      if (Math.hypot(u.x - home.x, u.y - home.y) <= TOWN_RADIUS / 2) continue;
      allHome = false;
      // A hero walking to our shop for a missing Town Portal (`ItemCtx.mayDetour`, which a
      // retreat opens once the hero is home) is left to walk — `massing`'s own skip.
      if (u.id === b.items.errand) continue;
      // …and "it already has a move order" is not the same question as "it is already walking
      // home". The aim MOVES — `marchAim` re-draws the leg round the camps as the party comes
      // apart from them — and a retreat is entered from a fight, where a unit may be carrying a
      // move of its own (a pull-back, an errand it was called off). Read flat, the order it
      // happens to hold makes it exempt from the retreat for as long as it holds it, which is
      // one more body left standing where the fight was. See `moveGoal`.
      //
      // The slack is `MARCH_DIRECT` and not `REISSUE_SLACK` on purpose: this asks "is it
      // pointed the same way", not "is it pointed at the same pixel". The aim is a WAYPOINT
      // re-drawn from a walking anchor, so it slides by a soldier's stride every pass, and a
      // guard tight enough to notice that would re-path the whole retreating army every pass
      // — the cost `REISSUE_SLACK` itself exists to avoid. Home counts too, since a leg that
      // has run out is answered by the straight line the aim falls back to.
      const end = moveGoal(u);
      const walking = !!end && (Math.hypot(end.x - aim.x, end.y - aim.y) <= MARCH_DIRECT
        || Math.hypot(end.x - home.x, end.y - home.y) <= MARCH_DIRECT);
      if (!walking) {
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: aim.x, y: aim.y }, queued: false });
      }
    }
    // A HEAL TRIP is over when the HERO is healed, which is what it came home for — the army's
    // pooled health is not the question (`HEAL_TRIP_DONE`).
    const trip = b.retreatFrom === "heal";
    const hero = trip ? this.squadHero(b) : null;
    const healed = !hero || hero.hp / Math.max(1, hero.maxHp) >= HEAL_TRIP_DONE;
    if (!b.squad.size || (allHome && healed && this.readiness(b) >= REGROUP_HP_FRACTION)) return void this.endWave(b);
    // …AND IT GIVES UP WAITING, for the same reason `gathered` does — see `REGROUP_PATIENCE`
    // for the two ways this state never ends on its own. `massing` is not "go and attack": it
    // is where the decision to creep, to attack or to keep waiting is taken, and every one of
    // those gates is still in front of a party that got here broken.
    if (b.clock - b.retreatSince >= (trip ? HEAL_TRIP_PATIENCE : REGROUP_PATIENCE)) this.endWave(b);
  }

  /**
   * DOES THE HERO GO HOME TO HEAL? — see `HEAL_TRIP_HP`. True once per wound, on the pass the
   * trip should start.
   */
  private healTrip(b: Brain): boolean {
    const hero = this.squadHero(b);
    if (!hero) return false;
    const home = b.ai.home();
    const step = healTripStep(
      b.healRoll,
      hero.hp / Math.max(1, hero.maxHp),
      Math.hypot(hero.x - home.x, hero.y - home.y) > TOWN_RADIUS,
      this.fighting(b),
      () => b.ai.randomInt(1, 100) <= HEAL_TRIP_CHANCE * 100,
    );
    b.healRoll = step.roll;
    return step.go;
  }

  /**
   * Re-state the army's order, but only every `REISSUE_PERIOD`.
   *
   * A fresh order RESTARTS a unit's path, so a squad re-committed on every army pass — twice a
   * second at the top difficulty — walks on the spot. `commit` itself is immediate and is what
   * a state TRANSITION calls (`setMode` zeroes the clock, so the first order after a change of
   * mind goes out at once); this is what the steady state calls.
   */
  private recommit(b: Brain, x: number, y: number): void {
    if ((b.reissueIn -= b.profile.armyPeriod) > 0) return;
    this.commit(b, x, y);
  }

  /**
   * THE NEXT STEP OF A MARCH — the objective itself, or a waypoint round the camps in the way.
   *
   * The army's half of what the scout has always done (`safeLeg`, `safeStep`), and see
   * `MARCH_DIRECT` for the whole of why it is a next STEP rather than a route and for the three
   * things that stop it becoming a cage. Everything about the objective — when the wave is
   * there, whether it is stuck, when to give up — is still asked of the REAL target
   * (`attacking`, `stalled`), so a detour can delay an objective and can never lose one.
   *
   * Not applied while DEFENDING: something is standing in our base and the answer to that is
   * always the shortest line to it. Nor while a vanguard is out, which `commit` settles by not
   * calling this at all for the copies.
   */
  private marchAim(b: Brain, x: number, y: number, from: { x: number; y: number } | null): { x: number; y: number } {
    const goal = { x, y };
    if (b.mode === "defending" || !from) return goal;
    if (b.clock < b.legOffUntil) return goal; // the watchdog has the net switched off
    if (Math.hypot(x - from.x, y - from.y) <= MARCH_DIRECT) return goal; // practically there
    const creeps = this.liveCreeps(goal);
    if (!creeps.length) return goal;
    const aim = safeLeg(from, goal, creeps, CREEP_BERTH, CREEP_DETOUR, this.standable);
    // Geometry that answers "stand where you are" is not a leg. `safeLeg` can hand back a point
    // on top of us — `standOff` clamps to zero when the party is already inside a berth — and an
    // army ordered onto its own feet is the freeze this rule is required never to cause.
    if (Math.hypot(aim.x - from.x, aim.y - from.y) < MARCH_STEP) return goal;
    return aim;
  }

  /**
   * Point the army at a spot — and, at the top difficulty, at a UNIT.
   *
   * `focusFire` is the clearest "this AI micros" tell there is: instead of every soldier
   * attack-moving and picking its own nearest target, the whole group is aimed at the one enemy
   * worth killing first (`worth`), which is a hero, then a spellcaster, then — when raiding —
   * a worker. An attack-move is still what everyone else gets, because a group that is ordered
   * onto one unit and nothing else walks past the thing killing it.
   *
   * **And it is where the army's TARGET DISCIPLINE lives**, which is a different rule and runs
   * at every difficulty: `hold` says whether there is still a defence worth killing before the
   * buildings (`RAZE_EDGE`), `siegeAim` says which building the artillery is knocking down
   * meanwhile, and the per-unit pass below re-aims anything that has wandered onto a Farm.
   */
  private commit(b: Brain, x: number, y: number): void {
    // WHAT IS STANDING AT THE OBJECTIVE, scanned once — the focus-fire pick, the discipline
    // gate and the siege aim all read the same list rather than walking the world three times.
    const near = this.enemiesNear(b, x, y);
    // WHICH BUILDING THIS WAVE IS TAKING DOWN (`razeAim`): the objective itself when it is one
    // of a player's buildings — `peelPass`/`nextBuilding` have already picked it off the outside
    // of the base — else the cheapest in sight of where the wave is standing. It is what the
    // SIEGE is knocking down while everybody else fights, and what everybody else knocks down
    // once the defence is broken (`razePass`). Null when there is nothing of the enemy's
    // standing here, which is every fight that is not in a base.
    const objective = !b.creeping && b.target?.id ? this.host.world.units.get(b.target.id) : undefined;
    const razeAim = objective && objective.hp > 0 && near.buildings.includes(objective)
      ? objective
      : this.siegeTarget(b, near.buildings);
    // …AND A DEFENDER THAT HAS FALLEN BACK BEHIND ITS BUILDINGS IS NOT CHASED IN — see
    // `assaultFrame`. While the wave is razing a base, the defence it reads is the part of it
    // that is still OUT HERE fighting: every reading below (the discipline gate, the focus
    // pick, the per-unit swaps) takes `bodies`, not `near.bodies`.
    const assault = razeAim && b.mode !== "defending" ? this.assaultFrame(b, razeAim) : null;
    const bodies = assault ? near.bodies.filter((t) => !this.deepIn(assault, t)) : near.bodies;
    // Is the defence still worth killing before the buildings are? See `RAZE_EDGE`.
    const hold = this.holdTheLine(b, bodies);
    const focus = b.profile.focusFire ? this.focusTarget(b, bodies, x, y) : null;
    // WHERE THE ARMY IS, for the cohesion rule below — and it is the CAPTAIN when there is one.
    //
    // "The army follows its hero" is the developer's own framing and it is a better anchor than
    // a centre of mass for the reason a centroid always is: the centroid of a hero at a creep
    // camp and six soldiers at home is a point in the middle of the map that nobody is standing
    // on and nobody should walk to. Anchoring on the captain makes the same rule say the right
    // thing — the soldiers close on the hero, and the hero itself is held back by it whenever
    // IT is the one out in front, which is the case that gets a hero killed.
    //
    // Cohesion holds a marching army together; it must NOT hold a defence back. Something is
    // standing in the base, everyone who can reach it should be swinging at it, and a Grunt
    // that is "ahead of the group" on the way home is a Grunt that got there first.
    const centre = b.mode === "defending" ? null : this.armyAnchor(b);
    // …AND THE CAPTAIN IS NOT EXEMPT FROM ITS OWN RULE. `armyAnchor` IS the captain whenever
    // there is one, so `strayed` measured against it is a distance of zero for the captain: the
    // one unit cohesion never held back was the hero, which is the unit whose death loses the
    // game and the unit most likely to be out in front, because it is usually the fastest thing
    // in the group. A Blademaster under Wind Walk is 10-70 % faster again (`[AOwk]` DataB), and
    // it showed: "the Blademaster seems to be using Windwalk to leave its army and go and fight
    // another creep camp while its army is currently fighting another one." The hero is held to
    // the BODY — the rest of the squad, itself left out — so the same rule can be asked of it.
    const captain = centre ? this.squadHero(b) : null;
    const body = captain ? this.bodyCentre(b, captain) : null;
    // THE SAFETY NET. Everything below aims at `mx`/`my` — the objective, or the waypoint that
    // keeps the walk out of the camps between here and it (`marchAim`) — while `x`/`y` stay the
    // real objective for the focus-fire pick, which is about a BODY rather than about a walk.
    const march = this.marchAim(b, x, y, centre ?? this.squadCentre(b));
    const mx = march.x;
    const my = march.y;
    // …and the watchdog that guarantees the net can never be the reason the army stops. It runs
    // only while a detour is actually in force: a party standing still on the straight line is
    // `stalled`/`freezePass`'s business and switching detours off would not help it.
    const anchor0 = centre ?? this.squadCentre(b);
    // IS THIS A MARCH OR A FIGHT? See `marching` — a march is walked, not fought. The world
    // scan behind the third clause is only run when the first two have already passed.
    const travelling = !!anchor0 && marching(b.mode, anchor0, x, y) && !this.armyInReach(b, anchor0);
    if (!anchor0 || (mx === x && my === y) || this.fighting(b)) {
      b.leg.was = null;
    } else if (!b.leg.was || Math.hypot(anchor0.x - b.leg.was.x, anchor0.y - b.leg.was.y) > MARCH_PROGRESS) {
      b.leg.was = { x: anchor0.x, y: anchor0.y };
      b.leg.since = b.clock;
    } else if (b.clock - b.leg.since >= MARCH_STUCK) {
      b.leg.was = null;
      b.legOffUntil = b.clock + MARCH_IGNORE;
    }
    // THE ILLUSIONS ARE IN FRONT, ON PURPOSE — see `vanguardPass`. For the length of the lead
    // the only thing this commit moves is the copies; the body was stopped where it stands and
    // nothing here may start it walking again.
    const vanguard = b.vanguardUntil > b.clock;
    // TANKS FIRST — see `tankHold`. Decided once for the pass: which RANKS are still held back.
    const heldRanks = travelling || vanguard ? null : this.tankHold(b, x, y, bodies);
    // …and the share of it told off onto the tower guarding the edge of the base (`towerDetail`).
    const detail = travelling || vanguard ? null : this.towerDetail(b, assault);
    // The blows the ranged line has been told to put on a wounded body this pass (`finishPick`).
    const owed = new Map<number, number>();
    for (const u of this.squadUnits(b)) {
      if (vanguard) {
        if (!isCopy(u)) continue;
        // Straight at the camp, and no cohesion: being out ahead of the anchor is the whole
        // job, and `strayed` would walk every copy back to the hero it is supposed to be
        // walking in front of. The re-issue guard is `commit`'s own, for the same reason — an
        // attack-move restated every pass is a full path search per copy.
        if (u.order === "attackmove" && Math.hypot(u.amDestX - x, u.amDestY - y) <= REISSUE_SLACK) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "attackmove", x, y }, queued: false });
        // THE LEAD IS MEASURED FROM HERE — this copy has just been pointed at the camp, and the
        // press is the wrong moment to count from (see `VANGUARD_LEAD`). `min`, never `max`:
        // the deadline may only ever come in, so a copy that reaches the camp, idles and is
        // re-ordered cannot keep pushing it out and hold the army still for the rest of the
        // match. `VANGUARD_SPAWN_GRACE` is what it is coming in FROM.
        b.vanguardUntil = Math.min(b.vanguardUntil, b.clock + VANGUARD_LEAD);
        continue;
      }
      // A unit that is HEALING is not ordered anywhere. It is standing in the base with a Salve
      // on it or its head in a Moon Well, and marching it out is what makes the heal pointless.
      // Nor is one two steps from a drop it is walking to — the loot pass only ever sends a
      // hero somewhere nothing hostile is standing (plus/items.ts `loot`), so this cannot leave
      // one wandering into a fight.
      // …and neither is one that has been WALKED OUT of the fight (`pullPass`). It is behind
      // the line on its own clock, and an attack-move issued over the top of that is the whole
      // army's order undoing one soldier's — which is how a pull-back becomes a see-saw.
      if (this.recovering(u) || u.order === "getitem" || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      // …nor a hero on a SHOP errand, `massing`'s own skip. The one errand that is still running
      // when this is called is the defence's Potion of Healing (plus/items.ts `defenceChance`):
      // a few steps to our own shop, and `defendPass` re-committing the army every pass would
      // turn it round before it got there. Every other errand is let go the moment there is a
      // wave out (`PlusItems.shop`).
      if (u.id === b.items.errand) continue;
      // …nor is one that is still FADING. `cloaked && !invisible` is the Transition Time of an
      // invisibility that has been pressed and has not landed yet (`[AOwk]` DataA = 0.6 s), and
      // an attack ordered inside that window is the one thing that throws the press away: the
      // swing breaks the walk, and the Backstab Damage the fade was going to pay is not owed
      // yet (world.ts `breakInvisibility`). The caster is already holding the right blow for
      // this hero (plus/casting.ts `backstabPass`); the army's job is to not undo it. It skips
      // a unit for the length of one transition and only after that unit has just spent a
      // cooldown on being unseen, so nothing can be held here that is not about to vanish.
      if (u.cloaked && !u.invisible) continue;
      // THE ARMY MOVES AS ONE BODY. A unit that has pulled AHEAD of the group waits for it
      // instead of walking on — see `COHESION_RADIUS`, and note the two conditions that make
      // this a regroup rather than a leash: it only ever holds back the units in FRONT (the
      // ones behind are already being carried forward by the same order), and it never touches
      // a unit that is in a fight. The hero is not exempt: a hero out in front of its army is
      // the single most expensive thing on the map standing on its own.
      const anchor = captain && u.id === captain.id ? body : centre;
      // Measured against the WAYPOINT, not the objective: "who is out in front" is a question
      // about the direction the army is actually walking, and on a detour those are different
      // directions — judged against the objective, the whole army reads as trailing and the
      // leaders are never held at all.
      const apart = anchor ? this.strayed(b, u, anchor, mx, my) : "none";
      if (apart === "wait") {
        // OUT IN FRONT: it stands where it is until the body is with it, and is NOT walked
        // back — see `strayed`. Stopped rather than merely skipped, because skipping leaves it
        // walking on under the attack-move it is already carrying, which is the whole of being
        // out in front. Once is enough: a unit that has stopped has nothing to re-state to.
        if (u.moving || u.order === "move" || u.order === "attackmove") {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
        }
        continue;
      }
      if (apart === "follow" && anchor) {
        // LOST BEHIND: walk to the army — and to ground it can actually STAND on. The anchor is
        // a centre of mass whenever the captain is the one being held (`body`), and a centroid
        // is a piece of arithmetic rather than a place: the middle of a group spread round a
        // treeline is inside the trees, and a move order at a point no unit may occupy is a
        // best-effort path that ends against the nearest blocked cell. That is the other half
        // of "stuck looking at a wall of trees", and it is ours rather than the pathfinder's.
        const to = this.standSpot(u, anchor);
        // Already walking back to about there: leave it alone. A move order RESTARTS the path
        // search (the same cost the attack-move guard below is about), and the centre of mass
        // drifts by a few units every pass — so without this the whole tail of the army would
        // re-path every `REISSUE_PERIOD` for a destination that had not really moved. See
        // `moveGoal` for where a plain move records its destination, and for why the end of its
        // path is not it — a straggler walking back through a crowd is precisely the unit that
        // parks short of its goal, which is the case that read as stale every pass.
        const end = moveGoal(u);
        if (end && Math.hypot(end.x - to.x, end.y - to.y) <= REISSUE_SLACK) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: to.x, y: to.y }, queued: false });
        continue;
      }
      // THE MARCH IS A WALK. While the party is travelling (`travelling`) every member gets a
      // plain MOVE, and that single word is the whole of the fix: a `move` order does not
      // auto-acquire (SimWorld's order switch runs `tickAttackMove` for an attack-move and
      // nothing of the sort for a move), so a camp beside the road cannot reach into the
      // column and take a soldier out of it — and one it has ALREADY taken is put back on the
      // march, because the order replaces the `attack` it was holding. Reported: "some army
      // units are distracted by creep camps and they stop following their captain."
      //
      // It is also what a player does. `marchAim` already walks the party AROUND the camps in
      // the way; attack-moving along that detour asks the army to fight the very thing the
      // detour was drawn to avoid, and the units at the outside of the column are the ones
      // near enough to answer. What the AI loses by walking instead is the free hits on
      // whatever it passes, which is exactly what it should be giving up to arrive as one body.
      if (travelling) {
        // Already walking to about there: leave it. A move order RESTARTS the path search,
        // which is the cost `REISSUE_SLACK` exists for on the attack-move below — and where a
        // plain move keeps its destination is `moveGoal`.
        const end = moveGoal(u);
        if (end && Math.hypot(end.x - mx, end.y - my) <= REISSUE_SLACK) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: mx, y: my }, queued: false });
        continue;
      }
      // SIEGE IS FOR THE BUILDINGS — and it is asked BEFORE the focus-fire pick, because a
      // Demolisher swinging at a Grunt beside the Barracks is a Demolisher doing a quarter of
      // its job. `weaponVs` is the sim's own answer to "may this unit hit that at all": a
      // Mortar Team's ground shot lists no `structure` and it is the SECOND slot that knocks
      // walls down, so a unit that has no such slot falls through to the ordinary rules rather
      // than being ordered at something it can only stand next to.
      //
      // …and it runs DURING a fight too, which is the developer's *"siege units should focus
      // buildings more, because that's useful even during a fight"*: nothing here asks `hold`
      // or whether there is an enemy beside the gun. A gun whose wave target is out of its
      // reach takes the best building it CAN reach (`siegeNear`) rather than walking through
      // the defence to the one the wave picked.
      if (heldRanks && heldRanks.has(tankRank(u)) && !u.isPeon && !isSiege(u) && !heldRanks.targeted.has(u.id)) {
        this.holdBack(b, u, x, y, anchor ?? u, tankRank(u) === TANK_RANGED ? HOLD_BACK_RANGED : tankRank(u) === TANK_MELEE ? HOLD_BACK_MELEE : HOLD_BACK_HERO);
        continue;
      }
      if (!u.isPeon && isSiege(u)) {
        let aim = razeAim && this.host.world.weaponVs(u, razeAim)
          && Math.hypot(u.x - razeAim.x, u.y - razeAim.y) <= this.siegeReach(u)
          ? razeAim
          : this.siegeNear(u, near.buildings)
            ?? (razeAim && this.host.world.weaponVs(u, razeAim)
              && Math.hypot(u.x - razeAim.x, u.y - razeAim.y) <= CLEARED_RADIUS ? razeAim : null);
        // TOO CLOSE TO SHOOT — the siege four's `minRange` (250, UnitWeapons) is a DEAD ZONE the
        // gun cannot fire into (docs/artillery.md): a Demolisher ordered at the Barracks it has
        // walked up against walks into its wall, or round it, and shells whatever else it passes.
        // Reported: "it cannot attack because some siege units … have a minimum range". Another
        // building it CAN shell from where it stands comes first (`siegeNear` skips the dead
        // zone); failing that the gun backs off to beyond its minimum range and fires from there.
        if (aim && this.siegeTooClose(u, aim)) {
          const other = this.siegeNear(u, near.buildings);
          if (!other) {
            this.siegeBackOff(b, u, aim);
            continue;
          }
          aim = other;
        }
        if (aim) {
          if (u.order === "attack" && u.targetId === aim.id) continue;
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: aim.id }, queued: false });
          continue;
        }
      }
      // THE TOWER DETAIL — see `TOWER_SHARE`. Ahead of the focus pick, which would otherwise
      // take every one of them off the tower for the first caster that walked into sight.
      if (detail?.crew.has(u.id)) {
        if (u.order === "attack" && u.targetId === detail.tower.id) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: detail.tower.id }, queued: false });
        continue;
      }
      // THE WOUNDED IN REACH COME BEFORE THE GROUP'S FOCUS, for a ranged unit — see
      // `FINISH_HP`. Only what it can shoot from where it stands, under our own eyes.
      if (b.profile.finishWounded && !u.isPeon && u.weapon?.ranged) {
        const kill = finishPick(u, bodies, owed, (t) => b.ai.knows(t) && !!this.host.world.weaponVs(u, t));
        if (kill && u.weapon) {
          owed.set(kill.id, (owed.get(kill.id) ?? 0) + meanBlow(u.weapon));
          if (u.order === "attack" && u.targetId === kill.id) continue;
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: kill.id }, queued: false });
          continue;
        }
      }
      // …and a NETTED enemy in reach, for a ranged unit — see `nettedPick`. After the wounded
      // (a kill shot is still the better use of the arrow) and before the group's focus.
      if (b.profile.difficulty !== MELEE_NEWBIE && !u.isPeon && u.weapon?.ranged) {
        const net = nettedPick(u, bodies, (t) => b.ai.knows(t) && !!this.host.world.weaponVs(u, t));
        // …unless the group is finishing a HERO, which outranks a net.
        if (net && net !== focus && !(focus?.isHero && heroKillable(focus))) {
          if (u.order === "attack" && u.targetId === net.id) continue;
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: net.id }, queued: false });
          continue;
        }
      }
      // A MELEE HERO swings at what it can REACH — see `meleeHeroPick`. The group's focus is
      // the answer only when it is already beside the hero; a Priest at the back of the line is
      // not walked to through everything standing in front of it.
      const meleeHero = b.profile.meleeHeroReach && u.isHero && !!u.weapon && !u.weapon.ranged;
      if (meleeHero) {
        const pick = meleeHeroPick(u, bodies, focus, aimCtx(b.profile), SWAP_LOOK,
          (t) => b.ai.knows(t) && !!this.host.world.weaponVs(u, t));
        if (pick) {
          if (u.order === "attack" && u.targetId === pick.id) continue;
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: pick.id }, queued: false });
          continue;
        }
      }
      if (focus && !meleeHero && !u.isPeon && this.host.world.weaponVs(u, focus)) {
        if (u.order === "attack" && u.targetId === focus.id) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: focus.id }, queued: false });
        continue;
      }
      // A unit already swinging at something is left alone: re-aiming a melee fighter at the
      // far end of a base every few seconds is how an army walks past what is killing it.
      //
      // …UNLESS what it is swinging at is a healthy enemy HERO, in which case it is broken off.
      // This is the anti-chase rule applied to the whole army rather than only to the focus-fire
      // path, and it had to be: `focusTarget` is the only other place that knows about heroes,
      // and it does not run below Insane (`focusFire`) — so on Normal nothing whatever stopped
      // the group parking on a hero it could not finish while the army that came with it killed
      // them. (Observed, and reported: "the AI units still focused the hero quite a lot".) The
      // hero premium in plus/targeting.ts is deliberately conditional on `heroKillable` for
      // exactly this reason; without this the ARMY had no such condition at all.
      //
      // …and the SECOND thing it must not stay parked on is a BUILDING while there is still a
      // defence standing (`stuckOnBuilding`). Reported: the army walks into a base and punches
      // the Farm on the edge of it while the defenders kill it from behind. A Farm does not
      // shoot back and will still be standing when the fight is over; the ladder prices one at
      // a seventh of a soldier for exactly that reason (plus/targeting.ts `BUILDING`), and this
      // is where a unit that has already picked one up is taken off it.
      //
      // BOTH are asked of any unit carrying a live TARGET rather than only of one whose ORDER
      // is "attack", and that is most of the rule: an attack-move does NOT change a unit's
      // order when it engages — `tickAttackMove` swings with `order` still "attackmove" (see
      // `fighting`) — so nearly every soldier in a base is a unit whose order says "attackmove"
      // and whose `targetId` is the building it is hitting. Read off the order alone, neither
      // rule saw the army it was written for.
      // NOT INTO THE BASE AFTER THEM. A unit whose target has fallen back past the building the
      // wave is razing (`deepIn`) is taken off it and put back on that building — the base is
      // worked through from the outside, and the defender will be in reach again when the
      // buildings in front of it are down. Asked of every unit and every difficulty, because
      // the chase is the sim's own acquisition as often as it is any order of ours.
      if (assault && razeAim && u.targetId && this.chasingIn(b, assault, u)) {
        if (this.host.world.weaponVs(u, razeAim)) {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: razeAim.id }, queued: false });
        } else {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attackmove", x: razeAim.x, y: razeAim.y }, queued: false });
        }
        continue;
      }
      if (u.targetId) {
        const swap = this.stuckOnHero(b, u) ? this.besideHero(b, u)
          : this.stuckOnBuilding(b, u) ? this.besideBuilding(b, u, bodies, hold ? SWAP_LOOK : RAZE_CLOSE)
          : null;
        if (swap) {
          // Re-aimed at a BODY rather than merely released. An attack-move here would be
          // answered by the sim's own acquisition, which takes the NEAREST enemy — and the hero
          // (or the Farm) it just walked away from is standing right there, so the group would
          // pick it up again on the next tick and this would be a four-second loop instead of a
          // decision.
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: swap.id }, queued: false });
          continue;
        }
      }
      // THE DEFENCE IS BROKEN: take the base down, one building at a time and all together —
      // see `razePass`. Asked before the "leave an explicit attack alone" rule below, because a
      // unit left on the Farm it was ordered onto would never move on to the Barracks beside it.
      if (razeAim && !hold && this.razePass(b, u, razeAim, bodies)) continue;
      // Nothing better to hit: a unit that was explicitly ORDERED onto something is left
      // swinging at it, exactly as before. One merely auto-acquiring under an attack-move
      // falls through to the re-issue guard below, which is where it always went.
      if (u.targetId && u.order === "attack") continue;
      // …and so is a unit already walking to this same spot. A re-issued attack-move
      // RESTARTS the search (SimWorld.issueAttackMove calls pathTo), so re-stating an order
      // nothing has changed about buys nothing and costs a full-map A* per soldier — the
      // session logs had `aiAttackPass` at 100-420 ms every REISSUE_PERIOD, which is a whole
      // wave re-pathing across the map inside ONE sim step (docs/perf-logging.md). A player
      // does not re-drag their army onto the same pixel every four seconds either; what the
      // re-issue is FOR is a target that has moved, and REISSUE_SLACK is how far it has to
      // have moved to be worth a new route. En-route acquisition is unaffected — that is
      // tickAttackMove's business and does not read the destination.
      if (u.order === "attackmove" && Math.hypot(u.amDestX - mx, u.amDestY - my) <= REISSUE_SLACK) continue;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "attackmove", x: mx, y: my }, queued: false });
    }
    // A vanguard is re-considered EVERY army pass rather than every `REISSUE_PERIOD`. The copies
    // do not exist yet when the wand is pressed — spawning is asynchronous, the request is
    // drained by the renderer (docs/illusions.md) — so the pass that throws them cannot also
    // order them, and waiting four seconds for the next one would spend most of the lead
    // standing still. It costs nothing: inside the window this loop only ever looks at the
    // copies, and their attack-move is not re-issued once it is pointed at the camp.
    b.reissueIn = vanguard ? 0 : REISSUE_PERIOD;
  }

  /**
   * THE ARMY GOES IN IN TANK ORDER — `PlusProfile.tankFirst` (Insane). Ranks by `tankRank`:
   * summons, melee soldiers, heroes, the ranged line. A rank is HELD while some rank in front of
   * it is in the squad and none of those is engaged yet — engaged meaning swinging in range
   * (`inCombat`) or being swung at — so the Riflemen and Archers stand off while the Water
   * Elemental and the Footmen take the camp's first blows, and walk in the moment they have.
   * Returns the held ranks (and every unit an enemy is already aiming at, which is never held:
   * standing off is pointless for a body that is being hit), or null for none.
   *
   * Bounded by `TANK_HOLD_MAX` per objective, so a front line that cannot reach the enemy (a
   * camp over a cliff, flyers) never parks the ranged line for good.
   */
  private tankHold(b: Brain, x: number, y: number, bodies: readonly SimUnit[]): (Set<number> & { targeted: Set<number> }) | null {
    if (!b.profile.tankFirst || b.mode === "defending" || !bodies.length) return (b.tankHoldAt = null);
    if (!b.tankHoldAt || Math.hypot(b.tankHoldAt.x - x, b.tankHoldAt.y - y) > REISSUE_SLACK * 2) {
      b.tankHoldAt = { x, y, since: b.clock };
    }
    if (b.clock - b.tankHoldAt.since > TANK_HOLD_MAX) return null;
    const targeted = new Set<number>();
    for (const t of bodies) if (t.targetId) targeted.add(t.targetId);
    const present = new Set<number>();
    const engaged = new Set<number>();
    for (const u of this.squadUnits(b)) {
      if (u.isPeon || isCopy(u) || this.recovering(u)) continue;
      const r = tankRank(u);
      present.add(r);
      if (u.inCombat || targeted.has(u.id)) engaged.add(r);
    }
    const held = new Set<number>() as Set<number> & { targeted: Set<number> };
    held.targeted = targeted;
    // On a CREEP RUN the melee line waits for the summons too: the wolves, the Water Elemental,
    // the Treants and the Beastmaster's pets take the camp's first blows, then the Grunts walk in
    // (the developer's report — see `summonAhead` in plus/casting.ts, which throws them early so
    // that there is something in front to wait for). Against a player the soldiers do not wait:
    // a summon is one body, and the line that stands off an army hands it the first volley.
    for (const r of b.creeping ? [TANK_MELEE, TANK_HERO, TANK_RANGED] : [TANK_HERO, TANK_RANGED]) {
      const ahead = [...present].filter((p) => p < r);
      if (ahead.length && !ahead.some((p) => engaged.has(p))) held.add(r);
    }
    if (!held.size) {
      // The front is in: the hold is spent for this objective.
      b.tankHoldAt.since = -Infinity;
      return null;
    }
    return held;
  }

  /** Stand `u` off `standoff` from the fight at (x, y), on the side the army is coming from — a
   *  plain MOVE, which does not acquire, so nothing in range pulls it in early. */
  private holdBack(b: Brain, u: SimUnit, x: number, y: number, from: { x: number; y: number }, standoff: number): void {
    const dx = from.x - x;
    const dy = from.y - y;
    const len = Math.hypot(dx, dy) || 1;
    const off = Math.hypot(u.x - x, u.y - y);
    if (off >= standoff && off <= standoff + HOLD_BACK_BAND && !u.targetId) {
      // Already standing about there: wait rather than walk on.
      if (u.moving || u.order === "attackmove") this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
      return;
    }
    const spot = this.walkableNear({ x: x + (dx / len) * standoff, y: y + (dy / len) * standoff }) ?? from;
    const end = moveGoal(u);
    if (end && Math.hypot(end.x - spot.x, end.y - spot.y) <= REISSUE_SLACK) return;
    this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
  }

  /**
   * Is this unit swinging at a HEALTHY enemy hero — one it is not going to finish?
   *
   * `heroKillable` is the game's own line (plus/targeting.ts `HERO_KILL_HP`): below it a hero is
   * the best target on the field and every blow is worth landing, above it a hero is a strong
   * soldier with an escape and a healer, and hitting one is hitting the enemy's most expendable
   * hit points. A unit stuck on the second kind is re-aimed by its caller.
   *
   * Not applied to a hero of OURS: our own hero picks its fights through the caster and the
   * ordinary acquisition, and a duel is sometimes the right answer for it.
   */
  private stuckOnHero(b: Brain, u: SimUnit): boolean {
    if (u.isHero) return false;
    const t = u.targetId ? this.host.world.units.get(u.targetId) : null;
    if (!t || !t.isHero || t.hp <= 0) return false;
    return !heroKillable(t) && b.ai.hostileTo(t);
  }

  /** Something else to hit: the nearest enemy body beside the hero this unit is stuck on. A
   *  building is a last resort rather than a target — walking off to punch a Farm while the
   *  fight goes on behind you is its own mistake — so one is only taken when nothing else is
   *  in reach at all, and a worker counts as somebody. */
  private besideHero(b: Brain, u: SimUnit): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = SWAP_LOOK;
    let fallback: SimUnit | null = null;
    for (const t of this.host.world.units.values()) {
      if (t.hp <= 0 || t.isHero || t.invulnerable) continue;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      if (d > SWAP_LOOK) continue; // …before the alliance lookup — see `enemyNear`
      if (!b.ai.hostileTo(t)) continue;
      if (t.building) {
        if (!fallback) fallback = t;
        continue;
      }
      if (d < bestD) { bestD = d; best = t; }
    }
    return best ?? fallback;
  }

  /**
   * WHAT IS STANDING AT THE OBJECTIVE — one world walk, three questions.
   *
   * `bodies` is everything the army should be KILLING: the enemy's units, and the buildings
   * that are part of the fight because they shoot back (`isTower`). `buildings` is everything
   * it is here to KNOCK DOWN, which is a player's structures and nothing else — a tree, a gate
   * and a neutral shop are not a town.
   *
   * A tower is deliberately in BOTH: it is a soldier that cannot retreat as far as the army is
   * concerned, and it is also the first thing the siege should be pointed at.
   *
   * Not gated on `knows`, the same as `focusTarget` has always been: this is a list of what is
   * within `CLEARED_RADIUS` of the spot the wave is standing on and fighting over, which its
   * own eyes cover several times over. (`scoutInDanger` and `contactPass` do ask, because those
   * two read ground the AI is not standing on.)
   *
   * Gated on `detects`, though, which standing there does NOT settle. The Murloc camps of Echo
   * Isles have a Nightcrawler that melds at night, and it stands nearest the camp's centre — so
   * the focus pick named it, the sim dropped the attack the same tick (nobody of ours can see
   * it), and the next commit named it again: an army standing idle beside three Murlocs asleep,
   * re-ordered every `REISSUE_PERIOD` at nothing, until the stall watchdog took it home.
   */
  private enemiesNear(b: Brain, x: number, y: number): { bodies: SimUnit[]; buildings: SimUnit[] } {
    const bodies: SimUnit[] = [];
    const buildings: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === b.ai.player || u.invulnerable) continue;
      if (Math.hypot(u.x - x, u.y - y) > CLEARED_RADIUS) continue; // …before the alliance lookup — see `enemyNear`
      if (!b.ai.hostileTo(u) || !b.ai.detects(u)) continue;
      if (!u.building) {
        bodies.push(u);
        continue;
      }
      if (isTower(u)) bodies.push(u);
      // A PLAYER's structure. `owner` outside the melee slots is the neutral players — the
      // shops, the gold mines and the creeps' own buildings — and a destructible carries its
      // own target class (`targetKey`, "debris"/"wall"), so neither is ever a razing target.
      if (!u.targetKey && u.owner >= 0 && u.owner < MELEE.MAX_PLAYERS) buildings.push(u);
    }
    return { bodies, buildings };
  }

  /**
   * THE LINE A BASE ASSAULT HOLDS — where the wave's army stands and how far from it the
   * building it is razing is (`razeAim`). A defender further from the army than that building,
   * by more than `DEEP_SLACK`, has fallen back BEHIND the buildings (`deepIn`), and the
   * developer's rule for it is *"continue attacking the buildings and work its way inside
   * instead of chasing the enemy's units deep into the enemy's base"*.
   *
   * Measured from the squad's CENTRE, not the captain: the captain is the unit most likely to
   * have run in after somebody, and a line measured from wherever it got to moves with it.
   * `near` is every one of our fighting bodies, for `deepIn`'s exception.
   */
  private assaultFrame(b: Brain, razeAim: SimUnit): AssaultFrame | null {
    const from = this.squadCentre(b);
    if (!from) return null;
    const near: Array<{ x: number; y: number; id: number }> = [];
    for (const u of this.squadUnits(b)) {
      if (u.isPeon || isCopy(u) || u.hp <= 0) continue;
      near.push({ x: u.x, y: u.y, id: u.id });
    }
    return { from, line: Math.hypot(razeAim.x - from.x, razeAim.y - from.y) + DEEP_SLACK, near };
  }

  /**
   * Has this enemy fallen back behind the buildings — past the assault's line, and NOT fighting
   * us from there? The exception is the one a player makes without thinking: a defender that
   * is swinging at one of ours, or standing within `RAZE_CLOSE` of one (its own weapon's reach,
   * for an archer or a tower shooting over a Farm), is in the fight wherever it is standing, and
   * is fought.
   */
  private deepIn(f: AssaultFrame, t: SimUnit): boolean {
    if (Math.hypot(t.x - f.from.x, t.y - f.from.y) <= f.line) return false;
    const reach = Math.max(RAZE_CLOSE, (t.weapon?.range ?? 0) + DEEP_SLACK);
    for (const p of f.near) {
      if (t.targetId === p.id) return false;
      if (Math.hypot(t.x - p.x, t.y - p.y) <= reach) return false;
    }
    return true;
  }

  /**
   * WHICH TOWER, AND WHO GOES — see `TOWER_SHARE`. Only on an attack (a defence is fought in our
   * own base, and a creep camp has no towers), only a tower our own eyes have on it, and never
   * one that has fallen back behind the buildings (`deepIn`) — that one is the peel's to reach.
   * The crew is the soldiers nearest the tower that can hit it at all (`weaponVs`), a unit
   * already on it counting as standing beside it so the detail does not change hands every pass.
   */
  private towerDetail(b: Brain, assault: AssaultFrame | null): { tower: SimUnit; crew: Set<number> } | null {
    if (b.mode !== "attacking" || b.creeping) return null;
    const from = this.squadCentre(b);
    if (!from) return null;
    let tower: SimUnit | null = null;
    let bestD = Infinity;
    for (const t of this.host.world.units.values()) {
      if (!t.building || t.hp <= 0 || t.owner === b.ai.player || t.invulnerable || !isTower(t)) continue;
      const d = Math.hypot(t.x - from.x, t.y - from.y);
      if (d > (t.weapon?.range ?? 0) + TOWER_LOOK || d >= bestD) continue;
      if (!b.ai.hostileTo(t) || !b.ai.knows(t)) continue;
      if (assault && this.deepIn(assault, t)) continue;
      bestD = d;
      tower = t;
    }
    if (!tower) return null;
    const t = tower;
    const able: Array<{ u: SimUnit; d: number }> = [];
    for (const u of this.squadUnits(b)) {
      if (u.hp <= 0 || u.isPeon || u.isHero || isCopy(u) || isSiege(u)) continue;
      if (this.recovering(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      if (!this.host.world.weaponVs(u, t)) continue;
      const d = u.targetId === t.id ? 0 : Math.hypot(u.x - t.x, u.y - t.y);
      able.push({ u, d });
    }
    if (!able.length) return null;
    able.sort((p, q) => p.d - q.d);
    const n = Math.min(able.length, Math.max(TOWER_CREW_MIN, Math.ceil(able.length * TOWER_SHARE)));
    return { tower: t, crew: new Set(able.slice(0, n).map((p) => p.u.id)) };
  }

  /** Is this unit following a defender in — its target is an enemy BODY that has fallen back
   *  behind the buildings (`deepIn`) and is out of `RAZE_CLOSE` of it? A tower is not a body
   *  here: the ladder already decides when a tower is the next building. */
  private chasingIn(b: Brain, f: AssaultFrame, u: SimUnit): boolean {
    if (u.isPeon || isSiege(u)) return false;
    const t = (u.targetId ? this.host.world.units.get(u.targetId) : undefined);
    if (!t || t.hp <= 0 || t.building || !b.ai.hostileTo(t)) return false;
    if (Math.hypot(t.x - u.x, t.y - u.y) <= RAZE_CLOSE) return false;
    return this.deepIn(f, t);
  }

  /** Is this wave razing a base right now — its objective one of a player's buildings, with the
   *  army within `PEEL_RANGE` of it? `contactPass` leaves such a wave alone (see there). */
  private assaulting(b: Brain): boolean {
    if (b.mode !== "attacking" || b.creeping || !b.target?.id) return false;
    const t = this.host.world.units.get(b.target.id);
    if (!t || t.hp <= 0 || !t.building || !b.ai.hostileTo(t)) return false;
    const from = this.squadCentre(b);
    return !!from && Math.hypot(t.x - from.x, t.y - from.y) <= PEEL_RANGE;
  }

  /**
   * IS THERE STILL A DEFENCE WORTH KILLING FIRST? — the gate on the whole target discipline.
   *
   * See `RAZE_EDGE`. Priced with `armyPower` over what is left standing at the objective, our
   * squad on the other side of it, so the answer moves as the fight does: a wave that walks in
   * against six defenders holds its discipline, and the same wave four kills later is let off
   * it and gets on with the buildings.
   *
   * Workers are not a defence — a Peasant with a hammer is not what stops an army razing a base
   * — but a TOWER is, and it is already in the list `enemiesNear` builds.
   */
  private holdTheLine(b: Brain, defence: readonly SimUnit[]): boolean {
    const fighters: Fighter[] = [];
    for (const u of defence) {
      if (u.isPeon || isCopy(u)) continue; // a picture of an army is not one (docs/illusions.md)
      fighters.push({ dps: this.dpsOf(u), hp: Math.max(0, u.hp), maxHp: Math.max(1, u.maxHp) });
    }
    const power = armyPower(fighters);
    if (power <= 0) return false; // nothing armed left here — the buildings ARE the fight now
    return power * RAZE_EDGE > this.powerOf(this.squadUnits(b));
  }

  /**
   * WHICH BUILDING THE WAVE IS KNOCKING DOWN when its objective is not one — one for the whole
   * wave, by `razeCost` measured from the army.
   *
   * One rather than each unit's own nearest, because siege is slow and splashes: four
   * Demolishers on one Barracks bring it down in the time one of them spends walking between
   * four different ones. From the ARMY, so the one picked is on the outside of the base
   * (`PEEL_RANGE`); a tower, then a building that produces, ahead of one at about the same
   * distance. Whether a given gun can reach it, and whether it can hit it at all, is `commit`'s
   * business.
   */
  private siegeTarget(b: Brain, buildings: readonly SimUnit[]): SimUnit | null {
    const from = this.armyAnchor(b);
    if (!from) return null;
    let best: SimUnit | null = null;
    let bestCost = Infinity;
    for (const u of buildings) {
      if (u.hp <= 0) continue;
      const cost = razeCost(u, Math.hypot(u.x - from.x, u.y - from.y), this.producing(u));
      if (cost < bestCost) { bestCost = cost; best = u; }
    }
    return best;
  }

  /** How far a siege gun will reach for a building without walking into the base for it: its
   *  own longest structure-capable range, and a few steps more. */
  private siegeReach(u: SimUnit): number {
    let range = 0;
    for (const w of u.weapons) {
      if (!w.enabled || w.cooldown <= 0) continue;
      if (w.targets.length && !w.targets.includes("structure") && w.weaponType !== WeaponType.Artillery
          && w.weaponType !== WeaponType.ArtilleryLine) continue;
      range = Math.max(range, w.range);
    }
    return range + SIEGE_STEP;
  }

  /** Is `t` inside the DEAD ZONE of the weapon `u` would hit it with — nearer, hull to hull,
   *  than its `minRange`? The sim's own test (SimWorld's `deadZone`, measured as `gap`), so the
   *  AI and the gun never disagree about whether it can fire. */
  private siegeTooClose(u: SimUnit, t: SimUnit): boolean {
    const w = this.host.world.weaponVs(u, t);
    const dz = w && w.ranged ? w.minRange : 0;
    return dz > 0 && Math.hypot(t.x - u.x, t.y - u.y) - u.radius - t.radius < dz;
  }

  /**
   * Walk a siege gun straight AWAY from a building it is too close to shell, to just beyond its
   * minimum range (`SIEGE_BACKOFF` past it), where the next pass finds it able to fire. Away
   * along the line from the building to the gun — the side it came in from, which is the side
   * its own army is on — and once: a gun already walking to about that point is left to walk.
   */
  private siegeBackOff(b: Brain, u: SimUnit, t: SimUnit): void {
    const w = this.host.world.weaponVs(u, t);
    const dz = w && w.ranged ? w.minRange : 0;
    let dx = u.x - t.x;
    let dy = u.y - t.y;
    let len = Math.hypot(dx, dy);
    if (len < 1) {
      const home = this.armyAnchor(b) ?? this.rally(b);
      dx = home.x - t.x;
      dy = home.y - t.y;
      len = Math.hypot(dx, dy) || 1;
    }
    const out = t.radius + u.radius + dz + SIEGE_BACKOFF;
    const x = t.x + (dx / len) * out;
    const y = t.y + (dy / len) * out;
    const end = moveGoal(u);
    if (end && Math.hypot(end.x - x, end.y - y) <= SIEGE_BACKOFF) return;
    this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x, y }, queued: false });
  }

  /** The best building a siege gun can hit from about where it stands (`siegeReach`) — for a gun
   *  the wave's own target is out of reach of. By `razeValue` alone, distance only breaking
   *  ties: a gun does not WALK to what is already in its range, so the nearer of two is not the
   *  cheaper one, and a tower in range is the first thing it shells. */
  private siegeNear(u: SimUnit, buildings: readonly SimUnit[]): SimUnit | null {
    const reach = this.siegeReach(u);
    let best: SimUnit | null = null;
    let bestCost = Infinity;
    for (const t of buildings) {
      if (t.hp <= 0) continue;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      if (d > reach || !this.host.world.weaponVs(u, t) || this.siegeTooClose(u, t)) continue;
      const cost = d - razeValue(t, this.producing(t)) * 1000;
      if (cost < bestCost) { bestCost = cost; best = t; }
    }
    return best;
  }

  /**
   * ONE SOLDIER, ONCE THE DEFENCE IS BROKEN — does it raze, and at what? True when this pass
   * has dealt with the unit (ordered it, or left it on the right target).
   *
   *  · an enemy BODY within `RAZE_CLOSE` comes first — *"it should focus the enemy units if they
   *    are close instead of focusing buildings"* — and a unit already swinging at one, or at a
   *    tower, is left to it;
   *  · otherwise the WHOLE wave on `razeAim`, the one building on the outside of the base the
   *    objective picked, rather than each soldier on whatever wall it walked into.
   *
   * Nothing is done (false) for a worker, for a unit that cannot hit the building, and for one
   * further than `CLEARED_RADIUS` from it — that one is still walking in, under the attack-move.
   */
  private razePass(b: Brain, u: SimUnit, razeAim: SimUnit, bodies: readonly SimUnit[]): boolean {
    if (u.isPeon) return false;
    if (Math.hypot(u.x - razeAim.x, u.y - razeAim.y) > CLEARED_RADIUS) return false;
    const on = u.targetId ? this.host.world.units.get(u.targetId) : undefined;
    if (on && on.hp > 0 && on.id !== razeAim.id && (!on.building || isTower(on)) && b.ai.hostileTo(on)) return false;
    const body = this.besideBuilding(b, u, bodies, RAZE_CLOSE, true);
    if (body) {
      if (u.order === "attack" && u.targetId === body.id) return true;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: body.id }, queued: false });
      return true;
    }
    if (!this.host.world.weaponVs(u, razeAim)) return false;
    if (u.order === "attack" && u.targetId === razeAim.id) return true;
    this.issue(b, { c: "order", unitId: u.id, order: { kind: "attack", targetId: razeAim.id }, queued: false });
    return true;
  }

  /**
   * Is this unit swinging at a BUILDING that is not part of the fight?
   *
   * The building half of `stuckOnHero`, and the same shape. A TOWER is exempt — it is shooting
   * back, and "army units and towers first" is the rule this serves rather than an exception to
   * it — and so is anything SIEGE, whose entire job is the building it is standing in front of.
   */
  private stuckOnBuilding(b: Brain, u: SimUnit): boolean {
    if (isSiege(u)) return false;
    const t = u.targetId ? this.host.world.units.get(u.targetId) : null;
    if (!t || !t.building || t.hp <= 0) return false;
    if (isTower(t)) return false;
    return b.ai.hostileTo(t);
  }

  /** Something with a pulse to hit instead: the best target near this unit off the same ladder
   *  the rest of the AI aims by (`killValue`), out of the list `enemiesNear` already built.
   *  Null — leave it punching the wall — when nothing it can actually reach and actually hit is
   *  within `look`, because the alternative to a bad target is not "no target". `bodiesOnly`
   *  leaves the towers out, for a caller that is choosing between a body and a building. */
  private besideBuilding(
    b: Brain, u: SimUnit, bodies: readonly SimUnit[], look: number, bodiesOnly = false,
  ): SimUnit | null {
    const ctx = aimCtx(b.profile);
    let best: SimUnit | null = null;
    let bestScore = -Infinity;
    for (const t of bodies) {
      if (t.hp <= 0 || t.id === u.targetId) continue;
      if (bodiesOnly && t.building) continue;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      if (d > look) continue;
      // The anti-chase rule again: a healthy hero is not what a unit is taken off a Farm for.
      if (t.isHero && !heroKillable(t)) continue;
      if (!this.host.world.weaponVs(u, t)) continue;
      const s = killValue(t, ctx) * 1000 - d;
      if (s > bestScore) { bestScore = s; best = t; }
    }
    return best;
  }

  /**
   * The enemy the group should kill first, from around where it is fighting.
   *
   * The ladder is `killValue` (plus/targeting.ts) — the same one its casters aim by, which is
   * the point of that file: an army swinging at the Shaman while the Mountain King stuns the
   * Tauren is two decisions that undo each other.
   *
   * The second clause here is the ANTI-CHASE rule, and it is the whole answer to Blizzard's own
   * melee AI's worst habit: it drops everything to swing at the enemy hero, follows it out of
   * the fight, and loses the army to the units it walked past. A hero this group cannot finish
   * (`heroKillable`) and that has already pulled away from where the group is standing is not a
   * target at all — the ladder's hero premium only applies to one that is standing IN the
   * fight, or one that is nearly dead and worth the walk.
   *
   * `bodies` is `enemiesNear`'s list, so a TOWER is in it and a Farm is not: the whole wave
   * being aimed at the Guard Tower that is shooting it is a decision a player takes, and the
   * whole wave being aimed at a Farm is the bug the discipline exists to stop.
   */
  private focusTarget(b: Brain, bodies: readonly SimUnit[], x: number, y: number): SimUnit | null {
    const ctx = aimCtx(b.profile);
    const centre = this.squadCentre(b);
    let best: SimUnit | null = null;
    // -Infinity, NOT 0: the score is `worth × 1000 − distance`, and a Peasant nine hundred
    // units away scores below zero. Starting at zero silently means "only pick something
    // valuable AND close", which is not what the ladder says.
    let bestScore = -Infinity;
    for (const u of bodies) {
      if (u.hp <= 0) continue;
      if (u.isHero && !heroKillable(u) && centre && Math.hypot(u.x - centre.x, u.y - centre.y) > HERO_CHASE) continue;
      const s = killValue(u, ctx) * 1000 - Math.hypot(u.x - x, u.y - y);
      if (s > bestScore) { bestScore = s; best = u; }
    }
    return best;
  }

  /**
   * Has this unit come apart from the army — and if so, WHICH WAY?
   *
   * Two different answers, because the two cases want opposite orders and folding them into one
   * boolean is what made the army shuttle:
   *
   *  · **"wait"** — it has run out in FRONT. It stands where it is until the body reaches it.
   *    It must not be walked BACKWARDS: the anchor is itself moving forward under the same
   *    commit, so a unit ordered onto it turns round, meets it, is re-pointed at the objective,
   *    out-walks the group again and turns round again — a loop that covers ground in both
   *    directions and arrives nowhere (`COHESION_RESUME`, and `PUSH_PROGRESS` for the watchdog
   *    it also blinded). Standing still costs the group nothing: the body is closing anyway.
   *  · **"follow"** — it is genuinely LOST behind, further than `FOLLOW_RADIUS`, and its own
   *    attack-move would walk it into a fight the party is already in, alone. That one really
   *    does have somewhere to walk to.
   *
   * The conditions are the ones they always were. It is FAR from the group's centre of mass;
   * there is nothing hostile beside it, because a unit with an enemy in reach is fighting and
   * pulling it out is not cohesion, it is abandoning the fight one soldier at a time; and for a
   * hold it is NEARER the objective than the centre is (so it is a leader rather than a
   * straggler — a straggler is already walking the right way).
   *
   * The distance is measured from the CENTRE rather than between pairs, which is what makes it
   * a body rather than a chain: a group strung out along a road closes up towards its own
   * middle instead of each unit chasing the one in front.
   */
  private strayed(
    b: Brain,
    u: SimUnit,
    centre: { x: number; y: number },
    x: number,
    y: number,
  ): "none" | "wait" | "follow" {
    // A COPY IS NEVER HELD BACK. Cohesion is about keeping the army's real bodies together so
    // they arrive as one; an illusion's entire job is to be the thing in front (`vanguardPass`),
    // and it costs nothing when it dies alone. Without this the doubles thrown ahead of a camp
    // are walked back to the captain the moment the lead expires — a pass short of contact, and
    // exactly the contact they were spent on.
    if (isCopy(u)) return "none";
    const held = b.waiting.get(u.id);
    const off = Math.hypot(u.x - centre.x, u.y - centre.y);
    // The world scan is the expensive half of this question and `cohesionCall` wants it as a
    // plain boolean, so it is asked HERE, under the two tests that make it matter at all: a
    // unit still with the group is not going anywhere, and one that is LOST is coming back
    // whatever it happens to be swinging at.
    const fighting =
      off > (held === undefined ? COHESION_RADIUS : COHESION_RESUME) &&
      off <= FOLLOW_RADIUS &&
      this.enemyNear(b, u.x, u.y, COHESION_COMBAT);
    const call = cohesionCall(
      off,
      held !== undefined,
      held === undefined ? 0 : b.clock - held,
      fighting,
      // Is it a LEADER — nearer the objective than the anchor is? A straggler is already
      // walking the right way and only the ones in front are ever held.
      Math.hypot(u.x - x, u.y - y) < Math.hypot(centre.x - x, centre.y - y),
    );
    // The hold's clock starts when the hold does and is not restated while it runs, or the
    // deadline below could never be reached.
    if (call !== "wait") b.waiting.delete(u.id);
    else if (held === undefined) b.waiting.set(u.id, b.clock);
    return call;
  }

  /** `marching`'s third clause, asked of the world: is a PLAYER's soldier standing within
   *  `CONTACT_LOOK` of the army? The same filter and the same FRAME `contactPass` uses — a creep
   *  is not an army, and neither is a picture of one (docs/illusions.md) — stopping at the first
   *  body found. The two must agree: this is what turns the march off, and that is what turns
   *  the march into a fight, so a body one of them can see and the other cannot is a column that
   *  stops walking without ever deciding anything. */
  private armyInReach(b: Brain, anchor: { x: number; y: number }): boolean {
    const frame = this.armyFrame(b, anchor);
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon || u.owner === b.ai.player) continue;
      if (!inContact(frame, u.x, u.y)) continue;
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (isCopy(u) || !b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      return true;
    }
    return false;
  }

  /**
   * WHERE THE ARMY IS, as something an enemy can be near — every body in the wave, plus the
   * anchor, plus a bounding box for the walk of the world that follows.
   *
   * Contact used to be measured from the anchor alone, and the anchor is the CAPTAIN: one point,
   * at the head of a column that on a long march is strung out behind it for most of a screen.
   * So an enemy army standing beside the road met the TAIL of the wave while the hero was
   * already `CONTACT_LOOK` past it — nothing registered as contact, `marching` stayed true, and
   * a plain move order does not auto-acquire (see `commit`), so the rear of the column walked
   * through them under orders not to fight back. That is the developer's report exactly: "they
   * must change their mind and commit to fighting the opponent that they just met instead of
   * trying to pass through the opponent's army".
   *
   * The box is what keeps it cheap. Contact is asked of every unit in the world on every army
   * pass, so the per-unit cost has to stay O(1) in the ordinary case: almost everything fails the
   * box, and only what is genuinely near the column is measured against the bodies in it.
   */
  private armyFrame(b: Brain, anchor: { x: number; y: number }): ArmyFrame {
    const spots: Array<{ x: number; y: number }> = [{ x: anchor.x, y: anchor.y }];
    for (const u of this.squadUnits(b)) {
      // The bodies that are actually IN the column: a worker in the wave is not one, and neither
      // is an illusion — the same two exclusions every other reading of the squad makes.
      if (u.isPeon || isCopy(u)) continue;
      spots.push({ x: u.x, y: u.y });
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of spots) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return {
      spots,
      minX: minX - CONTACT_LOOK,
      minY: minY - CONTACT_LOOK,
      maxX: maxX + CONTACT_LOOK,
      maxY: maxY + CONTACT_LOOK,
    };
  }

  /**
   * The nearest spot to (p) this unit could actually STAND on.
   *
   * Every destination the army manager computes rather than reads off the map is arithmetic —
   * a centre of mass, a point offset from an anchor — and arithmetic lands wherever it lands:
   * inside a treeline, on a cliff, in the water. A move order at such a point is not refused,
   * it is answered best-effort: A* returns the explored cell nearest the goal, the unit walks
   * to it and stops there, which against a forest is a unit standing with its nose in the
   * trees. Snapping first is the difference between "walk to the army" and "walk at the army".
   *
   * The unit's own domain, so a ship is snapped onto water and a ground unit onto land — and
   * its own footprint, since the free CELL a one-cell scan finds is no room at all for a body
   * two cells across (the same trap `hostApproach` documents in the sim).
   */
  private standSpot(u: SimUnit, p: { x: number; y: number }): { x: number; y: number } {
    const grid = this.host.world.grid;
    const domain = pathDomain(u);
    const [cx, cy] = grid.worldToCell(p.x, p.y);
    if (grid.walkable(cx, cy, domain)) return p;
    const free = grid.nearestWalkable(cx, cy, SNAP_SEARCH, domain);
    if (!free) return p;
    const [wx, wy] = grid.footprintCenter(free[0], free[1], u.footprint);
    return { x: wx, y: wy };
  }

  /**
   * WHERE THE BODY THE CAPTAIN IS LEADING IS — which is not the same point as the centre of the
   * squad, and the difference is a deadlock.
   *
   * `commit` holds the captain to its body (`strayed`), and the hold only ends when that body
   * is inside `COHESION_RESUME` of it. Measured over the WHOLE squad, a single soldier left
   * across the map — one trained after the party set off, one that stopped to fight, one on the
   * far side of a treeline — drags the arithmetic mean hundreds of units away from where every
   * other soldier is actually standing, so the mean can never arrive, so the captain never
   * walks again. And because `freezePass` does not count a waiting unit as still (standing
   * about is what it was told to do), nothing else was watching it either: the army parked
   * around a frozen hero while its stragglers were being walked in one at a time.
   *
   * So the body is the units that are WITH it — inside `FOLLOW_RADIUS`, which is the same line
   * that decides who is merely trailing and who is lost. The lost ones are not ignored: they
   * are the ones already being ordered onto the captain, and they join the body by arriving.
   *
   * Null when NOTHING is with it, and the caller falls back to the whole squad's centre for
   * that — a captain out on its own should be holding for its army, not marching further away
   * from it, and `HOLD_PATIENCE` is what stops that hold becoming the freeze this method exists
   * to prevent.
   */
  private bodyCentre(b: Brain, captain: SimUnit): { x: number; y: number } | null {
    let n = 0, sx = 0, sy = 0;
    for (const u of this.squadUnits(b)) {
      if (u.id === captain.id || u.isPeon || isCopy(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      if (Math.hypot(u.x - captain.x, u.y - captain.y) > FOLLOW_RADIUS) continue;
      sx += u.x; sy += u.y; n++;
    }
    return n ? { x: sx / n, y: sy / n } : this.squadCentre(b, captain.id);
  }

  /** Where the group actually is — the anti-chase rule measures from here rather than from the
   *  wave's objective, because "has it pulled away from us" is a question about the ARMY. */
  private squadCentre(b: Brain, exceptId = 0): { x: number; y: number } | null {
    let n = 0, sx = 0, sy = 0;
    for (const u of this.squadUnits(b)) {
      // The units still IN the line. One walked out of the fight (`pullPass`) is standing a
      // screen behind it by design, and letting it drag the centre back is how one wounded
      // Grunt re-aims the whole army at the ground behind itself.
      if (u.isPeon || isCopy(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      // …and one unit may be left out on purpose: `commit` asks where the BODY is in order to
      // hold the captain to it, and a captain measured against a centre it is itself half of is
      // a captain that can only ever be a fraction of its own lead out of position.
      if (u.id === exceptId) continue;
      sx += u.x; sy += u.y; n++;
    }
    return n ? { x: sx / n, y: sy / n } : null;
  }

  /**
   * What the wave is FOR.
   *
   * Five rungs, in the order a player thinks about them — and every one of them may be REFUSED
   * for being somewhere the army has already proved it cannot walk to (`Brain.avoid`), which is
   * what makes the last one the answer to "give up and move to another task":
   *  0. whatever is SITTING ON the mine the build order has decided to take. `AiPlayer.takeExp`
   *     is set by `startExpansion` when it wants a town it cannot found yet and `expansionFoe`
   *     is what is in the way — which on a melee map is almost always a creep camp, since that
   *     is what expansions are guarded by. Without this rung a strategy's expansion clock fires
   *     for ever and the AI never takes a second mine at all (measured on Echo Isles: an insane
   *     orc past its own expansion time, still on one mine, with nothing trying to clear it).
   *     It is the classic captain's own second rung, for the same reason;
   *  1. a CREEP CAMP the army can handle, while the hero still has levels to gain from it
   *     (`PlusProfile.creeps` — an easy computer never creeps at all, which is most of why its
   *     hero stays level 1);
   *  2. an enemy EXPANSION, if we have actually seen one (`AiPlayer.knows`, and Computer+ never
   *     bypasses the fog — so this rung only exists once it has scouted or been attacked from
   *     there);
   *  3. the enemy's main base, which every melee player is handed and always knows;
   *  4. and failing all of those, a CREEP CAMP at any hero level — see the rung itself.
   */
  private pickTarget(b: Brain): { id: number; x: number; y: number } | null {
    const { ai, profile } = b;
    // WHAT THE PARTY ALREADY FAILED TO REACH is not offered again for a while — see `writeOff`
    // and `GOAL_SHUN`. Filtered in place first, exactly as `creepTarget` does with the camps, so
    // the list cannot grow for the length of a match.
    if (b.avoid.length) b.avoid = b.avoid.filter((a) => a.until > b.clock);
    const avoided = (p: { x: number; y: number }): boolean => isShunned(b.avoid, p, b.clock, GOAL_MATCH);
    // THE FINAL FIGHT goes at a player's base and nowhere else — no mine to take, and a creep
    // camp is experience for a fight that is happening now (`noteMinedOut`). Only when no base
    // can be reached at all do the rungs below get a say.
    if (b.finalSince >= 0) {
      const focus = this.teamFocus(b);
      const base = (focus >= 0 ? this.baseTarget(b, focus) : null) ?? this.baseTarget(b, -1);
      if (base) return base;
    }
    if (ai.takeExp) {
      const foe = ai.expansionFoe();
      // …and it must be somewhere the party can WALK TO. The same test `creepTarget` applies to
      // every camp it offers (`reachable`), and this rung bypassed it: what is sitting on a mine
      // is almost always a creep camp, and a mine across a river is a mine whose guards no route
      // reaches. `takeExp` is deliberately left standing when this refuses — the expansion is
      // still wanted, and the question is asked again for the price of a region lookup — so what
      // the refusal buys is the wave going and doing something it CAN do in the meantime.
      if (foe && !avoided(foe) && this.reachable(b, foe, foe)) {
        ai.takeExp = false; // asked and answered; `startExpansion` sets it again if still wanted
        return { id: foe.id, x: foe.x, y: foe.y };
      }
    }
    // The same rule `creepNext` states: no captain, no creeping. Reached when a wave is being
    // aimed rather than when a creep run is being started, and it must agree with it — an army
    // sent to a camp from here without a hero is the very thing `creepNext` refuses to do.
    const captain = this.squadHero(b);
    // …and past `CREEP_UNTIL_LEVEL` a HUNGRY computer still prefers an orange or red camp to the
    // base (`HUNGRY_UNTIL_LEVEL`).
    const hungry = profile.creepHunger > 1 && !!captain && captain.level < HUNGRY_UNTIL_LEVEL;
    if (profile.creeps && captain && (captain.level < CREEP_UNTIL_LEVEL || hungry) && !this.creepResting(b)) {
      const camp = this.creepTarget(b, captain.level < CREEP_UNTIL_LEVEL ? CREEP_FLOOR : CAMP_GREEN_MAX + 1);
      if (camp) {
        b.creeping = true;
        b.creepLevel = camp.level;
        b.creepRuns++;
        return { id: 0, x: camp.x, y: camp.y };
      }
    }
    // 2 and 3: an enemy EXPANSION we know about, most of the time, else the main — see
    // `baseTarget`, which the press after a won fight asks too.
    //
    // THE TEAM'S TARGET FIRST — the opponent an ally has just said it is hitting (`teamFocus`),
    // and anybody only when that player has nothing we can go at.
    const focus = this.teamFocus(b);
    const base = (focus >= 0 ? this.baseTarget(b, focus) : null) ?? this.baseTarget(b, -1);
    if (base) return base;
    // 4. …AND WHEN THERE IS NOTHING IT CAN GET TO, IT GOES CREEPING ANYWAY.
    //
    // The rung under "the enemy's base", which for most of this file's life was `null` — the
    // wave simply had no objective and the army stood at the rally point. That is the wrong
    // answer to every way of arriving here: an enemy base the march could not reach (the rung
    // above just refused it), an island opponent, a base already razed but for a building the
    // pathfinder will not route to. There is always a camp, a camp is always experience, and
    // "move to another task (e.g. pick another creep camp)" is the developer's own instruction.
    //
    // The LEVEL CAP is deliberately not applied here. Rung 1 above is the preference — creep
    // while the hero still gains from it — and this is what is left when the alternative is
    // nothing at all, so a level-6 hero with nowhere to attack goes and clears a camp rather
    // than standing in its base. `creepTarget` still prices the party against the camp
    // (plus/power.ts) and still refuses one it cannot walk to, so this cannot send anybody
    // anywhere the rest of the file would not.
    if (profile.creeps && captain) {
      const camp = this.creepTarget(b);
      if (camp) {
        b.creeping = true;
        b.creepLevel = camp.level;
        b.creepRuns++;
        return { id: 0, x: camp.x, y: camp.y };
      }
    }
    return null;
  }

  /**
   * WHICH OF THE ENEMY'S BASES — an expansion, most of the time, or the main.
   *
   * Reported: the AI should be *"more keen towards scouting for enemy expansions and choosing to
   * attack the enemy's expansion instead of their main base most of the time (if an expansion
   * exists)"*. An expansion is the soft target: a hall, a mine and a tower or two, a long walk
   * for the defence, and a whole mine's income gone if it falls. The main is where every tower
   * and every production building is. So when this player KNOWS of one (`Brain.halls`, what it
   * has seen with its own eyes and remembers — never the fog), a wave goes at it with the
   * difficulty's `expansionFirst` chance, halved when towers are standing over it.
   *
   * `foe` narrows it to one player's bases (-1 = anybody's). The MAIN is the hall standing at a
   * start location, which every melee player is handed (`AiPlayer.knows`' own exemption) — the
   * old rung read `AiPlayer.enemyBase`, the enemy hall NEAREST US, which is somebody's expansion
   * as often as it is a main and was never a choice at all.
   */
  private baseTarget(b: Brain, foe: number): { id: number; x: number; y: number } | null {
    if (b.avoid.length) b.avoid = b.avoid.filter((a) => a.until > b.clock);
    const avoided = (p: { x: number; y: number }): boolean => isShunned(b.avoid, p, b.clock, GOAL_MATCH);
    const expansion = this.knownExpansion(b, foe, avoided);
    // …and before its POWER SPIKE an Insane computer does not go at a MAIN at all — only at an
    // expansion it knows of (see `spikeHeld`).
    const held = this.spikeHeld(b);
    const main = held ? null : this.mainOf(b, foe, avoided);
    if (expansion) {
      const u = this.host.world.units.get(expansion.id);
      const chance = u && b.ai.isTowered(u) ? b.profile.expansionFirst / 2 : b.profile.expansionFirst;
      if (!main || b.ai.randomInt(0, 999) < chance * 1000) return expansion;
    }
    return main ?? expansion ?? (held ? null : this.anyBase(b, foe, avoided));
  }

  /**
   * Is an INSANE computer still short of its build's POWER SPIKE (`PowerSpike` — the build's own,
   * else the race's), and so holding its army off the enemy's MAIN? The wave goes at a known
   * EXPANSION instead, or creeps (`pickTarget`'s last rung), and a fight that comes to it is
   * fought as ever. LATCHED once met — a spike is the moment the army is ready, and losing a
   * fight afterwards is not a reason to sit at home again — and given up at `SPIKE_LATEST`, so a
   * spike the economy never reaches cannot hold the army home for the rest of the match — and
   * met at once by an army of `SPIKE_ARMY_FOOD`, because an army that size IS the spike.
   */
  private spikeHeld(b: Brain): boolean {
    if (b.spikeMet || b.profile.difficulty !== MELEE_INSANE) return false;
    const spike = b.strategy.powerSpike ?? b.table.powerSpike;
    if (!spike || b.clock >= SPIKE_LATEST) {
      b.spikeMet = true;
      return false;
    }
    const food = this.squadFood(b);
    const clauses = (!spike.research || b.ai.upgradeLevel(spike.research[0]) >= spike.research[1])
      && (!spike.units || b.ai.countDone(spike.units[0]) >= spike.units[1])
      && (!spike.started || b.ai.townCount(spike.started[0]) >= spike.started[1])
      && (!spike.heroes || [b.ai.heroId, b.ai.heroId2, b.ai.heroId3].filter((id) => !!id && b.ai.count(id) > 0).length >= spike.heroes)
      && (!spike.researching || b.ai.researchBegun(spike.researching))
      && (!spike.tier || this.tier(b) >= spike.tier)
      && (!spike.armyFood || food >= spike.armyFood);
    const met = clauses || food >= SPIKE_ARMY_FOOD;
    if (met) b.spikeMet = true;
    return !met;
  }

  /**
   * The nearest enemy EXPANSION this player remembers (`Brain.halls`), still standing, not
   * written off and reachable — nearest to the ARMY, since that is who walks there. A remembered
   * structure that turns out to be gone is dropped here; that it is gone is learnt a few seconds
   * early, which is the price of not sending a wave at a hall that is not there.
   */
  private knownExpansion(
    b: Brain, foe: number, avoided: (p: { x: number; y: number }) => boolean,
  ): { id: number; x: number; y: number } | null {
    const from = this.armyAnchor(b) ?? this.squadCentre(b) ?? b.ai.home();
    let best: { id: number; x: number; y: number } | null = null;
    let bestD = Infinity;
    for (const [id, h] of b.halls) {
      const u = this.host.world.units.get(id);
      if (!u || u.hp <= 0 || !b.ai.hostileTo(u)) {
        b.halls.delete(id);
        continue;
      }
      if (foe >= 0 && u.owner !== foe) continue;
      if (avoided(h) || !this.reachable(b, h, u)) continue;
      const d = Math.hypot(h.x - from.x, h.y - from.y);
      if (d < bestD) { bestD = d; best = { id, x: h.x, y: h.y }; }
    }
    return best;
  }

  /**
   * An enemy's MAIN: the hall standing nearest its start location (or, failing a hall, any
   * building there) — for `foe`, or for the nearest enemy start to us when -1. Map data, like
   * `AiPlayer.enemyBase` it replaces as the main-base rung; falls back on that for a map with no
   * start locations to read.
   */
  private mainOf(
    b: Brain, foe: number, avoided: (p: { x: number; y: number }) => boolean,
  ): { id: number; x: number; y: number } | null {
    const me = b.ai.player;
    const home = b.ai.home();
    const starts = this.host.startLocations()
      .filter((st) => st.player !== me && (foe >= 0 ? st.player === foe : !this.host.coAllied(me, st.player)))
      .sort((p, q) => Math.hypot(p.x - home.x, p.y - home.y) - Math.hypot(q.x - home.x, q.y - home.y));
    for (const st of starts) {
      let hall: SimUnit | null = null;
      let hallD = Infinity;
      let any: SimUnit | null = null;
      let anyD = Infinity;
      for (const u of this.host.world.units.values()) {
        if (u.hp <= 0 || !u.building || u.owner !== st.player || !b.ai.hostileTo(u)) continue;
        const d = Math.hypot(u.x - st.x, u.y - st.y);
        if (u.depotGold && d < hallD) { hallD = d; hall = u; }
        if (d < anyD) { anyD = d; any = u; }
      }
      // Only what is standing AT the start: a player whose main has been razed has no main,
      // and their last building across the map is an expansion (or nothing we know of).
      const pick = hall && hallD <= RAZE_SWEEP ? hall : any && anyD <= RAZE_SWEEP ? any : null;
      if (pick && !avoided(pick)) return { id: pick.id, x: pick.x, y: pick.y };
    }
    return null;
  }

  /**
   * THE LAST RUNG: any building of theirs at all, nearest us — `AiPlayer.enemyBase`, the old
   * rung whole, for an opponent whose main is razed and whose expansion we never saw, and for a
   * map with no start locations to read. Without it such a player could never be finished.
   */
  private anyBase(
    b: Brain, foe: number, avoided: (p: { x: number; y: number }) => boolean,
  ): { id: number; x: number; y: number } | null {
    if (foe < 0) {
      const base = b.ai.enemyBase();
      return base && !avoided(base) ? { id: base.id, x: base.x, y: base.y } : null;
    }
    const home = b.ai.home();
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner !== foe || !b.ai.hostileTo(u) || avoided(u)) continue;
      const d = Math.hypot(u.x - home.x, u.y - home.y);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best ? { id: best.id, x: best.x, y: best.y } : null;
  }

  /**
   * REMEMBER THE ENEMY EXPANSIONS WE SEE, and the mines we have looked at — every army pass.
   *
   * An expansion structure is a hall (`depotGold`), a Haunted Gold Mine (`hauntsMines`, the
   * undead's expansion is the mine and not a Necropolis) or an Entangled Gold Mine (the mine's
   * own `entangledBy`), standing further than `START_HALL` from every start location. Seen with
   * our own eyes (`knows`), kept until we look at the spot again and it is not there.
   */
  private noteHalls(b: Brain): void {
    const world = this.host.world;
    const me = b.ai.player;
    for (const m of world.mines.values()) {
      if (this.host.visible(me, m.x, m.y)) b.minesSeen.set(m.id, b.clock);
    }
    const starts = this.host.startLocations();
    for (const u of world.units.values()) {
      if (u.hp <= 0 || !u.building || u.owner === me || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (b.halls.has(u.id)) continue;
      if (!u.depotGold && !world.hauntsMines(u.typeId) && !this.entangles(u)) continue;
      if (!b.ai.hostileTo(u) || !b.ai.knows(u)) continue;
      if (starts.some((st) => Math.hypot(u.x - st.x, u.y - st.y) <= START_HALL)) continue;
      b.halls.set(u.id, { x: u.x, y: u.y, owner: u.owner });
    }
    for (const [id, h] of b.halls) {
      const u = world.units.get(id);
      if (u && u.hp > 0 && b.ai.hostileTo(u)) continue;
      if (this.host.visible(me, h.x, h.y)) b.halls.delete(id); // looked, and it is gone
    }
  }

  /** Is this building an Entangled Gold Mine — the unit Entangle stands over a mine? */
  private entangles(u: SimUnit): boolean {
    for (const m of this.host.world.mines.values()) if (m.entangledBy === u.id) return true;
    return false;
  }

  /**
   * THIS WAVE'S GAP — the profile's `waveGap` give or take `WAVE_GAP_SPREAD`, off the seat's own
   * stream. Reported: "the two Computer+ AI players decided to attack each other at the same
   * moment … we should probably use a range". A fixed gap measured from the end of a wave
   * synchronises two computers for the rest of the match the first time their armies meet in
   * the middle: both waves end on the same pass, so both next waves leave on the same pass —
   * the same "every computer keeps one clock" that `firstAttackSpread` cures for the opening.
   */
  private rollWaveGap(b: Brain): number {
    const r = b.ai.randomInt(0, 9999) / 10000;
    return b.profile.waveGap * (1 - WAVE_GAP_SPREAD + 2 * WAVE_GAP_SPREAD * r);
  }

  private endWave(b: Brain): void {
    if (b.creeping) b.lastCreepEnd = b.clock;
    b.resume = null;
    b.target = null;
    b.creeping = false;
    b.retreatFrom = null;
    b.lastWaveEnd = b.clock;
    b.waveGapNow = this.rollWaveGap(b);
    // The wave is over, so both halves of what it was TOLD ABOUT are too: the next one announces
    // itself even if it happens to pick the same opponent, and nothing is still promised to a
    // teammate. See `attackTalk` / `joinWave`.
    b.attackSaid = -1;
    b.joining = -1;
    this.setMode(b, "massing");
  }

  private setMode(b: Brain, mode: Mode): void {
    b.mode = mode;
    b.reissueIn = 0;
    // A new objective is a fresh start for the stall watchdog, and nothing is mustering in the
    // field until the next massing pass says so.
    b.push.gap = -1;
    b.push.since = b.clock;
    b.afield = false;
    // A new objective is also a fresh vanguard: the old one's hold must not survive into a
    // retreat (it would stand the army still while it was supposed to be walking home), and the
    // next creep run gets its own attempt at throwing one.
    b.vanguardUntil = 0;
    b.vanguardDone = false;
    // …and a promised escort belongs to the wave it was promised to.
    b.escort = null;
    // A general retreat and a rally both SUPERSEDE one soldier's errand: both states issue a
    // destination of their own for every unit in the squad, and a stale pull-back entry would
    // either fight that order or hold the unit out of the wave that forms next.
    if (mode === "massing" || mode === "retreating") b.pulls.clear();
    // …and so does one soldier's WAIT for the rest of the army: both states hand every unit a
    // destination of their own, and a stale hold would stand a soldier in a field.
    b.waiting.clear();
  }

  /** Where the army waits: in front of the base, on the line to the enemy. */
  private rally(b: Brain): { x: number; y: number } {
    if (this.roaming(b)) return this.roamSpot(b);
    b.roamSince = -1;
    return this.homeRally(b);
  }

  /** The HOME muster point — a short way out of the hall toward the enemy. */
  private homeRally(b: Brain): { x: number; y: number } {
    const home = b.ai.home();
    const foe = b.ai.enemyBase();
    if (!foe) return home;
    const dx = foe.x - home.x;
    const dy = foe.y - home.y;
    const len = Math.hypot(dx, dy) || 1;
    const spot = { x: home.x + (dx / len) * RALLY_OUT, y: home.y + (dy / len) * RALLY_OUT };
    // A projection off the hall, so it can land on the cliff or the treeline the base backs
    // onto — and a whole army mustering at a point none of it may occupy is a whole army
    // standing in a line against that treeline, which is `gathered` never becoming true.
    const grid = this.host.world.grid;
    const [cx, cy] = grid.worldToCell(spot.x, spot.y);
    if (grid.walkable(cx, cy)) return spot;
    const free = grid.nearestWalkable(cx, cy, SNAP_SEARCH);
    if (!free) return home;
    const [wx, wy] = grid.cellToWorld(free[0], free[1]);
    return { x: wx, y: wy };
  }

  /**
   * THE DRUIDS OF THE CLAW WAIT DEEP IN THE BASE — the developer's *"the Computer+ AI (Insane)
   * night elf must keep its druids of the claw deeper in its base until druids of the claw master
   * training has been reached"*. `recruit` already keeps them out of the army (`heldAtHome`), but
   * that left them wherever they walked out of the Ancient of Lore — on the edge of the base, its
   * rally on the line to the enemy — and the first raid through the outskirts found them there.
   * So every held druid is walked to `deepSpot`, behind the hall on the side AWAY from the enemy,
   * and walked back to it whenever it has wandered off (an auto-acquired chase included). A druid
   * that is casting, or healing at a well, is left to finish.
   */
  private druidPass(b: Brain): void {
    const level = b.ai.upgradeLevel(UPG_DRUID_CLAW);
    let spot: { x: number; y: number } | null = null;
    for (const u of b.ai.army()) {
      if (u.hp <= 0 || b.squad.has(u.id) || !heldAtHome(u.typeId, level)) continue;
      if (u.order === "cast" || this.recovering(u)) continue;
      spot ??= this.deepSpot(b);
      if (Math.hypot(u.x - spot.x, u.y - spot.y) <= DEEP_HOLD_SLACK) continue;
      const end = moveGoal(u);
      if (end && Math.hypot(end.x - spot.x, end.y - spot.y) <= REISSUE_SLACK) continue;
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
    }
  }

  /** Where `druidPass` keeps them: `DEEP_BACK` behind the main hall, on the far side from the
   *  enemy — the mirror of `homeRally` — snapped to ground a unit can stand on. */
  private deepSpot(b: Brain): { x: number; y: number } {
    const home = b.ai.home();
    const foe = b.ai.enemyBase();
    if (!foe) return home;
    const len = Math.hypot(foe.x - home.x, foe.y - home.y) || 1;
    const spot = { x: home.x - ((foe.x - home.x) / len) * DEEP_BACK, y: home.y - ((foe.y - home.y) / len) * DEEP_BACK };
    const grid = this.host.world.grid;
    const [cx, cy] = grid.worldToCell(spot.x, spot.y);
    if (grid.walkable(cx, cy)) return spot;
    const free = grid.nearestWalkable(cx, cy, SNAP_SEARCH);
    if (!free) return home;
    const [wx, wy] = grid.cellToWorld(free[0], free[1]);
    return { x: wx, y: wy };
  }

  private *squadUnits(b: Brain): Generator<SimUnit> {
    for (const id of b.squad) {
      const u = this.host.world.units.get(id);
      if (u) yield u;
    }
  }

  /** The food a wave would actually LEAVE with — the wounded are not in it. Counting a unit
   *  that `commit` will not move is how a wave of four sets off believing it is a wave of ten.
   *
   *  `at` narrows it further to the food that is actually STANDING there, which is what every
   *  "may this party set off" question wants — see `mustered`. Omitted, it is the whole squad. */
  private squadFood(b: Brain, at?: { x: number; y: number }): number {
    let food = 0;
    for (const u of this.squadUnits(b)) {
      if (isCopy(u) || this.recovering(u) || pulledOut(b.pulls.get(u.id), b.clock)) continue;
      if (at && Math.hypot(u.x - at.x, u.y - at.y) > GATHER_RADIUS) continue;
      food += this.host.registry.get(u.typeId)?.foodUsed ?? 0;
    }
    return food;
  }

  /**
   * WHERE THE PARTY IS JUDGED FROM — the captain's own feet once it is out on the map, the home
   * rally while it is at home. The same point `muster` sends everybody to.
   *
   * It exists because `gathered` has a DEADLINE and the size gates did not. `GATHER_PATIENCE`
   * is there so that one soldier which cannot reach the muster point does not hold the whole
   * army at home for ever — but when it fires, `creepNext` and `waveReady` were still pricing
   * the party by everything in the SQUAD, wherever it happened to be standing. So a hero whose
   * ghouls were in the forest read as "a hero and four ghouls", passed a `creepFood` of eight or
   * ten on its own, and set off alone. That is the reported "the hero goes out to creep by
   * himself", and it is not a race's bug — the undead simply hits it every game, because its
   * soldiers are also its lumberjacks and are therefore the one army that is routinely NOT at
   * the muster point.
   *
   * Asking these two questions at the muster point is not a second gate on top of `gathered`,
   * it is the same gate: "is enough of it here" and "is what is here big enough" are one
   * decision, and they must not be able to disagree. Nothing deadlocks on it, because `massing`
   * re-orders everybody to this same point on every pass — the party arrives, the food is met,
   * and the run starts a pass later with an army behind it.
   */
  private mustered(b: Brain): { x: number; y: number } {
    return this.afieldAt(b) ?? this.rally(b);
  }

  /**
   * Is this unit HEALING, and so not to be walked into a fight?
   *
   * Three sources, one rule. A Healing Salve or a Scroll of Regeneration hangs a regeneration
   * buff (the sim's own `ITEM_REGEN_GROUP`, which is one prefix precisely so a single filter
   * catches the whole family — docs/items.md); a Moon Well pours into whoever it has been sent
   * (`drinkWellId`). All three pour over TIME, so the unit has to be left alone for it: a
   * soldier dosed and marched straight back out spends the effect being hit for more than it
   * regains, which is the same as not having healed it at all.
   *
   * It ends the way the developer asked for it to end — when the effect does, or at
   * `RECOVER_TO`, whichever comes first. The health test is checked FIRST because that is the
   * one that releases a unit early: a Salve on a lightly-hurt Grunt is done in ten seconds and
   * there is no reason to stand it in the base for the other thirty-five.
   */
  private recovering(u: SimUnit): boolean {
    // A Ghoul standing over a corpse EATING it (Cannibalize, plus/casting.ts `CANNIBALIZE_HP`):
    // a rally or commit order mid-channel walks it off its meal and throws the heal away. Asked
    // before the `RECOVER_TO` bar because the meal starts at a higher one.
    if (u.order === "cast" && u.pendingCast?.code === "Acan") return true;
    // A unit a STAFF sent home is held from the moment it lands, and drinks to nearly full
    // (`STAFF_RECOVER_TO`): it was sent there to be put back together, not topped up. Held BEFORE
    // its well order too — measured live, the muster walked a teleported Archer at 28 hp straight
    // back out towards the fight in the second between the teleport and `staffPass`'s next look.
    if (this.sentHome.has(u.id)) return u.hp / Math.max(1, u.maxHp) < STAFF_RECOVER_TO;
    if (u.hp / Math.max(1, u.maxHp) >= RECOVER_TO) return false;
    if (u.drinkWellId > 0) return true;
    return u.buffs.some((f) => f.group.startsWith(ITEM_REGEN_GROUP));
  }

  /**
   * Take the wounded to a Moon Well.
   *
   * The night elf's healing IS the Moon Well — there is no other source of it in the race — and
   * it is an autocast on a BUILDING, which is why the caster now arms those too
   * (plus/casting.ts). Arming is only half of it though: `Ambt`'s own `Area1` is 400, so a well
   * pours into whoever is STANDING at it, and an army waiting at the rally point three hundred
   * units in front of the base is not standing at it. This is the other half — the walk.
   *
   * Any race may do this: `isReplenisher` is the sim's own question and an Obsidian Statue
   * answers to it as well as a Moon Well.
   */
  /**
   * MICRO: a unit on its last quarter is walked out of the fight, and put back in later.
   *
   * The single most visible thing a player does that a computer does not, and it is a decision
   * about ONE unit rather than about the army — `retreatHp` is the wave giving up, this is a
   * Grunt stepping back out of range while the wave goes on winning without it. A body kept is
   * a body that fights in the NEXT engagement too, and the food it is standing in is food the
   * production ceiling (`armyFood`) would otherwise not give back.
   *
   * Three gates, and each answers a different way of getting this wrong:
   *
   *  • **The difficulty does this at all.** `pullOutHp` is 0 on Easy — issue #124's easy
   *    computer gives an order and watches it happen — so nothing here runs for it, and the map
   *    is cleared so a rung that stops microing does not leave a soldier standing out of play.
   *  • **It has to be IN a fight.** A hurt unit walking home across an empty map is not micro,
   *    it is desertion: without this, every soldier that ever dropped below the bar would spend
   *    the rest of the match at the back. `COHESION_COMBAT` is the same radius the cohesion rule
   *    means "this unit is in the battle" by, and the two must agree — one says do not drag a
   *    fighting unit back into formation, this one says drag exactly those out.
   *  • **It must not see-saw.** `pullDue`'s cooldown is the developer's "some sort of internal
   *    unit timer": a unit released at a hair under the bar wants pulling again immediately, and
   *    a rule with no memory is a soldier that walks in and out of the line for the rest of the
   *    battle instead of fighting in it.
   *
   * A general RETREAT supersedes all of it — `retreating` is already walking everybody home, and
   * a second destination for the same unit is two orders undoing each other.
   */
  /**
   * STUTTER-STEP: a ranged soldier that has just fired spends its cooldown WALKING, and is put
   * back on its attack just before the weapon is ready — the micro every good player does with
   * archers and riflemen, and the reason it is Insane's alone (`PlusProfile.stutterStep`).
   *
   * Two steps, and nothing else: AWAY from a melee unit that is attacking it and standing on
   * top of it (the kite — the melee unit has to walk after it and stop again to swing), and
   * TOWARD a target that is walking off out of its range (it arrives in range as the weapon
   * comes ready, instead of starting its chase then). A unit already in a comfortable fight is
   * left alone: stepping costs a turn, and a turn is only worth paying for one of those two.
   *
   * Runs every AI step rather than on the army's clock, because it is timed to a cooldown of a
   * second or two; a 0.5 s pass would miss the window as often as it hit it. Everything leaves
   * through `issue`, the same door and the same order budget as every other order — this is
   * exactly the move-then-attack a person clicks, and the sim lets the Insane seat's unit walk
   * out of its backswing to do it (`SimWorld.cancelsBackswing`).
   */
  private stutterPass(b: Brain): void {
    if (!b.profile.stutterStep) return;
    const world = this.host.world;
    for (const [id, st] of b.stutters) {
      const u = world.units.get(id);
      const t = world.units.get(st.targetId);
      // Somebody else re-ordered it (a focus-fire, a pull-out, a retreat), or it is over.
      if (!u || u.hp <= 0 || u.order !== "move" || !t || t.hp <= 0) {
        b.stutters.delete(id);
        continue;
      }
      if (u.cooldownLeft > STUTTER_LEAD && u.moving) continue;
      b.stutters.delete(id);
      this.issue(b, { c: "order", unitId: id, order: st.order, queued: false });
    }
    for (const u of this.squadUnits(b)) {
      if (!u.weapon?.ranged || u.isPeon || u.isHero || isCopy(u) || b.stutters.has(u.id)) continue;
      if (u.order !== "attack" && u.order !== "attackmove") continue;
      if (pulledOut(b.pulls.get(u.id), b.clock) || world.holdsChannel(u.id)) continue;
      const t = u.targetId !== null ? world.units.get(u.targetId) : undefined;
      if (!t || t.hp <= 0 || !b.ai.hostileTo(t)) continue;
      const aim = stutterAim(u, t);
      if (!aim) continue;
      const spot = this.standSpot(u, aim);
      const order: Stutter["order"] = u.order === "attackmove"
        ? { kind: "attackmove", x: u.amDestX, y: u.amDestY }
        : { kind: "attack", targetId: t.id };
      b.stutters.set(u.id, { targetId: t.id, order });
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
    }
  }

  private pullPass(b: Brain): void {
    if (b.profile.pullOutHp <= 0 || b.mode === "retreating") {
      b.pulls.clear();
      return;
    }
    // WHERE THE LINE IS. The same anchor `commit` holds the army together on — the captain when
    // there is one — so "behind the army" means the same place to both rules. A captain that is
    // itself out of the line does not count as one (see `armyAnchor`).
    const anchor = this.armyAnchor(b);
    for (const u of this.squadUnits(b)) {
      // …and a unit `shieldPass` has walked away from the army is that pass's, summons included.
      if (b.pulls.get(u.id)?.shield && pulledOut(b.pulls.get(u.id), b.clock)) continue;
      // A SUMMON IS NEVER WALKED OUT. It is on a clock, it costs nothing to lose, and taking the
      // blows is what it is for — the developer: *"must not micro away summoned units that are
      // low health … since it's good when summoned units are tanking damage"*. (The same reason
      // it leads the army in, `tankRank`.)
      if (u.isSummon) {
        b.pulls.delete(u.id);
        continue;
      }
      const entry = b.pulls.get(u.id);
      // THE TRIP HOME (`sendHomeHp`, Insane): a unit too hurt to be worth stepping back into
      // the line. Asked BEFORE the ordinary pull-out, and of a unit already standing behind
      // the line too — a Grunt pulled at 24 % that took one more blow on the way out is the
      // same Grunt at 10 %, and an archer that rejoined at 20 % and was caught is the same.
      if (entry?.home && pulledOut(entry, b.clock)) {
        this.homeTrip(b, u, entry);
        continue;
      }
      if (this.sendHome(b, u, entry)) continue;
      if (pulledOut(entry, b.clock)) {
        const there = !!entry && Math.hypot(u.x - entry.x, u.y - entry.y) <= PULL_BACK_ARRIVE;
        // A RANGED SOLDIER IS BACK IN THE FIGHT THE MOMENT IT GETS THERE (`pullRejoin`, Insane):
        // its weapon reaches from where it is standing, so the step out of the melee was the
        // whole of the rescue and the rest of `PULL_BACK_HOLD` is damage the fight goes without.
        // The see-saw guard is left as it was (`next`), so it is not pulled again at once — and
        // it goes back on an ATTACK-MOVE, at whatever it was walked away from if that is still
        // near, so it shoots its way in rather than walking through the line to the captain.
        if (entry && there && b.profile.pullRejoin && u.weapon?.ranged && !u.isHero) {
          b.pulls.set(u.id, { ...entry, until: b.clock });
          const foe = this.foeBeside(b, u, PULL_BACK_DIST + COHESION_COMBAT);
          const to = foe ?? anchor;
          if (to) this.issue(b, { c: "order", unitId: u.id, order: { kind: "attackmove", x: to.x, y: to.y }, queued: false });
          continue;
        }
        // Already out: keep it walking there, and nothing else. A unit that arrived is left
        // alone rather than re-ordered — a fresh move order restarts the path search, which is
        // the same cost `commit` guards against.
        if (entry && u.order !== "move" && !there) {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: entry.x, y: entry.y }, queued: false });
        }
        continue;
      }
      // A worker is not part of the line (the scout and the harvest crew are the economy's, and
      // `recruit` keeps them out of the squad anyway), and a unit already being healed is
      // standing still on purpose — walking it somewhere is what `recovering` exists to stop.
      if (u.isPeon || isCopy(u) || this.recovering(u)) continue;
      // THE HERO IN A CAMP is the one unit with a bar and a pair of clocks of its own — see
      // `pullBar` for both, and `LAST_RESORT_HP` (plus/items.ts) for what they replace.
      const heroOut = u.isHero && b.creeping;
      if (!pullDue(entry, u.hp / Math.max(1, u.maxHp), this.pullBar(b, u), b.clock)) continue;
      const foe = this.foeBeside(b, u, COHESION_COMBAT);
      if (!foe) continue; // not in a fight — there is nothing to walk out of
      // …onto ground it can stand on. The spot is a projection off the anchor and lands wherever
      // the arithmetic puts it — a screen behind an army fighting with its back to a forest is
      // inside the forest — and a move at a blocked point is a best-effort path that ends with
      // the unit's nose against the treeline (`standSpot`).
      const spot = this.standSpot(u, pullBackSpot(u, foe, anchor));
      const hold = heroOut ? HERO_PULL_HOLD : PULL_BACK_HOLD;
      b.pulls.set(u.id, {
        x: spot.x,
        y: spot.y,
        until: b.clock + hold,
        next: b.clock + (heroOut ? HERO_PULL_HOLD : PULL_BACK_AGAIN),
      });
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
    }
  }

  /**
   * A CREEP'S LIGHTNING SHIELD IS WALKED AWAY FROM THE ARMY — `PlusProfile.shedShield`, Insane.
   *
   * `[Alsh]` hurts EVERY unit within its `Area1` of the holder, friend or foe, and never the
   * holder itself (`SimWorld.tickLightningShields`) — which is why it is cast on an enemy: a creep
   * Shaman or the other player's puts it on our Grunt, and that Grunt standing in our line deals
   * 20 a second to each of its neighbours for the shield's 20 seconds. The developer: *"when a
   * friendly unit has the Lightning Shield status/effect and the owner of that status is a
   * hostile (e.g. a creep or an enemy player), we must try to have the Computer+ AI micro that
   * unit away so that it touches nobody so that its surroundings don't get damaged"*.
   *
   * WHOSE shield it is decides it, and only a CREEP's is walked away. The developer narrowed the
   * rule after the fact: it is ONLY for a shield "casted by a creep", with "no special behavior
   * for enemy players" — so another player's Shaman shielding our Grunt changes nothing here, and
   * our own Shaman's on our own Grunt is the trick played the other way round (walked into the
   * enemy) and is left alone too (`enemyShield`). The caster is asked of the sim even once
   * dead (`SimWorld.shieldCaster`), because the shield outlives the Shaman the camp loses first.
   *
   * The unit is walked to the spot round it with the most room from every unit on our side —
   * eight directions at two distances, `standSpot` for ground it can stand on — and HELD there
   * on the pull-out channel (`PullBack.shield`, so `commit` does not walk it back into the line)
   * until the buff is gone, re-picked only if somebody on our side comes within reach again. A
   * worker is walked away from the mine just the same: the crew beside it is what it would kill.
   */
  private shieldPass(b: Brain): void {
    if (!b.profile.shedShield) return;
    const world = this.host.world;
    const ours: SimUnit[] = [];
    for (const o of world.units.values()) {
      if (o.hp <= 0 || o.building || o.owner < 0 || o.neutralPassive || b.ai.hostileTo(o)) continue;
      ours.push(o);
    }
    for (const u of ours) {
      if (u.owner !== b.ai.player || u.speed <= 0) continue;
      const entry = b.pulls.get(u.id);
      const shield = this.enemyShield(b, u);
      if (!shield) {
        // Gone, or dispelled: back to the army.
        if (entry?.shield && pulledOut(entry, b.clock)) b.pulls.set(u.id, { ...entry, until: b.clock, next: b.clock });
        continue;
      }
      const reach = shield.radius + SHIELD_CLEAR;
      const crowded = (p: { x: number; y: number }): boolean =>
        ours.some((o) => o !== u && Math.hypot(o.x - p.x, o.y - p.y) <= reach);
      const until = b.clock + shield.timeLeft;
      if (entry?.shield && pulledOut(entry, b.clock) && !crowded(entry) && !crowded(u)) {
        // Out and clear: keep it walking there, and extend the hold to the shield's own clock.
        b.pulls.set(u.id, { ...entry, until });
        if (u.order !== "move" && Math.hypot(u.x - entry.x, u.y - entry.y) > PULL_BACK_ARRIVE) {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: entry.x, y: entry.y }, queued: false });
        }
        continue;
      }
      if (!crowded(u)) {
        // Nobody to hurt where it stands: hold it there rather than let the army walk it back in.
        b.pulls.set(u.id, { x: u.x, y: u.y, until, next: until, shield: true });
        if (u.moving || u.order === "attackmove") this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
        continue;
      }
      const spot = this.shieldSpot(u, ours, reach);
      b.pulls.set(u.id, { x: spot.x, y: spot.y, until, next: until, shield: true });
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
    }
  }

  /** A CREEP's Lightning Shield on this unit — its radius and the seconds it has left — or null
   *  for none. Only a creep's counts (the developer: the walk-away is for a shield "casted by a
   *  creep", with "no special behavior for enemy players"): a shield an opposing PLAYER's Shaman
   *  puts on our unit is fought through like any other spell, and one of our own side's is a
   *  trick, not a hazard. A caster the sim can no longer name is not known to be a creep, so it
   *  does not count either. */
  private enemyShield(b: Brain, u: SimUnit): { radius: number; timeLeft: number } | null {
    for (const buff of u.buffs) {
      if (buff.kind !== "shield" || buff.value <= 0) continue;
      const caster = this.host.world.shieldCaster(buff.sourceId);
      if (!caster?.isCreep || !b.ai.hostileTo(caster)) continue;
      return { radius: buff.value2 || 160, timeLeft: Math.max(0, buff.timeLeft) };
    }
    return null;
  }

  /** Where a shielded unit stands to touch nobody on our side: of eight directions at two
   *  distances, the reachable spot with the most room from the nearest of `ours`, the nearer
   *  walk winning a tie. */
  private shieldSpot(u: SimUnit, ours: readonly SimUnit[], reach: number): { x: number; y: number } {
    let best = { x: u.x, y: u.y };
    let bestRoom = -1;
    let bestWalk = Infinity;
    for (const dist of [reach + SHIELD_STEP, 2 * (reach + SHIELD_STEP)]) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const spot = this.standSpot(u, { x: u.x + Math.cos(a) * dist, y: u.y + Math.sin(a) * dist });
        let room = SHIELD_ROOM_CAP;
        for (const o of ours) if (o !== u) room = Math.min(room, Math.hypot(o.x - spot.x, o.y - spot.y));
        const walk = Math.hypot(spot.x - u.x, spot.y - u.y);
        // Enough room is enough: past it, the shorter walk is the better spot.
        const r = Math.min(room, reach + SHIELD_STEP);
        if (r > bestRoom || (r === bestRoom && walk < bestWalk)) {
          best = spot;
          bestRoom = r;
          bestWalk = walk;
        }
      }
    }
    return best;
  }

  /**
   * SEND A UNIT HOME — the developer's "once a unit (even heroes) reaches below 15% health, it
   * must return to its base to move away from danger completely … once above 22% health, the
   * unit is safe to go join the army group again", Insane alone (`PlusProfile.sendHomeHp` /
   * `rejoinHp`). It was the MELEE soldier's alone at 12 %; a ranged one above the bar is still
   * stepped behind the line and straight back in (`pullRejoin`), which the same report calls fine.
   *
   * A step behind the line (`pullBackSpot`) is a rescue for a unit that can come back and fight;
   * a body this low is one blow from dead the moment it does. So it walks to the hall, out of
   * the army's orders (`pulls`, the same channel every withdrawal uses — `commit` skips it,
   * `squadFood` does not count it, and `armyAnchor` will not anchor the army on a captain that
   * has gone), and heals there: its own regeneration, a Moon Well (`wellPass` may still send it
   * to one), an Obsidian Statue, a fountain. A HERO is included: its Scroll of Town Portal is
   * read on the same pass by the belt and is the faster way home when it has one — this walk is
   * what a hero WITHOUT one does. Asked whether it is in a fight or not — a soldier at a tenth of
   * its life marching to the NEXT fight is the same loss a few seconds later — but never of one
   * already at home (`SEND_HOME_NEAR`), a worker, a copy, or a unit already being healed.
   */
  private sendHome(b: Brain, u: SimUnit, entry: PullBack | undefined): boolean {
    const bar = b.profile.sendHomeHp;
    if (bar <= 0 || u.hp / Math.max(1, u.maxHp) >= bar) return false;
    // One trip, then a see-saw guard like every other withdrawal: a unit whose rest ran out
    // before it healed (a night elf soldier by day regenerates nothing) is let go with the army
    // rather than turned round the moment it is `SEND_HOME_NEAR` out of the base.
    if (entry?.home && b.clock < entry.next) return false;
    if (u.isPeon || isCopy(u) || this.recovering(u)) return false;
    const home = b.ai.home();
    const dist = Math.hypot(u.x - home.x, u.y - home.y);
    if (dist <= SEND_HOME_NEAR) return false;
    const spot = this.standSpot(u, home);
    const until = b.clock + dist / Math.max(100, u.speed) + SEND_HOME_REST;
    b.pulls.set(u.id, { x: spot.x, y: spot.y, until, next: until + PULL_BACK_AGAIN, home: true });
    this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: spot.x, y: spot.y }, queued: false });
    return true;
  }

  /** …and keep it on the way there until it has healed to `PlusProfile.rejoinHp` or its clock
   *  runs out. */
  private homeTrip(b: Brain, u: SimUnit, entry: PullBack): void {
    if (u.hp / Math.max(1, u.maxHp) >= b.profile.rejoinHp) {
      b.pulls.set(u.id, { ...entry, until: b.clock });
      return;
    }
    if (u.drinkWellId > 0 || this.recovering(u)) return; // a well is pouring into it — let it
    if (u.order !== "move" && Math.hypot(u.x - entry.x, u.y - entry.y) > PULL_BACK_ARRIVE) {
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: entry.x, y: entry.y }, queued: false });
    }
  }

  /**
   * DEFEND, IN A FIGHT AND ONLY IN ONE — the Footman's shield stance (`Adef`, `[Adef]
   * Requires=Rhde`, HumanAbilityFunc `Order=defend / Unorder=undefend`).
   *
   * The developer's: "footmen Defend — must use it during fights and disabled when running around
   * the map or falling back, useful against towers". It was never used at all: plus/casting.ts
   * keeps `Adef` on its `HAND_AUTOCAST` list (the stance is not a spell to press) and nothing ever
   * took it by hand. The stance is the sim's (`SimWorld.defendStance`): it cuts PIERCING damage
   * taken — the archers', the riflemen's and every tower's — and it costs the Footman `DataC` of
   * his move speed for as long as it is up, which is why it is a decision and not a switch left on.
   *
   * UP while something armed and hostile — a unit or a TOWER — stands within `DEFEND_LOOK` of him;
   * DOWN when there is nothing to shield against, when the army is `retreating`, and when he
   * himself has been walked out of the line (`pullPass`): a Footman leaving a fight is the one
   * that most needs his legs. Not on Easy: a novice does not micro a stance. Ours.
   */
  private stancePass(b: Brain): void {
    if (b.profile.difficulty === MELEE_NEWBIE) return;
    const world = this.host.world;
    for (const u of this.squadUnits(b)) {
      if (u.hp <= 0 || isCopy(u)) continue;
      const ab = u.abilities.find((a) => a.code === DEFEND && a.level >= 1);
      if (!ab || !world.unitMeets(u, ab.id)) continue; // no shield, or Defend not researched yet
      const leaving = b.mode === "retreating" || pulledOut(b.pulls.get(u.id), b.clock);
      const want = !leaving && this.armedFoeNear(b, u, DEFEND_LOOK);
      if (want !== ab.autocastOn) b.ai.order({ c: "autocast", unitId: u.id, code: DEFEND });
    }
  }

  /** Is anything hostile that can actually HURT — a unit or a building with a weapon (a tower) —
   *  standing within `radius` of `u`, under our own eyes? */
  private armedFoeNear(b: Brain, u: SimUnit, radius: number): boolean {
    for (const t of this.host.world.units.values()) {
      if (t.hp <= 0 || t.owner === b.ai.player) continue;
      if (Math.abs(t.x - u.x) > radius || Math.abs(t.y - u.y) > radius) continue;
      if (Math.hypot(t.x - u.x, t.y - u.y) > radius) continue;
      if (!t.weapons.some((w) => w.enabled) || !b.ai.hostileTo(t) || !b.ai.knows(t)) continue;
      return true;
    }
    return false;
  }

  /**
   * The share of its life at which THIS unit comes out of the line.
   *
   * A soldier's is the difficulty's (`PlusProfile.pullOutHp`, 0 on Easy — which is why nothing
   * here runs for it at all). A HERO in a creep camp comes out earlier, at `HERO_KILL_HP`: that
   * is the line at which this AI's own targeting starts treating a hero as a kill, and it is
   * exactly the line its Scroll of Town Portal used to come out at before the scroll was held
   * back to a last resort against creeps (`LAST_RESORT_HP`, plus/items.ts). The withdrawal is
   * what REPLACES the scroll there, so it has to happen where the scroll happened — at a
   * soldier's quarter the hero would be walking out of the camp with nothing left to walk with.
   *
   * It also carries its own hold and see-saw clock (`HERO_PULL_HOLD`), for the same reason: a
   * hero walked out of a camp and marched back into it ten seconds later at the same share of
   * its life has not been saved from anything.
   *
   * Only against creeps. Against a PLAYER the scroll is still the right answer at that bar and
   * fires on the same pass, and pulling the hero back a screen first would walk it out of
   * `LOOK` of anything — which is the one way to make the belt's `engaged` test miss the
   * retreat it exists for.
   */
  private pullBar(b: Brain, u: SimUnit): number {
    if (!u.isHero || !b.creeping) return b.profile.pullOutHp;
    return Math.max(b.profile.pullOutHp, HERO_KILL_HP);
  }

  /**
   * A hero that has just WIND WALKED out of a fight is walked out of it.
   *
   * The press is the caster's (plus/casting.ts `windWalk`); this is the other half of the same
   * decision, and without it the ability does nothing at all. `AOwk` is IMMEDIATE
   * (`SimWorld.castImmediate`): it fires on the spot and leaves the caster's current order
   * completely alone, so a hero that pressed it mid-fight fades and keeps swinging — the next
   * blow breaks the invisibility, and the escape was spent standing in the fight it meant to
   * leave. Reported in as many words: "it seems to like to use it and just stay in the fight
   * invisible."
   *
   * It leaves through `pulls` rather than through an order of its own, because that map is
   * already the one channel in this file that means *this unit is out of the fight and nothing
   * may re-order it*: `commit` skips it, `squadFood` does not count it, `pullPass` keeps it
   * walking, and — the clause that matters most here — `armyAnchor` refuses to anchor the army
   * on a captain that has withdrawn, so the army holds its ground instead of following its hero
   * home.
   *
   * HOME is the destination rather than `pullBackSpot`'s screen behind the line: a hero at
   * `HERO_KILL_HP` is not stepping out of range for ten seconds, it is going to where it can be
   * healed. It rejoins the way every other withdrawal does, when `WINDWALK_OUT` runs out.
   */
  private escapePass(b: Brain): void {
    const ids = b.caster.drainEscapes();
    if (!ids.length) return;
    const home = b.ai.home();
    for (const id of ids) {
      const u = this.host.world.units.get(id);
      if (!u || u.hp <= 0) continue;
      b.pulls.set(u.id, {
        x: home.x,
        y: home.y,
        until: b.clock + WINDWALK_OUT,
        // The same see-saw guard an ordinary pull-back gets, measured from the same place —
        // see `PULL_BACK_AGAIN`.
        next: b.clock + PULL_BACK_AGAIN,
      });
      this.issue(b, { c: "order", unitId: u.id, order: { kind: "move", x: home.x, y: home.y }, queued: false });
    }
  }

  /**
   * WHERE THE ARMY IS — the captain, or the centre of mass of what is still in the line.
   *
   * "The army follows its hero" is the developer's own framing and a better anchor than a
   * centroid for the reason a centroid always is (see `commit`), with one exception this pass
   * created: a captain that has itself been pulled out of the fight is standing a screen behind
   * the line, and anchoring on it there would walk the whole army back after it — turning one
   * hurt hero into a general retreat nobody ordered. So a withdrawn captain is not one.
   */
  private armyAnchor(b: Brain): { x: number; y: number } | null {
    const hero = this.squadHero(b);
    if (hero && !pulledOut(b.pulls.get(hero.id), b.clock)) return hero;
    return this.squadCentre(b);
  }

  /** The nearest hostile within `radius` of this unit — "what is it fighting", as a body rather
   *  than as a yes/no. `enemyNear` is the same walk when only the answer is wanted. */
  private foeBeside(b: Brain, u: SimUnit, radius: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = radius;
    for (const t of this.host.world.units.values()) {
      if (t.hp <= 0 || t.owner === b.ai.player || t.invulnerable) continue;
      const d = Math.hypot(t.x - u.x, t.y - u.y);
      if (d >= bestD) continue; // …before the alliance lookup — see `enemyNear`
      if (!b.ai.hostileTo(t)) continue;
      bestD = d;
      best = t;
    }
    return best;
  }

  /**
   * …and `passing`: the army is NOT at home — marching out past the base, or walking back from a
   * lost fight — and the developer's rule is that a night elf going by its own wells with hurt
   * units uses them: *"when the night elf player is passing near their base and their moonwells
   * have mana, they must utilize them if they have low health units/heroes"*. A shorter leash
   * (`WELL_PASS_REACH`: the well has to be on the way, not across the base), a lower bar for a
   * soldier (`WELL_PASS_HP` — a march does not stop for a scratch; a hero still drinks under
   * `RECOVER_TO`), and never with an enemy within `WELL_PASS_SAFE`, where the well trip would be
   * walking out of a fight. The column walks on; `recovering` keeps the march from pulling the
   * drinker away, and it rejoins once the well has poured.
   */
  private wellPass(b: Brain, passing = false): void {
    const wells: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0) continue;
      if (!this.host.world.isReplenisher(u.id)) continue;
      // ARM IT. `Ambt` is in plus/casting.ts's `HAND_AUTOCAST` — the short list of autocasts
      // that file deliberately does NOT switch on for itself — which left the decision here,
      // and here never made it: a night elf's wells poured into nobody but the units this pass
      // explicitly walked to them. With autocast on, `tickReplenish`'s third rung tops up
      // whoever is standing at the well already, which is most of what a Moon Well does for a
      // player and all of what it does for an army that just walked home.
      this.arm(b, u, REPLENISH_CODE);
      if (u.mana > 0) wells.push(u);
    }
    if (!wells.length) return;
    // THE HERO FIRST, then the rest of the army. A well's mana is finite and a hero is worth
    // more than a Grunt is — sending them in squad order gave the hero whatever the soldiers
    // in front of it had not already drunk, which on one Moon Well is nothing.
    const bar = (u: SimUnit): number => (passing && !u.isHero ? WELL_PASS_HP : RECOVER_TO);
    const hurt = [...this.squadUnits(b)].filter((u) => !u.isSummon && u.hp / Math.max(1, u.maxHp) < bar(u));
    hurt.sort((p, q) => (q.isHero ? 1 : 0) - (p.isHero ? 1 : 0));
    for (const u of hurt) {
      if (u.drinkWellId > 0) continue; // already on its way to one
      if (passing && (u.inCombat || this.enemyNear(b, u.x, u.y, WELL_PASS_SAFE))) continue;
      let best: SimUnit | null = null;
      let bestD = passing ? WELL_PASS_REACH : WELL_WALK;
      for (const w of wells) {
        const d = Math.hypot(w.x - u.x, w.y - u.y);
        if (d < bestD) { bestD = d; best = w; }
      }
      if (!best) continue;
      // The ORDINARY right-click on a friendly well: it walks there and the well pours when it
      // arrives (SimWorld.issueDrink). Not a second channel — the same order a player gives.
      this.issue(b, { c: "drink", unitId: u.id, wellId: best.id });
    }
  }

  /**
   * THE STAVES — send a unit about to die home, and put it back together there.
   *
   * The developer's: *"it must use it on its units that are under 15% health to teleport them back
   * to their base. then, it must use available moonwells (if it has any with mana in them) to
   * restore as much health as possible to that unit and have it walk back into the fight"*, and
   * for the human's Staff of Sanctuary, *"the unit is just teleported back to the base, and cannot
   * be moved, attack, use abilities etc. until it is on full health again"* — which is the sim's
   * own `ANsa` payload (world.ts: a stun and a 15 hp/s pour, both until healed), so for that staff
   * the press is the whole of it. *"both staffs' logic must ALWAYS prefer heroes first if they
   * have multiple choices and then beefy melee units like bears and ranged units last"* —
   * `staffRank`.
   *
   * Two halves:
   *
   *  · THE PRESS: every hero of ours carrying a ready staff looks at our units under `STAFF_HP`
   *    and not already home, and sends the best of them — legality (range, a summon, a unit
   *    already held, somewhere to arrive) is the sim's, asked through `itemUseError`, the same
   *    door the HUD asks before a player's click;
   *  · THE WELL: a unit sent home is walked to the nearest of our Moon Wells with mana in it
   *    (`drink`, the ordinary right-click), and `recovering` keeps the army's orders off it until
   *    `STAFF_RECOVER_TO`. After that it is an ordinary straggler, and the muster walks it back
   *    to the army. A race with no wells (the human) never gets this half.
   */
  private staffPass(b: Brain): void {
    const world = this.host.world;
    const home = b.ai.home();
    // THE WELL, for the units sent home on an earlier pass.
    for (const [id, at] of this.sentHome) {
      const u = world.units.get(id);
      if (!u || u.hp <= 0) { this.sentHome.delete(id); this.sentHomeTried.delete(id); continue; }
      if (u.owner !== b.ai.player) continue;
      if (b.clock - at > STAFF_WELL_WINDOW || u.hp / Math.max(1, u.maxHp) >= STAFF_RECOVER_TO) {
        if (u.drinkWellId <= 0) { this.sentHome.delete(id); this.sentHomeTried.delete(id); } // a drinker keeps its higher bar to the end
        continue;
      }
      // At a well already — unless the walk there gave up OUTSIDE its pour (measured live: an
      // Archer stood 439 from a well whose `Area1` is 400, behind the buildings round it, and the
      // well never counted it as arrived). Then it is sent to another well with mana.
      if (u.drinkWellId > 0) {
        const at = world.units.get(u.drinkWellId);
        if (u.order !== "idle" || !at || Math.hypot(u.x - at.x, u.y - at.y) - u.radius <= WELL_POUR) continue;
        let tried = this.sentHomeTried.get(u.id);
        if (!tried) this.sentHomeTried.set(u.id, (tried = new Set()));
        tried.add(at.id);
      }
      // The staff did not fire (still out where it was) — let it go back to being a soldier.
      if (b.clock - at > STAFF_LAND && Math.hypot(u.x - home.x, u.y - home.y) > TOWN_RADIUS) {
        this.sentHome.delete(id);
        this.sentHomeTried.delete(id);
        continue;
      }
      let well: SimUnit | null = null;
      let bestD = WELL_WALK;
      const tried = this.sentHomeTried.get(u.id);
      for (const w of world.units.values()) {
        if (w.owner !== b.ai.player || w.hp <= 0 || w.mana <= 0 || !world.isReplenisher(w.id)) continue;
        if (tried?.has(w.id)) continue;
        const d = Math.hypot(w.x - u.x, w.y - u.y);
        if (d < bestD) { bestD = d; well = w; }
      }
      if (well) {
        this.arm(b, well, REPLENISH_CODE);
        this.issue(b, { c: "drink", unitId: u.id, wellId: well.id });
      }
    }
    // THE PRESS.
    for (const holder of world.units.values()) {
      if (holder.owner !== b.ai.player || !holder.isHero || holder.hp <= 0 || holder.isIllusion) continue;
      const slot = holder.inventory.findIndex((h) => h && this.isStaff(h.itemId));
      if (slot < 0 || world.itemReadyError(holder.id, slot) !== null) continue;
      let best: SimUnit | null = null;
      let bestRank = -Infinity;
      for (const t of world.units.values()) {
        if (t.owner !== b.ai.player || t.hp <= 0 || t.building || t.isIllusion || t.isSummon || t.isPeon) continue;
        if (t.hp / Math.max(1, t.maxHp) >= STAFF_HP) continue;
        if (Math.hypot(t.x - home.x, t.y - home.y) <= TOWN_RADIUS) continue; // home already
        if (world.itemUseError(holder.id, slot, t.id) !== null) continue;
        const rank = staffRank(t);
        if (rank > bestRank) { bestRank = rank; best = t; }
      }
      if (!best) continue;
      // Held at home for a Moon Well only where there IS one — Preservation on a player with
      // wells; Sanctuary's own stun holds its unit (world.ts), and a race with neither simply
      // gets its unit back at home.
      const code = this.staffCode(holder.inventory[slot]!.itemId);
      if (this.issue(b, { c: "useitem", unitId: holder.id, slot, targetId: best.id, x: best.x, y: best.y })
        && code === "ANpr" && this.ownsWell(b)) {
        this.sentHome.set(best.id, b.clock);
      }
    }
  }

  /**
   * A MOUNTAIN KING WHO COMES SECOND opens on STORM BOLT — `combos`' own skill build for him — with
   * one exception, the developer's: *"except if facing a Dreadlord or Crypt Lord first Undead
   * opponent (that it has scouted, otherwise it must always get Storm Bolt!)"*. Against one of
   * those he opens on THUNDER CLAP instead (the Thunder Clap + Bash build, `MK_THUNDER_CLAP` — the
   * choice of replacement is OURS: an area slow for the swarm of Ghouls or Beetles those two
   * openers bring, where a single-target stun is spent on one of many).
   *
   * Decided on every pass until he is TRAINED, because the scouting that decides it arrives during
   * the match and the skill array is only read once he has his first point; from then on it is
   * left alone. "Scouted" is `EnemyMemory.openingHeroes`: the first hero this player ever saw of
   * each opponent.
   */
  private mountainKingSkills(b: Brain): void {
    if (b.ai.heroId2 !== MTN_KING || b.ai.countDone(MTN_KING) > 0) return;
    const swarm = [...b.memory.openingHeroes().values()].some((h) => h === DREAD_LORD || h === CRYPT_LORD);
    b.ai.setSkillArray(2, MTN_KING, swarm ? MK_THUNDER_CLAP : MK_STORM_BOLT);
  }

  /** Is this item one of the staves that send a unit home? Asked of its ABILITY's code. */
  private isStaff(itemId: string): boolean {
    return this.staffCode(itemId) !== null;
  }

  /** …and which one (`ANpr` / `ANsa`), or null. */
  private staffCode(itemId: string): string | null {
    for (const id of this.host.items.get(itemId)?.abilities ?? []) {
      const code = this.host.abilities.get(id)?.code ?? "";
      if (STAFF_CODES.has(code)) return code;
    }
    return null;
  }

  /** Does this player own a Moon Well (any replenisher), dry or not? */
  private ownsWell(b: Brain): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.owner === b.ai.player && u.hp > 0 && this.host.world.isReplenisher(u.id)) return true;
    }
    return false;
  }

  /**
   * THE OBSIDIAN STATUES — one on life, one on mana.
   *
   * The undead's healing, and the reason `PlusRaceTable.always` exists (plus/races.ts). Both
   * abilities live on every statue and both draw on the SAME mana pool, so a statue with both
   * switched on does neither job well — which is why an undead player builds two and splits
   * them, and why this is a pass rather than one more line in `armAutocasts`.
   *
   * **Life first.** `Arpl` Essence of Blight is what keeps an army alive; `Arpm` Spirit Touch
   * only shortens the wait for the next spell. So the statues are walked in a stable order and
   * the first one gets life, the second mana, the third life again — a player with one statue
   * has it on Essence of Blight, always.
   *
   * The toggle is the ordinary autocast command, judged by the authority exactly as the
   * player's click on the same button is.
   */
  private statuePass(b: Brain): void {
    const statues: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || u.building) continue;
      if (!u.abilities.some((a) => a.code === STATUE_LIFE && a.level >= 1)) continue;
      statues.push(u);
    }
    statues.sort((p, q) => p.id - q.id); // stable, so a statue does not swap jobs every pass
    statues.forEach((u, i) => {
      const wants = i % 2 === 0 ? STATUE_LIFE : STATUE_MANA;
      const other = wants === STATUE_LIFE ? STATUE_MANA : STATUE_LIFE;
      this.arm(b, u, wants);
      this.disarm(b, u, other);
    });
  }

  /**
   * A MERCENARY CAMP JUST CLEARED: roll `PlusProfile.mercChance` once for it, and on a hit hire
   * one or two of its mercenaries before the party walks on (`mercPass`). Every Mercenary Camp
   * on a melee map stands inside the camp that guards it (`campAim` explains the Echo Isles
   * ones), so the party that killed the guards is standing at its counter.
   */
  private mercRoll(b: Brain, at: { x: number; y: number }): void {
    if (b.profile.mercChance <= 0) return;
    const world = this.host.world;
    for (const u of world.units.values()) {
      if (u.hp <= 0 || !u.building || !this.isMercCamp(u.typeId)) continue;
      if (Math.hypot(u.x - at.x, u.y - at.y) > MERC_CAMP_REACH || b.mercRolled.has(u.id)) continue;
      if (!world.canUseShop(u.id, b.ai.player)) continue;
      b.mercRolled.add(u.id);
      if (b.ai.randomInt(0, 999) >= b.profile.mercChance * 1000) return;
      b.merc = { shopId: u.id, count: b.ai.randomInt(1, 2), until: b.clock + MERC_WINDOW };
      return;
    }
  }

  /**
   * …and the hire itself: the ordinary purchase off a neutral shelf (`train` at the shop, as
   * `AiPlayer.hireAtTavern` hires a hero), which the shop only accepts from a buyer with a unit
   * at its counter (`hasUnitAtShop`) — so it is tried over `MERC_WINDOW` while the party is
   * still standing there, and given up when it has gone. Which mercenaries: any in stock that
   * is not a hero, picked at random — the variation is the point.
   */
  private mercPass(b: Brain): void {
    const m = b.merc;
    if (!m) return;
    const world = this.host.world;
    const shop = world.units.get(m.shopId);
    if (!shop || shop.hp <= 0 || m.count <= 0 || b.clock > m.until) return void (b.merc = null);
    if (!world.hasUnitAtShop(shop.id, b.ai.player)) return;
    // The LIVE shelf (`shopWaresOf`: the data's list plus whatever the script stocked), never the
    // type's `Sellunits` alone — an ATR camp's data list is empty and its whole stock is script-made.
    const wares = world.shopWaresOf(shop.id).units.filter((id) => this.mercWare(id) && world.shopStock(shop.id, id) !== 0);
    if (!wares.length) return void (b.merc = null);
    const pick = wares[b.ai.randomInt(0, wares.length - 1)];
    if (this.issue(b, { c: "train", buildingId: shop.id, unitId: pick })) m.count--;
    else b.merc = null; // not affordable, or no food: the variation is not worth saving for
  }

  /** A Mercenary Camp by its own id, or by the stock id a map's CUSTOM camp was made from
   *  (`UnitDef.baseId`) — the ATR maps replace every camp with their own `n00A` at 0:00. */
  private isMercCamp(typeId: string): boolean {
    return isMercCampId(typeId) || isMercCampId(this.host.registry.get(typeId)?.baseId);
  }

  /** A shelf entry worth hiring as a SOLDIER: not a hero (that is the Tavern's row), not a
   *  building or a worker, and armed. The last is what leaves out the ATR camps' PLACEHOLDERS —
   *  `n000`…`n009` are Chickens (`[nech]`, no weapon) holding a level's slot until the map's
   *  `Replace_Dummy` trigger swaps in a random creep of that level. */
  private mercWare(id: string): boolean {
    const def = this.host.registry.get(id);
    return !!def && !def.isHero && !def.isBuilding && !def.classification.includes("peon")
      && def.weapons.length > 0;
  }

  /**
   * MERCENARIES AS ARMY — on an ALTERED MELEE map only (`PlusHost.alteredMelee`: in the install,
   * exactly the four all-random "ATR" maps). The developer: *"in ATR, using Mercenary Camps to
   * build a portion of your army is a very common practice"*, and the maps are built for it:
   * every camp is replaced at 0:00 by the map's own `n00A`, whose shelf is ten slots, one per
   * creep LEVEL, each turning into a RANDOM creep of that level on the map's clock (level 1 at
   * 1:00, 2 at 3:00, 3 at 4:00 … 10 at 25:00 — the `udg_timer` thresholds in its
   * `Replace_Dummy` trigger), and each camp sits on one player's own side of the map.
   *
   * So: the camp on OUR side (nearer our start than any other player's), once its guards are
   * dead — a worker is not walked into a live camp, and the creeping that clears it is the
   * ordinary creeping. Then, every `MERC_SUPPLY_EVERY`, the STRONGEST soldier on the shelf
   * (highest level, ties at random) that fits three budgets: the FOOD the mercenaries may hold
   * on top of the army ceiling (`MERC_SHARE` of it, so they are a portion and never the army),
   * the supply actually free, and the gold above `PlusProfile.mercReserve` (the build ladder
   * keeps first call on the bank, exactly as with items). The hire goes through the Tavern's
   * errand (`AiPlayer.hireFromShop`): one worker walks to the counter, the purchase is the
   * ordinary `train` at the shop, and the worker goes back to work. What is hired is an
   * ordinary unit of ours from then on (`SimUnit.mercenary`), and the army takes it in.
   */
  private mercSupplyPass(b: Brain): void {
    if (!this.host.alteredMelee?.()) return;
    const ai = b.ai;
    const world = this.host.world;
    const hire = b.mercHire;
    if (hire) {
      // An errand under way: renewed until it lands, or dropped when the shelf, the money or
      // the room has gone in the meantime (another player bought it; a row took the gold).
      const shop = world.units.get(hire.shopId);
      if (!shop || shop.hp <= 0 || b.clock > hire.until || world.shopStock(hire.shopId, hire.unitId) === 0
        || !this.mercFits(b, hire.unitId, this.mercRoom(b))) {
        b.mercHire = null;
        return;
      }
      if (ai.hireFromShop(hire.shopId, hire.unitId)) b.mercHire = null;
      return;
    }
    if (b.clock < b.mercNext) return;
    b.mercNext = b.clock + MERC_SUPPLY_EVERY;
    const shop = this.homeMercCamp(b);
    if (!shop || ai.runnerBusyElsewhere(shop.id)) return;
    const room = this.mercRoom(b);
    if (room <= 0) return;
    let best: string[] = [];
    let bestLevel = -1;
    for (const id of world.shopWaresOf(shop.id).units) {
      if (!this.mercWare(id) || world.shopStock(shop.id, id) === 0 || !this.mercFits(b, id, room)) continue;
      const level = this.host.registry.get(id)!.level;
      if (level > bestLevel) { bestLevel = level; best = [id]; }
      else if (level === bestLevel) best.push(id);
    }
    if (!best.length) return;
    const unitId = best[ai.randomInt(0, best.length - 1)];
    b.mercHire = { shopId: shop.id, unitId, until: b.clock + MERC_ERRAND };
    if (ai.hireFromShop(shop.id, unitId)) b.mercHire = null;
  }

  /** Food the mercenaries may still take: `MERC_SHARE` of the live army ceiling, less the
   *  hired soldiers already standing. */
  private mercRoom(b: Brain): number {
    const ceiling = liveProfile(b.profile, b.clock).armyFood;
    let held = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || !u.mercenary || u.building || isCopy(u)) continue;
      held += this.host.registry.get(u.typeId)?.foodUsed ?? 0;
    }
    return Math.floor(ceiling * MERC_SHARE) - held;
  }

  /** Does this mercenary fit the room, the free supply and the purse above `mercReserve`? */
  private mercFits(b: Brain, id: string, room: number): boolean {
    const def = this.host.registry.get(id);
    if (!def) return false;
    if (def.foodUsed > room || def.foodUsed > b.ai.foodCap() - b.ai.foodUsed()) return false;
    return b.ai.gold() - def.goldCost >= b.profile.mercReserve && b.ai.wood() >= def.lumberCost;
  }

  /** The Mercenary Camp on OUR side of the map whose guards are dead, or null: nearer our start
   *  than any other playing seat's (each ATR camp sits by one player's base — walking a worker
   *  across to the other one is feeding it to that player), standing, open to us, and with no
   *  living camp left around it (`campHealthAt`, the same reading that ends a creep run). */
  private homeMercCamp(b: Brain): SimUnit | null {
    const world = this.host.world;
    const home = b.ai.home();
    const others = this.host.startLocations().filter((s) => s.player !== b.ai.player);
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of world.units.values()) {
      if (u.hp <= 0 || !u.building || !this.isMercCamp(u.typeId)) continue;
      if (!world.canUseShop(u.id, b.ai.player)) continue;
      const d = Math.hypot(u.x - home.x, u.y - home.y);
      if (d >= bestD || others.some((s) => Math.hypot(u.x - s.x, u.y - s.y) <= d)) continue;
      if (b.ai.campHealthAt(u.x, u.y, MERC_CAMP_REACH) > 0) continue;
      bestD = d;
      best = u;
    }
    return best;
  }

  /** Switch an autocast ON if it is off. `{ c: "autocast" }` is a TOGGLE, so both of these
   *  have to read the current state before pressing — an unconditional press every pass would
   *  flip the button twice a second. */
  private arm(b: Brain, u: SimUnit, code: string): void {
    const ab = u.abilities.find((a) => a.code === code && a.level >= 1);
    if (!ab || ab.autocastOn) return;
    this.issue(b, { c: "autocast", unitId: u.id, code });
  }

  private disarm(b: Brain, u: SimUnit, code: string): void {
    const ab = u.abilities.find((a) => a.code === code && a.level >= 1);
    if (!ab || !ab.autocastOn) return;
    this.issue(b, { c: "autocast", unitId: u.id, code });
  }

  /**
   * ORC BURROWS — the town bell the orcs have instead of a bell.
   *
   * A Burrow with peons in it shoots, which makes it the one structure in the game that a
   * worker turns into a tower. So when something is in the base, the workers go in.
   *
   * ONLY the LUMBER ones, and that is the whole point of doing it a peon at a time rather than
   * through the building's own Battle Stations button: `battleStations` gathers whatever
   * workers are nearest, which on a threatened base means the gold crew — and a gold mine that
   * stops paying for the fight it is funding is a bad trade for a few arrows. `resKind` is the
   * sim's own answer to "what is this worker on", and it outlives the trip home, so a peon
   * walking a load of lumber back still counts as a lumberjack.
   *
   * They come back out through `standdown`, which is the door that REMEMBERS the job
   * (`unloadBurrow(id, true)` → `resumeGarrisonJob`) — so a peon that went in chopping comes
   * out chopping, at the same tree, with no re-planning at all.
   *
   * …EXCEPT WHEN THERE IS NOTHING LEFT TO REMEMBER, which is the reported bug: the orc *"seems
   * to not return some workers back to lumber gathering after they un-garrison from a burrow
   * after a defense."* Note "some". The memory is one specific TREE (`SimUnit.garrisonJob` is
   * `{kind:"harvest", res, nodeId}`), and `resumeGarrisonJob` says so in as many words — *"a
   * mine that ran dry or a tree that fell while it was inside simply refuses, and the worker
   * stands where it came out, which is the honest answer."* A raid is exactly when that
   * happens: the peon is in the burrow for half a minute while the rest of the crew finishes
   * the tree it was on, and there are two more ways to come out with nothing to go back to —
   * a peon caught between deliveries has no `resId` for `jobOf` to write down, and a burrow
   * that DIES with its crew inside empties through the door that drops the memory.
   *
   * So the AI keeps its own note of who it rang the bell on (`Brain.burrowCrew`) and puts
   * anybody the sim left standing back in the FOREST — which is where they came from, and the
   * distinction that matters: `AiPlayer.workIdleWorkers` would eventually reach them too, but
   * its first preference is a mine short of its five, so a raid quietly converted the lumber
   * crew into miners one defence at a time. The order is issued in the same pass because
   * `standdown` runs through the authority synchronously, so by the line below the peons are
   * already out and their orders already say what happened to them.
   */
  private burrowPass(b: Brain, threatened: boolean): void {
    const burrows: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0 || !u.building) continue;
      if (u.building.constructionLeft > 0 || u.garrisonCap <= 0) continue;
      // A BURROW, asked of the hold's own ability code rather than of "has a hold at all".
      // `Abun` is Load (Orc Burrow); the other worker-only hold in the game is `Aenc`, the
      // ENTANGLED GOLD MINE — five Wisps' worth of `garrisonCap` (`Aegm` Car1 = 5,
      // docs/night-elf.md) sitting on a finished building of ours, which this used to sweep up
      // as a burrow. The un-threatened branch below then stood the whole mine crew down every
      // army pass, the next build pass put them back through `applyHarvest`, and a night elf
      // computer spent the entire match marching its wisps in and out of its own gold mine
      // twice a second — which is not a cosmetic bug, it is most of the race's income.
      if (this.host.world.cargoHoldCode(u.typeId) !== BURROW_HOLD) continue;
      burrows.push(u);
    }
    if (!burrows.length) return;
    if (!threatened) {
      // The siege is over: everyone back to work, through the door that remembers the job.
      for (const bur of burrows) {
        if (bur.garrison.length) this.issue(b, { c: "standdown", buildingId: bur.id });
      }
      this.backToTrees(b);
      return;
    }
    for (const bur of burrows) {
      let room = bur.garrisonCap - bur.garrison.length;
      if (room <= 0) continue;
      for (const p of this.host.world.units.values()) {
        if (room <= 0) break;
        if (p.owner !== b.ai.player || p.hp <= 0 || !p.worker || p.inBurrow) continue;
        if (p.resKind !== "lumber") continue; // the gold crew keeps paying for the war
        if (p.insideBuild || p.constructing || p.inMine) continue;
        if (Math.hypot(p.x - bur.x, p.y - bur.y) > TOWN_RADIUS) continue;
        if (!this.issue(b, { c: "garrison", unitId: p.id, buildingId: bur.id })) continue;
        // Whose axe this was, so the stand down can check it picked it up again — see the
        // header. Remembered even though the SIM remembers too, because what the sim wrote down
        // is a tree and the tree is the part that goes missing.
        b.burrowCrew.add(p.id);
        room--;
      }
    }
  }

  /**
   * PUT THE BELL-RINGERS BACK IN THE FOREST — the half of Stand Down the sim cannot promise.
   *
   * Only ever reaches a worker of ours that this AI itself put in a burrow (`Brain.burrowCrew`)
   * and that came out of it with NO order at all, which is the sim's own word for "the job I
   * wrote down no longer exists" (`resumeGarrisonJob` refused, or there was nothing to refuse).
   * Anything the resume did place is chopping again and is passed over untouched, exactly as
   * `workIdleWorkers` passes over a worker with something to do.
   *
   * The note is spent whatever the answer: a peon is in the crew for one siege, and one that
   * cannot be given a tree this pass is an ordinary idle worker for `workIdleWorkers` to find
   * on the next build pass.
   */
  private backToTrees(b: Brain): void {
    if (!b.burrowCrew.size) return;
    for (const id of b.burrowCrew) {
      const p = this.host.world.units.get(id);
      if (!p || p.hp <= 0 || p.owner !== b.ai.player || !p.worker?.lumber) continue;
      if (p.inBurrow || p.order !== "idle") continue;
      b.ai.sendToTrees(p);
    }
    b.burrowCrew.clear();
  }

  /**
   * The CAPTAIN — the hero the army is built around.
   *
   * **The FIRST hero this player bought, then the second, then the third.** Not the highest
   * level, which is what this used to pick: the AI's own hero ORDER (`heroId`/`heroId2`/
   * `heroId3`, rolled at seat time from the strategy — see `pickHeroes`) is the order they were
   * trained in and therefore the order they are levelled and equipped in, so the first one is
   * the one that is ahead and the one the camps are being farmed for. When it dies the second
   * takes over, and when that dies the third — which is what the developer asked for, and it
   * also stops the captaincy CHANGING HANDS mid-run every time a second hero happens to ding:
   * `creepNext` gates on the captain's health and `attacking` ends the run when the captain is
   * gone, and both of those become nonsense if "the captain" moves around.
   *
   * Falls back to any hero in the squad, so a hero this player was given rather than bought
   * (a tavern hero, a map's gift) can still lead a party.
   */
  private squadHero(b: Brain): SimUnit | null {
    const alive: SimUnit[] = [];
    for (const u of this.squadUnits(b)) if (u.isHero && u.hp > 0) alive.push(u);
    if (!alive.length) return null;
    // The build's CARRY leads while he lives (`PlusStrategy.carry`) — the army musters on him and
    // creeps behind him, which is how a second hero catches the opener up and passes him.
    for (const id of [b.strategy.carry, b.ai.heroId, b.ai.heroId2, b.ai.heroId3]) {
      if (!id) continue;
      const found = alive.find((u) => u.typeId === id);
      if (found) return found;
    }
    return alive[0];
  }

  private hasAir(b: Brain): boolean {
    for (const u of this.squadUnits(b)) if (u.flying) return true;
    return false;
  }

  /** The group's hit points over its maximum. */
  private readiness(b: Brain): number {
    let hp = 0;
    let max = 0;
    for (const u of this.squadUnits(b)) {
      if (isCopy(u)) continue;
      hp += u.hp;
      max += u.maxHp;
    }
    return max > 0 ? hp / max : 1;
  }

  private atGoal(b: Brain, at: { x: number; y: number }): boolean {
    for (const u of this.squadUnits(b)) if (Math.hypot(u.x - at.x, u.y - at.y) <= 600) return true;
    return false;
  }

  private enemyNear(b: Brain, x: number, y: number, radius: number): boolean {
    const r2 = radius * radius;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === b.ai.player) continue;
      // WHERE IT IS STANDING BEFORE WHO IT IS. `hostileTo` is an alliance lookup and this walks
      // every unit in the world; the clauses are ANDed, so testing the cheap one first cannot
      // change the answer. Same rule the sim's own scans follow (`SimWorld.distSkip`).
      const dx = u.x - x;
      const dy = u.y - y;
      if (dx * dx + dy * dy > r2) continue;
      if (!b.ai.hostileTo(u)) continue;
      return true;
    }
    return false;
  }

  /** Enemy fighters standing in one of our towns. */
  private invaders(b: Brain): number {
    let n = 0;
    for (const u of this.host.world.units.values()) if (this.isInvader(b, u)) n++;
    return n;
  }

  /** …and how many of the group standing in our towns are HEROES. Counted off the very same
   *  `isInvader` predicate, so "part of the group that is attacking" means exactly what it
   *  means everywhere else in this file, and the count can never exceed `invaders`. */
  private invaderHeroes(b: Brain): number {
    let n = 0;
    for (const u of this.host.world.units.values()) if (u.isHero && this.isInvader(b, u)) n++;
    return n;
  }

  private nearestThreat(b: Brain): SimUnit | null {
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (!this.isInvader(b, u)) continue;
      const d = this.townDistance(b, u);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best;
  }

  /**
   * Is this something ATTACKING one of our towns?
   *
   * The distinction that matters, and it cost a whole game to find: a CREEP CAMP near the base
   * is not an attack. `TOWN_RADIUS` is 1600, which on a small map reaches the nearest camp, and
   * counting the creeps standing in it made an insane orc read as "under attack" from the first
   * minute to the last — permanently in `defending`, never massing, and never expanding, since
   * the plan will not found a second town during a raid.
   *
   * So a creep counts only when it is actually swinging at something of ours; a hostile PLAYER
   * unit counts for being there at all, because a player standing in your base has walked there
   * on purpose. Buildings and workers are neither.
   */
  private isInvader(b: Brain, u: SimUnit): boolean {
    if (u.hp <= 0 || u.owner === b.ai.player || u.building || u.isPeon) return false;
    // How far off it is, before who it is — see `enemyNear`. Both are pure and both must hold,
    // so the order decides only how much of the world pays for an alliance lookup.
    if (this.townDistance(b, u) > TOWN_RADIUS) return false;
    if (!b.ai.hostileTo(u)) return false;
    if (!u.isCreep && u.owner >= 0 && u.owner < MELEE.MAX_PLAYERS) return true;
    // A creep (or a neutral-hostile guard): only while it is fighting one of ours.
    const target = u.targetId ? this.host.world.units.get(u.targetId) : null;
    return !!target && target.owner === b.ai.player;
  }

  /** "My base is under attack", as said to an ally asking for something: somebody is ATTACKING one
   *  of our towns (`isInvader`). It used to be `AiPlayer.townThreatened`, which counts any hostile
   *  body near any town on the list, and the list holds the mine we only plan to expand to: the
   *  creeps asleep on it had a computer refuse its ally for the rest of the match. */
  private underAttack(b: Brain): boolean {
    return b.mode === "defending" || !!this.nearestThreat(b);
  }

  /** How far this unit is from the nearest of our towns — the ones we have something in
   *  (`AiPlayer.townHeld`), not the mine we have only picked out for later. */
  private townDistance(b: Brain, u: SimUnit): number {
    let best = Infinity;
    for (let t = 0; t < b.ai.townCountTotal(); t++) {
      const town = b.ai.townHeld(t) ? b.ai.townAtIndex(t) : null;
      if (town) best = Math.min(best, Math.hypot(u.x - town.x, u.y - town.y));
    }
    return best;
  }

  private prune(b: Brain): void {
    for (const id of [...b.squad]) {
      const u = this.host.world.units.get(id);
      // A WORKER is never a soldier. The one way an ordinary worker gets into the squad is the
      // human's Militia changing back (`recruit` keeps both out now, but a Militia that was in
      // when it reverted is a Peasant in the wave): it goes back to the economy, STOPPED, so the
      // idle-worker pass (`AiPlayer.workIdleWorkers`, which only sees an order of "idle") hands
      // it a mine or a tree instead of leaving it under the army's last attack-move.
      if (u && u.hp > 0 && u.owner === b.ai.player && u.isPeon) {
        b.squad.delete(id);
        b.held.delete(id);
        b.pulls.delete(id);
        b.waiting.delete(id);
        if (u.order !== "idle" && u.order !== "harvest" && u.order !== "return" && u.order !== "repair") {
          this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
        }
        continue;
      }
      if (u && u.hp > 0 && u.owner === b.ai.player) continue;
      b.squad.delete(id);
      b.pulls.delete(id); // …and its pull-back clock dies with it
      b.waiting.delete(id); // …as does the hold it was standing under (`HOLD_PATIENCE`)
    }
  }

  // ======================================================================================
  //  Manners — glhf, gg, and leaving
  // ======================================================================================

  private mannersPass(b: Brain): void {
    const { ai, profile } = b;
    if (!b.greeted && b.clock >= b.greetAt) {
      b.greeted = true;
      this.host.say(ai.player, GREETINGS[ai.randomInt(0, GREETINGS.length - 1)]);
    }
    if (b.concededAt >= 0) {
      // Said its piece; now it goes. The delay is so the line is on screen before the
      // "player left the game" that follows it.
      if (b.clock - b.concededAt >= LEAVE_AFTER) {
        b.gone = true;
        this.host.leave(ai.player);
      }
      return;
    }
    // The TEAM game — after the concession check, so a computer that has already said gg does not
    // then announce a build or promise to come and help (plus/teamchat.ts).
    this.teamPass(b);
    // …and the 1v1's first heroes, from the opening on: `standing` is not asked before
    // `CONCEDE_NOT_BEFORE`, and by then a second hero may be standing beside the first.
    this.noteFirstHeroes(b);
    // …and the one concession that is not a reading of the position at all — see `teamCollapsed`.
    if (this.teamCollapsed(b)) return void this.concede(b);
    if (b.clock < CONCEDE_NOT_BEFORE) return; // nothing is decided this early — see the constant
    // …and the FINAL FIGHT's verdict beside the board's — see `finalLost`. Through the same dwell,
    // so a hero revived out of the bank un-latches it like anything else.
    if (!this.finalLost(b) && !hopeless(this.standing(b), this.host.registry.get(b.table.halls[0])?.goldCost ?? 0)) {
      b.hopelessSince = -1;
      return;
    }
    if (b.hopelessSince < 0) b.hopelessSince = b.clock;
    // It has to STAY hopeless: a base that looks lost for five seconds while the army walks
    // home is not a lost game, and `concedeAfter` is longer the weaker the player is.
    if (b.clock - b.hopelessSince < profile.concedeAfter) return;
    this.concede(b);
  }

  /** Say gg. `mannersPass` walks it out `LEAVE_AFTER` later, through the ordinary
   *  `EVENT_PLAYER_LEAVE` door — see `PlusHost.leave`. */
  private concede(b: Brain): void {
    b.concededAt = b.clock;
    this.host.say(b.ai.player, CONCESSIONS[b.ai.randomInt(0, CONCESSIONS.length - 1)]);
  }

  /**
   * IS THE MAP MINED OUT? — and if so, the FINAL FIGHT begins (`PlusProfile.finalFight`, Insane).
   *
   * Not one gold mine left with gold in it, anywhere: a mine that runs dry is struck off
   * `SimWorld.mines` and collapses (world.ts), so an empty map is an empty table. Read off the
   * whole map rather than off what this player has scouted because a gold mine is not hidden
   * information — every player is shown the map's mines from the first second — and the question
   * is the developer's own words, "no more gold mines to fight over in the entire map". What
   * follows is not a cheat either: nothing about the ENEMY is read here, only that nobody,
   * ourselves included, will ever be paid again.
   *
   * Asked once an army pass and latched. `FINAL_NOT_BEFORE` keeps a map that simply has no
   * mines (nothing a melee map does, but nothing stops one) from opening with an all-in.
   */
  private noteMinedOut(b: Brain): void {
    if (b.finalSince >= 0 || !b.profile.finalFight || b.clock < FINAL_NOT_BEFORE) return;
    for (const m of this.host.world.mines.values()) if (m.gold > 0) return;
    b.finalSince = b.clock;
  }

  /**
   * DID WE LOSE THE FINAL FIGHT? — the concession that is the fight's outcome rather than the
   * board's (`noteMinedOut`).
   *
   * Lost is: the armies MET (`finalFought`), what we have left on the field — every soldier and
   * hero standing, wherever it is — is under `FINAL_LOST_SHARE` of the most we brought to it, and
   * what was left of theirs at the last contact outweighs it. With no mine anywhere nothing on
   * either side will be rebuilt, so that is the game, and it is what a player types gg at. A
   * fight we WON leaves their last reading at the stragglers we finished, under what we kept, and
   * the army walks on into their base instead (`rollWin`).
   */
  private finalLost(b: Brain): boolean {
    const f = b.finalFought;
    if (b.finalSince < 0 || !f) return false;
    const ours = this.powerOf([...this.host.world.units.values()].filter((u) => u.owner === b.ai.player));
    return ours < FINAL_LOST_SHARE * f.ours && f.theirs > ours;
  }

  /**
   * HAS HALF THE TEAM GONE? — the one concession that is not a reading of the board.
   *
   * Asked for in as many words: *"if half or more of the allies have left the game, then the
   * rest of the Computer+ AI teammates must concede"*. Which is what people do — a 3v3 that is
   * now a 1v3 is not a game anybody plays out — and it is deliberately NOT run through
   * `hopeless`: that reading is about this player's own base and army, and a computer whose two
   * teammates walked out can be sitting on a perfectly healthy economy while the match is over.
   * For the same reason it is exempt from `CONCEDE_NOT_BEFORE`: a teammate leaving at ninety
   * seconds has decided the game every bit as thoroughly as one leaving at ten minutes.
   *
   * The rule itself is `teamLost` in plus/chatter.ts, beside `hopeless`, and it is pinned by
   * `tools/tests/ai-plus-concede-test.cjs`. This half is the two lists it reads: the ROSTER is
   * `b.team` — every seat that has ever been an ally of ours, which only ever grows — and who
   * is still IN it is `b.allies`, derived from what is standing on the field less the seats
   * whose game is over (`PlusHost.playerOut` — a leaver's units stay on the field, shared).
   */
  private teamCollapsed(b: Brain): boolean {
    return teamLost(b.team, b.allies);
  }

  // ======================================================================================
  //  The team game — what it tells its allies, and what it does when one of them calls
  //
  //  All of plus/teamchat.ts hangs off here. Every method reads `b.allies` first and does
  //  nothing when it is empty, so a 1v1 and a free-for-all are exactly the game they were.
  // ======================================================================================

  /** Once a second, with the rest of the manners. */
  private teamPass(b: Brain): void {
    if (b.clock - b.alliesAt >= ALLY_REFRESH) {
      const mates = this.alliesOf(b);
      b.allies = mates.filter((p) => !this.host.playerOut?.(p));
      b.alliesAt = b.clock;
      // The roster only ever grows — see `Brain.team` and `teamCollapsed` — and it takes the
      // seats that have gone as well as the ones still playing: a teammate who quit before our
      // first look is still a teammate we lost, and its units are still standing to say so.
      for (const p of mates) if (!b.team.includes(p)) b.team.push(p);
    }
    if (!b.allies.length) {
      b.called = -1; // nobody to have called; a stale one must not fire if a team forms later
      b.joinCall = null;
      b.followCall = -1;
      if (b.following >= 0) this.dropFollow(b, true, false);
      return;
    }
    this.openerTalk(b);
    this.followWave(b);
    this.answerFollow(b);
    this.helpWave(b);
    this.answerCall(b);
    this.callForHelp(b);
    this.joinWave(b);
    this.answerAttack(b);
    this.attackTalk(b);
  }

  /**
   * Who this computer counts as an ally: the players it is CO-ALLIED with that still have
   * something on the map.
   *
   * `coAllied` rather than a team number, for the reason src/game/chat.ts states at length — an
   * alliance is a directed matrix and a one-way passive grant is not an alliance. Derived from
   * the units on the field rather than from a roster because that is also the useful question:
   * a teammate who has been wiped out is not somebody to tell about your build. It does NOT
   * leave out a teammate who has LEFT — whose units stay on the field, shared with the team
   * (`ShareEverythingWithTeam`) — which is `teamPass`'s job, through `PlusHost.playerOut`.
   */
  private alliesOf(b: Brain): number[] {
    const me = b.ai.player;
    const out: number[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === me) continue;
      if (u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue; // creeps and the shops are nobody
      if (out.includes(u.owner)) continue;
      if (this.host.coAllied(me, u.owner)) out.push(u.owner);
    }
    return out;
  }

  /** Say something to the allies. The channel is the ALLIES channel — Ctrl+Enter's — because
   *  a computer announcing its build on the all-channel would be scouting itself for the enemy. */
  private tell(b: Brain, lines: readonly string[]): void {
    if (!b.allies.length || !lines.length) return;
    b.spokeAt = b.clock;
    this.host.say(b.ai.player, lines[b.ai.randomInt(0, lines.length - 1)], "allies");
  }

  // --- what it is building --------------------------------------------------------------

  /**
   * "i'm going footmen" — the OPENING, stated once, near the top of the game.
   *
   * What it is about to train, which at fourteen seconds is tier 1 and nothing else. NOT the
   * strategy: that is what the build means to end up with, it is two buildings and a hall
   * upgrade away from existing, and it is announced by `mixTalk` at `STRATEGY_TIER` when the
   * computer can actually act on it. Announcing it here instead is the developer's own report —
   * an ally told "i'm going tauren" on minute one watched four minutes of Grunts, and the next
   * line out of the same computer was "switching to grunts", every match.
   *
   * It SEEDS `said` with the heaviest of what it named, so the first thing `mixTalk` reports is
   * a change from the opening rather than the opening said twice.
   */
  private openerTalk(b: Brain): void {
    if (b.opened) return;
    // AFTER THE GREETINGS — every seat's, not only this one's. `OPENER_AT` is the floor the
    // developer asked for (fourteen seconds, by which time the "glhf"s should be gone) and
    // `greetingsDone` is the rest of it: each seat's greeting lands at a moment it drew for
    // itself, so the last one is later than any fixed floor can know, and the two sets of lines
    // interleaved into one wall at the start of the match.
    if (b.clock < Math.max(OPENER_AT, this.greetingsDone()) + GREET_STAGGER * this.seatOrder(b)) return;
    b.opened = true;
    const opening = this.openingUnits(b);
    if (!opening.length) return;
    b.said = opening[0];
    const named = opening
      .map((unit) => this.host.registry.get(unit)?.name ?? "")
      .filter(Boolean);
    const line = openerLine(named);
    if (line) this.tell(b, [line]);
  }

  /**
   * What the opener names: the strategy's own TIER-1 rows, heaviest first — and the race's
   * OPENING SOLDIER when the build has none, which is fourteen of the twenty builds.
   *
   * The same two answers `buildableMix` gives, asked before there is a producer standing to give
   * them: a `bears` night elf or a `gryphons` human opens on Archers and Footmen exactly as its
   * fallback will have it do (plus/plan.ts `openingUnit`), so saying so is a statement of what
   * the ally is about to see rather than a guess.
   */
  private openingUnits(b: Brain): string[] {
    const tier1 = Object.entries(b.strategy.mix)
      .filter(([unit]) => (b.table.units[unit]?.tier ?? Infinity) <= 1)
      .sort((a, c) => c[1] - a[1])
      .map(([unit]) => unit);
    if (tier1.length) return tier1.slice(0, OPENER_UNITS);
    const opening = openingUnit(this.ctx(b));
    return opening ? [opening] : [];
  }

  /**
   * When the LAST seat's greeting goes out — the latest `Brain.greetAt` actually drawn.
   *
   * Off the seats that exist rather than off `MELEE.MAX_PLAYERS`, so a 1v1 does not hold its
   * openers back for a lobby's worth of greetings that were never said. Read from the drawn
   * moments rather than from the window's ceiling for the same reason: two computers that both
   * rolled early should not hold the openers back to `GREET_AT + GREET_SPREAD` regardless.
   */
  private greetingsDone(): number {
    let last = GREET_AT;
    for (const other of this.brains) if (!other.gone) last = Math.max(last, other.greetAt);
    return last;
  }

  /** This computer's place among the Computer+ seats (0, 1, 2 …) rather than its LOBBY SLOT.
   *  What the openers are staggered by, so three computers speak three beats apart whether they
   *  sit in slots 1-3 or in slots 2, 7 and 11 — staggering by the slot made the last one wait
   *  most of a minute after the others for no reason a listener could see. */
  private seatOrder(b: Brain): number {
    return Math.max(0, this.brains.filter((o) => !o.gone).indexOf(b));
  }

  /**
   * "switching to knights", "going hippogryphs to counter their air units".
   *
   * The top of `buildableMix` is what this announces, and it is worth being precise about what
   * that is: NOT a change of strategy — Computer+ plays the build it rolled for the whole match
   * (plus/races.ts) — but the thing a player actually types, which is what the majority of their
   * production has just become. Two things move it: the tech tree opening up (a Footman build
   * becomes a Knight build the moment the Castle lands) and the counter re-weighting
   * (plus/counter.ts). `switchReason` tells the ally which.
   *
   * It is also the line that states the STRATEGY, once, because tier 2 is the first moment the
   * strategy has anything on the field: `STRATEGY_TIER` is the floor, and below it every line
   * this could produce is "switching to grunts" — a switch to the opening `openerTalk` has
   * already named.
   *
   * `SWITCH_MARGIN` is what keeps this from being noise, and `said` is deliberately NOT updated
   * when the line is held back by `TALK_GAP` — the change is still un-announced, so the next
   * pass says it. The tier floor is held the same way, for the same reason: what the opening
   * became while it was closed is news the moment it opens.
   */
  private mixTalk(b: Brain, ctx: PlusCtx): void {
    if (!b.allies.length || b.concededAt >= 0) return;
    if (ctx.tier < STRATEGY_TIER) return;
    const rows = buildableMix(ctx);
    if (!rows.length) return;
    let top = rows[0];
    for (const r of rows) if (r.weight > top.weight) top = r;
    if (top.unit === b.said) return;
    // Hysteresis: the new top has to actually BEAT what was announced, not merely edge past it
    // this pass. A row that has vanished from the mix altogether (untrainable now) does not get
    // a vote, which is why this is looked up rather than remembered.
    const said = rows.find((r) => r.unit === b.said);
    if (said && top.weight < said.weight * SWITCH_MARGIN) return;
    if (b.clock - b.spokeAt < TALK_GAP) return;
    const def = this.host.registry.get(top.unit);
    if (!def) return;
    const first = b.said === "";
    b.said = top.unit;
    this.tell(b, [switchLine(def.name, this.switchReason(b, def), first)]);
  }

  /**
   * Why the mix moved — the half of the announcement that is worth reading.
   *
   * Only ever the ENEMY, and only when this difficulty is actually countering at all
   * (`counterWeight`, 0 on Easy) off a sample it believes (`counterSample`): a computer that
   * blamed the enemy for a switch it made because its Castle finished is a computer talking
   * nonsense to its teammate. The air clause is first because it is the one that is worth acting
   * on — "they have air" is a fact about the whole team's game, not only about this player's.
   */
  private switchReason(b: Brain, def: UnitDef): SwitchReason {
    if (b.profile.counterWeight <= 0 || b.enemy.seen < b.profile.counterSample) return null;
    if (b.enemy.air > 0 && def.weapons.some((w) => w.enabled && w.targets.includes("air"))) return "air";
    return counterScore(def, b.enemy) > COUNTER_TELL ? "counter" : null;
  }

  // --- asking ----------------------------------------------------------------------------

  /**
   * "help me, im getting attacked by two of them."
   *
   * The condition is the request's own: MULTIPLE OPPONENTS, counted as distinct enemy players
   * with units in our towns (`isInvader`, so a creep camp next door is not an invasion and a
   * creep's owner is nobody's anyway). One opponent in your base is a melee game; two at once is
   * the thing a team is for.
   *
   * It does not ask while it is off answering somebody else's call — an army that is not at home
   * is not a base that can be defended, and the honest thing at that point is to go back rather
   * than to ask a third player to cover for it.
   */
  private callForHelp(b: Brain): void {
    if (b.helping >= 0) return;
    if (b.clock - b.askedAt < HELP_CALL_GAP) return;
    if (b.clock - b.spokeAt < TALK_GAP) return;
    if (this.attackers(b) < HELP_CALL_FOES && !this.overrun(b)) return;
    b.askedAt = b.clock;
    this.tell(b, HELP_CALLS);
  }

  /**
   * …and the OTHER reason to ask: one opponent, and it is winning.
   *
   * The developer's own addition — "it should ask for help when it is being overrun" — and the
   * reason it is a second condition rather than a lower `HELP_CALL_FOES` is that the number of
   * attackers is not what makes a raid an emergency. One opponent in your base is an ordinary
   * melee game right up until the moment what is standing there cannot answer what walked in,
   * and that moment is a comparison rather than a count.
   *
   * Priced with `powerOf` — the same √Σ(dps × current hp) both sides of every other fight this
   * AI decides are weighed with (plus/power.ts) — so "overrun" means here what "we would lose
   * this" means everywhere else in the file. The defence is everything of ours standing in a
   * town, which is what a raid is actually met by: the wave if it is home, whatever was being
   * trained if it is not. Buildings and workers are in neither side's count, exactly as
   * `isInvader` leaves them out of the attackers'.
   *
   * `OVERRUN_BODIES` is the floor under the ratio, and it is doing real work: a player whose
   * army is out creeping has NO defence at all, so without it a single Ghoul walking past a
   * Ziggurat outweighs the base by any margin you like and the channel fills with calls for
   * help about one unit.
   */
  private overrun(b: Brain): boolean {
    const invaders: SimUnit[] = [];
    const defence: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (this.isInvader(b, u)) { invaders.push(u); continue; }
      if (u.owner !== b.ai.player || u.hp <= 0 || u.building || u.isPeon) continue;
      if (this.townDistance(b, u) <= TOWN_RADIUS) defence.push(u);
    }
    if (invaders.length < OVERRUN_BODIES) return false;
    return this.powerOf(invaders) > this.powerOf(defence) * OVERRUN_EDGE;
  }

  // --- who it is hitting, and who is coming with it ---------------------------------------

  /**
   * "im going to hit blue."
   *
   * Said when the wave sets off at a PLAYER and not otherwise, which is the whole distinction:
   * a creep run is not an attack on anybody, and a field battle that the wave was dragged into
   * (`contactPass`, whose target carries `id` 0) is not a plan worth announcing — a teammate
   * cannot join something that is already happening somewhere the announcer did not choose.
   * So the target has to name a UNIT, and that unit's owner has to be a seat we are at war
   * with; an enemy expansion and an enemy main both answer to that, and both are exactly what
   * a person says out loud before walking over.
   *
   * The player is named by their RACE (`playerNames`, off `PlusHost.playerRace`) — "im going to
   * hit the undead" — which is what a person says and what a teammate can act on without
   * looking anything up, with the position added only when two opponents share a race ("the
   * undead at the top"). The COLOUR is the fallback for a seat neither can name.
   *
   * `attackSaid` holds the player rather than a boolean, so re-aiming at a DIFFERENT enemy is a
   * fresh announcement while the same one inside `ATTACK_TELL_GAP` is not: `attacking` re-picks
   * its objective as buildings die under it, and a wave working through one base would
   * otherwise announce it every time the nearest structure changed.
   */
  private attackTalk(b: Brain): void {
    if (b.mode !== "attacking" || b.creeping || b.helping >= 0 || !b.target) return;
    const foe = this.targetOwner(b);
    if (foe < 0) return;
    if (foe === b.attackSaid && b.clock - b.attackSaidAt < ATTACK_TELL_GAP) return;
    if (b.clock - b.spokeAt < TALK_GAP) return;
    // The race first, and its position only if another player is playing it too; the colour when
    // the seat has no race name at all. Built fresh — a colour can move mid-match
    // (`SetPlayerColor`) and a seat can leave, and the answer is wanted about twice a minute.
    const name = this.namesFor(b.ai.player).get(foe)?.phrase
      ?? COLOUR_NAMES[this.host.playerColor(foe)];
    if (!name) return; // a map with more colours than names: say nothing rather than guess
    b.attackSaid = foe;
    b.attackSaidAt = b.clock;
    this.tell(b, attackLine(name));
  }

  /**
   * What every player is CALLED, from the speaker's side of the conversation.
   *
   * The speaker is left out of the seat list, which is what makes an undead computer's "the
   * undead" mean the other one — and both ends of a line run this over the same seats with the
   * same exclusion (`line.from` is known to every listener), so a phrase written here resolves
   * back to the same seat everywhere (`namedPlayer`).
   */
  private namesFor(speaker: number): Map<number, PlayerName> {
    return playerNames(
      this.host.startLocations()
        .filter((s) => s.player !== speaker)
        .map((s) => ({ player: s.player, race: this.host.playerRace(s.player), x: s.x, y: s.y })),
    );
  }

  /** The SEAT this wave's objective belongs to, or -1 for a camp, a spot on the ground, a
   *  neutral building, or anything we are not at war with. */
  private targetOwner(b: Brain): number {
    const id = b.target?.id ?? 0;
    if (!id) return -1;
    const u = this.host.world.units.get(id);
    if (!u || u.hp <= 0 || u.isCreep) return -1;
    if (u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) return -1;
    return b.ai.hostileTo(u) ? u.owner : -1;
  }

  /**
   * "im coming with you" — and then it comes.
   *
   * The promise is kept by the same machinery a rescue is: the wave is pointed at that player
   * and set walking. Anything less would make the line a lie, which is worse than silence.
   *
   * SILENCE IS THE OTHER ANSWER, and it is the developer's own rule: an ally that is not
   * interested says nothing at all. That is how a team game reads — nobody types "no" every
   * time somebody announces an attack — and it is also what keeps the channel legible, since
   * one announcement is heard by every allied computer at once.
   *
   * Not interested means exactly the states `busyLines` already names (its own base under
   * attack, a broken army, no army yet, already in a fight of its own) plus the wave's own
   * clocks (`waveReady`): a computer that walked out with three soldiers because a teammate
   * asked would be attacking with less than it has decided an attack takes.
   */
  private answerAttack(b: Brain): void {
    if (!b.joinCall) return;
    if (b.clock < b.joinAt) return; // its turn — see JOIN_STAGGER
    const { from, ask } = b.joinCall;
    const named = b.joinCall.foe;
    b.joinCall = null;
    if (!b.allies.includes(from)) return;
    // A RALLY ("attack!", "lets hit the undead") is a question put to the team, and it is OWED an
    // answer — yes, or no and why (teamchat.ts `AllyCall`). Once per `RALLY_ANSWER_GAP`, so a
    // player typing it three times is answered once. An ANNOUNCEMENT keeps the old rule: an ally
    // that is not interested says nothing.
    if (ask) {
      if (b.clock - b.rallyAnsweredAt < RALLY_ANSWER_GAP) return;
      b.rallyAnsweredAt = b.clock;
    }
    const decline = (lines: readonly string[]): void => { if (ask) this.tell(b, lines); };
    if (b.helping >= 0) return decline(RALLY_BUSY_LINES.helping); // already promised elsewhere
    // WHO. A rally that named nobody is aimed by the listener — see `rallyFoe`.
    const foe = named >= 0 ? named : this.rallyFoe(b, from);
    if (foe < 0) return; // nobody left to attack: nothing honest to say either
    if (b.joining === foe && b.clock < b.joinUntil) return decline(RALLY_ALREADY_LINES); // already coming
    // …and already DOING it: the wave is walking at that very player. Nothing to change, and
    // "already on it" is the answer a person gives.
    if (b.mode === "attacking" && !b.creeping && this.targetOwner(b) === foe) return decline(RALLY_ALREADY_LINES);
    const busy = this.rallyBusy(b);
    if (busy) return decline(busy);
    // READY. An announcement is joined on this wave's own clocks (`waveReady`), because a
    // computer that walked out because somebody else happened to attack would be attacking with
    // less than it has decided an attack takes. A rally is a teammate ASKING, which is a reason
    // of its own to go early: only the difficulty's earliest attack still stands — the FLOOR,
    // not this seat's own roll of `firstAttackSpread` — (and an army big enough to be one —
    // `rallyBusy`'s "small").
    //
    // …and an ANNOUNCEMENT is now held to the same bar, because hitting together is the point
    // (see "hitting together" in plus/teamchat.ts). Waiting for this computer's OWN wave clock —
    // `waveGap` since its last push, its army mustered, its hero levelled past the opening —
    // meant an ally's attack was joined only when the two clocks happened to line up, which in a
    // 2v2 was almost never: two computers walked at two bases a minute apart. The army-size half
    // is `rallyBusy`'s "small", already asked above.
    if (b.clock < b.profile.firstAttack) return decline(RALLY_BUSY_LINES.notReady);
    // …and on Insane, not without a Town Portal (`portalHeld`): joining is attacking too.
    if (this.portalHeld(b)) return decline(RALLY_BUSY_LINES.notReady);
    const spot = this.foeBase(b, foe);
    if (!spot) return;
    if (b.following >= 0) this.dropFollow(b, false, false); // joining an attack ends a follow
    b.joining = foe;
    b.joinUntil = b.clock + JOIN_TIMEOUT;
    b.allyFoe = foe;
    b.allyFoeAt = b.clock;
    b.creeping = false;
    b.target = { id: 0, x: spot.x, y: spot.y };
    // Announced as OUR attack as well, so the third teammate hears one plan rather than two:
    // `attackSaid` is set here, which is also what stops `attackTalk` re-announcing the same
    // base a beat later in this player's own words.
    b.attackSaid = foe;
    b.attackSaidAt = b.clock;
    b.refill = false; // `waveReady` above has already asked for the whole army
    this.setMode(b, "attacking");
    this.tell(b, ask ? RALLY_ACCEPT_LINES : JOIN_LINES);
    this.commit(b, spot.x, spot.y);
  }

  /**
   * WHO AN UNNAMED RALLY MEANS — "attack!" with nobody in it.
   *
   * The opponent whose base is nearest the CALLER's army: a person who types "lets attack" is
   * standing with their army and means whoever is in front of it, which is also the opponent a
   * teammate walking over could actually reach alongside them. Their army's position is asked of
   * `AiPlayer.knows` exactly as a rescue's is (`allyArmy`, usually yes through the shared vision a
   * team grants), then their base, then our own. Only players still on the map count, and never
   * one we are allied to.
   */
  private rallyFoe(b: Brain, caller: number): number {
    const me = b.ai.player;
    const from = this.allyArmy(b, caller) ?? this.allyBase(b, caller) ?? b.ai.home();
    const playing = new Set<number>();
    for (const u of this.host.world.units.values()) if (u.hp > 0) playing.add(u.owner);
    let best = -1;
    let bestD = Infinity;
    for (const s of this.host.startLocations()) {
      const p = s.player;
      if (p === me || p === caller || !playing.has(p) || this.host.coAllied(me, p)) continue;
      const spot = this.foeBase(b, p);
      if (!spot) continue;
      const d = Math.hypot(spot.x - from.x, spot.y - from.y);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  /** Why it cannot join a rally, or null if it can — `busyLines`' reasons, said as a no to an
   *  attack rather than to a rescue (`RALLY_BUSY_LINES`). */
  private rallyBusy(b: Brain): readonly string[] | null {
    if (this.underAttack(b)) return RALLY_BUSY_LINES.attacked;
    if (b.mode === "retreating") return RALLY_BUSY_LINES.broken;
    if (this.squadFood(b) < this.waveFood(b)) return RALLY_BUSY_LINES.small;
    if (b.mode === "attacking") return b.creeping ? RALLY_BUSY_LINES.creeping : RALLY_BUSY_LINES.fighting;
    return null;
  }

  /** How long the promise binds. After that the army manager owns the wave again — it is a
   *  push across a map, not a treaty. Also released the moment the wave stops attacking at
   *  all, since a retreat or a recall home has already overridden it. */
  private joinWave(b: Brain): void {
    if (b.joining < 0) return;
    if (b.mode !== "attacking" || b.clock > b.joinUntil) b.joining = -1;
  }

  /**
   * THE TEAM'S TARGET — the opponent an ally named in the last `TEAM_FOCUS` seconds, or -1.
   *
   * Heard, never read: it is what an ally SAID (`heard` records every named attack and rally,
   * and `answerAttack` the ones this computer joined), so a person typing "hit blue" steers it
   * exactly as another computer's announcement does. Dropped once that player has nothing left
   * on the field or has become somebody we are not at war with.
   */
  private teamFocus(b: Brain): number {
    const foe = b.allyFoe;
    if (foe < 0 || b.clock - b.allyFoeAt > TEAM_FOCUS || !b.allies.length) return -1;
    if (this.host.coAllied(b.ai.player, foe) || this.host.playerOut?.(foe)) return -1;
    for (const u of this.host.world.units.values()) if (u.owner === foe && u.hp > 0) return foe;
    return -1;
  }

  /**
   * WAIT FOR THE ALLY THAT IS COMING — true while this wave is holding for it.
   *
   * An ally that answered our announcement with "im coming with you" (`Brain.escort`) set off
   * from ITS base when it heard it, which is a march behind ours; walking on into the target
   * is two attacks a minute apart, each met by the whole defence in turn. So once the party is
   * within `ESCORT_STAGE` of the objective it stops, and goes in when the ally's army is within
   * `ESCORT_NEAR` of ours — a hero of theirs, or a few soldiers, since an army is not the mean
   * of its units (the centroid of one standing at home and one here is a point nobody is on).
   *
   * Everything that ends the wait ends it for good (`escort` is cleared): the ally arriving;
   * `ESCORT_HOLD` running out, since an ally that is not there by then is not coming; the ally
   * leaving the game; the promise going stale before we reached the staging point
   * (`ESCORT_WAIT`); and CONTACT — anything that can hurt the party within `ESCORT_CONTACT` of
   * the captain (`escortContact`) means the fight has started, and a party standing still in it is a party being shot. The army
   * is STOPPED once, at the start of the hold (a unit already swinging is left to swing), and
   * the push watchdog is re-armed at the end, so the time spent waiting is not counted against
   * the march.
   */
  /** Is something that can hurt the party close enough to it that standing still is being shot —
   *  a known hostile soldier, or a building that carries a weapon (a tower), within
   *  `ESCORT_CONTACT`. A farm on the edge of the base it is waiting outside is not a fight. */
  private escortContact(b: Brain, at: { x: number; y: number }): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.owner === b.ai.player) continue;
      if (Math.hypot(u.x - at.x, u.y - at.y) > ESCORT_CONTACT) continue;
      if (u.building && !u.weapons.length) continue;
      if (b.ai.hostileTo(u) && b.ai.knows(u)) return true;
    }
    return false;
  }

  private awaitEscort(b: Brain, target: { x: number; y: number }): boolean {
    const e = b.escort;
    if (!e) return false;
    const done = (): false => {
      b.escort = null;
      b.push.gap = -1;
      b.push.since = b.clock;
      b.reissueIn = 0; // go in at once, not on the next re-issue clock
      return false;
    };
    if (!b.allies.includes(e.ally)) return done();
    const anchor = this.squadHero(b) ?? this.squadCentre(b);
    if (!anchor) return done();
    if (e.holdSince < 0) {
      if (b.clock - e.at > ESCORT_WAIT) return done();
      if (Math.hypot(anchor.x - target.x, anchor.y - target.y) > ESCORT_STAGE) return false; // still walking up
    }
    if (this.fighting(b) || this.escortContact(b, anchor)) return done();
    let soldiers = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== e.ally || u.hp <= 0 || u.building || u.isPeon) continue;
      if (Math.hypot(u.x - anchor.x, u.y - anchor.y) > ESCORT_NEAR) continue;
      if (u.isHero) return done();
      if (++soldiers >= ESCORT_BODIES) return done();
    }
    if (e.holdSince < 0) {
      e.holdSince = b.clock;
      for (const u of this.squadUnits(b)) {
        if (u.inCombat || u.swingLeft >= 0) continue;
        this.issue(b, { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false });
      }
    }
    if (b.clock - e.holdSince > ESCORT_HOLD) return done();
    return true;
  }

  /**
   * Where a named enemy player IS: their nearest building we can actually see, and their START
   * LOCATION when we cannot see any.
   *
   * The fallback is not a fog bypass and is the same exemption the rest of this AI already
   * states — a melee map hands every player the start locations, which is what start locations
   * ARE (`AiPlayer.knows`, `PlusHost.startLocations`). It is also the honest answer to being
   * told "im hitting blue" by somebody who can see blue and we cannot: a person walks to where
   * the map says blue lives.
   */
  private foeBase(b: Brain, foe: number): { x: number; y: number } | null {
    let best: SimUnit | null = null;
    let bestD = Infinity;
    const home = b.ai.home();
    for (const u of this.host.world.units.values()) {
      if (u.owner !== foe || u.hp <= 0 || !u.building) continue;
      if (!b.ai.knows(u)) continue;
      const d = Math.hypot(u.x - home.x, u.y - home.y);
      if (d < bestD) { bestD = d; best = u; }
    }
    if (best) return { x: best.x, y: best.y };
    const start = this.host.startLocations().find((s) => s.player === foe);
    return start ? { x: start.x, y: start.y } : null;
  }

  /** How many distinct enemy PLAYERS have units in one of our towns right now. */
  private attackers(b: Brain): number {
    const seen = new Set<number>();
    for (const u of this.host.world.units.values()) {
      if (u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (this.isInvader(b, u)) seen.add(u.owner);
    }
    return seen.size;
  }

  // --- answering -------------------------------------------------------------------------

  /**
   * "Follow me." Go and walk WITH that player's army, or say why not.
   *
   * The army is set "attacking" at the ally's own army (`followSpot`), and `attacking` re-aims it
   * every pass, so it walks where they walk and fights what they fight — the attack-move the
   * wave is under acquires on the way, as it does on any push. It ends on "stop following me",
   * on `FOLLOW_TIMEOUT` (renewed by saying it again), when the ally has no army we can see, and
   * whenever the wave stops attacking at all (called home to defend, beaten, gone to heal):
   * `followWave`.
   *
   * The declines are the rescue's (`busyLines`) less the two that do not apply to walking beside
   * somebody — a small army may come along, and a wave already out simply turns round — so the
   * only no is "my base is under attack" or "my army is dead". A computer already relieving one
   * ally is not handed to another one.
   */
  private answerFollow(b: Brain): void {
    if (b.followCall < 0 || b.clock < b.followAt) return;
    const from = b.followCall;
    b.followCall = -1;
    if (!b.allies.includes(from)) return;
    if (b.following === from) {
      b.followUntil = b.clock + FOLLOW_TIMEOUT; // asked again: the promise is renewed
      return;
    }
    if (b.helping >= 0) return void this.tell(b, RALLY_BUSY_LINES.helping);
    if (this.underAttack(b)) return void this.tell(b, BUSY_LINES.attacked);
    if (!this.squadFood(b) && !this.squadHero(b)) return void this.tell(b, BUSY_LINES.broken);
    const spot = this.followSpot(b, from);
    if (!spot) return;
    b.helpResume = b.mode === "attacking" && b.target
      ? { mode: b.mode, target: { ...b.target }, creeping: b.creeping }
      : null;
    b.following = from;
    b.followUntil = b.clock + FOLLOW_TIMEOUT;
    b.joining = -1;
    b.creeping = false;
    b.press = null;
    b.target = { id: 0, x: spot.x, y: spot.y };
    this.setMode(b, "attacking");
    this.tell(b, FOLLOW_LINES);
    this.commit(b, spot.x, spot.y);
  }

  /** Ends a follow — see `answerFollow` for when. */
  private followWave(b: Brain): void {
    if (b.following < 0) return;
    if (b.mode !== "attacking") return void this.dropFollow(b, false, false); // home, defending, or broken
    if (!b.allies.includes(b.following) || b.clock > b.followUntil || !this.followSpot(b, b.following)) {
      this.dropFollow(b, true, false);
    }
  }

  /** Stop following. `resume` puts the wave back on what it was doing when it was asked (as a
   *  rescue that ended does, `dropHelp`), else home; `say` answers a "stop following me". */
  private dropFollow(b: Brain, resume: boolean, say: boolean): void {
    b.following = -1;
    if (say) this.tell(b, UNFOLLOW_LINES);
    const back = b.helpResume;
    b.helpResume = null;
    if (!resume || b.mode !== "attacking") return;
    const still = back?.target && (!back.target.id || (this.host.world.units.get(back.target.id)?.hp ?? 0) > 0);
    if (!back || !still) return void this.endWave(b);
    b.target = back.target;
    b.creeping = back.creeping;
    this.setMode(b, back.mode);
  }

  /** Where the army being followed is: the ally's HERO nearest to us, because the hero is what a
   *  person walks the army about with and what "me" in "follow me" is; else the middle of their
   *  army. Only what this computer can see (`AiPlayer.knows` — shared vision makes that all of
   *  it, in a team game). Null when nothing of theirs is in sight. */
  private followSpot(b: Brain, ally: number): { x: number; y: number } | null {
    const from = this.squadHero(b) ?? b.ai.home();
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== ally || u.hp <= 0 || !u.isHero || isOffField(u) || !b.ai.knows(u)) continue;
      const d = Math.hypot(u.x - from.x, u.y - from.y);
      if (d < bestD) { bestD = d; best = u; }
    }
    return best ? { x: best.x, y: best.y } : this.allyArmy(b, ally);
  }

  /**
   * An ally asked for help. Go, or say why not.
   *
   * The DECLINE is as much of the feature as the relief wave is, and it is the honest half: an
   * ally who is told "im under attack too" knows nobody is coming and can play the fight
   * accordingly, where an ally who is told nothing waits for an army that never arrives. Every
   * reason is a state the army manager is already in, so none of this is a second opinion about
   * the position — `busyLines` reads the mode and nothing else.
   *
   * `HELP_ANSWER_GAP` is what stops a player spamming "help" from turning the army round three
   * times: a second call inside it is the same emergency, and the army is already walking.
   */
  private answerCall(b: Brain): void {
    if (b.called < 0) return;
    // Its TURN to answer. Parked rather than dropped, so a computer whose turn has not come yet
    // still answers — a beat later, which is the point (`HELP_ANSWER_STAGGER`).
    if (b.clock < b.answerAt) return;
    const from = b.called;
    b.called = -1;
    if (!b.allies.includes(from)) return;
    if (b.clock - b.answeredAt < HELP_ANSWER_GAP) return;
    b.answeredAt = b.clock;
    const spot = this.helpSpot(b, from);
    // No army of theirs we can see and no hall left standing is an ally there is nowhere to send
    // an army TO. Nothing is said either: "you have no base" is not help.
    if (!spot) return;
    const busy = this.busyLines(b);
    if (busy) return void this.tell(b, busy);
    // A rescue outranks a walk beside somebody: the follow ends where it is (its own memory of
    // what the wave was doing becomes the rescue's, below).
    if (b.following >= 0) b.following = -1;
    // What this wave was doing, so calling the rescue off puts it back rather than leaving it
    // standing in the middle of the map — see `helpWave`. Only a wave in the FIELD is worth
    // remembering; a computer that was massing at home simply goes back to massing.
    b.helpResume = b.mode === "attacking" && b.target
      ? { mode: b.mode, target: { ...b.target }, creeping: b.creeping }
      : null;
    b.helping = from;
    b.helpUntil = b.clock + HELP_TIMEOUT;
    b.helpSince = b.clock;
    b.helpDangerAt = b.clock;
    b.creeping = false;
    this.setMode(b, "attacking");
    // ON FOOT, or by SCROLL — the developer's rule: *"if the help is needed far away (more than
    // 2200 units) then the Computer+ AI must use a scroll of town portal to teleport there if
    // possible, otherwise it should walk there"*, and the army is gathered on the hero first *"to
    // ensure that every unit is affected by the teleport"*. That is exactly the recall that
    // brings the army home to defend (`recallPass`), aimed at somebody else's town — so it is the
    // same gather, the same distance (`RECALL_FAR`) and the same readiness rule, run by
    // `helpPortalPass` until the scroll lands.
    //
    // WHERE it is aimed is the half that was once wrong. Reported: *"they should decide at which
    // main hall building to teleport to of that player's, because the player asking for help
    // might require help at their expansion instead of their main town"*. The scroll resolves to
    // the friendly hall nearest the point it is aimed at (`SimWorld.nearestHall`), so the aim is
    // the hall the fight is actually at when one is (`hallUnderAttack`), and the help itself
    // otherwise — and the scroll is only spent when that landing is really THERE: it has to save
    // at least `RECALL_FAR` of walking (`portalLanding`), or the ten seconds of gather and
    // channel buy nothing a walk does not.
    const hero = this.squadHero(b);
    const hall = this.hallUnderAttack(b, from);
    const aim = hall ? { x: hall.x, y: hall.y } : spot;
    if (hero && !isOffField(hero) && hero.portalLeft <= 0 && b.items.portalReach(hero)) {
      const far = Math.hypot(hero.x - aim.x, hero.y - aim.y);
      const land = far > RECALL_FAR ? this.portalLanding(b, aim.x, aim.y) : null;
      if (land && Math.hypot(land.x - aim.x, land.y - aim.y) + RECALL_FAR <= far) {
        b.helpPortal = { heroId: hero.id, since: b.clock, readAt: -1, x: aim.x, y: aim.y };
        b.target = { id: 0, x: aim.x, y: aim.y };
        this.tell(b, PORTAL_LINES);
        return;
      }
    }
    b.target = { id: 0, x: spot.x, y: spot.y };
    this.tell(b, COMING_LINES);
    this.commit(b, spot.x, spot.y);
  }

  /**
   * THE RESCUE BY SCROLL, once `answerCall` has decided on it — the ally's twin of `recallPass`,
   * in the same three phases: GATHER on the hero (`recallGather`, aimed at the help), READ the
   * scroll when `recallReady` says the circle is full, and CHANNEL while the stragglers keep
   * walking in, since the scroll takes whoever is inside its `Area1` at the END of its wait.
   * True for as long as it owns the army, so neither `contactPass` nor `attacking` sends the
   * party walking off while it waits. When the scroll has landed, the wave is pointed at the
   * help from where it now stands, and `attacking` takes it from there.
   *
   * A scroll that could not be read after all (spent, sold, on cooldown, refused by the sim) is
   * the walk the rescue would have been anyway — the developer's "otherwise it should walk
   * there". A scroll ALREADY being read cannot be taken back, so a rescue called off mid-channel
   * simply lands and hands the army back.
   */
  private helpPortalPass(b: Brain): boolean {
    const p = b.helpPortal;
    if (!p) return false;
    const hero = this.host.world.units.get(p.heroId);
    if (!hero || hero.hp <= 0 || hero.owner !== b.ai.player) {
      b.helpPortal = null;
      return false;
    }
    if (p.readAt >= 0) {
      // READ: keep gathering for as long as the channel runs — even for a rescue called off in
      // the meantime, since the scroll lands regardless and the stragglers had better be on it.
      // A second of grace for the press to reach the sim, then a hero with no channel left has
      // landed.
      if (hero.portalLeft > 0 || b.clock - p.readAt < 1) {
        this.recallGather(b, hero, p, Infinity);
        return true;
      }
      return this.helpPortalDone(b);
    }
    // Called off while still GATHERING: nothing has been spent, and `dropHelp` has already put
    // the wave back on what it was doing.
    if (b.helping < 0) {
      b.helpPortal = null;
      return false;
    }
    const reach = b.items.portalReach(hero);
    if (!reach) return this.helpPortalDone(b); // no scroll to read after all — walk
    const { coming, total } = this.recallGather(b, hero, p, reach.area * RECALL_INNER, reach.wait);
    if (!this.recallReady(b, hero, p.since, coming, total)) return true;
    if (!b.items.portalTo(hero, p.x, p.y)) return this.helpPortalDone(b);
    p.readAt = b.clock;
    return true;
  }

  /** The scroll has landed, or was never read: point the rescue at the help from where the army
   *  now stands and hand it back to `attacking`. Always `false`, as `endRecall` is, so the rest
   *  of the army pass runs on this very pass. */
  private helpPortalDone(b: Brain): false {
    b.helpPortal = null;
    b.reissueIn = 0;
    const spot = b.helping >= 0 ? this.helpSpot(b, b.helping) : null;
    if (spot) {
      b.target = { id: 0, x: spot.x, y: spot.y };
      this.commit(b, spot.x, spot.y);
    }
    return false;
  }

  /**
   * Where a Scroll of Town Portal aimed at (x, y) would put us down: the finished TOWN HALL of
   * ours or an ally's nearest the point — `SimWorld.nearestHall`'s own rule (the sim is the
   * authority and refuses the press if it disagrees; this only asks whether it is worth making).
   */
  private portalLanding(b: Brain, x: number, y: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestDist = Infinity;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || !u.building || u.building.constructionLeft > 0) continue;
      if (u.owner !== b.ai.player && !b.allies.includes(u.owner)) continue;
      if (this.host.registry.get(u.typeId)?.buffType !== HALL_CATEGORY) continue;
      const d = Math.hypot(u.x - x, u.y - y);
      if (d < bestDist) { bestDist = d; best = u; }
    }
    return best;
  }

  /**
   * Why it cannot come, or null if it can. In the order a player would give them: my own base
   * first, then what is left of my army, then what I am in the middle of.
   *
   * CREEPING IS NOT A REASON. It used to be one ("can't, i'm creeping"), and the developer's
   * report is the whole argument against it: a camp waits, a teammate's base does not, and the
   * decline backfired on exactly the calls that mattered. A creeping party that is called drops
   * the camp and goes — `helpResume` remembers it, so the party comes back to the camp when the
   * rescue is over.
   *
   * NOR IS "NOT A WAVE". The bar used to be `attackFood` (14 on Normal, 16 on Insane) — the size
   * of an ATTACK — and it was measured with `squadFood`, which leaves out every soldier pulled
   * out of the line and every one drinking a potion. Reported: an orc with *"hero + 4 grunts + 2
   * headhunters"* said it had no army — twenty-one food, read in the middle of a creep camp where
   * half of it was stepping back or drinking. A rescue is not an attack: a party that can clear a
   * camp can stand beside an ally, so the bar is the CREEPING party's (`creepFood`, a hero and a
   * couple of soldiers, never above `attackFood`), and it counts everything alive in the squad —
   * the wounded come too. And a RETREAT is only "my army is dead" when it is running from a
   * PLAYER's army; a party walking home from a camp it gave up on is still an army.
   */
  private busyLines(b: Brain): readonly string[] | null {
    if (this.underAttack(b)) return BUSY_LINES.attacked;
    if (b.mode === "retreating" && b.retreatFrom === "player") return BUSY_LINES.broken;
    if (this.rescueFood(b) < Math.min(b.profile.attackFood, b.profile.creepFood)) {
      return b.mode === "retreating" ? BUSY_LINES.broken : BUSY_LINES.small;
    }
    if (b.mode === "attacking" && !b.creeping) return BUSY_LINES.fighting;
    return null;
  }

  /** The food a RESCUE can bring: everything alive in the squad, the wounded included — unlike
   *  `squadFood`, which prices the wave that sets off and so leaves them out. Illusions are still
   *  not an army. */
  private rescueFood(b: Brain): number {
    let food = 0;
    for (const u of this.squadUnits(b)) {
      if (u.hp <= 0 || isCopy(u)) continue;
      food += this.host.registry.get(u.typeId)?.foodUsed ?? 0;
    }
    return food;
  }

  /**
   * Where the relief wave goes: TO THE ALLY'S ARMY.
   *
   * Three answers, in that order, and the first two are both "where their units are" — because
   * that is what "help me" means. It used to be the FIGHT or, failing that, the ally's BASE, and
   * the fallback was wrong far more often than the first rung was right: `allyFight` needs
   * enemies of theirs that WE can see, which across a map usually means it answers null, and the
   * army then walked to a base the ally was not standing in. A teammate under pressure is with
   * their army; a person asked for help walks to the friendly units on the minimap, not to the
   * friendly buildings.
   *
   *  · **The fight**, when we can see one: the ally unit with the most enemies around it. This
   *    is still the best answer when it exists, because it is where the help is needed rather
   *    than merely where the ally is.
   *  · **Their army**, otherwise: the centre of mass of their fighting units. Where that is is
   *    not public, so it is asked of `AiPlayer.knows` — and in a melee team game the answer is
   *    usually yes without any cheating, because a force grants ALLIANCE_SHARED_VISION and this
   *    computer is already looking through its teammate's units.
   *  · **The base**, only when they have no army left to find. Public: a melee player is shown
   *    their teammates' start locations from the first frame. At this point the ally has nothing
   *    on the field, so their base is genuinely where they are.
   */
  private helpSpot(b: Brain, ally: number): { x: number; y: number } | null {
    return this.allyFight(b, ally) ?? this.allyArmy(b, ally) ?? this.allyBase(b, ally);
  }

  /**
   * Where the ally's ARMY is — the centre of mass of their fighting units that we can see.
   *
   * Workers and buildings are not in it: a teammate's peasants are their base, and their base is
   * the rung below this one. A centre of mass rather than the nearest of them, for the same
   * reason `squadCentre` is one — it is a question about a body of units, and picking any single
   * one of them aims the rescue at whichever soldier happened to wander furthest.
   */
  private allyArmy(b: Brain, ally: number): { x: number; y: number } | null {
    let n = 0, sx = 0, sy = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== ally || u.hp <= 0 || u.building || u.isPeon) continue;
      if (!b.ai.knows(u)) continue;
      sx += u.x; sy += u.y; n++;
    }
    return n ? { x: sx / n, y: sy / n } : null;
  }

  /**
   * WHICH of the ally's TOWN HALLS is actually being attacked — or null if none is.
   *
   * The one question the Scroll of Town Portal is asked (`answerCall`), and the reason it is
   * asked separately from `helpSpot`: the scroll's destination is a town hall, so it can only
   * ever answer "their base is under attack" — spending it on a field battle drops the army
   * somewhere near the fight at best and wastes the item at worst. Gated on our own eyes like
   * everything else here.
   *
   * It answers the HALL rather than a boolean because that is the thing the scroll needs: a
   * Town Portal lands at `nearestHall` **to the point it is aimed at**, so aiming it anywhere
   * but at the hall in trouble is choosing a hall by accident. A player with three bases has
   * three of these, and the one their teammate is asking about is the one with an army in it.
   *
   * The MOST beset one when several are, counted in bodies rather than picked by distance: a
   * raid that has reached two towns is one the ally is losing at the busier of them, and the
   * nearest-to-us reading would send the relief to whichever happened to be on our side of the
   * map. (`allyBase`, which is where the army WALKS when no scroll is spent, still prefers the
   * near one — a walk that arrives in two minutes is a different question from a portal that
   * arrives now.)
   */
  private hallUnderAttack(b: Brain, ally: number): SimUnit | null {
    let best: SimUnit | null = null;
    let bestN = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== ally || u.hp <= 0 || !u.building || u.building.constructionLeft > 0) continue;
      if (this.host.registry.get(u.typeId)?.buffType !== HALL_CATEGORY) continue;
      const n = this.fightSize(b, u);
      if (n > bestN) { bestN = n; best = u; }
    }
    return best;
  }

  /**
   * Is this ally still in trouble — the question a rescue is CALLED OFF by.
   *
   * Deliberately broader than `baseUnderAttack`: anything hostile we can see near any of their
   * units or halls counts, because the rescue was sent for a fight and a fight moves. It is the
   * same shape as `isInvader`, asked about somebody else's things.
   */
  private allyInDanger(b: Brain, ally: number): boolean {
    const theirs: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.owner !== ally || u.hp <= 0 || u.isPeon) continue;
      if (b.ai.knows(u)) theirs.push(u);
    }
    if (!theirs.length) return false;
    for (const f of this.host.world.units.values()) {
      if (f.hp <= 0 || f.building || f.isCreep) continue;
      if (f.owner < 0 || f.owner >= MELEE.MAX_PLAYERS) continue;
      if (!b.ai.hostileTo(f) || !b.ai.knows(f)) continue;
      for (const t of theirs) if (Math.hypot(f.x - t.x, f.y - t.y) <= TOWN_RADIUS) return true;
    }
    return false;
  }

  /**
   * The ally unit with the most enemies around it that we can see — "where the fight is".
   *
   * Enemy PLAYERS only. `hostileTo` is true of creeps as well, and it should be, but a creep
   * camp a teammate chose to walk into is not what "help" means in a team game — it is the same
   * distinction `isInvader` draws about our own towns, and reading them in would march the army
   * across the map to somebody's creeping party. `CLEARED_RADIUS` is what the rest of this file
   * already calls "this fight".
   */
  private allyFight(b: Brain, ally: number): { x: number; y: number } | null {
    const theirs: SimUnit[] = [];
    const foes: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon) continue;
      if (u.owner === ally) { if (b.ai.knows(u)) theirs.push(u); continue; }
      if (u.isCreep || u.owner < 0 || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (b.ai.hostileTo(u) && b.ai.knows(u)) foes.push(u);
    }
    if (!theirs.length || !foes.length) return null;
    let best: SimUnit | null = null;
    let bestN = 0;
    for (const t of theirs) {
      let n = 0;
      for (const f of foes) if (Math.hypot(f.x - t.x, f.y - t.y) <= CLEARED_RADIUS) n++;
      if (n > bestN) { bestN = n; best = t; }
    }
    return best ? { x: best.x, y: best.y } : null;
  }

  /**
   * The ally's town hall to go to: the one with a fight at it if we can see one, else the one
   * nearest us.
   *
   * "Town hall" is UnitData's own `buffType` category (UI\UnitEditorData.txt's pickFlags, the
   * same one `SimWorld.nearestHall` ranks a Town Portal's destination by), so a Great Hall, a
   * Necropolis and a Tree of Life all answer to it without a per-race list. No hall at all means
   * there is nowhere to send an army TO, and the caller says nothing: "you have no base" is not
   * help.
   */
  private allyBase(b: Brain, ally: number): { x: number; y: number } | null {
    const halls: SimUnit[] = [];
    for (const u of this.host.world.units.values()) {
      if (u.owner !== ally || u.hp <= 0 || !u.building || u.building.constructionLeft > 0) continue;
      if (this.host.registry.get(u.typeId)?.buffType === HALL_CATEGORY) halls.push(u);
    }
    if (!halls.length) return null;
    const under = halls.filter((h) => this.fightAt(b, h));
    const home = b.ai.home();
    let best: SimUnit | null = null;
    let bestD = Infinity;
    for (const h of under.length ? under : halls) {
      const d = Math.hypot(h.x - home.x, h.y - home.y);
      if (d < bestD) { bestD = d; best = h; }
    }
    return best ? { x: best.x, y: best.y } : null;
  }

  /** Is there a fight at this building that we can SEE? Same test `isInvader` makes about our
   *  own towns, asked about somebody else's and gated on our own eyes. */
  private fightAt(b: Brain, hall: SimUnit): boolean {
    return this.fightSize(b, hall) > 0;
  }

  /** …and HOW BIG it is — the same test counted rather than answered yes/no, which is what
   *  `hallUnderAttack` picks between two besieged towns with. */
  private fightSize(b: Brain, hall: SimUnit): number {
    let n = 0;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || u.isPeon || !b.ai.hostileTo(u)) continue;
      if (Math.hypot(u.x - hall.x, u.y - hall.y) > TOWN_RADIUS) continue;
      if (b.ai.knows(u)) n++;
    }
    return n;
  }

  /**
   * The relief wave, once it is out.
   *
   * THREE ends to it, and the middle one is the answer to "how does a rescue get called off":
   *
   *  · it ARRIVED and cleared the spot — `attacking` ends the wave the moment the group is
   *    standing on its objective with nothing hostile around it, exactly as it would at an enemy
   *    base, and this only has to notice that it happened;
   *  · the ally is OUT OF DANGER, whether or not this army had anything to do with it. A rescue
   *    used to be a one-way commitment: the wave walked to where the fight had been and stood
   *    there until the spot read clear or `HELP_TIMEOUT` ran out, and only then remembered it had
   *    a game of its own. `dropHelp` puts it back on what it was doing;
   *  · `HELP_TIMEOUT`: an ally whose base fell while we were walking is an ally we cannot help,
   *    and standing in the wreckage of it is how the second base is lost as well.
   */
  private helpWave(b: Brain): void {
    if (b.helping < 0) return;
    if (b.mode !== "attacking") return void this.dropHelp(b, false); // home, defending, or broken
    // THE RESCUE IS CALLED OFF when the ally is out of danger. Without this a relief wave was a
    // one-way commitment: it walked to where the fight had been, stood there until `attacking`
    // decided the spot was clear or `HELP_TIMEOUT` ran out, and only then remembered it had a
    // game of its own. Two clocks make it a decision rather than a twitch — `HELP_GRACE`, because
    // the danger is judged through OUR eyes and there is nothing to see for the first part of the
    // walk, and `HELP_CLEAR`, because a fight ebbs.
    if (this.allyInDanger(b, b.helping)) b.helpDangerAt = b.clock;
    const settled = b.clock - b.helpSince >= HELP_GRACE;
    if (settled && b.clock - b.helpDangerAt >= HELP_CLEAR) return void this.dropHelp(b, true);
    // …and the other end: an ally whose base fell while we were walking is an ally we cannot
    // help, and standing in the wreckage of it is how the second base is lost as well.
    if (b.clock <= b.helpUntil) return;
    this.dropHelp(b, true);
  }

  /**
   * Stop helping, and go back to what the wave was doing.
   *
   * `resume` is the difference between a rescue that ENDED and one that was interrupted by
   * something bigger: a wave pulled home to defend has already been given a new job by
   * `defendPass` and must not have an old objective pushed back onto it, so that path drops the
   * memory instead. Otherwise the wave picks up the target it was walking to when the call came
   * — a creep camp, an expansion, the enemy's base — which is what "returns to what it was
   * doing" actually means. A remembered target that has since died falls through to `endWave`,
   * i.e. home and re-decide, which is the honest answer when the plan has expired.
   */
  private dropHelp(b: Brain, resume: boolean): void {
    const back = b.helpResume;
    b.helping = -1;
    b.helpResume = null;
    if (!resume) return;
    const still = back?.target && (!back.target.id || (this.host.world.units.get(back.target.id)?.hp ?? 0) > 0);
    if (!back || !still) return void this.endWave(b);
    b.target = back.target;
    b.creeping = back.creeping;
    this.setMode(b, back.mode);
  }

  /** The numbers `hopeless` judges the position by. */
  private standing(b: Brain): Standing {
    let structures = 0;
    let workers = 0;
    let heroes = 0;
    // SOLDIERS, the bodies `armyFood` prices minus the heroes: standing, and in the queues. A
    // summon costs no food and is not counted, since it is gone in a minute either way.
    let armyUnits = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.ai.player || u.hp <= 0) continue;
      for (const job of u.building?.queue ?? []) {
        if (job.kind !== "unit") continue;
        const made = this.host.registry.get(job.unitId);
        if (made && !made.isHero && made.foodUsed > 0 && !made.classification.includes("peon")) armyUnits++;
      }
      if (u.building) {
        if (u.building.constructionLeft <= 0) structures++;
      } else if (u.isPeon) workers++;
      else if (u.isHero) {
        // A Mirror Image of our hero is not a hero we have — see `isCopy`.
        if (!isCopy(u)) heroes++;
      }
      else if (!isCopy(u) && (this.host.registry.get(u.typeId)?.foodUsed ?? 0) > 0) armyUnits++;
    }
    // A hero on an altar's clock is one we HAVE — it is coming back at full strength inside
    // the minute, which is a move from here (see `hopeless` clause 4) — but only if that clock
    // will actually run out: `revivalUnderway` refuses a revival whose altar has gone or which
    // is stuck at the head of the queue for FOOD, which for a player whose hall and farms have
    // been razed is for ever. Kept apart as well (`heroesReviving`), because the weighed
    // reading does not count a hero on the altar as a hero on the field.
    const fallen = this.host.world.fallenHeroesOf(b.ai.player);
    let heroesReviving = 0;
    for (const f of fallen) if (this.host.world.revivalUnderway(f)) heroesReviving++;
    heroes += heroesReviving;
    return {
      halls: b.ai.townCountDone(b.table.halls[0]),
      structures,
      workers,
      armyFood: this.armyFood(b),
      armyUnits,
      gold: b.ai.gold(),
      invaders: this.invaders(b),
      invaderHeroes: this.invaderHeroes(b),
      heroes,
      heroesReviving,
      // Heroes of ours lying dead. The roster is authoritative for "right now": a hero is
      // struck off it the instant it is actually revived (SimWorld.reviveFallenHero) and put
      // back on if the revival is cancelled (dropJob), so this never lags the field.
      heroesLost: fallen.length,
      // The same two lists `teamCollapsed` reads, through the same helper — so the weight and
      // the bar can never disagree about who is still playing. 0 on a 1v1 and a free-for-all.
      teamGone: goneCount(b.team, b.allies),
      ...this.duelStanding(b),
    };
  }

  /**
   * The one opponent of a 1v1 — -1 for a team game or a free-for-all. Off the LOBBY's seats
   * (`startLocations`, every playing seat), and settled once: who is in the match does not
   * change, and a 1v1 whose opponent has left is over anyway.
   */
  private duelFoe(b: Brain): number {
    if (b.duelFoe === undefined) {
      const me = b.ai.player;
      const others = [...new Set(this.host.startLocations().map((s) => s.player))].filter((p) => p !== me);
      b.duelFoe = others.length === 1 && !this.host.coAllied(me, others[0]) ? others[0] : -1;
    }
    return b.duelFoe;
  }

  /** Note each duellist's first hero the first pass one is on the field — the lowest sim id,
   *  which is the order heroes are hired in (`SimWorld.fallenHeroesOf`). */
  private noteFirstHeroes(b: Brain): void {
    const foe = this.duelFoe(b);
    if (foe < 0) return;
    for (const p of [b.ai.player, foe]) {
      if (b.firstHero.has(p)) continue;
      let first: SimUnit | null = null;
      for (const u of this.host.world.units.values()) {
        if (u.owner !== p || !u.isHero || u.hp <= 0 || isCopy(u)) continue;
        if (!first || u.id < first.id) first = u;
      }
      const fallen = this.host.world.fallenHeroesOf(p)[0];
      if (fallen && (!first || fallen.id < first.id)) b.firstHero.set(p, fallen.typeId);
      else if (first) b.firstHero.set(p, first.typeId);
    }
  }

  /** A hero TYPE's level for a player — on the field, or lying on the altar roster. 0 if the
   *  player has none of it. */
  private heroLevel(player: number, typeId: string): number {
    let level = 0;
    for (const u of this.host.world.units.values()) {
      if (u.owner === player && u.typeId === typeId && u.isHero && u.hp > 0 && !isCopy(u)) level = Math.max(level, u.level);
    }
    for (const f of this.host.world.fallenHeroesOf(player)) if (f.typeId === typeId) level = Math.max(level, f.level);
    return level;
  }

  /**
   * The two 1v1 terms of the weighed concession (plus/chatter.ts `DESPAIR.heroDeathsBehind` and
   * `firstHeroBehind`): how many more hero deaths we have had than the opponent, and how many
   * levels their first hero stands above ours. Both 0 outside a 1v1, and the level gap 0 until
   * both first heroes are known.
   *
   * Read off the whole board rather than through the fog, like `invaders`: it decides nothing
   * about how the game is PLAYED, only whether to stop playing it — and a 1v1 player knows
   * perfectly well how often their own hero has died and roughly how far the other one is
   * ahead, from every fight they lost.
   */
  private duelStanding(b: Brain): { heroDeathLead: number; firstHeroGap: number } {
    const foe = this.duelFoe(b);
    if (foe < 0) return { heroDeathLead: 0, firstHeroGap: 0 };
    const me = b.ai.player;
    const deaths = this.host.world.heroDeaths;
    const heroDeathLead = (deaths.get(me) ?? 0) - (deaths.get(foe) ?? 0);
    const mine = b.firstHero.get(me);
    const theirs = b.firstHero.get(foe);
    const firstHeroGap = mine && theirs ? this.heroLevel(foe, theirs) - this.heroLevel(me, mine) : 0;
    return { heroDeathLead, firstHeroGap };
  }
}

/**
 * The hero ORDER `pickHeroes` gives a seat — pure, so the rule that matters most on a strange map
 * can be pinned without a world: a Tavern hero is planned only when a Tavern ON THIS MAP sells it
 * (`tavernSells`), and otherwise the slot falls back on the race's ALTAR heroes. Asked by the
 * developer in as many words: *"if a map doesn't have a Tavern building at all then the
 * Computer+ AI just gets an altar second/third hero instead even if it was planning on going for
 * a tavern hero"*. `rand` is the seat's own stream (`AiPlayer.randomInt`), drawn in the same
 * order as before, so a seed still opens the same way.
 */
export function pickHeroOrder(
  table: PlusRaceTable,
  strategy: PlusStrategy,
  tavernSells: (heroId: string) => boolean,
  rand: (lo: number, hi: number) => number,
): { first: string; second: string; third: string; combo: HeroCombo; carry?: string } {
  const order = [...(strategy.heroes ?? table.heroes)];
  const first = order[0] ?? "";
  // The build's order is followed AS WRITTEN. There used to be a coin flip here swapping the
  // second and third for variety, and it was how an orc opened on the Tauren Chieftain and
  // followed him with a Blademaster (`taurens` lists the Blademaster third): "it doesn't follow
  // the build order/heroes order very strictly" (the developer). Variety is the combos' job —
  // a `second` with two names is rolled — and a build's own list is a ranking, not a pool.
  const rest = order.slice(1);
  // …the race's pinned second hero (`PlusRaceTable.secondHero` — the undead's Death Knight),
  // moved to the front of the rest whenever he did not open. The combos below say the same for
  // the undead; this keeps the rule for a data set whose combos name a hero it lacks.
  const pinned = table.secondHero;
  if (pinned && first !== pinned) {
    const at = rest.indexOf(pinned);
    if (at > 0) rest.unshift(...rest.splice(at, 1));
  }
  // A hero this seat can actually GET: its race's altar trains it (the edition's table keeps
  // only those — `tableForEdition`), or a Tavern on this map sells it.
  const gettable = (id: string): boolean =>
    !!id && (table.heroes.includes(id) || (TAVERN_HEROES.has(id) && tavernSells(id)));
  const combo: HeroCombo = { ...(table.combos?.[first] ?? table.combos?.["*"] ?? {}), ...(strategy.combo ?? {}) };
  const taken = new Set<string>([first]);
  const pickOne = (options: readonly string[]): string => {
    const open = options.filter((h) => gettable(h) && !taken.has(h));
    return open.length ? open[rand(1, open.length) - 1] : "";
  };
  const fallback = (): string => [...rest, ...table.heroes].find((h) => gettable(h) && !taken.has(h)) ?? "";
  const second = (combo.second?.length ? pickOne(combo.second) : "") || fallback();
  taken.add(second);
  let third = "";
  if (combo.third?.length) {
    const rolled = combo.third[rand(1, combo.third.length) - 1];
    // Within the rolled option, the first hero not already fielded; if the whole option is
    // taken or unsold, any other option before the race's own order.
    third = rolled.find((h) => gettable(h) && !taken.has(h))
      ?? combo.third.flat().find((h) => gettable(h) && !taken.has(h)) ?? "";
  }
  third ||= fallback();
  // The build's CARRY: its own (`PlusStrategy.carry`), else the second hero where the pairing
  // says the second is the one the build is played around (`HeroCombo.carry`), else the race's
  // (`PlusRaceTable.carry` — the human's Mountain King, whenever he is fielded).
  const carry = strategy.carry ?? (combo.carry && second ? second : undefined) ?? table.carry;
  return { first, second, third, combo, carry };
}
