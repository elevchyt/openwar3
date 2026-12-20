// STEERING: a re-enacted match held to the original's state (docs/w3ga.md "Steering").
//
// The driver (driver.ts) gives the match the original players' ORDERS; the two engines do not
// fight alike, so the match drifts. A `.w3ga` (w3ga.ts) says what the original's state WAS,
// sampled every 0.8 game seconds. The steerer runs beside the driver, and at each sample time
// compares the seats it drives with that state and corrects what differs — through `fix`, which
// records each correction as an input of the `.o3r` (game/replayFix.ts), so the result plays back
// exactly without the `.w3ga` and without this file.
//
// What is corrected, per seat, and how (every number here is OURS):
//   - the BANK: set to the original's at every sample where it differs;
//   - each HERO, paired with ours by type in the order they came: level and experience raised,
//     life and mana set when they are more than a tenth apart, killed when the original's is
//     dead, revived when the original's stands, its belt slot by slot; a hero the original had
//     and ours never trained is made at the seat's hall after `HERO_GRACE_MS`;
//   - UNIT COUNTS by kind (`ut`): ours above the original's for `GRACE_MS` — the most wounded
//     are killed; below — the missing ones are made beside the seat's others of that kind, else
//     at its hall. Counts, not bodies: the API has no single unit (docs/w3ga.md);
//   - BUILDINGS (`st`), after `GRACE_MS`: a building of ours whose next tier the original has
//     instead (a Town Hall where the original's is a Keep) is UPGRADED in place; one the original
//     no longer had at all is destroyed; and a FINISHED one the original had and ours has not
//     even begun is made at the spot the original's player ordered it built — the `.w3ga` says
//     nothing of where a building stands, but the `.w3g`'s build order does (`BuildSite`);
//   - RESEARCH (`up`): a level the original reached and ours had not is granted.
//
// The grace periods are there because the two matches are a few seconds apart in everything:
// a Footman trained at 3:02 there and at 3:05 here is not a Footman to make and then kill.
import type { Fix } from "../game/fixes";
import type { W3ga } from "./w3ga";

// Ours: how long a difference in a count must last before it is corrected.
const GRACE_MS = 4000;
// Ours: a hero takes longer to arrive than a soldier (an altar's clock, a Tavern walk).
const HERO_GRACE_MS = 20000;
// Ours: how far apart life and mana may be before they are set (a fraction of the pool).
const HP_SLACK = 0.1;
const MANA_SLACK = 0.2;

/** A unit, as the steerer reads it — a subset of the sim's `SimUnit`. */
export interface SUnit {
  readonly id: number;
  readonly owner: number;
  readonly typeId: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly mana: number;
  readonly maxMana: number;
  readonly isHero: boolean;
  readonly isIllusion: boolean;
  readonly level: number;
  readonly xp: number;
  readonly building: { readonly constructionLeft: number } | null;
  readonly inventory: ReadonlyArray<{ readonly itemId: string; readonly charges: number } | null>;
}

/** What the steerer needs of the match. */
export interface SteerHost {
  units(): Iterable<SUnit>;
  /** What a building may become (`Upgrade`: Town Hall → Keep). */
  upgradesTo(type: string): readonly string[];
  bank(player: number): { readonly gold: number; readonly lumber: number };
  fallenHeroes(player: number): ReadonlyArray<{ readonly id: number; readonly typeId: string }>;
  researchLevel(player: number, tech: string): number;
  /** Apply and RECORD a correction (`RtsController.fix`). */
  fix(player: number, f: Fix): boolean;
}

/** Where a player of the `.w3g` ordered a building of `type` built, and when. */
export interface BuildSite {
  ms: number;
  type: string;
  x: number;
  y: number;
}

// Ours: a site is taken when a building of anybody's stands this close to it (world units). A
// Farm is 128 across, so two sites closer than this are the same plot ordered twice.
const SITE_TAKEN = 96;

/** How many corrections of each kind were made — the measure of how far the match drifted. */
export type SteerStats = Record<Fix["f"], number>;

interface HeroState {
  type: string;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  firstMs: number;
  belt: Array<{ type: string | null; charges: number }>;
}

interface SeatState {
  gold: number;
  lumber: number;
  heroes: HeroState[];
  /** Units by kind: how many stand. */
  units: Map<string, number>;
  /** Buildings by kind, finished or going up. */
  buildings: Map<string, number>;
  /** Finished buildings by kind. */
  finished: Map<string, number>;
  research: Map<string, number>;
}

export class Steerer {
  private cursor = 0;
  private readonly seats = new Map<number, SeatState>();
  /** Our hero bound to the original's hero `n` of a seat. */
  private readonly heroOf = new Map<string, number>();
  /** Since when a count has differed, and in which direction (`grace`). */
  private readonly since = new Map<string, { ms: number; sign: number }>();
  readonly stats: SteerStats = { bank: 0, hero: 0, morph: 0, kill: 0, spawn: 0, revive: 0, slot: 0, research: 0 };

  /**
   * `seatOf` maps a `.w3ga` seat (the API's player id) to the seat of ours that re-enacts it;
   * a seat with no entry is left alone. `sites` are the `.w3g`'s build orders, by OUR seat.
   */
  constructor(
    private readonly host: SteerHost,
    w3ga: W3ga,
    private readonly seatOf: ReadonlyMap<number, number>,
    private readonly sites: ReadonlyMap<number, readonly BuildSite[]> = new Map(),
  ) {
    this.lines = linesOf(w3ga);
  }

  private readonly lines: Line[];

  /** Read the file up to `nowMs` and correct what differs. Call once a game step or so. */
  tick(nowMs: number): void {
    let moved = false;
    while (this.cursor < this.lines.length && this.lines[this.cursor].ms <= nowMs) {
      this.read(this.lines[this.cursor++]);
      moved = true;
    }
    if (!moved) return; // nothing new since the last sample: nothing to compare against
    for (const [w3gaSeat, seat] of this.seatOf) {
      const s = this.seats.get(w3gaSeat);
      if (s) this.steer(nowMs, w3gaSeat, seat, s);
    }
  }

  private seat(n: number): SeatState {
    let s = this.seats.get(n);
    if (!s) this.seats.set(n, (s = { gold: 0, lumber: 0, heroes: [], units: new Map(), buildings: new Map(), research: new Map(), finished: new Map() }));
    return s;
  }

  private read(l: Line): void {
    const s = this.seat(l.seat);
    switch (l.k) {
      case "bank":
        s.gold = l.gold;
        s.lumber = l.lumber;
        return;
      case "hero": {
        const h = (s.heroes[l.n] ??= { ...l.hero, firstMs: l.ms, belt: [] });
        Object.assign(h, l.hero);
        return;
      }
      case "slot": {
        const h = s.heroes[l.n];
        if (h) h.belt[l.slot] = { type: l.type, charges: l.charges };
        return;
      }
      case "units":
        s.units.set(l.type, l.alive);
        return;
      case "buildings":
        s.buildings = l.built;
        s.finished = l.finished;
        return;
      case "research":
        s.research.set(l.tech, l.level);
        return;
    }
  }

  private fix(seat: number, f: Fix): void {
    if (this.host.fix(seat, f)) this.stats[f.f]++;
  }

  /** True once a difference of this sign has lasted `wait` ms; a change of sign starts again. */
  private grace(key: string, sign: number, nowMs: number, wait: number): boolean {
    if (!sign) {
      this.since.delete(key);
      return false;
    }
    const was = this.since.get(key);
    if (!was || was.sign !== sign) {
      this.since.set(key, { ms: nowMs, sign });
      return false;
    }
    if (nowMs - was.ms < wait) return false;
    this.since.delete(key);
    return true;
  }

  private steer(nowMs: number, w3gaSeat: number, seat: number, s: SeatState): void {
    const host = this.host;
    const bank = host.bank(seat);
    if (bank.gold !== s.gold || bank.lumber !== s.lumber) this.fix(seat, { f: "bank", gold: s.gold, lumber: s.lumber });

    const mine: SUnit[] = [];
    for (const u of host.units()) if (u.owner === seat && !u.isIllusion) mine.push(u);
    const hall = mine.filter((u) => u.building && u.building.constructionLeft <= 0 && u.hp > 0).sort((a, b) => b.maxHp - a.maxHp)[0] ?? mine[0];

    // Heroes.
    const living = new Map(mine.filter((u) => u.isHero && u.hp > 0).map((u) => [u.id, u]));
    const fallen = new Map(host.fallenHeroes(seat).map((f) => [f.id, f]));
    const taken = new Set(this.heroOf.values());
    s.heroes.forEach((h, n) => {
      if (!h) return;
      const key = `${w3gaSeat}.${n}`;
      let id = this.heroOf.get(key);
      if (id === undefined || (!living.has(id) && !fallen.has(id))) {
        id = [...living.values(), ...fallen.values()].filter((u) => u.typeId === h.type && !taken.has(u.id)).map((u) => u.id).sort((a, b) => a - b)[0];
        if (id === undefined) {
          if (h.hp > 0 && hall && nowMs - h.firstMs >= HERO_GRACE_MS) this.fix(seat, { f: "spawn", type: h.type, x: hall.x, y: hall.y });
          return;
        }
        this.heroOf.set(key, id);
        taken.add(id);
      }
      const ours = living.get(id);
      if (h.hp <= 0) {
        if (ours) this.fix(seat, { f: "kill", unit: id });
        return;
      }
      if (!ours) {
        if (fallen.has(id) && hall) this.fix(seat, { f: "revive", unit: id, x: hall.x, y: hall.y });
        return;
      }
      if (h.level > ours.level || h.xp > ours.xp || Math.abs(h.hp - ours.hp) > ours.maxHp * HP_SLACK || Math.abs(h.mana - ours.mana) > Math.max(1, ours.maxMana) * MANA_SLACK) {
        this.fix(seat, { f: "hero", unit: id, level: h.level, xp: h.xp, hp: h.hp, mana: h.mana });
      }
      for (let slot = 0; slot < Math.min(6, ours.inventory.length); slot++) {
        const want = h.belt[slot];
        if (!want) continue;
        const have = ours.inventory[slot];
        if ((have?.itemId ?? null) === want.type && (!want.type || have!.charges === want.charges)) continue;
        this.fix(seat, { f: "slot", unit: id, slot, item: want.type, charges: want.charges });
      }
    });

    // Units by kind.
    const kinds = new Map<string, SUnit[]>();
    for (const u of mine) {
      if (u.isHero || u.building || u.hp <= 0) continue;
      let list = kinds.get(u.typeId);
      if (!list) kinds.set(u.typeId, (list = []));
      list.push(u);
    }
    for (const type of new Set([...s.units.keys(), ...kinds.keys()])) {
      const want = s.units.get(type) ?? 0;
      const have = kinds.get(type) ?? [];
      const diff = have.length - want;
      if (!this.grace(`u${seat}.${type}`, Math.sign(diff), nowMs, GRACE_MS)) continue;
      if (diff > 0) {
        // The most wounded go first: the ones the original most likely lost.
        const doomed = [...have].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id).slice(0, diff);
        for (const u of doomed) this.fix(seat, { f: "kill", unit: u.id });
      } else {
        const at = have.length ? centre(have) : hall;
        if (!at) continue;
        for (let i = 0; i < -diff; i++) this.fix(seat, { f: "spawn", type, x: at.x, y: at.y });
      }
    }

    // Buildings: upgraded, taken away, or made at the original's spot.
    const standing = [...host.units()].filter((u) => u.building && u.hp > 0);
    const plotsTaken: Array<{ x: number; y: number }> = standing.map((u) => ({ x: u.x, y: u.y }));
    const ours = new Map<string, SUnit[]>();
    for (const u of standing) {
      if (u.owner !== seat || u.isIllusion) continue;
      let list = ours.get(u.typeId);
      if (!list) ours.set(u.typeId, (list = []));
      list.push(u);
    }
    // A building still going up counts as standing on both sides: it is there, unfinished.
    const have = (t: string): number => ours.get(t)?.length ?? 0;
    const want = (t: string): number => s.buildings.get(t) ?? 0;
    const types = [...new Set([...s.buildings.keys(), ...ours.keys()])];
    // A tier the original has and ours has not: one of our extras of the tier below becomes it.
    for (const to of types) {
      const short = want(to) - have(to);
      const below = types.find((from) => have(from) > want(from) && host.upgradesTo(from).includes(to));
      if (!this.grace(`m${seat}.${to}`, short > 0 && below ? 1 : 0, nowMs, GRACE_MS)) continue;
      const pool = (ours.get(below!) ?? []).filter((u) => u.building!.constructionLeft <= 0);
      for (const u of pool.slice(0, Math.min(short, have(below!) - want(below!)))) {
        this.fix(seat, { f: "morph", unit: u.id, type: to });
        ours.set(below!, ours.get(below!)!.filter((v) => v !== u));
        ours.set(to, [...(ours.get(to) ?? []), u]);
      }
    }
    for (const type of types) {
      const list = ours.get(type) ?? [];
      const extra = list.filter((u) => u.building!.constructionLeft <= 0).length - want(type);
      if (this.grace(`b${seat}.${type}`, Math.sign(Math.max(0, extra)), nowMs, GRACE_MS)) {
        const doomed = list.filter((u) => u.building!.constructionLeft <= 0).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp || a.id - b.id).slice(0, extra);
        for (const u of doomed) this.fix(seat, { f: "kill", unit: u.id });
      }
      // Made only once the original's is FINISHED and ours has not even been begun: one going
      // up somewhere else is ours, a few seconds behind.
      const missing = (s.finished.get(type) ?? 0) - list.length;
      if (!this.grace(`s${seat}.${type}`, missing > 0 ? 1 : 0, nowMs, GRACE_MS)) continue;
      const plots = (this.sites.get(seat) ?? []).filter((p) => p.type === type && p.ms <= nowMs);
      let made = 0;
      for (const p of plots) {
        if (made >= missing) break;
        if (plotsTaken.some((u) => Math.hypot(u.x - p.x, u.y - p.y) < SITE_TAKEN)) continue;
        this.fix(seat, { f: "spawn", type, x: p.x, y: p.y });
        plotsTaken.push(p);
        made++;
      }
    }

    // Research.
    for (const [tech, level] of s.research) {
      if (level > host.researchLevel(seat, tech)) this.fix(seat, { f: "research", tech, level });
    }
  }
}

function centre(us: readonly SUnit[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const u of us) (x += u.x), (y += u.y);
  return { x: x / us.length, y: y / us.length };
}

// ── the file, as the steerer reads it ──────────────────────────────────────────────────────

type Line =
  | { k: "bank"; ms: number; seat: number; gold: number; lumber: number }
  | { k: "hero"; ms: number; seat: number; n: number; hero: Omit<HeroState, "firstMs" | "belt"> }
  | { k: "slot"; ms: number; seat: number; n: number; slot: number; type: string | null; charges: number }
  | { k: "units"; ms: number; seat: number; type: string; alive: number }
  | { k: "buildings"; ms: number; seat: number; built: Map<string, number>; finished: Map<string, number> }
  | { k: "research"; ms: number; seat: number; tech: string; level: number };

/** The parts of a `.w3ga` that steer, as one list in clock order. */
function linesOf(w: W3ga): Line[] {
  const out: Line[] = [];
  for (const b of w.banks) out.push({ k: "bank", ms: b.ms, seat: b.slot, gold: b.gold, lumber: b.lumber });
  for (const h of w.heroes) {
    out.push({ k: "hero", ms: h.ms, seat: h.slot, n: h.n, hero: { type: h.type, level: h.level, xp: h.xp, hp: h.hp, maxHp: h.maxHp, mana: h.mana, maxMana: h.maxMana } });
  }
  for (const u of w.units) out.push({ k: "units", ms: u.ms, seat: u.slot, type: u.type, alive: u.alive });
  for (const r of w.records) {
    if (r.k === "hi") out.push({ k: "slot", ms: r.ms, seat: r.slot, n: r.n, slot: r.itemSlot, type: r.type, charges: r.charges });
    else if (r.k === "up") out.push({ k: "research", ms: r.ms, seat: r.slot, tech: r.type, level: r.level });
    else if (r.k === "st") {
      const built = new Map<string, number>();
      const finished = new Map<string, number>();
      for (const b of r.buildings) {
        built.set(b.type, (built.get(b.type) ?? 0) + 1);
        if (b.built >= 100) finished.set(b.type, (finished.get(b.type) ?? 0) + 1);
      }
      out.push({ k: "buildings", ms: r.ms, seat: r.slot, built, finished });
    }
  }
  // A stable sort keeps file order within one sample: a hero's line before its belt's.
  return out.sort((a, b) => a.ms - b.ms);
}
