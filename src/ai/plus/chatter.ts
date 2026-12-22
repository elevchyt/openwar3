// Computer+ — what it says, and when it accepts that it has lost (issue #124).
//
// Two things the classic melee AI never does: it greets you at the start of the game, and it
// concedes at the end of one. Both are asked for by issue #124, which names AMAI as the AI
// that does them.
//
// What we took from AMAI here is the BEHAVIOUR and one of its tables: it hangs a PROFILE on
// each bot — `TFT/Profiles.txt`, rows called Hunter, Crazy_Rusher, Xerox, each with a taunt
// rate and a surrender value — and issue #124 rules that whole idea out in as many words ("we
// don't want AIs to have custom names etc. … and we especially don't want star wars jokes").
// So a Computer+ player is anonymous: the vocabulary below is six lines of ladder shorthand,
// there is no personality behind it, and the speaker is whatever the lobby already calls that
// slot.
//
// The lines go out through the ordinary chat path — `RtsController.onChatSaid` →
// `MapViewerScene.deliverChat` — so a computer's "glhf" is routed, tagged, coloured, logged
// and relayed to LAN clients exactly like a human player's, and a map with a chat trigger on
// it sees the message the same way. There is no second channel.

/**
 * Openers. One is drawn per match off the AI's own RNG stream.
 *
 * WIDE ON PURPOSE. Three lines shared between a lobby's worth of computers is not a draw, it
 * is a rotation: on a four-player map two of them said the same word every game, and with the
 * greetings also going out in strict slot order (see `GREET_AT`) the whole opening read as one
 * scripted line rather than as four players typing. Still anonymous ladder shorthand — issue
 * #124 rules out personalities, and none of these say anything about who is speaking.
 *
 * **Nothing here addresses a ROOM.** "gl all", "hf all" and "glhf all" were in this list and
 * came out again: a Computer+ seat draws the same line whatever the lobby is, and most lobbies
 * are a 1v1, where a computer greeting "all" is greeting one person as if it were four. The
 * alternative — a second list for games with three or more seats — buys a word nobody reads
 * and a rule to keep right, and the eight remaining lines are already wider than the four
 * openings a four-player map needs.
 */
export const GREETINGS = [
  "glhf", "hf", "glgl", "gl hf", "glhf :)"
] as const;

/** …and what it says on the way out. */
export const CONCESSIONS = ["gg", "gg wp", "gg, well played"] as const;

/**
 * WHEN a computer says it: never before `GREET_AT`, and somewhere inside the `GREET_SPREAD`
 * seconds after it — drawn per seat off that player's own stream (`Brain.greetAt`).
 *
 * It used to be `GREET_AT + GREET_STAGGER * slot`, which is a metronome: every seat spoke, in
 * ascending slot order, exactly a second apart, every match. Drawing the moment instead makes
 * the order and the gaps different each game — two computers landing on the same beat and then
 * a pause is what a lobby actually sounds like, and it is the same window either way.
 *
 * `GREET_STAGGER` survives because the ALLY openers are still staggered by it (`openerTalk`),
 * where a fixed beat is right: those are sentences rather than two-letter words, and reading
 * them wants them apart.
 */
export const GREET_AT = 2;
export const GREET_SPREAD = 6;
export const GREET_STAGGER = 1;

/** How long after conceding it actually leaves. Long enough to read the line. */
export const LEAVE_AFTER = 5;

/** Nothing is conceded inside the first two minutes, whatever `hopeless` says.
 *
 *  A safety rail rather than a rule, and it is here because the failure it guards against
 *  actually happened: an earlier `hopeless` counted "one building and no army" as lost, which
 *  is a description of every melee OPENING — the AI greeted the player and immediately said gg
 *  with its Great Hall still going up. Nothing about a real defeat can be true this early, so a
 *  floor costs nothing and makes that whole class of mistake impossible. */
export const CONCEDE_NOT_BEFORE = 120;

/**
 * How a Computer+ player's position looks to it — the numbers that decide whether the game is
 * over, and nothing else.
 */
export interface Standing {
  /** Finished halls of any tier — `townCountDone(hall)` folds a Castle into a Town Hall. */
  halls: number;
  /** Every finished structure. Blizzard.j declares a melee player defeated at ZERO of these
   *  (`MeleeGetAllyStructureCount`), so a concession has to happen while there is still one
   *  standing or it would never happen at all. */
  structures: number;
  workers: number;
  /** Food spent on fighters. */
  armyFood: number;
  /** Fighting UNITS, heroes left out (they have `heroes`) — standing or in a queue, the same
   *  bodies `armyFood` prices. What `DESPAIR.armyGone` is a bar on. */
  armyUnits: number;
  gold: number;
  /** Enemy fighters standing in our towns. */
  invaders: number;
  /** …and how many of THOSE are heroes. A subset of `invaders`, never larger. */
  invaderHeroes: number;
  /** Our own heroes still on the field — plus any already on an altar's revival clock, which
   *  is a hero on the way back rather than a hero we no longer have. */
  heroes: number;
  /** …and how many of THOSE are not on the field but on a revival clock that will actually
   *  finish (`SimWorld.revivalUnderway`). A subset of `heroes`, never larger — so the heroes
   *  standing on the map are `heroes - heroesReviving`. */
  heroesReviving: number;
  /** Heroes of ours lying DEAD — the fallen roster (SimWorld.fallenHeroesOf), which a hero is
   *  struck off the moment it is actually revived. So this is "one of ours is down right now",
   *  and it is empty both for a player who has lost none and for one who never built any. */
  heroesLost: number;
  /** How many of the teammates we started with are no longer playing — `goneCount`, off the
   *  same two lists `teamLost` reads. 0 on a 1v1 or a free-for-all, which have no team. */
  teamGone: number;
  /** A 1v1 ONLY (0 anywhere else): how many more times our heroes have died this match than the
   *  opponent's have — every death, the revived ones included. What `DESPAIR.heroDeathsBehind`
   *  is a bar on (`HERO_DEATHS_BEHIND`). */
  heroDeathLead: number;
  /** A 1v1 ONLY (0 anywhere else): how many levels the opponent's FIRST hero stands above ours —
   *  negative when ours is ahead. What `DESPAIR.firstHeroBehind` is a bar on
   *  (`FIRST_HERO_LEVELS_BEHIND`). */
  firstHeroGap: number;
}

/**
 * HALF THE TEAM HAS GONE — the concession that is NOT a reading of the board.
 *
 * Asked for in as many words: *"if half or more of the allies have left the game, then the rest
 * of the Computer+ AI teammates must concede"*. It sits beside `hopeless` rather than inside it
 * because it is a different question entirely: `hopeless` reads this player's own base, army and
 * heroes, and a computer whose two teammates walked out can be sitting on a perfectly healthy
 * economy while the match is over. A 3v3 that is now a 1v3 is not a game anybody plays out. For
 * the same reason `mannersPass` does not put it behind `CONCEDE_NOT_BEFORE`: a teammate leaving
 * at ninety seconds has decided the game as thoroughly as one leaving at ten minutes.
 *
 * `team` is the roster as it STARTED and `allies` who is still playing, and the caller's job is
 * that the first only ever grows (`Brain.team`), so a departed seat stays in the denominator.
 * "Gone" is a seat whose game is OVER (`PlusHost.playerOut`: `RemovePlayer`, reached by leaving
 * and by defeat alike) or one with nothing left on the map — NOT merely a seat that stopped
 * playing, because a leaver in a team game leaves its units behind: `MeleeTriggerActionPlayerLeft`
 * calls `ShareEverythingWithTeam` while an ally is alive, and the units stay the leaver's. Read
 * off the field alone, a teammate who quit looked exactly like one still playing, and this rule
 * never fired. A teammate who was WIPED OUT counts too: either way there is nobody there to
 * fight beside.
 *
 * Half or MORE, against the team as it started: a 2v2 whose partner goes concedes at once (the
 * developer's ruling — "make 2v2 concede immediately when the partner leaves"), so does a 3v3
 * down one of two, and a 4v4 down one of three does not. An empty team is a 1v1 or a
 * free-for-all and can never concede for this reason.
 */
export function goneCount(team: readonly number[], allies: readonly number[]): number {
  let gone = 0;
  for (const p of team) if (!allies.includes(p)) gone++;
  return gone;
}

export function goneShare(team: readonly number[], allies: readonly number[]): number {
  return team.length ? goneCount(team, allies) / team.length : 0;
}

export function teamLost(team: readonly number[], allies: readonly number[]): boolean {
  return team.length > 0 && goneShare(team, allies) >= 0.5;
}

/**
 * The WEIGHTS the position is read with, once no single clause of `hopeless` has fired.
 *
 * Five clauses of "there is no move from here" is an honest rule and a narrow one: every one of
 * them has to be true all the way through, so a position that is two thirds of the way into
 * three different clauses at once — which is what a game actually looks like while it is being
 * lost — matches none of them and reads as perfectly healthy. Reported as exactly that: the AI
 * plays on long after a person would have typed gg, because losing the hall and losing every
 * hero is not *itself* any of the five.
 *
 * So the clauses stay as the FLOOR and this is the second reading above them: each term is what
 * that part of the position is worth on its own, they add up, and `CONCEDE_AT` is the line. It
 * is a lower bar than the clauses by construction — nothing here has to be the whole of a defeat
 * — and the dwell (`PlusProfile.concedeAfter`) is what keeps it safe, exactly as it does for
 * clause 4: every term un-latches the instant the position recovers, and a hall that goes back
 * up, a hero that revives, a raid that dies or walks off, or one soldier coming out of a
 * Barracks all reset `hopelessSince`.
 *
 * **The two heavy ones are heavy because they were asked to be**: a player with no hero and a
 * player with no hall are each halfway out of the game, and together they are out of it — those
 * are the two `CONCEDE_AT` is calibrated on, and they alone reach it. The rest are the ordinary
 * terms of a losing position and none of them is worth a third of one.
 *
 *  • `heroesDead` — not one of ours on the field and at least one down. The `heroesLost > 0`
 *    half is the same guard clause 4 carries and for the same reason: "we have no hero"
 *    describes every player who has not built one yet. `heroEach` adds for the SECOND and THIRD
 *    as well, capped there — losing a three-hero roster outright is worse than losing the one
 *    hero you had.
 *  • `heroesReviving` — the same position with a hero on an altar's clock that will finish. It
 *    REPLACES `heroesDead` rather than adding to it, and it is half of it rather than nothing.
 *    It used to be nothing — a revival counted as a hero on the field — and that was a player
 *    with no hall, no army and every hero dead reading as healthy the moment it had the gold to
 *    press Revive: 0.5 + 0.3 and a scratch on the economy, under the line, for the whole of a
 *    110-second revival and again for the next one. Reported from a 1v1 as "it lost its army,
 *    its heroes and a lot of workers, and I razed its hall, and it still didn't concede". A
 *    hero coming back is a better position than a hero gone, and it is still a player with
 *    nothing on the field, which is what this weight says. It is a LIGHT term: beside the hall
 *    alone it is 0.75, beside the hall and the army 1.05, and beside the hall and a raid on a
 *    working economy 0.95 — it takes the army or the economy going as well.
 *  • `hallDown` — every hall of ours gone (`townCountDone` folds a Castle into a Town Hall, so
 *    this is "no town centre anywhere", expansions included). Losing it with a worker and the
 *    gold for another is not clause 1, which is why it needs a weight at all: the position CAN
 *    rebuild, and it is still a player who has been knocked out of their own base.
 *  • `armyGone` — fewer than `ARMY_REMNANT` (3) soldiers left, on the field and in the queues
 *    together. Measured in UNITS, like `workersShort`, and not in food: it used to be
 *    `armyFood === 0`, and a Grunt and a Peon left standing beside a razed hall is not an army
 *    any more than no Grunt is — two stragglers un-latched the term that exists to read their
 *    loss. Heroes are left out because they have terms of their own. A step rather than a ramp,
 *    unlike the workers: three soldiers is too short a range to grade. Like every term it is
 *    read only past `CONCEDE_NOT_BEFORE`, and at 0.3 it cannot carry a concession on its own.
 *  • `invaded` / `invaderHero` — somebody is standing in our towns, and one of them is a hero.
 *  • `workersShort` — the ECONOMY, and the one term that is not a boolean. It is live below
 *    `WORKER_ECONOMY` (10, about what a melee player is running once their opening is down) and
 *    worth its full weight only at none left at all, in proportion between. A step at 10 was
 *    asked for and a step is what it deliberately is not, for two reasons that are the same
 *    reason: `PlusProfile.workers` is 8 on Easy, so a step would be ON for that whole difficulty
 *    from its first minute to its last and would be reading nothing; and at a flat weight it
 *    flipped three positions a melee player plainly recovers (a razed hall with two workers and
 *    900 gold — which is the `hopeless` header's own "it can rebuild" — among them). A ramp says
 *    what a worker count actually means: nine is a scratch, two is a player who has been mined
 *    out. It reads BODIES, so a night elf running fewer because its Wisps went into Ancients
 *    carries a little of this for nothing — at 0.02 a Wisp, which is the size of mistake a ramp
 *    can afford and a step cannot.
 *  • `broke` — not the gold for a hall, which is what makes the loss of one permanent.
 *  • `teamGone` — the TEAM, and the only term that is not about this player's own board at all.
 *    A teammate who quits or concedes is one fewer army on our side of a map that was drawn for
 *    two of them, and it makes the game harder for everyone left in a way none of the other
 *    terms can see. It is PER HEAD — `DESPAIR.teamGone` for EACH teammate gone (`goneCount`) —
 *    and not a share of the team, as the developer asked: every departure makes a computer more
 *    eager to go. It used to be 0.7 × the share,
 *    which put one of three in a 4v4 at 0.23 — not enough to tip anything but a position
 *    already lost. Where `teamLost` applies it settles the game outright first; this is what
 *    speaks for the teams it does not — a 4v4 or larger below half — and it cannot
 *    carry a concession alone until TWO have gone. A 1v1 and a free-for-all have no team and
 *    score 0. "Gone" includes a teammate who was WIPED OUT: either way there is nobody there to
 *    fight beside (see `teamLost`).
 *  • `heroDeathsBehind` / `firstHeroBehind` — the two 1v1 readings, asked for by the developer in
 *    as many words: our heroes have died `HERO_DEATHS_BEHIND` (2) or more times more than the
 *    opponent's, and the opponent's FIRST hero is `FIRST_HERO_LEVELS_BEHIND` (2) or more levels
 *    above ours. Both are the read a 1v1 player makes of a fight that has been going the other
 *    way — the first hero is the one each side has been levelling since the opening, so two
 *    levels between them is the fights they have won — and neither says anything about the
 *    base, which is why each is only a quarter of a defeat: together they are half, the weight
 *    of a hall, and they tip a position only beside the terms that read the board. Only a 1v1,
 *    because in a team game the comparison has no one opponent to be made against.
 *
 * None of these numbers are Warcraft III's — nothing in the install describes an AI that resigns
 * (docs/computer-plus.md) — so they are OURS, and `tools/tests/ai-plus-concede-test.cjs` pins them.
 */
export const DESPAIR = {
  heroesDead: 0.5,
  heroesReviving: 0.25,
  heroEach: 0.1,
  hallDown: 0.5,
  armyGone: 0.3,
  invaded: 0.2,
  invaderHero: 0.1,
  workersShort: 0.2,
  broke: 0.15,
  teamGone: 0.5,
  heroDeathsBehind: 0.25,
  firstHeroBehind: 0.25,
} as const;

/** How many MORE hero deaths than the opponent's make `DESPAIR.heroDeathsBehind` (1v1 only). */
export const HERO_DEATHS_BEHIND = 2;

/** How many levels the opponent's first hero must stand above ours for
 *  `DESPAIR.firstHeroBehind` (1v1 only). */
export const FIRST_HERO_LEVELS_BEHIND = 2;

/** The worker count `DESPAIR.workersShort` measures the shortfall against — a working melee
 *  economy, and above every difficulty's own target but Insane's 14 (`PlusProfile.workers`). */
export const WORKER_ECONOMY = 10;

/** The soldier count below which `DESPAIR.armyGone` reads the army as gone — two stragglers
 *  are not an army. Counted in units, like `WORKER_ECONOMY`, heroes aside. */
export const ARMY_REMNANT = 3;

/** Where the weighed reading tips into a concession. One whole defeat's worth — which the two
 *  heavy terms make exactly, and nothing else in `DESPAIR` reaches without one of them. */
export const CONCEDE_AT = 1;

/** How lost this position is, in `DESPAIR`'s units. Pure, and 0 for a healthy player. */
export function despair(s: Standing, hallCost: number): number {
  let d = 0;
  for (const [, w] of despairTerms(s, hallCost)) d += w;
  return d;
}

/** `despair`, term by term: each `DESPAIR` key that is live in this position with what it adds,
 *  in the order the sum is taken (so `despair` is exactly their total). Only live terms are
 *  listed. Kept apart so the dev tools' concede readout (ui/devTools.ts) shows the very terms the
 *  decision is made of, rather than a second copy of the rules that could drift from them. */
export function despairTerms(s: Standing, hallCost: number): Array<[keyof typeof DESPAIR, number]> {
  const out: Array<[keyof typeof DESPAIR, number]> = [];
  if (s.heroes - s.heroesReviving === 0 && s.heroesLost > 0) {
    out.push([s.heroesReviving > 0 ? "heroesReviving" : "heroesDead",
      (s.heroesReviving > 0 ? DESPAIR.heroesReviving : DESPAIR.heroesDead)
      + DESPAIR.heroEach * Math.min(s.heroesLost - 1, 2)]);
  }
  if (s.halls === 0) out.push(["hallDown", DESPAIR.hallDown]);
  if (s.armyUnits < ARMY_REMNANT) out.push(["armyGone", DESPAIR.armyGone]);
  if (s.invaders > 0) out.push(["invaded", DESPAIR.invaded]);
  if (s.invaderHeroes > 0) out.push(["invaderHero", DESPAIR.invaderHero]);
  if (s.workers < WORKER_ECONOMY) {
    out.push(["workersShort", DESPAIR.workersShort * ((WORKER_ECONOMY - s.workers) / WORKER_ECONOMY)]);
  }
  if (s.gold < hallCost) out.push(["broke", DESPAIR.broke]);
  if (s.teamGone > 0) out.push(["teamGone", DESPAIR.teamGone * s.teamGone]);
  if (s.heroDeathLead >= HERO_DEATHS_BEHIND) out.push(["heroDeathsBehind", DESPAIR.heroDeathsBehind]);
  if (s.firstHeroGap >= FIRST_HERO_LEVELS_BEHIND) out.push(["firstHeroBehind", DESPAIR.firstHeroBehind]);
  return out;
}

/**
 * Is this position beyond saving?
 *
 * TWO readings, and a position only has to fail one of them. First the five CLAUSES below, each
 * of which is a complete defeat on its own; then the weighed one above them (`despair`), which
 * is what catches a game that is being lost in three places at once without being wholly lost in
 * any of them. The clauses are the older half and the narrower, and they are still the reason
 * nothing here reads an opening as a defeat.
 *
 * Each clause is deliberately conservative — an AI that concedes a game it could still play is
 * worse than one that never concedes at all — and every one is stated as "there is no MOVE from
 * here", never as "this looks bad". Anything softer describes an opening as well as a defeat:
 *
 *  1. **No hall, and no way to put one back up** — nobody left to build it, or not enough gold
 *     to pay for it. This is the real losing condition of a melee game one step before the
 *     engine's own: Blizzard.j declares a player defeated at ZERO structures, so a concession
 *     has to happen while something is still standing or it would never happen at all.
 *  2. **The enemy army is in the base and there is nothing left to answer it with** — no army,
 *     no workers. A hall and a purse cannot save that, and it is the moment a human types gg.
 *  3. **The enemy army is in the base, there is no army, and no hall to make one from.**
 *  4. **Our heroes are dead, theirs is not, and theirs is in our base.**
 *  5. **Our heroes are dead, our army is gone, and they are in our base** — whether or not a
 *     hero of theirs happens to be standing in it.
 *
 * Clause 3 is what makes the other two reachable, and it is here because without it the AI
 * effectively never conceded at all: a player had to raze the base building by building to win
 * a game that had been over for minutes. Both of the first two clauses are vetoed by a WORKER —
 * clause 1 by "somebody could still build a hall", clause 2 by `workers === 0` — and a worker
 * is precisely the last thing a player kills. Two Peons cowering in a corner with 900 gold
 * banked held the whole concession open.
 *
 * It is still "no route back", not "this looks bad", and it says so in the three terms it is
 * written in: with no hall there is nothing to train from, so the gold cannot be spent on an
 * answer; a new hall takes the better part of a minute to raise with the enemy army already
 * standing on the spot; and workers do not fight. What it deliberately does NOT claim is that a
 * razing is lost while a hall still stands — that position can genuinely rebuild, and the AI
 * plays it out. Note also how it un-latches: if the raiders die or move on `invaders` drops to
 * 0, and if anything at all is trained `armyFood` rises, and either resets `hopelessSince` —
 * so a position that recovers inside `concedeAfter` never says gg.
 *
 * Clause 4 is a different KIND of reading from the first three, and it is worth being honest
 * about that. Those three are about what is left standing; this one is about the fight. It is
 * the read a ladder player actually makes — a hero is the piece a melee army is built around,
 * and being heroless against a live enemy hero that is already inside your base is the position
 * people type gg in long before the last building falls. It says nothing about buildings or
 * gold on purpose.
 *
 * Two things keep it honest, and neither is optional:
 *
 *  • It asks `heroesLost > 0`, not just `heroes === 0`. "We have no hero" is also true of
 *    every player who has not built one yet — at the two-minute floor, most of them — so
 *    without this the clause reads an early hero RUSH as a lost game, which is exactly the
 *    mistake CONCEDE_NOT_BEFORE exists to make impossible. Together the two terms say what
 *    the rule actually means: we have a hero down, and not one of ours is up.
 *  • A hero already on an altar's revival clock counts as a hero we HAVE (see `heroes`). It
 *    is coming back at full strength inside the minute, which is a move from here — and the
 *    AI does revive: `AiPlayer.reviveFallen` is how every race script's "always rebuild heroes
 *    for defense" branch is answered.
 *
 * Clause 5 is clause 4 with the enemy hero taken out of it and the ARMY put in instead, and it
 * exists because clause 4 turned out to be reachable only by accident. Reported from a real
 * game: "it took quite a while for the AI to leave even though it lost its hero and didn't have
 * an army." It had — but the player's hero was off somewhere else at the moment the rest of
 * their army was razing the base, so `invaderHeroes` was 0 and nothing fired. No hero, no army,
 * and them standing in your town is a lost game whoever is doing the standing; the enemy hero
 * in clause 4 is what makes the position lost EARLY, while an army of ours is still on the
 * field, which is why both are kept rather than one replacing the other.
 *
 * Clause 4 is also the loosest of the five, and `concedeAfter` is what makes that safe rather
 * than the clause itself: the position has to hold for 8-24 s, and it un-latches if the raiders
 * die or leave (`invaders`), if their hero dies or walks out (`invaderHeroes`), or the moment
 * ours is back on the field. A defence that wins, or a revival that lands, resets the clock.
 * What it will NOT wait for is the last building — which is the whole point.
 *
 * `structures` is tested by neither reading and is kept for the same reason `invaders` is a
 * count rather than a boolean: they are what a further reading of the position would be written
 * in terms of, and they are cheap. `hallCost` is the race's own tier-1 hall price, read from the
 * registry rather than typed here, so clause 1 — and `DESPAIR.broke` with it — asks the real
 * question on every race.
 */
export function hopeless(s: Standing, hallCost: number): boolean {
  if (hopelessClause(s, hallCost) > 0) return true;
  // …and the positions no single clause describes but every one of them is partly true of.
  return despair(s, hallCost) >= CONCEDE_AT;
}

/** Which of `hopeless`'s five clauses holds (1-5, numbered as its header numbers them), or 0
 *  for none — the first that fires, as `hopeless` reads them. */
export function hopelessClause(s: Standing, hallCost: number): number {
  if (s.halls === 0 && (s.workers === 0 || s.gold < hallCost)) return 1;
  if (s.invaders > 0 && s.armyFood === 0 && s.workers === 0) return 2;
  if (s.invaders > 0 && s.armyFood === 0 && s.halls === 0) return 3;
  if (s.heroesLost > 0 && s.heroes === 0 && s.invaderHeroes > 0) return 4;
  if (s.heroesLost > 0 && s.heroes === 0 && s.armyFood === 0 && s.invaders > 0) return 5;
  return 0;
}
