import { armorDamageReduction, damageMultiplier, gameNum, MELEE } from "../../../data/gameplayConstants";
import { AttackType, PrimaryAttribute } from "../../../data/enums";
import type { AbilityDef } from "../../../data/abilities";
import type { ItemDef } from "../../../data/items";
import type { ChatLine } from "../../../game/chat";
import { Mulberry32Stream } from "../../../sim/streams";
import { ITEM_REGEN_GROUP, type HeroKill, type SimItem, type SimUnit } from "../../../sim/world";
import {
  BANTER_CHANCE, BANTER_GAP, CANDY_ANSWER_GAP, CANDY_BUSY_LINES, CANDY_COMING_LINES, CANDY_RALLY_NO_LINES,
  CANDY_RALLY_YES_LINES, CANDY_TALK_GAP, DEATH_LINES, ENGAGE_TALK_GAP, GOOD_SPORT_CHANCE, GOOD_SPORT_LINES,
  SELF_BACK_LINES, TEAM_BACK_LINES, WARN_GAP, engageLines, followLines, heroCallName, killLines, namedHero,
  readCandyCall, type HeroName,
} from "../extreme-candy-war/chat";
import { PlusCaster, roleOf } from "../casting";
import { GREETINGS, GREET_AT, GREET_SPREAD } from "../chatter";
import type { PlusHost } from "../index";
import { MELEE_NEWBIE } from "../../ids";
import { plusProfile } from "../profile";
import {
  CAMP_DONE_LINES, CAMP_NO_LINES, CAMP_OFF_LINES, CAMP_YES_LINES, HIRE_LINES, MARKET_LINES, SIEGE_LINES, TOWER_DOWN_LINES,
  banterLines, campLines, strikeLines,
} from "./chat";
import { drinkOf, isClarity, isLumber, isSalve, kindsOf, pressOf, suits, teaches, worth, type Fit } from "./items";
import { FOUNTAIN_CODE, LANE_WIDTH, OBJECTIVE_HP, dist, enemySide, sideOf, type Pt, type Side } from "./map";
import { miniDotaProfile, type MiniDotaProfile } from "./profile";
import {
  CAMP_BACK, CAMP_MUSTER, CAMP_SECONDS, CAMP_SPREAD, GATHER_TIME, HUNT_GAP, HUNT_TIME, LOOT_TIME, STRIKE_CLOSE, STRIKE_GAP,
  STRIKE_GATHER, STRIKE_HELD, STRIKE_LOST, STRIKE_REACH, STRIKE_TIME, STRIKE_WINDOW, burstOnHero, campCost, placeOf, readCampCall,
  strikeDamage, type Blow, type Camp, type CampCreep, type Hunt, type Strike,
} from "./team";

// Computer+ on Mini Dota — a LANE player, for every version of the map (map.ts).
//
// The classic melee AI has nothing to offer this map (a scenario runs none of the melee library), so
// a computer seat on it stood in the hero picker for the whole match. Computer+ plays it the way
// extreme-candy-war/index.ts plays the other lane map: authority-side only, every decision leaving through the
// doors a person's hand goes through, and no cheats at any difficulty. What differs is the game.
// Extreme Candy War is won by standing beside a monster; this one is won by out-earning the other
// side off the same wave of creeps, and then by walking in behind your own. So:
//
//  1. PICK a hero (`pickPass`) — off the map's own picker window, or off the old copies' taverns.
//  2. STAND in the right place (`standPoint`): behind its own creeps at the reach of its weapon,
//     never in front of them, never under a tower that has nobody else to shoot.
//  3. LAST HIT AND DENY (`creepWork`). The bounty goes to whoever lands the killing blow
//     (`RewardKill`) and to nobody else, so a blow is timed to be that one; and an own creep about to
//     die under a quarter of its life is killed by us, so that the enemy is not paid for it.
//  4. FIGHT HEROES when it is worth it (`decide`) — a kill it can add up, a fight the numbers are on
//     its side of, or one an ally is already in — all on the same hero, spells included. Otherwise a
//     free swing at one in reach.
//  5. STAY ALIVE: step back from what turns on it, drink a salve or a clarity somewhere nobody can
//     touch it (`sipPass` — a hit ends either of them), go home when that is not enough.
//  6. SPEND on what suits ITS hero (items.ts): strength for a strength hero, and so on.
//  7. TAKE THE TOWERS with the creeps in front, then the main building.
//  8. PLAY AS A SIDE (team.ts): call one enemy hero and burst him together (`strikeFor`), leave a lane
//     that can spare it for a jungle camp the party can take (`huntPass`), and say so as it does.
//  9. USE THE JUNGLE'S SHOPS (`marketPass`): the lumber, the tomes and the mercenaries home does not sell.

export interface MiniDotaHost extends PlusHost {
  /** Every hero death so far, oldest first (SimWorld.heroKills). */
  heroKills(): readonly HeroKill[];
}

/** The hero-picker window of the Reforged copies, if the running map has one. The scene owns it,
 *  because the interpreter and its frames are the scene's (render/mapViewer.ts `miniDotaPort`). */
export interface MiniDotaPort {
  /** Is the picker taking picks now — and which heroes does it still offer? Null: no such window. */
  picker(): { open: boolean; heroes: ReadonlyArray<{ button: number; typeId: string }> } | null;
  /** Click that hero's button and then Accept, as this player. */
  pick(player: number, button: number): void;
}

type Mode = "lane" | "fight" | "sip" | "home" | "backoff" | "help" | "hunt" | "market";

interface Brain {
  player: number;
  side: Side;
  foe: Side;
  /** Its place among its side's computers: its own line in the lane, its turn at the picker. */
  index: number;
  profile: MiniDotaProfile;
  caster: PlusCaster;
  rng: () => number;
  /** The stream `rng` draws from, as STATE (sim/streams.ts) — what a saved game writes. */
  stream: Mulberry32Stream;
  clock: number;
  thinkIn: number;
  castIn: number;
  castPeriod: number;
  // --- the pick
  pickSeen: number;
  pickedAt: number;
  pickType: string;
  pickTried: Map<string, number>;
  // --- the hero
  heroId: number;
  dead: boolean;
  mode: Mode;
  modeAt: number;
  target: number;
  targetFrom: Pt | null;
  joined: boolean;
  harassUntil: number;
  harassNext: number;
  backoffUntil: number;
  helpAnchor: number;
  helpUntil: number;
  rallyUntil: number;
  /** Its life at the last look, and when it last went down: what "nobody is hitting me" is read off. */
  lastHp: number;
  hurtAt: number;
  /** How far out its reading of a creep's life is just now (`MiniDotaProfile.hitError`). */
  misread: number;
  misreadAt: number;
  stepAt: number;
  /** The creep whose killing blow it has taken on itself, and for how long that stands. */
  claim: number;
  claimUntil: number;
  // --- the purse
  errand: boolean;
  lastShopAt: number;
  goal: string;
  goalAt: number;
  buyTried: Map<string, number>;
  itemTried: Map<string, number>;
  orderKey: string;
  orderAt: number;
  minionAt: number;
  // --- the jungle
  /** When it last looked for a camp to take, and last set out for the shops out there. */
  huntAt: number;
  marketAt: number;
  hiredAt: number;
  /** What it is picking up off the ground. */
  lootId: number;
  /** The strike whose word it has acted on (`Strike.goAt`). */
  struck: number;
  // --- talk
  greeted: boolean;
  greetAt: number;
  spokeAt: number;
  engageSaidAt: number;
  engageSaidOn: number;
  banterAt: number;
  warnAt: number;
  siegeSaidAt: number;
  /** The building of theirs its side is at, so that it can say so when it falls. */
  objective: number;
  answeredAt: number;
  killSeq: number;
  heard: Array<{ from: number; text: string; at: number }>;
}

/** Everything alive on the map, taken ONCE per sim step and shared by every brain that thinks in it. */
interface Frame {
  heroes: SimUnit[];
  units: SimUnit[];
  buildings: SimUnit[];
  /** The jungle's creeps, and its shops. Neutral bodies have no seat (`owner` -1): what tells a creep
   *  from a shopkeeper is the sim's own `isCreep` and `neutralPassive`. */
  creeps: SimUnit[];
  markets: SimUnit[];
  /** Damage a second arriving on a unit, from everything that is swinging at it. */
  incoming: Map<number, number>;
  lanes: Map<Side, LaneView | null>;
}

/**
 * THE LANE, as one side sees it. Everything along it is measured as PROGRESS: how far from our own
 * main building towards theirs. The two mains are the two buildings with the most life, which is
 * what a main building is in every copy; the lane runs straight between them.
 */
interface LaneView {
  dir: number;
  y: number;
  len: number;
  mine: SimUnit;
  theirs: SimUnit;
  home: Pt;
  /** The front of our wave: the furthest of our creeps that has company. Null with no creeps out. */
  front: number | null;
  /** Our creeps, and theirs, in the lane. */
  creeps: SimUnit[];
  foes: SimUnit[];
  /** The next building of theirs that can be hurt, nearest to us first. */
  objective: SimUnit | null;
  /** Our outermost tower still standing, as progress. */
  post: number;
  towers: SimUnit[];
}

/** What one hero sees around itself this pass. */
interface Sense {
  foeHeroes: SimUnit[];
  foeUnits: SimUnit[];
  allyHeroes: SimUnit[];
  lane: LaneView;
}

/** How far a hero looks for heroes, and for creeps. */
const LOOK = 1400;
const NEAR = 1100;
/** A weapon of at least this range is a RANGED hero's, who stands behind the wave. */
const RANGED = 300;
/** Where a hero stands behind the front of its wave: a ranged one at this share of its range, a
 *  melee one at arm's length. */
const STAND_SHARE = 0.6;
const STAND_MIN = 150;
const STAND_MAX = 450;
const STAND_MELEE = 110;
/** Two heroes of a side keep this far apart across the lane, so one spell does not catch them all. */
const LANE_SLOT = 115;
/**
 * DENY an own creep under a quarter of its life — the developer's number. The map itself allows it
 * under half (`Trig_cannot_deny_*_Conditions`: `GetUnitLifePercent(…) >= 50.00` answers the attacker
 * with a "stop"), and an attack on a fresher one is a blow the enemy wave would have had to spend.
 */
const DENY_HP = 0.25;
/** …and only with one of theirs this close to the creep, who would otherwise have been paid for it. */
const DENY_RIVAL = 1300;
/** How far past its reach a hero steps to a creep worth a blow. */
const STEP_RANGED = 160;
const STEP_MELEE = 420;
/** A drink is started with nobody within these of the hero, and after this long without a scratch. */
const SIP_HERO = 1000;
const SIP_CREEP = 650;
const SIP_QUIET = 2;
/** …this far behind the front: out of everybody's reach, still close enough to learn from the wave
 *  (experience reaches 1200 — `MISC_GAME.HeroExpRange`). */
const SIP_BACK = 800;
/** How long an engagement stays on the team board after it was declared. */
const ENGAGE_HOLD = 8;
const ANSWER_STAGGER = 1.5;
/** Seconds before a refused purchase is tried again; between two shopping trips. */
const BUY_RETRY = 12;
const TRIP_GAP = 50;
/** How near home a shop has to be to be one of OURS to use: the base and its two flanks. */
const BASE_REACH = 3200;
/** The purse a goal may ask for past what is in it: what a couple of waves bring in while there is an
 *  empty slot, and a real saving once the bag is full and only something better is worth having. Ours. */
const SAVE_AHEAD = 350;
const SAVE_UP = 1800;
/** A hero with an empty slot waits this long for the thing it picked, then looks again. Ours. */
const WAIT_FOR = 40;
/** A purse this full buys the better thing rather than the better bargain. Ours. */
const RICH = 1200;
/** How many times what it replaces a new item has to be worth, for a full bag to sell the old one. Ours. */
const TRADE_UP = 1.4;
/** How many seconds of a tower's fire a hero must be able to shrug off before it stops waiting for
 *  its creeps to be shot first. Ours. */
const PUSH_TIME = 10;
/** An enemy hero this near is not walked away from to go shopping. Ours. */
const TURN_BACK = 550;
/** An item under this many points of fit is nothing to this hero (items.ts). */
const LEAST_WORTH = 5;
/** No trip to the jungle's shops, and no camp, before the lane has found its feet; a trip is over after
 *  this long, whatever it has got; and the gap between two. Ours. */
const JUNGLE_FROM = 150;
const MARKET_TIME = 60;
const MARKET_GAP = 45;
/** What a purse holds over a mercenary's price before a hero walks out for one, and between two. */
const HIRE_SPARE = 150;
const HIRE_GAP = 120;
/** The furthest camp a hero leaves the lane for. */
const CAMP_REACH = 4600;
/** What is worth of the swings of a fight's next seconds, when a kill is added up. */
const BURST_TIME = 3;

/** How long a computer leaves the first choice to the people on its side: the Reforged picker gives
 *  everybody 45 s and then picks at random for whoever has not. Ours. */
const PICK_PATIENCE = 12;
const EMPTY: ReadonlySet<string> = new Set();

const pct = (u: SimUnit): number => (u.maxHp > 0 ? u.hp / u.maxHp : 0);
const mana = (u: SimUnit): number => (u.maxMana > 0 ? u.mana / u.maxMana : 1);
const edge = (a: SimUnit, b: SimUnit): number => Math.max(0, dist(a, b) - a.radius - b.radius);
/** One of the jungle's own: hostile to everybody, and nobody's. */
const isJungle = (u: SimUnit): boolean => u.owner < 0 && u.isCreep;
const isRanged = (u: SimUnit): boolean => (u.weapon?.range ?? 0) >= RANGED;
const reachOf = (t: SimUnit): number => (t.weapon?.range ?? 0) + t.radius;

/** A unit's swings as damage a second, before anybody's armour. */
function swingPerSecond(u: SimUnit): number {
  const w = u.weapon;
  return w && w.cooldown > 0 ? (w.damage + (w.dice * (w.sides + 1)) / 2) / w.cooldown : 0;
}

/** What is left of `a`'s blow once `t` has taken it: the damage table and the armour, as the sim does. */
function hurts(a: SimUnit, t: SimUnit): number {
  return a.weapon ? damageMultiplier(a.weapon.attackType, t.armorType) * (1 - armorDamageReduction(t.armor + t.bonusArmor)) : 0;
}

/** A creep as the price of its camp is added up (team.ts). */
const asCreep = (u: SimUnit): CampCreep => ({
  level: u.level, hp: u.hp, dps: swingPerSecond(u), attack: u.weapon?.attackType ?? AttackType.Normal, armorType: u.armorType, armor: u.armor + u.bonusArmor,
  flying: u.flying && !u.webbed,
});

/** Life × damage a second, with a hero's spells priced as more of the second (CandyWarAi `strength`). */
const strength = (u: SimUnit): number => u.hp * (swingPerSecond(u) + (u.isHero ? 8 * u.level + 10 : 0) + 1);

/** Does this item take another of itself INTO it? The copies that do say so on the item and nowhere
 *  else: 1.4.3's and ref129's "Upgradable ••••", 5.33's "(1/4)", 0.49's "усил…" — the one place this
 *  AI reads a word, because the upgrade is the script's and leaves no mark in any table. */
const upgrades = (def: ItemDef): boolean => /upgrad|\(1\/\d\)|••|усил/i.test(`${def.name} ${def.description}`);

export class MiniDotaAi {
  private readonly brains: Brain[] = [];
  private port: MiniDotaPort | null = null;
  /** Enemy heroes an ally of a side has declared it is going in on. */
  private readonly engagements: Array<{ side: Side; from: number; targetId: number; until: number }> = [];
  private frame: Frame | null = null;
  // --- what a side is doing together (team.ts): one board for every computer on it. Their clocks run
  // in step, so a time on the board means the same to all of them.
  private readonly strikes: Strike[] = [];
  /** For each army, when its last strike and its last outing ended. */
  private readonly strikeEnded = new Map<number, number>();
  private readonly huntEnded = new Map<number, number>();
  private readonly camps: Camp[] = [];
  private readonly hunts: Hunt[] = [];
  /** Where to stand to buy at each of the jungle's shops, or null for one nobody can walk up to. */
  private readonly stands = new Map<number, Pt | null>();

  constructor(private readonly host: MiniDotaHost) {}

  get active(): boolean {
    return this.brains.length > 0;
  }

  /** Hand over the script's picker. Called before the seats are added, and again after a load. */
  attach(port: MiniDotaPort): void {
    this.port = port;
  }

  /** Seat one hero seat (map.ts `MINI_DOTA_SEATS`). */
  add(player: number, difficulty: number, seed: number): void {
    const side = sideOf(player);
    if (!side || this.brains.some((b) => b.player === player)) return;
    // Insane steers between a blow and the next: it steps out of a finished swing (SimWorld.cancelsBackswing).
    if (miniDotaProfile(difficulty).kites) this.host.world.cancelsBackswing.add(player);
    const stream = new Mulberry32Stream((seed ^ Math.imul(player + 5, 0x9e3779b1)) >>> 0);
    const rng = (): number => stream.next();
    const plus = plusProfile(difficulty);
    const kills = this.host.heroKills();
    this.brains.push({
      player, side, foe: enemySide(side), index: this.brains.filter((b) => b.side === side).length,
      profile: miniDotaProfile(difficulty), rng, stream,
      caster: new PlusCaster({
        world: this.host.world, player, def: (id) => this.host.abilities.get(id),
        hostile: (u) => this.spellFoe(player, u),
        allied: (u) => u.owner !== player && this.alliedSeat(player, u.owner),
        order: (cmd) => this.host.execute(player, cmd),
        refuses: (u, code, t) => this.spellRefuses(player, u, code, t),
      }, plus, rng),
      clock: 0, thinkIn: rng() * 0.5, castIn: rng() * plus.castPeriod, castPeriod: plus.castPeriod,
      pickSeen: -1, pickedAt: -1, pickType: "", pickTried: new Map(),
      heroId: 0, dead: false, mode: "lane", modeAt: 0, target: 0, targetFrom: null, joined: false,
      harassUntil: 0, harassNext: 0, backoffUntil: 0, helpAnchor: 0, helpUntil: 0, rallyUntil: 0,
      lastHp: 0, hurtAt: -Infinity, misread: 0, misreadAt: -Infinity, stepAt: 0, claim: 0, claimUntil: 0,
      errand: false, lastShopAt: -Infinity, goal: "", goalAt: -Infinity, buyTried: new Map(), itemTried: new Map(),
      orderKey: "", orderAt: -Infinity, minionAt: 0,
      huntAt: 0, marketAt: -Infinity, hiredAt: -Infinity, lootId: 0, struck: -1,
      greeted: false, greetAt: GREET_AT + rng() * GREET_SPREAD, spokeAt: -Infinity, engageSaidAt: -Infinity, engageSaidOn: 0,
      banterAt: -Infinity, warnAt: -Infinity, siegeSaidAt: -Infinity, objective: 0, answeredAt: -Infinity,
      killSeq: kills.length ? kills[kills.length - 1].seq : 0, heard: [],
    });
  }

  reset(): void {
    this.brains.length = 0;
    this.engagements.length = 0;
    this.strikes.length = 0;
    this.strikeEnded.clear();
    this.huntEnded.clear();
    this.camps.length = 0;
    this.hunts.length = 0;
    this.stands.clear();
    this.port = null;
  }

  tick(dt: number): void {
    this.frame = null;
    for (const b of this.brains) {
      b.clock += dt;
      if (!b.greeted && b.clock >= b.greetAt) {
        b.greeted = true;
        this.host.say(b.player, GREETINGS[Math.floor(b.rng() * GREETINGS.length)]);
      }
      b.thinkIn -= dt;
      b.castIn -= dt;
      if (b.thinkIn > 0) continue;
      b.thinkIn = b.profile.think;
      this.think(b);
    }
    const now = this.brains[0]?.clock ?? 0;
    for (let i = this.engagements.length - 1; i >= 0; i--) if (this.engagements[i].until < now) this.engagements.splice(i, 1);
  }

  /** A line was said and `recipients` heard it (CandyWarAi.heard): only a line addressed to this
   *  computer, from a player it is allied to. Parked, and read on its own next pass. */
  heard(line: ChatLine, recipients: readonly number[]): void {
    let turn = 0;
    for (const b of this.brains) {
      if (line.from === b.player || !recipients.includes(b.player) || !this.host.coAllied(b.player, line.from)) continue;
      b.heard.push({ from: line.from, text: line.text, at: b.clock + ANSWER_STAGGER * turn++ });
    }
  }

  // ==========================================================================================
  //  One pass of one brain
  // ==========================================================================================

  private think(b: Brain): void {
    const hero = this.heroOf(b);
    if (!hero) {
      if (!b.heroId) return void this.pickPass(b);
      // The map revives its dead by itself, at home, after a wait — nothing to press and no walk.
      if (!b.dead) {
        b.dead = true;
        b.target = 0;
        b.orderKey = "";
        this.mode(b, "lane");
        this.leaveHunt(b);
      }
      this.hearPass(b, null, null);
      this.killTalk(b);
      return;
    }
    if (b.dead) {
      b.dead = false;
      b.lastHp = hero.hp;
      b.orderKey = "";
      this.mode(b, "home"); // it stands at the fountain with a purse: spend it before leaving
    }
    if (hero.hp < b.lastHp - 1) b.hurtAt = b.clock;
    b.lastHp = hero.hp;
    this.learnPass(b, hero);
    const lane = this.laneOf(b.side);
    if (!lane) return;
    const s = this.sense(b, hero, lane);
    this.scoutCamps(b);
    this.hearPass(b, hero, s);
    this.killTalk(b);
    const next = lane.objective?.id ?? 0;
    if (b.objective && next !== b.objective && !this.host.world.units.get(b.objective)?.hp && s.allyHeroes.length > 1
      && b.clock - b.spokeAt > CANDY_TALK_GAP && b.rng() < 0.5) this.tell(b, TOWER_DOWN_LINES);
    b.objective = next;
    this.decide(b, hero, s);
    this.itemPass(b, hero, s);
    // The word of a strike is given: whatever the hand was waiting for, the spells go NOW.
    const strike = this.strikeOf(b);
    if (strike && b.clock >= strike.goAt && b.struck !== strike.goAt) {
      b.struck = strike.goAt;
      b.castIn = 0;
    }
    if (b.castIn <= 0) {
      b.castIn = b.castPeriod;
      b.caster.pass(b.clock, { holdsPortal: () => false, home: lane.home, holds: (u, code) => this.spellHeld(b, u, code) });
    }
    this.minionPass(b, hero, s);
    // A cast winding up or a channel held is not walked away from — unless the hero is leaving, when
    // walking is the point.
    const leaving = b.mode === "home" || b.mode === "backoff";
    if (hero.order === "cast" && !(leaving && hero.pendingCast?.fired)) return;
    if (this.shopPass(b, hero, s)) return;
    this.movePass(b, hero, s);
  }

  private mode(b: Brain, m: Mode): void {
    if (b.mode === m) return;
    b.mode = m;
    b.modeAt = b.clock;
    if (m !== "home") b.errand = false;
  }

  // --- who is where ------------------------------------------------------------------------

  private getFrame(): Frame {
    if (this.frame) return this.frame;
    const f: Frame = { heroes: [], units: [], buildings: [], incoming: new Map(), creeps: [], markets: [], lanes: new Map() };
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.vanished || u.hidden || u.owner >= MELEE.MAX_PLAYERS) continue;
      if (isJungle(u)) f.creeps.push(u);
      else if (u.owner < 0) {
        if (u.building && this.host.world.isShopUnit(u.id)) f.markets.push(u);
        continue;
      } else if (u.building) f.buildings.push(u);
      else if (u.isHero && !u.isIllusion) f.heroes.push(u);
      else f.units.push(u);
      if (u.order !== "attack" || !u.targetId || !u.weapon) continue;
      const t = this.host.world.units.get(u.targetId);
      if (t && edge(u, t) <= u.weapon.range + 40) f.incoming.set(t.id, (f.incoming.get(t.id) ?? 0) + swingPerSecond(u) * hurts(u, t));
    }
    this.frame = f;
    return f;
  }

  private alliedSeat(player: number, owner: number): boolean {
    return owner === player || (owner >= 0 && owner < MELEE.MAX_PLAYERS && this.host.coAllied(player, owner));
  }

  private hostileTo(player: number, u: SimUnit): boolean {
    if (isJungle(u)) return true;
    return u.owner >= 0 && u.owner < MELEE.MAX_PLAYERS && !u.neutralPassive && !this.alliedSeat(player, u.owner);
  }

  private sees(b: Brain, u: SimUnit): boolean {
    return !u.invisible && this.host.visible(b.player, u.x, u.y);
  }

  private brainOf(player: number): Brain | undefined {
    return this.brains.find((b) => b.player === player);
  }

  /** This seat's hero, alive. The map can hand a seat the same body back or a new one. */
  private heroOf(b: Brain): SimUnit | null {
    const known = b.heroId ? this.host.world.units.get(b.heroId) : undefined;
    if (known && known.owner === b.player && known.hp > 0 && !known.vanished && !known.hidden) return known;
    for (const u of this.getFrame().heroes) {
      if (u.owner !== b.player) continue;
      if (!b.heroId) {
        // Fresh out of the picker, beside its fountain with the map's starting gold: shop first.
        this.mode(b, "home");
        b.errand = true;
      }
      b.heroId = u.id;
      return u;
    }
    return null;
  }

  private codeOf(id: string): AbilityDef | undefined {
    return this.host.abilities.get(id);
  }

  /** See `LaneView`. Once a frame for each side; null until both mains stand (or once one is gone). */
  private laneOf(side: Side): LaneView | null {
    const f = this.getFrame();
    const have = f.lanes.get(side);
    if (have !== undefined) return have;
    const main = (army: number): SimUnit | null => {
      let best: SimUnit | null = null;
      for (const u of f.buildings) if (u.owner === army && (!best || u.maxHp > best.maxHp)) best = u;
      return best && best.maxHp >= OBJECTIVE_HP ? best : null;
    };
    const foe = enemySide(side);
    const mine = main(side.army);
    const theirs = main(foe.army);
    let v: LaneView | null = null;
    if (mine && theirs && mine.x !== theirs.x) {
      const dir = Math.sign(theirs.x - mine.x);
      const y = (mine.y + theirs.y) / 2;
      const at = (u: Pt): number => (u.x - mine.x) * dir;
      const inLane = (u: SimUnit): boolean => Math.abs(u.y - y) <= LANE_WIDTH;
      const creeps = f.units.filter((u) => u.owner === side.army && u.weapon && inLane(u));
      const foes = f.units.filter((u) => u.owner === foe.army && u.weapon && inLane(u) && !u.invulnerable);
      let front: number | null = null;
      let lone: number | null = null;
      for (const u of creeps) {
        const p = at(u);
        lone = Math.max(lone ?? -Infinity, p);
        if ((front === null || p > front) && creeps.some((o) => o !== u && dist(o, u) <= 450)) front = p;
      }
      const targets = f.buildings.filter((u) => u.owner === foe.army && !u.invulnerable && inLane(u) && u.maxHp >= OBJECTIVE_HP);
      targets.sort((p, q) => at(p) - at(q));
      const posts = f.buildings.filter((u) => u.owner === side.army && u.weapon && inLane(u) && u.maxHp >= OBJECTIVE_HP).map(at);
      const fountain = f.buildings.find((u) => u.owner === side.army
        && (this.host.registry.get(u.typeId)?.abilities ?? []).some((id) => this.codeOf(id)?.code === FOUNTAIN_CODE));
      v = {
        dir, y, len: at(theirs), mine, theirs, home: fountain ?? mine,
        front: front ?? lone, creeps, foes, objective: targets[0] ?? null, post: Math.max(0, ...posts),
        towers: f.buildings.filter((u) => u.owner === foe.army && u.weapon && u.weapon.range > 0),
      };
    }
    f.lanes.set(side, v);
    return v;
  }

  private progress(lane: LaneView, u: Pt): number {
    return (u.x - lane.mine.x) * lane.dir;
  }

  private at(lane: LaneView, progress: number, off = 0): Pt {
    return { x: lane.mine.x + lane.dir * progress, y: lane.y + off };
  }

  private sense(b: Brain, hero: SimUnit, lane: LaneView): Sense {
    const f = this.getFrame();
    const s: Sense = { foeHeroes: [], foeUnits: [], allyHeroes: [], lane };
    for (const u of f.heroes) {
      if (dist(hero, u) > LOOK) continue;
      if (this.alliedSeat(b.player, u.owner)) s.allyHeroes.push(u);
      else if (!u.invulnerable && this.hostileTo(b.player, u) && this.sees(b, u)) s.foeHeroes.push(u);
    }
    for (const u of f.units) {
      if (dist(hero, u) > NEAR || u.invulnerable || !this.hostileTo(b.player, u) || !this.sees(b, u)) continue;
      s.foeUnits.push(u);
    }
    // The camps beside the lane are not the lane: a creep of theirs only counts once it is on us.
    for (const u of f.creeps) if (u.targetId === hero.id && dist(hero, u) <= NEAR && this.sees(b, u)) s.foeUnits.push(u);
    return s;
  }

  // --- the pick ---------------------------------------------------------------------------

  /**
   * PICK A HERO, once, and after the people of its side have (or after `PICK_PATIENCE`).
   *
   * Two doors, one per generation of the map. The Reforged copies open a WINDOW (`HeroSelector`):
   * fifteen seconds of bans, then a button a hero and an Accept button, pressed here as the frame
   * events a mouse raises. The window hands over a hero EVERY time it is pressed, whoever already has
   * one, so a pick that has gone through is never repeated. The older copies put each player's picker
   * beside a row of taverns that stock the heroes: it walks to the tavern and buys one off the shelf.
   */
  private pickPass(b: Brain): void {
    if (b.pickedAt >= 0 && b.clock - b.pickedAt < 8) return; // on its way
    const window = this.port?.picker() ?? null;
    if (window && !window.open) return;
    const shelves = window ? [] : this.heroShelves(b);
    const offered = window ? window.heroes.map((h) => h.typeId) : shelves.map((s) => s.typeId);
    if (!offered.length) return;
    if (b.pickSeen < 0) b.pickSeen = b.clock + 1.5 + b.index * 1.7 + b.rng() * 1.5;
    if (b.clock < b.pickSeen) return;
    const waiting = this.host.startLocations().some((p) => b.side.seats.includes(p.player) && p.player !== b.player
      && !this.brainOf(p.player) && !this.host.playerOut?.(p.player) && !this.getFrame().heroes.some((u) => u.owner === p.player));
    if (waiting && b.clock - b.pickSeen < PICK_PATIENCE) return;
    if (!b.pickType || !offered.includes(b.pickType) || b.clock - (b.pickTried.get(b.pickType) ?? -Infinity) < 10) b.pickType = this.chooseHero(b, offered);
    if (!b.pickType) return;
    if (window) {
      const hero = window.heroes.find((h) => h.typeId === b.pickType);
      if (!hero) return;
      b.pickedAt = b.clock;
      b.pickTried.set(b.pickType, b.clock);
      this.port?.pick(b.player, hero.button);
      return;
    }
    const shelf = shelves.find((s) => s.typeId === b.pickType);
    if (!shelf) return;
    const picker = shelf.picker;
    if (!this.host.world.shopReaches(shelf.shop.id, picker.id)) {
      this.order(b, picker, `pick${shelf.shop.id}`, { c: "order", unitId: picker.id, order: { kind: "move", x: shelf.shop.x, y: shelf.shop.y, targetId: shelf.shop.id }, queued: false });
      return;
    }
    b.pickTried.set(b.pickType, b.clock);
    this.host.execute(b.player, { c: "shopbuyer", shopId: shelf.shop.id, unitId: picker.id });
    if (this.host.execute(b.player, { c: "train", buildingId: shelf.shop.id, unitId: b.pickType })) b.pickedAt = b.clock;
  }

  /** Heroes on the taverns' shelves that this seat's picker could walk to and buy. */
  private heroShelves(b: Brain): Array<{ shop: SimUnit; typeId: string; picker: SimUnit }> {
    const world = this.host.world;
    const pickers = [...this.getFrame().units].filter((u) => u.owner === b.player);
    if (!pickers.length) return [];
    const out: Array<{ shop: SimUnit; typeId: string; picker: SimUnit }> = [];
    for (const shop of world.units.values()) {
      if (shop.hp <= 0 || !shop.building || !world.isShopUnit(shop.id) || !world.canUseShop(shop.id, b.player)) continue;
      const picker = pickers.slice().sort((p, q) => dist(p, shop) - dist(q, shop))[0];
      if (dist(picker, shop) > 2000) continue;
      for (const id of world.stockedUnits(shop.id)) {
        if (world.shopStock(shop.id, id) > 0 && this.host.registry.get(id)?.isHero) out.push({ shop, typeId: id, picker });
      }
    }
    return out;
  }

  /** Nobody's hero twice; a side with somebody to stand in front and somebody to shoot from behind;
   *  and a hero whose spells the caster has cards for — a little, because the roll is the point. */
  private chooseHero(b: Brain, offered: readonly string[]): string {
    const taken = new Set<string>();
    let melee = 0;
    let shooters = 0;
    const attr = new Map<PrimaryAttribute, number>();
    const count = (typeId: string): void => {
      const d = this.host.registry.get(typeId);
      if (!d) return;
      if (d.attackRange >= RANGED) shooters++;
      else melee++;
      attr.set(d.primaryAttr, (attr.get(d.primaryAttr) ?? 0) + 1);
    };
    for (const u of this.getFrame().heroes) {
      taken.add(u.typeId);
      if (this.alliedSeat(b.player, u.owner)) count(u.typeId);
    }
    for (const o of this.brains) if (o !== b && o.pickType && !o.heroId) {
      taken.add(o.pickType);
      if (o.side === b.side) count(o.pickType);
    }
    let best = "";
    let top = -Infinity;
    for (const id of offered) {
      const d = this.host.registry.get(id);
      if (!d || taken.has(id) || b.clock - (b.pickTried.get(id) ?? -Infinity) < 10) continue;
      const ranged = d.attackRange >= RANGED;
      let v = b.rng() * 8;
      v -= (attr.get(d.primaryAttr) ?? 0) * 2;
      if (ranged) v += melee > shooters ? 3 : 0;
      else v += shooters >= melee ? 3 : 0;
      for (const a of d.heroAbilities) {
        const def = this.codeOf(a);
        const lvl = def?.levelData[0];
        if (def && lvl && def.target !== "passive" && roleOf(def, lvl)) v += 0.8;
      }
      if (v > top) { top = v; best = id; }
    }
    return best;
  }

  // --- learning ---------------------------------------------------------------------------

  /** Spend skill points: the ultimate as soon as it opens, then the spells that do something to
   *  somebody, then the passives, and the attribute bonus when there is nothing else. Easy takes
   *  them as they come. */
  private learnPass(b: Brain, hero: SimUnit): void {
    if (hero.skillPoints <= 0) return;
    const list = (this.host.registry.get(hero.typeId)?.heroAbilities ?? []).map((id) => {
      const def = this.codeOf(id);
      const lvl = def?.levelData[0];
      const role = def && lvl && def.target !== "passive" ? roleOf(def, lvl) : null;
      let v = 1;
      if (!def) v = -1;
      else if (def.code === "Aamk") v = 0;
      else if (def.reqLevel >= 5) v = 10;
      else if (role === "nuke" || role === "disable") v = 6;
      else if (role === "summon" || role === "heal") v = 5;
      else if (role) v = 3;
      else v = 4; // a passive: an aura, a crit
      if (b.profile.difficulty === MELEE_NEWBIE) v = def?.code === "Aamk" ? 0 : 1 + b.rng();
      return { id, v };
    }).sort((p, q) => q.v - p.v);
    for (const a of list) if (this.host.execute(b.player, { c: "learnskill", unitId: hero.id, abilityId: a.id })) return;
  }

  // --- deciding -----------------------------------------------------------------------------

  private decide(b: Brain, hero: SimUnit, s: Sense): void {
    const P = b.profile;
    const hp = pct(hero);
    const mp = mana(hero);
    const close = s.foeHeroes.filter((f) => dist(hero, f) <= 900);
    const ratio = this.ratioAt(hero, s);
    const home = dist(hero, s.lane.home) <= 800;

    if (b.mode === "home") {
      const fit = hp >= P.returnHp && (!P.retreatMana || mp >= 0.7 || hero.maxMana <= 0);
      // Out again once it is mended and has nothing left to buy — and in any case before it has stood
      // there for a minute.
      if (fit && (home || (close.length === 0 && !b.errand)) && (!this.canSpend(b, hero, s) || b.clock - b.modeAt > 45)) this.mode(b, "lane");
      else if (fit && b.clock - b.modeAt > 90) this.mode(b, "lane");
      else return;
    }

    // LEAVE — but a salve behind the wave is quicker than the walk, if there is one to drink and
    // nobody near enough to spoil it.
    const salve = this.drinkSlot(hero, "hp") >= 0;
    let flee = hp < P.retreatHp;
    if (P.readsFights && close.length && hp < 0.5 && ratio < 0.7) flee = true;
    if (flee && P.safeSip && hp >= 0.2 && (salve || this.sipping(hero)) && !s.foeHeroes.some((f) => dist(hero, f) <= SIP_HERO)) flee = false;
    if (!flee && P.retreatMana && hero.maxMana > 0 && mp < P.retreatMana && !close.length && hp < 0.75 && this.drinkSlot(hero, "mana") < 0 && !this.sipping(hero)) flee = true;
    if (flee) {
      if (close.length && b.clock - b.spokeAt > CANDY_TALK_GAP && b.rng() < 0.4) this.tell(b, SELF_BACK_LINES);
      this.mode(b, "home");
      b.target = 0;
      this.leaveHunt(b);
      return;
    }
    // A SHOPPING TRIP: the purse holds the next thing on the list and the lane can spare the hero. An
    // enemy across the wave does not hold it there (there always is one) — only one it would be
    // turning its back on.
    if (P.shopTrips && !close.some((f) => dist(hero, f) <= TURN_BACK) && b.mode !== "sip" && b.mode !== "help" && b.mode !== "market" && !this.huntOf(b) && !this.strikeOf(b) && b.clock - b.lastShopAt > TRIP_GAP && b.clock > b.rallyUntil && this.canSpend(b, hero, s)) {
      this.mode(b, "home");
      b.errand = true;
      b.target = 0;
      return;
    }

    // Outnumbered where it stands: say so, and step back.
    if (P.readsFights && close.length >= 3 && close.length >= s.allyHeroes.length + 2 && ratio < 0.7) {
      if (b.clock - b.warnAt > WARN_GAP) {
        b.warnAt = b.clock;
        this.tell(b, TEAM_BACK_LINES);
      }
      this.mode(b, "backoff");
      b.backoffUntil = b.clock + 3;
      b.target = 0;
      return;
    }
    if (b.mode === "backoff" && b.clock < b.backoffUntil) return;
    if (b.mode === "backoff") this.mode(b, "lane");
    if (b.mode === "help" && (b.clock > b.helpUntil || !this.host.world.units.get(b.helpAnchor))) this.mode(b, "lane");

    // A FIGHT that is worth it comes before a drink; everything else after it.
    const t = this.chooseTarget(b, hero, s);
    if (t) {
      if (t.id !== b.target) {
        b.target = t.id;
        b.targetFrom = { x: hero.x, y: hero.y };
        this.announceEngage(b, hero, t, s);
      }
      if (b.mode !== "help") this.mode(b, "fight");
      return;
    }
    b.target = 0;
    b.joined = false;
    if (b.mode === "fight") this.mode(b, "lane");

    // THE JUNGLE: the camp its side is taking, then the shops out there.
    if (b.mode !== "help" && this.huntPass(b, hero, s)) return;
    if (b.mode !== "help" && this.marketPass(b, hero, s)) return;

    // A DRINK (`sipPass`): while one is pouring, or when a bar is down and there is one in the bag.
    if (P.safeSip) {
      const hot = this.sipping(hero);
      // Between two waves, when the lane has nothing to pay it for standing there — unless it is worse
      // than that already.
      const quiet = !s.lane.foes.some((u) => dist(u, hero) <= 1300);
      const wants = (hp < P.sipHp && (quiet || hp < 0.45) && (salve || hot)) || (hero.maxMana > 0 && mp < P.sipMana && (quiet || mp < 0.15) && this.drinkSlot(hero, "mana") >= 0);
      const full = hp >= 0.9 && (hero.maxMana <= 0 || mp >= 0.75 || this.drinkSlot(hero, "mana") < 0);
      if (b.mode === "sip" && (full || (!hot && !wants))) this.mode(b, "lane");
      else if (b.mode === "lane" && (wants || (hot && hp < 0.75))) this.mode(b, "sip");
      if (b.mode === "sip") return;
    }

    // Creeps or a tower have turned on it: a step back, and they find somebody else.
    if (P.shedsAggro && b.mode === "lane" && this.underFire(hero, s) && b.clock - b.hurtAt < 1.2) {
      this.mode(b, "backoff");
      b.backoffUntil = b.clock + 0.9;
      return;
    }

    // HARASS: one free swing at a hero standing in reach, when nothing would answer it.
    if (P.harass && b.mode === "lane" && b.clock >= b.harassNext && hp >= 0.6 && ratio >= 0.85 && !this.towerCovers(s, hero, 0)) {
      const range = (hero.weapon?.range ?? 100) + (isRanged(hero) ? 60 : 140);
      const prey = s.foeHeroes.filter((f) => edge(hero, f) <= range && !this.towerCovers(s, f, 80)).sort((p, q) => pct(p) - pct(q))[0];
      if (prey && s.foeUnits.filter((u) => dist(hero, u) <= 500).length <= s.lane.creeps.filter((u) => dist(hero, u) <= 700).length + 1) {
        b.target = prey.id;
        b.targetFrom = { x: hero.x, y: hero.y };
        b.harassUntil = b.clock + 0.6 + (hero.weapon?.damagePoint ?? 0.4);
        b.harassNext = b.clock + (isRanged(hero) ? 3.5 : 6);
        this.mode(b, "fight");
      }
    }
  }

  /** WHO to fight: the current target while it is worth it, else the hero an ally is on, else the
   *  best of what is in front of it. One hero at a time, the whole side on the same one. */
  private chooseTarget(b: Brain, hero: SimUnit, s: Sense): SimUnit | null {
    const P = b.profile;
    const strike = this.strikeFor(b, hero, s);
    if (strike) {
      b.harassUntil = 0;
      return strike;
    }
    const cur = b.target ? s.foeHeroes.find((f) => f.id === b.target) : undefined;
    if (cur) {
      const chased = b.targetFrom ? dist(b.targetFrom, cur) : 0;
      if (b.harassUntil > b.clock) return cur; // a swing it started is finished
      if (b.harassUntil > 0) {
        b.harassUntil = 0;
        if (this.worthFighting(b, hero, cur, s)) return cur;
      } else if (chased <= P.chase && this.worthFighting(b, hero, cur, s)) return cur;
    }
    b.harassUntil = 0;
    if (P.focus) {
      const joined = this.allyEngagement(b, hero, s);
      if (joined && this.worthFighting(b, hero, joined, s)) {
        b.joined = true;
        return joined;
      }
    }
    const reach = P.readsFights ? 900 : 550;
    const cands = s.foeHeroes.filter((f) => dist(hero, f) <= reach && this.worthFighting(b, hero, f, s));
    if (!cands.length) return null;
    if (!P.readsFights) return cands.sort((p, q) => dist(hero, p) - dist(hero, q))[0];
    const score = (f: SimUnit): number => (1 - pct(f)) * 3 - dist(hero, f) / 900 + (this.killable(b, hero, f, s) ? 2 : 0)
      + (f.primaryAttr === PrimaryAttribute.Intelligence ? 0.4 : 0) - (this.towerCovers(s, f, 80) ? 1.5 : 0);
    return cands.sort((p, q) => score(q) - score(p))[0];
  }

  private worthFighting(b: Brain, hero: SimUnit, t: SimUnit, s: Sense): boolean {
    const P = b.profile;
    const hp = pct(hero);
    if (!P.readsFights) return hp >= 0.3;
    if (hp < P.retreatHp + 0.08) return false;
    const tp = pct(t);
    const r = this.ratioAt(t, s);
    const kill = tp <= P.killHp || this.killable(b, hero, t, s);
    // Under their tower with no creeps in front of it: only for a kill, and only with the life for it.
    if (P.towerSense && this.towerCovers(s, t, 60) && !this.tanked(s, t)) return kill && hp >= 0.6 && r >= 1.1 && dist(hero, t) <= 500;
    // A wave at the enemy's back counts against a fight in front of it.
    const wave = s.foeUnits.filter((u) => dist(u, t) <= 500).length - s.lane.creeps.filter((u) => dist(u, t) <= 600).length;
    const bar = 1.15 + Math.max(0, wave) * 0.07;
    return r >= bar || (kill && r >= 0.65) || (tp + 0.3 < hp && r >= 0.9);
  }

  /** CAN WE KILL IT NOW? Its life against what this hero's ready spells take off at the press
   *  (team.ts `burstOnHero`) with the mana to pay for them, and a few seconds of swings from it and
   *  from the allies already standing there. */
  private killable(b: Brain, hero: SimUnit, t: SimUnit, s: Sense): boolean {
    let sum = this.nukes(hero, t, 250) * 0.75; // heroes take three quarters of a spell
    for (const a of s.allyHeroes) {
      if (edge(a, t) > (a.weapon?.range ?? 100) + 250 || (a.id !== hero.id && pct(a) < 0.3)) continue;
      sum += swingPerSecond(a) * hurts(a, t) * BURST_TIME;
    }
    return sum >= t.hp * (b.profile.kites ? 0.95 : 1.15);
  }

  /** What this hero's ready spells take off `t` at the press, those it can pay for and is within
   *  `slack` of reaching him with. */
  private nukes(hero: SimUnit, t: SimUnit, slack: number): number {
    if (t.magicImmune) return 0;
    let pool = hero.mana;
    let sum = 0;
    const spells: Array<{ dmg: number; cost: number }> = [];
    for (const a of hero.abilities) {
      if (a.level < 1 || a.cooldownLeft > 0) continue;
      const def = this.codeOf(a.id);
      const lvl = def?.levelData[Math.min(a.level, def.levelData.length) - 1];
      if (!def || !lvl) continue;
      const dmg = burstOnHero(def.code, lvl);
      if (dmg > 0 && dist(hero, t) <= Math.max(lvl.castRange, 300) + slack) spells.push({ dmg, cost: lvl.cost });
    }
    for (const x of spells.sort((p, q) => q.dmg - p.dmg)) if (x.cost <= pool) { pool -= x.cost; sum += x.dmg; }
    return sum;
  }

  // --- together: a strike (team.ts) -----------------------------------------------------------

  /** The strike this computer is part of. */
  private strikeOf(b: Brain): Strike | undefined {
    return this.strikes.find((k) => k.army === b.side.army && k.members.includes(b.player));
  }

  private endStrike(k: Strike, now: number): void {
    this.strikes.splice(this.strikes.indexOf(k), 1);
    this.strikeEnded.set(k.army, now);
  }

  /**
   * THE HERO ITS SIDE IS BURSTING, if it is in on it — joined, or called here.
   *
   * What makes it more than everybody fighting the same hero is the CLOCK: each of them holds its
   * spells and closes in until `goAt`, and then they all land in the same second, before he can walk
   * off or drink. Called only when the sum comes out past his life (`Blow`): the spells every hero
   * near enough has ready and can pay for, and the swings of the seconds after them.
   */
  private strikeFor(b: Brain, hero: SimUnit, s: Sense): SimUnit | null {
    const P = b.profile;
    if (!P.strikes) return null;
    const on = this.strikes.find((k) => k.army === b.side.army);
    if (on) {
      const t = this.host.world.units.get(on.targetId);
      const seen = !!t && t.hp > 0 && !t.invulnerable && this.sees(b, t);
      if (seen) on.seenAt = b.clock;
      if (!t || t.hp <= 0 || b.clock > on.until || b.clock - on.seenAt > STRIKE_LOST
        || (b.clock > on.goAt + 2 && pct(t) > 0.35 && this.ratioAt(t, s) < 0.55) || (b.clock > on.goAt && this.slipped(b, on, t, s))) {
        this.endStrike(on, b.clock);
        return null;
      }
      if (!seen) return null;
      if (on.members.includes(b.player)) return t;
      if (!this.canStrike(b, hero, t)) return null;
      on.members.push(b.player);
      // One of them says it is coming; the rest just come.
      if (on.members.length === 2 && b.clock - b.spokeAt > 4) this.tell(b, followLines(this.heroName(t)));
      return t;
    }
    if (b.clock - (this.strikeEnded.get(b.side.army) ?? -Infinity) < STRIKE_GAP) return null;
    let best: SimUnit | null = null;
    let top = 0;
    for (const t of s.foeHeroes) {
      if (dist(hero, t) > STRIKE_REACH || !this.canStrike(b, hero, t)) continue;
      const blows = this.blowsOn(b, t);
      if (blows.length < 2) continue;
      const sum = strikeDamage(blows, STRIKE_WINDOW + (this.holders(b, t) ? STRIKE_HELD : 0)) / (t.hp * P.strikeMargin);
      const dived = this.towerCovers(s, t, 60) && !this.tanked(s, t);
      if (sum < (dived ? 1.5 : 1) || this.ratioAt(t, s) < (dived ? 1.1 : 0.75)) continue;
      if (sum > top) { top = sum; best = t; }
    }
    if (best) this.callStrike(b, best, b.player);
    return best;
  }

  /** Has he got out of it — out of everybody's reach, or under a tower that has nobody else to shoot? */
  private slipped(b: Brain, k: Strike, t: SimUnit, s: Sense): boolean {
    const on = this.getFrame().heroes.filter((u) => k.members.includes(u.owner));
    if (!on.some((u) => edge(u, t) <= (u.weapon?.range ?? 100) + 450)) return true;
    return this.towerCovers(s, t, 60) && !this.tanked(s, t) && strikeDamage(this.blowsOn(b, t), STRIKE_WINDOW) < t.hp * 1.5;
  }

  private callStrike(b: Brain, t: SimUnit, from: number): void {
    // Up to a moment for the furthest of them to come up, none when they stand on him already.
    const far = Math.max(0, ...this.strikers(b, t).map((a) => (dist(a, t) - STRIKE_CLOSE) / Math.max(150, a.speed)));
    const goAt = b.clock + Math.min(STRIKE_GATHER, 0.4 + far);
    this.strikes.push({ army: b.side.army, from, targetId: t.id, goAt, until: goAt + STRIKE_TIME, members: [b.player], seenAt: b.clock });
    if (from !== b.player) {
      if (b.clock - b.spokeAt > 4) this.tell(b, followLines(this.heroName(t)));
      return;
    }
    if (b.engageSaidOn === t.id && b.clock - b.engageSaidAt < ENGAGE_TALK_GAP) return;
    b.engageSaidOn = t.id;
    b.engageSaidAt = b.clock;
    this.tell(b, strikeLines(this.heroName(t)));
  }

  /** Is this computer one that could go in on him now? */
  private canStrike(b: Brain, hero: SimUnit, t: SimUnit): boolean {
    if (!b.profile.strikes || b.mode === "home" || b.mode === "backoff" || b.mode === "sip") return false;
    return pct(hero) >= b.profile.retreatHp + 0.08 && dist(hero, t) <= STRIKE_REACH && !hero.stunned;
  }

  /** The heroes of the side that are near enough and fit to: the computers, and the people. */
  private strikers(b: Brain, t: SimUnit): SimUnit[] {
    return this.getFrame().heroes.filter((u) => {
      if (!b.side.seats.includes(u.owner) || dist(u, t) > STRIKE_REACH) return false;
      const o = this.brainOf(u.owner);
      return o ? this.canStrike(o, u, t) : pct(u) >= 0.4;
    });
  }

  /** …and what each brings. A person's hero counts for half his swings and none of his spells: what he
   *  will do is his own affair. */
  private blowsOn(b: Brain, t: SimUnit): Blow[] {
    return this.strikers(b, t).map((u) => {
      const ours = !!this.brainOf(u.owner);
      return {
        nukes: ours ? this.nukes(u, t, 700) : 0,
        dps: swingPerSecond(u) * hurts(u, t) * (ours ? 1 : 0.5),
        walk: Math.max(0, edge(u, t) - (u.weapon?.range ?? 100)) / Math.max(150, u.speed),
      };
    });
  }

  /** Has one of them a spell ready that holds him in place? */
  private holders(b: Brain, t: SimUnit): boolean {
    return !t.magicImmune && this.strikers(b, t).some((u) => !!this.brainOf(u.owner) && u.abilities.some((a) => {
      const def = this.codeOf(a.id);
      const lvl = def?.levelData[Math.max(0, Math.min(a.level, def.levelData.length) - 1)];
      return a.level >= 1 && a.cooldownLeft <= 0 && !!def && !!lvl && def.target !== "passive" && lvl.cost <= u.mana && roleOf(def, lvl) === "disable";
    }));
  }

  private allyEngagement(b: Brain, hero: SimUnit, s: Sense): SimUnit | null {
    for (const a of s.allyHeroes) {
      if (a.id === hero.id) continue;
      const tid = a.order === "attack" ? a.targetId : a.pendingCast?.targetId;
      const t = tid ? s.foeHeroes.find((f) => f.id === tid) : undefined;
      if (t && dist(hero, t) <= 1100) return t;
    }
    for (const e of this.engagements) {
      if (e.side !== b.side || e.from === b.player || e.until < b.clock) continue;
      const t = s.foeHeroes.find((f) => f.id === e.targetId);
      if (t && dist(hero, t) <= 1300) return t;
    }
    return null;
  }

  private announceEngage(b: Brain, hero: SimUnit, t: SimUnit, s: Sense): void {
    if (b.harassUntil > b.clock || this.strikeOf(b)) return; // a strike has been said already
    this.engagements.push({ side: b.side, from: b.player, targetId: t.id, until: b.clock + ENGAGE_HOLD });
    const others = s.allyHeroes.some((a) => a.id !== hero.id);
    if (!others || (b.engageSaidOn === t.id && b.clock - b.engageSaidAt < ENGAGE_TALK_GAP) || b.clock - b.spokeAt < CANDY_TALK_GAP) return;
    b.engageSaidOn = t.id;
    b.engageSaidAt = b.clock;
    const name = this.heroName(t);
    this.tell(b, b.joined ? followLines(name) : engageLines(name));
  }

  /** Our side's strength over theirs round a point: √Σ(life × damage a second), heroes and the
   *  towers that have nobody but us to shoot (CandyWarAi.ratioAt). */
  private ratioAt(at: Pt, s: Sense): number {
    let mine = 0;
    let theirs = 0;
    for (const a of s.allyHeroes) if (dist(at, a) <= 900) mine += strength(a);
    for (const f of s.foeHeroes) if (dist(at, f) <= 900) theirs += strength(f);
    for (const t of s.lane.towers) if (dist(at, t) <= reachOf(t) + 100 && !this.tanked(s, t)) theirs += strength(t) * 0.6;
    return theirs > 0 ? Math.sqrt(mine / theirs) : Infinity;
  }

  private towerCovers(s: Sense, at: Pt, slack: number): boolean {
    return s.lane.towers.some((t) => dist(t, at) <= reachOf(t) + slack);
  }

  /** Has every tower that reaches this point two of our creeps in its own reach to shoot first? */
  private tanked(s: Sense, at: Pt): boolean {
    return s.lane.towers.every((t) => dist(t, at) > reachOf(t) + 80 || s.lane.creeps.filter((u) => dist(u, t) <= reachOf(t)).length >= 2);
  }

  /** Is a tower on it, or more of the wave than it should be standing in front of? */
  private underFire(hero: SimUnit, s: Sense): boolean {
    if (s.lane.towers.some((t) => t.targetId === hero.id && dist(t, hero) <= reachOf(t) + 60 && !this.walksOver(hero, s, t))) return true;
    return s.foeUnits.filter((u) => u.targetId === hero.id && edge(u, hero) <= (u.weapon?.range ?? 100) + 60).length >= (isRanged(hero) ? 2 : 3);
  }

  // --- moving -------------------------------------------------------------------------------

  private movePass(b: Brain, hero: SimUnit, s: Sense): void {
    const lane = s.lane;
    const t = b.target ? this.host.world.units.get(b.target) : undefined;
    switch (b.mode) {
      case "home":
        if (dist(hero, lane.home) > 350) this.move(b, hero, lane.home.x, lane.home.y);
        return;
      case "backoff": {
        const back = this.at(lane, Math.max(0, this.progress(lane, hero) - 450), this.slot(b));
        return void this.move(b, hero, back.x, back.y);
      }
      case "sip":
        return this.sipMove(b, hero, s);
      case "hunt":
        return this.huntMove(b, hero);
      case "market":
        return; // `shopPass` has the legs
      case "help": {
        if (t && t.hp > 0) return void this.fight(b, hero, t, s);
        const anchor = this.host.world.units.get(b.helpAnchor);
        if (anchor && dist(hero, anchor) > 400) return void this.attackMove(b, hero, anchor.x, anchor.y);
        return this.laneMove(b, hero, s);
      }
      case "fight":
        if (t && t.hp > 0) return void this.fight(b, hero, t, s);
        this.mode(b, "lane");
        return this.laneMove(b, hero, s);
      default:
        return this.laneMove(b, hero, s);
    }
  }

  /** Swing at a hero — and, for a ranged one that knows how, WALK between two shots: away from a
   *  melee hero that has reached it, after one that is leaving. The weapon is cooling down either way. */
  private fight(b: Brain, hero: SimUnit, t: SimUnit, s: Sense): void {
    if (hero.swingLeft >= 0) return; // the blow is on its way out
    const strike = this.strikeOf(b);
    if (strike && strike.targetId === t.id && b.clock < strike.goAt && edge(hero, t) > (hero.weapon?.range ?? 100)) {
      // Not before the rest of them: up to a distance he thinks nothing of, and then the wave again.
      if (dist(hero, t) > STRIKE_CLOSE) return void this.move(b, hero, t.x, t.y);
      return this.laneMove(b, hero, s);
    }
    if (b.profile.kites && isRanged(hero) && hero.cooldownLeft > 0.25) {
      const onUs = s.foeHeroes.find((f) => !isRanged(f) && edge(hero, f) <= 260 && (f.targetId === hero.id || f.id === t.id));
      if (onUs) {
        const d = dist(hero, onUs) || 1;
        // Away from him and towards our own side: never sideways into their wave.
        const x = hero.x + ((hero.x - onUs.x) / d) * 140 - s.lane.dir * 160;
        return void this.move(b, hero, x, hero.y + ((hero.y - onUs.y) / d) * 140);
      }
      if (edge(hero, t) > (hero.weapon?.range ?? 0) - 40) return void this.move(b, hero, t.x, t.y);
    }
    this.attack(b, hero, t);
  }

  /** Its own line across the lane. */
  private slot(b: Brain): number {
    return (b.index - 2) * LANE_SLOT * -1;
  }

  /**
   * WHERE IT STANDS. Behind the front of its own wave at the reach of its weapon — a ranged hero at
   * 60 % of it, so that everything the wave is fighting is in range and everything that fights the
   * wave has to pass it first; a melee one at arm's length. With no wave out it waits at its
   * outermost tower. Never within a tower of theirs that has only us to shoot.
   */
  private standPoint(b: Brain, hero: SimUnit, s: Sense): Pt {
    const lane = s.lane;
    const back = isRanged(hero) ? Math.min(STAND_MAX, Math.max(STAND_MIN, (hero.weapon?.range ?? 0) * STAND_SHARE)) : STAND_MELEE;
    let p: number;
    if (lane.front === null) {
      p = lane.post - 60;
      // Their wave is past the tower already: meet it where it is, not behind it.
      const lead = Math.min(...lane.foes.filter((u) => this.sees(b, u)).map((u) => this.progress(lane, u)), Infinity);
      if (lead < p) p = Math.max(0, lead - back);
    } else if (!b.profile.spacing) p = lane.front + 40; // Easy walks in among them
    else p = lane.front - back;
    if (b.profile.towerSense) {
      for (const t of lane.towers) {
        if (Math.abs(t.y - lane.y) > LANE_WIDTH || this.tanked(s, t) || this.walksOver(hero, s, t)) continue;
        p = Math.min(p, this.progress(lane, t) - reachOf(t) - 140);
      }
    }
    return this.at(lane, Math.max(0, p), this.slot(b));
  }

  /** The lane, with nobody to fight: a kill, a deny, the building the wave is at, the wave itself —
   *  or its place behind it. */
  private laneMove(b: Brain, hero: SimUnit, s: Sense): void {
    if (hero.swingLeft >= 0) return;
    const P = b.profile;
    if (!P.spacing) {
      // Easy: it walks with the wave and fights what it meets.
      const near = s.foeUnits.filter((u) => edge(hero, u) <= (hero.weapon?.range ?? 100) + 250).sort((p, q) => dist(hero, p) - dist(hero, q))[0];
      if (near) return void this.attack(b, hero, near);
      const obj = s.lane.objective;
      if (obj && edge(hero, obj) <= 900 && this.tanked(s, obj)) return void this.attack(b, hero, obj);
      const to = this.standPoint(b, hero, s);
      if (dist(hero, to) > 200) this.attackMove(b, hero, to.x, to.y);
      return;
    }
    if (this.creepWork(b, hero, s)) return;
    const to = this.standPoint(b, hero, s);
    const d = dist(hero, to);
    if (d > 1500) this.attackMove(b, hero, to.x, to.y);
    else if (d > 90) this.move(b, hero, to.x, to.y);
  }

  /**
   * THE WAVE. In order:
   *  - a LAST HIT: one of theirs whose life, by the time the blow lands, is no more than the blow.
   *    What lands on it meanwhile is everybody else's swings (`Frame.incoming`) over the walk, the
   *    cooldown, the wind-up and the flight of the missile; what the blow takes off is the weapon's
   *    own roll through the damage table and its armour, the very sums the sim will do.
   *  - a DENY: one of ours, under a quarter of its life, the same way — with a rival there to be
   *    denied, because a creep nobody is watching is worth more alive.
   *  - WAIT for one that is about to come into range of a blow, taking small steps so that the hero
   *    does not start a swing of its own and waste it.
   *  - the BUILDING at the front, while the creeps are taking its shots and nobody is guarding it.
   *  - otherwise a plain swing at the weakest of them, to move the wave along.
   */
  private creepWork(b: Brain, hero: SimUnit, s: Sense): boolean {
    const P = b.profile;
    const w = hero.weapon;
    if (!w) return false;
    if (b.clock - b.misreadAt > 1.5) {
      b.misreadAt = b.clock;
      b.misread = 1 + (b.rng() * 2 - 1) * P.hitError;
    }
    const lane = s.lane;
    const incoming = this.getFrame().incoming;
    const step = isRanged(hero) ? STEP_RANGED : STEP_MELEE;
    const line = lane.front === null ? Infinity : lane.front + (isRanged(hero) ? 80 : 280);
    const speed = Math.max(150, hero.speed);
    // The least the weapon can roll, for a hero that must not be wrong; the middle of it otherwise.
    const roll = w.damage + (P.hitError > 0 ? (w.dice * (w.sides + 1)) / 2 : w.dice);
    const reachable = (u: SimUnit): boolean => edge(hero, u) <= w.range + step && this.progress(lane, u) <= line
      && (!P.towerSense || !this.towerCovers(s, u, -w.range + 60) || this.tanked(s, u));
    const land = (u: SimUnit): { left: number; blow: number; rate: number } => {
      const gap = Math.max(0, edge(hero, u) - w.range);
      const wait = Math.max(gap / speed, hero.cooldownLeft) + w.damagePoint + (w.ranged && w.missileSpeed > 0 ? Math.min(edge(hero, u), w.range) / w.missileSpeed : 0);
      let rate = incoming.get(u.id) ?? 0;
      if (hero.order === "attack" && hero.targetId === u.id) rate = Math.max(0, rate - swingPerSecond(hero) * hurts(hero, u));
      return { left: u.hp - rate * wait, blow: roll * hurts(hero, u) * b.misread, rate };
    };
    const theirs = s.foeUnits.filter(reachable);
    // One of theirs is one hero's: two blows on the same dying creep are one wasted.
    const claimed = (u: SimUnit): boolean => this.brains.some((o) => o !== b && o.side.army === b.side.army && o.claim === u.id && o.claimUntil > b.clock);
    const claim = (u: SimUnit): void => { b.claim = u.id; b.claimUntil = b.clock + w.damagePoint + 0.8; };
    // How long it would hold its blow for a kill: no longer than the weapon would take to come round
    // again, since a swing spent now is the swing it will not have then.
    const wait = P.patience * w.cooldown;

    let kill: SimUnit | null = null;
    let best = -Infinity;
    let soon: SimUnit | null = null;
    for (const u of theirs) {
      if (claimed(u)) continue;
      const l = land(u);
      if (l.left <= l.blow) {
        if (l.left <= 0 && l.rate > 0) continue; // somebody else's by then
        const v = u.level * 10 - edge(hero, u) / 50;
        if (v > best) { best = v; kill = u; }
      } else if (wait > 0 && l.rate > 0 && l.left - l.rate * wait <= l.blow && (!soon || u.hp < soon.hp)) soon = u;
    }
    if (kill) return claim(kill), this.attack(b, hero, kill), true;

    const rival = (u: SimUnit): boolean => s.foeHeroes.some((f) => dist(f, u) <= DENY_RIVAL);
    if (P.deny) {
      for (const u of lane.creeps) {
        if (u.hp >= u.maxHp * DENY_HP || u.invulnerable || !reachable(u) || !rival(u) || claimed(u)) continue;
        const l = land(u);
        if (l.left > 0 && l.left <= l.blow) return claim(u), this.attack(b, hero, u, true), true;
      }
    }

    if (soon && (s.foeHeroes.length > 0 || P.hitError === 0)) {
      const to = this.standPoint(b, hero, s);
      // In place and waiting: a short step one way and back, which is how a person holds a swing.
      if (dist(hero, to) <= 160) {
        if (b.clock >= b.stepAt) {
          b.stepAt = b.clock + 0.45;
          const side = Math.floor(b.clock / 0.45) % 2 ? 55 : -55;
          this.move(b, hero, to.x - lane.dir * 20, to.y + side, true);
        }
      } else this.move(b, hero, to.x, to.y);
      return true;
    }

    if (this.siegeOn(b, hero, s)) return this.attack(b, hero, lane.objective!), true;
    const weakest = theirs.sort((p, q) => p.hp - q.hp)[0];
    if (weakest) return this.attack(b, hero, weakest), true;
    return false;
  }

  /** Is the next building theirs to take right now? Two creeps in front of it (or three heroes on a
   *  called push), and nobody of theirs around who would win the fight for it. */
  private siegeOn(b: Brain, hero: SimUnit, s: Sense): boolean {
    const t = s.lane.objective;
    if (!t || edge(hero, t) > 1300) return false;
    const armed = !!t.weapon && t.weapon.range > 0;
    const friends = s.allyHeroes.filter((a) => dist(a, t) <= 1200).length;
    const pushed = (b.clock <= b.rallyUntil ? friends >= 2 : friends >= 4) && pct(hero) >= 0.6;
    if ((armed || this.towerCovers(s, t, 0)) && !this.tanked(s, t) && !pushed && !this.walksOver(hero, s, t)) return false;
    if (s.foeHeroes.some((f) => dist(f, t) <= 900) && this.ratioAt(t, s) < 1) return false;
    if (b.clock - b.siegeSaidAt > 60 && friends >= 2 && b.clock - b.spokeAt > CANDY_TALK_GAP) {
      b.siegeSaidAt = b.clock;
      this.tell(b, SIEGE_LINES);
    }
    return true;
  }

  /**
   * WALK OVER IT: is this tower nothing to be afraid of any more? A tower's shot is the same all game
   * and a hero is not, so the side that has won the lane stops waiting for its creeps to be shot first
   * — nobody of theirs is there to punish it, and the hero standing under it has PUSH_TIME of its fire
   * in him with his retreat still to spare. Without this a side thirty kills ahead stood at the edge of
   * a tower's reach until the end of the match.
   */
  private walksOver(hero: SimUnit, s: Sense, at: Pt): boolean {
    if (s.foeHeroes.some((f) => dist(f, at) <= 1200)) return false;
    let fire = 0;
    for (const t of s.lane.towers) if (dist(t, at) <= reachOf(t) + 80) fire += swingPerSecond(t) * hurts(t, hero);
    for (const u of s.foeUnits) if (dist(u, hero) <= 500) fire += swingPerSecond(u) * hurts(u, hero) * 0.5;
    return hero.hp - fire * PUSH_TIME > hero.maxHp * 0.45;
  }

  // --- together: a camp of the jungle (team.ts) -----------------------------------------------

  private huntOf(b: Brain): Hunt | undefined {
    return this.hunts.find((h) => h.army === b.side.army && h.members.includes(b.player));
  }

  private leaveHunt(b: Brain): void {
    const h = this.huntOf(b);
    b.lootId = 0;
    if (!h) return;
    h.members = h.members.filter((p) => p !== b.player);
    if (!h.members.some((p) => this.brainOf(p))) this.endHunt(h, b.clock);
  }

  private endHunt(h: Hunt, now: number): void {
    const i = this.hunts.indexOf(h);
    if (i >= 0) this.hunts.splice(i, 1);
    this.huntEnded.set(h.army, now);
    for (const p of h.members) {
      const o = this.brainOf(p);
      if (!o) continue;
      o.lootId = 0;
      if (o.mode === "hunt") this.mode(o, "lane");
    }
  }

  /** The creeps whose post is in this camp, wherever they have been pulled to. */
  private campCreeps(c: Camp): SimUnit[] {
    return this.getFrame().creeps.filter((u) => Math.hypot(u.guardX - c.x, u.guardY - c.y) <= CAMP_SPREAD);
  }

  /**
   * THE CAMPS. Where they are and what stands in them is the map, which anybody who has played it
   * knows, so it is read once off the creeps' own posts. Whether one is standing NOW is not: that is
   * what somebody of the side has seen, and a camp seen empty is taken to be back after `CAMP_BACK`.
   */
  private scoutCamps(b: Brain): void {
    if (!b.profile.jungle) return;
    if (!this.camps.length) {
      const groups: SimUnit[][] = [];
      for (const u of this.getFrame().creeps) {
        if (!u.weapon) continue;
        const near = groups.find((g) => g.some((o) => Math.hypot(o.guardX - u.guardX, o.guardY - u.guardY) <= CAMP_SPREAD));
        if (near) near.push(u);
        else groups.push([u]);
      }
      for (const g of groups) {
        this.camps.push({
          x: g.reduce((n, u) => n + u.guardX, 0) / g.length, y: g.reduce((n, u) => n + u.guardY, 0) / g.length, emptyAt: {},
          roster: g.map((u) => ({ ...asCreep(u), hp: u.maxHp })),
        });
      }
    }
    for (const c of this.camps) {
      if (!this.host.visible(b.player, c.x, c.y)) continue;
      if (this.campCreeps(c).some((u) => this.sees(b, u))) delete c.emptyAt[b.side.army];
      else if (this.campStands(b.side.army, c, b.clock)) c.emptyAt[b.side.army] = b.clock;
    }
  }

  private campStands(army: number, c: Camp, now: number): boolean {
    return now - (c.emptyAt[army] ?? -Infinity) > CAMP_BACK;
  }

  /** What these heroes would pay for these creeps (team.ts `campCost`): their swings through the camp's
   *  armour, with the spells they have ready spread over the fight, and the camp's through theirs. */
  private price(party: readonly SimUnit[], creeps: readonly CampCreep[]): { seconds: number; toll: number } {
    const n = Math.max(1, creeps.length);
    const m = Math.max(1, party.length);
    const hunters = party.map((u) => ({
      hp: u.hp,
      dps: creeps.reduce((sum, c) => sum + swingPerSecond(u) * (u.weapon ? damageMultiplier(u.weapon.attackType, c.armorType) : 0) * (1 - armorDamageReduction(c.armor)), 0) / n
        + (this.brainOf(u.owner) ? (u.maxMana > 0 ? u.mana / 25 : 0) : 0),
    }));
    // A drake over the trees has only the archers' arrows to fear: it lasts as much longer as the share
    // of the party's blows that reach it is small, and for ever when none do.
    const all = hunters.reduce((sum, h) => sum + h.dps, 0);
    const air = hunters.reduce((sum, h, i) => sum + (this.hitsAir(party[i]) ? h.dps : 0), 0);
    return campCost(hunters, creeps.map((c) => ({
      hp: c.flying ? (air > 0 ? (c.hp * all) / air : Infinity) : c.hp,
      dps: party.reduce((sum, u) => sum + c.dps * damageMultiplier(c.attack, u.armorType) * (1 - armorDamageReduction(u.armor + u.bonusArmor)), 0) / m,
    })));
  }

  private hitsAir(u: SimUnit): boolean {
    return !!this.host.registry.get(u.typeId)?.weapons.some((w) => w.enabled && w.targets.includes("air"));
  }

  /** Could this computer leave the lane for a camp now? */
  private freeToHunt(o: Brain): SimUnit | null {
    if (!o.profile.jungle || o.mode !== "lane" || o.clock <= o.rallyUntil || this.huntOf(o) || this.strikeOf(o)) return null;
    const u = this.heroOf(o);
    if (!u || pct(u) < 0.7 || (u.maxMana > 0 && mana(u) < 0.35)) return null;
    return this.getFrame().heroes.some((f) => dist(f, u) <= LOOK && this.hostileTo(o.player, f) && this.sees(o, f)) ? null : u;
  }

  /** Can the lane spare anybody: is their wave nowhere near our towers, and no tower of theirs being
   *  taken that the heroes ought to be at? */
  private laneSpares(b: Brain, lane: LaneView): boolean {
    if (lane.front === null) return false;
    const deep = Math.min(...lane.foes.filter((u) => this.sees(b, u)).map((u) => this.progress(lane, u)), Infinity);
    if (deep < lane.post + 500 || lane.front < lane.len * 0.4) return false;
    const t = lane.objective;
    return !t || lane.creeps.filter((u) => dist(u, t) <= reachOf(t) + 150).length < 2;
  }

  /**
   * CALL AN OUTING: the smallest party that takes a standing camp in good time and with life to spare,
   * to the camp that pays best for the walk. `asked` is a person who named one (`where` is what he said
   * of it); he is in the party, and is taken at his word that the lane can wait.
   */
  private callHunt(b: Brain, lane: LaneView, asked: { player: number; where: readonly string[] } | null): Hunt | null {
    if (this.hunts.some((h) => h.army === b.side.army)) return null;
    const mates = this.getFrame().heroes.filter((u) => b.side.seats.includes(u.owner));
    const person = asked ? mates.find((u) => u.owner === asked.player) : undefined;
    if (asked && !person) return null;
    const free = this.brains.filter((o) => o.side.army === b.side.army).map((o) => this.freeToHunt(o)).filter((u): u is SimUnit => !!u);
    // Somebody stays with the wave while there is anybody to stay.
    const most = asked ? free.length : Math.min(free.length, mates.length >= 3 ? mates.length - 1 : mates.length);
    let best: { camp: number; party: SimUnit[] } | null = null;
    let top = 0;
    this.camps.forEach((c, i) => {
      if (!this.campStands(b.side.army, c, b.clock)) return;
      const place = placeOf(c, { y: lane.y, mid: (lane.mine.x + lane.theirs.x) / 2 });
      if (asked?.where.some((w) => !place.includes(w))) return;
      // Behind their towers is theirs, unless somebody wants it.
      if (!asked && this.progress(lane, c) > lane.len * 0.78) return;
      const near = free.filter((u) => dist(u, c) <= CAMP_REACH).sort((p, q) => dist(p, c) - dist(q, c));
      for (let n = person ? 1 : 2; n <= Math.min(most, near.length); n++) {
        const party = person ? [person, ...near.slice(0, n)] : near.slice(0, n);
        const cost = this.price(party, c.roster);
        if (cost.seconds > CAMP_SECONDS * (asked ? 1.4 : 1) || cost.toll > b.profile.campToll * (asked ? 1.3 : 1)) continue;
        // A kill pays by its level (`Trig_RewardKill_Actions`: four gold a level and eight of experience).
        const pay = c.roster.reduce((sum, x) => sum + x.level, 0) / n;
        const v = pay / (cost.seconds + dist(party[party.length - 1], c) / 150 + 15);
        if (v > top) { top = v; best = { camp: i, party }; }
        break;
      }
    });
    const pick = best as { camp: number; party: SimUnit[] } | null;
    if (!pick || !this.host.world.canWalkTo(pick.party[pick.party.length - 1].id, this.camps[pick.camp].x, this.camps[pick.camp].y)) return null;
    const h: Hunt = {
      army: b.side.army, camp: pick.camp, from: asked?.player ?? b.player, members: pick.party.map((u) => u.owner),
      phase: "gather", phaseAt: b.clock, focus: 0, firstAt: -1, seenAt: b.clock, answered: false,
    };
    this.hunts.push(h);
    return h;
  }

  /** The party's camp, a step further: gather out of its sight, go in together on one creep at a time,
   *  pick up what they dropped. True while this hero is out there. */
  private huntPass(b: Brain, hero: SimUnit, s: Sense): boolean {
    const P = b.profile;
    if (!P.jungle) return false;
    let h = this.huntOf(b);
    if (!h) {
      if (b.mode !== "lane" || b.clock < JUNGLE_FROM || b.clock < b.huntAt) return false;
      b.huntAt = b.clock + 4;
      if (b.clock - (this.huntEnded.get(b.side.army) ?? -Infinity) < HUNT_GAP) return false;
      if (!this.freeToHunt(b) || !this.laneSpares(b, s.lane)) return false;
      const called = this.callHunt(b, s.lane, null);
      if (!called) return false;
      this.tell(b, campLines(this.campPlace(called, s.lane)));
      h = this.huntOf(b);
      if (!h) return false; // the nearest two are others: they go
    }
    const camp = this.camps[h.camp];
    if (!camp) return this.endHunt(h, b.clock), false;
    if (h.from !== b.player && !h.answered && b.clock - h.phaseAt > 1.2) {
      h.answered = true;
      this.tell(b, CAMP_YES_LINES);
    }
    const party = h.members.map((p) => this.getFrame().heroes.find((u) => u.owner === p)).filter((u): u is SimUnit => !!u);
    const there = party.filter((u) => dist(u, camp) <= CAMP_MUSTER + 200);
    const seen = this.campCreeps(camp).filter((u) => this.sees(b, u) && !u.invulnerable);
    if (seen.length) h.seenAt = b.clock;
    const off = (): boolean => {
      this.tell(b, CAMP_OFF_LINES);
      this.endHunt(h!, b.clock);
      return false;
    };
    // Company: theirs have come for the party, and are more than it can take on with the camp at its back.
    if (s.foeHeroes.some((f) => dist(f, hero) <= 900) && this.ratioAt(hero, s) < 0.8) return off();

    if (h.phase === "gather") {
      if (there.length && h.firstAt < 0) h.firstAt = b.clock;
      // Somebody has been there before us.
      if (!this.campStands(h.army, camp, b.clock)) return this.endHunt(h, b.clock), false;
      const all = there.length === party.length && party.length >= 2;
      const late = h.firstAt >= 0 && b.clock - h.firstAt > 10;
      if (all || (late && there.length >= 2) || seen.some((u) => h!.members.includes(this.host.world.units.get(u.targetId ?? -1)?.owner ?? -1))) {
        const cost = this.price(there, seen.length ? seen.map(asCreep) : camp.roster);
        if (cost.toll > P.campToll * 1.35) return off();
        h.phase = "fight";
        h.phaseAt = b.clock;
        h.seenAt = b.clock;
      } else if (b.clock - h.phaseAt > GATHER_TIME + 15 || (h.firstAt >= 0 && b.clock - h.firstAt > GATHER_TIME)) return off();
    }
    if (h.phase === "fight") {
      const focus = seen.find((u) => u.id === h!.focus);
      if (!focus) {
        // The most bite for its life goes first, among those the party is standing at.
        const near = seen.slice().sort((p, q) => swingPerSecond(q) / q.hp - dist(hero, q) / 40000 - (swingPerSecond(p) / p.hp - dist(hero, p) / 40000))[0];
        h.focus = near?.id ?? 0;
      }
      if (!seen.length && b.clock - h.seenAt > 1.5 && there.some((u) => dist(u, camp) <= 600)) {
        camp.emptyAt[h.army] = b.clock;
        h.phase = "loot";
        h.phaseAt = b.clock;
        this.tell(b, CAMP_DONE_LINES);
      } else if (seen.length && b.clock - h.phaseAt > 2) {
        // Past its time it is only finished when there is next to nothing left to finish.
        const left = this.price(there, seen.map(asCreep));
        if (left.toll > 0.9 || (b.clock - h.phaseAt > HUNT_TIME && left.seconds > 12)) return off();
      } else if (b.clock - h.phaseAt > HUNT_TIME) return off();
    }
    if (h.phase === "loot" && (b.clock - h.phaseAt > LOOT_TIME || (b.clock - h.phaseAt > 1 && !this.lootOf(b, hero, h)))) {
      this.leaveHunt(b);
      this.mode(b, "lane");
      return false;
    }
    this.mode(b, "hunt");
    return true;
  }

  private campPlace(h: Hunt, lane: LaneView): string {
    return placeOf(this.camps[h.camp], { y: lane.y, mid: (lane.mine.x + lane.theirs.x) / 2 });
  }

  private huntMove(b: Brain, hero: SimUnit): void {
    const h = this.huntOf(b);
    const camp = h && this.camps[h.camp];
    if (!h || !camp) return;
    if (h.phase === "gather") {
      if (dist(hero, camp) > CAMP_MUSTER) this.move(b, hero, camp.x, camp.y);
      else if (hero.order !== "idle") this.order(b, hero, "hold", { c: "order", unitId: hero.id, order: { kind: "stop" }, queued: false });
      return;
    }
    if (h.phase === "loot") {
      const it = this.lootOf(b, hero, h);
      b.lootId = it?.id ?? 0;
      if (it && !(hero.order === "getitem" && hero.getItemId === it.id)) this.order(b, hero, `get${it.id}`, { c: "getitem", unitId: hero.id, itemId: it.id });
      return;
    }
    if (hero.swingLeft >= 0) return;
    let t = h.focus ? this.host.world.units.get(h.focus) : undefined;
    // The one they are all on is in the air, and this one cannot jump: the nearest of the rest.
    if (t && t.flying && !t.webbed && !this.hitsAir(hero)) {
      t = this.campCreeps(camp).filter((u) => (!u.flying || u.webbed) && this.sees(b, u)).sort((p, q) => dist(hero, p) - dist(hero, q))[0];
    }
    if (t && t.hp > 0 && this.sees(b, t)) {
      // A ranged hero a creep has reached steps back between its shots, like anywhere else.
      const on = b.profile.kites && isRanged(hero) && hero.cooldownLeft > 0.3 && pct(hero) < 0.6
        ? this.getFrame().creeps.find((u) => u.targetId === hero.id && !isRanged(u) && edge(hero, u) <= 200) : undefined;
      if (on) {
        const d = dist(hero, on) || 1;
        return void this.move(b, hero, hero.x + ((hero.x - on.x) / d) * 180, hero.y + ((hero.y - on.y) / d) * 180);
      }
      return void this.attack(b, hero, t);
    }
    this.attackMove(b, hero, camp.x, camp.y);
  }

  /** What is on the ground at the camp for THIS hero: a thing used on the spot, gear that suits it, or
   *  something to press — unless one of the others is after it, or would get more out of it. */
  private lootOf(b: Brain, hero: SimUnit, h: Hunt): SimItem | null {
    const camp = this.camps[h.camp];
    const code = (id: string): AbilityDef | undefined => this.codeOf(id);
    const value = (u: SimUnit, def: ItemDef): number => {
      if (def.powerup) return (suits(def, this.fit(u), code) ? worth(def, this.fit(u), code, EMPTY) : 0) + 1;
      if (!this.fits(u, def)) return 0;
      if (drinkOf(def, code) || pressOf(def, code)) return 6;
      const v = suits(def, this.fit(u), code) ? worth(def, this.fit(u), code, this.worn(u)) : 0;
      return v >= LEAST_WORTH ? v : 0;
    };
    const others = this.brains.filter((o) => o !== b && h.members.includes(o.player));
    let best: SimItem | null = null;
    let top = 0;
    for (const it of this.host.world.items.values()) {
      if (dist(it, camp) > 900 || others.some((o) => o.lootId === it.id)) continue;
      const def = this.host.items.get(it.itemId);
      if (!def) continue;
      const v = value(hero, def);
      if (v <= 0 || others.some((o) => { const u = this.heroOf(o); return !!u && dist(u, camp) <= 1200 && value(u, def) > v; })) continue;
      const score = v / (200 + dist(hero, it));
      if (score > top) { top = score; best = it; }
    }
    return best;
  }

  // --- the shops out in the jungle --------------------------------------------------------------

  /** The jungle's shops this seat can buy from: neutral, and with a place to stand at their counter. */
  private markets(b: Brain, hero: SimUnit): SimUnit[] {
    const P = b.profile;
    if (!P.market) return [];
    return this.getFrame().markets.filter((u) => this.host.world.canUseShop(u.id, b.player) && this.standAt(hero, u) !== null);
  }

  /** Where a hero stands to buy there, found once for each shop: the walkable ground inside its reach
   *  that is nearest the middle of the lane's side of it. */
  private standAt(hero: SimUnit, shop: SimUnit): Pt | null {
    const known = this.stands.get(shop.id);
    if (known !== undefined) return known;
    const world = this.host.world;
    const reach = world.shopReach(shop.id) - 60;
    const spots: Pt[] = [];
    for (const r of [shop.radius + 130, (shop.radius + 130 + reach) / 2, reach]) {
      for (let i = 0; i < 12; i++) spots.push({ x: shop.x + Math.cos((i * Math.PI) / 6) * r, y: shop.y + Math.sin((i * Math.PI) / 6) * r });
    }
    // Reach first: the nearest to the counter, and of those the one on the hero's own side.
    const found = spots.filter((p) => dist(p, shop) <= reach + 1)
      .sort((p, q) => dist(p, shop) * 2 + dist(p, hero) - dist(q, shop) * 2 - dist(q, hero))
      .find((p) => world.canWalkTo(hero.id, p.x, p.y)) ?? null;
    this.stands.set(shop.id, found);
    return found;
  }

  /** Somebody to fight beside it off a jungle shelf: the most body and bite for the money among what
   *  the purse covers with `spare` left over. Nothing that cannot swing, and nobody who came to dig. */
  private hireWanted(b: Brain, hero: SimUnit, spare: number): { shop: SimUnit; typeId: string } | null {
    if (b.profile.hires <= 0 || b.clock - b.hiredAt < HIRE_GAP) return null;
    const owned = this.getFrame().units.filter((u) => u.owner === b.player && u.weapon && !u.isSummon && !u.isIllusion).length;
    if (owned >= b.profile.hires) return null;
    const world = this.host.world;
    const purse = world.stashOf(b.player);
    let best: { shop: SimUnit; typeId: string } | null = null;
    let top = 0;
    for (const shop of this.markets(b, hero)) for (const id of world.shopWaresOf(shop.id).units) {
      const d = this.host.registry.get(id);
      if (!d || d.isHero || !this.ready(b, id) || world.shopStock(shop.id, id) <= 0) continue;
      if (d.goldCost + spare > purse.gold || d.lumberCost > purse.lumber || d.attackCooldown <= 0 || !d.speed) continue;
      if (d.abilities.some((a) => /^(Asd|Ahr|Aha|Adt)/.test(this.codeOf(a)?.code ?? a))) continue; // a bomb, a lumberjack
      const dps = (d.attackDamage + (d.attackDice * (d.attackSides + 1)) / 2) / d.attackCooldown;
      const v = Math.sqrt(d.hitPoints * dps) / (d.goldCost + d.lumberCost * 300 + 100);
      if (dps > 0 && v > top) { top = v; best = { shop, typeId: id }; }
    }
    return best;
  }

  /**
   * OUT TO THE JUNGLE'S SHOPS, for the thing on its list that home does not sell (lumber, first of all:
   * every big item asks for some, and the map pays one in four and a half minutes), or with a purse
   * that can spare a mercenary. Only from a lane that will not miss it, and never hurt. True while out.
   */
  private marketPass(b: Brain, hero: SimUnit, s: Sense): boolean {
    if (!b.profile.market) return false;
    const out = b.mode === "market";
    if (!out) {
      if (b.mode !== "lane" || b.clock < JUNGLE_FROM || b.clock - b.marketAt < MARKET_GAP || b.clock <= b.rallyUntil) return false;
      if (pct(hero) < 0.6 || s.foeHeroes.length || !this.laneSpares(b, s.lane)) return false;
      // One at a time out of three, two out of four or five: the wave is not left to itself.
      const mates = this.brains.filter((o) => o.side.army === b.side.army);
      const away = mates.filter((o) => o !== b && (o.mode === "market" || o.mode === "hunt" || o.mode === "home")).length;
      if (away >= Math.max(1, this.getFrame().heroes.filter((u) => b.side.seats.includes(u.owner)).length - 2)) return false;
    } else if (b.clock - b.modeAt > MARKET_TIME || pct(hero) < 0.45) {
      this.mode(b, "lane");
      return false;
    }
    const want = this.nextBuy(b, hero, s);
    const buys = !!want && this.counters(b, hero, s, want, "market").length > 0 && !this.counters(b, hero, s, want, "home").length;
    if (!buys && !this.hireWanted(b, hero, out ? 0 : HIRE_SPARE)) {
      if (out) this.mode(b, "lane");
      return false;
    }
    if (!out) {
      b.marketAt = b.clock;
      this.mode(b, "market");
      if (b.clock - b.spokeAt > CANDY_TALK_GAP) this.tell(b, MARKET_LINES);
    }
    return true;
  }

  // --- drinking -----------------------------------------------------------------------------

  /** Is a salve or a clarity pouring into it now? */
  private sipping(hero: SimUnit): boolean {
    return hero.buffs.some((f) => f.group?.startsWith(ITEM_REGEN_GROUP) && f.timeLeft > 0);
  }

  /** The bag slot of something that fills that bar, the slow drinks before the stones. */
  private drinkSlot(hero: SimUnit, bar: "hp" | "mana"): number {
    let found = -1;
    hero.inventory.forEach((it, slot) => {
      const def = it ? this.host.items.get(it.itemId) : undefined;
      const d = def ? drinkOf(def, (id) => this.codeOf(id)) : null;
      if (!it || !d || !d.slow || (def!.charges > 0 && it.charges <= 0)) return;
      if ((bar === "hp" ? d.hp : d.mana) > 0 && found < 0) found = slot;
    });
    return found;
  }

  /** Could anybody HIT this hero in the next seconds? A drink that is interrupted is a drink thrown
   *  away: the first blow takes the whole of what was left in it. */
  private safe(b: Brain, hero: SimUnit, s: Sense): boolean {
    if (b.clock - b.hurtAt < SIP_QUIET || this.towerCovers(s, hero, 100)) return false;
    if (s.foeHeroes.some((f) => dist(f, hero) <= Math.max(SIP_HERO, (f.weapon?.range ?? 0) + 450))) return false;
    return !s.foeUnits.some((u) => u.targetId === hero.id || dist(u, hero) <= Math.max(SIP_CREEP, (u.weapon?.range ?? 0) + 250));
  }

  /** Walk out of everybody's reach and stay there while it drinks: behind the front, further behind
   *  for every hero that follows, and home if one keeps coming. */
  private sipMove(b: Brain, hero: SimUnit, s: Sense): void {
    const lane = s.lane;
    const base = lane.front ?? lane.post;
    let p = base - SIP_BACK;
    for (const f of s.foeHeroes) p = Math.min(p, this.progress(lane, f) - Math.max(SIP_HERO, (f.weapon?.range ?? 0) + 450) - 100);
    for (const u of s.foeUnits) p = Math.min(p, this.progress(lane, u) - SIP_CREEP - 80);
    const to = this.at(lane, p, this.slot(b));
    if (p <= 0) return void this.move(b, hero, lane.home.x, lane.home.y);
    if (dist(hero, to) > 130) this.move(b, hero, to.x, to.y);
  }

  // --- what it carries ------------------------------------------------------------------------

  /** Press the belt: the slow drinks only where nothing can spoil them, the stones in trouble, and
   *  the weapons on the hero it is fighting. Once a press, one a pass. */
  private itemPass(b: Brain, hero: SimUnit, s: Sense): void {
    const P = b.profile;
    if (hero.order === "cast") return;
    const hp = pct(hero);
    const mp = mana(hero);
    const leaving = b.mode === "home" || b.mode === "backoff";
    const chaser = s.foeHeroes.find((f) => dist(hero, f) <= 700);
    const t = b.target ? s.foeHeroes.find((f) => f.id === b.target) : undefined;
    const fighting = !!t && b.harassUntil <= b.clock && edge(hero, t) <= 700;
    const calm = !P.safeSip || this.safe(b, hero, s);
    const hot = hero.buffs.filter((f) => f.group?.startsWith(ITEM_REGEN_GROUP) && f.timeLeft > 0);
    for (let slot = 0; slot < hero.inventory.length; slot++) {
      const it = hero.inventory[slot];
      const def = it ? this.host.items.get(it.itemId) : undefined;
      if (!it || !def || it.cooldownLeft > 0 || b.clock - (b.itemTried.get(it.itemId) ?? -Infinity) < 2) continue;
      let go = false;
      let on = 0;
      let x = hero.x;
      let y = hero.y;
      const d = drinkOf(def, (id) => this.codeOf(id));
      if (d) {
        if (def.charges > 0 && it.charges <= 0) continue;
        if (d.slow) {
          const wantsHp = d.hp > 0 && hp < Math.max(P.sipHp, b.mode === "sip" ? 0.8 : 0) && !hot.some((f) => f.kind === "hot");
          const wantsMana = d.mana > 0 && hero.maxMana > 0 && mp < Math.max(P.sipMana, b.mode === "sip" ? 0.65 : 0) && !hot.some((f) => f.kind === "manaRegen");
          // Nothing is drunk beside the fountain, which gives the same for nothing.
          go = calm && (wantsHp || wantsMana) && dist(hero, s.lane.home) > 900;
          on = d.hp > 0 ? hero.id : 0;
        } else if (P.difficulty !== MELEE_NEWBIE) {
          // A stone is paid at the press, in a fight or out of it — when the bar has room for it.
          if (d.hp > 0) go = hp < (chaser ? 0.45 : 0.3) && hero.maxHp - hero.hp >= d.hp * 0.8;
          if (d.mana > 0 && !go) go = mp < 0.3 && hero.maxMana - hero.mana >= d.mana * 0.8 && (!!chaser || mp < 0.15);
        }
      } else if (P.difficulty !== MELEE_NEWBIE) {
        const press = pressOf(def, (id) => this.codeOf(id));
        if (!press) continue;
        const lvl = press.ability.levelData[0];
        if (!lvl || lvl.cost > hero.mana) continue;
        switch (press.use) {
          case "blink": {
            const away = leaving && chaser && hp < 0.5;
            const gap = t ? edge(hero, t) : 0;
            const into = !away && P.kites && fighting && this.killable(b, hero, t!, s) && gap > (hero.weapon?.range ?? 100) + 200 && !this.towerCovers(s, t!, 60);
            const to = away ? s.lane.home : into ? t! : null;
            if (!to) break;
            const far = dist(hero, to) || 1;
            const len = Math.min(far, (lvl.castRange || 800) - 20);
            x = hero.x + ((to.x - hero.x) / far) * len;
            y = hero.y + ((to.y - hero.y) / far) * len;
            go = true;
            break;
          }
          case "enemy": {
            const prey = fighting ? t! : leaving && chaser ? chaser : null;
            if (prey && edge(hero, prey) <= (lvl.castRange || 500)) { go = true; on = prey.id; x = prey.x; y = prey.y; }
            break;
          }
          case "around": go = !!t && edge(hero, t) <= Math.max(120, (lvl.area || 250) - 60); break;
          case "save": go = hp < 0.3 && !!chaser; break;
          case "boost": go = fighting && pct(t!) > 0.25; break;
          case "summon": {
            // Something to stand in front: in a fight, at a camp, or under a tower.
            const obj = s.lane.objective;
            go = fighting || this.huntOf(b)?.phase === "fight" || (!!obj && b.mode === "lane" && edge(hero, obj) <= 900);
            break;
          }
        }
      }
      if (!go) continue;
      b.itemTried.set(it.itemId, b.clock);
      if (this.host.execute(b.player, { c: "useitem", unitId: hero.id, slot, targetId: on, x, y })) {
        b.orderKey = "";
        return;
      }
    }
  }

  // --- the purse ------------------------------------------------------------------------------

  private fit(hero: SimUnit): Fit {
    return { primary: hero.primaryAttr, ranged: isRanged(hero) };
  }

  /** Every shop of our own base this seat may buy from. */
  private shops(b: Brain, lane: LaneView): SimUnit[] {
    const world = this.host.world;
    return this.getFrame().buildings.filter((u) => dist(u, lane.home) <= BASE_REACH && world.canUseShop(u.id, b.player) && world.shopWares(u.typeId).items.length > 0);
  }

  /** Who sells `def` now, at home or out in the jungle. */
  private counters(b: Brain, hero: SimUnit, s: Sense, def: ItemDef, where: "home" | "market"): SimUnit[] {
    return (where === "home" ? this.shops(b, s.lane) : this.markets(b, hero))
      .filter((u) => this.host.world.shopWaresOf(u.id).items.includes(def.id) && this.onShelf(b, u, def.id))
      .sort((p, q) => dist(hero, p) - dist(hero, q));
  }

  /** On a shelf it can be taken from now: in stock (boots come round after a while on most copies), and
   *  with nothing its `Requires` still asks for — or a hero saves for, and sells something for, an item
   *  the counter refuses. */
  private onShelf(b: Brain, shop: SimUnit, id: string): boolean {
    return this.host.world.shopStock(shop.id, id) > 0 && !this.host.world.missingForShop(shop.id, id, b.player).length;
  }

  private ready(b: Brain, id: string): boolean {
    return b.clock - (b.buyTried.get(id) ?? -Infinity) > BUY_RETRY;
  }

  /** A slot for it: a free one, its own stack — or none needed, for a tome. The second of an
   *  "Upgradable ••••" item goes INTO the first, but by the map's trigger once it is in the bag: the
   *  counter wants an empty slot for it like any other (`SimWorld.purchaseItem`). */
  private fits(hero: SimUnit, def: ItemDef): boolean {
    if (def.powerup || hero.inventory.some((h) => !h)) return true;
    const same = hero.inventory.find((h) => h?.itemId === def.id);
    return !!same && def.stackMax > 1 && same.charges < def.stackMax;
  }

  /** The kinds it already wears that count once (items.ts `worth`), leaving out the slot `but`. */
  private worn(hero: SimUnit, but = -1): Set<string> {
    const out = new Set<string>();
    for (const [i, h] of hero.inventory.entries()) {
      const def = h && i !== but ? this.host.items.get(h.itemId) : undefined;
      if (def) for (const k of kindsOf(def, (id) => this.codeOf(id))) out.add(k);
    }
    return out;
  }

  /**
   * THE NEXT THING TO BUY, off everything our shops stock: the most fit for its price among what it
   * can have soon. Gold in the purse wins no fights, so while a slot is empty it takes what it can pay
   * for now or a wave from now, and at the counter only what it can pay for there and then. A FULL bag
   * is what it saves behind: then the next thing has to be worth selling something for (`spare`), and it
   * keeps to that for two minutes at a time.
   */
  private goalOf(b: Brain, hero: SimUnit, s: Sense): ItemDef | null {
    const kept = b.goal ? this.host.items.get(b.goal) : undefined;
    const free = hero.inventory.filter((h) => !h).length;
    const stale = !!kept && free > 0 && (b.mode === "home" || b.clock - b.goalAt > WAIT_FOR) && !this.affords(b, hero, s, kept);
    const sold = (d: ItemDef): boolean => (["home", "market"] as const).some((w) => this.counters(b, hero, s, d, w).length > 0);
    if (kept && !stale && b.clock - b.goalAt < 120 && this.ready(b, kept.id) && sold(kept) && (this.fits(hero, kept) || this.spare(b, hero, kept) >= 0)) return kept;
    b.goal = "";
    b.goalAt = b.clock;
    const world = this.host.world;
    const code = (id: string): AbilityDef | undefined => this.codeOf(id);
    const fit = this.fit(hero);
    const worn = this.worn(hero);
    const purse = world.stashOf(b.player);
    const bundle = this.bundlePrice(b, hero, s.lane);
    const learned = hero.level >= gameNum("MaxHeroLevel");
    // Early the cheap bonus is the good one (it pays from now on); as the slots run out it is the slot
    // that is dear, and the same points are worth waiting for in one thing.
    const thrift = free < 2 ? 0.3 : purse.gold >= RICH ? 0.5 : 0.8;
    const ceiling = purse.gold + (free <= 0 ? SAVE_UP : b.mode === "home" ? 0 : SAVE_AHEAD);
    const carriesDrink = hero.inventory.some((h) => { const d = h ? this.host.items.get(h.itemId) : undefined; return !!d && !!drinkOf(d, code); });
    let best: ItemDef | null = null;
    let top = 0;
    for (const shop of [...this.shops(b, s.lane), ...(b.clock < JUNGLE_FROM ? [] : this.markets(b, hero))]) {
      for (const id of world.shopWaresOf(shop.id).items) {
        const def = this.host.items.get(id);
        if (def && learned && teaches(def, code)) continue;
        if (!def || !this.ready(b, id) || !this.onShelf(b, shop, id) || drinkOf(def, code)) continue;
        const rebuy = hero.inventory.some((h) => h?.itemId === id) && upgrades(def);
        // The last slot is for something to drink, once the bag is not going to be full of gear anyway.
        const trade = !this.fits(hero, def);
        if (!def.powerup && !rebuy && free === 1 && !carriesDrink && b.clock < 900) continue;
        const lumber = Math.max(0, def.lumber - purse.lumber);
        if (lumber > 0 && bundle <= 0) continue;
        const price = Math.max(50, def.gold) + lumber * bundle;
        if (price > ceiling) continue;
        if (!suits(def, fit, code)) continue;
        const out = trade ? this.spare(b, hero, def) : -1;
        if (trade && out < 0) continue;
        // In a full bag it is worth what it adds over the thing that makes room for it.
        const v = trade ? this.worthBeside(hero, def, out) - this.worthBeside(hero, this.host.items.get(hero.inventory[out]!.itemId)!, out)
          : worth(def, fit, code, rebuy ? EMPTY : worn);
        if (v < LEAST_WORTH) continue;
        const score = (v / Math.pow(price, thrift)) * (1 + (1 - b.profile.shopSkill) * b.rng() * 1.5);
        if (score > top) { top = score; best = def; }
      }
    }
    if (best) b.goal = best.id;
    return best;
  }

  /**
   * The slot a full bag would give up for `def`: the gear that is worth least to this hero, if `def` is
   * worth well over it — sold at whichever of our shops takes things back (`Apit`), left on the floor
   * where none does (5.33). -1 for none, which
   * is also the answer at Easy: it fills its bag and keeps it.
   */
  private spare(b: Brain, hero: SimUnit, def: ItemDef): number {
    if (!b.profile.shopTrips || hero.inventory.some((h) => !h)) return -1;
    const code = (id: string): AbilityDef | undefined => this.codeOf(id);
    let slot = -1;
    let least = Infinity;
    hero.inventory.forEach((h, i) => {
      const d = h ? this.host.items.get(h.itemId) : undefined;
      if (!d || !d.droppable || drinkOf(d, code) || (d.id === def.id && upgrades(def))) return;
      const v = this.worthBeside(hero, d, i);
      if (v < least) { least = v; slot = i; }
    });
    return slot >= 0 && this.worthBeside(hero, def, slot) > least * TRADE_UP ? slot : -1;
  }

  /** What an item is worth in THAT slot, beside the rest of the bag: a second pair of boots is nothing. */
  private worthBeside(hero: SimUnit, def: ItemDef, slot: number): number {
    return worth(def, this.fit(hero), (id) => this.codeOf(id), this.worn(hero, slot));
  }

  /** Does the purse cover it, with the lumber it is short of? */
  private affords(b: Brain, hero: SimUnit, s: Sense, def: ItemDef): boolean {
    const purse = this.host.world.stashOf(b.player);
    const short = Math.max(0, def.lumber - purse.lumber);
    return purse.gold >= def.gold + (short > 0 ? short * this.bundlePrice(b, hero, s.lane) : 0);
  }

  private pawnShop(b: Brain, hero: SimUnit, lane: LaneView): SimUnit | undefined {
    return this.shops(b, lane).filter((u) => this.host.world.canPawnAt(u)).sort((p, q) => dist(hero, p) - dist(hero, q))[0];
  }

  /** What a bundle of lumber costs, wherever one is sold — on 1.4.3 that is the jungle's merchant alone. */
  private bundlePrice(b: Brain, hero: SimUnit, lane: LaneView): number {
    for (const shop of [...this.shops(b, lane), ...this.markets(b, hero)]) for (const id of this.host.world.shopWaresOf(shop.id).items) {
      const def = this.host.items.get(id);
      if (def && isLumber(def, (a) => this.codeOf(a))) return def.gold;
    }
    return 0;
  }

  /** The cheapest salve or clarity our shops have, if it is short of one — and, for a clarity, if its
   *  hero has a bar to fill. */
  private drinkWanted(b: Brain, hero: SimUnit, lane: LaneView): ItemDef | null {
    const code = (id: string): AbilityDef | undefined => this.codeOf(id);
    const carried = (is: (d: ItemDef) => boolean): number => hero.inventory.reduce((n, h) => {
      const d = h ? this.host.items.get(h.itemId) : undefined;
      return n + (h && d && is(d) ? 1 : 0);
    }, 0);
    const want = (is: (d: ItemDef) => boolean): ItemDef | null => {
      let best: ItemDef | null = null;
      for (const shop of this.shops(b, lane)) for (const id of this.host.world.shopWares(shop.typeId).items) {
        const def = this.host.items.get(id);
        if (def && is(def) && this.ready(b, id) && this.onShelf(b, shop, id) && this.fits(hero, def) && def.lumber <= 0 && (!best || def.gold < best.gold)) best = def;
      }
      return best;
    };
    const free = hero.inventory.filter((h) => !h).length;
    const salves = (d: ItemDef): boolean => isSalve(d, code);
    const clarity = (d: ItemDef): boolean => isClarity(d, code);
    if (carried(salves) < 1) { const d = want(salves); if (d) return d; }
    if (hero.maxMana > 0 && b.profile.safeSip && carried(clarity) < b.profile.sips && free > 1) { const d = want(clarity); if (d) return d; }
    return null;
  }

  /** What a purse would buy NOW, or null: the drinks, then the goal — or the lumber it is short of. */
  private nextBuy(b: Brain, hero: SimUnit, s: Sense): ItemDef | null {
    const purse = this.host.world.stashOf(b.player);
    // A drink is bought by whoever is there anyway: out in the lane it must not hide the goal behind it.
    const drink = b.mode === "home" ? this.drinkWanted(b, hero, s.lane) : null;
    if (drink && purse.gold >= drink.gold) return drink;
    const goal = this.goalOf(b, hero, s);
    if (!goal) return null;
    const short = goal.lumber - purse.lumber;
    if (!this.affords(b, hero, s, goal)) return null;
    if (short <= 0) return goal;
    for (const shop of [...this.shops(b, s.lane), ...this.markets(b, hero)]) for (const id of this.host.world.shopWaresOf(shop.id).items) {
      const def = this.host.items.get(id);
      if (def && this.ready(b, id) && this.onShelf(b, shop, id) && isLumber(def, (a) => this.codeOf(a))) return def;
    }
    return null;
  }

  /** Is there a purchase worth a walk HOME — gear, not a drink it happens to be short of? */
  private canSpend(b: Brain, hero: SimUnit, s: Sense): boolean {
    const want = this.nextBuy(b, hero, s);
    return !!want && this.counters(b, hero, s, want, "home").length > 0 && (b.mode === "home" || !drinkOf(want, (id) => this.codeOf(id)));
  }

  /** At home, or at a jungle shop: buy, one thing a pass, walking to the counter that has it. True while
   *  it has the legs. */
  private shopPass(b: Brain, hero: SimUnit, s: Sense): boolean {
    const out = b.mode === "market";
    if (!out && (b.mode !== "home" || dist(hero, s.lane.home) > BASE_REACH)) return false;
    if (s.foeHeroes.some((f) => dist(f, hero) <= 700)) return false;
    // Hurt and not here to shop: the fountain first.
    if (!out && !b.errand && pct(hero) < 0.5) return false;
    const want = this.nextBuy(b, hero, s);
    const shop = want ? this.counters(b, hero, s, want, out ? "market" : "home")[0] : undefined;
    if (!want || !shop) return out && this.hirePass(b, hero);
    const world = this.host.world;
    if (!this.fits(hero, want)) {
      // A full bag: the least of it goes first, over the counter that takes things back. The walk and
      // the sale are the hero's own order (SimWorld.issueSellItem).
      const pawn = out ? this.markets(b, hero).find((u) => world.canPawnAt(u)) : this.pawnShop(b, hero, s.lane);
      const slot = this.spare(b, hero, want);
      if (slot < 0) return false;
      if (!pawn) return this.host.execute(b.player, { c: "dropitem", unitId: hero.id, slot, x: hero.x, y: hero.y }), true;
      this.order(b, hero, `sell${slot}`, { c: "sellitem", unitId: hero.id, slot, shopId: pawn.id });
      return true;
    }
    if (!world.shopReaches(shop.id, hero.id)) {
      this.walkToShop(b, hero, shop, out);
      // A counter it cannot walk up to is not stood in front of for ever.
      if (b.clock - b.modeAt > 40) b.buyTried.set(want.id, b.clock);
      return true;
    }
    this.host.execute(b.player, { c: "shopbuyer", shopId: shop.id, unitId: hero.id });
    // A shop with no Select Hero button takes its customer by itself, a tick after he walks up.
    if (!world.shopBuyer(shop.id, b.player) && b.clock - b.modeAt < 40) return true;
    if (this.host.execute(b.player, { c: "buyitem", shopId: shop.id, itemId: want.id })) {
      // Lumber is half of a purchase: the other half is at home, and there is nothing to wait for.
      b.lastShopAt = isLumber(want, (a) => this.codeOf(a)) ? -Infinity : b.clock;
      if (want.id === b.goal) b.goal = "";
      // A shelf that has just been sold from may be empty for a while, and a click sent to it again in
      // the same breath would be refused: look again on the next pass.
      b.buyTried.set(want.id, b.clock - BUY_RETRY + 1);
    } else b.buyTried.set(want.id, b.clock);
    return true;
  }

  private walkToShop(b: Brain, hero: SimUnit, shop: SimUnit, out: boolean): void {
    const at = out ? this.standAt(hero, shop) : null;
    if (at) this.move(b, hero, at.x, at.y);
    else this.order(b, hero, `shop${shop.id}`, { c: "order", unitId: hero.id, order: { kind: "move", x: shop.x, y: shop.y, targetId: shop.id }, queued: false });
  }

  /** Out there with gold to spare: take on somebody to fight beside it. */
  private hirePass(b: Brain, hero: SimUnit): boolean {
    const want = this.hireWanted(b, hero, 0);
    if (!want) return false;
    if (!this.host.world.shopReaches(want.shop.id, hero.id)) {
      this.walkToShop(b, hero, want.shop, true);
      if (b.clock - b.modeAt > 40) b.buyTried.set(want.typeId, b.clock);
      return true;
    }
    this.host.execute(b.player, { c: "shopbuyer", shopId: want.shop.id, unitId: hero.id });
    if (this.host.execute(b.player, { c: "train", buildingId: want.shop.id, unitId: want.typeId })) {
      b.hiredAt = b.clock;
      if (b.clock - b.spokeAt > 4) this.tell(b, HIRE_LINES);
    } else b.buyTried.set(want.typeId, b.clock);
    return true;
  }

  // --- spells -------------------------------------------------------------------------------

  /**
   * WHO THE CASTER SEES AS AN ENEMY. The shared caster (plus/casting.ts) was written for melee, where
   * every body of an enemy player's is part of the fight; here the enemy's "player" is mostly a wave
   * of creeps, and a Storm Bolt on a Footman is a Storm Bolt the enemy hero did not get. So with an
   * enemy hero about, the enemy is his heroes and what they summoned, and nobody else.
   */
  private spellFoe(player: number, u: SimUnit): boolean {
    if (u.hp <= 0 || u.building || !this.hostileTo(player, u)) return false;
    const b = this.brainOf(player);
    const hero = b && this.host.world.units.get(b.heroId);
    // A creep of the jungle is one only at the camp it is taking, or when it has come for the hero.
    if (isJungle(u)) return !!b && !!hero && (u.targetId === hero.id || this.huntOf(b)?.phase === "fight") && !this.rivals(b, hero).length;
    if (!b || u.owner !== b.foe.army) return true;
    return !hero || !this.rivals(b, hero).length;
  }

  private rivals(b: Brain, hero: SimUnit): SimUnit[] {
    return this.getFrame().heroes.filter((f) => dist(hero, f) <= 1000 && !f.invulnerable && this.hostileTo(b.player, f) && this.sees(b, f));
  }

  /** All its single-target spells go on the hero it is FIGHTING, whenever that one can be reached. */
  private spellRefuses(player: number, u: SimUnit, code: string, t: SimUnit): boolean {
    const b = this.brainOf(player);
    if (!b || !this.hostileTo(player, t) || isJungle(t)) return false;
    // Two stuns at once are one stun: the second is worth having when the first runs out.
    if (b.profile.focus && t.isHero && (t.stunned || t.hexed) && this.disables(u, code)) return true;
    if (t.owner === b.foe.army) return b.profile.waveCatch > 1; // one creep is not worth a spell
    if (!b.profile.focus || !t.isHero || !b.target || t.id === b.target) return false;
    const target = this.host.world.units.get(b.target);
    if (!target || target.hp <= 0) return false;
    const a = u.abilities.find((x) => x.code === code);
    const def = a ? this.codeOf(a.id) : undefined;
    const range = def?.levelData[Math.max(0, Math.min(a!.level, def.levelData.length) - 1)]?.castRange ?? 0;
    return dist(u, target) <= range + target.radius;
  }

  /** Does this spell do nothing but hold its target? One that also hurts is thrown whatever he is under. */
  private disables(u: SimUnit, code: string): boolean {
    const a = u.abilities.find((x) => x.code === code);
    const def = a ? this.codeOf(a.id) : undefined;
    const lvl = def?.levelData[Math.max(0, Math.min(a!.level, def.levelData.length) - 1)];
    return !!def && !!lvl && roleOf(def, lvl) === "disable" && burstOnHero(code, lvl) <= 0;
  }

  /**
   * WHICH BUTTONS STAY UNPRESSED this pass. A hero's mana is the fight it can have with the other
   * hero, so a spell is thrown at the wave only when it catches enough of it and leaves that mana
   * standing; a trade with a hero is opened with one only from a good bar, or to finish him; and
   * everything is allowed in a fight it has chosen to have.
   */
  private spellHeld(b: Brain, u: SimUnit, code: string): boolean {
    const P = b.profile;
    const a = u.abilities.find((x) => x.code === code);
    const def = a ? this.codeOf(a.id) : undefined;
    const lvl = def?.levelData[Math.max(0, Math.min(a!.level, def.levelData.length) - 1)];
    if (!a || !def || !lvl || !u.isHero) return false;
    const role = roleOf(def, lvl);
    if (role === "heal" || role === "panic") return mana(u) < 0.2 && pct(u) > 0.5 && role === "heal" && b.mode !== "fight";
    // A strike: not a spell until the word is given, and then all of them.
    const strike = this.strikeOf(b);
    if (strike && b.clock < strike.goAt) return true;
    const committed = (b.mode === "fight" || b.mode === "help") && b.harassUntil <= b.clock && !!b.target;
    if (committed) return false;
    const rivals = this.rivals(b, u);
    const big = def.reqLevel >= 5 || lvl.cooldown >= 60;
    if (b.mode === "home" || b.mode === "backoff") {
      // Leaving: only what makes him stop following.
      return !(rivals.some((f) => dist(u, f) <= 650) && (role === "disable" || role === "debuff" || role === "utility"));
    }
    if (b.mode === "sip" || b.mode === "market") return true;
    if (b.mode === "hunt" && !rivals.length) {
      // At a camp the mana is spent on getting it over with, less what the walk back may need.
      if (this.huntOf(b)?.phase !== "fight") return true;
      return big || (u.mana - lvl.cost) / Math.max(1, u.maxMana) < 0.3;
    }
    if (rivals.length) {
      if (big) return P.readsFights;
      if (role === "summon") return mana(u) < 0.5 && P.readsFights;
      if (role === "buff" || role === "morph") return P.readsFights;
      if (rivals.some((f) => burstOnHero(code, lvl) * 0.75 >= f.hp)) return false;
      return (u.mana - lvl.cost) / Math.max(1, u.maxMana) < P.harassMana - 0.15 || mana(u) < P.harassMana;
    }
    if (role === "summon") return mana(u) < Math.max(0.45, P.waveMana - 0.1) && P.readsFights;
    if (big || role === "disable" || role === "debuff" || role === "morph" || role === "buff") return P.readsFights;
    if ((u.mana - lvl.cost) / Math.max(1, u.maxMana) < P.waveMana - 0.15 || mana(u) < P.waveMana) return true;
    if (!(lvl.area > 0)) return P.waveCatch > 1;
    const wave = this.laneOf(b.side)?.foes.filter((f) => dist(u, f) <= Math.max(lvl.castRange, 100) + lvl.area) ?? [];
    return !wave.some((f) => wave.filter((o) => dist(o, f) <= lvl.area).length >= P.waveCatch);
  }

  /** What it summoned (or bought): with the hero it is fighting, else out in front with the creeps. */
  private minionPass(b: Brain, hero: SimUnit, s: Sense): void {
    if (b.clock < b.minionAt) return;
    b.minionAt = b.clock + 1.5;
    const t = b.target && b.harassUntil <= b.clock ? s.foeHeroes.find((f) => f.id === b.target) : undefined;
    const front = this.at(s.lane, s.lane.front ?? s.lane.post, this.slot(b));
    const h = this.huntOf(b);
    const prey = h?.phase === "fight" && h.focus ? this.host.world.units.get(h.focus) : undefined;
    for (const u of this.getFrame().units) {
      if (u.owner !== b.player || !u.weapon || u.worker || u.speed <= 0 || dist(u, hero) > 3000) continue;
      if (t && !this.towerCovers(s, t, 0)) {
        if (u.targetId !== t.id) this.host.execute(b.player, { c: "order", unitId: u.id, order: { kind: "attack", targetId: t.id }, queued: false });
      } else if (prey && dist(u, prey) <= 1300) {
        if (u.targetId !== prey.id) this.host.execute(b.player, { c: "order", unitId: u.id, order: { kind: "attack", targetId: prey.id }, queued: false });
      } else if (u.order === "idle" && dist(u, front) > 250) {
        this.host.execute(b.player, { c: "order", unitId: u.id, order: { kind: "attackmove", x: front.x, y: front.y }, queued: false });
      }
    }
  }

  // --- orders -------------------------------------------------------------------------------

  /** `force` is the attack a person makes by pressing A on one of his own. */
  private attack(b: Brain, hero: SimUnit, t: SimUnit, force = false): void {
    if (hero.order === "attack" && hero.targetId === t.id) return;
    this.order(b, hero, `a${t.id}`, { c: "order", unitId: hero.id, order: force ? { kind: "attack", targetId: t.id, force: true } : { kind: "attack", targetId: t.id }, queued: false });
  }

  private move(b: Brain, hero: SimUnit, x: number, y: number, exact = false): void {
    this.order(b, hero, exact ? `x${Math.round(x)},${Math.round(y)}` : `m${Math.round(x / 80)},${Math.round(y / 80)}`, { c: "order", unitId: hero.id, order: { kind: "move", x, y }, queued: false });
  }

  private attackMove(b: Brain, hero: SimUnit, x: number, y: number): void {
    this.order(b, hero, `am${Math.round(x / 160)},${Math.round(y / 160)}`, { c: "order", unitId: hero.id, order: { kind: "attackmove", x, y }, queued: false });
  }

  /** One order, not the same order every pass: a path search per repeat is a cost and a stutter. */
  private order(b: Brain, u: SimUnit, key: string, cmd: Parameters<PlusHost["execute"]>[1]): void {
    if (key === b.orderKey && b.clock - b.orderAt < 3 && u.order !== "idle") return;
    if (this.host.execute(b.player, cmd)) {
      b.orderKey = key;
      b.orderAt = b.clock;
    }
  }

  // --- talk -----------------------------------------------------------------------------------

  private tell(b: Brain, lines: readonly string[]): void {
    if (!lines.length) return;
    b.spokeAt = b.clock;
    this.host.say(b.player, lines[Math.floor(b.rng() * lines.length)], "allies");
  }

  private heroName(u: SimUnit): string {
    return heroCallName(this.host.registry.get(u.typeId)?.name ?? "", u.properName);
  }

  private killTalk(b: Brain): void {
    const kills = this.host.heroKills();
    for (const k of kills) {
      if (k.seq <= b.killSeq) continue;
      b.killSeq = k.seq;
      if (k.killerOwner === b.player && b.foe.seats.includes(k.victimOwner)) {
        const name = heroCallName(this.host.registry.get(k.victimType)?.name ?? "", k.victimName);
        if (b.rng() < 0.35 && b.clock - b.spokeAt > CANDY_TALK_GAP) this.tell(b, killLines(name));
        if (b.rng() < BANTER_CHANCE && b.clock - b.banterAt > BANTER_GAP) {
          b.banterAt = b.clock;
          const lines = banterLines(name);
          this.host.say(b.player, lines[Math.floor(b.rng() * lines.length)], "all");
        }
      } else if (k.victimOwner === b.player) {
        if (b.rng() < 0.4 && b.clock - b.spokeAt > CANDY_TALK_GAP) this.tell(b, DEATH_LINES);
        if (b.foe.seats.includes(k.killerOwner) && b.rng() < GOOD_SPORT_CHANCE && b.clock - b.banterAt > BANTER_GAP) {
          b.banterAt = b.clock;
          this.host.say(b.player, GOOD_SPORT_LINES[Math.floor(b.rng() * GOOD_SPORT_LINES.length)], "all");
        }
      }
    }
  }

  /** What its allies said (CandyWarAi.hearPass, with one lane to say it about): a call to fall back,
   *  an enemy hero named, a call for help, a call to push. The last two are answered. */
  private hearPass(b: Brain, hero: SimUnit | null, s: Sense | null): void {
    const due = b.heard.filter((h) => h.at <= b.clock);
    if (!due.length) return;
    b.heard = b.heard.filter((h) => h.at > b.clock);
    for (const line of due) {
      // The jungle. What another COMPUTER says of it is on the board already (team.ts).
      const jungle = readCampCall(line.text);
      if (jungle) {
        if (b.profile.jungle && s && !this.brainOf(line.from)) this.campAsked(b, s, line.from, jungle);
        continue;
      }
      const call = readCandyCall(line.text);
      if (!call || call.kind === "answer" || call.kind === "lane") continue;
      const caller = this.getFrame().heroes.find((u) => u.owner === line.from);
      const hp = hero ? pct(hero) : 0;
      if (call.kind === "retreat") {
        if (hero && caller && dist(hero, caller) <= 1800 && b.mode !== "home" && b.mode !== "sip") {
          this.mode(b, "backoff");
          b.backoffUntil = b.clock + 4;
          b.target = 0;
        }
        continue;
      }
      if (call.kind === "rally") {
        const foes = this.getFrame().heroes.filter((u) => b.foe.seats.includes(u.owner));
        const id = namedHero(line.text, foes.map((u): HeroName => ({ id: u.id, typeName: this.host.registry.get(u.typeId)?.name ?? "", properName: u.properName })));
        if (id) {
          const t = this.host.world.units.get(id);
          // A person's "focus the Lich" is a strike like any other, unless it is plainly a bad one.
          if (t && hero && s && !this.brainOf(line.from) && this.canStrike(b, hero, t) && this.sees(b, t) && !this.strikes.some((k) => k.army === b.side.army) && this.ratioAt(t, s) >= 0.6) this.callStrike(b, t, line.from);
          if (t && hero && dist(hero, t) <= 2000 && hp >= 0.4) this.engagements.push({ side: b.side, from: line.from, targetId: t.id, until: b.clock + ENGAGE_HOLD });
          continue;
        }
        if (!call.ask) continue;
      }
      if (b.clock - b.answeredAt < CANDY_ANSWER_GAP) continue;
      b.answeredAt = b.clock;
      const no = call.kind === "help" ? CANDY_BUSY_LINES : CANDY_RALLY_NO_LINES;
      if (!hero) { this.tell(b, no.dead); continue; }
      if (hp < 0.4 || b.mode === "home") { this.tell(b, no.hurt); continue; }
      if (b.mode === "fight") { this.tell(b, no.fighting); continue; }
      this.leaveHunt(b); // a friend in trouble, or a push, is worth more than a camp
      if (call.kind === "help") {
        if (!caller) continue;
        this.mode(b, "help");
        b.helpAnchor = caller.id;
        b.helpUntil = b.clock + 20;
        this.tell(b, CANDY_COMING_LINES);
      } else {
        b.rallyUntil = b.clock + 45;
        this.tell(b, CANDY_RALLY_YES_LINES);
      }
    }
  }

  /** A person of the side said something about the jungle: "lets take the top left camp", "leave it". */
  private campAsked(b: Brain, s: Sense, from: number, call: { go: boolean; where: readonly string[] }): void {
    const on = this.hunts.find((h) => h.army === b.side.army);
    if (!call.go) {
      if (on) this.endHunt(on, b.clock);
      return;
    }
    if (on) {
      // Already on the way to one: he is welcome.
      if (!on.members.includes(from)) on.members.push(from);
      return;
    }
    const h = this.callHunt(b, s.lane, { player: from, where: call.where });
    if (h) {
      h.answered = true;
      const first = this.brainOf(h.members.find((p) => this.brainOf(p)) ?? -1);
      if (first) this.tell(first, CAMP_YES_LINES);
    } else if (!this.brains.some((o) => o !== b && o.side.army === b.side.army && b.clock - o.answeredAt < 10)) {
      b.answeredAt = b.clock;
      this.tell(b, CAMP_NO_LINES);
    }
  }
}
