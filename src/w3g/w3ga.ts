// `.w3ga` — a Warcraft III replay's STATE, as the real game itself reported it (docs/w3ga.md).
//
// A `.w3g` is the players' inputs and nothing else (README.md here). A `.w3ga` ("advanced") is the
// other half: what the original engine did with those inputs. It is made by playing the replay in
// the real Reforged client and reading the game's own OBSERVER API while it plays
// (tools/replay-converter/observe.cjs reads it, tools/replay-converter/record.cjs drives it). The map is not touched:
// an observer script in the map made the replay play a DIFFERENT game (docs/w3ga.md
// "Why not a map script"). This file is the ONE description of the format: the writer
// (`W3gaWriter`, snapshots in, change lines out) and the reader (`parseW3ga`).
//
// It is TEXT, one record a line, so it can be grepped, diffed and read by eye:
//
//     W3GA 2
//     # replay: testReplay2.w3g            ← `# key: value` lines, the recorder's
//     0 H v=2 source=observer-api refresh=200
//     0 pl 0 1 0 1 1 100 LemonHound
//     800 s 0 230 80 7 12 230 80 0 0 0 0 71
//     81200 h 0 0 Hpal 1 0 575 575 255 255 0 0 0 0 0 0 0 0 0 81200
//
// `<ms>` is the GAME clock (the one a `.w3g`'s time slots add up to). A record is written when
// what it says CHANGED since the last sample, so a value holds until the next line about it.
// The API refreshes on a WALL clock (200 ms at best), so how often a sample lands in game time
// is the playback speed × 200 ms: 0.8 game seconds at 4X. Everything here is what the API
// holds — per-seat totals, heroes one by one, everything else COUNTED by kind. There is no
// per-blow damage and no single unit's position in it; those are not in the API.
//
// A rawcode is its four characters, or `#xxxxxxxx` when one is not printable. `-` is "none".
// Like the rest of the reader, this imports nothing.

/** The format's version: the `W3GA <n>` line, and the header's `H v=<n>`. */
export const W3GA_VERSION = 2;

// ── What one read of the Observer API holds (tools/replay-converter/observe.cjs `Section.read`) ──────────

export interface ObsAbility {
  type: number;
  cooldown: number;
  remaining: number;
  level: number;
  hero: boolean;
  dealt: number;
  healed: number;
}
export interface ObsHero {
  type: number;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  dealt: number;
  taken: number;
  selfDamage: number;
  pick: number;
  healed: number;
  deaths: number;
  kills: number;
  selfKills: number;
  heroKills: number;
  buildingKills: number;
  aliveMs: number;
  abilities: ObsAbility[];
  items: { type: number; slot: number; charges: number }[];
}
export interface ObsPlayer {
  name: string;
  race: number;
  id: number;
  team: number;
  color: number;
  type: number;
  handicap: number;
  result: number;
  slotState: number;
  apm: number;
  gold: number;
  goldMined: number;
  goldUpkeep: number;
  goldTax: number;
  lumber: number;
  lumberMined: number;
  lumberUpkeep: number;
  lumberTax: number;
  foodCap: number;
  foodUsed: number;
  heroes: ObsHero[];
  structures: { type: number; built: number; upgrade: number }[];
  upgrades: { type: number; level: number; max: number; progress: number }[];
  units: { type: number; owner: number; alive: number; total: number; dealt: number; taken: number; healed: number }[];
  queue: { type: number; progress: number; kind: number }[];
  items: { type: number; level: number; collected: number; purchased: number; sold: number; used: number; destroyed: number; dealt: number; healed: number }[];
}
export interface ObsSnapshot {
  game: { inGame: boolean; clockMs: number; players: number; name: string; map: string };
  players: ObsPlayer[];
  shops: { type: number; owner: number; goods: { type: number; stock: number; max: number; cooldown: number; remaining: number }[] }[];
}

/** 'Hpal' for 0x4870616c; `#xxxxxxxx` for a number whose four bytes are not all printable. */
export function rawcode(n: number): string {
  if (!n) return "-";
  const b = [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  if (b.every((c) => c > 32 && c < 127)) return String.fromCharCode(...b);
  return "#" + (n >>> 0).toString(16).padStart(8, "0");
}

const f2 = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

/**
 * Snapshots in, `.w3ga` lines out. Each key (a seat's bank, one hero, one kind of unit…) is
 * written when its line would differ from the last one written for it. An ability is the one
 * exception: its cooldown runs down every sample, so it is written when its level or its totals
 * move, or when the cooldown goes UP — that is a cast.
 */
export class W3gaWriter {
  private last = new Map<string, string>();
  private cooldowns = new Map<string, number>();
  readonly lines: string[] = [];

  constructor(refreshMs: number) {
    this.lines.push(`0 H v=${W3GA_VERSION} source=observer-api refresh=${refreshMs}`);
  }

  private put(ms: number, key: string, body: string): void {
    if (this.last.get(key) === body) return;
    this.last.set(key, body);
    this.lines.push(`${ms} ${body}`);
  }

  add(s: ObsSnapshot): void {
    const ms = s.game.clockMs;
    for (const p of s.players) {
      const seat = p.id;
      this.put(ms, `pl${seat}`, `pl ${seat} ${p.race} ${p.team} ${p.color} ${p.type} ${p.handicap} ${p.name.replace(/\s/g, "_") || "-"}`);
      this.put(ms, `r${seat}`, `r ${seat} ${p.result} ${p.slotState}`);
      this.put(ms, `s${seat}`, `s ${seat} ${p.gold} ${p.lumber} ${p.foodUsed} ${p.foodCap} ${p.goldMined} ${p.lumberMined} ${p.goldUpkeep} ${p.lumberUpkeep} ${p.goldTax} ${p.lumberTax} ${p.apm}`);
      p.heroes.forEach((h, n) => {
        this.put(ms, `h${seat}.${n}`, `h ${seat} ${n} ${rawcode(h.type)} ${h.level} ${h.xp} ${h.hp} ${h.maxHp} ${h.mana} ${h.maxMana} ${h.dealt} ${h.taken} ${h.selfDamage} ${h.healed} ${h.deaths} ${h.kills} ${h.selfKills} ${h.heroKills} ${h.buildingKills} ${h.aliveMs}`);
        for (const a of h.abilities) {
          const key = `ha${seat}.${n}.${rawcode(a.type)}`;
          const was = this.cooldowns.get(key) ?? 0;
          this.cooldowns.set(key, a.remaining);
          const totals = `ha ${seat} ${n} ${rawcode(a.type)} ${a.level} ${a.hero ? 1 : 0} ${a.dealt} ${a.healed} ${f2(a.cooldown)}`;
          // A cooldown that went UP is a cast; every line carries what is left of the cooldown.
          if (a.remaining > was + 0.05 || this.last.get(key) !== totals) {
            this.last.set(key, totals);
            this.lines.push(`${ms} ${totals} ${f2(a.remaining)}`);
          }
        }
        for (let slot = 0; slot < 6; slot++) {
          const it = h.items.find((i) => i.slot === slot);
          this.put(ms, `hi${seat}.${n}.${slot}`, `hi ${seat} ${n} ${slot} ${it ? rawcode(it.type) : "-"} ${it ? it.charges : 0}`);
        }
      });
      for (const u of p.units) this.put(ms, `ut${seat}.${u.type}`, `ut ${seat} ${rawcode(u.type)} ${u.alive} ${u.total} ${u.dealt} ${u.taken} ${u.healed}`);
      this.put(ms, `st${seat}`, `st ${seat} ${p.structures.length ? p.structures.map((b) => `${rawcode(b.type)}/${b.built}/${b.upgrade}`).join(" ") : "-"}`);
      for (const u of p.upgrades) this.put(ms, `up${seat}.${u.type}`, `up ${seat} ${rawcode(u.type)} ${u.level} ${u.max} ${u.progress}`);
      this.put(ms, `q${seat}`, `q ${seat} ${p.queue.length ? p.queue.map((q) => `${rawcode(q.type)}/${q.progress}/${q.kind}`).join(" ") : "-"}`);
      for (const it of p.items) this.put(ms, `it${seat}.${it.type}`, `it ${seat} ${rawcode(it.type)} ${it.level} ${it.collected} ${it.purchased} ${it.sold} ${it.used} ${it.destroyed} ${it.dealt} ${it.healed}`);
    }
    s.shops.forEach((sh, n) => {
      this.put(ms, `sh${n}`, `sh ${n} ${rawcode(sh.type)} ${sh.owner} ${sh.goods.length ? sh.goods.map((g) => `${rawcode(g.type)}/${g.stock}/${g.max}`).join(" ") : "-"}`);
    });
  }

  /** The last line: was the replay played to its end. */
  end(ms: number, complete: boolean): void {
    this.lines.push(`${ms} end ${complete ? "complete" : "incomplete"}`);
  }

  text(meta: Record<string, string | number>): string {
    return [`W3GA ${W3GA_VERSION}`, ...Object.entries(meta).map(([k, v]) => `# ${k}: ${v}`), ...this.lines, ""].join("\n");
  }
}

// ── The reader ──────────────────────────────────────────────────────────────────────────────

export interface W3gaPlayer {
  slot: number;
  /** 1 human, 2 orc, 3 undead, 4 night elf (the API's `PlayerRace`). */
  race: number;
  team: number;
  color: number;
  /** 1 player, 2 computer, 3 neutral, 4 observer. */
  type: number;
  handicap: number;
  name: string;
}
export interface W3gaBank {
  ms: number;
  slot: number;
  gold: number;
  lumber: number;
  foodUsed: number;
  foodCap: number;
  goldMined: number;
  lumberMined: number;
  goldUpkeep: number;
  lumberUpkeep: number;
  goldTax: number;
  lumberTax: number;
  apm: number;
}
export interface W3gaHero {
  ms: number;
  slot: number;
  /** Its place in the seat's hero list, which is the order the heroes came. */
  n: number;
  type: string;
  level: number;
  xp: number;
  hp: number;
  maxHp: number;
  mana: number;
  maxMana: number;
  dealt: number;
  taken: number;
  selfDamage: number;
  healed: number;
  deaths: number;
  kills: number;
  selfKills: number;
  heroKills: number;
  buildingKills: number;
  aliveMs: number;
}
export interface W3gaAbility {
  ms: number;
  slot: number;
  n: number;
  type: string;
  level: number;
  hero: boolean;
  dealt: number;
  healed: number;
  cooldown: number;
  remaining: number;
}
export interface W3gaUnitKind {
  ms: number;
  slot: number;
  type: string;
  alive: number;
  total: number;
  dealt: number;
  taken: number;
  healed: number;
}
export type W3gaRecord =
  | { k: "r"; ms: number; slot: number; result: number; slotState: number }
  | { k: "hi"; ms: number; slot: number; n: number; itemSlot: number; type: string | null; charges: number }
  | { k: "st"; ms: number; slot: number; buildings: { type: string; built: number; upgrade: number }[] }
  | { k: "up"; ms: number; slot: number; type: string; level: number; max: number; progress: number }
  | { k: "q"; ms: number; slot: number; queue: { type: string; progress: number; kind: number }[] }
  | { k: "it"; ms: number; slot: number; type: string; level: number; collected: number; purchased: number; sold: number; used: number; destroyed: number; dealt: number; healed: number }
  | { k: "sh"; ms: number; n: number; type: string; owner: number; goods: { type: string; stock: number; max: number }[] };

export interface W3ga {
  version: number;
  meta: Record<string, string>;
  refreshMs: number;
  players: W3gaPlayer[];
  banks: W3gaBank[];
  heroes: W3gaHero[];
  abilities: W3gaAbility[];
  units: W3gaUnitKind[];
  /** Everything else, in file order. */
  records: W3gaRecord[];
  /** The clock of the last line, and whether the recorder saw the replay to its end. */
  endMs: number;
  complete: boolean;
}

export class W3gaError extends Error {}

export function parseW3ga(text: string): W3ga {
  const lines = text.split(/\r?\n/);
  const head = /^W3GA (\d+)$/.exec(lines[0] ?? "");
  if (!head) throw new W3gaError("not a .w3ga: no `W3GA <n>` line");
  const version = Number(head[1]);
  if (version !== W3GA_VERSION) throw new W3gaError(`a .w3ga of version ${version}; this reader is version ${W3GA_VERSION}`);
  const out: W3ga = { version, meta: {}, refreshMs: 0, players: [], banks: [], heroes: [], abilities: [], units: [], records: [], endMs: 0, complete: false };
  const parts = (s: string) => s.split("/");
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const meta = /^# ([^:]+): (.*)$/.exec(line);
    if (meta) {
      out.meta[meta[1]] = meta[2];
      continue;
    }
    const f = line.split(" ");
    const ms = Number(f[0]);
    const n = (j: number) => Number(f[j]);
    if (!Number.isFinite(ms) || f.length < 2) throw new W3gaError(`line ${i + 1}: ${line}`);
    out.endMs = Math.max(out.endMs, ms);
    switch (f[1]) {
      case "H":
        out.refreshMs = Number(/refresh=(\d+)/.exec(line)?.[1] ?? 0);
        break;
      case "pl": {
        const p = { slot: n(2), race: n(3), team: n(4), color: n(5), type: n(6), handicap: n(7), name: f.slice(8).join(" ") };
        const at = out.players.findIndex((q) => q.slot === p.slot);
        if (at < 0) out.players.push(p);
        else out.players[at] = p;
        break;
      }
      case "r":
        out.records.push({ k: "r", ms, slot: n(2), result: n(3), slotState: n(4) });
        break;
      case "s":
        out.banks.push({ ms, slot: n(2), gold: n(3), lumber: n(4), foodUsed: n(5), foodCap: n(6), goldMined: n(7), lumberMined: n(8), goldUpkeep: n(9), lumberUpkeep: n(10), goldTax: n(11), lumberTax: n(12), apm: n(13) });
        break;
      case "h":
        out.heroes.push({
          ms, slot: n(2), n: n(3), type: f[4], level: n(5), xp: n(6), hp: n(7), maxHp: n(8), mana: n(9), maxMana: n(10), dealt: n(11), taken: n(12),
          selfDamage: n(13), healed: n(14), deaths: n(15), kills: n(16), selfKills: n(17), heroKills: n(18), buildingKills: n(19), aliveMs: n(20),
        });
        break;
      case "ha":
        out.abilities.push({ ms, slot: n(2), n: n(3), type: f[4], level: n(5), hero: f[6] === "1", dealt: n(7), healed: n(8), cooldown: n(9), remaining: n(10) });
        break;
      case "hi":
        out.records.push({ k: "hi", ms, slot: n(2), n: n(3), itemSlot: n(4), type: f[5] === "-" ? null : f[5], charges: n(6) });
        break;
      case "ut":
        out.units.push({ ms, slot: n(2), type: f[3], alive: n(4), total: n(5), dealt: n(6), taken: n(7), healed: n(8) });
        break;
      case "st":
        out.records.push({ k: "st", ms, slot: n(2), buildings: f[3] === "-" ? [] : f.slice(3).map((x) => ({ type: parts(x)[0], built: Number(parts(x)[1]), upgrade: Number(parts(x)[2]) })) });
        break;
      case "up":
        out.records.push({ k: "up", ms, slot: n(2), type: f[3], level: n(4), max: n(5), progress: n(6) });
        break;
      case "q":
        out.records.push({ k: "q", ms, slot: n(2), queue: f[3] === "-" ? [] : f.slice(3).map((x) => ({ type: parts(x)[0], progress: Number(parts(x)[1]), kind: Number(parts(x)[2]) })) });
        break;
      case "it":
        out.records.push({ k: "it", ms, slot: n(2), type: f[3], level: n(4), collected: n(5), purchased: n(6), sold: n(7), used: n(8), destroyed: n(9), dealt: n(10), healed: n(11) });
        break;
      case "sh":
        out.records.push({ k: "sh", ms, n: n(2), type: f[3], owner: n(4), goods: f[5] === "-" ? [] : f.slice(5).map((x) => ({ type: parts(x)[0], stock: Number(parts(x)[1]), max: Number(parts(x)[2]) })) });
        break;
      case "end":
        out.complete = f[2] === "complete";
        break;
      default:
        throw new W3gaError(`line ${i + 1}: unknown record "${f[1]}"`);
    }
  }
  return out;
}

/**
 * Losses read off the unit counts: between two lines about one kind, what was born is the rise in
 * `total`, so what died (or became something else — an upgrade is a loss of the old kind) is
 * `alive before + born − alive now`. Heroes are not in the counts; their deaths are `h`'s `deaths`.
 */
export function unitLosses(w: W3ga): { ms: number; slot: number; type: string; count: number }[] {
  const was = new Map<string, W3gaUnitKind>();
  const out: { ms: number; slot: number; type: string; count: number }[] = [];
  for (const u of w.units) {
    const key = `${u.slot}.${u.type}`;
    const prev = was.get(key);
    was.set(key, u);
    if (!prev) continue;
    const lost = prev.alive + (u.total - prev.total) - u.alive;
    if (lost > 0) out.push({ ms: u.ms, slot: u.slot, type: u.type, count: lost });
  }
  return out;
}

/** Hero deaths: each rise in a hero's `deaths`, at the sample it was first seen. */
export function heroDeaths(w: W3ga): { ms: number; slot: number; n: number; type: string }[] {
  const was = new Map<string, number>();
  const out: { ms: number; slot: number; n: number; type: string }[] = [];
  for (const h of w.heroes) {
    const key = `${h.slot}.${h.n}`;
    const prev = was.get(key) ?? 0;
    was.set(key, h.deaths);
    for (let d = prev; d < h.deaths; d++) out.push({ ms: h.ms, slot: h.slot, n: h.n, type: h.type });
  }
  return out;
}

/** A short account for a person: what the file holds. */
export function summarize(w: W3ga): string {
  const losses = unitLosses(w);
  return [
    `${w.complete ? "complete" : "INCOMPLETE"}, ${Math.round(w.endMs / 1000)} game s, refresh ${w.refreshMs} ms`,
    ...w.players.map((p) => {
      const bank = [...w.banks].reverse().find((b) => b.slot === p.slot);
      const lost = losses.filter((l) => l.slot === p.slot).reduce((a, l) => a + l.count, 0);
      const heroes = new Set(w.heroes.filter((h) => h.slot === p.slot).map((h) => h.n)).size;
      return `  ${p.name} (seat ${p.slot}, race ${p.race}): mined ${bank?.goldMined ?? 0} gold / ${bank?.lumberMined ?? 0} lumber, ${heroes} heroes, ${lost} units lost`;
    }),
    `  hero deaths ${heroDeaths(w).length}, ability lines ${w.abilities.length}, bank lines ${w.banks.length}, unit-count lines ${w.units.length}`,
  ].join("\n");
}
