import { upgradeCost } from "../../../data/gameplayConstants";
import { WeaponType } from "../../../data/enums";
import { workerProfileFor } from "../../../data/races";
import type { UnitDef } from "../../../data/units";
import type { ChatLine } from "../../../game/chat";
import { footprintBuildable, footprintCellsAt } from "../../../sim/destructibles";
import { Mulberry32Stream } from "../../../sim/streams";
import type { SimUnit } from "../../../sim/world";
import { GREETINGS, GREET_AT, GREET_SPREAD } from "../chatter";
import type { PlusHost } from "../index";
import {
  ACK_LINES, CLEAR_LINES, KING_CALL_LINES, KING_DONE_LINES, ecoLine, leakLines, readCall, saveCallLines, sendCallLines, sentLines,
  type TeamCall,
} from "./chat";
import {
  FRONT_GAP, LEGION_TD_SEATS, SLOT, SPAWN_ABOVE_BUILDER, incomeOf, isKingWare, kingWareKind, readLevelLine, readPrepLine, stripColour,
  type LevelInfo,
} from "./map";
import { defaultWave, fighterSums, laneSums, strengthGain, type FighterModel, type LaneSums, type WaveModel } from "./lane";
import { isSendLevel, laneValueFor, legionTdProfile, paceAt, type LegionTdProfile } from "./profile";

// Computer+ on Legion TD (docs/legion-td-ai.md) — a BUILDER in one of the eight lanes.
//
// What a builder does, and so what this does, between two levels: it spends its GOLD on towers
// (each of which becomes a fighter when the level starts, and is put back when it ends) and on its
// economy (wisps that cut lumber, and the Town's lumber upgrades), and its LUMBER on sends — units
// bought at the Barracks that join the ENEMY's next wave and pay the buyer an income every level
// for as long as the game lasts — and on the King, whose hit points are the team's life. During a
// level there is nothing to do but watch: the fighters are the map's (they belong to the side's
// "Legion" computer seat), so nothing here ever orders one.
//
// It plays the map the way a person does, because the map's script cannot be read
// (map.ts): what is coming is what the script PRINTS, what it may build is what `canMake` answers,
// and what a unit is worth is its object data. Every decision leaves through `execute`, as every
// Computer+ decision does, so the map's own rules — the prep window, the hand of a random-builder
// mode, the shop's stock — gate it exactly as they gate a click.

/** How often the lane is watched during a level, for the leak count — finer than a decision. */
const WATCH = 0.5;
/** How close to the spawn row a creep must first be seen to be counted as THIS lane's. */
const SPAWN_BOX = 500;
/** How many rows of towers it will lay out. Ten towers a row is already past a 100-gold lane at
 *  level 25; the cap is only there so a search never runs off the lane. */
const MAX_ROWS = 10;
/** The most commands of one kind it sends in a pass — a shop's queue is seven deep. */
const BATCH = 5;
/** How many wisps behind its pace "hold first" may leave it. Ours. */
const ECO_SLACK = 2;
/** The most towers it stands in one lane; past it, only upgrades. Ours: a wall of the cheapest
 *  fighter IS strong against a hundred creeps (sixty 10-gold Hatchlings let six Crabs through),
 *  but a hundred bodies a lane is eight hundred in the match before the wave walks in, and the
 *  slots an upgrade does not need are the ones a better tower later will. */
const MAX_TOWERS = 48;
/** The lumber an Easy computer (no rhythm) sends at. */
const EASY_SEND_AT = 120;
/** Seconds between two answers from one computer — it never answers two calls in one breath. */
const ANSWER_GAP = 1.2;
/** Seconds after a prep starts before the caller calls it, so the line lands after the script's. */
const CALL_DELAY = 3;

type Side = 0 | 1;

/** Where one builder's lane is, learned from where its builder was put down and the first wave. */
interface LaneFrame {
  /** The y of the FRONT row of towers — fixed once, so the lane is one block for the whole match. */
  front: number;
  /** Where the wave appears (beyond the end of the buildable column, as it turns out), and which way
   *  along y it then walks (−1: down the map). Measured off the first wave; a guess before it. */
  spawnY: number;
  dir: 1 | -1;
  /** The lane's buildable width at the front row. */
  x0: number;
  x1: number;
  /** Has the spawn row been measured off a real wave yet? */
  learned: boolean;
}

interface Brain {
  player: number;
  side: Side;
  profile: LegionTdProfile;
  stream: Mulberry32Stream;
  thinkIn: number;
  watchIn: number;
  greeted: boolean;
  greetAt: number;
  builderId: number;
  frame: LaneFrame | null;
  phase: "start" | "prep" | "wave";
  /** The level being prepared for or fought (0 = before the first prep). */
  level: number;
  /** When this prep began, on the AI's clock. */
  prepAt: number;
  /** ×1 and up: how much more value than the guide it wants, after leaks. */
  boost: number;
  /** Creeps first seen in this lane's spawn box this level, and those of them that got past. */
  mine: Set<number>;
  leaked: Set<number>;
  /** Did this level's wave come and go in this lane (`+` said / counted)? */
  cleared: boolean;
  /** The level whose send it has started, and the lumber it keeps back while sending. */
  sentFor: number;
  sendFloor: number;
  /** When it last bought for the King, on the AI's clock. */
  kingAt: number;
  /** When it last spoke an answer. */
  answerAt: number;
  /** Spots refused this prep ("x,y"), so the next pass tries another. */
  refused: string[];
  /** The y of its deepest row of towers, read while they stand: during a level the script moves
   *  them off the lane, and the leak line is measured from where the fighters were put down. */
  deepest: number;
  /** What it is about to say, and when — a person does not answer in the same instant they read. */
  speech: Array<{ at: number; text: string }>;
}

/** One side's shared plan: when it sends, and what a person on it has asked for. */
interface Board {
  side: Side;
  /** The level the side sends for (0 = none planned). */
  sendLevel: number;
  /** A person asked the side to save until this level (0 = nobody did). */
  saveUntil: number;
  /** The last level whose prep this board has seen begin — so a call is made once. */
  level: number;
  /** When the caller is to speak, and what. */
  callAt: number;
  callLine: string;
  /** When somebody last called for the King. */
  kingCallAt: number;
  /** Calls a person made, waiting to be read on the next pass (never acted on inside `heard`). */
  calls: Array<{ from: number; call: TeamCall; at: number }>;
}

/** What one tower is worth, read once. */
interface TowerInfo {
  /** The fighter it becomes at the level's start — the unit of the same NAME and class `giant`. */
  fighter: string;
  melee: boolean;
  /** The fighter's numbers, as lane.ts prices them. */
  model: FighterModel;
}

/** A unit a building sells for lumber: a send or one of the King's upgrades. */
interface WareInfo {
  income: number;
  king: boolean;
  kingKind: "hp" | "attack" | "regen" | "other";
  times: number;
}

export class LegionTdAi {
  private readonly brains: Brain[] = [];
  private readonly boards: Board[] = [newBoard(0), newBoard(1)];
  private clock = 0;
  /** The next level the SCRIPT announced, and when its prep ends — 0 while it has said nothing. */
  private announced = 0;
  private prepEndsAt = 0;
  /** Each level as the script described it ("LEVEL 3: 100 Scorpions (250 hp …)"). */
  private readonly waves = new Map<number, LevelInfo>();
  // --- caches of the map's object data, found again after a load (registered transient)
  private towerCache: Map<string, TowerInfo | null> | null = null;
  private fighterByName: Map<string, string> | null = null;
  private predCache: Map<string, string> | null = null;
  private wareCache: Map<string, WareInfo | null> | null = null;
  private wispCache: Map<string, boolean> | null = null;

  constructor(private readonly host: PlusHost) {}

  get active(): boolean {
    return this.brains.length > 0;
  }

  /** Seat one builder seat (map.ts `LEGION_TD_SEATS`). */
  add(player: number, difficulty: number, seed: number): void {
    if (!LEGION_TD_SEATS.has(player) || this.brains.some((b) => b.player === player)) return;
    const stream = new Mulberry32Stream((seed ^ Math.imul(player + 11, 0x9e3779b1)) >>> 0);
    const profile = legionTdProfile(difficulty);
    this.brains.push({
      player, side: player < 4 ? 0 : 1, profile, stream,
      thinkIn: stream.next() * profile.think, watchIn: 0, greeted: false, greetAt: GREET_AT + stream.next() * GREET_SPREAD,
      builderId: 0, frame: null, phase: "start", level: 0, prepAt: 0, boost: 1,
      mine: new Set(), leaked: new Set(), cleared: false, sentFor: 0, sendFloor: 0, kingAt: -Infinity, answerAt: -Infinity, refused: [],
      deepest: NaN, speech: [],
    });
  }

  reset(): void {
    this.brains.length = 0;
    this.boards[0] = newBoard(0);
    this.boards[1] = newBoard(1);
    this.waves.clear();
    this.announced = 0;
    this.prepEndsAt = 0;
    this.clock = 0;
  }

  tick(dt: number): void {
    this.clock += dt;
    for (const b of this.brains) {
      if (!b.greeted && this.clock >= b.greetAt) {
        b.greeted = true;
        this.host.say(b.player, GREETINGS[Math.floor(b.stream.next() * GREETINGS.length)]);
      }
      while (b.speech.length && b.speech[0].at <= this.clock) this.host.say(b.player, b.speech.shift()!.text, "allies");
      b.watchIn -= dt;
      if (b.watchIn <= 0) {
        b.watchIn = WATCH;
        if (b.phase === "wave") this.watch(b);
      }
      b.thinkIn -= dt;
      if (b.thinkIn > 0) continue;
      b.thinkIn = b.profile.think;
      this.think(b);
    }
    for (const board of this.boards) this.boardPass(board);
  }

  /**
   * A line the SCRIPT printed for `player` (`RtsController.heardScript`). Only what the map prints
   * for EVERYBODY is read off it — the level announcement and its countdown, which every player's
   * screen shows word for word — so it does not matter whose screen it was printed on (on a Lua map
   * that is the host's alone: the script runs once, as the host). Nothing is acted on here.
   */
  scriptLine(_player: number, text: string): void {
    if (!this.brains.length) return;
    const lv = readLevelLine(text);
    if (lv) this.waves.set(lv.level, lv);
    const prep = readPrepLine(text);
    if (prep && prep.level >= this.announced) {
      this.announced = prep.level;
      this.prepEndsAt = this.clock + prep.seconds;
    }
  }

  /** A line was said and `recipients` heard it: a PERSON's line, to a computer on their side, is
   *  parked on that side's board and read on its next pass. */
  heard(line: ChatLine, recipients: readonly number[]): void {
    if (this.brains.some((b) => b.player === line.from)) return; // a computer's own line — never read
    const call = readCall(line.text);
    if (!call) return;
    for (const board of this.boards) {
      const hearer = this.brains.find((b) => b.side === board.side && recipients.includes(b.player) && this.host.coAllied(b.player, line.from));
      if (hearer) board.calls.push({ from: line.from, call, at: this.clock + 0.8 + hearer.stream.next() * 1.2 });
    }
  }

  // ==========================================================================================
  //  One pass of one brain
  // ==========================================================================================

  private think(b: Brain): void {
    const builder = this.builderOf(b);
    if (!builder) return; // the mode is still being picked, or this seat is out
    if (!b.frame) b.frame = this.frameFor(builder);
    const hand = this.handOf(b, builder);
    const prep = hand.length > 0;
    if (prep && b.phase !== "prep") this.beginPrep(b);
    else if (!prep && b.phase === "prep") this.beginWave(b);
    this.workWisps(b);
    if (prep) this.spendGold(b, builder, hand);
    this.spendLumber(b, prep);
  }

  /** The prep window opened: a level ended (or the match began). Read how it went, and plan. */
  private beginPrep(b: Brain): void {
    const ended = b.phase === "wave" ? b.level : 0;
    b.phase = "prep";
    b.prepAt = this.clock;
    b.refused = [];
    b.level = Math.max(b.level + 1, this.announced);
    if (ended) {
      const leaks = b.leaked.size;
      // A leak raises what it wants standing in the lane, and a clean level lets it back down
      // by half — "push eco when the lane can survive" (the guide) is this decay.
      if (leaks > 0) b.boost = Math.min(2, b.boost * (1 + b.profile.leakBoost * Math.min(3, 1 + leaks / 10)));
      else b.boost = 1 + (b.boost - 1) / 2;
      if (leaks > 0 && b.stream.next() < b.profile.reports) this.tell(b, leakLines(leaks));
    }
    const board = this.boards[b.side];
    if (board.level < b.level) this.planLevel(board, b.level);
  }

  /** The towers became fighters: a level is on. */
  private beginWave(b: Brain): void {
    b.phase = "wave";
    b.mine = new Set();
    b.leaked = new Set();
    b.cleared = false;
  }

  /**
   * The SIDE's plan for a level, made once, as its prep begins: does the side send for it, or save?
   * The rhythm is the guide's (profile.ts `isSendLevel`); a person's call overrides it either way,
   * and a side with nobody to send AT (single-team mode, where the map turns a send round onto its
   * own buyer — "Barracks sends are mirrored in single player mode") never sends at all.
   */
  private planLevel(board: Board, level: number): void {
    board.level = level;
    const caller = this.callerOf(board.side);
    if (!this.enemyPresent(board.side)) {
      board.sendLevel = 0;
      return;
    }
    if (board.saveUntil > level) return; // a person said save
    if (board.sendLevel >= level) return; // a person already called this send
    if (isSendLevel(level)) {
      board.sendLevel = level;
      if (caller) this.queueCall(board, caller, sendCallLines(level));
    } else if (isSendLevel(level + 1) && level >= 2 && caller && caller.stream.next() < 0.5) {
      this.queueCall(board, caller, saveCallLines(level + 1));
    }
  }

  private queueCall(board: Board, caller: Brain, lines: readonly string[]): void {
    board.callAt = this.clock + CALL_DELAY + caller.stream.next() * 2;
    board.callLine = lines[Math.floor(caller.stream.next() * lines.length)];
  }

  /** The side's speaker: its lowest seat whose profile calls. A person's call is followed, not repeated. */
  private callerOf(side: Side): Brain | null {
    let best: Brain | null = null;
    for (const b of this.brains) if (b.side === side && b.profile.calls && (!best || b.player < best.player)) best = b;
    return best;
  }

  /** The board's own pass: speak a queued call, and read what a person asked for. */
  private boardPass(board: Board): void {
    if (board.callLine && this.clock >= board.callAt) {
      const caller = this.callerOf(board.side);
      if (caller) this.host.say(caller.player, board.callLine, "allies");
      board.callLine = "";
    }
    for (let i = 0; i < board.calls.length; ) {
      const c = board.calls[i];
      if (c.at > this.clock) {
        i++;
        continue;
      }
      board.calls.splice(i, 1);
      this.answer(board, c.call);
    }
  }

  /** A person on this side asked for something. */
  private answer(board: Board, call: TeamCall): void {
    const mine = this.brains.filter((b) => b.side === board.side && b.profile.obeys);
    if (!mine.length) return;
    const level = Math.max(0, ...mine.map((b) => b.level));
    const inWave = mine.some((b) => b.phase === "wave");
    const first = mine[0];
    switch (call.kind) {
      case "send": {
        // "send now" during a level is for the next one: a send joins the wave that spawns next.
        board.sendLevel = call.level ?? (inWave ? level + 1 : level);
        board.saveUntil = 0;
        board.callLine = ""; // the person's call stands in for ours
        this.ack(first);
        return;
      }
      case "save": {
        board.sendLevel = 0;
        board.saveUntil = call.level ?? level + 2;
        board.callLine = "";
        this.ack(first);
        return;
      }
      case "king":
        board.kingCallAt = this.clock;
        this.ack(first);
        return;
      case "eco":
        mine.forEach((b, i) => {
          const eco = this.ecoOf(b);
          this.speak(b, ecoLine(eco.wisps, eco.upgrades), i * ANSWER_GAP);
        });
        return;
      case "lane":
        mine.forEach((b, i) => this.speak(b, b.phase !== "wave" || b.cleared ? "+" : b.leaked.size ? leakLines(b.leaked.size)[0] : "-", i * ANSWER_GAP));
        return;
    }
  }

  private ack(b: Brain): void {
    if (this.clock - b.answerAt < ANSWER_GAP) return;
    b.answerAt = this.clock;
    this.tell(b, ACK_LINES);
  }

  /** Say one of `lines` to the team, after a moment. */
  private tell(b: Brain, lines: readonly string[], delay = 0): void {
    this.speak(b, lines[Math.floor(b.stream.next() * lines.length)], delay);
  }

  private speak(b: Brain, text: string, delay = 0): void {
    const at = Math.max(this.clock + delay + 0.4 + b.stream.next() * 0.8, b.speech.length ? b.speech[b.speech.length - 1].at + ANSWER_GAP : 0);
    b.speech.push({ at, text });
  }

  // ==========================================================================================
  //  The builder, the hand, the lane
  // ==========================================================================================

  /** This seat's builder: the unit of ours whose Builds list holds towers. */
  private builderOf(b: Brain): SimUnit | null {
    const w = this.host.world;
    const known = b.builderId ? w.units.get(b.builderId) : null;
    if (known && known.hp > 0 && known.owner === b.player) return known;
    b.builderId = 0;
    for (const u of w.units.values()) {
      if (u.owner !== b.player || u.hp <= 0 || u.building || u.hidden) continue;
      if (this.host.tech.builds(u.typeId).some((id) => this.towerInfo(id))) {
        b.builderId = u.id;
        return u;
      }
    }
    return null;
  }

  /** The towers this seat may place RIGHT NOW. Empty outside the prep window — a tower requires
   *  the "Round In Progress" token the script stands up while a level is being prepared — and
   *  never more than the random-builder modes' hand (`SetPlayerTechMaxAllowed`). */
  private handOf(b: Brain, builder: SimUnit): string[] {
    return this.host.tech.builds(builder.typeId).filter((id) => this.towerInfo(id) && this.host.world.canMake(b.player, id));
  }

  /**
   * A tower, by the object data alone: a BUILDING of class `ancient` (every Legion TD tower is one)
   * that has a FIGHTER — the non-building unit of class `giant` with the same NAME (the Sentry tower
   * `h08N` becomes the Sentry `h08M`). That second test is what leaves out the Altar, the King
   * upgrades and every other building in the Builds list: none of them turns into anything.
   */
  private towerInfo(id: string): TowerInfo | null {
    const cache = (this.towerCache ??= new Map());
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const def = this.host.registry.get(id);
    let info: TowerInfo | null = null;
    if (def?.isBuilding && def.classification.includes("ancient")) {
      const fighter = this.fighters().get(nameKey(def.name));
      const f = fighter ? this.host.registry.get(fighter) : undefined;
      if (f) {
        const melee = f.weaponType === WeaponType.Normal || f.attackRange <= 200;
        info = {
          fighter: f.id, melee,
          model: {
            hp: f.hitPoints, armor: f.armor, armorType: f.armorType, attackType: f.attackType,
            damage: f.attackDamage + (f.attackDice * (f.attackSides + 1)) / 2, cooldown: f.attackCooldown, ranged: !melee,
          },
        };
      }
    }
    cache.set(id, info);
    return info;
  }

  private fighters(): Map<string, string> {
    if (this.fighterByName) return this.fighterByName;
    const m = new Map<string, string>();
    for (const d of this.host.registry.all()) {
      if (d.isBuilding || !d.classification.includes("giant")) continue;
      const k = nameKey(d.name);
      if (k && !m.has(k)) m.set(k, d.id);
    }
    return (this.fighterByName = m);
  }

  /** The tower a tower was upgraded FROM, or undefined for one built from the hand. */
  private predecessor(id: string): string | undefined {
    if (!this.predCache) {
      const m = new Map<string, string>();
      for (const d of this.host.registry.all()) {
        if (!d.isBuilding || !d.classification.includes("ancient")) continue;
        for (const to of this.host.tech.upgradesTo(d.id)) if (!m.has(to)) m.set(to, d.id);
      }
      this.predCache = m;
    }
    return this.predCache.get(id);
  }

  /** Gold a standing tower has cost: its own price and every upgrade's on the way to it. */
  private towerValue(id: string): number {
    let total = 0;
    let cur: string | undefined = id;
    for (let i = 0; cur && i < 8; i++) {
      const def = this.host.registry.get(cur);
      if (!def) break;
      const prev = this.predecessor(cur);
      total += prev ? upgradeCost(this.host.registry.get(prev), def).gold : def.goldCost;
      cur = prev;
    }
    return total;
  }

  /** Our towers, standing or rising. */
  private towers(b: Brain): SimUnit[] {
    const out: SimUnit[] = [];
    for (const u of this.host.world.units.values()) if (u.owner === b.player && u.hp > 0 && u.building && this.towerInfo(u.typeId)) out.push(u);
    return out;
  }

  /**
   * Where this lane is. The builder is put down a little below the row its wave appears on
   * (map.ts `SPAWN_ABOVE_BUILDER`), and the lane runs from there toward the middle of its column,
   * where two lanes' waves leave for the King — so "toward the spawn" is AWAY from the middle of
   * the buildable column the builder stands in. Measured on the grid, never on a seat number, so a
   * version that moves the lanes moves this with it; the first real wave corrects the spawn row.
   */
  private frameFor(builder: SimUnit): LaneFrame {
    const grid = this.host.world.grid;
    const buildableAt = (x: number, y: number): boolean => {
      const [cx, cy] = grid.worldToCell(x, y);
      return cx >= 0 && cy >= 0 && cx < grid.width && cy < grid.height && grid.buildable(cx, cy);
    };
    const reach = (x: number, y: number, dx: number, dy: number): number => {
      let d = 0;
      while (d < 6000 && (buildableAt(x + dx * (d + 32), y + dy * (d + 32)) || buildableAt(x + dx * (d + 64), y + dy * (d + 64)))) d += 32;
      return d;
    };
    const up = reach(builder.x, builder.y, 0, 1);
    const down = reach(builder.x, builder.y, 0, -1);
    const mid = (builder.y + up + builder.y - down) / 2;
    const dir: 1 | -1 = builder.y >= mid ? 1 : -1;
    const edge = dir > 0 ? builder.y + up : builder.y - down;
    const spawnY = dir > 0 ? Math.min(edge - SLOT, builder.y + SPAWN_ABOVE_BUILDER) : Math.max(edge + SLOT, builder.y - SPAWN_ABOVE_BUILDER);
    const front = spawnY - dir * FRONT_GAP;
    const x0 = builder.x - reach(builder.x, front, -1, 0);
    const x1 = builder.x + reach(builder.x, front, 1, 0);
    return { front, spawnY, dir, x0, x1, learned: false };
  }

  /** The spots of the build grid, front row first, each row from the middle out. */
  private slots(f: LaneFrame): Array<{ x: number; y: number; row: number }> {
    const grid = this.host.world.grid;
    const width = f.x1 - f.x0;
    // One slot clear at each edge, so the builder can always walk round the block.
    const perRow = Math.max(4, Math.floor(width / SLOT) - 2);
    const cx = (f.x0 + f.x1) / 2;
    const frontY = f.front;
    // The middle out: 0, 1, −1, 2, −2 … for an odd row, ±½, ±1½ … for an even one.
    const offs: number[] = [];
    if (perRow % 2) for (let k = 0; offs.length < perRow; k++) offs.push(...(k ? [k, -k] : [0]));
    else for (let k = 0; offs.length < perRow; k++) offs.push(k + 0.5, -(k + 0.5));
    const out: Array<{ x: number; y: number; row: number }> = [];
    for (let row = 0; row < MAX_ROWS; row++) {
      const y = frontY - f.dir * row * SLOT;
      for (const off of offs.slice(0, perRow)) {
        const [sx, sy] = grid.snapForBuildingRect(cx + off * SLOT, y, 4, 4);
        out.push({ x: sx, y: sy, row });
      }
    }
    return out;
  }

  /** Where the next tower goes: a free slot on the grid, the melee to the front and the ranged
   *  behind them (the guide's "compact frontline toward the creeps"), or — without the
   *  formation — any free slot near the front. */
  private siteFor(b: Brain, id: string, melee: boolean): { x: number; y: number } | null {
    const f = b.frame;
    const def = this.host.registry.get(id);
    const fp = def?.pathTex ? this.host.footprintOf(def.pathTex) : null;
    if (!f || !fp) return null;
    const grid = this.host.world.grid;
    const reserved = this.pendingCells(b);
    let slots = this.slots(f);
    if (b.profile.formation) {
      if (!melee) slots = [...slots.filter((s) => s.row >= 1), ...slots.filter((s) => s.row < 1)];
    } else {
      slots = slots.filter((s) => s.row < 4);
      for (let i = slots.length - 1; i > 0; i--) {
        const j = Math.floor(b.stream.next() * (i + 1));
        [slots[i], slots[j]] = [slots[j], slots[i]];
      }
    }
    for (const s of slots) {
      if (b.refused.includes(`${s.x},${s.y}`)) continue;
      if (footprintBuildable(grid, fp, s.x, s.y, reserved)) return s;
    }
    return null;
  }

  /** Cells our own not-yet-raised build orders have spoken for (AiPlayer.pendingBuildCells). */
  private pendingCells(b: Brain): Set<number> {
    const cells = new Set<number>();
    const grid = this.host.world.grid;
    const add = (defId: string, x: number, y: number): void => {
      const tex = this.host.registry.get(defId)?.pathTex;
      const fp = tex ? this.host.footprintOf(tex) : null;
      if (fp) footprintCellsAt(grid, fp, x, y, cells);
    };
    for (const u of this.host.world.units.values()) {
      if (u.owner !== b.player) continue;
      if (u.buildPending) add(u.buildPending.defId, u.buildPending.x, u.buildPending.y);
      for (const o of u.orderQueue) if (o.kind === "buildnew") add(o.defId, o.x, o.y);
    }
    return cells;
  }

  // ==========================================================================================
  //  Gold: towers and the economy
  // ==========================================================================================

  /**
   * The wave a level's towers are bought against: the one the script described, when the profile
   * reads it — the prep line names the level that is coming with its numbers — and otherwise the
   * generic shape of an early level (lane.ts `defaultWave`), which is also all level 1 ever gets,
   * since its description comes with the level rather than before it.
   */
  private waveFor(b: Brain): WaveModel {
    const w = b.profile.counters ? this.waves.get(b.level) : undefined;
    return w ? { count: w.count, hp: w.hp, dps: w.dps, attack: w.attack, armor: w.armor, armorValue: w.armorValue } : defaultWave(b.level);
  }

  private spendGold(b: Brain, builder: SimUnit, hand: string[]): void {
    const p = b.profile;
    const towers = this.towers(b);
    let value = towers.reduce((s, t) => s + this.towerValue(t.typeId), 0);
    const f = b.frame;
    if (f) {
      let deepest = f.front;
      for (const t of towers) if (t.x >= f.x0 - SLOT && t.x <= f.x1 + SLOT && (t.y - deepest) * f.dir < 0) deepest = t.y;
      b.deepest = deepest;
    }
    const target = laneValueFor(b.level) * p.valueScale * b.boost;
    const late = this.clock - b.prepAt > 20 || (this.prepEndsAt > this.clock && this.prepEndsAt - this.clock < 12);
    // Hold first: the lane's shortfall is paid before the economy — unless the purse covers both,
    // and except on Easy, which takes turns. What the economy's pace still asks for is then KEPT
    // back from the towers (a wisp that is not affordable this pass is next pass), and whatever is
    // left late in the prep goes into the lane anyway, since gold in the bank holds nothing.
    const gold0 = this.host.world.stashOf(b.player).gold;
    const short = Math.max(0, target - value);
    const eco0 = this.ecoOf(b);
    const both = gold0 - short >= this.ecoNeed(b, eco0);
    // …but never more than ECO_SLACK wisps behind the pace: a lane that keeps leaking is ALWAYS
    // short, and holding first then meant two wisps at level 3 against a pace of six — no lumber,
    // so no sends, so no income: the hole the guide's "push eco" is there to stop.
    const behind = eco0.wisps + eco0.queued < paceAt(p.wispPace, b.level) - ECO_SLACK;
    if (!p.holdFirst || both || short === 0 || behind) this.economy(b);
    const need = this.ecoNeed(b, this.ecoOf(b));
    const reserve = late ? 0 : p.holdFirst ? (both || short === 0 ? need : 0) : Math.min(need, gold0 / 2);
    const wave = this.waveFor(b);
    const sums = laneSums(towers.map((t) => this.towerInfo(t.typeId)?.model).filter((m): m is FighterModel => !!m), wave);
    let room = MAX_TOWERS - towers.length - builder.orderQueue.filter((o) => o.kind === "buildnew").length - (builder.buildPending ? 1 : 0);
    for (let n = 0; n < BATCH; n++) {
      if (value >= target && !late) break;
      const gold = this.host.world.stashOf(b.player).gold - reserve;
      const pick = this.pickTower(b, room > 0 ? hand : [], towers, sums, wave, gold, value);
      if (!pick) break;
      let ok = false;
      if (pick.from) {
        ok = this.host.execute(b.player, { c: "upgradebuilding", buildingId: pick.from.id, toTypeId: pick.id });
      } else {
        const site = this.siteFor(b, pick.id, pick.melee);
        if (!site) break;
        ok = this.host.execute(b.player, { c: "build", unitId: builder.id, defId: pick.id, x: site.x, y: site.y, queued: true });
        if (!ok) b.refused.push(`${site.x},${site.y}`);
        else room--;
      }
      if (!ok) break;
      value += pick.cost;
      // What the pass has bought counts toward the next pick, though it is not standing yet (an
      // upgrade swaps the fighter it replaces).
      const model = this.towerInfo(pick.id)?.model;
      const old = pick.from ? this.towerInfo(pick.from.typeId)?.model : undefined;
      if (model) {
        const add = fighterSums(model, wave);
        sums.kills += add.kills;
        sums.life += add.life;
      }
      if (old) {
        const drop = fighterSums(old, wave);
        sums.kills -= drop.kills;
        sums.life -= drop.life;
      }
    }
  }

  /**
   * The next thing to buy for the lane: a new tower from the hand, or an upgrade of one standing —
   * whatever adds the most to the lane's STRENGTH against the wave for the gold (lane.ts), with a
   * nudge toward a melee front while the front is thin. `pickSkill` below 1 sometimes takes a
   * lesser option instead.
   *
   * A new tower is priced as though the gold in hand went on as many of it as it buys. One at a
   * time, an empty lane's first pick is whatever is biggest — the gain of one fighter alone is its
   * kills × its life, which grows with the SQUARE of its size — and the first observed Insane lanes
   * opened on a Steamroller or a Sea Giant and leaked 40 where four Knights leaked none. Priced as
   * a fill, a candidate scores its kills per gold × its life per gold, which is Lanchester's own
   * measure of what gold buys. An upgrade swaps one fighter and is priced as that one swap.
   */
  private pickTower(b: Brain, buildable: string[], towers: SimUnit[], sums: LaneSums, wave: WaveModel, gold: number, value: number):
    { id: string; cost: number; melee: boolean; from: SimUnit | null } | null {
    const p = b.profile;
    const lumber = this.host.world.stashOf(b.player).lumber;
    const meleeValue = towers.reduce((s, t) => s + (this.towerInfo(t.typeId)?.melee ? this.towerValue(t.typeId) : 0), 0);
    const wantFront = p.formation && meleeValue < p.frontShare * Math.max(value, 1);
    const options: Array<{ id: string; cost: number; melee: boolean; from: SimUnit | null; score: number }> = [];
    for (const id of buildable) {
      const def = this.host.registry.get(id);
      const info = this.towerInfo(id);
      if (!def || !info || def.goldCost <= 0 || def.goldCost > gold || def.lumberCost > lumber) continue;
      const one = fighterSums(info.model, wave);
      const n = Math.max(1, Math.floor(gold / def.goldCost));
      let score = strengthGain(sums, { kills: one.kills * n, life: one.life * n }) / (def.goldCost * n);
      if (wantFront && info.melee) score *= 1.3;
      options.push({ id, cost: def.goldCost, melee: info.melee, from: null, score });
    }
    if (p.upgrades) {
      for (const t of towers) {
        if (t.building && t.building.constructionLeft > 0) continue;
        if (this.host.world.isUpgrading(t.id)) continue;
        const from = this.host.registry.get(t.typeId);
        const fi = this.towerInfo(t.typeId);
        if (!from || !fi) continue;
        for (const to of this.host.tech.upgradesTo(t.typeId)) {
          const def = this.host.registry.get(to);
          const info = this.towerInfo(to);
          if (!def || !info || !this.host.world.canMake(b.player, to)) continue;
          const cost = upgradeCost(from, def);
          if (cost.gold <= 0 || cost.gold > gold || cost.lumber > lumber) continue;
          const gain = strengthGain(sums, fighterSums(info.model, wave), fighterSums(fi.model, wave));
          if (gain <= 0) continue;
          let score = gain / cost.gold;
          if (wantFront && info.melee) score *= 1.3;
          options.push({ id: to, cost: cost.gold, melee: info.melee, from: t, score });
        }
      }
    }
    if (!options.length) return null;
    options.sort((a, c) => c.score - a.score);
    if (b.stream.next() < p.pickSkill) return options[0];
    // A miss is a lesser pick, not any pick: from the better half on a difficulty that has any
    // skill at all, from everything on Easy.
    const pool = p.pickSkill > 0 ? Math.ceil(options.length / 2) : options.length;
    return options[Math.floor(b.stream.next() * pool)];
  }

  /** The gold the economy's pace still asks for at this level: the wisps short, and the next
   *  lumber upgrade's price for each upgrade short. */
  private ecoNeed(b: Brain, eco: ReturnType<LegionTdAi["ecoOf"]>): number {
    const p = b.profile;
    const wisp = eco.trainer && eco.wispType ? (this.host.registry.get(eco.wispType)?.goldCost ?? 0) : 0;
    const wisps = Math.max(0, paceAt(p.wispPace, b.level) - eco.wisps - eco.queued);
    const ups = Math.max(0, paceAt(p.upgradePace, b.level) - eco.upgrades - eco.researching);
    const next = eco.research[0];
    return wisps * wisp + (next ? ups * this.host.upgrades.cost(next.id, next.level + 1).gold : 0);
  }

  /** Wisps and lumber upgrades, to the profile's pace for this level — one of each a pass. */
  private economy(b: Brain): void {
    const p = b.profile;
    const eco = this.ecoOf(b);
    const stash = this.host.world.stashOf(b.player);
    if (eco.wisps + eco.queued < paceAt(p.wispPace, b.level) && eco.trainer && eco.wispType) {
      const def = this.host.registry.get(eco.wispType);
      if (def && stash.gold >= def.goldCost && stash.lumber >= def.lumberCost) {
        this.host.execute(b.player, { c: "train", buildingId: eco.trainer.id, unitId: eco.wispType });
      }
    }
    if (eco.upgrades + eco.researching < paceAt(p.upgradePace, b.level)) {
      for (const r of eco.research) {
        const cost = this.host.upgrades.cost(r.id, r.level + 1);
        if (stash.gold < cost.gold || stash.lumber < cost.lumber) continue;
        if (this.host.execute(b.player, { c: "research", buildingId: r.building.id, upgradeId: r.id })) break;
      }
    }
  }

  /** Is this unit type a lumber worker — a wisp, in this map's words — by the harvest ability it
   *  carries (data/races.ts `workerProfileFor`, the sim's own test)? */
  private isWisp(id: string): boolean {
    const cache = (this.wispCache ??= new Map());
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const def = this.host.registry.get(id);
    const codes = (def?.abilities ?? []).map((a) => this.host.abilities.get(a)?.code ?? a);
    const w = def && !def.isBuilding ? workerProfileFor(id, codes) : null;
    const is = !!w?.lumber;
    cache.set(id, is);
    return is;
  }

  /** The seat's economy as a person would report it: "10/3" — wisps over lumber upgrades. */
  private ecoOf(b: Brain): {
    wisps: number; queued: number; upgrades: number; researching: number; trainer: SimUnit | null; wispType: string;
    research: Array<{ id: string; level: number; building: SimUnit }>;
  } {
    const w = this.host.world;
    let wisps = 0;
    let queued = 0;
    let trainer: SimUnit | null = null;
    let wispType = "";
    const research: Array<{ id: string; level: number; building: SimUnit }> = [];
    let upgrades = 0;
    let researching = 0;
    const counted = new Set<string>();
    for (const u of w.units.values()) {
      if (u.owner !== b.player || u.hp <= 0) continue;
      if (!u.building) {
        if (u.worker?.lumber) wisps++;
        continue;
      }
      if (u.building.constructionLeft > 0) continue;
      for (const j of u.building.queue) if (j.kind === "unit" && this.isWisp(j.unitId)) queued++;
      if (!trainer) {
        // The trainable wisp changes as the count grows (the Town offers one at a time), so the
        // one asked for is whichever `canMake` answers for now.
        const t = this.host.tech.trains(u.typeId).find((id) => this.isWisp(id) && w.canMake(b.player, id));
        if (t) {
          trainer = u;
          wispType = t;
        }
      }
      for (const id of this.host.tech.researches(u.typeId)) {
        const up = this.host.upgrades.get(id);
        if (!up || !/lumber|wood/i.test(up.names.join(" "))) continue;
        const level = w.tech?.researchLevel(b.player, id) ?? 0;
        if (!counted.has(id)) {
          counted.add(id);
          upgrades += level;
          if (w.playerResearching(b.player).has(id)) researching++;
        }
        const cap = w.tech?.researchCap(b.player, id) ?? -1;
        if (level >= up.maxLevel || (cap >= 0 && level >= cap) || w.playerResearching(b.player).has(id)) continue;
        if (w.tech && !w.tech.meets(b.player, id, level)) continue;
        research.push({ id, level, building: u });
      }
    }
    research.sort((a, c) => this.host.upgrades.cost(a.id, a.level + 1).gold - this.host.upgrades.cost(c.id, c.level + 1).gold);
    return { wisps, queued, upgrades, researching, trainer, wispType, research };
  }

  /** Every idle wisp into a tree — the map's wisps stand where they are made until they are told
   *  to cut, and a wisp holds a tree to itself (SimWorld.treeWorkedBy), so each gets its own. */
  private workWisps(b: Brain): void {
    const w = this.host.world;
    const held = new Set<number>();
    const idle: SimUnit[] = [];
    for (const u of w.units.values()) {
      if (u.owner !== b.player || u.hp <= 0 || u.building || !u.worker?.lumber) continue;
      if (u.order === "harvest" && u.resKind === "lumber") held.add(u.resId);
      else if (u.order === "idle" && !u.hidden) idle.push(u);
    }
    for (const u of idle) {
      const tree = w.nearestTrees(u.x, u.y, 4000, 24).find((t) => !held.has(t.id));
      if (!tree) continue;
      held.add(tree.id);
      this.host.execute(b.player, { c: "order", unitId: u.id, order: { kind: "harvest", res: "lumber", nodeId: tree.id }, queued: false });
    }
  }

  // ==========================================================================================
  //  Lumber: sends and the King
  // ==========================================================================================

  private ware(id: string): WareInfo | null {
    const cache = (this.wareCache ??= new Map());
    const hit = cache.get(id);
    if (hit !== undefined) return hit;
    const def = this.host.registry.get(id);
    let info: WareInfo | null = null;
    if (def && def.lumberCost > 0) {
      const text = `${def.tip ?? ""} ${def.description ?? ""}`;
      const king = isKingWare(def.name);
      const kk = kingWareKind(def.name);
      const income = incomeOf(text);
      if (king || income > 0) info = { income, king, kingKind: kk.kind, times: kk.times };
    }
    cache.set(id, info);
    return info;
  }

  /** Every ware on our own shelves right now: the Barracks' sends, the King's upgrades. */
  private wares(b: Brain): Array<{ shop: SimUnit; id: string; def: UnitDef; info: WareInfo }> {
    const w = this.host.world;
    const out: Array<{ shop: SimUnit; id: string; def: UnitDef; info: WareInfo }> = [];
    for (const u of w.units.values()) {
      if (u.owner !== b.player || u.hp <= 0 || !u.building || u.building.constructionLeft > 0) continue;
      const ids = new Set([...this.host.tech.get(u.typeId).sellunits, ...w.stockedUnits(u.id)]);
      for (const id of ids) {
        const info = this.ware(id);
        const def = this.host.registry.get(id);
        if (!info || !def || w.shopStock(u.id, id) === 0 || w.tech?.maxAllowed(b.player, id) === 0) continue;
        out.push({ shop: u, id, def, info });
      }
    }
    return out;
  }

  /** The side's King: the one great unit called a King standing on our half of the map. */
  private kingOf(b: Brain): SimUnit | null {
    const builder = this.builderOf(b);
    if (!builder) return null;
    let best: SimUnit | null = null;
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.maxHp < 3000 || Math.sign(u.x) !== Math.sign(builder.x)) continue;
      const name = this.host.registry.get(u.typeId)?.name ?? "";
      if (!/\bking\b/i.test(stripColour(name))) continue;
      if (!best || u.maxHp > best.maxHp) best = u;
    }
    return best;
  }

  private spendLumber(b: Brain, prep: boolean): void {
    const p = b.profile;
    const board = this.boards[b.side];
    const stash = this.host.world.stashOf(b.player);
    const king = this.kingOf(b);
    const life = king ? king.hp / king.maxHp : 1;
    const called = p.obeys && board.kingCallAt > b.kingAt;
    if (called || (life < p.kingHp && this.clock - b.kingAt > 25)) {
      const bought = this.buyKing(b, stash.lumber, life < 0.3);
      if (called) {
        b.kingAt = this.clock; // answered, bought or not: there may be nothing to buy it with
        if (bought) this.tell(b, KING_DONE_LINES);
      } else if (life < 0.4 && this.callerOf(b.side) === b && this.teamSize(b.side) > 1 && this.clock - board.kingCallAt > 60) {
        // The caller asks the whole side for the King, once a minute at most.
        board.kingCallAt = this.clock;
        this.tell(b, KING_CALL_LINES);
      }
    }
    if (!prep) return;
    if (!this.enemyPresent(b.side)) {
      // Nobody to send at: a send would come back round on this side (single-team mode — "Barracks
      // sends are mirrored in single player mode"). The King's upgrades pay the same income, so
      // that is where the lumber goes, once the lumber upgrades it wants are paid for.
      const ecoDue = this.ecoOf(b).upgrades < paceAt(p.upgradePace, b.level);
      if (stash.lumber >= (ecoDue ? 180 : 80)) this.buyKing(b, stash.lumber - (ecoDue ? 100 : 0), false);
      return;
    }
    const sendNow = p.rhythm ? board.sendLevel === b.level : b.level >= 3 && stash.lumber >= EASY_SEND_AT;
    // The call goes first: a side that sends before its caller has said so reads as four computers
    // that happened to send, not a team.
    if (!sendNow || board.callLine) return;
    if (b.sentFor !== b.level) {
      b.sentFor = b.level;
      b.sendFloor = stash.lumber * p.kingReserve;
      this.sendPass(b, true);
    } else this.sendPass(b, false);
  }

  /** Buy sends with what is above the floor: the dearest first — a lane holds a hundred small
   *  creeps far better than one big one — or, on Easy, whatever comes to hand. */
  private sendPass(b: Brain, first: boolean): void {
    const stash = this.host.world.stashOf(b.player);
    const sends = this.wares(b).filter((x) => !x.info.king && x.info.income > 0);
    let bought = 0;
    let named = "";
    for (let n = 0; n < BATCH; n++) {
      const budget = stash.lumber - b.sendFloor;
      const can = sends.filter((x) => x.def.lumberCost <= budget && x.def.goldCost <= stash.gold && this.host.world.shopStock(x.shop.id, x.id) !== 0);
      if (!can.length) break;
      can.sort((x, y) => y.def.lumberCost - x.def.lumberCost);
      const pick = b.profile.pickSkill >= 0.5 ? can[0] : can[Math.floor(b.stream.next() * can.length)];
      if (!this.host.execute(b.player, { c: "train", buildingId: pick.shop.id, unitId: pick.id })) break;
      bought++;
      if (!named) named = stripColour(pick.def.name);
    }
    if (first && bought && named && b.stream.next() < b.profile.reports) this.tell(b, sentLines(bought, named));
  }

  /** One of the King's HIT POINT upgrades — the big one when the King is about to fall. */
  private buyKing(b: Brain, lumber: number, big: boolean): boolean {
    const hp = this.wares(b).filter((x) => x.info.king && x.info.kingKind === "hp" && x.def.lumberCost <= lumber);
    if (!hp.length) return false;
    hp.sort((x, y) => (big ? y.def.lumberCost - x.def.lumberCost : x.def.lumberCost - y.def.lumberCost));
    const pick = hp[0];
    if (!this.host.execute(b.player, { c: "train", buildingId: pick.shop.id, unitId: pick.id })) return false;
    b.kingAt = this.clock;
    return true;
  }

  // ==========================================================================================
  //  The level, watched
  // ==========================================================================================

  /**
   * One look at the lane while a level is on: which creeps are ours (first seen at our spawn row),
   * and which of them have LEAKED — gone out of the lane's column through the gap its two lanes
   * leave by, on their way to the King. Getting behind the back row is not a leak: the fighters
   * turn and chase, and most of those die in the lane. A creep is followed by its id from where it
   * appeared, because two lanes share a column and leave through the same gap: position alone
   * would count the other lane's wave as our leak.
   */
  private watch(b: Brain): void {
    const f = b.frame;
    if (!f) return;
    const w = this.host.world;
    let seenY = 0;
    let seenN = 0;
    let alive = 0;
    for (const u of w.units.values()) {
      if (u.hp <= 0 || u.building || u.hidden || u.invulnerable || !u.weapon || u.owner < 0) continue;
      if (u.owner === b.player || this.host.coAllied(b.player, u.owner)) continue;
      const inColumn = u.x >= f.x0 - 96 && u.x <= f.x1 + 96;
      if (b.mine.has(u.id)) {
        alive++;
        if (!inColumn) b.leaked.add(u.id);
        continue;
      }
      if (!inColumn) continue;
      if (Math.abs(u.y - f.spawnY) < SPAWN_BOX || (!f.learned && Math.abs(u.y - f.spawnY) < SPAWN_BOX * 2)) {
        b.mine.add(u.id);
        seenY += u.y;
        seenN++;
        alive++;
      }
    }
    // The first wave says where it really appears — out beyond the end of the column, past the
    // builder's guess (map.ts `SPAWN_ABOVE_BUILDER`). Only the COUNTING moves with it: the towers
    // stay one block where the first prep put them.
    if (!f.learned && seenN >= 5) {
      f.spawnY = seenY / seenN;
      f.learned = true;
    }
    if (!b.cleared && b.mine.size >= 5 && alive === 0) {
      b.cleared = true;
      if (!b.leaked.size && b.stream.next() < b.profile.reports * 0.6) this.tell(b, CLEAR_LINES);
    }
  }

  // ==========================================================================================
  //  The match
  // ==========================================================================================

  /** Does the other side have a builder in play — anybody for a send to go to? */
  private enemyPresent(side: Side): boolean {
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || !LEGION_TD_SEATS.has(u.owner)) continue;
      if ((u.owner < 4 ? 0 : 1) === side) continue;
      if (this.host.tech.builds(u.typeId).some((id) => this.towerInfo(id))) return true;
    }
    return false;
  }

  /** How many builders this side has in play, people and computers alike. */
  private teamSize(side: Side): number {
    const seats = new Set<number>();
    for (const u of this.host.world.units.values()) {
      if (u.hp <= 0 || u.building || !LEGION_TD_SEATS.has(u.owner) || (u.owner < 4 ? 0 : 1) !== side) continue;
      if (this.host.tech.builds(u.typeId).some((id) => this.towerInfo(id))) seats.add(u.owner);
    }
    return seats.size;
  }
}

function newBoard(side: Side): Board {
  return { side, sendLevel: 0, saveUntil: 0, level: 0, callAt: 0, callLine: "", kingCallAt: -Infinity, calls: [] };
}

/** A name as a key: colour codes, case and spacing taken out. */
function nameKey(name: string): string {
  return stripColour(name).trim().toLowerCase().replace(/\s+/g, " ");
}

// Re-exported for the scene and the custom-map list.
export { LEGION_TD_SEATS, isLegionTdName } from "./map";
