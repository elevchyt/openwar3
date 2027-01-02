// What a map's script PUTS INTO THE WORLD, for the players who joined (docs/multiplayer.md "The
// map's screen").
//
// An effect, a bolt, falling snow, a line of floating text, a quest, a unit painted red: none of it
// is the world's state, so no snapshot carries it, and a client runs the script no further than
// `main()`. Only the host saw any of it. The host now writes the calls down for each other player,
// and they are made again on that player's machine by the same hand that makes them on the page of a
// match played alone (`ScreenPlayer`, rules/screenRelay.ts).
//
// Three things are this side's alone:
//   * a call is ADDRESSED. Made in one player's pass of a `GetLocalPlayer` block it is theirs, and
//     so is whatever is done to a thing only they have (jass/seatScreens.ts `drawn`);
//   * it is kept for as long as it STANDS, because a player who comes back has missed it;
//   * a map that moves two hundred effects thirty times a second must not fill the wire: what only
//     says how a thing is NOW is sent as its last word, and so many of those a step.

import type { Runtime, TextTagObj } from "../jass/runtime";
import { LOOK_FIELDS, PICTURE_HOOKS, type ScreenCall } from "../rules/screenRelay";

/** Calls in one message: what is over waits for the next step. OURS, as a frame feed's is. */
const BATCH = 600;
/** …and of those, how many may be a thing's newest place or colour. OURS: about 10 KB. */
const MOVES = 150;
/** Seconds between two words on a floating text that keeps changing. OURS. */
const TAG_INTERVAL = 0.1;
/** How far a text's age may be from the client's own count of it before it is put right. */
const AGE_SLACK = 0.3;
/** Seconds between two sweeps for units that have left the game, and what the land may hold. OURS. */
const SWEEP = 5;
const MOST_STANDING = 5000;

/** The calls that say how a thing is now: the next one makes the last of no interest. */
const SETTERS = new Set([
  "setSpecialEffectPosition", "setSpecialEffectOrientation", "setSpecialEffectScale", "setSpecialEffectColor", "setSpecialEffectAlpha",
  "setSpecialEffectTimeScale", "moveLightning", "setLightningColor", "setImagePosition", "setImageColor",
  "setUnitScale", "setUnitVertexColor", "setUnitTimeScale", "setUnitFlyHeight", "setUnitLookAt",
]);
/** …and the two whose arguments may be left out one by one (`BlzSetSpecialEffectX`): null is "as it was". */
const PARTIAL = new Set(["setSpecialEffectPosition", "setSpecialEffectOrientation"]);

/** One thing on a player's screen: the call that made it (none for one of `main()`'s, which every
 *  machine made for itself), and the last of each kind made on it. */
interface Standing { made?: ScreenCall; set: Map<string, ScreenCall> }

interface Picture {
  queue: ScreenCall[];
  setters: Map<string, ScreenCall>;
  things: Map<string, Standing>;
  looks: Map<number, Map<string, ScreenCall>>;
  /** The land, the words on the buttons, the alliances: by what the call is about. */
  rest: Map<string, ScreenCall>;
  tags: Map<number, { sig: string; age: number; at: number }>;
  quests: Map<number, string>;
  order: string;
  flashes: number;
  ledgers: string;
}

const copied = (v: unknown): unknown => (v !== null && typeof v === "object" ? structuredClone(v) : v);
/** Arguments as they go: a trailing one left out stays out, where JSON would make a null of it. */
function given(args: unknown[]): unknown[] {
  let n = args.length;
  while (n > 0 && args[n - 1] === undefined) n--;
  return args.slice(0, n).map(copied);
}
const same = (a: unknown[], b: unknown[]): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** What a call that is about no thing and no unit is ABOUT: everything but the value, which comes last
 *  except in three. */
function topic(name: string, args: unknown[]): string {
  const about = name === "setTerrainType" ? [args[0], args[1], args[4], args[5]]
    : name === "setAbilityText" ? [args[0], args[1], args[3]]
    : name === "setDoodadAnimation" ? args.slice(0, 3)
    : name === "setSingleDoodadAnimation" ? [args[0]]
    : args.slice(0, -1);
  return `${name}${JSON.stringify(about)}`;
}

/** A floating text in a few words: everything that is not its own clock. */
const sigOf = (t: TextTagObj): string =>
  [t.text, t.x, t.y, t.z, t.size, t.color, t.permanent, t.lifespan, t.fadepoint, t.velX, t.velY, t.suspended, t.followUnit].join("\u0001");

/** HOST: what the script has drawn in the world for each player who is elsewhere. */
export class PictureFeed {
  private readonly seats = new Map<number, Picture>();
  /** The first of each kind made after `main()`: whatever is numbered below it, every machine has. */
  private readonly first = new Map<string, number>();
  /** What `main()` left on every machine alike. */
  private readonly main: { tags: number[]; flashes: number; ledgers: string };
  private swept = 0;

  constructor(
    private readonly rt: Runtime,
    private readonly world: {
      /** The body and the tree a destructible has in the world, 0 for neither. */
      linkOf(destructible: number): [number, number];
      units(): ReadonlyMap<number, unknown>;
      ledgers(): unknown;
    },
  ) {
    this.main = { tags: rt.textTags.map((t) => t.handleId), flashes: rt.questFlashes, ledgers: JSON.stringify(world.ledgers()) };
  }

  private blank(): Picture {
    return {
      queue: [], setters: new Map(), things: new Map(), looks: new Map(), rest: new Map(),
      tags: new Map(this.main.tags.map((id) => [id, { sig: "", age: 0, at: -1 }])),
      quests: new Map(), order: "", flashes: this.main.flashes, ledgers: this.main.ledgers,
    };
  }

  private of(seat: number): Picture {
    let p = this.seats.get(seat);
    if (!p) this.seats.set(seat, (p = this.blank()));
    return p;
  }

  /** The script made this call, for these players; `made` is what we call the thing it made. */
  call(seats: Iterable<number>, name: string, args: unknown[], made?: unknown): void {
    const row = PICTURE_HOOKS.get(name);
    if (!row) return;
    if (row.look) return this.look(seats, name, args, row.look(args));
    const thing = row.makes ?? row.of;
    if (!thing) {
      const call: ScreenCall = [name, given(args)];
      const key = topic(name, args);
      for (const seat of seats) {
        const p = this.of(seat);
        p.rest.delete(key); // last said, last done again
        p.rest.set(key, call);
        if (p.rest.size > MOST_STANDING) p.rest.delete(p.rest.keys().next().value!);
        p.queue.push(call);
      }
      return;
    }
    const id = (row.makes ? made : args[0]) as number;
    const body = thing === "destructible";
    if (typeof id !== "number" || id < (body ? 1 : 0)) return;
    const key = `${thing}:${id}`;
    if (row.makes) {
      if (!this.first.has(thing)) this.first.set(thing, id);
      const call: ScreenCall = body ? [name, given(args), id, this.world.linkOf(id)] : [name, given(args), id];
      for (const seat of seats) {
        const p = this.of(seat);
        p.things.set(key, { made: call, set: new Map() });
        p.queue.push(call);
      }
      return;
    }
    const born = id >= (this.first.get(thing) ?? Infinity);
    const ends = row.ends || name === "removeDestructable";
    const call: ScreenCall = body ? [name, given(args), undefined, this.world.linkOf(id)] : [name, given(args)];
    for (const seat of seats) {
      const p = this.of(seat);
      let at = p.things.get(key);
      if (!at) {
        if (born) continue; // another player's, or gone
        p.things.set(key, (at = { set: new Map() }));
      }
      if (ends) {
        for (const sub of at.set.keys()) p.setters.delete(`${key}|${sub}`);
        if (born) p.things.delete(key);
        else at.set = new Map([[name, call]]);
        p.queue.push(call);
      } else this.onThing(p, key, at, call);
    }
  }

  private onThing(p: Picture, key: string, at: Standing, call: ScreenCall): void {
    const [name, args] = call;
    let sub = name;
    if (name === "specialEffectSubAnim") {
      if (args[1] === null) for (const k of [...at.set.keys()]) if (k.startsWith(`${name}:`)) at.set.delete(k);
      sub = `${name}:${String(args[1])}`;
    }
    const was = at.set.get(sub)?.[1];
    if (was && PARTIAL.has(name)) call = [name, args.map((v, i) => v ?? was[i])];
    const setter = SETTERS.has(name);
    if (setter && was && same(was, call[1])) return;
    at.set.delete(sub);
    at.set.set(sub, call);
    if (setter) p.setters.set(`${key}|${sub}`, call);
    else p.queue.push(call);
  }

  private look(seats: Iterable<number>, name: string, args: unknown[], slot: string): void {
    if (name === "setUnitField" && !LOOK_FIELDS.has(args[1] as string)) return;
    const id = args[0] as number;
    const call: ScreenCall = [name, given(args)];
    for (const seat of seats) {
      const p = this.of(seat);
      if (slot) {
        let worn = p.looks.get(id);
        if (!worn) p.looks.set(id, (worn = new Map()));
        worn.delete(slot);
        worn.set(slot, call);
      }
      if (slot && SETTERS.has(name)) p.setters.set(`unit:${id}|${slot}`, call);
      else p.queue.push(call);
    }
  }

  /** The engine did this one by itself, on the script's behalf: to everybody who has the thing. */
  did(name: string, ...args: unknown[]): void {
    this.call(this.rt.screens.remote, name, args);
  }

  /** This player came back: on a page that was loaded again, or one that missed what was said
   *  meanwhile. Either way what it was told before is put away first. */
  owe(seat: number): void {
    const was = this.of(seat);
    const p = this.blank();
    this.seats.set(seat, Object.assign(p, { things: was.things, looks: was.looks, rest: was.rest }));
    p.queue = [["$reset", [this.main.tags]]];
    for (const { made, set } of p.things.values()) p.queue.push(...(made ? [made] : []), ...set.values());
    for (const worn of p.looks.values()) p.queue.push(...worn.values());
    p.queue.push(...p.rest.values());
  }

  /** What there is for this player now. `look` is when the slower things are looked at too. */
  take(seat: number, clock: number, look: boolean): ScreenCall[] {
    const p = this.of(seat);
    const out = p.queue.splice(0, BATCH);
    if (!p.queue.length && p.setters.size) {
      let n = Math.min(MOVES, BATCH - out.length);
      for (const [key, call] of p.setters) {
        if (n-- <= 0) break;
        p.setters.delete(key);
        out.push(call);
      }
    }
    if (this.rt.textTags.length || p.tags.size) this.tags(p, seat, clock, out);
    if (look) {
      this.quests(p, out);
      const ledgers = this.world.ledgers();
      const text = JSON.stringify(ledgers);
      if (text !== p.ledgers) {
        p.ledgers = text;
        out.push(["$ledgers", [ledgers]]);
      }
      if (clock - this.swept > SWEEP) this.sweep(clock);
    }
    return out;
  }

  private tags(p: Picture, seat: number, clock: number, out: ScreenCall[]): void {
    const { rt } = this;
    const news: TextTagObj[] = [], here = new Set<number>();
    for (const raw of rt.textTags) {
      const t = rt.screens.seen(seat, raw);
      if (!t.visible) continue; // one they may not read is one they do not have
      here.add(raw.handleId);
      const told = p.tags.get(raw.handleId);
      const sig = sigOf(t);
      const age = told ? told.age + (raw.suspended ? 0 : clock - told.at) : 0;
      const moved = told && told.at >= 0 && (sig === told.sig ? Math.abs(age - raw.age) <= AGE_SLACK : clock - told.at < TAG_INTERVAL);
      if (moved) continue;
      p.tags.set(raw.handleId, { sig, age: raw.age, at: clock });
      news.push({ ...t, age: raw.age, offsetX: raw.offsetX, offsetY: raw.offsetY });
    }
    const gone = [...p.tags.keys()].filter((id) => !here.has(id));
    for (const id of gone) p.tags.delete(id);
    if (gone.length) out.push(["$untagged", [gone]]);
    if (news.length) out.push(["$tagged", [news]]);
  }

  private quests(p: Picture, out: ScreenCall[]): void {
    const { rt } = this;
    const order = rt.quests.map((q) => q.handleId);
    const changed = rt.quests.filter((q) => {
      const text = JSON.stringify(q);
      if (p.quests.get(q.handleId) === text) return false;
      p.quests.set(q.handleId, text);
      return true;
    });
    if (!changed.length && String(order) === p.order && rt.questFlashes === p.flashes) return;
    p.order = String(order);
    p.flashes = rt.questFlashes;
    for (const id of p.quests.keys()) if (!order.includes(id)) p.quests.delete(id);
    out.push(["$questlog", [{ order, changed: structuredClone(changed), flashes: rt.questFlashes }]]);
  }

  private sweep(clock: number): void {
    this.swept = clock;
    const units = this.world.units();
    for (const p of this.seats.values()) {
      const gone = [...p.looks.keys()].filter((id) => !units.has(id));
      for (const id of gone) p.looks.delete(id);
      if (gone.length) p.queue.push(["$gone", [gone]]);
    }
  }
}
