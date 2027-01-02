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

import type { CameraMove, Runtime } from "./runtime";

/** Anything with a handle that is drawn per machine: a multiboard, a leaderboard, a timer window. */
interface Drawn {
  handleId: number;
}

/** What a hook that draws in the WORLD does: makes a thing, acts on one or on how something looks,
 *  or is about a tree or a gate, which are the world's own and the same for everybody. */
export type PictureKind = "makes" | "draws" | "world";
/** The ids of things that are on other players' screens and not on ours start here. */
const ELSEWHERE = 1 << 30;

/** A copy deep enough for the rows a board keeps in `items`; nothing else here nests. */
function copyOf<T extends Drawn>(obj: T): T {
  const out = { ...obj } as T & { items?: object[] };
  if (Array.isArray(out.items)) out.items = out.items.map((it) => ({ ...it }));
  return out;
}

export class SeatScreens {
  /** The players whose screen is another machine's. Set by the host's end of the wire. */
  readonly remote = new Set<number>();
  /** The player who sits at THIS machine's script but looks at another's screen: a match played
   *  alone whose rules are on a thread (docs/rules-thread.md). The handle's own copy is theirs, as
   *  it is for any player sitting here, and it is sent to them as a remote one's is. */
  mirror: number | null = null;
  /** Everybody whose screen has to be sent to them. */
  *served(): Generator<number> {
    if (this.mirror !== null) yield this.mirror;
    yield* this.remote;
  }
  serves(seat: number): boolean {
    return seat === this.mirror || this.remote.has(seat);
  }
  /** What everybody else sees of a board THIS machine's player was shown something private on. */
  private readonly common = new Map<number, Drawn>();
  /** The copies of one player's own: seat → handle id → copy. */
  private readonly own = new Map<number, Map<number, Drawn>>();

  /** The copies a setter reached right now must write (see above). `obj` is the handle's own, and
   *  `here` says the write is this machine's player's alone. */
  writes<T extends Drawn>(rt: Runtime, obj: T, here = rt.ownPass): T[] {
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
    if (here) {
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
    this.withheld.delete(handleId);
    this.parked.delete(handleId);
    this.forgetPlace(handleId);
    this.changed(handleId, this.remote);
  }

  /** A floating text is gone, and every copy of it. (No frame: nobody is told through `changed`.) */
  forget(handleId: number): void {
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
    this.dirty.delete(seat);
    this.cameras.delete(seat);
  }

  // --- the map's own frames ----------------------------------------------------------------------
  // Panels, bars and buttons (compat/frames.ts): the same copies as a board's, with two things more.
  // A map holds up to seven thousand of them, so the ones that moved are noted as they move rather
  // than looked for; and a LUA map's, whose blocks cannot be run again as each player, may have to
  // be kept from the others altogether.

  /** Seat → the frames on their screen that changed since they were last told. */
  private readonly dirty = new Map<number, Set<number>>();
  /** Frames nobody but this machine's player is to see, and how often that list has grown. */
  readonly withheld = new Set<number>();
  withheldRevision = 0;
  /** The frames `hideElsewhere` took off the others' screens. */
  private readonly parked = new Set<number>();
  /** Where in a Lua map's script each frame was made, and what was made there: a place that makes
   *  one per player, and shows one of them to somebody, makes none of them for everybody. */
  private readonly places = new Map<string, { made: number[]; decided: boolean }>();
  private readonly madeAt = new Map<number, string>();

  /** Is the script drawing for THIS machine's player alone? Our own pass of a block is; and since
   *  a LUA map's blocks run as the host and nobody else (docs/multiplayer.md), so is whatever it
   *  draws because of who is watching (compat/lua/localFlow.ts). */
  hostAlone(rt: Runtime): boolean {
    return this.remote.size > 0 && (rt.ownPass || rt.askerRunning?.() === true);
  }

  /** The players elsewhere whose screen a setter reached right now writes on. */
  audience(rt: Runtime, here: boolean): Iterable<number> {
    if (!rt.presentationOnly) return here ? [] : this.remote;
    return rt.audience !== null && this.remote.has(rt.audience) ? [rt.audience] : [];
  }

  /** HOST of a live match: a call on the camera, the letterbox, the sound… of a player who is
   *  elsewhere, for their machine to make (game/mapScreen.ts). Set once `main()` is behind us, which
   *  every machine ran for itself. */
  onView: ((seat: number, hook: string, args: unknown[]) => void) | null = null;

  /** The script just made that call, and these are the players it was for. */
  view(rt: Runtime, hook: string, args: unknown[]): void {
    if (!this.onView) return;
    for (const seat of this.audience(rt, this.hostAlone(rt))) {
      if (hook === "applyCamera") {
        let cam = this.cameras.get(seat);
        if (!cam) this.cameras.set(seat, (cam = new Map()));
        for (const f of (args[0] as CameraMove).fields) cam.set(f.field, f.value);
      } else if (hook === "resetToGameCamera") this.cameras.delete(seat);
      this.onView(seat, hook, args);
    }
  }

  /** What the script last gave each player's camera, for `GetCameraField` in their pass. Azeroth Grand
   *  Prix sets a field only `if GetCameraField(f) != what it wants`, and answered with the HOST's camera,
   *  which had it already, a joined player kept the picker's close one for the race. */
  private readonly cameras = new Map<number, Map<number, number>>();
  /** …undefined where it gave none, and all that is left to answer is the host's. */
  cameraField(seat: number, field: number): number | undefined {
    return this.cameras.get(seat)?.get(field);
  }

  /** HOST of a live match: …and a call that drew in the world, for these players (game/mapPicture.ts). */
  onPicture: ((seats: Iterable<number>, hook: string, args: unknown[], made?: unknown) => void) | null = null;
  private elsewhere = ELSEWHERE;
  /** One thing is being made by every machine, each with arguments of its own: the id it goes by. */
  making: { id: number } | null = null;

  /** The script drew something, and `made` is what our own screen calls it (nothing was drawn here
   *  in another player's pass). Answers the id the script is given. */
  drawn(rt: Runtime, hook: string, kind: PictureKind, args: unknown[], made?: unknown): unknown {
    const theirs = rt.presentationOnly && kind !== "world";
    if (kind === "makes") {
      if (theirs) made = this.making?.id ?? this.elsewhere++;
      else if (this.making) made = this.making.id = typeof made === "number" && made >= 0 ? made : this.elsewhere++;
    }
    this.onPicture?.(kind === "world" ? this.remote : this.audience(rt, this.hostAlone(rt)), hook, args, made);
    return theirs && this.making ? undefined : made; // the handle is ours: theirs is the same one
  }

  /**
   * `AddSpecialEffect(path, x, y)` with a path that is "" on every machine but one: the way a map
   * shows one player an effect, since a thing made inside a `GetLocalPlayer` block would be a thing
   * the others do not have. Every machine makes ONE, and the script holds one handle to it.
   */
  together<T>(ours: () => T, theirs: Iterable<() => unknown>): T {
    this.making = { id: -1 };
    try {
      const made = ours();
      for (const make of theirs) make();
      return made;
    } finally {
      this.making = null;
    }
  }

  changed(handleId: number, seats: Iterable<number>): void {
    if (this.mirror !== null) this.note(handleId, [this.mirror]); // told nothing twice: a feed sends what differs
    this.note(handleId, seats);
  }

  private note(handleId: number, seats: Iterable<number>): void {
    for (const seat of seats) {
      let set = this.dirty.get(seat);
      if (!set) this.dirty.set(seat, (set = new Set()));
      set.add(handleId);
    }
  }

  /** The frames changed for `seat` since the last call, oldest first. */
  takeChanged(seat: number): number[] {
    const set = this.dirty.get(seat);
    if (!set?.size) return [];
    this.dirty.delete(seat);
    return [...set];
  }

  withhold(handleId: number): void {
    if (this.withheld.has(handleId)) return;
    this.withheld.add(handleId);
    this.withheldRevision++;
  }

  /** The Lua map is about to hide this frame on every machine but those of some players, and we may
   *  be one of those: it goes from the others' screens whether or not we get there. */
  hideElsewhere(rt: Runtime, handleId: number): void {
    const f = rt.handles.get(handleId) as (Drawn & { visible?: boolean }) | undefined;
    if (!f || f.visible === undefined || this.remote.size === 0) return;
    const shared = this.shared(f);
    if (!shared.visible) return;
    this.parked.add(handleId);
    shared.visible = false;
    this.changed(handleId, this.remote);
  }
  /** …and it was us who hid it: the others have it as they had. */
  putBack(handleId: number): void {
    const shared = this.common.get(handleId) as (Drawn & { visible?: boolean }) | undefined;
    if (!this.parked.delete(handleId) || !shared) return;
    shared.visible = true;
    this.changed(handleId, this.remote);
  }

  /** A Lua map made a frame. */
  born(rt: Runtime, handleId: number): void {
    const place = this.remote.size ? rt.scriptPlace?.() : "";
    if (!place) return;
    if (this.hostAlone(rt)) this.withhold(handleId);
    let at = this.places.get(place);
    if (!at) this.places.set(place, (at = { made: [], decided: false }));
    at.made.push(handleId);
    this.madeAt.set(handleId, place);
    if (at.decided) for (const h of at.made) this.withhold(h);
  }
  /** A Lua map showed or hid a frame because of who is watching, which here is us. */
  decidedHere(f: Drawn & { visible: boolean }): void {
    if (!f.visible) this.putBack(f.handleId);
    else if (!this.shared(f).visible) this.withhold(f.handleId);
    const at = this.places.get(this.madeAt.get(f.handleId) ?? "");
    if (!at) return;
    at.decided = true;
    if (at.made.length > 1) for (const h of at.made) this.withhold(h);
  }

  private forgetPlace(handleId: number): void {
    const place = this.madeAt.get(handleId);
    if (place === undefined) return;
    this.madeAt.delete(handleId);
    const at = this.places.get(place);
    const i = at ? at.made.indexOf(handleId) : -1;
    if (i >= 0) at!.made.splice(i, 1);
  }

  /** The others' copy of a frame, made now if it has not differed from ours yet. */
  shared<T extends Drawn>(obj: T): T {
    let copy = this.common.get(obj.handleId) as T | undefined;
    if (!copy) this.common.set(obj.handleId, (copy = copyOf(obj)));
    return copy;
  }
}
