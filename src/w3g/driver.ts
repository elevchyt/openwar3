// The DRIVER: a .w3g's players, re-enacted as seats of an OpenWar3 match (README.md).
//
// Ticked in the AI block of the controller's step (rts.ts `seatDriver`), it hands the match
// every order whose time has come, translated into the game's own `Command`s and given
// through `execute` — the one door the replay recorder listens at, so the .o3r the match
// writes is an exact record of what the driver did and plays back without it.
//
// A translation is the click it stands for, resolved the way the game resolves that click
// (rts.ts `moveAt`, `orderOnBuilding`): a right-click on an enemy attacks it, on a mine sends
// the workers to mine and the hall's rally to it, on our own unfinished building resumes it.
// What the file says it was aimed AT is found again in our world by what it was and where it
// stood (`target`), and the units it was given TO by the binding (bind.ts).
//
// Nothing here can make the match come out the same — the two engines differ, and every
// difference compounds. So the driver COUNTS: an order whose units are gone, a target it
// could not find, a command the game refused. `stats` is how far the re-enactment held.
import { orderIdToString, itemUseSlot, SPECIAL_ORDERS } from "../jass/orders";
import { ABILITY_FLAGS, isNoObject } from "./actions";
import type { W3gOrder } from "./actions";
import { Binder } from "./bind";
import { isOrderId, rawcode } from "./reader";
import { Outcome, qualityReport } from "./quality";
import type { QualityLog, QualityOptions, QualityReport } from "./quality";
import { objKey } from "./timeline";
import type { Intent, Timeline } from "./timeline";
import type { Command, DriverHost, WItem, WMine, WTree, WUnit } from "./world";

/** What an order was aimed at, found again in our world. */
type Target =
  | { k: "ground"; x: number; y: number }
  | { k: "unit"; u: WUnit }
  | { k: "mine"; m: WMine }
  | { k: "tree"; t: WTree }
  | { k: "item"; it: WItem };

/** How the re-enactment went, by what happened to each intent. */
export interface DriverStats {
  /** Intents handed out. */
  intents: number;
  /** …at least one command of which the game accepted. */
  issued: number;
  /** …every command of which the game refused. */
  refused: number;
  /** …whose units were not found (died here, never trained here). */
  noUnits: number;
  /** …the driver has no translation for (`skippedBy` says which). */
  skipped: number;
  skippedBy: Record<string, number>;
  refusedBy: Record<string, number>;
  binding: { bound: number; rebound: number; missing: number };
  /** Targets placed by where they stood rather than by their binding. */
  targetByPlace: number;
  /** Targets not found at all: the order went to the ground under them. */
  targetLost: number;
  /** Units let out of a hold to take an order the original's took outside it (`letOut`). */
  letOut: number;
  /** Orders queued behind a build the worker was still walking to (`behindBuild`). */
  behindBuild: number;
  /** Object orders that were refused at their time and landed on a later try (`retry`). */
  late: number;
  /** Heroes KILLED here because the file revived them (`deathWindows`): ours outlived a fight
   *  the original's lost. */
  forcedDeaths: number;
  /** GRANTS made (`payFor`) and what they came to. A grant whose purchase is still refused for
   *  something other than money is counted too — the money stays in the bank for it. */
  grants: number;
  grantedGold: number;
  grantedLumber: number;
}

/**
 * A hero the file says DIED: it was revived at `reviveMs`, and the last order the player gave
 * it before that was at `aliveMs` — so it died somewhere in between, and that is all a .w3g can
 * say about a death (it records inputs, never outcomes).
 */
interface DeathWindow {
  player: number;
  /** The hero's object key. */
  key: string;
  type: string;
  aliveMs: number;
  reviveMs: number;
}

// Ours: how near the point a .w3g names a target at our unit must be to be taken for it. A
// unit's own spot in the file is exact; ours has drifted, so the search widens for a unit of
// the RIGHT TYPE and stays tight for anything at all.
const TYPED_REACH = 512;
const ANY_REACH = 160;
// A tree, a mine and an item lie where the map put them in both engines.
const STATIC_REACH = 96;

const TRAIL_MAX = 400;

// Ours: how long a refused object order is held, and how often it is tried again (`retry`).
const RETRY_SECONDS = 30;
const RETRY_EVERY = 0.5;
/** The orders worth holding: an OBJECT bought, built or learned. A move refused now is not the
 *  same move a second later. */
const RETRIED = new Set<Command["c"]>(["train", "research", "upgradebuilding", "build", "revive", "buyitem", "learnskill"]);
/** Ours: how long an order is held for a worker that is INSIDE a gold mine here. The authority
 *  refuses an order to one (authority.ts: it is not on the field, so no selection can name it),
 *  and the file proves the original's was out, since its player clicked it — the two worlds are
 *  a fraction of a trip apart. A trip in is `Ahar`'s one second, so it is out well inside this. */
const MINE_WAIT = 2;
/** sim/world.ts `MOVE_MIN_DIST`: a move to within this of the unit only turns it, and the sim
 *  answers false — but the order was TAKEN, as WC3 takes a click under a unit's feet. A player
 *  nudging a Peasant onto its spot is exactly that click when ours is already standing there. */
const MOVE_PIVOT = 40;
/** The purchases a GRANT may pay for (`payFor`): everything `Authority.priceOf` prices. */
const GRANTED = new Set<Command["c"]>(["train", "build", "research", "upgradebuilding", "buyitem", "revive"]);
/** The `fix` a grant is recorded under in the .o3r (replay.ts `grant`). */
const GRANT_FIX = "w3g-grant";

/**
 * A REVIVE is not a rawcode in a .w3g — a hero rawcode at an altar is always its TRAINING. It is
 * a TARGET order whose target is the dead hero's own id, the order id being the hero's SLOT on
 * the building's card: 852027 the first hero at an altar, 852028 the second; 852462 the first
 * at a Tavern, 852463 and 852464 the next. MEASURED over 51 W3Champions replays (98 such
 * orders, every one aimed at a hero with an altar or a Tavern selected); the ranges run to five
 * slots on the same reading, which no melee player reaches.
 */
export function isReviveOrder(id: number): boolean {
  return (id >= 852027 && id <= 852031) || (id >= 852462 && id <= 852466);
}

/** The rawcode a .w3g names a gold mine by in a typed order (0x14). */
const MINE_TYPES = new Set(["ngol", "egol", "ugol"]);

export class ReplayDriver {
  private readonly binder: Binder;
  private cursor = 0;
  private ended = false;
  readonly stats: DriverStats = {
    intents: 0, issued: 0, refused: 0, noUnits: 0, skipped: 0, skippedBy: {}, refusedBy: {},
    binding: { bound: 0, rebound: 0, missing: 0 }, targetByPlace: 0, targetLost: 0, letOut: 0, behindBuild: 0, late: 0,
    forcedDeaths: 0,
    grants: 0, grantedGold: 0, grantedLumber: 0,
  };
  /** Revive orders that are DEATH signals, by the index of the intent they come in on. */
  private readonly deaths: Map<number, DeathWindow>;
  /** The outcome of every intent, for `quality` (quality.ts). */
  private readonly outcomes: QualityLog["events"] = [];
  private readonly forced: QualityLog["forced"] = [];
  private readonly grants: NonNullable<QualityLog["grants"]> = [];

  /**
   * `seats` maps a .w3g player id to the seat that re-enacts it; players with no seat (the
   * observers) are not driven. `end` is the game time, ms, at which the match is decided the
   * way the file decided it: `loser` leaves, as the player who lost the original left.
   */
  constructor(
    private readonly host: DriverHost,
    private readonly timeline: Timeline,
    private readonly seats: ReadonlyMap<number, number>,
    private readonly end: { ms: number; loser: number } | null,
  ) {
    this.binder = new Binder(host.sim, timeline.objects);
    this.stats.binding = this.binder.counts;
    this.deaths = this.deathWindows();
  }

  /**
   * THE ONE HARD CORRECTION. A fight here does not go the way the original's did, and a hero
   * that died there can live on here — sent everywhere the original's corpse was not, while the
   * file's orders for the REVIVED hero wait on a body that never fell. The file records no deaths,
   * but a REVIVE is one: a hero rawcode given to a building, for a hero type the player already
   * had an id for, means that hero was dead then. The last order the file gave that id before
   * the revive bounds the death from below.
   *
   * So the window is (aliveMs, reviveMs), and the kill falls at its END, just before the revive
   * is handed out — our own fight has had every chance to kill the hero first, and if it did
   * nothing is done. Only HEROES, and only on a revive: an id going silent is never read as a
   * death (a Footman nobody clicks again may simply be standing in the base).
   *
   * Clicks on the revive button with no order to the hero between them are ONE death: a player
   * presses it twice, or queues it, and the second press is not a second death.
   */
  private deathWindows(): Map<number, DeathWindow> {
    const out = new Map<number, DeathWindow>();
    const lastOrder = new Map<string, number>(); // hero key → ms of the last order given it
    const counted = new Map<string, number>(); // hero key → ms of the revive already counted
    const intents = this.timeline.intents;
    for (let n = 0; n < intents.length; n++) {
      const i = intents[n];
      const a = i.action;
      if (a.a !== "order") continue;
      if (a.shape === "target" && isReviveOrder(a.item) && a.target && !isNoObject(a.target)) {
        const key = objKey(a.target);
        const alive = lastOrder.get(key);
        const was = counted.get(key);
        // A repeat press with no order to the hero since the last counted revive is the same
        // death; and a hero never ordered at all gives no window to bound.
        if (alive !== undefined && (was === undefined || alive > was)) {
          out.set(n, { player: i.player, key, type: this.timeline.objects.get(key)?.type ?? "", aliveMs: alive, reviveMs: i.ms });
          counted.set(key, i.ms);
        }
      }
      for (const k of i.selection) lastOrder.set(k, i.ms);
    }
    return out;
  }

  /** Kill our hero for a death the file proves (`deathWindows`), if our fight has not already. */
  private forceDeath(w: DeathWindow): void {
    const seat = this.seats.get(w.player);
    if (seat === undefined) return;
    const u = this.binder.own(w.key, seat);
    if (!u || u.hp <= 0) return;
    if (!this.host.kill(u.id, "w3g-revive")) return;
    this.stats.forcedDeaths++;
    this.forced.push({ player: w.player, type: w.type, aliveMs: w.aliveMs, reviveMs: w.reviveMs });
    const lived = ((this.host.seconds() * 1000 - w.aliveMs) / 1000).toFixed(1);
    this.note("forcedDeath", `${w.type} unit ${u.id} — dead in the file between ${(w.aliveMs / 1000).toFixed(1)} s and ${(w.reviveMs / 1000).toFixed(1)} s; ours was alive ${lived} s past the window's start`);
  }

  get done(): boolean {
    return this.ended;
  }

  /** Hand out every intent whose time has come. */
  tick(_dt: number): void {
    if (this.ended) return;
    const now = this.host.seconds() * 1000;
    const list = this.timeline.intents;
    this.retry(now / 1000);
    while (this.cursor < list.length && list[this.cursor].ms <= now) {
      const death = this.deaths.get(this.cursor);
      if (death) {
        this.current = list[this.cursor];
        this.forceDeath(death);
      }
      this.apply(list[this.cursor++]);
    }
    // The file's end: where its loser left — or, in a file that names none, once its last
    // order has had the retry window to land.
    const over = this.end ? now >= this.end.ms : this.cursor >= list.length && now >= (list[list.length - 1]?.ms ?? 0) + RETRY_SECONDS * 1000;
    if (over) {
      this.ended = true;
      // Whatever is still held when the file ends was never taken: refused, not lost.
      for (const h of this.held.splice(0)) {
        this.current = h.intent;
        if (!h.quiet) this.refuse(h.seat, h.cmd, h.what);
      }
      const seat = this.end ? this.seats.get(this.end.loser) : undefined;
      if (seat !== undefined) this.host.leave(seat);
    }
  }

  /** The last `TRAIL_MAX` things that went wrong, with the order they went wrong on — what a
   *  developer reads to find out WHY a re-enactment drifted. */
  readonly trail: Array<{ ms: number; player: number; what: string; order: string; selection: string[]; detail: string }> = [];
  private current: Intent | null = null;

  private note(what: string, detail = ""): void {
    const i = this.current;
    if (!i) return;
    if (this.trail.length >= TRAIL_MAX) this.trail.shift();
    const a = i.action;
    const order = a.a !== "order" ? a.a : isOrderId(a.item) ? `${a.shape} ${orderIdToString(a.item) || a.item}` : `${a.shape} ${rawcode(a.item)}`;
    const selection = i.selection.map((k) => `${this.timeline.objects.get(k)?.type || "?"}${this.binder.peek(k) ? "" : "!"}`);
    this.trail.push({ ms: i.ms, player: i.player, what, order, selection, detail });
  }

  /** Log the outcome of the intent in hand, under ITS time — a retry lands later. */
  private mark(o: Outcome, i: Intent | null = this.current): void {
    if (i) this.outcomes.push([i.ms, i.player, o]);
  }

  /** Everything `qualityReport` reads: the outcome of every intent, and the forced deaths. */
  quality(): QualityLog {
    const list = this.timeline.intents;
    return { endMs: this.end?.ms ?? list[list.length - 1]?.ms ?? 0, events: this.outcomes.map((e) => [...e]), forced: this.forced.map((f) => ({ ...f })), grants: this.grants.map((g) => [...g]) };
  }

  /** Where this re-enactment stops being trusted (quality.ts). */
  qualityReport(opts?: Partial<QualityOptions>): QualityReport {
    return qualityReport(this.quality(), opts);
  }

  private noUnits(): void {
    this.stats.noUnits++;
    this.note("noUnits");
    // A HERO among the units the file still ordered, gone here: the fight went the other way.
    const i = this.current;
    const heroGone = !!i && i.selection.some((k) => {
      const type = this.timeline.objects.get(k)?.type ?? "";
      // Bound once and dead now — a hero never made here is the error rate's to count.
      return !!type && !!this.host.tables.unit(type)?.isHero && this.binder.lastId(k) !== undefined && !this.binder.peek(k);
    });
    this.mark(heroGone ? Outcome.HeroGone : Outcome.NoUnits);
  }

  private skip(why: string): void {
    this.note("skipped", why);
    this.stats.skipped++;
    this.stats.skippedBy[why] = (this.stats.skippedBy[why] ?? 0) + 1;
  }

  private apply(i: Intent): void {
    const seat = this.seats.get(i.player);
    if (seat === undefined) return;
    this.current = i;
    this.stats.intents++;
    const a = i.action;
    if (a.a === "order") return this.order(i, a, seat);
    if (a.a === "dequeue") {
      const b = this.units(i, seat).find((u) => u.building);
      if (!b) return this.noUnits();
      return this.give(seat, [{ c: "canceltrain", buildingId: b.id, index: a.slot }], "dequeue");
    }
    // Pings, alliance changes and resource gifts are a TEAM game's; a 1v1 has none worth
    // re-enacting, and the chat is not orders.
    this.skip(a.a);
  }

  /** Issue the commands; count the intent issued if any was accepted. A refused OBJECT order
   *  (`RETRIED`) is held and tried again (`retry`). */
  private give(seat: number, cmds: Command[], what: string): void {
    if (!cmds.length) return this.noUnits();
    let any = false;
    const waiting: Command[] = [];
    cmds = cmds.map((c) => this.behindBuild(c));
    for (const c of cmds) {
      if (this.host.execute(seat, c) || this.letOut(seat, c) || this.pivoted(c)) any = true;
      else if (this.inMine(c)) waiting.push(c);
    }
    // A worker in the mine takes the order as it comes out. With the rest of the group already
    // gone, the intent is TAKEN and the wait is quiet; alone, its first one decides it.
    const until = this.host.seconds() + MINE_WAIT;
    waiting.forEach((cmd, i) => this.held.push({ seat, cmd, what, until, intent: this.current!, quiet: any || i > 0 }));
    if (any) {
      this.stats.issued++;
      return this.mark(Outcome.Ok);
    }
    if (waiting.length) return;
    if (cmds.length === 1 && this.payFor(seat, cmds[0])) {
      this.stats.issued++;
      return this.mark(Outcome.Ok);
    }
    if (cmds.length === 1 && RETRIED.has(cmds[0].c)) {
      this.held.push({ seat, cmd: cmds[0], what, until: this.host.seconds() + RETRY_SECONDS, intent: this.current! });
      return;
    }
    this.refuse(seat, cmds[0], what);
  }

  private refuse(seat: number, c: Command, what: string): void {
    this.stats.refused++;
    this.mark(Outcome.Refused);
    this.stats.refusedBy[what] = (this.stats.refusedBy[what] ?? 0) + 1;
    const bank = this.host.sim.stashOf(seat);
    const b = "buildingId" in c ? this.host.sim.units.get(c.buildingId)?.building : undefined;
    const site = b ? ` building ${b.constructionLeft > 0 ? `${b.constructionLeft.toFixed(0)} s from done` : "done"}, queue ${b.queue.length}` : "";
    // The unit the order was given to, as our world has it: a refused move is nearly always a
    // unit that is not where the original's was (inside a hold, dead, another seat's).
    const first: unknown = "unitIds" in c ? (c.unitIds as unknown[])[0] : "unitId" in c ? c.unitId : undefined;
    const u = typeof first === "number" ? this.host.sim.units.get(first) : undefined;
    const who = u ? ` unit ${u.id} ${u.typeId} P${u.owner} hp ${u.hp | 0}${u.inBurrow ? " in a hold" : ""}${u.inMine ? " in a mine" : ""} doing ${u.order}` : "";
    this.note("refused", `${JSON.stringify(c)} — bank ${bank.gold | 0}/${bank.lumber | 0}${site}${who}`);
  }

  /** Orders the original game took and ours refused, held for another try. */
  private held: Array<{ seat: number; cmd: Command; what: string; until: number; intent: Intent; quiet?: boolean }> = [];

  /**
   * GRANT what a refused purchase lacks, and try it again (README.md "Grants"). The original
   * game TOOK this purchase at this moment, so its player could pay for it; ours cannot because
   * our economy has fallen behind theirs — a mine trip a second slower, a worker a few seconds
   * late — and left alone that gap only widens: the unit is never made, every later order to it
   * finds nothing, and within two minutes most of the file is orders to an army we do not have.
   * The shortfall goes into the bank through `RtsController.grantResources`, a recorded input
   * marked `w3g-grant`, so playback is the same match and a reader can see what was given.
   *
   * Only the SHORTFALL, and only for gold and lumber: food, requirements, a busy queue or a
   * blocked site are not money, and the purchase is refused or held for them exactly as before
   * (what was granted stays in the bank for when it lands). True if the purchase was taken.
   */
  private payFor(seat: number, cmd: Command): boolean {
    if (!GRANTED.has(cmd.c)) return false;
    const price = this.host.priceOf(seat, cmd);
    if (!price) return false;
    const bank = this.host.sim.stashOf(seat);
    // Rounded UP to whole coins: the bank carries fractions (a harvest trip is paid out pro rata
    // under upkeep), and a grant of 581.07 reads like a bug in the report and in the replay file.
    const gold = Math.max(0, Math.ceil(price.gold - bank.gold));
    const lumber = Math.max(0, Math.ceil(price.lumber - bank.lumber));
    if (gold <= 0 && lumber <= 0) return false;
    this.host.grant(seat, gold, lumber, GRANT_FIX);
    this.stats.grants++;
    this.stats.grantedGold += gold;
    this.stats.grantedLumber += lumber;
    const i = this.current;
    if (i) this.grants.push([i.ms, i.player, gold, lumber]);
    return this.host.execute(seat, cmd);
  }

  /**
   * An order to a worker still WALKING to a site the file told it to build on goes in BEHIND
   * that build rather than over it. The original's worker was usually standing on the site
   * already — players send it there first — so its build began at once, and an orc or a
   * night elf builder is INSIDE its scaffold, where the clicks that follow (a player spamming
   * the next order at the selection) reach nothing. Ours is often a second or two behind (a
   * walk held while it was in the mine), and the same click replaced its build: the orc's
   * first Burrow was never raised, every unit it trained next was refused for food, and the
   * file was gone by a minute and a half. A Stop still stops.
   *
   * Not a HUMAN builder (sim `buildsFromInside` / `speedBuilds`): a Peasant works from
   * outside, and the original's LEFT its half-built Farm for the order that came next — the
   * Altar a player places two seconds after the Farm goes up first, and the Farm is finished
   * later. Queued, our Altar waited out the whole Farm and came up 33 s late. The undead
   * Acolyte is queued like the orc: it summons on arrival and is free the moment after.
   */
  private behindBuild(c: Command): Command {
    if (!("queued" in c) || c.queued || !("unitId" in c) || typeof c.unitId !== "number") return c;
    if (c.c === "order" && c.order.kind === "stop") return c;
    const u = this.host.sim.units.get(c.unitId);
    if (!u?.buildPending || u.race === "human") return c;
    this.stats.behindBuild++;
    return { ...c, queued: true };
  }

  /** A move the sim answered with a turn on the spot (`MOVE_PIVOT`). */
  private pivoted(c: Command): boolean {
    if (c.c !== "order" || c.order.kind !== "move" || c.order.targetId) return false;
    const u = this.host.sim.units.get(c.unitId);
    return !!u && !u.inMine && !u.inBurrow && Math.hypot(c.order.x - u.x, c.order.y - u.y) <= MOVE_PIVOT;
  }

  /** Is the command's unit inside a gold mine right now (`MINE_WAIT`)? */
  private inMine(c: Command): boolean {
    const id: unknown = "unitId" in c ? c.unitId : undefined;
    return typeof id === "number" && !!this.host.sim.units.get(id)?.inMine;
  }
  private nextRetry = 0;

  /**
   * Try the held orders again. The original game TOOK each of them — a Barracks that trained
   * an Archer at 1:30 had the gold and the finished building at 1:30 — so a refusal here means
   * our match is a little behind it (a slower first trip to the mine, a building a few seconds
   * later), not that the order was a mistake. A player clicks again; so does the driver, every
   * `RETRY_EVERY` game seconds for `RETRY_SECONDS`, and the order lands late rather than never
   * — which is the difference between one late Archer and every later order to that Archer
   * finding no unit. Counted in `late` when it lands, and as refused when it runs out.
   */
  private retry(now: number): void {
    if (!this.held.length || now < this.nextRetry) return;
    this.nextRetry = now + RETRY_EVERY;
    const keep: typeof this.held = [];
    for (const h of this.held) {
      this.current = h.intent;
      if (this.host.execute(h.seat, h.cmd) || this.payFor(h.seat, h.cmd)) {
        if (h.quiet) continue;
        this.stats.issued++;
        this.stats.late++;
        this.mark(Outcome.Ok);
      } else if (now >= h.until) {
        if (!h.quiet) this.refuse(h.seat, h.cmd, h.what);
      } else keep.push(h);
    }
    this.held = keep;
  }

  /**
   * A command refused because its unit is INSIDE a hold here while the original's was not — the
   * file proves it was out, since its player was ordering it. The commonest case is the opening:
   * Blizzard.j stands a night elf's five Wisps within `minWispDist` (224) of the mine, our sim
   * lets a Wisp climb in the moment it is in reach, and a player who sends all five and then
   * pulls one out to build found it already inside. So: let it out (`unloadone`, the click on
   * its slot), then give the order again. Counted, since it is an input the original never had.
   */
  private letOut(seat: number, c: Command): boolean {
    if (!("unitId" in c) || typeof c.unitId !== "number" || c.c === "unloadone" || c.c === "load") return false;
    const u = this.host.sim.units.get(c.unitId);
    if (!u?.inBurrow) return false;
    for (const b of this.host.sim.units.values()) {
      if (!b.garrison.includes(u.id)) continue;
      if (!this.host.execute(seat, { c: "unloadone", buildingId: b.id, unitId: u.id })) return false;
      this.stats.letOut++;
      return this.host.execute(seat, c);
    }
    return false;
  }

  /** The seat's own units the intent's selection names, in selection order. */
  private units(i: Intent, seat: number): WUnit[] {
    const out: WUnit[] = [];
    const hint = this.commonType(i.selection);
    for (const key of i.selection) {
      const info = this.timeline.objects.get(key);
      // Somebody else's unit — clicked on to look at it. An order goes nowhere from there.
      if (info && info.orderedBy >= 0 && info.orderedBy !== i.player) continue;
      const u = this.binder.own(key, seat, hint);
      if (u && !out.includes(u)) out.push(u);
    }
    return out;
  }

  /** The type most of a selection's typed ids are — what an untyped one among them most
   *  likely is too (bind.ts header). */
  private commonType(selection: readonly string[]): string {
    const n = new Map<string, number>();
    for (const key of selection) {
      const t = this.timeline.objects.get(key)?.type;
      if (t) n.set(t, (n.get(t) ?? 0) + 1);
    }
    let best = "";
    for (const [t, c] of n) if (c > (n.get(best) ?? 0)) best = t;
    return best;
  }

  /** The units of the ACTIVE subgroup — the ones whose command card the hotkey was pressed on. */
  private active(i: Intent, units: WUnit[]): WUnit[] {
    if (!i.activeType) return units;
    const sub = units.filter((u) => {
      const t = this.timeline.objects.get(this.keyOf(u) ?? "")?.type;
      return (t || u.typeId) === i.activeType;
    });
    return sub.length ? sub : units;
  }

  private keyOf(u: WUnit): string | undefined {
    return this.binder.keyOf(u.id);
  }

  // --- orders ------------------------------------------------------------------------------

  private order(i: Intent, o: W3gOrder, seat: number): void {
    const queued = (o.flags & ABILITY_FLAGS.queue) !== 0;
    if (o.shape === "item") return this.skip("give/drop item");
    const units = this.units(i, seat);
    // A rawcode is an object: build it (aimed at a point), or train / research / learn / buy it.
    if (!isOrderId(o.item)) {
      const code = rawcode(o.item);
      if (!code) return this.skip("bad rawcode");
      if (o.shape === "point" || (o.shape === "target" && o.x !== undefined)) return this.build(i, units, code, o, seat, queued);
      return this.object(i, units, code, seat);
    }
    if (o.shape === "target" && isReviveOrder(o.item)) return this.revive(i, units, o, seat);
    if (!units.length) return this.noUnits();
    const slot = itemUseSlot(o.item);
    if (slot >= 0) return this.useItem(i, units, slot, o, seat);
    const s = orderIdToString(o.item);
    if (o.item === SPECIAL_ORDERS.cancel) return this.cancel(units, seat);
    switch (s) {
      case "smart":
        return this.give(seat, this.smart(units, this.target(o), queued), "smart");
      case "attack":
        return this.give(seat, this.attack(units, this.target(o), queued), "attack");
      case "move": {
        const t = this.target(o);
        if (t.k === "unit") return this.give(seat, units.filter((u) => u !== t.u).map((u) => ({ c: "order", unitId: u.id, order: { kind: "follow", targetId: t.u.id }, queued })), "move");
        return this.give(seat, this.groupMove(units, this.pointOf(t), queued, "move"), "move");
      }
      case "patrol": {
        const p = this.pointOf(this.target(o));
        return this.give(seat, units.map((u) => ({ c: "order", unitId: u.id, order: { kind: "patrol", x: p[0], y: p[1] }, queued })), "patrol");
      }
      case "attackground": {
        const p = this.pointOf(this.target(o));
        return this.give(seat, units.map((u) => ({ c: "order", unitId: u.id, order: { kind: "attackground", x: p[0], y: p[1] }, queued })), "attackground");
      }
      case "holdposition":
        return this.give(seat, units.map((u) => ({ c: "order", unitId: u.id, order: { kind: "hold" }, queued })), "hold");
      case "stop":
        return this.give(seat, units.map((u) => ({ c: "order", unitId: u.id, order: { kind: "stop" }, queued: false })), "stop");
      case "setrally": {
        const t = this.target(o);
        return this.give(seat, units.filter((u) => this.host.sim.acceptsRally(u.id)).map((u) => this.rally(u, t)), "setrally");
      }
      case "returnresources":
        return this.give(seat, units.filter((u) => u.worker).map((u) => ({ c: "order", unitId: u.id, order: { kind: "returnresources" }, queued })), s);
      case "resumeharvesting": {
        // 852017 is the Return Resources button pressed on a worker with NOTHING in its hands:
        // the game sends a loaded worker's press as `returnresources` (852020) and an empty
        // one's as this, which walks it back to the node it last worked. Ours has no such
        // order, so it is the harvest of that node — or nothing, for a worker still at it
        // (re-issuing a mine's crew restarts its trip) or one that never worked anywhere.
        const cmds: Command[] = [];
        let already = 0;
        for (const u of units) {
          if (!u.worker) continue;
          if (u.worker.carryGold > 0 || u.worker.carryLumber > 0) cmds.push({ c: "order", unitId: u.id, order: { kind: "returnresources" }, queued });
          else if (u.resKind && u.order === "harvest") already++;
          else if (u.resKind) cmds.push({ c: "order", unitId: u.id, order: { kind: "harvest", res: u.resKind, nodeId: u.resId }, queued });
        }
        if (cmds.length || !already) return cmds.length ? this.give(seat, cmds, s) : this.skip("nothing to resume");
        this.stats.issued++;
        return this.mark(Outcome.Ok);
      }
      case "harvest": {
        const t = this.target(o);
        return this.give(seat, this.smart(units.filter((u) => u.worker), t, queued), "harvest");
      }
      case "repair": {
        // Repair aimed at our own building still going up is POWERBUILDING it — how a Human
        // player sends more Peasants onto an Altar — exactly as the game's own Repair button
        // turns it (rts.ts `repairAt` → `resumeBuildAt`); anything else is the repair job.
        // As a cast it reached nobody: the authority's repair takes only a FINISHED building.
        const t = this.target(o);
        if (t.k !== "unit") return this.skip("repair on nothing");
        const tu = t.u;
        const scaffold = !!tu.building && tu.building.constructionLeft > 0;
        const cmds: Command[] = units.filter((u) => u.worker && u !== tu).map((u) =>
          scaffold && tu.owner === u.owner
            ? { c: "order", unitId: u.id, order: { kind: "buildresume", buildingId: tu.id }, queued }
            : { c: "repair", unitId: u.id, buildingId: tu.id, queued });
        return cmds.length ? this.give(seat, cmds, s) : this.noUnits();
      }
      case "":
        return this.skip(`order id ${o.item}`);
      default:
        return this.cast(i, units, s, o, seat, queued);
    }
  }

  /** Find what a target order was aimed at, by its binding or by where it stood. */
  private target(o: W3gOrder): Target {
    const x = o.x ?? 0;
    const y = o.y ?? 0;
    if (o.shape === "typed") return this.typedTarget(o);
    if (o.shape !== "target" || !o.target || isNoObject(o.target)) return { k: "ground", x, y };
    const sim = this.host.sim;
    const key = objKey(o.target);
    const info = this.timeline.objects.get(key);
    const held = this.binder.peek(key);
    if (held) return { k: "unit", u: held };
    // A unit some player gave orders to: that player's unit, by the binding's own rule.
    if (info && info.orderedBy >= 0) {
      const seat = this.seats.get(info.orderedBy);
      const u = seat === undefined ? undefined : this.binder.own(key, seat);
      if (u) return { k: "unit", u };
    }
    // Things that do not move are where the file says they are.
    const it = this.itemNear(x, y);
    if (it) return { k: "item", it };
    const mine = sim.nearestMine(x, y, STATIC_REACH);
    if (mine) return { k: "mine", m: mine };
    // A unit: the nearest of the type the file knows it as, else the nearest of anything. The
    // spot is exactly where the clicked thing stood, whoever's it was.
    const near = this.unitNear(x, y, info?.type ?? "");
    if (near) {
      this.stats.targetByPlace++;
      // Kept as the id's binding only when it is what the file says the id IS: the
      // nearest-of-anything fallback found a murloc standing where a Demon Hunter we had not
      // trained yet was clicked, and pinned, every later order to the hero went to the creep.
      if (!this.binder.isBound(near.id) && (!info?.type || info.type === near.typeId)) this.binder.pin(key, near);
      return { k: "unit", u: near };
    }
    const tree = sim.nearestTree(x, y, STATIC_REACH);
    if (tree) return { k: "tree", t: tree };
    this.stats.targetLost++;
    return { k: "ground", x, y };
  }

  /** A 0x14 order: aimed at an object named by its TYPE at (x2, y2) — a tree, a mine, a shop. */
  private typedTarget(o: W3gOrder): Target {
    const sim = this.host.sim;
    const type = rawcode(o.item2 ?? 0);
    const x = o.x2 ?? o.x ?? 0;
    const y = o.y2 ?? o.y ?? 0;
    if (MINE_TYPES.has(type)) {
      const m = sim.nearestMine(x, y, STATIC_REACH);
      if (m) return { k: "mine", m };
    }
    const u = type && this.host.tables.unit(type) ? this.unitNear(x, y, type) : undefined;
    if (u) return { k: "unit", u };
    const t = sim.nearestTree(x, y, STATIC_REACH);
    if (t) return { k: "tree", t };
    this.stats.targetLost++;
    return { k: "ground", x: o.x ?? x, y: o.y ?? y };
  }

  private itemNear(x: number, y: number): WItem | undefined {
    let best: WItem | undefined;
    let bestD = STATIC_REACH * STATIC_REACH;
    for (const it of this.host.sim.groundItems()) {
      const d = (it.x - x) ** 2 + (it.y - y) ** 2;
      if (d <= bestD) (best = it), (bestD = d);
    }
    return best;
  }

  /** The nearest live unit to (x, y): of `type` within TYPED_REACH, else of anything within
   *  ANY_REACH. */
  private unitNear(x: number, y: number, type: string): WUnit | undefined {
    let typed: WUnit | undefined;
    let typedD = TYPED_REACH * TYPED_REACH;
    let any: WUnit | undefined;
    let anyD = ANY_REACH * ANY_REACH;
    for (const u of this.host.sim.units.values()) {
      if (u.hp <= 0) continue;
      const d = (u.x - x) ** 2 + (u.y - y) ** 2;
      if (type && u.typeId === type && d <= typedD) (typed = u), (typedD = d);
      if (d <= anyD) (any = u), (anyD = d);
    }
    return typed ?? any;
  }

  private pointOf(t: Target): [number, number] {
    switch (t.k) {
      case "ground":
        return [t.x, t.y];
      case "unit":
        return [t.u.x, t.u.y];
      case "mine":
        return [t.m.x, t.m.y];
      case "tree":
        return [t.t.x, t.t.y];
      case "item":
        return [t.it.x, t.it.y];
    }
  }

  private groupMove(units: WUnit[], p: [number, number], queued: boolean, kind: "move" | "attackmove"): Command[] {
    const movers = units.filter((u) => !u.building || u.uprooted);
    const slots = this.host.groupTargets(movers.map((u) => u.id), p[0], p[1]);
    return movers.map((u) => {
      const [x, y] = slots.get(u.id) ?? p;
      return { c: "order", unitId: u.id, order: { kind, x, y }, queued };
    });
  }

  /** A rally flag, resolved as rts.ts `resolveRally` resolves the player's own: a flag on a
   *  UNIT follows it, a flag on an Entangled or Haunted Gold Mine is a flag on the GOLD under
   *  it (so a Wisp trained to it climbs in — rallied as "follow the building" it stood beside
   *  the mine, and a night elf re-enactment mined 38 % less gold than its original), and a
   *  flag on any other building is a flag on the ground. */
  private rally(b: WUnit, t: Target): Command {
    switch (t.k) {
      case "unit": {
        const u = t.u;
        if (u.building) {
          for (const m of this.host.sim.mines.values()) {
            if (m.entangledBy === u.id) return { c: "rally", unitId: b.id, x: m.x, y: m.y, kind: "mine", targetId: m.id };
          }
          return { c: "rally", unitId: b.id, x: u.x, y: u.y, kind: "point", targetId: 0 };
        }
        return { c: "rally", unitId: b.id, x: u.x, y: u.y, kind: "unit", targetId: u.id };
      }
      case "mine":
        return { c: "rally", unitId: b.id, x: t.m.x, y: t.m.y, kind: "mine", targetId: t.m.id };
      case "tree":
        return { c: "rally", unitId: b.id, x: t.t.x, y: t.t.y, kind: "tree", targetId: t.t.id };
      default: {
        const [x, y] = this.pointOf(t);
        return { c: "rally", unitId: b.id, x, y, kind: "point", targetId: 0 };
      }
    }
  }

  /** A RIGHT-CLICK — what it means is decided by what it hit (rts.ts `moveAt`). */
  private smart(units: WUnit[], t: Target, queued: boolean): Command[] {
    const sim = this.host.sim;
    const out: Command[] = [];
    // A production building's right-click is its rally point (an uprooted Ancient walks instead).
    const rallying = units.filter((u) => sim.acceptsRally(u.id));
    for (const b of rallying) out.push(this.rally(b, t));
    const rest = units.filter((u) => !rallying.includes(u) && (!u.building || u.uprooted));
    if (!rest.length) return out;
    const each = (fn: (u: WUnit) => Command | null): void => {
      for (const u of rest) {
        const c = fn(u);
        if (c) out.push(c);
      }
    };
    switch (t.k) {
      case "ground":
        out.push(...this.groupMove(rest, [t.x, t.y], queued, "move"));
        break;
      case "item":
        // Picked up by the first unit that can carry it; the rest walk there.
        out.push({ c: "getitem", unitId: rest[0].id, itemId: t.it.id });
        out.push(...this.groupMove(rest.slice(1), [t.it.x, t.it.y], queued, "move"));
        break;
      case "mine": {
        const m = t.m;
        const host = m.entangledBy > 0 ? sim.units.get(m.entangledBy) : undefined;
        each((u) => {
          if (u.uprooted && u.abilities.some((a) => a.code === "Aent" && a.level >= 1)) return { c: "order", unitId: u.id, order: { kind: "entangleat", mineId: m.id }, queued };
          // A mine with a building over it: a Wisp climbs into its Entangled mine, an Acolyte
          // kneels in the Haunted one's ring (a harvest of the mine itself, world.ts
          // issueHarvest), and anything that mines neither way — a Ghoul — only walks there.
          if (host && u.worker?.gold && !u.worker.minesInRing) return { c: "garrison", unitId: u.id, buildingId: host.id };
          if (host && !u.worker?.minesInRing) return { c: "order", unitId: u.id, order: { kind: "move", x: m.x, y: m.y }, queued };
          if (u.worker?.gold) return { c: "order", unitId: u.id, order: { kind: "harvest", res: "gold", nodeId: m.id }, queued };
          return { c: "order", unitId: u.id, order: { kind: "move", x: m.x, y: m.y }, queued };
        });
        break;
      }
      case "tree":
        each((u) => {
          if (u.worker?.lumber) return { c: "order", unitId: u.id, order: { kind: "harvest", res: "lumber", nodeId: t.t.id }, queued };
          if (u.uprooted && u.abilities.some((a) => a.code === "Aeat" && a.level >= 1)) return { c: "cast", unitId: u.id, code: "Aeat", targetId: 0, x: t.t.x, y: t.t.y, queued };
          return { c: "order", unitId: u.id, order: { kind: "move", x: t.t.x, y: t.t.y }, queued };
        });
        break;
      case "unit": {
        const tu = t.u;
        each((u) => {
          if (u === tu) return null;
          if (sim.hostile(u, tu)) return { c: "order", unitId: u.id, order: { kind: "attack", targetId: tu.id, solo: rest.length === 1 }, queued };
          if (tu.targetKey) return { c: "order", unitId: u.id, order: { kind: "attack", targetId: tu.id, force: true, solo: rest.length === 1 }, queued };
          const own = tu.owner === u.owner;
          if (tu.building) {
            const w = u.worker;
            const built = tu.building.constructionLeft <= 0;
            // A HAUNTED GOLD MINE covers the rock, so "go and mine" lands on the building: a ring
            // miner is sent to the mine underneath, as rts.ts `orderOnBuilding` sends it.
            if (!sim.hostile(u, tu) && w?.minesInRing) {
              const ring = [...sim.mines.values()].find((m) => m.entangledBy === tu.id);
              if (ring) return { c: "order", unitId: u.id, order: { kind: "harvest", res: "gold", nodeId: ring.id }, queued };
            }
            if (own && w && built && ((w.carryGold > 0 && tu.depotGold) || (w.carryLumber > 0 && tu.depotLumber))) return { c: "order", unitId: u.id, order: { kind: "returnresources", depotId: tu.id }, queued };
            if (own && w && !built) return { c: "order", unitId: u.id, order: { kind: "buildresume", buildingId: tu.id }, queued };
            if (w && built && tu.hp < tu.maxHp) return { c: "repair", unitId: u.id, buildingId: tu.id, queued };
            if (own && w && tu.garrisonCap > tu.garrison.length) return { c: "garrison", unitId: u.id, buildingId: tu.id };
            return { c: "order", unitId: u.id, order: { kind: "move", x: tu.x, y: tu.y, targetId: tu.id }, queued };
          }
          if (sim.isTransport(tu)) return { c: "garrison", unitId: u.id, buildingId: tu.id };
          if (u.worker && tu.mechanical && tu.hp < tu.maxHp) return { c: "repair", unitId: u.id, buildingId: tu.id, queued };
          return { c: "order", unitId: u.id, order: { kind: "follow", targetId: tu.id }, queued };
        });
        break;
      }
    }
    return out;
  }

  /** The Attack command: at a unit (forced — it was pointed at), else an attack-move. */
  private attack(units: WUnit[], t: Target, queued: boolean): Command[] {
    const movers = units.filter((u) => !u.building || u.uprooted);
    const towers = units.filter((u) => u.building && !u.uprooted);
    switch (t.k) {
      case "unit":
        return [...movers, ...towers].filter((u) => u !== t.u).map((u) => ({ c: "order", unitId: u.id, order: { kind: "attack", targetId: t.u.id, force: !this.host.sim.hostile(u, t.u), solo: units.length === 1 }, queued }));
      case "tree":
        return movers.map((u) => ({ c: "order", unitId: u.id, order: { kind: "attacktree", treeId: t.t.id }, queued }));
      case "item":
        return movers.map((u) => ({ c: "order", unitId: u.id, order: { kind: "attackitem", itemId: t.it.id }, queued }));
      default:
        return this.groupMove(movers, this.pointOf(t), queued, "attackmove");
    }
  }

  /** Cancel (Escape on a card): a building under construction is abandoned, a queue loses its
   *  last job, anything else stops. */
  private cancel(units: WUnit[], seat: number): void {
    const cmds: Command[] = units.map((u) => {
      if (u.building && u.building.constructionLeft > 0) return { c: "cancelbuild", buildingId: u.id };
      if (u.building && u.building.queue.length) return { c: "canceltrain", buildingId: u.id, index: -1 };
      return { c: "order", unitId: u.id, order: { kind: "stop" }, queued: false };
    });
    this.give(seat, cmds, "cancel");
  }

  /** A worker told to put a building down at a point. One worker: the active one. */
  private build(i: Intent, units: WUnit[], code: string, o: W3gOrder, seat: number, queued: boolean): void {
    const workers = this.active(i, units).filter((u) => u.worker || u.typeId === "uaco" || u.typeId === "ewsp");
    const x = o.x ?? 0;
    const y = o.y ?? 0;
    const lead = this.binder.peek(i.activeUnit);
    const who = lead && workers.includes(lead) ? lead : workers[0];
    if (!who) return this.noUnits();
    this.give(seat, [{ c: "build", unitId: who.id, defId: code, x, y, queued }], "build");
  }

  /** A rawcode with no target: train or hire it, research it, learn it, buy it, or revive the
   *  hero it names — which one, by what the code is and what was selected. */
  private object(i: Intent, units: WUnit[], code: string, seat: number): void {
    const tables = this.host.tables;
    const def = tables.unit(code);
    // A hero's skill: the code is an ability, and the hero is the one whose card it was.
    if (!def && tables.ability(code)) {
      const hero = this.active(i, units).find((u) => u.abilities.some((a) => a.id === code)) ?? this.active(i, units)[0];
      if (!hero) return this.noUnits();
      return this.give(seat, [{ c: "learnskill", unitId: hero.id, abilityId: code }], "learnskill");
    }
    // Shops and Taverns are nobody's: found by type, near the seat's own units.
    const shops = units.length ? this.active(i, units) : this.neutralSelection(i, seat);
    if (!shops.length) return this.noUnits();
    if (def) {
      // A dead hero of that type: revive it at the altar.
      const fallen = def.isHero ? this.host.sim.fallenHeroesOf(seat).find((f) => f.typeId === code) : undefined;
      if (fallen) return this.give(seat, [{ c: "revive", buildingId: shops[0].id, heroId: fallen.id }], "revive");
      // A building's type on a building: its next tier (Town Hall → Keep).
      if (def.isBuilding) return this.give(seat, [{ c: "upgradebuilding", buildingId: shops[0].id, toTypeId: code }], "upgradebuilding");
      // Train at the building of the subgroup with the shortest queue, as the game does.
      const b = [...shops].sort((p, q) => (p.building?.queue.length ?? 0) - (q.building?.queue.length ?? 0))[0];
      return this.give(seat, [{ c: "train", buildingId: b.id, unitId: code }], "train");
    }
    if (tables.isUpgrade(code)) return this.give(seat, [{ c: "research", buildingId: shops[0].id, upgradeId: code }], "research");
    if (tables.isItem(code)) return this.give(seat, [{ c: "buyitem", shopId: shops[0].id, itemId: code }], "buyitem");
    this.skip("unknown rawcode");
  }

  /** A REVIVE (`isReviveOrder`): the hero the file names, brought back at the selected altar —
   *  or at the Tavern, which is nobody's and is found by type as a shop is. */
  private revive(i: Intent, units: WUnit[], o: W3gOrder, seat: number): void {
    const key = o.target && !isNoObject(o.target) ? objKey(o.target) : "";
    const fallen = this.host.sim.fallenHeroesOf(seat);
    const was = key ? this.binder.lastId(key) : undefined;
    const type = this.timeline.objects.get(key)?.type ?? "";
    const hero = fallen.find((f) => f.id === was) ?? fallen.find((f) => f.typeId === type);
    if (!hero) return this.noUnits(); // ours is not dead — or was never made
    const own = this.active(i, units).filter((u) => u.building);
    const sites = own.length ? own : units.filter((u) => u.building).length ? units.filter((u) => u.building) : this.neutralSelection(i, seat);
    if (!sites.length) return this.noUnits();
    this.give(seat, [{ c: "revive", buildingId: sites[0].id, heroId: hero.id }], "revive");
  }

  /** The selected NEUTRAL building (a Goblin Merchant, a Tavern): by its type, the one nearest
   *  the seat's own units — you buy where your hero stands. */
  private neutralSelection(i: Intent, seat: number): WUnit[] {
    const type = this.timeline.objects.get(i.selection[0] ?? "")?.type || i.activeType;
    if (!type) return [];
    const mine = [...this.host.sim.units.values()].filter((u) => u.owner === seat && u.hp > 0 && !u.building);
    let best: WUnit | undefined;
    let bestD = Infinity;
    for (const u of this.host.sim.units.values()) {
      if (u.typeId !== type || u.hp <= 0) continue;
      const d = Math.min(...mine.map((m) => (m.x - u.x) ** 2 + (m.y - u.y) ** 2));
      if (d < bestD) (best = u), (bestD = d);
    }
    if (best) this.binder.pin(i.selection[0] ?? "", best);
    return best ? [best] : [];
  }

  private useItem(i: Intent, units: WUnit[], slot: number, o: W3gOrder, seat: number): void {
    const hero = this.binder.peek(i.activeUnit) ?? this.active(i, units)[0];
    if (!hero) return this.noUnits();
    const t = this.target(o);
    const targetId = t.k === "unit" ? t.u.id : 0;
    const [x, y] = t.k === "ground" && o.shape === "none" ? [0, 0] : this.pointOf(t);
    this.give(seat, [{ c: "useitem", unitId: hero.id, slot, targetId, x, y }], "useitem");
  }

  /** An ability's order, by its order STRING — matched against the unit's own abilities, as
   *  `Authority.castOrder` matches a script's. A spell aimed at something is cast by ONE unit of
   *  the subgroup (the first that has it); an instant one by every unit that has it. */
  private cast(i: Intent, units: WUnit[], s: string, o: W3gOrder, seat: number, queued: boolean): void {
    const tables = this.host.tables;
    const t = o.shape === "none" ? null : this.target(o);
    const cmds: Command[] = [];
    let already = false; // an autocast already switched the way the order asks
    for (const u of this.active(i, units)) {
      for (const ab of u.abilities) {
        const def = tables.ability(ab.id);
        if (!def) continue;
        if (def.orderOn === s || def.orderOff === s) {
          // An autocast toggle: the command FLIPS it, so it is sent only where the switch is not
          // already as the order asks.
          if (ab.autocastOn !== (def.orderOn === s)) cmds.push({ c: "autocast", unitId: u.id, code: ab.code });
          else already = true;
          break;
        }
        if (def.order !== s && def.unOrder !== s) continue;
        if (!t) cmds.push({ c: "cast", unitId: u.id, code: ab.id, targetId: 0, x: 0, y: 0, queued });
        else {
          const [x, y] = this.pointOf(t);
          cmds.push({ c: "cast", unitId: u.id, code: ab.id, targetId: t.k === "unit" ? t.u.id : 0, x, y, queued });
        }
        break;
      }
      if (t && cmds.length) break;
    }
    if (!cmds.length) {
      if (already) {
        this.stats.issued++;
        return this.mark(Outcome.Ok);
      }
      return this.skip(`no ability for "${s}"`);
    }
    this.give(seat, cmds, `cast ${s}`);
  }
}
