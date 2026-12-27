import type { NativeCtx, Runtime } from "../jass/runtime";
import { asInt, asNum, asStr, jBool, jHandle, jInt, jReal, jStr, JNULL, truthy, type JassValue } from "../jass/values";
import { FdfLibrary, firstProp, numProp } from "../ui/fdf/library";
import { fontSizeOf, textLinesHeight } from "../ui/fdf/layout";
import type { FdfFrame } from "../ui/fdf/parser";
import type { DataSource } from "../vfs/types";
import { decodeGameText } from "../vfs/gameText";
import { HAS_STOCK_PARENT, ORIGIN, RESOURCE_HOVER, originFrameName, parentFrameName, stockTextOf } from "./stockFrames";

// The 1.31 custom-UI FRAME API (docs/map-compatibility.md, step 5b).
//
// `BlzGetFrameByName` is the single most-called missing native in the corpus — 258 times in
// one map — and the family around it (`BlzCreateFrame`, `BlzFrameSetText`, `BlzFrameSetPoint`,
// `BlzGetOriginFrame`, `BlzLoadTOCFile`) is how a map built after 2019 puts its own panels,
// bars and buttons on the screen. None of it is declared by a 1.30.4 `common.j`; our own
// prelude declares it (src/compat/prelude.ts) and this file answers it.
//
// This is the MODEL: frames exist, they have names, parents, points, text, textures,
// visibility and enabled-ness, and the handles are stable, so a script that builds a panel,
// stores its frames in an array, compares two of them, hides one and reads
// `BlzFrameIsVisible` back behaves as it would in the real client. The DRAWING is
// `ui/scriptFrames.ts`, which reads `frameModel(rt)` every frame and lays it out with the same
// FDF solver and renderer the game's own panels use.
//
// Three shapes from the API decide the model:
//
//  * A frame is found by NAME plus a **create context** — `BlzGetFrameByName("MyBar", 3)` —
//    because one FDF template is instantiated many times over, once per row of whatever the
//    map is listing. So the key is the PAIR, never the name alone.
//  * `BlzCreateFrame("BoxedText", …)` stamps out an FDF TEMPLATE, and every NAMED frame inside
//    it becomes a frame of its own that the script then finds by name: Test of Balance creates
//    its tooltip box and fetches the title with `BlzGetFrameByName("BoxedTextTitle", 0)` on the
//    very next line. The templates come from the files the map's `.toc` lists
//    (`BlzLoadTOCFile`), read out of the map archive when the script asks.
//  * An ORIGIN frame is the game's own console furniture (the command card, the portrait, the
//    minimap, `ConsoleUIBackdrop`), asked for by `originframetype` + index or by name and never
//    created. They are interned, so the same frame asked for twice is the same handle — a
//    script does compare them.

/** One frame. Everything a script can set is on it, because everything a script can set it
 *  can also read back. */
export interface FrameObj {
  handleId: number;
  /** The FDF name — the template's for a stamped frame, the script's for a typed one (often
   *  ""), the origin frame's own name. */
  name: string;
  /** The instance index a map passes to tell one copy of a template from another. */
  createContext: number;
  /** An engine frame (`BlzGetOriginFrame`, or a name from an FDF we have not read) rather
   *  than one the map built. */
  origin: boolean;
  /** The frame TYPE ("BACKDROP", "TEXT", "FRAME", "BUTTON", …); "" for an origin frame. */
  type: string;
  /** The template a `BlzCreateFrame` root was stamped from; "" for everything else. */
  template: string;
  /** The template INSTANCE this frame is part of: its root's handle (the root's own for the
   *  root), 0 for a frame the script made by type. The drawing stamps an instance as a whole. */
  instance: number;
  /** `BlzCreateFrameByType`'s `inherits` — a template whose PROPERTIES the frame starts with. */
  inherits: string;
  parent: number; // handle id, 0 for the game UI root
  visible: boolean;
  enabled: boolean;
  alpha: number;
  scale: number;
  text: string;
  textSet: boolean;
  texture: string;
  textureSet: boolean;
  value: number;
  width: number;
  height: number;
  sized: boolean;
  /** Anchors, in the order they were set; at most one per FRAMEPOINT (a second SetPoint of the
   *  same point moves it). `relative` 0 with `relativePoint` -1 is an ABSOLUTE point. */
  points: Array<{ point: number; relative: number; relativePoint: number; x: number; y: number }>;
  /** `BlzFrameClearAllPoints` / `BlzFrameSetAllPoints` ran: a stamped frame's own FDF anchors
   *  are gone, not merely added to. */
  cleared: boolean;
  /** Properties 1.31/1.32 let a script set that the drawing does not read yet — text colour,
   *  font, alignment, level, a slider's range and step, a sprite's model, a vertex colour.
   *  KEPT, so the frame is a faithful record of what the map asked for and the two that have
   *  getters (`BlzFrameGetTextSizeLimit`) answer; absent until a script sets one. */
  extra?: Record<string, number | string | boolean>;
  tooltip: number; // handle id of the frame shown as this one's tooltip, 0 for none
  /** `FrameModel.clock` when a script last SHOWED or RE-PARENTED this frame — how a piece of
   *  the stock console comes back after `BlzHideOriginFrames` (compat/stockFrames.ts). */
  touchedAt?: number;
  /** This frame IS a tooltip — the engine shows it only while its owner is hovered. */
  tooltipOf: number;
}

/** What the drawing reads: every frame, the map's templates, and two counters that say
 *  whether anything moved since it last looked. */
export interface FrameModel {
  frames: Map<number, FrameObj>;
  /** The templates of every FDF a `.toc` brought in. Built with no file access at all — the
   *  sources arrive as text (`loadOverride`) — so it is safe to hold on the runtime. */
  lib: FdfLibrary;
  /** Those same FDF files as text, for the renderer's own library. */
  sources: Array<{ id: string; text: string }>;
  /** The game's own FrameDef.toc has been read into `lib` (`gameTemplates`). */
  gameLoaded: boolean;
  /** The install's FDF files the script's frames stand on — the renderer loads these by path. */
  gameFiles: Set<string>;
  /** Bumped by everything that changes what is drawn or where. */
  revision: number;
  /** Bumped by a text change alone — the drawing patches those in place. */
  textRevision: number;
  /** Which frames' text changed since the drawing last took the set. */
  textChanged: Set<number>;
  /** …and the same two for a VALUE (`BlzFrameSetValue`): a bar's fill is moved in place. */
  valueRevision: number;
  valueChanged: Set<number>;
  /** frame → the FRAMEEVENT indices a trigger is registered for on it. */
  events: Map<number, Set<number>>;
  /** Every frame under its (createContext, name) pair, the newest of a pair winning — what
   *  `BlzGetFrameByName` answers from. On the model and not beside the natives, so that a saved
   *  game carries it (`savedFrames`). */
  byName: Map<string, FrameObj>;
  /** `BlzHideOriginFrames(true)` is in force, and `clock` when it was called — a stock frame
   *  touched since is back on screen (compat/stockFrames.ts). */
  originHidden?: boolean;
  originHiddenAt?: number;
  /** The same two as each player has them: a thing of its own, so that it can be copied per
   *  screen like a frame is (jass/seatScreens.ts). */
  origin: OriginState;
  /** The multiboard's own frames the script has asked for — looked at every frame, and a map may
   *  hold seven thousand of its own. */
  boardPieces: FrameObj[];
  /** The map's own MINIMAP MARKS: bare BACKDROPs hung on the minimap and placed on the screen,
   *  which is how W3Champions' Risk Europe draws every city and every army on it (two thousand in
   *  a pool, moved five times a second). They are painted as pictures rather than built as frames
   *  (ui/minimapMarks.ts), so moving one bumps `markRevision` and leaves the panels alone. */
  marks: Set<FrameObj>;
  markRevision: number;
  /** Counts the calls that show or re-parent a frame, so the two above can be ordered. */
  clock?: number;
}

/** `BlzHideOriginFrames` on one screen. */
export interface OriginState { handleId: number; hidden: boolean; at: number }
/** Its place among the handles, which no real one has. */
export const ORIGIN_STATE = -1;

/** A model with nothing in it. */
export function emptyFrameModel(): FrameModel {
  return {
    frames: new Map(), lib: new FdfLibrary(NO_FILES), sources: [], gameLoaded: false, gameFiles: new Set(),
    revision: 0, textRevision: 0, textChanged: new Set(), valueRevision: 0, valueChanged: new Set(), events: new Map(), byName: new Map(), boardPieces: [], marks: new Set(), markRevision: 0,
    origin: { handleId: ORIGIN_STATE, hidden: false, at: 0 },
  };
}

const models = new WeakMap<Runtime, FrameModel>();

/** This runtime's frames (created on first use). */
export function frameModel(rt: Runtime): FrameModel {
  let m = models.get(rt);
  if (!m) models.set(rt, (m = emptyFrameModel()));
  return m;
}

/** What a saved game keeps of a map's frames (docs/save-games.md): the model without its template
 *  library, which is parsed again from the same files, and without the counters that only tell the
 *  drawing something moved. */
export type SavedFrames = Pick<FrameModel,
  "frames" | "byName" | "events" | "boardPieces" | "marks" | "sources" | "gameLoaded" | "gameFiles" | "origin" | "originHidden" | "originHiddenAt" | "clock">;

export function savedFrames(rt: Runtime): SavedFrames {
  const m = frameModel(rt);
  return {
    frames: m.frames, byName: m.byName, events: m.events, boardPieces: m.boardPieces, marks: m.marks,
    sources: m.sources, gameLoaded: m.gameLoaded, gameFiles: m.gameFiles,
    origin: m.origin, originHidden: m.originHidden ?? false, originHiddenAt: m.originHiddenAt ?? 0, clock: m.clock ?? 0,
  };
}

/** …and put back into a runtime whose handles have just been loaded: the frames are the very
 *  objects those handles name. The library is read again, and the drawing told to start over. */
export function restoreFrames(rt: Runtime, saved: SavedFrames): void {
  const m = frameModel(rt);
  Object.assign(m, saved);
  m.lib = new FdfLibrary(NO_FILES);
  if (m.gameLoaded) readGameTemplates(m, rt.hooks?.readMapFile);
  for (const s of m.sources) m.lib.loadOverride(s.id, s.text);
  m.textChanged = new Set();
  m.valueChanged = new Set();
  m.revision++;
  m.textRevision++;
  m.valueRevision++;
  m.markRevision++;
}

/** The list of FDF files the game reads at startup (compat/frames.ts `gameTemplates`). */
const GAME_TOC = "UI\\FrameDef\\FrameDef.toc";

/** The model's library never reads a file: its sources are handed over as text. */
const NO_FILES = {
  exists: () => false,
  read: () => Promise.reject(new Error("no files")),
  rawBytes: () => null,
  list: () => [],
} as unknown as DataSource;

/** Every template the game's own FrameDef.toc lists, into the model's library. */
function readGameTemplates(m: FrameModel, read: ((path: string) => Uint8Array | null) | undefined): void {
  const toc = read?.(GAME_TOC);
  if (!read || !toc) return;
  for (const line of decodeGameText(toc).split(/\r?\n/)) {
    const fdf = line.trim();
    if (/\.fdf$/i.test(fdf)) m.lib.loadSync(fdf, read);
  }
}

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);

const frame = (c: NativeCtx, v: JassValue): FrameObj | undefined => c.rt.data<FrameObj>(v);
/** …as the player being answered for has it. */
const seen = (c: NativeCtx, v: JassValue): FrameObj | undefined => {
  const f = frame(c, v);
  return f && c.rt.screens.asked(c.rt, f);
};
const handleOf = (v: JassValue): number => (v.k === "handle" ? v.h : 0);

/** The key a frame is remembered under — the (createContext, name) pair the API itself keys
 *  on. The context leads so the number cannot run into the name. */
const registryKey = (name: string, createContext: number): string => `${createContext}:${name}`;

/** The game's minimap: the frame a map parents its own marks to, by origin type or by name. */
export const isMinimapFrame = (f: FrameObj | undefined): boolean =>
  !!f?.origin && (f.name === originFrameName(ORIGIN.MINIMAP, 0) || f.name === "Minimap");

/** How full a SIMPLESTATUSBAR is, 0…1: its value between its ends, which are 0 and 100 until the
 *  script says otherwise ("UI: Creating a Bar", hiveworkshop 316254). */
export function barFill(f: FrameObj): number {
  const min = Number(f.extra?.minValue ?? 0);
  const max = Number(f.extra?.maxValue ?? 100);
  return max > min ? Math.max(0, Math.min(1, (f.value - min) / (max - min))) : 0;
}

/** The pieces of the game's own multiboard (`UI\FrameDef\UI\MultiBoard.fdf`) a map hangs its
 *  frames on and pins them to. W3Champions' Castle Fight draws its whole scoreboard that way: a
 *  one-column multiboard with nothing in its cells, its backdrop stretched to the table's size,
 *  and the table's frames on `MultiboardListContainer`. */
export const isMultiboardPiece = (name: string): boolean => /^Multiboard/.test(name);
/** A button of the game's command card or inventory, under the name `originFrameName` gives it. */
export const isConsoleButton = (name: string): boolean => /^(?:Command|Inventory)Button_\d+$/.test(name);
/** A piece of the top bar: the four readouts and the four system buttons, by their FrameDef names. */
export const isTopBarPiece = (name: string): boolean => /^(?:ResourceBar|UpperButtonBar)[A-Za-z]+$/.test(name);

/** The height a TEXT the script made by type draws at. MEASURED off a real client's recording of
 *  Gaias Retaliation (1280×720, so 0.6 = 720 px): its health readout — a by-type TEXT at scale
 *  0.715 — sets "657 / 657" 40 px wide, and its threat meter's title (scale 0.84) "Threat Meter -
 *  Team" 94.5 px; against Friz Quadrata's own advance widths both come out at 0.0100. The 0.013
 *  this used to borrow from the renderer wrapped that title. */
export const DEFAULT_TEXT_HEIGHT = 0.01;

/** FRAMEPOINT_TOPLEFT (0) and FRAMEPOINT_BOTTOMRIGHT (8) — the two a SetAllPoints pins. */
const TOPLEFT = 0;
const BOTTOMRIGHT = 8;

/** A frame's state as the drawing reads it, for "did this setter change anything". */
function stateOf(f: FrameObj): string {
  const { touchedAt: _, ...rest } = f;
  return JSON.stringify(rest);
}

export function blankFrame(name: string, createContext: number, origin: boolean, parent: number, type: string): FrameObj {
  return {
    handleId: 0, name, createContext, origin, type, template: "", instance: 0, inherits: "", parent,
    visible: true, enabled: true, alpha: 255, scale: 1, text: "", textSet: false, texture: "",
    textureSet: false, value: 0, width: 0, height: 0, sized: false, points: [], cleared: false,
    tooltip: 0, tooltipOf: 0,
  };
}

export function registerFrameNatives(rt: Runtime): void {
  const model = (c: NativeCtx): FrameModel => frameModel(c.rt);
  const bump = (c: NativeCtx): void => void model(c).revision++;
  /** Anything that makes a mark more than a picture — a child, an anchor on it or on another
   *  frame, a tooltip, an event — makes it an ordinary frame for good. */
  const shownAsMark = new WeakSet<FrameObj>(); // by a Lua map, and nobody asked for whom (`set`)
  const notMark = (c: NativeCtx, handle: number): void => {
    const f = model(c).frames.get(handle);
    if (!f || !model(c).marks.delete(f)) return;
    model(c).markRevision++;
    bump(c);
    tell(c, handle);
    if (shownAsMark.has(f)) c.rt.screens.withhold(handle);
  };
  /** Something about this frame changed on everybody's screen. */
  const tell = (c: NativeCtx, handle: number): void => c.rt.screens.changed(handle, c.rt.screens.remote);
  /** A frame made inside somebody's `GetLocalPlayer` block is on their screen and no other. The
   *  handle must exist whoever is asking, so the others have it hidden. */
  const born = (c: NativeCtx, f: FrameObj): void => {
    const s = c.rt.screens;
    if (c.rt.presentationOnly) {
      f.visible = false;
      for (const copy of s.writes(c.rt, f)) copy.visible = true;
    } else if (c.rt.ownPass && s.remote.size) s.shared(f).visible = false;
    else s.born(c.rt, f.handleId);
    tell(c, f.handleId);
  };
  const make = (c: NativeCtx, name: string, createContext: number, origin: boolean, parent: number, type: string): FrameObj => {
    const f = blankFrame(name, createContext, origin, parent, type);
    f.handleId = c.rt.handles.alloc(f);
    model(c).frames.set(f.handleId, f);
    model(c).byName.set(registryKey(name, createContext), f);
    if (origin && isMultiboardPiece(name)) model(c).boardPieces.push(f);
    if (parent) notMark(c, parent);
    tell(c, f.handleId);
    bump(c);
    return f;
  };
  const out = (f: FrameObj | undefined): JassValue => (f ? jHandle(f.handleId, "framehandle") : JNULL);

  // --- the game's own templates ---------------------------------------------------------
  // The game reads every file its `UI\FrameDef\FrameDef.toc` lists at startup, and a script
  // may stamp ANY template in them with no .toc of its own — "ScriptDialogButton"
  // (ScriptDialog.fdf), "EscMenuEditBoxTemplate" (EscMenuTemplates.fdf),
  // "QuestButtonBackdropTemplate" (QuestDialog.fdf), even a glue file's
  // "TeamLabelTextTemplate" (BattleNetProfilePanel.fdf): W3Champions' Legion TD builds its
  // panels out of all four. Read the first time a script asks for a template, through the
  // same reader as a map's .toc (so a map file of the same path wins, as in the game).
  const gameTemplates = (c: NativeCtx): void => {
    const m = model(c);
    if (m.gameLoaded) return;
    m.gameLoaded = true;
    readGameTemplates(m, c.rt.hooks?.readMapFile);
  };
  /** Note the install files behind a template, for the renderer (`FrameModel.gameFiles`). */
  const useTemplate = (c: NativeCtx, name: string): void => {
    for (const f of model(c).lib.filesBehind(name)) model(c).gameFiles.add(f);
  };

  // --- the TOC ----------------------------------------------------------------------
  // A .toc lists the .fdf files a map wants loaded, one path per line, relative to the archive
  // root (Test of Balance: "BoxedText.fdf", "HeroIcon.fdf"). Each is read here, while the
  // script waits, and its frames join the template library — so the `BlzCreateFrame` on the
  // next line can stamp one out. With no file access at all (the headless tests) the answer is
  // TRUE, which is the question the script is really asking ("did my UI load?"): a map that
  // gets FALSE usually abandons its UI entirely.
  def(rt, "BlzLoadTOCFile", (c, a) => {
    const path = asStr(a[0]);
    const read = c.rt.hooks?.readMapFile;
    if (!read) return jBool(!!path);
    const toc = read(path);
    if (!toc) return jBool(false);
    const m = model(c);
    for (const line of decodeGameText(toc).split(/\r?\n/)) {
      const fdf = line.trim();
      if (!fdf || m.sources.some((s) => s.id === fdf)) continue;
      const bytes = read(fdf);
      if (!bytes) continue;
      const text = decodeGameText(bytes);
      m.lib.loadOverride(fdf, text);
      m.sources.push({ id: fdf, text });
    }
    bump(c);
    return jBool(true);
  });

  // --- creating ---------------------------------------------------------------------
  // Stamp a template: the root, and every NAMED frame inside it as a frame of its own, parented
  // the way the file nests them and registered under the same create context. A name no loaded
  // file defines still gets a frame — typed FRAME, and said once — because a null here would
  // silently end the script's UI function.
  const stamp = (c: NativeCtx, name: string, parent: number, ctx: number): FrameObj => {
    gameTemplates(c);
    useTemplate(c, name);
    const tmpl = model(c).lib.resolveRoot(name);
    const root = make(c, name, ctx, false, parent, tmpl?.type ?? "FRAME");
    root.template = name;
    root.instance = root.handleId;
    born(c, root);
    if (!tmpl) {
      c.rt.warnOnce(`frame template ${name}`, "no loaded .fdf defines it — drawn as an empty FRAME");
      return root;
    }
    const walk = (node: FdfFrame, parentHandle: number): void => {
      for (const child of node.children) {
        let under = parentHandle;
        if (child.name) {
          const f = make(c, child.name, ctx, false, parentHandle, child.type);
          f.instance = root.handleId;
          under = f.handleId;
        }
        walk(child, under);
      }
    };
    walk(tmpl, root.handleId);
    return root;
  };
  def(rt, "BlzCreateFrame", (c, a) => out(stamp(c, asStr(a[0]), handleOf(a[1] ?? JNULL), asInt(a[3]))));
  def(rt, "BlzCreateSimpleFrame", (c, a) => out(stamp(c, asStr(a[0]), handleOf(a[1] ?? JNULL), asInt(a[2]))));
  // BlzCreateFrameByType(typeName, name, owner, inherits, createContext) — the one that needs
  // no FDF at all, which is why a map shipping no .fdf still builds a whole panel with it.
  def(rt, "BlzCreateFrameByType", (c, a) => {
    const f = make(c, asStr(a[1]), asInt(a[4]), false, handleOf(a[2] ?? JNULL), asStr(a[0]).toUpperCase() || "FRAME");
    f.inherits = asStr(a[3]);
    if (f.inherits) {
      gameTemplates(c);
      useTemplate(c, f.inherits);
    } else if (f.type === "BACKDROP" && isMinimapFrame(model(c).frames.get(f.parent))) model(c).marks.add(f);
    born(c, f);
    return out(f);
  });
  def(rt, "BlzDestroyFrame", (c, a) => {
    const f = frame(c, a[0]);
    if (!f || f.origin) return JNULL;
    if (c.rt.presentationOnly) { // off that player's screen; the frame is still everybody else's
      for (const copy of c.rt.screens.writes(c.rt, f)) copy.visible = false;
      c.rt.screens.changed(f.handleId, c.rt.screens.audience(c.rt, false));
      return JNULL;
    }
    const m = model(c);
    // A frame takes its children with it — and a stamped root its whole instance.
    const gone = (x: FrameObj): void => {
      for (const child of [...m.frames.values()]) if (child.parent === x.handleId) gone(child);
      m.frames.delete(x.handleId);
      m.events.delete(x.handleId);
      if (m.marks.delete(x)) m.markRevision++;
      if (model(c).byName.get(registryKey(x.name, x.createContext)) === x) model(c).byName.delete(registryKey(x.name, x.createContext));
      c.rt.handles.free(x.handleId);
      c.rt.screens.drop(x.handleId);
    };
    gone(f);
    bump(c);
    return JNULL;
  });

  // --- finding ----------------------------------------------------------------------
  def(rt, "BlzGetFrameByName", (c, a) => {
    const found = model(c).byName.get(registryKey(asStr(a[0]), asInt(a[1])));
    if (found) return out(found);
    // A name the script did not create is one of the game's own frames (`ConsoleUIBackdrop`)
    // or a frame from an FDF we have not read. Mint it rather than answering null: the script
    // is about to set something on it, and a null here silently kills the rest of its UI
    // function. It is an ORIGIN frame to the drawing — the parent a map hangs its panel on.
    return out(make(c, asStr(a[0]), asInt(a[1]), true, 0, ""));
  });
  def(rt, "BlzFrameGetName", (c, a) => jStr(frame(c, a[0])?.name ?? ""));

  def(rt, "BlzGetOriginFrame", (c, a) => {
    const type = c.rt.enumIndex(a[0] ?? JNULL);
    const index = asInt(a[1]);
    // A command or an inventory button is ALSO a named frame, and so is the minimap: a script
    // reaches the one piece both ways (compat/stockFrames.ts `originFrameName`) — so it is one frame here.
    const named = originFrameName(type, index);
    if (named) return out(model(c).byName.get(registryKey(named, 0)) ?? make(c, named, 0, true, 0, ""));
    const id = c.rt.handles.intern(`originframe:${type}:${index}`, () => blankFrame(`OriginFrame${type}_${index}`, index, true, 0, ""));
    const f = c.rt.handles.get(id) as FrameObj;
    if (!f.handleId) {
      f.handleId = id;
      model(c).frames.set(id, f);
    }
    return jHandle(id, "framehandle");
  });
  // "Hide the whole 2003 console" — a full-screen custom UI's first call. It takes the ORIGIN
  // frames away (command card, hero bar, inventory, minimap and its buttons, portrait, the
  // system buttons, the tooltips) and the console art and resource bar with them, and leaves the
  // black `ConsoleUIBackdrop`, which a map hides by name (Tasyen, "UI: OriginFrames",
  // hiveworkshop 316034). Which piece is back since is compat/stockFrames.ts's to say.
  def(rt, "BlzHideOriginFrames", (c, a) => {
    const m = model(c);
    const s = c.rt.screens;
    const here = s.hostAlone(c.rt);
    m.clock = (m.clock ?? 0) + 1;
    for (const copy of s.writes(c.rt, m.origin, here)) {
      copy.hidden = truthy(a[0] ?? JNULL);
      copy.at = m.clock;
      if (copy !== m.origin) continue;
      m.originHidden = copy.hidden;
      m.originHiddenAt = copy.at;
      bump(c);
      c.rt.hooks?.hideOriginFrames?.(copy.hidden);
    }
    s.changed(ORIGIN_STATE, s.audience(c.rt, here));
    return JNULL;
  });

  // --- setting ----------------------------------------------------------------------
  // The handle's own frame is the screen at THIS machine; the players at others have a copy each
  // where theirs differs (jass/seatScreens.ts), and a setter reached in an extra pass of a
  // `GetLocalPlayer` block — the block being evaluated as some other seat (Runtime.presentationOnly,
  // interpreter `exec`) — is addressed to that copy. At a machine which is not telling anybody what
  // they see there is none, and it is dropped. Let through to ours, a map that builds its HUD once
  // per player and shows each one inside `if Player(i) == GetLocalPlayer()` had all of them on
  // screen together: Gaias Retaliation drew six action bars on top of each other.
  // A setter bumps the revision only when it CHANGED something: a revision is a rebuild of the
  // whole drawn panel, and a map may re-apply the same state on a timer. Direct Strike sets its
  // frames ~450 times a game second, every one a value they already held — the panel was torn
  // down and remounted without end, and a click landed on a button the latest tree no longer
  // knew. `touchedAt` is left out: stockFrames reads it every frame and needs no rebuild.
  const set = (name: string, apply: (f: FrameObj, a: JassValue[], c: NativeCtx) => void, after?: (f: FrameObj, here: boolean, c: NativeCtx) => void): void => {
    def(rt, name, (c, a) => {
      const f = frame(c, a[0]);
      if (!f) return JNULL;
      const s = c.rt.screens;
      // A LUA map's marks on the minimap are never sent — the host works out where they go from
      // what the HOST can see — so nobody is asked whose they are, two thousand at a time.
      const mark = model(c).marks.has(f) && !!c.rt.askerRunning;
      const here = !mark && s.hostAlone(c.rt);
      let changed = false;
      for (const copy of mark ? [f] : s.writes(c.rt, f, here)) {
        const before = stateOf(copy);
        apply(copy, a, c);
        if (stateOf(copy) === before) continue;
        changed = true;
        if (copy !== f) continue;
        if (model(c).marks.has(f)) model(c).markRevision++;
        else bump(c);
      }
      if (changed && mark && name === "BlzFrameSetVisible") shownAsMark.add(f);
      if (changed && !mark) s.changed(f.handleId, s.audience(c.rt, here));
      after?.(f, here, c);
      return JNULL;
    });
  };
  /** A script showed or re-parented one of the game's own frames (see `FrameObj.touchedAt`). */
  const touch = (f: FrameObj, c: NativeCtx): void => {
    if (!f.origin) return;
    const m = model(c);
    f.touchedAt = m.clock = (m.clock ?? 0) + 1;
  };
  set("BlzFrameSetVisible", (f, a, c) => {
    f.visible = truthy(a[1]);
    if (f.visible) touch(f, c);
  }, (f, here, c) => {
    if (c.rt.presentationOnly) return;
    if (here && c.rt.askerRunning) c.rt.screens.decidedHere(f);
    // The one game frame whose visibility is ours to draw: the black behind the bottom console.
    if (f.origin && f.name === "ConsoleUIBackdrop") c.rt.hooks?.setConsoleBackdropVisible?.(f.visible);
  });
  set("BlzFrameSetEnable", (f, a) => { f.enabled = truthy(a[1]); });
  set("BlzFrameSetAlpha", (f, a) => { f.alpha = asInt(a[1]); });
  set("BlzFrameSetScale", (f, a) => { f.scale = asNum(a[1]); });
  set("BlzFrameSetTexture", (f, a) => { f.texture = asStr(a[1]); f.textureSet = true; });
  // A value is a bar's fill, and a map writes it on a timer (Kobold Kingdom sets four bars five times
  // a second), so like a text it has a counter of its own and is no rebuild.
  def(rt, "BlzFrameSetValue", (c, a) => {
    const f = frame(c, a[0]);
    if (!f) return JNULL;
    const s = c.rt.screens;
    const m = model(c);
    const value = asNum(a[1]);
    const here = s.hostAlone(c.rt);
    for (const copy of s.writes(c.rt, f, here)) {
      if (copy.value === value) continue;
      copy.value = value;
      s.changed(f.handleId, s.audience(c.rt, here));
      if (copy !== f) continue;
      m.valueRevision++;
      m.valueChanged.add(f.handleId);
    }
    return JNULL;
  });
  set("BlzFrameSetSize", (f, a) => { f.width = asNum(a[1]); f.height = asNum(a[2]); f.sized = true; });
  // The tooltip frame is the ENGINE's to show from then on: hidden until its owner is hovered.
  set("BlzFrameSetTooltip", (f, a, c) => {
    const tip = frame(c, a[1] ?? JNULL);
    notMark(c, f.handleId);
    if (tip) notMark(c, tip.handleId);
    f.tooltip = tip?.handleId ?? 0;
  }, (f, here, c) => { // the tip is another frame, whose change `set` cannot see
    const s = c.rt.screens;
    const tip = model(c).frames.get(s.asked(c.rt, f).tooltip);
    if (!tip) return;
    for (const copy of s.writes(c.rt, tip, here)) {
      if (copy.tooltipOf === f.handleId) continue;
      copy.tooltipOf = f.handleId;
      if (copy === tip) bump(c);
      s.changed(tip.handleId, s.audience(c.rt, here));
    }
  });
  set("BlzFrameClearAllPoints", (f) => { f.points = []; f.cleared = true; });
  // "Sets all points of frame to relative" — the frame covers `relative`, which stays whatever
  // it was in the hierarchy; it is NOT reparented. Two opposite corners say the same thing to
  // the solver and are what the game's own FDFs write for it.
  set("BlzFrameSetAllPoints", (f, a, c) => {
    const rel = handleOf(a[1] ?? JNULL);
    notMark(c, f.handleId);
    notMark(c, rel);
    f.cleared = true;
    f.points = [
      { point: TOPLEFT, relative: rel, relativePoint: TOPLEFT, x: 0, y: 0 },
      { point: BOTTOMRIGHT, relative: rel, relativePoint: BOTTOMRIGHT, x: 0, y: 0 },
    ];
  });
  // One anchor per point, replaced IN PLACE: a script that sets the same two corners every tick
  // must leave the list as it was, or the reorder alone reads as a change (`set`).
  const anchor = (f: FrameObj, p: FrameObj["points"][number]): void => {
    const i = f.points.findIndex((q) => q.point === p.point);
    if (i < 0) f.points = [...f.points, p]; // never in place: a copy of the frame shares the list
    else f.points = f.points.map((q, j) => (j === i ? p : q));
  };
  set("BlzFrameSetPoint", (f, a, c) => {
    notMark(c, f.handleId);
    notMark(c, handleOf(a[2] ?? JNULL));
    anchor(f, {
      point: c.rt.enumIndex(a[1] ?? JNULL), relative: handleOf(a[2] ?? JNULL),
      relativePoint: c.rt.enumIndex(a[3] ?? JNULL), x: asNum(a[4]), y: asNum(a[5]),
    });
  });
  // An ABSOLUTE point is anchored to the screen, which the model says with `relative` 0 and
  // no relative point rather than with a second list.
  set("BlzFrameSetAbsPoint", (f, a, c) => {
    anchor(f, { point: c.rt.enumIndex(a[1] ?? JNULL), relative: 0, relativePoint: -1, x: asNum(a[2]), y: asNum(a[3]) });
  });
  // Text is the one thing a map changes CONSTANTLY (Test of Balance rewrites every player's
  // damage total on every blow), so it bumps its own counter and names the frame: the drawing
  // patches those in place instead of rebuilding the panel. A map's frame text is authored text
  // like any other, so it carries TRIGSTR keys.
  const write = (c: NativeCtx, v: JassValue, words: (f: FrameObj) => string): void => {
    const f = frame(c, v);
    if (!f) return;
    const s = c.rt.screens;
    const m = model(c);
    const here = s.hostAlone(c.rt);
    for (const copy of s.writes(c.rt, f, here)) {
      const text = words(copy);
      if (copy.textSet && copy.text === text) continue; // the same words again: nothing to patch
      const first = !copy.textSet;
      copy.text = text;
      copy.textSet = true;
      s.changed(f.handleId, s.audience(c.rt, here));
      if (copy !== f) continue;
      if (first) m.revision++; // a frame that had no text of its own may not be in the tree
      m.textRevision++;
      m.textChanged.add(f.handleId);
    }
  };
  def(rt, "BlzFrameSetText", (c, a) => {
    const text = c.rt.resolveTrigStr(asStr(a[1]));
    write(c, a[0], () => text);
    return JNULL;
  });

  // --- the rest of the 1.31 / 1.32 frame setters (declared by src/compat/preludeLater.ts) ---
  // BlzFrameAddText appends a line to a TEXTAREA; it is a text change like any other.
  def(rt, "BlzFrameAddText", (c, a) => {
    const line = c.rt.resolveTrigStr(asStr(a[1]));
    write(c, a[0], (f) => (f.textSet && f.text ? `${f.text}\n${line}` : line));
    return JNULL;
  });
  // Re-parenting moves the frame in the tree the drawing walks, so it is a real change.
  set("BlzFrameSetParent", (f, a, c) => {
    notMark(c, f.handleId);
    notMark(c, handleOf(a[1] ?? JNULL));
    f.parent = handleOf(a[1] ?? JNULL);
    touch(f, c);
  });
  // Kept on the frame; see FrameObj.extra for why they are stored rather than dropped.
  const keep = (name: string, fill: (a: JassValue[], c: NativeCtx) => Record<string, number | string | boolean>): void =>
    set(name, (f, a, c) => { f.extra = { ...f.extra, ...fill(a, c) }; });
  keep("BlzFrameSetTextSizeLimit", (a) => ({ textSizeLimit: asInt(a[1]) }));
  keep("BlzFrameSetTextColor", (a) => ({ textColor: asInt(a[1]) }));
  keep("BlzFrameSetFocus", (a) => ({ focus: truthy(a[1]) }));
  keep("BlzFrameSetModel", (a) => ({ model: asStr(a[1]), modelCamera: asInt(a[2]) }));
  keep("BlzFrameSetSpriteAnimate", (a) => ({ spriteAnim: asInt(a[1]), spriteFlags: asInt(a[2]) }));
  keep("BlzFrameCageMouse", (a) => ({ cageMouse: truthy(a[1]) }));
  keep("BlzFrameSetMinMaxValue", (a) => ({ minValue: asNum(a[1]), maxValue: asNum(a[2]) }));
  keep("BlzFrameSetStepSize", (a) => ({ stepSize: asNum(a[1]) }));
  keep("BlzFrameSetVertexColor", (a) => ({ vertexColor: asInt(a[1]) }));
  keep("BlzFrameSetLevel", (a) => ({ level: asInt(a[1]) }));
  keep("BlzFrameSetFont", (a) => ({ font: asStr(a[1]), fontHeight: asNum(a[2]), fontFlags: asInt(a[3]) }));
  keep("BlzFrameSetTextAlignment", (a, c) => ({ alignVert: c.rt.enumIndex(a[1] ?? JNULL), alignHorz: c.rt.enumIndex(a[2] ?? JNULL) }));
  keep("BlzTextAreaFrameSetAutoScroll", (a) => ({ autoScroll: truthy(a[1]) }));
  def(rt, "BlzFrameGetTextSizeLimit", (c, a) => jInt(Number(seen(c, a[0])?.extra?.textSizeLimit ?? 0)));
  def(rt, "BlzFrameGetEnable", (c, a) => jBool(seen(c, a[0])?.enabled ?? false));
  def(rt, "BlzFrameGetAlpha", (c, a) => jInt(seen(c, a[0])?.alpha ?? 0));
  // The size a frame HAS: what the script set, else what the file says, else — for a TEXT —
  // what its words take. The last is the engine's own auto-size, and a script lays out by it:
  // W3Champions' Castle Fight stacks every row of every table with `BlzFrameGetHeight` of the
  // texts in it (`SetSize(text, w, GetHeight(text))`, then the next row that much lower) and
  // centres a run of labels by the sum of their `BlzFrameGetWidth`. Answered 0, all its rows sat
  // on one line and the labels on one another. A dimension the script set to 0 is the engine's
  // "fit the text" too (hiveworkshop 340790: size a text's width to 0 "and the text frame would
  // then adapt to the width of the text content").
  const nodes = new Map<string, FdfFrame | null>();
  const fileNode = (c: NativeCtx, f: FrameObj): FdfFrame | null => {
    const root = f.instance ? model(c).frames.get(f.instance)?.template ?? "" : f.inherits;
    if (!root) return null;
    const key = f.instance && f.instance !== f.handleId ? `${root}/${f.name}` : root;
    let node = nodes.get(key);
    if (node === undefined) {
      const top = model(c).lib.resolveRoot(root) ?? null;
      const find = (n: FdfFrame): FdfFrame | null => {
        if (n.name === f.name) return n;
        for (const k of n.children) { const hit = find(k); if (hit) return hit; }
        return null;
      };
      node = key === root || !top ? top : find(top);
      if (top) nodes.set(key, node);
    }
    return node;
  };
  const sizeOf = (c: NativeCtx, f: FrameObj): { width: number; height: number } => {
    if (f.origin) {
      const stock = c.rt.hooks?.stockFrameSize?.(f.name);
      return { width: f.width || stock?.width || 0, height: f.height || stock?.height || 0 };
    }
    const node = fileNode(c, f);
    let width = f.sized ? f.width : node ? numProp(node, "Width") ?? 0 : 0;
    let height = f.sized ? f.height : node ? numProp(node, "Height") ?? 0 : 0;
    if (f.type === "TEXT" && !(width > 0 && height > 0)) {
      const set = Number(f.extra?.fontHeight ?? 0);
      const font = set > 0 ? set : (node && fontSizeOf(node)) || DEFAULT_TEXT_HEIGHT;
      const text = f.textSet ? f.text : model(c).lib.string(node ? firstProp(node, "Text")?.args[0]?.s ?? "" : "");
      const m = c.rt.hooks?.measureFrameText?.(text, font, width) ?? { width: 0, lines: 1 };
      if (!(width > 0)) width = m.width;
      if (!(height > 0)) height = text ? textLinesHeight(font, m.lines) : 0;
    }
    return { width, height };
  };
  // …with one exception, `ConsoleUIBackdrop`, whose width a script reads the player's HUD SCALE
  // off: the bottom console is the 4:3 box's 0.8 wide at 100 % and narrower below it, whatever the
  // window's shape. Risk Europe divides it by 0.8 and lays its own minimap marks out from
  // `0.4 - 0.8 * scale / 2`, the console's left edge, and clamps the same number to 0…1; Gaias
  // Retaliation scales one parent by it beside a second one it sizes by the CLIENT's width and
  // height. Ours is always at 100 %. (This answered the window's width, which read as a HUD scale
  // of 133 % on a 16:9 screen and put Risk Europe's marks outside the minimap.)
  def(rt, "BlzFrameGetWidth", (c, a) => {
    const f = seen(c, a[0]);
    if (f?.origin && f.name === "ConsoleUIBackdrop" && !f.sized) return jReal(0.8);
    return jReal(f ? sizeOf(c, f).width : 0);
  });
  def(rt, "BlzFrameGetHeight", (c, a) => {
    const f = seen(c, a[0]);
    return jReal(f ? sizeOf(c, f).height : 0);
  });
  // A frame's children, in the order they were made (handle ids only ever grow).
  // The game's own resource bar answers with the four hover areas that raise its tooltips
  // (compat/stockFrames.ts `RESOURCE_HOVER`): a map that gives the readouts another meaning takes
  // the hints off that way.
  const children = (c: NativeCtx, v: JassValue | undefined): FrameObj[] => {
    const f = frame(c, v ?? JNULL);
    if (f?.origin && f.name === "ResourceBarFrame") {
      return RESOURCE_HOVER.map((name) => model(c).byName.get(registryKey(name, 0)) ?? make(c, name, 0, true, f.handleId, ""));
    }
    return f ? [...model(c).frames.values()].filter((k) => k.parent === f.handleId).sort((x, y) => x.handleId - y.handleId) : [];
  };
  def(rt, "BlzFrameGetChildrenCount", (c, a) => jInt(children(c, a[0]).length));
  def(rt, "BlzFrameGetChild", (c, a) => out(children(c, a[0])[asInt(a[1])]));
  // The value and the text of the frame an event fired on — what a slider or an edit box
  // event is read with. Answered off the frame itself, which is where the drawing writes them.
  const triggerFrame = (c: NativeCtx): FrameObj | undefined => {
    const v = c.rt.eventResponse("TriggerFrame");
    return v.k === "handle" ? frame(c, v) : undefined;
  };
  def(rt, "BlzGetTriggerFrameValue", (c) => jReal(triggerFrame(c)?.value ?? 0));
  def(rt, "BlzGetTriggerFrameText", (c) => jStr(triggerFrame(c)?.text ?? ""));

  // --- reading ----------------------------------------------------------------------
  // ON SCREEN, not "was it told to show": a frame inside a hidden one is not visible, whatever its
  // own flag says ("BlzFrameIsVisible also checks for the visibility of the parent", Hive "UI - The
  // concept of Parent-Frames", 320238). Kobold Kingdom's shops are two panes of one panel and it
  // is the PANEL that starts and ends hidden, so a shop's button asks its pane whether to open or
  // close: answered with the flag, the Shinykeeper's pane was "open" from the start and every
  // press closed a shop that was not there. A TOOLTIP on the way up is the engine's to show and
  // says nothing here — the same exemption the drawing makes (ui/scriptFrameTree.ts `shown`).
  def(rt, "BlzFrameIsVisible", (c, a) => {
    const f = seen(c, a[0]);
    if (!f?.visible) return jBool(false);
    const m = model(c);
    let up = f.tooltipOf ? undefined : m.frames.get(f.parent);
    for (let n = 0; up && n < 64; n++) {
      const x = c.rt.screens.asked(c.rt, up);
      if (x.tooltipOf) break;
      if (!x.visible) return jBool(false);
      up = m.frames.get(x.parent);
    }
    return jBool(true);
  });
  // The text of one of the game's own readouts is LIVE — what the console is showing now — until
  // the script writes over it: Gaias draws its own health bar by parsing the portrait's
  // "657 / 657" every 0.04 s, and copies the selection's name out of `SimpleNameValue`.
  def(rt, "BlzFrameGetText", (c, a) => {
    const f = seen(c, a[0]);
    const live = f && !f.textSet ? stockTextOf(f) : undefined;
    if (live) return jStr(c.rt.hooks?.stockFrameText?.(live) ?? "");
    return jStr(f?.text ?? "");
  });
  // A REAL, as BlzFrameSetValue's argument and the trigger-frame value are: answered rounded to
  // an integer, a slider stepped by 0.1 read back its whole numbers only (Reforged common.j
  // declares it `returns real`; it was implemented here and declared nowhere, issue #446).
  def(rt, "BlzFrameGetValue", (c, a) => jReal(seen(c, a[0])?.value ?? 0));
  def(rt, "BlzFrameGetParent", (c, a) => {
    const f = seen(c, a[0]);
    const p = f?.parent ?? 0;
    // A stock frame's own parent, which has no name to ask for it by (compat/stockFrames.ts).
    if (f && !p && f.origin && HAS_STOCK_PARENT.has(f.name)) {
      const name = parentFrameName(f.name);
      return out(model(c).byName.get(registryKey(name, f.createContext)) ?? make(c, name, f.createContext, true, 0, ""));
    }
    return p ? jHandle(p, "framehandle") : JNULL;
  });

  // --- events -----------------------------------------------------------------------
  // BlzTriggerRegisterFrameEvent(trigger, frame, frameeventtype). The drawing raises them
  // (Interpreter.fireFrameEvent) and reads `events` to know which frames to listen on;
  // BlzGetTriggerFrame / BlzGetTriggerFrameEvent read the event that fired. `BlzFrameClick` is
  // the SCRIPT pressing its own button — a map driving its UI from a keyboard shortcut — and it
  // leaves the frame as the trigger frame.
  def(rt, "BlzTriggerRegisterFrameEvent", (c, a) => {
    const t = c.rt.data<{ handleId: number }>(a[0]);
    const f = frame(c, a[1] ?? JNULL);
    if (!t || !f) return JNULL;
    const eventIndex = c.rt.enumIndex(a[2] ?? JNULL);
    notMark(c, f.handleId);
    c.rt.addTriggerReg({ kind: "frameEvent", trigId: t.handleId, params: [a[1], a[2] ?? JNULL] });
    const m = model(c);
    let set = m.events.get(f.handleId);
    if (!set) m.events.set(f.handleId, (set = new Set()));
    set.add(eventIndex);
    tell(c, f.handleId);
    bump(c);
    return JNULL;
  });
  let clicked: JassValue = JNULL;
  def(rt, "BlzGetTriggerFrame", (c) => {
    const v = c.rt.eventResponse("TriggerFrame");
    return v.k === "handle" ? v : clicked;
  });
  def(rt, "BlzGetTriggerFrameEvent", (c) => c.rt.eventResponse("TriggerFrameEvent"));
  def(rt, "BlzFrameClick", (_c, a) => {
    clicked = a[0] ?? JNULL;
    return JNULL;
  });

  // --- the minimap's terrain picture ------------------------------------------------
  // A map swaps the minimap image for its own art. The standard reason is a Reforged editor
  // habit: saving a map OVERWRITES war3mapMap.blp with a generated minimap, so a map that wants
  // its own preview picture on the lobby screen puts that picture in war3mapMap.blp and hands
  // the real minimap back at init — "call BlzChangeMinimapTerrainTex(\"war3mapMap_ingame.blp\")"
  // is exactly what the ReforgedMapPreviewReplacer tool writes (github.com/inwc3). Test of
  // Balance does it by hand with `war3mapImported\miniMap.blp`, and without this its minimap was
  // its lobby splash — five heroes posing — for the whole match.
  def(rt, "BlzChangeMinimapTerrainTex", (c, a) => jBool(c.rt.hooks?.changeMinimapTerrainTex?.(asStr(a[0])) ?? false));
}
