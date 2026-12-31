import { PrimaryAttribute } from "../../../data/enums";
import type { ChatLine } from "../../../game/chat";
import type { ItemDef } from "../../../data/items";
import { Mulberry32Stream } from "../../../sim/streams";
import { isChanneled, shelfOf, type SimUnit } from "../../../sim/world";
import { MELEE_INSANE } from "../../ids";
import { nukeBurst, PlusCaster } from "../casting";
import type { PlusHost } from "../index";
import { PlusItems, type ItemCtx } from "../items";
import { plusProfile, type PlusProfile } from "../profile";
import {
  activeOf, BUY_TASTE, consumableOf, isRepair, isReroll, isSpellStack, itemTaste, itemWorth, manaGoal, roastGoal, pressNow, spellStackGoal, stacks,
  type ActiveMoment, type Consumable,
} from "./items";
import { auraStep } from "./aura";
import {
  AURA_GLOBAL, AURA_TAKE, END_BOSS_GLOBAL, HAZARD_MARGIN, PICK_PATIENCE, PILLAR_GLOBALS, PILLAR_HEAL_REACH, PILLAR_TYPE, SPELL_FACTOR_GLOBAL, WALL_WARN, WAVE_GLOBAL,
  dist, hazardOf, insideWall, isHeroSeat, plain, type Pt,
} from "./map";
import {
  announceLine, BOSS_LINES, buildLine, DEAD_LINES, HELLO_LINES, HELP_LINES, LOW_HP_LINES, pickLine,
  pillarLine, PRAISE_LINES, readLine, REPAIR_LINES, statusLine, THANKS_LINES, type Heard,
} from "./chat";
import { fromSeveralSides, holdEngages, isMinion, letThemLead, MAGE_GAP, mageWalks, minionScore, stanceOf, standsBack, type Stance } from "./front";
import { flee, newFlight, type Flight } from "./steer";
import { intoStrike, sidestep, strikes, type Strike } from "./strikes";
import { liveCaster, nearlyDead, spellWorth, wastedOn } from "./spells";
import { chooseReward, DISPEL, isAbilityReward, isLearnReward, isSummonName, MANA_SHIELD, rewardItem, spellHeavy, type Build, type RewardCtx } from "./rewards";

// Computer+ on Test of Balance — a HERO beside the pillar.
//
// The map is a hero survival for up to four: one arena, a Sacred Pillar in the middle, a wave of
// monsters a day walking in at it from every side, and between two days a reward dialog and a shop
// (map.ts). No script seats an AI in a hero seat — the map's own computer is the monsters — so in
// the real game a computer seat there is an empty chair. Computer+ plays the seat the way a person
// does, and everything it does goes through a door a person's hand goes through:
//
//  1. PICK a hero at the pillar — AFTER the people have picked theirs (`pickPass`), by hiring it
//     off the pillar's shelf exactly as a click on its card does, and of a primary attribute the
//     party does not already have where one is left.
//  2. CHOOSE at every dialog the script shows the seat (`dialogPass`): the starting spell, the
//     reward at the end of each day, v1.30's difficulty vote — by reading the buttons (rewards.ts),
//     for the BUILD it rolled at the pick, so four computers are four different heroes.
//  3. HOLD THE PILLAR (`fightPass`): what is hitting the pillar first, then what is hitting a hero,
//     then what is nearest it — and never a chase out of the arena.
//  4. STAY ALIVE (`survivePass`), which the brief ranks beside the pillar: a hero that falls is out
//     until the day ends, and when the last one falls the pillar is killed with it
//     (`Trig_lose_condition_Actions`). It backs off when it is low, toward the pillar's heal and
//     away from what is on it; a ranged hero KITES a melee monster off itself; and the LAST hero
//     standing is more careful than the rest.
//  5. USE WHAT IT CARRIES (`itemPass`) — the Shimmerglaze Roast and the Vial of Mana every hero
//     starts with are pressed whenever the bar has room for what they give (neither is used up),
//     and everything else on the belt is the melee Computer+'s to press (`PlusItems.beltPass`).
//  6. SHOP between days (`shopPass`): mend the pillar when it is hurt, keep the roast stack growing
//     with the days, then what suits the build (items.ts) — saving for the dear thing on the shelf
//     rather than spending the bank on cheap ones.
//  7. CAST everything it learns — the melee Computer+ caster, which is keyed on an ability's BASE
//     code and so reads the map's ~700 "<Name> Q/W/E…" copies as the spells they are.
//  8. KEEP INSIDE THE WALL (`wallPass`): 2500 from the pillar a hero bleeds ten per cent of its life
//     a second (map.ts `WALL_WARN`), and in v1.30 nothing even shows where the line is.
//  9. FIGHT THE END BOSS (`bossPass`) once the ending has taken the pillar away — and keep out of
//     its void traps (`hazardPass`), which nobody can hit and which cost a fifth of a hero's life.
//
// **Every difficulty plays the same** — the developer's rule for this map (2026-11-29): the lobby's
// Easy / Normal / Insane is ignored and every seat is given the best reaction and the best read
// (`PLAY_AS`). The standing rules of every Computer+ player still hold: authority-side only, every
// decision leaves through `PlusHost.execute` or the script port, and nothing cheats — what it
// cannot see through the fog it does not aim at.

/** The script's doors: its globals, and the dialog on a seat's screen. The scene owns both, because
 *  the interpreter is the scene's (render/mapViewer.ts `grandPrixPort`, which is this and more). */
export interface BalancePort {
  /** A numeric global (or one cell of an array), or null. */
  num(name: string, index?: number): number | null;
  /** The sim id of the unit a `unit` global holds, or 0. */
  unit(name: string, index?: number): number;
  /** The dialog on this player's screen, if the script is showing them one. */
  dialog(player: number): { id: number; buttons: ReadonlyArray<{ id: number; text: string }> } | null;
  clickDialog(player: number, dialog: number, button: number): void;
}

/** The one rung every seat plays at, whatever the lobby said. */
const PLAY_AS = MELEE_INSANE;

interface Brain {
  player: number;
  plus: PlusProfile;
  rng: () => number;
  /** The stream `rng` draws from, as STATE (sim/streams.ts) — what a saved game writes. */
  stream: Mulberry32Stream;
  clock: number;
  thinkIn: number;
  castIn: number;
  caster: PlusCaster;
  belt: PlusItems;
  /** Its place among the computers, for the stagger of the pick and its post by the pillar. */
  index: number;
  build: Build | null;
  // --- the pick
  heroId: number;
  pickSeen: number;
  peopleDoneAt: number;
  pickDelay: number;
  pickTried: Map<string, number>;
  // --- dialogs
  dialogId: number;
  dialogAt: number;
  /** The abilities it has learnt off the dialogs, and how many of its last rewards in a row were an
   *  ability's (rewards.ts `RewardCtx`). */
  learned: number;
  abilityRun: number;
  /** What lay on the ground when it last chose a reward: anything new by the pillar is its own. */
  claimKnown: number[];
  claimUntil: number;
  /** The item TYPE an item reward it chose will drop, when its bag had no slot for it: the slot to
   *  sell at the pillar to take it (`rewardRoom`, `lootPass`). Null otherwise. */
  claimSell: { itemId: string; slot: number } | null;
  // --- the fight
  target: number;
  targetAt: number;
  stance: Stance;
  /** When a monster was last after this hero: the aggro is off it only once it STAYS off (`CALM`). */
  chasedAt: number;
  kiteUntil: number;
  kiteNext: number;
  /** Its flight (steer.ts), and since when a mage has been walking off a monster (-1: it is not). */
  flight: Flight;
  walkSince: number;
  /** When it was last told to cast something it could throw from where it stood (`midCast`). */
  castGiven: number;
  /** Is it a mage that keeps out of the front (front.ts `standsBack`) — asked once a pass. */
  back: boolean;
  /** Until when it fights at the pillar rather than going out to meet the wave (`holdPass`). */
  holdUntil: number;
  /** Not before this does it hold again, and since when it has held with nothing in reach (-1: no). */
  holdRest: number;
  holdIdle: number;
  /** Since when it has been letting its minions go in first (front.ts `letThemLead`); -1: no fight. */
  leadSince: number;
  /** The last order given to each of its summons and illusions (`minionPass`) — one per unit, apart
   *  from the hero's own `orderKey`. */
  minionOrders: Map<number, { key: string; at: number }>;
  /** Since when a wave has been on with nothing in sight (`searchPass`). */
  blindSince: number;
  orderKey: string;
  orderAt: number;
  /** The earliest it looks at the pillar's heal again (`pillarHealPass`). */
  pillarHealAt: number;
  /** Where the pillar stands — kept after the ending removes it, because the fight it leaves is
   *  fought round that spot (map.ts `END_BOSS_GLOBAL`). */
  centre: Pt | null;
  /** The pillar, while it stands: the wall is measured from it, and every move is kept inside. */
  wall: Pt | null;
  // --- the shop
  shopAt: number;
  shopTried: Map<string, number>;
  // --- talk (chat.ts)
  /** Lines waiting for their moment: an answer goes out a beat after the line it answers. `ask` is
   *  resolved at that moment (a status is read then, not when it was asked). */
  replies: Array<{ at: number; ask?: Heard; text?: string }>;
  /** When it last spoke on its own account (`TALK_GAP`). */
  spokeAt: number;
  /** Has it said what it is going to play / that its hero is down (reset when the hero is back)? */
  announced: boolean;
  downSaid: boolean;
}

interface Sense {
  /** Monsters it can SEE, anywhere. */
  foes: SimUnit[];
  /** Is a day being fought — is anything of the monsters' alive at all? */
  waveOn: boolean;
  /** The party's living heroes, itself included. */
  heroes: SimUnit[];
  /** The bodies this seat can spend: its summons, its illusions, its guardians (front.ts `isMinion`). */
  minions: SimUnit[];
  /** What it can see and must not walk into: an untouchable unit that burns (map.ts `hazardOf`). */
  hazards: Array<Pt & { r: number }>;
  /** What the monsters' spells are about to land on (strikes.ts). */
  strikes: Strike[];
  /** The next step to its Searing Blade's fire aura, while there is one worth going for (aura.ts). */
  aura: Pt | null;
}

// --- talk (chat.ts) — every number OURS
/** An answer goes out this long after the line it answers, the next seat this much after that. */
const REPLY_DELAY = 1.2;
const REPLY_STAGGER = 0.9;
/** What it plays is said this long after the hero arrives. */
const ANNOUNCE_DELAY = 3;
/** The least time between two things it says unasked (a warning that matters skips it). */
const TALK_GAP = 12;
/** "low hp, backing off": under this much life, at most this often. */
const LOW_HP_SAY = 0.35;
const LOW_HP_GAP = 40;
/** The pillar's two warnings, once each a day. */
const PILLAR_WARN = 0.5;
const PILLAR_URGENT = 0.3;
/** "help" / "defend the pillar": how long it then fights at the pillar rather than out at the wave. */
const HELP_HOLD = 20;

/** Seconds between decision passes. */
const THINK = 0.25;
/** How long it reads a dialog before it clicks, least and spread. */
const DIALOG_READ = 1.4;
const DIALOG_SPREAD = 2.2;
/** A reward's items are looked for this long after the click, within this of the pillar. */
const CLAIM_TIME = 14;
const CLAIM_REACH = 900;
/** Its post between fights: this far from the pillar, one slot per computer. */
const POST_RADIUS = 360;
/** A monster this close to the PILLAR is the party's business… */
const ENGAGE = 1700;
/** …and one this close to the HERO is, wherever it stands. */
const SELF_FIGHT = 650;
/** How far from the pillar a hero lets a fight take it. */
const LEASH = 1900;
/** A target is kept this long before it is chosen again. */
const TARGET_HOLD = 2;
/** What counts as being under threat: a monster this close, or one aimed at the hero within reach. */
const THREAT_NEAR = 320;
const THREAT_AIMED = 380;
/** KITING: a ranged hero (a weapon of at least `KITE_RANGE`) steps off a melee monster within
 *  `KITE_CLOSE` for `KITE_TIME`, and shoots for `KITE_GAP` before it steps again. */
const KITE_RANGE = 350;
const KITE_CLOSE = 260;
const KITE_TIME = 0.75;
const KITE_GAP = 2.1;
/** …and a MELEE hero does the same only to hand a monster over: hurt below `HANDOVER_HP`, with a
 *  minion this close to the monster to take it, and this long between two steps. */
const HANDOVER_HP = 0.7;
const HANDOVER_REACH = 450;
const HANDOVER_GAP = 4;
/** What "near" means to a hero deciding whether to stay in a fight… */
const DANGER_REACH = 1100;
/** …and how close a monster with no target in hand has to be to count as a threat. */
const LOOSE_REACH = 450;
/** The aggro has been off the hero this long before it turns round: a monster choosing between two
 *  targets drops one for a moment, and a hero that answered each of those danced on the spot. */
const CALM = 1.2;
/** HOLDING AT THE PILLAR (`holdPass`): it goes on this long after the last look that showed several
 *  sides (one of them is out of sight half the time)… */
const HOLD_LINGER = 5;
/** …and is given up for `HOLD_REST` when nothing has come within reach for `HOLD_PATIENCE`: the last
 *  two of a wave, stuck on opposite rims, would otherwise be waited for all day. */
const HOLD_PATIENCE = 9;
const HOLD_REST = 20;
/** MINIONS (`minionPass`): the ring they follow the hero in, how far in front of it they stand while
 *  a wave is still walking in, the side step between two of them, how far off the hero's side a
 *  monster is theirs when there is no pillar, and the least time between two orders to one of them. */
const MINION_RING = 170;
const MINION_AHEAD = 280;
const MINION_SPREAD = 110;
const MINION_REACH = 1600;
const MINION_REORDER = 0.8;
/** A minion keeps the target it was given this long, unless a monster turns on its hero. */
const MINION_HOLD = 1.5;
/** How far from the hero a spell looks for a better target than the one in hand (`refuses`). */
const SPELL_LOOK = 1000;
/** Just out of a flight, it stands this long before it walks anywhere but away. */
const AFTER_FLIGHT = 1.5;
/** A cast in reach has this long to turn to its target and begin. */
const TURN_TO_CAST = 0.7;
/** Two monsters caught are enough for an item that bursts on a spot. */
const BURST_CATCH = 2;
/** A mage waits this long at most for a sturdier hero to go in first (`behindThem`). */
const MAGE_PATIENCE = 5;
/** A wave is on and nothing has been in sight this long: go and look (`searchPass`). */
const SEARCH_AFTER = 22;
const SEARCH_RADIUS = 1500;
/** Seconds one lap of the search takes. */
const SEARCH_LAP = 45;
/** The pillar is worth a "Repair Pillar" below this share of its life. */
const REPAIR_BELOW = 0.6;
/** Saving: an item worth this many times the best affordable one, with this share of its price
 *  already banked, is waited for. */
const SAVE_RATIO = 1.7;
const SAVE_BANKED = 0.45;
/** A full bag trades its worst slot for something worth this many times it. */
const TRADE_RATIO = 1.5;
/** The pillar's heal: its base code (`A0PD` is a Replenish), how often a seat looks at it, and the
 *  least time between two presses. */
const PILLAR_HEAL_CODE = "Arpl";
const PILLAR_HEAL_LOOK = 1;
const PILLAR_HEAL_GAP = 6;
const PILLAR_HEAL_REFUSED = 60;
/** Seconds before a refused purchase is tried again. */
const BUY_RETRY = 6;
/** The WALL: a hero this close to the warning line walks back in, to this far from the pillar —
 *  and no move it is given goes past `WALL_KEEP` (map.ts `WALL_WARN`; the margins are ours). */
const WALL_TURN = WALL_WARN - 60;
const WALL_BACK = WALL_WARN - 450;
const WALL_KEEP = WALL_WARN - 120;
/** THE ENDING: with no pillar, ground this far past the spot it stood on is worth a little less
 *  (the boss teleports within 3000 of the map's centre, `end_boss_takes_dmg`); a boss it cannot see
 *  is looked for on a ring this wide round that spot. Ours. */
const ENDING_REACH = 2600;
const BOSS_SEARCH = 1400;
/** What else in the ending is worth a swing before the boss: something hitting this hero, while
 *  the boss is farther than this. Ours. */
const BOSS_FAR = 900;
/** A trap on the way to a target is walked round at its burn + the margin + this. Ours. */
const DETOUR_CLEAR = 70;
/** A strike worth stepping out of takes this much of the hero's life at a blow; it is looked for this
 *  far off, and a stampeding beast is stepped out of the way of this many seconds before it is there. */
const STRIKE_WORTH = 0.05;
/** What a monster holding a channel is worth over the others, as a target and to a spell. */
const CHANNEL_FIRST = 5;
const CHANNEL_WORTH = 3;
/** The Searing Blade's aura: whoever stands this near may be in the way to it, and a blow this close
 *  to landing is waited for before the walk. */
const AURA_LOOK = 700;
const AURA_SWING = 0.3;
const STRIKE_SIGHT = 1400;
const STRIKE_AHEAD = 1.1;

const pct = (u: SimUnit): number => (u.maxHp > 0 ? u.hp / u.maxHp : 1);

export class BalanceAi {
  private readonly brains: Brain[] = [];
  private port: BalancePort | null = null;
  private frame: SimUnit[] | null = null;
  // --- party-wide talk: said by ONE seat for all of them (`talkPass`)
  /** The pillar warnings given this day: 1 at `PILLAR_WARN`, 2 at `PILLAR_URGENT`. */
  private pillarWarned = 0;
  private pillarWarnDay = -1;
  private bossSaid = false;
  /** Whose turn it is to answer small talk, so four computers do not all say hi. */
  private replyTurn = 0;

  constructor(private readonly host: PlusHost) {}

  get active(): boolean {
    return this.brains.length > 0 && this.port !== null;
  }

  /** Hand over the script's doors. Called before the seats are added, and again after a load. */
  attach(port: BalancePort): void {
    this.port = port;
  }

  /** `_difficulty` is the lobby's and is deliberately unread — see `PLAY_AS`. */
  add(player: number, _difficulty: number, seed: number): void {
    if (this.brains.some((b) => b.player === player)) return;
    const stream = new Mulberry32Stream((seed ^ Math.imul(player + 11, 0x9e3779b1)) >>> 0);
    const rng = (): number => stream.next();
    const plus = plusProfile(PLAY_AS);
    const allied = (u: SimUnit): boolean => u.owner !== player && this.alliedSeat(player, u.owner);
    const hostile = (u: SimUnit): boolean => this.hostileTo(player, u);
    // A spell-heavy build never presses Mana Shield (rewards.ts `MANA_SHIELD`): refused here, at the
    // one door every press of its caster and its belt goes out by, so no rung of the ladder (it is a
    // PANIC button there) can reach it.
    const order = (cmd: Parameters<PlusHost["execute"]>[1]): boolean => {
      if (cmd.c === "cast" && this.isManaShield(cmd.unitId, cmd.code)) {
        const build = this.brains.find((b) => b.player === player)?.build;
        if (build && spellHeavy(build)) return false;
      }
      // Leaving, or stepping off something, it throws only what it can throw from where it stands: a
      // cast that has to be walked to is a hero turning round into what it is running from.
      if (cmd.c === "cast" && (cmd.targetId || cmd.x || cmd.y)) {
        const b = this.brains.find((o) => o.player === player);
        const u = this.host.world.units.get(cmd.unitId);
        const t = cmd.targetId ? this.host.world.units.get(cmd.targetId) : undefined;
        if (b && u && b.heroId === u.id) {
          const reach = this.castReach(u, cmd.code);
          const far = cmd.targetId !== u.id && reach > 0 && dist(u, t ?? { x: cmd.x, y: cmd.y }) > reach + u.radius + (t?.radius ?? 0);
          if (far && this.retreating(b)) return false;
          if (!far) b.castGiven = b.clock;
        }
      }
      return this.host.execute(player, cmd);
    };
    const view = {
      world: this.host.world, player, def: (id: string) => this.host.abilities.get(id), hostile, allied, order,
      // WHO A SPELL IS FOR (spells.ts): this map's own answer in place of a melee game's.
      refuses: (u: SimUnit, code: string, t: SimUnit): boolean => this.refuses(player, u, code, t),
      worth: (u: SimUnit, _code: string, t: SimUnit): number => spellWorth(t, this.spellFoes(player, u, t)) * (this.channelsHarm(t) ? CHANNEL_WORTH : 1),
      uncounted: (u: SimUnit, code: string, t: SimUnit): boolean => nearlyDead(t, this.spellFoes(player, u, t), this.blow(u, code)),
    };
    this.brains.push({
      player, plus, rng, stream, index: this.brains.length,
      clock: 0, thinkIn: rng() * THINK, castIn: rng() * plus.castPeriod,
      caster: new PlusCaster(view, plus, rng),
      // The belt is the melee Computer+'s: when to drink is the same question on every map. Its race
      // only picks a melee shopping list, which `beltPass` never reads.
      belt: new PlusItems({
        ...view,
        item: (id) => this.host.items.get(id),
        wares: (typeId) => this.host.tech.get(typeId).sellitems,
        gold: () => this.host.world.stashOf(player).gold,
      }, plus, "human"),
      build: null,
      heroId: 0, pickSeen: -1, peopleDoneAt: -1, pickDelay: 0, pickTried: new Map(),
      dialogId: 0, dialogAt: 0, learned: 0, abilityRun: 0, claimKnown: [], claimUntil: -1, claimSell: null,
      target: 0, targetAt: -Infinity, stance: "fight", chasedAt: -Infinity, kiteUntil: 0, kiteNext: 0, flight: newFlight(), walkSince: -1, castGiven: -Infinity, back: false, holdUntil: -1, holdRest: 0, holdIdle: -1, leadSince: -1, minionOrders: new Map(), blindSince: -1,
      orderKey: "", orderAt: -Infinity,
      pillarHealAt: 0, shopAt: 0, shopTried: new Map(),
      centre: null, wall: null,
      replies: [], spokeAt: -Infinity, announced: false, downSaid: false,
    });
  }

  /** The monsters in sight a spell of `u`'s could go to, `t` among them. */
  private spellFoes(player: number, u: SimUnit, t: SimUnit): SimUnit[] {
    const out = this.units().filter((f) => !f.building && !f.hidden && !f.invulnerable && !f.locust && !f.invisible
      && this.hostileTo(player, f) && dist(f, u) <= SPELL_LOOK && this.host.visible(player, f.x, f.y));
    return out.includes(t) ? out : [...out, t];
  }

  /** What `code` would take off a target, where its row says (casting.ts `nukeBurst`); else 0. */
  private blow(u: SimUnit, code: string): number {
    const ab = u.abilities.find((a) => a.code === code);
    const def = ab ? this.host.abilities.get(ab.id) : undefined;
    const lvl = ab && def ? def.levelData[Math.min(ab.level, def.levelData.length) - 1] : undefined;
    const n = lvl ? nukeBurst(code, lvl) : 0;
    return Number.isFinite(n) ? n : 0;
  }

  /** Will this seat not spend `code` on `t`? A spell wasted on it (spells.ts) — and, while the hero is
   *  walking away from something, one it would have to walk back in to throw. */
  private refuses(player: number, u: SimUnit, code: string, t: SimUnit): boolean {
    if (!this.hostileTo(player, t)) return false;
    if (wastedOn(t, this.spellFoes(player, u, t), this.blow(u, code))) return true;
    const b = this.brains.find((o) => o.player === player);
    return !!b && b.heroId === u.id && this.retreating(b) && dist(u, t) > this.castReach(u, code) + u.radius + t.radius;
  }

  /** Is the hero on its way out, or stepping off something? */
  private retreating(b: Brain): boolean {
    return b.stance !== "fight" || b.clock < b.kiteUntil || b.walkSince >= 0;
  }

  private castReach(u: SimUnit, code: string): number {
    const ab = u.abilities.find((a) => a.code === code);
    const def = ab ? this.host.abilities.get(ab.id) : undefined;
    return ab && def ? def.levelData[Math.min(ab.level, def.levelData.length) - 1]?.castRange ?? 0 : 0;
  }

  /** Is `code` on this unit Mana Shield — the Naga's `ANms`, or any ability the map NAMES so? */
  private isManaShield(unitId: number, code: string): boolean {
    if (code === "ANms") return true;
    const ab = this.host.world.units.get(unitId)?.abilities.find((a) => a.code === code);
    return !!ab && MANA_SHIELD.test(this.host.abilities.get(ab.id)?.name ?? "");
  }

  // ==========================================================================================
  //  Talk (chat.ts)
  // ==========================================================================================

  /**
   * A line was said and `recipients` heard it. Only a PERSON of the party is answered — never one of
   * these seats, so two computers cannot answer each other for ever — and nothing is done HERE, in
   * the middle of chat delivery: the ask is parked on each answering seat and read on its own clock.
   * A line that names a computer's hero ("mountain king help") is for that one; small talk is
   * answered by ONE seat in turn; "help", "status" and "build" by every seat it was for.
   */
  heard(line: ChatLine, recipients: readonly number[]): void {
    if (this.brains.some((b) => b.player === line.from)) return;
    const ask = readLine(line.text);
    if (!ask) return;
    const party = this.brains.filter((b) => recipients.includes(b.player) && this.alliedSeat(b.player, line.from) && b.heroId);
    if (!party.length) return;
    const said = plain(line.text).toLowerCase();
    const named = party.filter((b) => {
      const hero = this.host.world.units.get(b.heroId);
      const name = hero ? plain(this.host.registry.get(hero.typeId)?.name ?? "").toLowerCase() : "";
      return !!name && said.includes(name);
    });
    let to = named.length ? named : party;
    if (ask === "hello" || ask === "thanks" || ask === "praise") to = [to[this.replyTurn++ % to.length]];
    to.forEach((b, turn) => b.replies.push({ at: b.clock + REPLY_DELAY + turn * REPLY_STAGGER, ask }));
  }

  /** Say what is due. A HELP is also done: the hero holds the pillar for `HELP_HOLD`. */
  private replyPass(b: Brain): void {
    if (!b.replies.length) return;
    const due = b.replies.filter((r) => r.at <= b.clock);
    if (!due.length) return;
    b.replies = b.replies.filter((r) => r.at > b.clock);
    for (const r of due) {
      const text = r.text ?? this.answer(b, r.ask!);
      if (text) this.host.say(b.player, text, "allies");
    }
  }

  private answer(b: Brain, ask: Heard): string | null {
    const hero = this.host.world.units.get(b.heroId);
    switch (ask) {
      case "help":
        b.holdUntil = b.clock + HELP_HOLD;
        b.holdRest = 0;
        return pickLine(HELP_LINES, b.rng);
      case "status":
        if (!hero || hero.hp <= 0) return "im dead atm";
        return statusLine(pct(hero), hero.maxMana > 0 ? hero.mana / hero.maxMana : null, this.port?.num(WAVE_GLOBAL) ?? 0);
      case "build": return b.build ? buildLine(b.build) : null;
      case "thanks": return pickLine(THANKS_LINES, b.rng);
      case "praise": return pickLine(PRAISE_LINES, b.rng);
      case "hello": return pickLine(HELLO_LINES, b.rng);
    }
  }

  /** Say `text` `delay` seconds from now. */
  private later(b: Brain, text: string, delay: number): void {
    b.replies.push({ at: b.clock + delay, text });
  }

  /** Said on its own account, `TALK_GAP` apart unless `urgent`. */
  private speak(b: Brain, text: string, urgent = false): void {
    if (!urgent && b.clock - b.spokeAt < TALK_GAP) return;
    b.spokeAt = b.clock;
    this.later(b, text, 0);
  }

  /**
   * What is worth TELLING the party, briefly: what this seat plays (once), that it is backing off or
   * down, and — by ONE seat for all of them, the first with a living hero — that the pillar is going
   * down or the boss is up. Everything else the script already says to everybody.
   */
  private talkPass(b: Brain, hero: SimUnit | null, pillar: SimUnit | null): void {
    if (hero && b.build && !b.announced) {
      b.announced = true;
      this.later(b, announceLine(b.build), ANNOUNCE_DELAY + b.index * REPLY_STAGGER * 2);
    }
    if (!hero) {
      // DEAD, not merely out of sight: a body the script has hidden between days still has its life.
      const body = b.heroId ? this.host.world.units.get(b.heroId) : undefined;
      if (b.heroId && !b.downSaid && (!body || body.hp <= 0)) {
        b.downSaid = true;
        this.speak(b, pickLine(DEAD_LINES, b.rng), true);
      }
      return;
    }
    b.downSaid = false;
    if (b.stance !== "fight" && pct(hero) < LOW_HP_SAY && b.clock - b.spokeAt >= LOW_HP_GAP) this.speak(b, pickLine(LOW_HP_LINES, b.rng));
    if (this.brains.find((o) => o.heroId && this.host.world.units.get(o.heroId)?.hp) !== b) return;
    if (pillar) {
      const day = this.port?.num(WAVE_GLOBAL) ?? 0;
      if (day !== this.pillarWarnDay) {
        this.pillarWarnDay = day;
        this.pillarWarned = 0;
      }
      const hp = pct(pillar);
      const level = hp < PILLAR_URGENT ? 2 : hp < PILLAR_WARN ? 1 : 0;
      if (level > this.pillarWarned) {
        this.pillarWarned = level;
        this.speak(b, pillarLine(hp), true);
      }
    } else if (!this.bossSaid && this.endBoss()) {
      this.bossSaid = true;
      this.speak(b, pickLine(BOSS_LINES, b.rng), true);
    }
  }

  reset(): void {
    this.pillarWarned = 0;
    this.pillarWarnDay = -1;
    this.bossSaid = false;
    this.brains.length = 0;
    this.port = null;
  }

  tick(dt: number): void {
    this.frame = null;
    for (const b of this.brains) {
      b.clock += dt;
      this.replyPass(b);
      b.thinkIn -= dt;
      b.castIn -= dt;
      if (b.thinkIn > 0) continue;
      b.thinkIn = THINK;
      this.think(b);
    }
  }

  // ==========================================================================================
  //  One pass
  // ==========================================================================================

  private think(b: Brain): void {
    const hero = this.heroOf(b.player);
    if (hero) {
      b.heroId = hero.id;
      if (!b.build) b.build = this.chooseBuild(b, hero);
    }
    this.talkPass(b, hero, this.pillar(b.player));
    const pillar = this.pillar(b.player);
    if (pillar) b.centre = { x: pillar.x, y: pillar.y };
    b.wall = pillar ? b.centre : null;
    // A dialog is answered whether or not the hero is standing: the reward at the end of a day is
    // shown to a seat whose hero fell in it, a second before the script brings the hero back.
    this.dialogPass(b, hero, pillar);
    if (!hero) return void this.pickPass(b, pillar);
    this.learnPass(b, hero);
    // No pillar: the ending has taken it (map.ts `END_BOSS_GLOBAL`). With the boss up there is a
    // fight to win round the spot it stood on; without one — the beats of the ending either side of
    // it — there is nothing to hold and nothing to fight.
    const boss = pillar ? null : this.endBoss();
    const home = b.centre;
    if (!home || (!pillar && !boss)) return;
    const s = this.sense(b);
    b.back = !!b.build && standsBack(spellHeavy(b.build), hero, s.heroes);
    s.aura = this.auraWay(b, hero, s);
    this.itemPass(b, hero, s);
    this.activePass(b, hero, s);
    if (pillar) this.pillarHealPass(b, pillar, s);
    if (b.castIn <= 0) {
      b.castIn = b.plus.castPeriod;
      b.caster.pass(b.clock, { holdsPortal: () => false, home, fightAim: this.comingFight(hero, home, s), freeFriends: true,
        // Out of the fight for its life: a channel would hold it there, so none is begun. And nothing at
        // all on its way to an aura: a cast a step would spend the three seconds it has.
        holds: (u, code) => u.id === hero.id && (b.stance !== "fight" ? isChanneled(code) : !!s.aura) });
      const ctx: ItemCtx = { home, losing: b.stance !== "fight", portalWorthIt: false, creeping: false, mayShop: false };
      b.belt.beltPass(ctx);
    }
    if (pillar) this.holdPass(b, hero, pillar, s);
    // Its summons and illusions are ordered every pass, whatever the hero itself goes on to do.
    this.minionPass(b, hero, home, pillar, s);
    // Getting out comes before everything, a cast in the hand included: out of a trap, back inside
    // the wall, and away from what is killing it.
    if (this.strikePass(b, hero, s)) return;
    if (this.hazardPass(b, hero, home, pillar, s)) return;
    if (pillar && this.wallPass(b, hero, pillar)) return;
    if (this.survivePass(b, hero, home, pillar, s)) return;
    // A cast winding up or a channel held is left alone: walking two steps to a post is how a hero
    // throws its Blizzard away.
    if (hero.order === "cast") return;
    if (boss) return void this.bossPass(b, hero, boss, home, s);
    if (!pillar) return;
    if (this.fightPass(b, hero, pillar, s)) return;
    if (s.waveOn) return void this.searchPass(b, hero, pillar);
    b.blindSince = -1;
    if (this.lootPass(b, hero, pillar)) return;
    if (this.shopPass(b, hero, pillar)) return;
    this.postPass(b, hero, pillar);
  }

  // --- who is where ------------------------------------------------------------------------

  private units(): SimUnit[] {
    if (this.frame) return this.frame;
    const out: SimUnit[] = [];
    for (const u of this.host.world.units.values()) if (u.hp > 0 && !u.vanished) out.push(u);
    return (this.frame = out);
  }

  /** A seat of the party: a hero seat that is this one or allied with it. */
  private alliedSeat(player: number, other: number): boolean {
    return isHeroSeat(other) && (other === player || this.host.coAllied(player, other));
  }

  /** The monsters' — by ALLIANCE, never by seat number: v1.24 has one enemy player (20) and v1.30
   *  five, and a version that moves them is still read right. */
  private hostileTo(player: number, u: SimUnit): boolean {
    if (u.hp <= 0 || u.neutralPassive || u.owner === player || u.owner < 0) return false;
    return !this.host.coAllied(player, u.owner);
  }

  /** A seat's living hero. (An illusion of it — Mirror Image is one of the map's abilities — is not.) */
  private heroOf(player: number): SimUnit | null {
    for (const u of this.units()) if (u.owner === player && u.isHero && !u.isIllusion) return u;
    return null;
  }

  /**
   * THE PILLAR: the unit the script itself calls the draft's building, then the editor's name for
   * it, then its type, and last anything allied that keeps a shop — so a version that renames all
   * three still has one (map.ts `PILLAR_GLOBALS`).
   */
  private pillar(player: number): SimUnit | null {
    const world = this.host.world;
    for (const g of PILLAR_GLOBALS) {
      const u = world.units.get(this.port?.unit(g.name, g.index) ?? 0);
      if (u && u.hp > 0) return u;
    }
    let shop: SimUnit | null = null;
    for (const u of this.units()) {
      if (u.typeId === PILLAR_TYPE) return u;
      if (!shop && u.building && !this.hostileTo(player, u) && !u.neutralPassive && world.isShopUnit(u.id)) shop = u;
    }
    return shop;
  }

  /** The END BOSS, while it is up: the unit the script keeps in `udg_end_boss` (both copies). */
  private endBoss(): SimUnit | null {
    const u = this.host.world.units.get(this.port?.unit(END_BOSS_GLOBAL) ?? 0);
    return u && u.hp > 0 && !u.vanished ? u : null;
  }

  /** The seats PEOPLE play: the lobby's playing hero seats on this side that no computer of ours has. */
  private people(b: Brain): number[] {
    const out: number[] = [];
    for (const s of this.host.startLocations()) {
      if (s.player === b.player || !this.alliedSeat(b.player, s.player)) continue;
      if (this.brains.some((o) => o.player === s.player) || this.host.playerOut?.(s.player)) continue;
      out.push(s.player);
    }
    return out;
  }

  private sense(b: Brain): Sense {
    const s: Sense = { foes: [], waveOn: false, heroes: [], minions: [], hazards: [], strikes: this.incoming(b), aura: null };
    const ability = (id: string) => this.host.abilities.get(id);
    for (const u of this.units()) {
      if (u.hidden) continue;
      if (this.hostileTo(b.player, u)) {
        if (u.building) continue;
        // A trap is not a monster: it cannot be hit, only avoided — and only once it is seen.
        const r = hazardOf(u, ability);
        if (r > 0) {
          if (this.host.visible(b.player, u.x, u.y)) s.hazards.push({ x: u.x, y: u.y, r });
          continue;
        }
        // That a day is being fought is no secret — the script says so to everybody ("Week: 2
        // Day: 3") and turns the sky to noon — but WHERE its monsters are is only what is seen.
        s.waveOn = true;
        if (u.invulnerable || u.invisible || !this.host.visible(b.player, u.x, u.y)) continue;
        s.foes.push(u);
      } else if (u.isHero && !u.isIllusion && this.alliedSeat(b.player, u.owner)) s.heroes.push(u);
      else if (isMinion(u, b.player)) s.minions.push(u);
    }
    return s;
  }

  /** Is it holding a channel that hurts? Killing or stunning it is what ends the spell. */
  private channelsHarm(f: SimUnit): boolean {
    return (this.port?.num(SPELL_FACTOR_GLOBAL) ?? 1) > 0 && this.host.world.holdsChannel(f.id);
  }

  /** The spells coming down round this seat's hero, as far as it can see: none where the script takes
   *  their damage off again (`SPELL_FACTOR_GLOBAL`), and none too small to walk away from. */
  private incoming(b: Brain): Strike[] {
    const hero = this.host.world.units.get(b.heroId);
    if (!hero || (this.port?.num(SPELL_FACTOR_GLOBAL) ?? 1) <= 0) return [];
    const out: Strike[] = [];
    for (const s of this.host.world.strikesOn(hero)) {
      if (s.damage < hero.maxHp * STRIKE_WORTH || dist(s, hero) > STRIKE_SIGHT || !this.host.visible(b.player, s.x, s.y)) continue;
      out.push({ x: s.x, y: s.y, r: s.r, ...(s.speed ? { dirX: s.dirX, dirY: s.dirY, len: s.speed * STRIKE_AHEAD } : {}) });
    }
    return out;
  }

  // --- the pick ------------------------------------------------------------------------------

  /**
   * PICK A HERO the way a person does: buy it off the pillar's shelf (`Trig_start_Actions` stocks
   * eight; the seat's `h000` dummy standing at the pillar is the patron that makes the sale legal).
   *
   * AFTER THE PEOPLE — the developer's rule: a computer must not take the hero a person was about
   * to click, so it waits until every person on the party has one. Only `PICK_PATIENCE` seconds,
   * though: the script's own timer hands a hero to every seat still without one at 30
   * (`Trig_endpick_Actions`), and a computer that waited past it would have its hero picked for it.
   * Then one computer at a time, a beat apart, each taking a primary attribute the party is short of.
   */
  private pickPass(b: Brain, pillar: SimUnit | null): void {
    if (b.heroId || !pillar) return; // it had a hero and the hero fell: the script brings it back
    const world = this.host.world;
    const shelf = world.stockedUnits(pillar.id).filter((id) => world.shopStock(pillar.id, id) > 0 && this.host.registry.get(id)?.isHero);
    if (!shelf.length) return;
    if (b.pickSeen < 0) {
      b.pickSeen = b.clock;
      b.pickDelay = 1.2 + b.index * 1.6 + b.rng() * 1.2;
    }
    const waiting = this.people(b).some((p) => !this.units().some((u) => u.owner === p && u.isHero));
    if (waiting && b.clock - b.pickSeen < PICK_PATIENCE) {
      b.peopleDoneAt = -1;
      return;
    }
    if (b.peopleDoneAt < 0) b.peopleDoneAt = b.clock;
    if (b.clock - b.peopleDoneAt < b.pickDelay) return;
    // What the party already has, by primary attribute.
    const have = new Map<PrimaryAttribute, number>();
    for (const u of this.units()) {
      if (!u.isHero || u.isIllusion || !this.alliedSeat(b.player, u.owner)) continue;
      const p = this.host.registry.get(u.typeId)?.primaryAttr ?? PrimaryAttribute.None;
      have.set(p, (have.get(p) ?? 0) + 1);
    }
    const ready = shelf.filter((id) => b.clock - (b.pickTried.get(id) ?? -Infinity) > 3);
    if (!ready.length) return;
    const score = (id: string): number => -(have.get(this.host.registry.get(id)?.primaryAttr ?? PrimaryAttribute.None) ?? 0) * 10 + b.rng() * 6;
    const scored = ready.map((id) => ({ id, v: score(id) })).sort((x, y) => y.v - x.v);
    const pick = scored[0].id;
    b.pickTried.set(pick, b.clock);
    this.host.execute(b.player, { c: "train", buildingId: pillar.id, unitId: pick });
  }

  /**
   * WHAT IT IS GOING TO BE (rewards.ts `Build`) — off the hero it got, with a roll, and stepping
   * aside from a build another computer already took: the brief asks for different kinds of build,
   * and four computers that all read "strength hero → bruiser" are one build four times.
   */
  private chooseBuild(b: Brain, hero: SimUnit): Build {
    const primary = this.host.registry.get(hero.typeId)?.primaryAttr ?? PrimaryAttribute.None;
    const ranged = (hero.weapon?.range ?? 100) >= KITE_RANGE;
    const order: Build[] =
      primary === PrimaryAttribute.Intelligence ? ["caster", "summoner", "striker"]
      : primary === PrimaryAttribute.Agility ? ["striker", "summoner", "bruiser"]
      : ["bruiser", "striker", "summoner"];
    // A hero that shoots does not stand in front.
    const options = ranged ? order.filter((o) => o !== "bruiser") : order;
    const taken = new Set(this.brains.filter((o) => o !== b && o.build).map((o) => o.build));
    const roll = b.rng();
    const first = roll < 0.62 ? options[0] : roll < 0.86 ? options[1] : options[options.length - 1];
    if (!taken.has(first)) return first;
    return options.find((o) => !taken.has(o)) ?? first;
  }

  /** Spend skill points, should a version of the map leave a hero any (v1.24 and v1.30 hand out
   *  abilities through the dialog instead, and a hero's own list is empty). */
  private learnPass(b: Brain, hero: SimUnit): void {
    if (hero.skillPoints <= 0) return;
    for (const id of this.host.registry.get(hero.typeId)?.heroAbilities ?? []) {
      if (this.host.execute(b.player, { c: "learnskill", unitId: hero.id, abilityId: id })) return;
    }
  }

  // --- dialogs -------------------------------------------------------------------------------

  /**
   * ANSWER THE DIALOG on the seat's screen — "Choose Starting Spell", "Choose a reward", "Vote for
   * Difficulty" — as a person does: read it for a moment, then click the button the build wants
   * (rewards.ts). The script waits on every seat's answer before the next day starts
   * (`udg_ChoosePlayers`), so a computer that never clicked would hold the whole party in the
   * dialog for ever; one that clicked at once would have chosen before a person had read theirs.
   */
  private dialogPass(b: Brain, hero: SimUnit | null, pillar: SimUnit | null): void {
    const port = this.port;
    const d = port?.dialog(b.player);
    if (!port || !d || !d.buttons.length) {
      b.dialogId = 0;
      return;
    }
    if (b.dialogId !== d.id) {
      b.dialogId = d.id;
      b.dialogAt = b.clock + DIALOG_READ + b.rng() * DIALOG_SPREAD;
    }
    if (b.clock < b.dialogAt) return;
    const ctx: RewardCtx = {
      build: b.build ?? "bruiser",
      wave: port.num(WAVE_GLOBAL) ?? 0,
      pillarHp: pillar ? pct(pillar) : 1,
      hasMana: !!hero && hero.maxMana > 0,
      summons: hero ? hero.abilities.filter((a) => isSummonName(this.host.abilities.get(a.id)?.name ?? "")).length : 0,
      learned: b.learned,
      hasDispel: !!hero && hero.abilities.some((a) => a.level > 0 && DISPEL.test(plain(this.host.abilities.get(a.id)?.name ?? ""))),
      abilityRun: b.abilityRun,
      itemRoom: (name, count) => (hero && pillar && b.build ? this.rewardRoom(hero, pillar, b.build, name, count) !== false : null),
    };
    const choice = chooseReward(d.buttons, ctx, b.rng);
    if (!choice) return;
    // Nothing is SAID about the pick: the map already prints every learn and reward (the developer,
    // 2026-12-16 — "we already know that").
    if (isLearnReward(choice.text)) b.learned++;
    b.abilityRun = isAbilityReward(choice.text) ? b.abilityRun + 1 : 0;
    // What the choice puts on the ground is this seat's: a "x2 Tome of Power" is made in the item
    // rect by the pillar (`CreateItemLoc('tkno', GetRectCenter(gg_rct_item_spawn))`), and so is an
    // item reward the hero's bag had no room for.
    b.claimKnown = [...this.host.world.items.keys()];
    b.claimUntil = b.clock + CLAIM_TIME;
    // An item reward for a full bag: remember which slot pays for it (`lootPass` sells it).
    const item = rewardItem(choice.text);
    const room = hero && pillar && b.build ? this.rewardRoom(hero, pillar, b.build, item.name, item.count) : null;
    b.claimSell = room && typeof room === "object" ? room : null;
    b.dialogId = 0;
    port.clickDialog(b.player, d.id, choice.id);
  }

  // --- what it carries ---------------------------------------------------------------------

  /**
   * THE ROAST AND THE VIAL. Every hero is handed a Shimmerglaze Roast and a Vial of Mana when it is
   * picked (`Nick_Monitor_Heroes`), and neither is spent by being used — the roast's charge is put
   * straight back (`Item_Used`: `SetItemCharges(…, charges + 1)`), the vial is an Artifact with a
   * twenty-second cooldown. So the only cost of pressing one is the cooldown, and the rule is the
   * simplest there is: press it as soon as the bar has room for all of what it gives — and, for the
   * roast, at once when the hero is in real trouble, room or not.
   *
   * What it gives is read off the item's own ability row (`DataA`: Hit Points / Mana Points Gained,
   * which `Item_Stack` rewrites to 100 × the stack), never assumed.
   */
  private itemPass(b: Brain, hero: SimUnit, s: Sense): void {
    if (hero.stunned || this.host.world.holdsChannel(hero.id)) return;
    for (let slot = 0; slot < hero.inventory.length; slot++) {
      const held = hero.inventory[slot];
      const def = held ? this.host.items.get(held.itemId) : undefined;
      if (!held || !def) continue;
      const kind = this.consumable(def);
      if (!kind) continue;
      if (this.host.world.itemReadyError(hero.id, slot) !== null) continue;
      const gives = this.gives(held.id, def, held.charges);
      if (kind === "heal") {
        const missing = hero.maxHp - hero.hp;
        const trouble = s.waveOn && pct(hero) < 0.45;
        if (missing < gives * 0.9 && !trouble) continue;
      } else {
        if (hero.maxMana <= 0 || hero.maxMana - hero.mana < gives * 0.9) continue;
      }
      if (this.host.execute(b.player, { c: "useitem", unitId: hero.id, slot, targetId: 0, x: hero.x, y: hero.y })) return;
    }
  }

  /**
   * EVERYTHING ELSE IT CAN PRESS (items.ts `activeOf`): the potions, staves, gauntlets and totems the
   * shared belt has no card for. One a pass, at the moment its kind is for (`pressNow`), aimed as a
   * spell is — the strongest in reach, or the spot that catches the most — and only at what is in
   * reach already: an item never walks the hero anywhere.
   */
  private activePass(b: Brain, hero: SimUnit, s: Sense): void {
    const world = this.host.world;
    if (hero.stunned || hero.invulnerable || world.holdsChannel(hero.id) || world.isWindingUp(hero.id)) return;
    const near = s.foes.filter((f) => dist(f, hero) <= DANGER_REACH);
    const t = hero.order === "attack" ? near.find((f) => f.id === hero.targetId) : undefined;
    const moment: ActiveMoment = {
      hp: pct(hero), mana: hero.maxMana > 0 ? hero.mana / hero.maxMana : 0,
      fighting: b.stance === "fight", back: b.back,
      swinging: !!t && dist(t, hero) <= (hero.weapon?.range ?? 100) + hero.radius + t.radius + 40,
      onMe: near.filter((f) => f.targetId === hero.id).length,
      close: near.filter((f) => dist(f, hero) <= 300).length,
      near: near.length,
      casters: near.some(liveCaster),
    };
    for (let slot = 0; slot < hero.inventory.length; slot++) {
      const held = hero.inventory[slot];
      const def = held ? this.host.items.get(held.itemId) : undefined;
      if (!held || !def || this.consumable(def) || b.belt.scripted(def) || world.itemReadyError(hero.id, slot) !== null) continue;
      const use = activeOf(def, (id) => world.itemAbilityDefOf(held.id, id) ?? this.host.abilities.get(id));
      if (!use || !pressNow(use.kind, moment)) continue;
      const lvl = use.ad.levelData[0];
      const reach = lvl?.castRange || 600;
      let at: Pt = hero;
      let target = 0;
      if (use.ad.target === "unit") {
        const can = near.filter((f) => dist(f, hero) <= reach && !wastedOn(f, near) && world.itemUseError(hero.id, slot, f.id) === null);
        if (!can.length) continue;
        const best = can.reduce((x, y) => (spellWorth(y, near) > spellWorth(x, near) ? y : x));
        at = best;
        target = best.id;
      } else if (use.ad.target === "point") {
        const area = lvl?.area || 150;
        const caught = (p: Pt): number => near.reduce((n, f) => n + (dist(f, p) <= area + f.radius && !nearlyDead(f, near) ? spellWorth(f, near) : 0), 0);
        const can = near.filter((f) => dist(f, hero) <= reach);
        if (!can.length) continue;
        const best = can.reduce((x, y) => (caught(y) > caught(x) ? y : x));
        const n = near.filter((f) => dist(f, best) <= area + f.radius).length;
        if (use.kind !== "summon" && n < Math.min(BURST_CATCH, near.length) && wastedOn(best, near)) continue;
        at = best;
      }
      if (this.host.execute(b.player, { c: "useitem", unitId: hero.id, slot, targetId: target, x: at.x, y: at.y })) return;
    }
  }

  /**
   * THE PILLAR'S OWN HEAL — `A0PD`, a Replenish (`Arpl`) the script gives it once the draft is over
   * (`Trig_afterpick_Actions`) and re-levels every day: 20 of the pillar's 100 mana for a burst of
   * life to every friendly unit within 800. It is a button on the pillar's card, pressed by whoever
   * may command the pillar — the seat that owns it — and a computer in that seat presses it as a
   * person does: when a hero in its reach is in real trouble, or two are hurt, and never for a
   * scratch (five presses empty it, and its mana comes back at a quarter of a point a second).
   *
   * Asked of EVERY seat and left to `execute` to refuse: who may command the pillar is the map's to
   * say (v1.24 makes it Player(0)'s alone), and a version that shares it is then covered unasked.
   */
  private pillarHealPass(b: Brain, pillar: SimUnit, s: Sense): void {
    if (!s.waveOn || b.clock < b.pillarHealAt) return;
    b.pillarHealAt = b.clock + PILLAR_HEAL_LOOK;
    const ab = pillar.abilities.find((a) => this.host.abilities.get(a.id)?.code === PILLAR_HEAL_CODE);
    const def = ab ? this.host.abilities.get(ab.id) : undefined;
    const lvl = ab && def ? def.levelData[Math.min(ab.level, def.levelData.length) - 1] : undefined;
    if (!ab || !lvl || pillar.mana < lvl.cost) return;
    const reach = lvl.area > 0 ? lvl.area : PILLAR_HEAL_REACH;
    const near = s.heroes.filter((h) => dist(h, pillar) <= reach);
    const trouble = near.filter((h) => pct(h) < 0.5).length;
    const hurt = near.filter((h) => pct(h) < 0.75).length;
    if (trouble < 1 && hurt < 2) return;
    if (this.host.world.castUseError(pillar.id, ab.code) !== null) return;
    const ok = this.host.execute(b.player, { c: "cast", unitId: pillar.id, code: ab.code, targetId: 0, x: pillar.x, y: pillar.y, queued: false });
    // Refused: the pillar is not this seat's to command. Asked again much later, in case the map
    // has shared it since, rather than four times a second for the rest of the match.
    b.pillarHealAt = b.clock + (ok ? PILLAR_HEAL_GAP : PILLAR_HEAL_REFUSED);
  }

  private consumable(def: ItemDef): Consumable | null {
    return consumableOf(def, (id) => this.host.abilities.get(id)?.code);
  }

  /** What a heal or mana item restores per press: its ability's `DataA` at this ITEM's own level
   *  (the map sets it per item instance), else the base row's × the stack. */
  private gives(itemEntity: number, def: ItemDef, charges: number): number {
    for (const id of this.host.world.itemAbilitiesOf({ id: itemEntity, itemId: def.id })) {
      const ad = this.host.world.itemAbilityDefOf(itemEntity, id) ?? this.host.abilities.get(id);
      const a = ad?.levelData[0]?.data[0];
      if (a && Number.isFinite(a) && a > 0) return Math.max(a, def.stackMax > 1 ? a * Math.max(1, charges) : a);
    }
    return 100;
  }

  // --- staying alive -------------------------------------------------------------------------

  /**
   * SURVIVE. Two different things, and the second is the brief's "kite away":
   *
   *  - LEAVE THE FIGHT when it is hurt and the monsters are ON IT (front.ts `stanceOf`), a step at
   *    a time to the safest ground in reach (`safeSpot`): the side of the pillar the monsters are
   *    not on, inside the pillar's own heal. With every monster busy on somebody else it stays, or
   *    comes back at a quarter of its life; under a tenth it runs whatever they are doing. The LAST
   *    hero standing leaves sooner and comes back later, because the map ends with it.
   *  - KITE: a hero with a ranged weapon does not stand and trade with a melee monster. A MAGE that
   *    is not the party's tank (front.ts `standsBack`) walks whenever its weapon is not ready and
   *    shoots when it is (`mageWalks`). Any other steps off for `KITE_TIME`, and then has `KITE_GAP`
   *    to shoot before it steps again. A MELEE hero does it only when it is hurt and has a minion
   *    beside the monster to leave it with (`HANDOVER_HP`).
   *
   * A CAST IN THE HAND IS NOT WALKED OUT OF: the caster has just chosen it for a hero on its way out
   * (`refuses`: nothing it would walk back in for), a wind-up is a fraction of a second, and the step
   * goes on after it. Only the walk UP to a cast is dropped, and a channel once the hero is leaving.
   *
   * Between days a hero is invulnerable (`Trig_waves_Actions` adds `Avul`) and nothing here runs.
   */
  private survivePass(b: Brain, hero: SimUnit, home: Pt, pillar: SimUnit | null, s: Sense): boolean {
    if (!s.foes.length || hero.invulnerable) {
      b.stance = "fight";
      b.kiteUntil = 0;
      b.walkSince = -1;
      return this.auraPass(b, hero, s);
    }
    const world = this.host.world;
    const hp = pct(hero);
    const aimed = s.foes.filter((f) => f.targetId === hero.id && dist(f, hero) <= (f.weapon?.range ?? 100) + THREAT_AIMED);
    const close = s.foes.filter((f) => dist(f, hero) <= THREAT_NEAR);
    const threat = aimed.length > 0 || close.length > 0;
    const near = s.foes.filter((f) => dist(f, hero) <= DANGER_REACH);
    if (near.some((f) => f.targetId === hero.id)) b.chasedAt = b.clock;
    b.stance = stanceOf({
      hp, was: b.stance, last: s.heroes.length <= 1, mage: b.back,
      aimed: aimed.length > 0,
      chased: b.clock - b.chasedAt < CALM,
      loose: near.some((f) => !f.targetId && dist(f, hero) <= LOOSE_REACH),
      near: near.length > 0,
    });
    if (b.stance !== "fight") {
      b.leadSince = -1;
      b.walkSince = -1;
      if (this.midCast(b, hero, b.stance === "back" && !aimed.length)) return true;
      // Out of everything's reach already: stand and let the roast, the pillar and the regen work
      // rather than walk off the far side of the arena. Once standing, a little nearer is still far
      // enough — one line for both was a hero stepping off and stopping on it for ever.
      const spare = hero.order === "hold" ? 170 : 300;
      if (!threat && near.every((f) => dist(f, hero) > (f.weapon?.range ?? 100) + spare)) return this.holdStill(b, hero);
      return this.runFrom(b, hero, near, home, pillar, s.hazards);
    }
    if (this.auraPass(b, hero, s)) return true;
    const reach = hero.weapon?.range ?? 100;
    const shoots = reach >= KITE_RANGE;
    if (b.back) {
      // Who it steps off: a melee monster that is after it, or one with nobody in hand beside it.
      const gapTo = (f: SimUnit): number => dist(f, hero) - (f.weapon?.range ?? 100) - f.radius - hero.radius;
      const on = near.filter((f) => (f.weapon?.range ?? 100) <= 200 && (f.targetId === hero.id || (!f.targetId && gapTo(f) < 150)) && gapTo(f) < MAGE_GAP);
      const gap = on.reduce((g, f) => Math.min(g, gapTo(f)), Infinity);
      const walked = b.walkSince < 0 ? 0 : b.clock - b.walkSince;
      // A mage with a melee weapon has no shot to stop for: it walks, and its spells do the work.
      const ready = shoots && hero.cooldownLeft <= THINK && !!hero.weapon;
      if (on.length && !this.midCast(b, hero, true) && mageWalks({ gap, ready, swinging: hero.swingLeft >= 0, walked })) {
        if (b.walkSince < 0) b.walkSince = b.clock;
        if (this.runFrom(b, hero, near, home, pillar, s.hazards)) return true;
      }
      // It stops to shoot whatever is in reach — its legs are for getting away, not for closing in.
      if (on.length && shoots) {
        if (hero.swingLeft >= 0 || this.midCast(b, hero, true)) return true;
        const can = near.filter((f) => dist(f, hero) <= reach + hero.radius + f.radius && world.canAttack(hero, f));
        if (can.length) {
          const t = can.find((f) => f.id === b.target) ?? can.reduce((x, y) => (dist(x, hero) <= dist(y, hero) ? x : y));
          if (b.walkSince >= 0 && hero.cooldownLeft <= 0 && hero.order === "attack") b.walkSince = b.clock;
          this.attack(b, hero, t, s);
          return true;
        }
      }
      b.walkSince = -1;
      return false;
    }
    b.walkSince = -1;
    if (!shoots && hp >= HANDOVER_HP) return false;
    const onMe = aimed.filter((f) => (f.weapon?.range ?? 100) <= 200 && dist(f, hero) <= KITE_CLOSE
      && (shoots || s.minions.some((m) => dist(m, f) <= HANDOVER_REACH)));
    if (b.clock < b.kiteUntil) {
      if (!onMe.length) {
        b.kiteUntil = 0;
        return false;
      }
      return this.midCast(b, hero, true) || this.runFrom(b, hero, near, home, pillar, s.hazards);
    }
    if (!onMe.length || b.clock < b.kiteNext || hero.swingLeft >= 0 || this.midCast(b, hero, true)) return false;
    b.kiteUntil = b.clock + KITE_TIME;
    b.kiteNext = b.kiteUntil + (shoots ? KITE_GAP : HANDOVER_GAP);
    return this.runFrom(b, hero, near, home, pillar, s.hazards);
  }

  /**
   * THE WAY TO ITS FIRE AURA (aura.ts; map.ts `AURA_GLOBAL`), or null: there is none, it burns out
   * first, or the way is not clear — of bodies, of cliffs, of a trap, of a spell about to land.
   */
  private auraWay(b: Brain, hero: SimUnit, s: Sense): Pt | null {
    const aura = this.host.world.units.get(this.port?.unit(AURA_GLOBAL, b.player + 1) ?? 0);
    if (!aura || aura.hp <= 0 || aura.vanished || aura.summonLeft <= 0 || hero.stunned) return null;
    if (b.wall && dist(aura, b.wall) > WALL_KEEP) return null;
    if (intoStrike(s.strikes, hero, aura) || s.strikes.some((k) => strikes(k, aura))) return null;
    // A mage that keeps out of the front does not walk into a melee monster's arms for a blow. (One that
    // shoots reaches it here as well as there.)
    if (b.back && s.foes.some((f) => (f.weapon?.range ?? 100) <= 200 && dist(f, aura) <= (f.weapon?.range ?? 100) + f.radius + hero.radius)) return null;
    const things = this.units()
      .filter((u) => u.id !== hero.id && u.id !== aura.id && !u.building && !u.flying && !u.locust && !u.hidden && u.radius > 0
        && dist(u, hero) <= AURA_LOOK && (!this.hostileTo(b.player, u) || this.host.visible(b.player, u.x, u.y)))
      .map((u) => ({ x: u.x, y: u.y, r: u.radius }))
      .concat(s.hazards.map((h) => ({ x: h.x, y: h.y, r: h.r + HAZARD_MARGIN })));
    const grid = this.host.world.grid;
    return auraStep(hero, { x: aura.x, y: aura.y, left: aura.summonLeft }, AURA_TAKE, things, (x, y) => {
      const [cx, cy] = grid.worldToCell(x, y);
      return grid.walkable(cx, cy);
    });
  }

  /** GO AND GET IT, ahead of the fight and never ahead of its life: only `survivePass` asks, once it
   *  has decided to stay. A blow already swung is let land, and so is a cast. */
  private auraPass(b: Brain, hero: SimUnit, s: Sense): boolean {
    if (!s.aura || this.midCast(b, hero, true)) return false;
    if (hero.swingLeft >= 0 && hero.swingLeft <= AURA_SWING) return false;
    this.move(b, hero, s.aura.x, s.aura.y);
    return true;
  }

  /** Is it in the middle of a cast worth finishing — winding up, or (if `channels`) holding one? A cast
   *  given a moment ago counts: until the hero has turned to its target the wind-up has not begun, and
   *  a step ordered in that moment took back the spell it had just decided on, twice a second. */
  private midCast(b: Brain, hero: SimUnit, channels: boolean): boolean {
    if (hero.order === "cast" && b.clock - b.castGiven < TURN_TO_CAST) return true;
    return this.host.world.isWindingUp(hero.id) || (channels && this.host.world.holdsChannel(hero.id));
  }

  /**
   * ONE STEP OF A FLIGHT (steer.ts `flee`): away from everything near, round what is in the way,
   * inside the pillar's heal where there is a choice, never past the wall or through a trap. False
   * when there is nowhere to go — it is cornered, and fights where it stands.
   */
  private runFrom(b: Brain, hero: SimUnit, foes: readonly SimUnit[], home: Pt, pillar: SimUnit | null, hazards: Sense["hazards"]): boolean {
    const p = this.safeSpot(b, hero, foes, home, pillar, hazards);
    if (!p) return false;
    this.move(b, hero, p.x, p.y);
    return true;
  }

  private safeSpot(b: Brain, hero: SimUnit, foes: readonly SimUnit[], home: Pt, pillar: SimUnit | null, hazards: Sense["hazards"]): Pt | null {
    const grid = this.host.world.grid;
    const open = (x: number, y: number): boolean => {
      const [cx, cy] = grid.worldToCell(x, y);
      return grid.walkable(cx, cy) && !(b.wall && dist({ x, y }, b.wall) > WALL_KEEP);
    };
    return flee(b.flight, b.clock, hero, foes.map((f) => ({ x: f.x, y: f.y, reach: f.weapon?.range ?? 100 })), open, (p, mid) => {
      let v = 0;
      if (pillar) {
        const d = dist(p, pillar);
        if (d <= PILLAR_HEAL_REACH - 80) v += 160;
        if (d < 140) v -= 400; // the pillar's own footprint
        if (d > LEASH) v -= (d - LEASH) * 3;
      } else {
        v -= Math.max(0, dist(p, home) - ENDING_REACH) * 0.5;
      }
      // A trap's burn on the way or at the end of the step: a fifth of the hero's life.
      for (const h of hazards) if (dist(h, p) < h.r + HAZARD_MARGIN || dist(h, mid) < h.r + HAZARD_MARGIN) v -= 3000;
      return v;
    });
  }

  /** Stand where it is — on HOLD, not on a stop: an idle hero acquires whatever comes into sight
   *  and walks at it, which is the one thing a hero told to stand still must not do. */
  private holdStill(b: Brain, hero: SimUnit): boolean {
    if (hero.order !== "hold") this.order(b, hero, "hold", { c: "order", unitId: hero.id, order: { kind: "hold" }, queued: false });
    return true;
  }

  // --- its summons and illusions ---------------------------------------------------------------

  /**
   * ITS MINIONS — the summons, the illusions, the guardians (front.ts `isMinion`). Left to themselves
   * they stood wherever the last fight ended. So, every pass (the developer, 2026-12-14):
   *
   *  · NOTHING IN SIGHT — between two days, or with a wave still out in the fog: they FOLLOW their
   *    hero, each in its own place on a ring round it (the game's own follow order, so they keep up
   *    by themselves and guard it on the way);
   *  · a wave IN SIGHT and still walking in: they stand in FRONT of the hero, towards it;
   *  · a FIGHT: they are the front line. Each goes for whatever is on the hero first, then for what
   *    the hero is hitting — and `lead` holds the hero back until the first of them is in.
   *
   * They keep inside the wall as the hero does: `Trig_Walls` bleeds every unit of a person's.
   */
  private minionPass(b: Brain, hero: SimUnit, home: Pt, pillar: SimUnit | null, s: Sense): void {
    for (const id of b.minionOrders.keys()) if (!s.minions.some((m) => m.id === id)) b.minionOrders.delete(id);
    if (!s.minions.length) return;
    const world = this.host.world;
    const foes = s.foes.filter((f) => pillar
      ? this.engageable(b, f, hero, pillar, s) && dist(f, pillar) <= WALL_KEEP
      : dist(f, hero) <= MINION_REACH);
    const coming = s.foes.length ? s.foes.reduce((x, y) => (dist(x, hero) <= dist(y, hero) ? x : y)) : null;
    s.minions.forEach((m, i) => {
      if (m.order === "cast" || world.holdsChannel(m.id)) return; // a guardian may have a spell of its own
      const last = b.minionOrders.get(m.id);
      if (pillar && dist(m, pillar) >= WALL_TURN) {
        const p = insideWall(m, pillar, WALL_BACK);
        return void this.orderMinion(b, m, "wall", { kind: "move", x: p.x, y: p.y });
      }
      const can = foes.filter((f) => world.canAttack(m, f));
      if (can.length) {
        // A target is kept a moment — unless something is on the hero and this one is not on it.
        const cur = m.order === "attack" ? can.find((f) => f.id === m.targetId) : undefined;
        const rescue = can.some((f) => f.targetId === hero.id) && cur?.targetId !== hero.id;
        if (cur && !rescue && last && b.clock - last.at < MINION_HOLD) return;
        const score = (f: SimUnit): number => minionScore(f, m, hero.id, b.target, pillar?.id ?? 0);
        const t = can.reduce((best, f) => (score(f) > score(best) ? f : best));
        return void this.orderMinion(b, m, `t${t.id}`, { kind: "attack", targetId: t.id });
      }
      const side = i - (s.minions.length - 1) / 2;
      if (coming) {
        const d = dist(coming, hero) || 1;
        const ux = (coming.x - hero.x) / d, uy = (coming.y - hero.y) / d;
        const to = { x: hero.x + ux * MINION_AHEAD - uy * side * MINION_SPREAD, y: hero.y + uy * MINION_AHEAD + ux * side * MINION_SPREAD };
        const p = b.wall ? insideWall(to, home, WALL_KEEP) : to;
        if (dist(m, p) > 130) this.orderMinion(b, m, `w${Math.round(p.x / 96)},${Math.round(p.y / 96)}`, { kind: "move", x: p.x, y: p.y });
        return;
      }
      if (m.order === "follow" && m.targetId === hero.id) return;
      const a = (i / s.minions.length) * Math.PI * 2 + this.postAngle(b);
      this.orderMinion(b, m, "f", { kind: "follow", targetId: hero.id, offX: Math.cos(a) * MINION_RING, offY: Math.sin(a) * MINION_RING });
    });
  }

  /** One order to one minion: the same order is not repeated while it is being carried out, and a
   *  spot that moves with the hero is not re-chased faster than `MINION_REORDER`. */
  private orderMinion(
    b: Brain, m: SimUnit, key: string,
    order: { kind: "attack"; targetId: number } | { kind: "move"; x: number; y: number } | { kind: "follow"; targetId: number; offX: number; offY: number },
  ): void {
    const last = b.minionOrders.get(m.id);
    if (last && m.order === order.kind) {
      if (last.key === key && b.clock - last.at < 3) return;
      if (order.kind === "move" && b.clock - last.at < MINION_REORDER) return;
    }
    if (this.host.execute(b.player, { c: "order", unitId: m.id, order, queued: false })) b.minionOrders.set(m.id, { key, at: b.clock });
  }

  /** LET THE MINIONS GO FIRST (front.ts `letThemLead`): the hero stands while they walk in, until a
   *  monster has taken one of them or its patience with this fight is spent. */
  private lead(b: Brain, hero: SimUnit, t: SimUnit, s: Sense, urgent: boolean): boolean {
    if (b.back && this.behindThem(b, hero, t, s, urgent)) return this.holdStill(b, hero);
    if (!s.minions.length) return false;
    if (b.leadSince < 0) b.leadSince = b.clock;
    const reach = hero.weapon?.range ?? 100;
    const able = s.minions.filter((m) => this.host.world.canAttack(m, t));
    if (!letThemLead({ minions: able, foes: s.foes, hero, target: t, reach, urgent, waited: b.clock - b.leadSince })) return false;
    return this.holdStill(b, hero);
  }

  /** A mage does not OPEN a fight (the developer, 2026-12-24): while a sturdier hero is about and no
   *  monster has anybody yet, it waits for that hero to be nearer the target than it is. */
  private behindThem(b: Brain, hero: SimUnit, t: SimUnit, s: Sense, urgent: boolean): boolean {
    if (urgent || dist(t, hero) <= (hero.weapon?.range ?? 100) + hero.radius + t.radius) return false;
    const front = s.heroes.filter((h) => h.id !== hero.id && h.maxHp > hero.maxHp && dist(h, t) <= ENGAGE);
    if (!front.length || front.some((h) => dist(h, t) + 100 < dist(hero, t))) return false;
    if (b.leadSince < 0) b.leadSince = b.clock;
    return b.clock - b.leadSince < MAGE_PATIENCE;
  }

  /** The nearest monster the hero is about to fight, for a summon to be thrown BEFORE it arrives
   *  (`CastCtx.fightAim`) — or the minions it makes are never in front of anything. */
  private comingFight(hero: SimUnit, home: Pt, s: Sense): Pt | null {
    let best: SimUnit | null = null;
    for (const f of s.foes) {
      if (dist(f, home) > ENDING_REACH) continue;
      if (!best || dist(f, hero) < dist(best, hero)) best = f;
    }
    return best ? { x: best.x, y: best.y } : null;
  }

  /**
   * OUT OF A TRAP. A void trap's burn costs a fifth of the hero's life on its first tick (map.ts
   * `END_BOSS_GLOBAL`), and the trap cannot be hit — so a hero inside one's reach, or about to
   * be, steps out before it does anything else.
   */
  private hazardPass(b: Brain, hero: SimUnit, home: Pt, pillar: SimUnit | null, s: Sense): boolean {
    if (!s.hazards.some((h) => dist(h, hero) < h.r + HAZARD_MARGIN)) return false;
    const near = s.foes.filter((f) => dist(f, hero) <= 1100);
    return this.runFrom(b, hero, near, home, pillar, s.hazards);
  }

  /** OUT FROM UNDER A SPELL (strikes.ts): one step to the nearest spot it will miss. */
  private strikePass(b: Brain, hero: SimUnit, s: Sense): boolean {
    if (!s.strikes.length) return false;
    const grid = this.host.world.grid;
    const p = sidestep(hero, s.strikes, (x, y) => {
      const [cx, cy] = grid.worldToCell(x, y);
      return grid.walkable(cx, cy) && !(b.wall && dist({ x, y }, b.wall) > WALL_KEEP) && !s.hazards.some((h) => dist(h, { x, y }) < h.r + HAZARD_MARGIN);
    });
    if (!p) return false;
    this.move(b, hero, p.x, p.y);
    return true;
  }

  /**
   * BACK INSIDE THE WALL. Past 2500 from the pillar the script takes 5 % of a person's unit's life
   * every half second (map.ts `WALL_WARN`), so a hero that a chase or a knock-back has carried up to
   * the warning line turns round at once — before kiting, before the fight — and walks back in on
   * the same bearing. Every move is also kept inside the line as it is given (`move`), so this is
   * the catch for what is not a move: an attack order chasing a target, a blink, a pull.
   */
  private wallPass(b: Brain, hero: SimUnit, pillar: SimUnit): boolean {
    if (dist(hero, pillar) < WALL_TURN) return false;
    const p = insideWall(hero, pillar, WALL_BACK);
    this.order(b, hero, `wall${Math.round(p.x / 96)},${Math.round(p.y / 96)}`, { c: "order", unitId: hero.id, order: { kind: "move", x: p.x, y: p.y }, queued: false });
    return true;
  }

  /**
   * THE END BOSS (map.ts `END_BOSS_GLOBAL`). It is the whole of the ending — killing it is the
   * victory — so it is the target, whatever else is about: the shadows its timer sends at the
   * heroes die on their own a minute later (`UnitApplyTimedLifeBJ(60.00, …)`). The one exception
   * is a monster already hitting THIS hero while the boss is far off, which a hero cannot walk
   * away from to reach the boss anyway.
   *
   * Out of sight — it teleports every time it is struck, and the map is revealed to Player(0)
   * alone — it is looked for on a ring round the spot the pillar stood on, which is where it was
   * made and near where it lands (within 3000 of the map's centre). The traps on the way are
   * walked round (`attack`).
   */
  private bossPass(b: Brain, hero: SimUnit, boss: SimUnit, home: Pt, s: Sense): void {
    const seen = s.foes.find((f) => f.id === boss.id);
    let t: SimUnit | undefined = seen;
    if (!seen || dist(seen, hero) > BOSS_FAR) {
      const onMe = s.foes.filter((f) => f.id !== boss.id && f.targetId === hero.id && dist(f, hero) <= (f.weapon?.range ?? 100) + THREAT_AIMED);
      if (onMe.length) t = onMe.reduce((x, y) => (dist(x, hero) <= dist(y, hero) ? x : y));
    }
    if (!t) {
      b.leadSince = -1;
      if (b.blindSince < 0) b.blindSince = b.clock;
      const a = ((b.clock - b.blindSince) / SEARCH_LAP) * Math.PI * 2 + this.postAngle(b);
      this.move(b, hero, home.x + Math.cos(a) * BOSS_SEARCH, home.y + Math.sin(a) * BOSS_SEARCH);
      return;
    }
    b.blindSince = -1;
    b.target = t.id;
    if (this.lead(b, hero, t, s, s.foes.some((f) => f.targetId === hero.id))) return;
    this.attack(b, hero, t, s);
  }

  /**
   * Attack `t` — or, when a trap's burn lies across the straight line to it (a unit walks straight
   * at what it is ordered to hit), step round the trap first: to the side of it the hero is
   * already on, at the burn's edge and a little more. A ranged hero only walks until `t` is in
   * reach, so only the part of the line short of that counts.
   */
  private attack(b: Brain, hero: SimUnit, t: SimUnit, s: Sense): void {
    const reach = Math.max(0, dist(hero, t) - (hero.weapon?.range ?? 100));
    const dx = t.x - hero.x, dy = t.y - hero.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    // …and it does not walk back under a spell it has just stepped out of (`strikePass`): it waits
    // at the edge for the second or so until it has landed.
    if (reach > 0 && intoStrike(s.strikes, hero, { x: hero.x + ux * reach, y: hero.y + uy * reach })) {
      this.holdStill(b, hero);
      return;
    }
    for (const h of s.hazards) {
      const along = (h.x - hero.x) * ux + (h.y - hero.y) * uy;
      if (along <= 0 || along > reach + h.r) continue;
      const side = (h.x - hero.x) * -uy + (h.y - hero.y) * ux; // >0: the trap is to the hero's left
      const clear = h.r + HAZARD_MARGIN;
      if (Math.abs(side) >= clear) continue;
      const out = clear + DETOUR_CLEAR;
      const sign = side > 0 ? -1 : 1; // pass on the side away from it
      this.move(b, hero, h.x + -uy * out * sign, h.y + ux * out * sign);
      return;
    }
    if (!(hero.order === "attack" && hero.targetId === t.id)) {
      this.order(b, hero, `a${t.id}`, { c: "order", unitId: hero.id, order: { kind: "attack", targetId: t.id }, queued: false });
    }
  }

  // --- the fight -----------------------------------------------------------------------------

  /**
   * FIGHT AT THE PILLAR when the wave is coming from several sides (front.ts `fromSeveralSides`):
   * only what has come within `HOLD_RING` is anybody's business, the hero's or its minions', and the
   * hero waits for the rest at its post. There the pillar's heal reaches it, and the side it was not
   * looking at does not get the pillar to itself. A wave from ONE side is still met on its way in.
   */
  private holdPass(b: Brain, hero: SimUnit, pillar: SimUnit, s: Sense): void {
    if (b.clock >= b.holdRest && fromSeveralSides(s.foes, pillar)) b.holdUntil = b.clock + HOLD_LINGER;
    if (b.clock >= b.holdUntil || !s.foes.length || s.foes.some((f) => holdEngages(f, pillar, hero.id))) {
      b.holdIdle = -1;
      return;
    }
    if (b.holdIdle < 0) b.holdIdle = b.clock;
    if (b.clock - b.holdIdle < HOLD_PATIENCE) return;
    b.holdIdle = -1;
    b.holdUntil = -1;
    b.holdRest = b.clock + HOLD_REST;
  }

  /** Is this monster the party's business yet (`fightPass`)? The hero and its minions ask alike. */
  private engageable(b: Brain, f: SimUnit, hero: SimUnit, pillar: SimUnit, s: Sense): boolean {
    if (b.clock < b.holdUntil) return holdEngages(f, pillar, hero.id);
    if (dist(f, pillar) > LEASH && dist(f, hero) > SELF_FIGHT) return false;
    if (dist(f, pillar) <= ENGAGE || dist(f, hero) <= SELF_FIGHT) return true;
    return f.targetId === pillar.id || s.heroes.some((h) => h.id === f.targetId);
  }

  /**
   * HOLD THE PILLAR. A monster is the party's business when it is near the pillar, near the hero, or
   * aimed at the pillar or at one of the party — and of those the hero takes, in this order of
   * weight: what is hitting the PILLAR, what is hitting a HERO, what is already hurt, what is near.
   * Monsters still walking in from the rim are left to arrive: every one of them is under an
   * attack-move on the pillar (`Creeps_Enter_Map`), and a hero that walked out to meet the first
   * would be on the far side of the arena when the rest came in behind it.
   */
  private fightPass(b: Brain, hero: SimUnit, pillar: SimUnit, s: Sense): boolean {
    if (!s.foes.length) {
      b.target = 0;
      b.leadSince = -1;
      return false;
    }
    b.blindSince = -1;
    const party = new Set(s.heroes.map((h) => h.id));
    const cands = s.foes.filter((f) => this.engageable(b, f, hero, pillar, s));
    if (!cands.length) {
      // In sight and still coming: wait for it at the post, on the side it is coming from.
      b.target = 0;
      b.leadSince = -1;
      // …unless it has just walked off something: the post is on that side, and a hero sent straight
      // back to it was one that ran out and in again. It shoots, or stands — longer if it is hunted.
      const after = s.foes.filter((f) => dist(f, hero) <= DANGER_REACH);
      if (b.clock - b.flight.at < (after.some((f) => f.targetId === hero.id) ? 3 : AFTER_FLIGHT)) {
        const hit = after.find((f) => dist(f, hero) <= (hero.weapon?.range ?? 100) + hero.radius + f.radius && this.host.world.canAttack(hero, f));
        if (hit) this.attack(b, hero, hit, s);
        else this.holdStill(b, hero);
        return true;
      }
      const first = s.foes.reduce((x, y) => (dist(x, pillar) <= dist(y, pillar) ? x : y));
      const d = dist(first, pillar) || 1;
      const p = { x: pillar.x + ((first.x - pillar.x) / d) * (POST_RADIUS + 120), y: pillar.y + ((first.y - pillar.y) / d) * (POST_RADIUS + 120) };
      if (dist(hero, p) > 220) this.move(b, hero, p.x, p.y);
      return true;
    }
    const cur = b.target ? cands.find((c) => c.id === b.target) : undefined;
    let t = cur && b.clock - b.targetAt < TARGET_HOLD && (this.channelsHarm(cur) || !cands.some((f) => this.channelsHarm(f))) ? cur : undefined;
    if (!t) {
      const frontline = b.build === "bruiser";
      const score = (f: SimUnit): number => {
        let v = -dist(f, hero) / 450 + (1 - pct(f)) * 2;
        if (f.targetId === pillar.id) v += frontline ? 4 : 3;
        else if (party.has(f.targetId ?? 0)) v += f.targetId === hero.id ? 1.5 : frontline ? 2.5 : 2;
        if (dist(f, pillar) <= 700) v += 1.5;
        // A mage takes what it can hit from where it stands before what it would have to walk to.
        if (b.back && dist(f, hero) <= (hero.weapon?.range ?? 100) + hero.radius + f.radius) v += 3;
        // One holding a spell over the field (a Stampede runs twenty seconds) is stopped before anything.
        if (this.channelsHarm(f)) v += CHANNEL_FIRST;
        if (f.id === b.target) v += 0.5; // a little stickiness: no swapping between two equal targets
        return v;
      };
      t = cands.reduce((best, f) => (score(f) > score(best) ? f : best));
      b.target = t.id;
      b.targetAt = b.clock;
    }
    const urgent = cands.some((f) => f.targetId === pillar.id || party.has(f.targetId ?? 0));
    if (this.lead(b, hero, t, s, urgent)) return true;
    this.attack(b, hero, t, s);
    return true;
  }

  /**
   * A day is on and nothing is in sight. Every monster is walking at the pillar, so the answer is
   * nearly always "wait at the post" — but the day does not end until the last of them is dead
   * (`wave_clear`), and the script bleeds every hero a point of life at a time once it has gone on
   * too long (`wavesDecay`). So after `SEARCH_AFTER` seconds of nothing it goes and LOOKS, walking a
   * ring round the pillar the way a person walks out to find the one that got stuck.
   */
  private searchPass(b: Brain, hero: SimUnit, pillar: SimUnit): void {
    if (b.blindSince < 0) b.blindSince = b.clock;
    if (b.clock - b.flight.at < AFTER_FLIGHT) return void this.holdStill(b, hero); // out of its sight, not gone
    const blind = b.clock - b.blindSince;
    if (blind < SEARCH_AFTER || pct(hero) < 0.5) return void this.postPass(b, hero, pillar);
    const a = ((blind - SEARCH_AFTER) / SEARCH_LAP) * Math.PI * 2 + this.postAngle(b);
    this.move(b, hero, pillar.x + Math.cos(a) * SEARCH_RADIUS, pillar.y + Math.sin(a) * SEARCH_RADIUS);
  }

  private postAngle(b: Brain): number {
    return (b.index / Math.max(1, this.brains.length)) * Math.PI * 2 + Math.PI / 4;
  }

  /** Stand at its post: a slot on a ring round the pillar, inside its heal and at its counter. */
  private postPass(b: Brain, hero: SimUnit, pillar: SimUnit): void {
    const a = this.postAngle(b);
    const p = { x: pillar.x + Math.cos(a) * POST_RADIUS, y: pillar.y + Math.sin(a) * POST_RADIUS };
    if (dist(hero, p) > 200) this.move(b, hero, p.x, p.y);
  }

  // --- between days: what the reward left, and the shop ----------------------------------------

  /** Pick up what its own reward put on the ground (`dialogPass` wrote down what was there before). */
  private lootPass(b: Brain, hero: SimUnit, pillar: SimUnit): boolean {
    if (b.clock > b.claimUntil) return false;
    const known = new Set(b.claimKnown);
    let best: { id: number; d: number } | null = null;
    for (const it of this.host.world.items.values()) {
      if (known.has(it.id) || dist(it, pillar) > CLAIM_REACH) continue;
      const def = this.host.items.get(it.itemId);
      if (!def) continue;
      // The reward it chose for a full bag: sell the slot that pays for it, at the pillar, first.
      if (!this.fits(hero, def) && b.claimSell?.itemId === def.id && hero.inventory[b.claimSell.slot]) {
        if (!this.host.world.shopReaches(pillar.id, hero.id)) {
          this.order(b, hero, `sell${pillar.id}`, { c: "order", unitId: hero.id, order: { kind: "move", x: pillar.x, y: pillar.y, targetId: pillar.id }, queued: false });
          return true;
        }
        this.host.execute(b.player, { c: "sellitem", unitId: hero.id, slot: b.claimSell.slot, shopId: pillar.id });
        b.claimSell = null;
        return true; // picked up on the next pass, into the slot now free
      }
      if (!this.fits(hero, def)) continue;
      // Another hero is already walking to it: theirs.
      if (this.units().some((u) => u.owner !== b.player && u.order === "getitem" && u.getItemId === it.id)) continue;
      const d = dist(it, hero);
      if (!best || d < best.d) best = { id: it.id, d };
    }
    if (!best) return false;
    if (!(hero.order === "getitem" && hero.getItemId === best.id)) this.host.execute(b.player, { c: "getitem", unitId: hero.id, itemId: best.id });
    return true;
  }

  /** The item an item reward NAMES — "Crown of Kings" — by its name as the map writes it
   *  (`TobCheapRewardName` returns the bare name; a def may carry a suffix, "Crown of Kings +5"). */
  private itemNamed(name: string): ItemDef | null {
    // Exact first; then with the "+N" dropped, since a name the map's own table returns need not
    // carry the def's number (1.57: "Crown of Kings +7" for `ckng`, whose stock name says +5).
    const bare = (n: string) => n.replace(/\s*\+\s*\d+\s*$/, "").trim();
    const want = name.toLowerCase().trim();
    let loose: ItemDef | null = null;
    for (const d of this.host.items.all()) {
      const n = plain(d.name).toLowerCase().trim();
      if (!n) continue;
      if (n === want) return d;
      if (!loose && bare(n) === bare(want)) loose = d;
    }
    return loose;
  }

  /**
   * Is there ROOM for an item reward (the developer, 2026-12-16)? `Trig_Cheap_Item` adds the charges
   * straight onto a copy the hero already carries; otherwise the item is made on the ground by the
   * pillar and must be picked up. So: true if it stacks or a slot is free (or it is used on pickup);
   * the slot to SELL if a carried item is worth less to the build than the reward (`worstSlot`, which
   * never offers the roast, the vial or a protected stack) and the pillar buys it; false if neither —
   * and `scoreReward` then refuses the reward. Null: no item by that name (left alone).
   */
  private rewardRoom(hero: SimUnit, pillar: SimUnit, build: Build, name: string, count: number): true | false | null | { itemId: string; slot: number } {
    const def = this.itemNamed(name);
    if (!def) return null;
    if (def.powerup || hero.inventory.some((h) => h && h.itemId === def.id)) return true;
    if (this.fits(hero, def)) return true;
    const worst = this.worstSlot(hero, build);
    const worth = itemWorth(def, build) * Math.max(1, count);
    if (!worst || worst.worth >= worth || !this.host.world.canPawnAt(pillar)) return false;
    return { itemId: def.id, slot: worst.slot };
  }

  /** Can the hero take this item without giving anything up: it is used on pickup, it stacks onto
   *  one already carried, or there is a free slot. */
  private fits(hero: SimUnit, def: ItemDef): boolean {
    if (def.powerup) return true;
    if (stacks(def) && hero.inventory.some((h) => h && h.itemId === def.id && (def.stackMax <= 1 || h.charges < def.stackMax))) return true;
    return hero.inventory.some((h) => !h);
  }

  /**
   * SHOP AT THE PILLAR, between two days. In this order, one purchase a pass:
   *  1. "Repair Pillar" when the pillar is hurt — it is what the game is about.
   *  2. The ROAST: one more charge whenever the stack is behind the day (items.ts `roastGoal`) —
   *     surviving is the other half of the brief, and a charge costs no slot.
   *  3. Mana the same way, for a build that spends it — the Acorn, which a caster stacks hardest.
   *  3½. The spell-damage stack (the Shadow Orb Fragment) for a caster or a summoner, to its own goal.
   *  4. The best thing on the shelf FOR ITS BUILD that it can afford — unless something much better
   *     is nearly paid for, in which case the gold is kept (`SAVE_RATIO`).
   * A full bag sells its worst slot for something worth half as much again, and never the roast or
   * the vial.
   */
  private shopPass(b: Brain, hero: SimUnit, pillar: SimUnit): boolean {
    if (b.clock < b.shopAt || !b.build) return false;
    const world = this.host.world;
    const stock = shelfOf(pillar)?.stock;
    if (!stock || !world.isShopUnit(pillar.id)) return false;
    const gold = world.stashOf(b.player).gold;
    const wave = this.port?.num(WAVE_GLOBAL) ?? 0;
    const build = b.build;
    const ready = (id: string): boolean => b.clock - (b.shopTried.get(id) ?? -Infinity) > BUY_RETRY;
    const shelf: ItemDef[] = [];
    for (const [id, st] of stock) {
      if (st.kind !== "item" || st.count <= 0 || !ready(id)) continue;
      const def = this.host.items.get(id);
      if (def && !isReroll(def)) shelf.push(def);
    }
    if (!shelf.length) return false;
    const charges = (kind: Consumable): number =>
      hero.inventory.reduce((n, h) => {
        const d = h ? this.host.items.get(h.itemId) : undefined;
        return n + (h && d && d.stackMax > 1 && this.consumable(d) === kind ? Math.max(1, h.charges) : 0);
      }, 0);
    const afford = (d: ItemDef): boolean => gold >= d.gold && world.stashOf(b.player).lumber >= d.lumber;

    let want: ItemDef | null = null;
    let sell = -1;
    const repair = shelf.find(isRepair);
    if (repair && afford(repair) && pct(pillar) < REPAIR_BELOW) want = repair;
    if (!want) {
      const roast = shelf.find((d) => d.stackMax > 1 && this.consumable(d) === "heal" && afford(d) && this.fits(hero, d));
      if (roast && charges("heal") < roastGoal(wave)) want = roast;
    }
    if (!want && hero.maxMana > 0) {
      const mana = shelf.find((d) => d.stackMax > 1 && this.consumable(d) === "mana" && afford(d) && this.fits(hero, d));
      if (mana && charges("mana") < manaGoal(wave, build)) want = mana;
    }
    if (!want) {
      // The spell-damage stack (items.ts `isSpellStack`), before anything else on the shelf.
      const orb = shelf.find((d) => isSpellStack(d) && afford(d) && this.fits(hero, d));
      const held = hero.inventory.reduce((n, h) => n + (h && orb && h.itemId === orb.id ? Math.max(1, h.charges) : 0), 0);
      if (orb && held < spellStackGoal(wave, build)) want = orb;
    }
    if (!want) {
      const goods = shelf.filter((d) => !isRepair(d) && !this.consumable(d) && itemTaste(d, build) >= BUY_TASTE);
      const worth = (d: ItemDef): number => itemWorth(d, build);
      const worst = this.worstSlot(hero, build);
      const takeable = (d: ItemDef): boolean => this.fits(hero, d) || (!!worst && worth(d) > worst.worth * TRADE_RATIO && world.canPawnAt(pillar));
      const can = goods.filter((d) => afford(d) && takeable(d)).sort((x, y) => worth(y) - worth(x));
      const dream = goods.filter((d) => !afford(d) && takeable(d)).sort((x, y) => worth(y) - worth(x))[0];
      const best = can[0];
      const saving = !!dream && gold >= dream.gold * SAVE_BANKED && (!best || worth(dream) > worth(best) * SAVE_RATIO);
      if (best && !saving) {
        want = best;
        if (!this.fits(hero, best) && worst) sell = worst.slot;
      }
    }
    if (!want) {
      b.shopAt = b.clock + 1.5;
      return false;
    }
    if (!world.shopReaches(pillar.id, hero.id)) {
      // A move that NAMES the pillar walks up to its edge — its centre is inside its own footprint.
      this.order(b, hero, `shop${pillar.id}`, { c: "order", unitId: hero.id, order: { kind: "move", x: pillar.x, y: pillar.y, targetId: pillar.id }, queued: false });
      return true;
    }
    if (sell >= 0) {
      this.host.execute(b.player, { c: "sellitem", unitId: hero.id, slot: sell, shopId: pillar.id });
      b.shopAt = b.clock + 0.4;
      return true; // bought on the next pass, once the slot is free
    }
    this.host.execute(b.player, { c: "shopbuyer", shopId: pillar.id, unitId: hero.id });
    if (!this.host.execute(b.player, { c: "buyitem", shopId: pillar.id, itemId: want.id })) b.shopTried.set(want.id, b.clock);
    else if (isRepair(want)) this.later(b, pickLine(REPAIR_LINES, b.rng), 0.5);
    b.shopAt = b.clock + 0.5 + b.rng() * 0.5;
    return true;
  }

  /** The carried item the build values least — never a heal or a mana item (items.ts). */
  private worstSlot(hero: SimUnit, build: Build): { slot: number; worth: number } | null {
    let worst: { slot: number; worth: number } | null = null;
    for (let slot = 0; slot < hero.inventory.length; slot++) {
      const held = hero.inventory[slot];
      const def = held ? this.host.items.get(held.itemId) : undefined;
      if (!held || !def || this.consumable(def) || !def.pawnable) continue;
      if (isSpellStack(def) && spellStackGoal(0, build) > 0) continue;
      const w = itemWorth(def, build) * (def.stackMax > 1 ? Math.max(1, held.charges) : 1);
      if (!worst || w < worst.worth) worst = { slot, worth: w };
    }
    return worst;
  }

  // --- orders --------------------------------------------------------------------------------

  private move(b: Brain, hero: SimUnit, x: number, y: number): void {
    // Never a step past the wall's line while it stands (`wallPass`).
    if (b.wall) ({ x, y } = insideWall({ x, y }, b.wall, WALL_KEEP));
    // A cast between two steps, or a target it took by itself after one, has ended the walk: the same
    // spot is then a NEW order, or a hero on its way out stands and swings until the key runs out.
    if (hero.order !== "move") b.orderKey = "";
    this.order(b, hero, `m${Math.round(x / 96)},${Math.round(y / 96)}`, { c: "order", unitId: hero.id, order: { kind: "move", x, y }, queued: false });
  }

  /** One order per decision: the same order is not re-issued while the hero is still carrying it out. */
  private order(b: Brain, u: SimUnit, key: string, cmd: Parameters<PlusHost["execute"]>[1]): void {
    if (key === b.orderKey && b.clock - b.orderAt < 3 && u.order !== "idle") return;
    if (this.host.execute(b.player, cmd)) {
      b.orderKey = key;
      b.orderAt = b.clock;
    }
  }
}
