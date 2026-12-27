// A map's own frames (compat/frames.ts) as ONE FDF tree, for the solver and the renderer the
// game's own panels already use (ui/fdf/layout.ts, ui/fdf/render.ts). Pure — no DOM — so the
// shape of it is testable in Node (tools/tests/jass-frames-test.cjs); ui/scriptFrames.ts
// mounts what this returns.
//
// Everything a script sets becomes the FDF property the file would have written for it:
// a size is `Width`/`Height`, an anchor is `SetPoint`, a BACKDROP's texture is
// `BackdropBackground`. A STAMPED frame (`BlzCreateFrame("BoxedText", …)`) starts from its
// template, cloned under a per-instance suffix (`cloneNamespaced`) so two tooltips' "Title"
// children stay two frames, and the script's changes are laid over the template's.
//
// Three readings of the API that decide where things land, each checked against the one map
// in the corpus that draws a panel (Test of Balance's InitMB):
//
//  * An ABSOLUTE point is measured from the bottom-left of the 0.8 × 0.6 box centred on the
//    screen — the 4:3 area the whole UI is authored in — and not from the screen's own corner.
//    A frame may sit outside that box on a wide screen: Test of Balance's panel runs to x 0.936
//    and its toggle button sits at 0.9084, both past 0.8, parented to `ConsoleUIBackdrop`
//    ("Most custom created Frames from the Frame group can not leave the 4:3 part of the
//    screen" — Tasyen, The Big UI-Frame Tutorial, hiveworkshop pastebin 20598 — which is why a
//    map hangs them on that frame). A frame from the FRAME group on any other parent is held to
//    the box — "If a part of them leave it, they become malformed … A TEXT-Frame might cut off
//    some chars. A BACKDROP becomes smaller" (same tutorial) — which the drawing reproduces by
//    clipping it there (`clipped`). SimpleFrames are "unrestricted", and the tutorial names the
//    Leaderboard and Multiboard frames as parents that free a frame too.
//  * `BlzFrameSetScale` scales the frame — its size, its font and the offsets of its points
//    ("BlzFrameSetScale of the moved frame affect the x&y offset", same tutorial) — and its
//    children with it. An ABSOLUTE position is a place on the screen and is not scaled.
//  * A TEXT made by type names no font. It draws at 0.010 (`DEFAULT_TEXT_HEIGHT`), measured off
//    a real client's recording: nothing we have read states the engine's.

import { cloneNamespaced, firstProp, type FdfLibrary } from "./fdf/library";
import type { Arg, FdfFrame, FdfProp } from "./fdf/parser";
import { DEFAULT_TEXT_HEIGHT, isConsoleButton, isMinimapFrame, isMultiboardPiece, isTopBarPiece, type FrameBox, type FrameModel, type FrameObj } from "../jass/index";

/** FRAMEPOINT_* in common.j's order (ConvertFramePointType 0..8). */
const POINTS = ["TOPLEFT", "TOP", "TOPRIGHT", "LEFT", "CENTER", "RIGHT", "BOTTOMLEFT", "BOTTOM", "BOTTOMRIGHT"];

export const SCRIPT_UI_ROOT = "__ScriptUIRoot";
/** The 0.8 × 0.6 box an absolute point is measured in, centred on the screen. */
export const SCRIPT_UI_43 = "__ScriptUI43";

export interface ScriptFrameTree {
  root: FdfFrame;
  /** frame handle → its FDF name in this tree (only frames that are drawn). */
  names: Map<number, string>;
  /** FDF name → the literal text the script set. Handed to the renderer as text OVERRIDES, so a
   *  string that happens to match a GlobalStrings key is not translated into another one. */
  texts: Record<string, string>;
  /** handle → the frame its TEXT lands in, where that is not the frame itself (a text button's
   *  label child); the in-place text patch asks this before `names`. */
  textNames: Map<number, string>;
  /** Frames a script gave a MODEL (`BlzFrameSetModel`), and the file it named. */
  sprites: Array<{ name: string; model: string }>;
  /** handle → the picture that fills a SIMPLESTATUSBAR, and the frame whose value says how far. */
  bars: Map<number, { fill: string; frame: FrameObj }>;
  /** The script's own TEXT frames, as against a label the game's button sizes. */
  textFrames: string[];
  /** (owner, tooltip) FDF names: the tooltip is drawn only while its owner is hovered. `grow` is
   *  which way it makes room for a line more — away from the edge it is anchored by. */
  tooltips: Array<{ owner: string; tip: string; grow: "down" | "up" | "middle" }>;
  /** Frames the drawing must listen on: a button (clickable) or one a trigger watches. */
  listen: Array<{ name: string; handle: number; events: number[]; button: boolean }>;
  /** FDF name → CSS opacity, for the frames a script faded (BlzFrameSetAlpha). */
  alpha: Record<string, number>;
  /** FDF name → CSS z-index, for the frames a script gave a LEVEL (BlzFrameSetLevel). */
  levels: Record<string, number>;
  /** Controls the script disabled. */
  disabled: string[];
  /** The FDF name of the box the 4:3-bound frames are drawn inside, which clips them. */
  clipped: string;
  /** The game's own frames the map's are laid out from: when one moves, the tree is stale. */
  stock: string[];
  /** The frames pinned to one of the console's buttons. They belong over it, so the drawing takes
   *  them out of the overlay's own layer, which is under our HUD. */
  overConsole: string[];
}

/** Game frames a map may hang its own on to let them leave the 4:3 area (see the header). */
const FREEING_PARENTS = new Set(["ConsoleUIBackdrop", "Leaderboard", "Multiboard", "OriginFrame17_0"]);

/**
 * The game's frames that ARE the 4:3 box: `ORIGIN_FRAME_GAME_UI` and `ORIGIN_FRAME_SIMPLE_UI_PARENT`
 * (origin types 0 and 18), and the root of `ConsoleUI.fdf` by its name. A frame pinned to one is
 * pinned to the box. W3Champions' Risk Europe hangs its eight option buttons off the first one's
 * TOPLEFT, and writes `SetPoint CENTER, "ConsoleUI", CENTER, 0, .15` in its own FrameDef for its
 * messages; with the anchor thrown away all of them were drawn in one corner, or on one line.
 */
const SCREEN_FRAMES = new Set(["OriginFrame0_0", "OriginFrame18_0", "ConsoleUI"]);

/**
 * `ORIGIN_FRAME_WORLD_FRAME` (origin type 17): the game world's own frame, which is the WHOLE
 * screen and not the 4:3 box ("From Reforged onwards the World Frame covers the full screen on
 * default", Tasyen, "UI: OriginFrames", hiveworkshop 316034). A frame pinned to it is pinned to the
 * window's edges. Kobold Kingdom centres its 16:9 title picture on it, and hangs its party panel
 * in its top-left corner; with the anchor thrown away the picture's corner sat mid-screen.
 */
const WORLD_FRAME = "OriginFrame17_0";

/** Where one of the game's own frames is on screen, in frame units, or null while it is down. */
export type StockRect = (name: string) => FrameBox | null;

const str = (s: string): Arg => ({ s, n: null, str: true });
const word = (s: string): Arg => ({ s, n: null, str: false });
const num = (n: number): Arg => ({ s: String(n), n, str: false });

const withoutKeys = (f: FdfFrame, keys: string[]): FdfProp[] => f.props.filter((p) => !keys.includes(p.key));
const setProp = (f: FdfFrame, key: string, args: Arg[]): void => {
  f.props = withoutKeys(f, [key]);
  f.props.push({ key, args });
};
const scaleArg = (a: Arg, s: number): Arg => (a.n === null ? a : num(a.n * s));

/** Scale every size-like number a stamped node carries: its box, its font, its anchors'
 *  offsets and its backdrop's border. */
function scaleNode(f: FdfFrame, s: number): void {
  if (s === 1) return;
  f.props = f.props.map((p) => {
    switch (p.key) {
      case "Width":
      case "Height":
      case "BackdropCornerSize":
      case "BackdropBackgroundInsets":
      case "BackdropBackgroundSize":
        return { key: p.key, args: p.args.map((a) => scaleArg(a, s)) };
      case "FrameFont":
      case "Font":
        return { key: p.key, args: p.args.map((a, i) => (i === 1 ? scaleArg(a, s) : a)) };
      case "SetPoint": {
        // (myPoint, "rel", relPoint, dx, dy): the two numbers at the end are the offsets.
        const args = p.args.slice();
        for (let i = args.length - 2; i < args.length; i++) if (i >= 0) args[i] = scaleArg(args[i], s);
        return { key: p.key, args };
      }
      default:
        return p;
    }
  });
}

/** The frame types whose text is a label child's (`ButtonText`) — ui/fdf/render.ts's buttons. */
const TEXT_BUTTONS = new Set(["GLUETEXTBUTTON", "TEXTBUTTON", "GLUEBUTTON", "BUTTON"]);

export function buildScriptFrameTree(model: FrameModel, lib: FdfLibrary, stockRect?: StockRect): ScriptFrameTree {
  const out: ScriptFrameTree = {
    root: { type: "FRAME", name: SCRIPT_UI_ROOT, inherits: null, withChildren: false, props: [], children: [] },
    names: new Map(), texts: {}, textNames: new Map(), textFrames: [], bars: new Map(), sprites: [], tooltips: [], listen: [], alpha: {}, levels: {}, disabled: [], clipped: SCRIPT_UI_43, stock: [], overConsole: [],
  };
  out.root.children.push({
    type: "FRAME", name: SCRIPT_UI_43, inherits: null, withChildren: false,
    props: [
      { key: "Width", args: [num(0.8)] },
      { key: "Height", args: [num(0.6)] },
      { key: "SetPoint", args: [word("CENTER"), str(SCRIPT_UI_ROOT), word("CENTER"), num(0), num(0)] },
    ],
    children: [],
  });

  const frames = model.frames;
  const childrenOf = new Map<number, FrameObj[]>();
  for (const f of frames.values()) {
    const list = childrenOf.get(f.parent);
    if (list) list.push(f);
    else childrenOf.set(f.parent, [f]);
  }
  const shown = (f: FrameObj, depth = 0): boolean => {
    for (let x: FrameObj | undefined = f, n = 0; x && n < 64; x = frames.get(x.parent), n++) {
      // A TOOLTIP's own visibility is the engine's — it shows the frame on hover whatever the
      // script last said, and W3Champions' loot table hides each one right after handing it over.
      // Showing a SIMPLE frame also shows the ordinary frames hung in it, which is why that same
      // script has to hide the box inside as well.
      const over = frames.get(x.parent);
      const engines = x.tooltipOf || (over?.tooltipOf && /^SIMPLE/.test(over.type) && !/^SIMPLE/.test(x.type));
      if (!x.visible && !engines) return false;
      // A frame hung on the multiboard comes and goes with it: hidden while no board is up, and
      // while the player has it folded to its title bar.
      if (x.origin && stockRect && isMultiboardPiece(x.name) && !stockRect(x.name)) return false;
      // A TOOLTIP is up only while its owner is hovered, so one whose owner is not drawn is never
      // up. Direct Strike parks eight option tips on the game UI and hides their buttons until
      // its options panel opens; drawn on their own, all eight sat on top of each other.
      if (x.tooltipOf && depth < 8) {
        const owner = frames.get(x.tooltipOf);
        if (owner && !shown(owner, depth + 1)) return false;
      }
    }
    return true;
  };
  const scaleOf = (f: FrameObj): number => {
    let s = 1;
    for (let x: FrameObj | undefined = f, n = 0; x && n < 64; x = frames.get(x.parent), n++) s *= x.scale || 1;
    return s;
  };

  // Names first, for every frame that will be drawn: an anchor may point at a frame built later.
  const nameOf = (f: FrameObj): string => (f.instance ? `${f.name}__${f.instance}` : `__f${f.handleId}`);
  for (const f of frames.values()) {
    if (f.origin || model.marks.has(f) || !shown(f)) continue;
    out.names.set(f.handleId, nameOf(f));
    if (f.type === "TEXT") out.textFrames.push(nameOf(f));
  }
  // …and the console BUTTONS a drawn frame is pinned to. W3Champions lays a creep's possible drops
  // over the command card, one icon `BlzFrameSetAllPoints`-ed to each of its twelve buttons: with
  // nowhere to stand they were all drawn in the corner of the screen. Only the ones in use are
  // looked up, because where a button is has to be measured (ui/hud.ts `consolePiece`). A piece of
  // the top bar is looked up the same way (ui/consoleUi.ts `pieceBox`): Risk Europe writes its
  // version beside the supply.
  const buttons = new Map<number, FrameObj>();
  for (const f of frames.values()) {
    if (f.origin || !f.points.length || !out.names.has(f.handleId)) continue;
    // …and what hangs on the MINIMAP belongs over it (Risk Europe's own ally-colour button).
    let over = isMinimapFrame(frames.get(f.parent));
    for (const p of f.points) {
      const rel = p.relative ? frames.get(p.relative) : undefined;
      if (!rel?.origin) continue;
      if (isTopBarPiece(rel.name)) buttons.set(rel.handleId, rel);
      // The MINIMAP too: Kobold Kingdom frames it with two pictures of its own, black behind it at
      // level 0 ("make it below the minimap") and a gold rim at level 2 ("make it above").
      if (isMinimapFrame(rel)) {
        buttons.set(rel.handleId, rel);
        if (Number(f.extra?.level ?? 0) > 0) over = true;
      }
      if (!isConsoleButton(rel.name)) continue;
      buttons.set(rel.handleId, rel);
      over = true;
    }
    if (over) out.overConsole.push(out.names.get(f.handleId)!);
  }
  out.stock = [...model.boardPieces, ...buttons.values()].map((f) => f.name);
  // A piece of the game's the map's frames are pinned to stands in the tree as an empty box where
  // the real one is drawn (ui/multiboard.ts), so an anchor on it is an anchor like any other.
  for (const f of [...model.boardPieces, ...buttons.values()]) {
    const at = stockRect?.(f.name);
    if (!at) continue;
    const name = `__stock${f.handleId}`;
    out.names.set(f.handleId, name);
    out.root.children.push({
      type: "FRAME", name, inherits: null, withChildren: false, children: [],
      props: [
        { key: "Width", args: [num(at.right - at.left)] },
        { key: "Height", args: [num(at.top - at.bottom)] },
        { key: "SetPoint", args: [word("TOPLEFT"), str(SCRIPT_UI_43), word("BOTTOMLEFT"), num(at.left), num(at.top)] },
      ],
    });
  }

  /** The name an anchor on frame `h` is written with, or nothing if it has no place in the tree. */
  const anchorName = (h: number): string | undefined => {
    const f = frames.get(h);
    if (f?.origin && SCREEN_FRAMES.has(f.name)) return SCRIPT_UI_43;
    if (f?.origin && f.name === WORLD_FRAME) return SCRIPT_UI_ROOT;
    return out.names.get(h) ?? placeOfHidden(h);
  };
  /**
   * A HIDDEN frame still has a place, and what is pinned to it stands there. The usual pair is a
   * button in two states: Kobold Kingdom sizes and places the greyed anvil of its shop, lays the
   * lit one over it with `BlzFrameSetAllPoints` and nothing else, and shows one or the other. With
   * the hidden half gone from the tree, the lit anvil had neither place nor size and filled the
   * whole shop. So such a frame is in the tree as an empty box, of its own size at its own
   * anchors — which may themselves be on hidden frames. One the script never placed is nowhere,
   * and an anchor on it is dropped as before.
   */
  const ghosts = new Map<number, string>();
  const placeOfHidden = (h: number): string | undefined => {
    const known = ghosts.get(h);
    if (known) return known;
    const f = frames.get(h);
    if (!f || f.origin || !f.points.length || model.marks.has(f)) return undefined;
    const name = `__hidden${h}`;
    ghosts.set(h, name); // before its anchors: two hidden frames may name each other
    const s = scaleOf(f);
    const node: FdfFrame = { type: "FRAME", name, inherits: null, withChildren: false, props: [], children: [] };
    const file = f.template || f.inherits;
    const base = file ? lib.resolveRoot(file) : undefined;
    for (const [key, v] of [["Width", f.width], ["Height", f.height]] as const) {
      const w = f.sized ? v : base && firstProp(base, key)?.args[0]?.n;
      if (w) setProp(node, key, [num(w * s)]);
    }
    for (const p of f.points) {
      const mine = POINTS[p.point] ?? "TOPLEFT";
      const rel = p.relative === 0 ? SCRIPT_UI_43 : anchorName(p.relative);
      if (!rel) continue;
      const at = p.relative === 0 ? "BOTTOMLEFT" : POINTS[p.relativePoint] ?? mine;
      const k = p.relative === 0 ? 1 : s;
      node.props.push({ key: "SetPoint", args: [word(mine), str(rel), word(at), num(p.x * k), num(p.y * k)] });
    }
    out.root.children.push(node);
    return name;
  };

  /** Lay the script's own changes over a node (a stamped one, or one made by type). */
  const apply = (node: FdfFrame, f: FrameObj, byType: boolean): void => {
    const s = scaleOf(f);
    if (!byType) scaleNode(node, s);
    if (f.sized) {
      // A TEXT's dimension set to 0 is not a box nothing fits in: it is "as big as the words",
      // the engine's auto-size (compat/frames.ts `sizeOf` has the source). Every text Castle
      // Fight gives a column width carries a height of 0, and its names were all clipped away.
      const text = node.type === "TEXT";
      for (const [key, v] of [["Width", f.width], ["Height", f.height]] as const) {
        if (text && !(v > 0)) node.props = withoutKeys(node, [key]);
        else setProp(node, key, [num(v * s)]);
      }
    }
    if (f.cleared) node.props = withoutKeys(node, ["SetPoint", "SetAllPoints", "Anchor"]);
    for (const p of f.points) {
      const mine = POINTS[p.point] ?? "TOPLEFT";
      node.props = node.props.filter((q) => !(q.key === "SetPoint" && q.args[0]?.s === mine));
      if (p.relative === 0) {
        // Absolute: from the bottom-left of the centred 4:3 box, unscaled (see the header).
        node.props.push({ key: "SetPoint", args: [word(mine), str(SCRIPT_UI_43), word("BOTTOMLEFT"), num(p.x), num(p.y)] });
        continue;
      }
      const rel = anchorName(p.relative);
      if (!rel) continue; // anchored to one of the game's own, or to a frame that is nowhere itself
      node.props.push({ key: "SetPoint", args: [word(mine), str(rel), word(POINTS[p.relativePoint] ?? mine), num(p.x * s), num(p.y * s)] });
    }
    // A text BUTTON's text is its label's: `BlzFrameSetText(button, "Menu")` writes the child its
    // `ButtonText` names (`ScriptDialogButtonText` under `ScriptDialogButton`), which is the
    // frame the drawing puts letters in. Keyed on the button itself, Direct Strike's "Menu",
    // "Move Army Back" and every race button were drawn as empty boxes.
    const label = TEXT_BUTTONS.has(node.type) ? node.props.find((q) => q.key === "ButtonText")?.args[0]?.s : undefined;
    if (label) out.textNames.set(f.handleId, label);
    if (f.textSet) out.texts[label || node.name] = f.text;
    // A SIMPLE frame's picture is a `Texture` child, and its image is that block's `File`.
    if (f.textureSet && node.type === "TEXTURE") setProp(node, "File", [str(f.texture.replace(/\//g, "\\"))]);
    if (f.textureSet && node.type === "BACKDROP") {
      setProp(node, "BackdropBackground", [str(f.texture.replace(/\//g, "\\"))]);
      // A script's texture is a PATH, never a skin key, and a typed backdrop has no border:
      // one picture stretched over the box.
      if (byType) setProp(node, "BackdropBlendAll", []);
    }
    if (node.type === "SIMPLESTATUSBAR") fillBar(node, f);
    if (byType && node.type === "TEXT" && !node.props.some((p) => p.key === "FrameFont")) {
      node.props.push({ key: "FrameFont", args: [str("MasterFont"), num(DEFAULT_TEXT_HEIGHT * s), str("")] });
    }
    if (f.alpha < 255) out.alpha[node.name] = Math.max(0, f.alpha) / 255;
    // BlzFrameSetLevel: a higher level draws over a lower one whatever the order the frames were
    // made in. Gaias Retaliation makes its health bar's FILL (level 1) after the bar's TEXT
    // (level 3), so in creation order the fill covered "657 / 657".
    const level = Number(f.extra?.level ?? 0);
    if (level) out.levels[node.name] = level;
    // BlzFrameSetTextAlignment(frame, vert, horz). The common idiom passes the two the other way
    // round — `TEXT_JUSTIFY_CENTER, TEXT_JUSTIFY_MIDDLE` (Gaias Retaliation, and most published
    // UI code) — and draws centred text, so each value is read for its OWN axis: TOP/MIDDLE/
    // BOTTOM (0–2) are vertical, LEFT/CENTER/RIGHT (3–5) horizontal, the right slot first. Ours:
    // which slot wins when both name the same axis is not documented anywhere.
    const av = f.extra?.alignVert, ah = f.extra?.alignHorz;
    if (typeof av === "number" || typeof ah === "number") {
      const slots = [ah, av].filter((v): v is number => typeof v === "number");
      const h = slots.find((v) => v >= 3 && v <= 5);
      const v = [av, ah].find((x): x is number => typeof x === "number" && x >= 0 && x <= 2);
      if (h !== undefined) setProp(node, "FontJustificationH", [word(["JUSTIFYLEFT", "JUSTIFYCENTER", "JUSTIFYRIGHT"][h - 3])]);
      if (v !== undefined) setProp(node, "FontJustificationV", [word(["JUSTIFYTOP", "JUSTIFYMIDDLE", "JUSTIFYBOTTOM"][v])]);
    }
    if (!f.enabled) out.disabled.push(node.name);
    if (f.tooltip && out.names.has(f.tooltip)) {
      const pts = frames.get(f.tooltip)?.points.map((p) => p.point) ?? [];
      // FRAMEPOINT_*: 0–2 the top edge, 3–5 the middle, 6–8 the bottom.
      const grow = pts.some((p) => p <= 2) || !pts.length ? "down" : pts.some((p) => p >= 6) ? "up" : "middle";
      out.tooltips.push({ owner: node.name, tip: out.names.get(f.tooltip)!, grow });
    }
    if (node.type === "SPRITE" && typeof f.extra?.model === "string" && f.extra.model) out.sprites.push({ name: node.name, model: f.extra.model });
    const events = model.events.get(f.handleId);
    const button = /BUTTON$/.test(node.type);
    if (button || events?.size || f.tooltip) out.listen.push({ name: node.name, handle: f.handleId, events: [...(events ?? [])], button });
  };

  /**
   * A SIMPLESTATUSBAR shows its `BarTexture` from the left as far as its value goes, and
   * `BlzFrameSetTexture` changes that picture ("UI: Creating a Bar", hiveworkshop 316254). It is
   * CUT there and not squeezed, over the file's BACKGROUND layer and under everything else: both read
   * off Kobold Kingdom's bars in the real client, whose fill and background are one pipe in two
   * colours with the joints in line. The whole picture stands in the tree; the drawing cuts it.
   */
  const fillBar = (node: FdfFrame, f: FrameObj): void => {
    const file = f.textureSet ? f.texture.replace(/\//g, "\\") : firstProp(node, "BarTexture")?.args[0]?.s;
    if (!file) return;
    const fill = `${node.name}.fill`;
    let at = 0;
    // (a stamped layer's name carries its instance: `cloneNamespaced`)
    // (A stamped layer's name carries its instance: `cloneNamespaced`.)
    node.children.forEach((c, i) => { if (c.type === "LAYER" && /^BACKGROUND(__|$)/.test(c.name)) at = i + 1; });
    node.children.splice(at, 0, {
      type: "TEXTURE", name: fill, inherits: null, withChildren: false, children: [],
      props: [{ key: "File", args: [str(file)] }, { key: "SetAllPoints", args: [] }],
    });
    out.bars.set(f.handleId, { fill, frame: f });
  };

  /** The script's own children of `f` (not a stamped instance's inner frames). */
  const scriptChildren = (f: FrameObj): FrameObj[] =>
    (childrenOf.get(f.handleId) ?? []).filter((c) => !c.origin && (c.instance === 0 || c.instance === c.handleId) && out.names.has(c.handleId));

  // A frame pinned to the WORLD frame belongs to the window's edges, so it cannot be held to the
  // 4:3 box by a parent that is. Kobold Kingdom's title picture (a SIMPLE frame, "unrestricted")
  // and its party panel both hang on a panel of the game UI, and were cut off at the box's sides
  // or lost outside it. They are drawn UNDER the box: the picture is the backdrop of the buttons
  // beside it (level 0, SimpleFrames lie below the Frame group).
  const onWorld = (f: FrameObj): boolean =>
    f.points.some((p) => p.relative !== 0 && frames.get(p.relative)?.origin && frames.get(p.relative)!.name === WORLD_FRAME);
  const underBox: FdfFrame[] = [];
  let boxed = false; // the chain being built ends in the 4:3 box
  const addChild = (node: FdfFrame, child: FrameObj): void => {
    const built = build(child);
    if (built) (boxed && onWorld(child) ? underBox : node.children).push(built);
  };

  const build = (f: FrameObj): FdfFrame | null => {
    let node: FdfFrame;
    if (f.instance === f.handleId && f.template) {
      const tmpl = lib.resolveRoot(f.template);
      if (tmpl) {
        node = cloneNamespaced(tmpl, `__${f.handleId}`);
        // The inner frames: each named one is a frame of the model, found by the name it was
        // stamped under, and takes the script's changes; a hidden one leaves the tree.
        const inner = new Map<string, FrameObj>();
        for (const c of frames.values()) if (c.instance === f.handleId && c !== f) inner.set(`${c.name}__${f.handleId}`, c);
        const visit = (n: FdfFrame): void => {
          n.children = n.children.filter((child) => {
            const obj = child.name ? inner.get(child.name) : undefined;
            if (obj && !out.names.has(obj.handleId)) return false;
            if (obj) {
              apply(child, obj, false);
              for (const sc of scriptChildren(obj)) addChild(child, sc);
            } else {
              scaleNode(child, scaleOf(f));
            }
            visit(child);
            return true;
          });
        };
        visit(node);
      } else {
        node = { type: "FRAME", name: "", inherits: null, withChildren: false, props: [], children: [] };
      }
      node.name = out.names.get(f.handleId)!;
      apply(node, f, false);
    } else {
      const base = f.inherits ? lib.resolveRoot(f.inherits) : undefined;
      node = {
        type: f.type || base?.type || "FRAME", name: out.names.get(f.handleId)!, inherits: null, withChildren: false,
        props: base ? base.props.map((p) => ({ key: p.key, args: p.args.slice() })) : [], children: [],
      };
      if (base) scaleNode(node, scaleOf(f));
      apply(node, f, !base);
      // A frame nobody sized or placed has no area in the game, where the solver here would let it
      // fill its parent. Tasyen's HeroSelector (Mini Dota) parks the glow of the picked hero under
      // a bare BUTTON at level 9: filling the panel, it took every click on it. (A TEXT is its
      // button's caption or is sized by its words, so it is the layout's.)
      if (node.type !== "TEXT" && !f.sized && !f.points.length
        && !node.props.some((q) => q.key === "Width" || q.key === "Height" || q.key === "SetPoint" || q.key === "SetAllPoints" || q.key === "Anchor")) {
        // …except a SIMPLEFRAME hung on the game's own UI, which is a layer the size of it:
        // W3Champions pins its loot tooltips to the BOTTOMRIGHT of one, 0.168 up, and they stand
        // above the command card. (Read off that layout; no source states the rule.)
        const layer = node.type === "SIMPLEFRAME" && (!f.parent || !!frames.get(f.parent)?.origin);
        if (layer) {
          setProp(node, "SetPoint", [word("CENTER"), str(SCRIPT_UI_43), word("CENTER"), num(0), num(0)]);
        }
        setProp(node, "Width", [num(layer ? 0.8 : 0)]);
        setProp(node, "Height", [num(layer ? 0.6 : 0)]);
      }
    }
    for (const c of scriptChildren(f)) addChild(node, c);
    return node;
  };

  // The top of every chain the script built: a frame hung on the game's own UI (an origin
  // frame, or nothing at all).
  for (const f of frames.values()) {
    if (f.origin || !out.names.has(f.handleId)) continue;
    if (f.instance !== 0 && f.instance !== f.handleId) continue; // drawn inside its instance
    const parent = frames.get(f.parent);
    if (parent && !parent.origin) continue; // drawn under its parent
    const hung = !!parent && (FREEING_PARENTS.has(parent.name) || isMultiboardPiece(parent.name));
    const simple = /^SIMPLE/.test((f.template && lib.resolveRoot(f.template)?.type) || f.type);
    const free = simple || hung;
    boxed = !free;
    const built = build(f);
    if (!built) continue;
    if (boxed && onWorld(f)) {
      underBox.push(built);
      continue;
    }
    // Free frames hang off the screen root; everything else is drawn inside the 4:3 box, which
    // clips it — the child's anchors name the box by name either way, so nothing moves.
    (free ? out.root : out.root.children[0]).children.push(built);
  }
  out.root.children.unshift(...underBox);
  dropDanglingPoints(out.root);
  centreStrings(out.root);
  return out;
}

/**
 * A `String` laid over a whole bar — no size, no anchor, no justification — is written in the
 * middle of it. That is how every bar a map draws for itself puts its words ("Fight Bonus: 0 / 175"
 * on Risk Europe's), and not one of those files says so, so it is the engine's default. Ours is
 * the left edge, which the game's own panels are laid out against (ui/fdf/layout.ts).
 */
function centreStrings(n: FdfFrame): void {
  if (n.type === "STRING" && !n.props.some((p) => p.key === "FontJustificationH" || p.key === "SetPoint" || p.key === "Anchor")) {
    setProp(n, "FontJustificationH", [word("JUSTIFYCENTER")]);
  }
  for (const c of n.children) centreStrings(c);
}

/**
 * Take out every `SetPoint` whose relative frame is not in the tree. A template a script
 * inherits names the frames of the panel it was written for, and outside that panel the frame
 * does not exist and the point is never set. The common vertical slider is
 * `BlzCreateFrameByType("SLIDER", …, "QuestMainListScrollBar", 0)`, sized and given ONE point
 * (Direct Strike's camera sliders), and the template pins its TOPRIGHT to "QuestMainContainer"
 * (QuestDialog.fdf). The solver reads a name it cannot find as the PARENT, so that one corner
 * went to the top of the 4:3 box and stretched an invisible slider over most of the screen,
 * swallowing every click on the world. In the game the slider is the size the script gave it.
 */
function dropDanglingPoints(root: FdfFrame): void {
  const names = new Set<string>();
  const collect = (n: FdfFrame): void => {
    if (n.name) names.add(n.name);
    if (n.props.some((p) => p.key === "SetPoint" && p.args[1]?.str && SCREEN_FRAMES.has(p.args[1].s ?? ""))) {
      n.props = n.props.map((p) => (p.key === "SetPoint" && p.args[1]?.str && SCREEN_FRAMES.has(p.args[1].s ?? "")
        ? { key: p.key, args: p.args.map((a, i) => (i === 1 ? str(SCRIPT_UI_43) : a)) } : p));
    }
    for (const c of n.children) collect(c);
  };
  collect(root);
  const strip = (n: FdfFrame): void => {
    if (n.props.some((p) => p.key === "SetPoint" && p.args[1]?.str && !names.has(p.args[1].s ?? ""))) {
      n.props = n.props.filter((p) => !(p.key === "SetPoint" && p.args[1]?.str && !names.has(p.args[1].s ?? "")));
    }
    for (const c of n.children) strip(c);
  };
  strip(root);
}
