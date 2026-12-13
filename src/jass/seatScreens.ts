// What each player's SCREEN shows of the map's own boards (docs/multiplayer.md "The map's screen").
//
// In WC3 every machine runs the script, so every machine has its own copy of each scoreboard and
// countdown window, and a block a map guards with `if GetLocalPlayer() == p` writes p's copy and
// nobody else's. Here ONE machine runs it. The board in the handle table is the copy drawn at
// THIS machine, exactly as it always was; this module holds the copies of the players who are
// somewhere else, for the host to send them (game/mapScreen.ts).
//
// A setter is addressed one of three ways, and `writes` is the one place that knows them:
//
//  * to EVERYBODY — the script is running outside any such block: every copy takes it;
//  * to the player whose pass this is (`Runtime.presentationOnly`, interpreter `exec`): their copy
//    alone. At a machine they are not sitting at that used to be no copy at all, and let through
//    it landed on ours: W3Champions' Survival Chaos makes a scoreboard per player and shows each
//    its own, and all four were up at once, so the Rogue read the Void Elf's numbers;
//  * to THIS machine's player, in our own pass of the block (`Runtime.ownPass`).
//
// Copies are made when they first differ. A map that shows everybody the same board — most of
// them — never has a second one, and a machine that hosts nobody (`remote` empty: single player,
// a replay, a client) never makes any.

import type { Runtime } from "./runtime";

/** Anything with a handle that is drawn per machine: a multiboard, a leaderboard, a timer window. */
interface Drawn {
  handleId: number;
}

/** One frame's text, named the way both machines know the frame, and the template to stamp it from
 *  where the other machine may have no such frame yet ("" = leave it, compat/frames.ts). */
export type FrameText = [name: string, createContext: number, text: string, template: string];

/** A copy deep enough for the rows a board keeps in `items`; nothing else here nests. */
function copyOf<T extends Drawn>(obj: T): T {
  const out = { ...obj } as T & { items?: object[] };
  if (Array.isArray(out.items)) out.items = out.items.map((it) => ({ ...it }));
  return out;
}

export class SeatScreens {
  /** The players whose screen is another machine's. Set by the host's end of the wire. */
  readonly remote = new Set<number>();
  /** What everybody else sees of a board THIS machine's player was shown something private on. */
  private readonly common = new Map<number, Drawn>();
  /** The copies of one player's own: seat → handle id → copy. */
  private readonly own = new Map<number, Map<number, Drawn>>();

  /** The copies a setter reached right now must write (see above). `obj` is the handle's own. */
  writes<T extends Drawn>(rt: Runtime, obj: T): T[] {
    if (rt.presentationOnly) {
      const seat = rt.audience;
      if (seat === null || !this.remote.has(seat)) return [];
      let mine = this.own.get(seat);
      if (!mine) this.own.set(seat, (mine = new Map()));
      let copy = mine.get(obj.handleId) as T | undefined;
      if (!copy) mine.set(obj.handleId, (copy = copyOf(this.seen(seat, obj))));
      return [copy];
    }
    if (this.remote.size === 0) return [obj];
    if (rt.ownPass) {
      if (!this.common.has(obj.handleId)) this.common.set(obj.handleId, copyOf(obj));
      return [obj];
    }
    const out = [obj];
    const shared = this.common.get(obj.handleId) as T | undefined;
    if (shared) out.push(shared);
    for (const mine of this.own.values()) {
      const copy = mine.get(obj.handleId) as T | undefined;
      if (copy) out.push(copy);
    }
    return out;
  }

  /** The copy on `seat`'s screen. */
  seen<T extends Drawn>(seat: number, obj: T): T {
    if (!this.remote.has(seat)) return obj;
    return ((this.own.get(seat)?.get(obj.handleId) ?? this.common.get(obj.handleId)) as T | undefined) ?? obj;
  }

  /** The copy a QUESTION is answered from: the one in front of whoever is being evaluated. */
  asked<T extends Drawn>(rt: Runtime, obj: T): T {
    return rt.presentationOnly && rt.audience !== null ? this.seen(rt.audience, obj) : obj;
  }

  /** The board was destroyed: so is every copy. */
  drop(handleId: number): void {
    this.common.delete(handleId);
    for (const mine of this.own.values()) mine.delete(handleId);
  }

  // --- `MultiboardSuppressDisplay` ---------------------------------------------------------------
  // One switch per machine rather than a board, so it is kept beside them: `Runtime.
  // multiboardSuppressed` is this machine's, and this holds the others' where they differ.

  private readonly suppressed = new Map<number, boolean>();

  suppress(rt: Runtime, on: boolean): void {
    if (rt.presentationOnly) {
      if (rt.audience !== null && this.remote.has(rt.audience)) this.suppressed.set(rt.audience, on);
      return;
    }
    if (rt.ownPass) {
      for (const seat of this.remote) if (!this.suppressed.has(seat)) this.suppressed.set(seat, rt.multiboardSuppressed);
    } else this.suppressed.clear();
    rt.multiboardSuppressed = on;
  }

  suppressedFor(rt: Runtime, seat: number): boolean {
    return this.suppressed.get(seat) ?? rt.multiboardSuppressed;
  }

  /** This machine's own player folded or opened a board. A click and not the script, so it stays
   *  on this screen: the others keep the copy as it was. */
  foldHere(mb: Drawn & { minimized: boolean; revision: number }): void {
    if (this.remote.size && !this.common.has(mb.handleId)) this.common.set(mb.handleId, copyOf(mb));
    mb.minimized = !mb.minimized;
    mb.revision++;
  }

  /** `seat` is gone from the game, and its screen with it. */
  leave(seat: number): void {
    this.remote.delete(seat);
    this.own.delete(seat);
    this.suppressed.delete(seat);
    this.texts.delete(seat);
    this.fresh.delete(seat);
  }

  // --- the words in the map's own frames ---------------------------------------------------------
  // A client ran the map's `main()`, so it holds every frame that built, under the same name and
  // create context; what it lacks is everything written into them since, and any frame built on a
  // timer. Risk Europe's "The Game will start in 8" is both. Kept per seat, newest text only.

  private readonly texts = new Map<number, Map<string, FrameText>>();
  /** …and which of them the seat has not been told. */
  private readonly fresh = new Map<number, Set<string>>();

  /** Is the script drawing for THIS machine's player alone? Our own pass of a block is; and since
   *  a LUA map's blocks run as the host and nobody else (docs/multiplayer.md), so may be whatever
   *  is drawn while a Lua function that asked who is watching is running. Such a thing is not
   *  passed on, rather than put on the wrong player's screen. */
  hostAlone(rt: Runtime): boolean {
    return this.remote.size > 0 && (rt.ownPass || rt.askerRunning?.() === true);
  }

  noteText(rt: Runtime, name: string, createContext: number, text: string, template: string): void {
    if (this.remote.size === 0 || !name || this.hostAlone(rt)) return;
    const to = !rt.presentationOnly ? this.remote
      : rt.audience !== null && this.remote.has(rt.audience) ? [rt.audience] : [];
    const key = `${createContext}:${name}`;
    for (const seat of to) {
      let mine = this.texts.get(seat);
      if (!mine) this.texts.set(seat, (mine = new Map()));
      const before = mine.get(key);
      if (before?.[2] === text && before[3] === template) continue;
      mine.set(key, [name, createContext, text, template]);
      let fresh = this.fresh.get(seat);
      if (!fresh) this.fresh.set(seat, (fresh = new Set()));
      fresh.add(key);
    }
  }

  forgetTexts(): void {
    this.texts.clear();
    this.fresh.clear();
  }

  /** The frame texts `seat` has not been told — or, with `all`, every one it ever was. */
  takeTexts(seat: number, all: boolean): FrameText[] {
    const mine = this.texts.get(seat);
    const fresh = this.fresh.get(seat);
    this.fresh.delete(seat);
    if (!mine) return [];
    return all ? [...mine.values()] : fresh ? [...fresh].map((k) => mine.get(k)!) : [];
  }
}
