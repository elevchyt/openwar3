// The MAP'S SCREEN, over the wire (docs/multiplayer.md "The map's screen").
//
// A client runs a map's `config()` and `main()` and nothing after them — the host alone pumps the
// script — so whatever a timer or a trigger draws later existed on the host's monitor and nowhere
// else: the scoreboard, the countdown windows, "The Game will start in 8". The host works out what
// each other player would be seeing (jass/seatScreens.ts keeps their copies) and sends it to them.
//
// What goes is the PICTURE and never the script's calls: a board that is rewritten in full every
// second but says the same thing costs nothing, one that changed a number costs that cell, and
// nobody is told more than `INTERVAL` apart. Lines of text are the exception — each is said once
// and in order — so they leave on the step they were written.
//
// So is what is no board at all: the camera, the letterbox, the fade, the music, who is selected
// (`SEAT_HOOKS`, rules/screenRelay.ts). Those ARE the script's calls, made again on the player's own
// machine. A map that opens on a cinematic puts the letterbox up inside `main()`, which every
// machine runs, and takes it down after a wait, which only the host's does: until they were sent, a
// joined player sat behind the black bars for the whole match (Test of Balance).
//
// And so is what it puts into the WORLD to be looked at, its floating texts and its quests, kept
// for each player by game/mapPicture.ts.

import type { Runtime, LeaderboardObj, MinimapPing, MultiboardItem, MultiboardObj, TimerDialogObj, TimerObj } from "../jass/runtime";
import { FrameFeed, FrameMirror, mayPress, type FramesMessage } from "../compat/frameWire";
import { SEAT_HOOKS, type ScreenCall } from "../rules/screenRelay";
import type { PictureFeed } from "./mapPicture";

/** Seconds between two looks at a player's screen. OURS: a scoreboard read four times a second is
 *  as live as one that is redrawn every frame, and a map that rewrites one every 0.03 s is common. */
const INTERVAL = 0.25;
/** How far a countdown may drift from the client's own count of it before it is corrected. */
const CLOCK_SLACK = 0.4;
/** Seconds a call waits for the unit it names, which a client is shown a snapshot later than the
 *  script made it. OURS: after that it is one they may not see. */
const UNIT_WAIT = 2;

/** index, value, icon, width, 1 = show value | 2 = show icon, colour. */
export type BoardCell = [index: number, value: string, icon: string, width: number, show: number, color: number];
interface BoardHead { id: number; title: string; color: number; rows: number; cols: number; min: boolean }
/** id, title, title colour, time colour, seconds shown, seconds it moves by in a second (0 = stopped). */
type TimerWindow = [id: number, title: string | null, titleColor: number | null, timeColor: number | null, secs: number, rate: number];
type Leaderboard = Omit<LeaderboardObj, "revision">;

/** What changed on one player's screen. A part that is absent is as it was. */
export interface MapScreenMessage {
  k: "scr";
  /** The multiboard: null = none is up; `h` its frame when that is new, `c` the changed cells. */
  b?: null | { h?: BoardHead; c?: BoardCell[] };
  /** `MultiboardSuppressDisplay`, which takes the engine's own Team Resources board down too. */
  sup?: boolean;
  l?: null | Leaderboard;
  t?: TimerWindow[];
  /** The map's own panels, bars and buttons (compat/frameWire.ts). */
  f?: FramesMessage;
  /** Lines for the message area, in order; null empties it (`ClearTextMessages`). */
  m?: ([text: string, seconds: number] | null)[];
  /** Minimap pings, said once each like a line (`PingMinimap`, natives/cinematic.ts). */
  p?: MinimapPing[];
  /** Calls on their own camera, panel, ears and selection, in order (`SEAT_HOOKS`). */
  v?: ViewCall[];
  /** What the script drew in the world, in order, and its texts and quests (game/mapPicture.ts). */
  w?: ScreenCall[];
}
export type ViewCall = [hook: string, args: unknown[]];

export function isMapScreenMessage(data: unknown): data is MapScreenMessage {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "scr";
}

/** CLIENT → host: "I have just come to the match" — a page that was reloaded and took its seat
 *  back had no link yet when the host sent it the screen. */
export interface MapScreenRequest { k: "scrreq" }
export function isMapScreenRequest(data: unknown): data is MapScreenRequest {
  return typeof data === "object" && data !== null && (data as { k?: unknown }).k === "scrreq";
}

/** CLIENT → host: the player did something to one of the map's frames. It says which frame, by the
 *  host's handle, and which FRAMEEVENT; WHO is the relay's word and never the payload's. */
export interface MapFrameMessage { k: "scrfr"; f: number; e: number }
export function isMapFrameMessage(data: unknown): data is MapFrameMessage {
  const d = data as Partial<MapFrameMessage> | null;
  return typeof data === "object" && d !== null && d.k === "scrfr" && Number.isInteger(d.f) && Number.isInteger(d.e);
}
/** The arrow keys: common.j's `EVENT_PLAYER_ARROW_<KEY>_DOWN` (its `_UP` is the next number), and the
 *  virtual-key code `BlzTriggerRegisterPlayerKeyEvent` knows the same key by. */
export const ARROWS: ReadonlyMap<number, number> = new Map([[261, 37], [263, 39], [265, 40], [267, 38]]);
/** CLIENT → host: an arrow key went down or came up, `e` its event above and `m` the modifiers held.
 *  WHO is the relay's word, as it is for a frame. */
export interface MapArrowMessage { k: "scrkey"; e: number; m: number; d: boolean }
export function isMapArrowMessage(data: unknown): data is MapArrowMessage {
  const d = data as Partial<MapArrowMessage> | null;
  return typeof data === "object" && d !== null && d.k === "scrkey" && ARROWS.has(d.e as number)
    && Number.isInteger(d.m) && d.m! >= 0 && d.m! < 16 && typeof d.d === "boolean";
}
/** Frame and key events taken from one player in a second; the rest are dropped. OURS: a mouse run across a
 *  panel of buttons raises a few dozen, and each one runs the map's script. */
const PRESSES_PER_SECOND = 60;

/** What one player was last told. */
interface Told {
  shape: string;
  head: string;
  cells: string[];
  board: boolean | null;
  suppressed: boolean | null;
  leader: string | null;
  timerKey: string | null;
  clocks: { at: number; secs: number; rate: number }[];
  frames: FrameFeed;
}
const nothing = (): Told => ({
  shape: "", head: "", cells: [], board: null, suppressed: null, leader: null, timerKey: null, clocks: [], frames: new FrameFeed(),
});

/** HOST: every other player's screen, sent as it changes. */
export class MapScreens {
  private readonly told = new Map<number, Told>();
  private readonly lines = new Map<number, ([string, number] | null)[]>();
  private readonly pings = new Map<number, MinimapPing[]>();
  private readonly calls = new Map<number, ViewCall[]>();
  /** The switches as each player's stand, by name, the last one set last: for one who comes back. */
  private readonly switches = new Map<number, Map<string, ViewCall>>();
  private clock = 0;
  private wait = 0;

  constructor(private readonly rt: Runtime, private readonly send: (seat: number, msg: MapScreenMessage) => boolean,
    /** What is drawn in the world, which a match played alone has another way to carry. */
    readonly picture: PictureFeed | null = null) {}

  private readonly presses = new Map<number, { second: number; n: number }>();

  /** Whether an event a player says they raised on a frame is one they could have. */
  pressed(seat: number, frame: number, event: number): boolean {
    return this.rt.screens.serves(seat) && mayPress(this.rt, seat, frame, event) && this.inTime(seat);
  }

  /** The arrows each player is holding, as the script has heard them. */
  private readonly arrows = new Map<number, Set<number>>();

  /** Whether an arrow key a player says went down, or came up, is news: the script hears one of each.
   *  A key that is down always comes up, or whatever it drives would never stop. */
  arrow(seat: number, event: number, down: boolean): boolean {
    if (!this.rt.screens.serves(seat)) return false;
    let held = this.arrows.get(seat);
    if (!held) this.arrows.set(seat, (held = new Set()));
    if (!down) return held.delete(event);
    if (held.has(event) || !this.inTime(seat)) return false;
    held.add(event);
    return true;
  }

  /** A player has come back: nothing said on the old connection is held any more. */
  letGo(seat: number): number[] {
    const held = [...(this.arrows.get(seat) ?? [])];
    this.arrows.delete(seat);
    return held;
  }

  private inTime(seat: number): boolean {
    const second = Math.floor(this.clock);
    let count = this.presses.get(seat);
    if (count?.second !== second) this.presses.set(seat, (count = { second, n: 0 }));
    return ++count.n <= PRESSES_PER_SECOND;
  }

  say(seat: number, text: string, seconds: number): void {
    if (this.rt.screens.serves(seat)) this.queue(seat).push([text, seconds]);
  }

  clear(seat: number): void {
    if (this.rt.screens.serves(seat)) this.lines.set(seat, [null]);
  }

  /** A ping meant for this player — Founders of the North's Location Obelisk answering whoever
   *  bought from it. Leaves on the step it was made, like a line. */
  ping(seat: number, ping: MinimapPing): void {
    if (!this.rt.screens.serves(seat)) return;
    let q = this.pings.get(seat);
    if (!q) this.pings.set(seat, (q = []));
    q.push(ping);
  }

  /** The script worked this player's camera, letterbox, sound… (`SeatScreens.view`). */
  view(seat: number, hook: string, args: unknown[]): void {
    const row = SEAT_HOOKS.get(hook);
    if (!row || !this.rt.screens.serves(seat)) return;
    const call: ViewCall = [hook, structuredClone(args)];
    let q = this.calls.get(seat);
    if (!q) this.calls.set(seat, (q = []));
    q.push(call);
    const key = row.seat!(args);
    if (!key) return;
    let set = this.switches.get(seat);
    if (!set) this.switches.set(seat, (set = new Map()));
    for (const k of [...set.keys()]) if (k === key || k.startsWith(`${key}:`)) set.delete(k);
    set.set(key, call);
  }

  private queue(seat: number): ([string, number] | null)[] {
    let q = this.lines.get(seat);
    if (!q) this.lines.set(seat, (q = []));
    return q;
  }

  /** This player came back, with a screen that missed whatever was sent meanwhile: all of it again. */
  owe(seat: number): void {
    if (!this.rt.screens.serves(seat)) return;
    this.told.set(seat, nothing());
    this.picture?.owe(seat);
    this.calls.set(seat, [...(this.switches.get(seat)?.values() ?? [])]);
  }

  tick(dt: number): void {
    this.clock += dt;
    this.wait -= dt;
    const look = this.wait <= 0;
    if (look) this.wait = this.rt.screens.mirror === null ? INTERVAL : 0; // next door, and drawn live as ever
    if (!look && !this.picture && this.lines.size === 0 && this.pings.size === 0 && this.calls.size === 0) return;
    for (const seat of this.rt.screens.served()) {
      const msg: MapScreenMessage = { k: "scr" };
      const lines = this.lines.get(seat);
      if (lines) msg.m = lines;
      const pings = this.pings.get(seat);
      if (pings) msg.p = pings;
      const calls = this.calls.get(seat);
      if (calls?.length) msg.v = calls;
      const drawn = this.picture?.take(seat, this.clock, look);
      if (drawn?.length) msg.w = drawn;
      if (look) this.compose(seat, msg);
      if (Object.keys(msg).length > 1 && !this.send(seat, msg)) this.told.set(seat, nothing());
    }
    this.lines.clear();
    this.pings.clear();
    this.calls.clear();
  }

  private compose(seat: number, msg: MapScreenMessage): void {
    const { rt } = this;
    let told = this.told.get(seat);
    if (!told) this.told.set(seat, (told = nothing()));

    const suppressed = rt.screens.suppressedFor(rt, seat);
    if (suppressed !== told.suppressed) msg.sup = told.suppressed = suppressed;

    // One multiboard at a time, the last displayed — MultiboardOverlay's own rule.
    let board: MultiboardObj | null = null;
    if (!suppressed) for (const mb of rt.multiboards) {
      const seen = rt.screens.seen(seat, mb);
      if (seen.displayed) board = seen;
    }
    if (!board) {
      if (told.board !== false) msg.b = null;
      told.board = false;
      told.shape = told.head = "";
    } else {
      const h: BoardHead = { id: board.handleId, title: board.title, color: board.titleColor, rows: board.rows, cols: board.columns, min: board.minimized };
      const shape = `${h.id}:${h.rows}:${h.cols}`;
      const head = JSON.stringify(h);
      if (shape !== told.shape) told.cells = [];
      const changed: BoardCell[] = [];
      board.items.forEach((it, i) => {
        const cell: BoardCell = [i, it.value, it.icon, it.width, (it.showValue ? 1 : 0) | (it.showIcon ? 2 : 0), it.valueColor];
        const key = cell.join("\u0001");
        if (told.cells[i] === key) return;
        told.cells[i] = key;
        changed.push(cell);
      });
      if (head !== told.head || changed.length) msg.b = { ...(head !== told.head ? { h } : {}), ...(changed.length ? { c: changed } : {}) };
      told.board = true;
      told.shape = shape;
      told.head = head;
    }

    const lb = rt.leaderboardFor(seat);
    const sent = lb ? (({ revision: _, ...rest }) => rest)(lb) : null;
    const leader = JSON.stringify(sent);
    if (leader !== told.leader) {
      msg.l = sent;
      told.leader = leader;
    }

    const windows: TimerWindow[] = [];
    for (const raw of rt.timerDialogs) {
      const d = rt.screens.seen(seat, raw);
      if (!d.displayed) continue;
      const timer = d.timerId ? (rt.handles.get(d.timerId) as TimerObj | undefined) : undefined;
      windows.push([d.handleId, d.title, d.titleColor, d.timeColor, Math.round(rt.timerDialogSeconds(d) * 100) / 100, timer?.running ? -(d.speed || 1) : 0]);
    }
    const timerKey = JSON.stringify(windows.map((w) => [...w.slice(0, 4), w[5]]));
    const clocks = told.clocks;
    const drifted = windows.some((w, i) => {
      const c = clocks[i];
      return !c || Math.abs(Math.max(0, c.secs + c.rate * (this.clock - c.at)) - w[4]) > CLOCK_SLACK;
    });
    if (timerKey !== told.timerKey || drifted) {
      if (windows.length || told.timerKey !== null) msg.t = windows;
      told.timerKey = timerKey;
      told.clocks = windows.map((w) => ({ at: this.clock, secs: w[4], rate: w[5] }));
    }

    const frames = told.frames.next(rt, seat);
    if (frames) msg.f = frames;
  }
}

/** CLIENT: the screen the host says we have, in the shapes the panels already draw. */
export class MapScreenView {
  multiboards: MultiboardObj[] = [];
  suppressed = false;
  leaderboard: LeaderboardObj | null = null;
  timerDialogs: TimerDialogObj[] = [];
  /** The map's own frames; null until the host has said anything of them, and then in place of the
   *  ones our own copy of the script made in `main()`. */
  frames: FrameMirror | null = null;
  private readonly clocks = new Map<number, { secs: number; rate: number }>();
  private revision = 0;
  /** The fold the host last told us of: the player's own click stands until the MAP says another. */
  private scriptMin = false;

  /** `read` fetches a file out of the map or the install, for the templates the frames stand on. */
  take(msg: MapScreenMessage, read: (path: string) => Uint8Array | null = () => null): void {
    if (msg.f) (this.frames ??= new FrameMirror()).take(msg.f, read);
    if (msg.sup !== undefined) this.suppressed = msg.sup;
    if (msg.b === null) this.multiboards = [];
    else if (msg.b) this.takeBoard(msg.b);
    if (msg.l !== undefined) this.leaderboard = msg.l && { ...msg.l, revision: ++this.revision };
    if (msg.t) {
      const before = new Map(this.timerDialogs.map((d) => [d.handleId, d]));
      this.clocks.clear();
      this.timerDialogs = msg.t.map(([handleId, title, titleColor, timeColor, secs, rate]) => {
        this.clocks.set(handleId, { secs, rate });
        const old = before.get(handleId);
        // The same window with its clock put right is not rebuilt: its number is read live.
        if (old && old.title === title && old.titleColor === titleColor && old.timeColor === timeColor) return old;
        return { handleId, timerId: 0, title, titleColor, timeColor, speed: 1, displayed: true, realTimeRemaining: 0, revision: ++this.revision };
      });
    }
  }

  private takeBoard(b: { h?: BoardHead; c?: BoardCell[] }): void {
    let mb: MultiboardObj | undefined = this.multiboards[0];
    const { h } = b;
    if (h) {
      const same = mb && mb.handleId === h.id && mb.rows === h.rows && mb.columns === h.cols ? mb : undefined;
      const fold = mb && mb.handleId === h.id && this.scriptMin === h.min ? mb.minimized : h.min;
      this.scriptMin = h.min;
      const items = same?.items ?? Array.from({ length: h.rows * h.cols }, (): MultiboardItem => ({ value: "", icon: "", width: 0, showValue: true, showIcon: true, valueColor: 0xffffffff }));
      mb = { handleId: h.id, title: h.title, titleColor: h.color, rows: h.rows, columns: h.cols, items, displayed: true, minimized: fold, revision: 0 };
      this.multiboards = [mb];
    }
    if (!mb) return;
    for (const [i, value, icon, width, show, valueColor] of b.c ?? []) {
      if (i < mb.items.length) mb.items[i] = { value, icon, width, showValue: (show & 1) !== 0, showIcon: (show & 2) !== 0, valueColor };
    }
    mb.revision = ++this.revision;
  }

  /** The countdowns run here between two words from the host, on the world's clock. */
  advance(dt: number): void {
    for (const c of this.clocks.values()) c.secs = Math.max(0, c.secs + c.rate * dt);
  }

  secondsOf(d: TimerDialogObj): number {
    return this.clocks.get(d.handleId)?.secs ?? 0;
  }
}

export type ViewHooks = Record<string, ((...args: unknown[]) => unknown) | undefined>;

/** Does this call send the camera somewhere else, off whoever it rides (render's ScriptCamera)? */
const movesFocus = (hook: string, args: unknown[]): boolean =>
  hook === "setCameraTargetUnit" || hook === "setCameraPosition" || hook === "resetToGameCamera"
  || (hook === "applyCamera" && !!(args[0] as { dest?: unknown } | undefined)?.dest);

/** CLIENT: the calls the host made on our camera, our panel and our ears, made here. */
export class SeatView {
  // (`SetCameraField` right behind it is the map giving the ride its distance: Azeroth Grand Prix puts
  // the camera on a cart it has just made and sets seven fields, and the joined player never saw it.)
  private waiting: Array<{ call: ViewCall; unit: number; left: number }> = [];

  constructor(private readonly hooks: () => ViewHooks | undefined, private readonly seen: (unitId: number) => boolean) {}

  take(calls: ViewCall[]): void {
    for (const call of calls) {
      const [hook, args] = call;
      const row = SEAT_HOOKS.get(hook);
      if (!row || !Array.isArray(args)) continue; // nothing but a player's own view is taken from the wire
      // What is still waiting for its unit has been overtaken: a camera sent elsewhere, a selection
      // emptied or the same unit put out of it.
      this.waiting = this.waiting.filter((w) => {
        if (w.call[0] === "setCameraTargetUnit") return !movesFocus(hook, args);
        return !(w.call[0] === "selectUnit" && (hook === "clearSelection" || (hook === "selectUnit" && args[0] === w.unit)));
      });
      const unit = row.unit === undefined ? -1 : Number(args[row.unit]);
      if (unit >= 0 && !this.seen(unit)) this.waiting.push({ call, unit, left: UNIT_WAIT });
      else this.make(call);
    }
  }

  advance(dt: number): void {
    if (!this.waiting.length) return;
    const ready = this.waiting.filter((w) => this.seen(w.unit));
    this.waiting = this.waiting.filter((w) => !ready.includes(w) && (w.left -= dt) > 0);
    for (const w of ready) this.make(w.call);
  }

  private make([hook, args]: ViewCall): void {
    try {
      this.hooks()?.[hook]?.(...args);
    } catch (err) {
      console.warn(`[map screen] ${hook}:`, err); // one bad call must not cost the rest of the message
    }
  }
}
