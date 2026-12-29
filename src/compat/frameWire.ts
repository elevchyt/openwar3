import type { Runtime } from "../jass/runtime";
import type { DataSource } from "../vfs/types";
import { decodeGameText } from "../vfs/gameText";
import { blankFrame, emptyFrameModel, frameModel, isMultiboardPiece, ORIGIN_STATE, type FrameModel, type FrameObj, type OriginState } from "./frames";

// The map's own panels on ANOTHER player's screen (docs/multiplayer.md "The map's screen").
//
// The host works out each player's copy of every frame (jass/seatScreens.ts); this says what of it
// changed since they were last told (`FrameFeed`), and builds it back up at the other end
// (`FrameMirror`) as the same model the drawing reads from a script of its own. Frames keep the
// HOST's handles over there, so a click on one can be named back to it.
//
// A frame's art and templates are never sent: the other machine has the same map and an install of
// its own, so it is told which FDF files to read and no more.

/** The fields that cross, by a letter each: a map can hold seven thousand frames. */
const FIELDS = {
  n: "name", c: "createContext", o: "origin", y: "type", q: "template", i: "instance", h: "inherits", p: "parent",
  v: "visible", e: "enabled", a: "alpha", s: "scale", t: "text", T: "textSet", g: "texture", G: "textureSet",
  l: "value", w: "width", H: "height", z: "sized", P: "points", C: "cleared", x: "extra", u: "tooltip", U: "tooltipOf", k: "touchedAt",
} as const satisfies Record<string, keyof FrameObj>;
type Letter = keyof typeof FIELDS;
const LETTERS = Object.keys(FIELDS) as Letter[];
/** …and two things kept beside the frame: the events a trigger wants of it, and that it is a mark
 *  on the minimap rather than a panel. */
type WireFrame = { [L in Letter]?: unknown } & { E?: number[]; m?: boolean };

export interface FramesMessage {
  /** Forget every frame first. */
  n?: 1;
  /** The map's own FDF files, in the order the script loaded them, and the install's behind them. */
  toc?: string[];
  inst?: string[];
  /** The frames that changed: what changed on each. */
  d?: [handle: number, changed: WireFrame][];
  /** The frames that are gone. */
  x?: number[];
  /** `BlzHideOriginFrames`, and when among the frames' own `touchedAt`. */
  h?: [hidden: boolean, at: number];
  /** There is more of this to come: draw none of it yet. */
  more?: 1;
}

/** The most frames in one message. OURS: some 100 KB at a time, so a map that builds thousands at
 *  its start does not hold up the world that shares the wire. */
const BATCH = 600;

const round = (v: unknown): unknown => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
const BLANK = wireOf(blankFrame("", 0, false, 0, ""), undefined, false);

function wireOf(f: FrameObj, events: Set<number> | undefined, mark: boolean): WireFrame {
  const out: WireFrame = {};
  for (const l of LETTERS) {
    const v = f[FIELDS[l]];
    out[l] = l === "P" ? f.points.map((p) => ({ ...p, x: round(p.x), y: round(p.y) })) : round(v);
  }
  out.E = events ? [...events] : [];
  out.m = mark;
  return out;
}
const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

/** HOST: one player's frames, as they were last told of them. */
export class FrameFeed {
  private told = new Map<number, WireFrame>();
  private started = false;
  private queue: number[] = [];
  private files = "";
  private origin = "";
  private withheld = -1;

  next(rt: Runtime, seat: number): FramesMessage | undefined {
    const model = frameModel(rt);
    const { screens } = rt;
    const msg: FramesMessage = {};
    const changed = screens.takeChanged(seat);
    if (!this.started) {
      if (!model.frames.size) return undefined;
      this.started = true;
      msg.n = 1;
      this.queue = [...model.frames.keys()];
    } else {
      // One that became ours alone takes what hangs on it along.
      if (this.withheld !== screens.withheldRevision) for (const h of this.told.keys()) if (this.kept(rt, seat, h)) changed.push(h);
      this.queue = [...new Set([...this.queue, ...changed])];
    }
    this.withheld = screens.withheldRevision;

    const files = JSON.stringify([model.sources.map((s) => s.id), [...model.gameFiles]]);
    if (files !== this.files) {
      [msg.toc, msg.inst] = [model.sources.map((s) => s.id), [...model.gameFiles]];
      this.files = files;
    }
    const o = screens.seen<OriginState>(seat, model.origin);
    const origin = `${o.hidden}:${o.at}`;
    if (origin !== this.origin && (o.at || this.origin)) msg.h = [o.hidden, o.at];
    this.origin = origin;

    const d: [number, WireFrame][] = [];
    const x: number[] = [];
    let i = 0;
    for (; i < this.queue.length && d.length < BATCH; i++) {
      const h = this.queue[i];
      if (h === ORIGIN_STATE) continue;
      const f = model.frames.get(h);
      const before = this.told.get(h);
      if (!f || this.kept(rt, seat, h)) {
        if (before) { x.push(h); this.told.delete(h); }
        continue;
      }
      const now = wireOf(screens.seen(seat, f), model.events.get(h), model.marks.has(f));
      // One of the game's own readouts says what the ENGINE last wrote until the script writes over
      // it, and the engine at the other end writes its own: ours is our gold.
      if (f.origin && !now.T) { now.t = before?.t ?? ""; now.T = before?.T ?? false; }
      const delta: WireFrame = {};
      const was = before ?? BLANK;
      for (const l of Object.keys(now) as Letter[]) if (!same(now[l], was[l])) delta[l] = now[l];
      if (f.origin && now.T) [delta.t, delta.T] = [now.t, true];
      this.told.set(h, now);
      if (!before || Object.keys(delta).length) d.push([h, delta]);
    }
    this.queue = this.queue.slice(i);
    if (d.length) msg.d = d;
    if (x.length) msg.x = x;
    if (this.queue.length) msg.more = 1;
    return Object.keys(msg).length ? msg : undefined;
  }

  /** Is this frame, or one it hangs on, for this machine's player alone? */
  private kept(rt: Runtime, seat: number, handle: number): boolean {
    if (seat === rt.screens.mirror) return false; // it IS this machine's player
    const { frames, marks } = frameModel(rt);
    const own = frames.get(handle);
    if (own && marks.has(own) && rt.askerRunning) return true; // worked out from what the host can see
    for (let h = handle, n = 0; h && n < 64; n++) {
      if (rt.screens.withheld.has(h)) return true;
      const f = frames.get(h);
      if (!f) return false;
      const seen = rt.screens.seen(seat, f);
      // A tooltip goes with what it is the tooltip OF, wherever it hangs: without it nobody would
      // know to keep it down, and Risk Europe's 184 of them covered the screen.
      if (seen.tooltipOf && rt.screens.withheld.has(seen.tooltipOf)) return true;
      h = seen.parent;
    }
    return false;
  }
}

/** HOST: may `seat` raise `event` on this frame? Only where they have it in front of them — a panel
 *  shown to somebody else, or to nobody, is not theirs to press whatever their machine says. */
export function mayPress(rt: Runtime, seat: number, handle: number, event: number): boolean {
  const { frames, events } = frameModel(rt);
  const f = frames.get(handle);
  if (!f || !events.get(handle)?.has(event)) return false;
  for (let h = handle, n = 0; h && n < 64; n++) {
    const at = frames.get(h);
    if (!at) return false;
    if (rt.screens.withheld.has(h)) return false;
    const seen = rt.screens.seen(seat, at);
    if (!seen.visible && !seen.tooltipOf) return false;
    h = seen.parent;
  }
  return rt.screens.seen(seat, f).enabled;
}

/** CLIENT: the host's frames as our screen has them. */
export class FrameMirror {
  /** Its counters start past anything our own script's model reached, so that the drawing, which
   *  watches them for a change, sees the one take over from the other. */
  readonly model: FrameModel = Object.assign(emptyFrameModel(), { revision: 1e6, textRevision: 1e6, valueRevision: 1e6, markRevision: 1e6 });
  private waiting: FramesMessage[] = [];

  /** `read` fetches a file out of the map or the install. True when something is new to draw. */
  take(msg: FramesMessage, read: (path: string) => Uint8Array | null): boolean {
    if (msg.n) this.waiting = []; // the whole of it again: whatever was half told is void
    this.waiting.push(msg);
    if (msg.more) return false;
    for (const m of this.waiting) this.apply(m, read);
    this.waiting = [];
    return true;
  }

  private apply(msg: FramesMessage, read: (path: string) => Uint8Array | null): void {
    const m = this.model;
    if (msg.n) {
      m.frames.clear();
      m.events.clear();
      m.marks.clear();
      m.textChanged.clear();
      m.valueChanged.clear();
      m.boardPieces.length = 0;
      m.revision++;
      m.markRevision++;
    }
    for (const id of msg.toc ?? []) {
      if (m.sources.some((s) => s.id === id)) continue;
      const bytes = read(id);
      if (!bytes) continue;
      const text = decodeGameText(bytes);
      m.lib.loadOverride(id, text);
      m.sources.push({ id, text });
      m.revision++;
    }
    const read8 = read as DataSource["rawBytes"];
    for (const path of msg.inst ?? []) {
      if (m.gameFiles.has(path)) continue;
      m.gameFiles.add(path);
      m.lib.loadSync(path, read8);
      m.revision++;
    }
    if (msg.h) {
      [m.originHidden, m.originHiddenAt] = msg.h;
      m.revision++;
    }
    for (const h of msg.x ?? []) {
      const f = m.frames.get(h);
      if (!f) continue;
      m.frames.delete(h);
      m.events.delete(h);
      if (m.marks.delete(f)) m.markRevision++;
      else m.revision++;
      const i = m.boardPieces.indexOf(f);
      if (i >= 0) m.boardPieces.splice(i, 1);
    }
    for (const [h, changed] of msg.d ?? []) this.put(h, changed);
  }

  private put(h: number, changed: WireFrame): void {
    const m = this.model;
    let f = m.frames.get(h);
    const fresh = !f;
    if (!f) {
      f = blankFrame("", 0, false, 0, "");
      f.handleId = h;
      m.frames.set(h, f);
    }
    const firstText = changed.T === true && !f.textSet;
    for (const l of LETTERS) if (changed[l] !== undefined) Object.assign(f, { [FIELDS[l]]: changed[l] });
    if (fresh && f.origin && isMultiboardPiece(f.name)) m.boardPieces.push(f);
    if (changed.E) m.events.set(h, new Set(changed.E));
    if (changed.m !== undefined) {
      if (changed.m) m.marks.add(f);
      else if (m.marks.delete(f)) m.markRevision++;
    }
    // Words and a bar's value are patched in place; anything else is a rebuild (FrameModel.revision).
    const inPlace = !fresh && !firstText && Object.keys(changed).every((l) => l === "t" || l === "T" || l === "l");
    if (changed.t !== undefined) {
      m.textRevision++;
      m.textChanged.add(h);
    }
    if (changed.l !== undefined) {
      m.valueRevision++;
      m.valueChanged.add(h);
    }
    if (m.marks.has(f)) m.markRevision++;
    else if (!inPlace) m.revision++;
  }

  /** Is the black behind the bottom console drawn? (`BlzFrameSetVisible(ConsoleUIBackdrop, …)`) */
  get backdrop(): boolean {
    for (const f of this.model.frames.values()) if (f.origin && f.name === "ConsoleUIBackdrop") return f.visible;
    return true;
  }
}
