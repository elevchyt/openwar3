import type { FdfFrame } from "./parser";
import { allProps, firstProp, hasFlag, numProp } from "./library";

// FDF layout solver — turns SetPoint/SetAllPoints/Anchor + Width/Height into world
// rectangles. WC3 glue screens are authored in a fixed coordinate space: the screen
// is 0.8 wide × 0.6 tall (4:3), origin BOTTOM-LEFT, +y UP (verified against the
// real game data — every offset in MainMenu.fdf reads that way, e.g. the top button is
// -0.110625 *below* the frame's top-right). SetPoint offsets are +x right / +y up.

export const UI_WIDTH = 0.8;
export const UI_HEIGHT = 0.6;

/** A frame plus its solved world rect (x,y = bottom-left corner). */
export interface LaidOutFrame {
  frame: FdfFrame;
  parent: LaidOutFrame | null;
  x: number;
  y: number;
  w: number;
  h: number;
  children: LaidOutFrame[];
  placed: boolean;
  /** This frame's WIDTH is not the file's: either measured from its own string or inherited
   *  from its parent, both of which stand in for a shrink-wrap — see `autoJustifyH`. */
  fabricatedWidth?: boolean;
  /** This frame's HEIGHT is the engine's one-line shrink-wrap — the font's own size, with no
   *  room for the leading the renderer draws with (see `textBoxHeight`). Such a frame lets its
   *  glyphs overhang instead of clipping them. */
  shrinkWrapped?: boolean;
  /**
   * The horizontal justification a shrink-wrapped TEXT frame effectively has.
   *
   * In WC3 a TEXT frame AUTO-SIZES to its string, so a caption anchored `SetPoint TOP, …,
   * TOP` is centred *by construction* and its FontJustificationH never enters into it —
   * which is why the shipped files cheerfully leave those captions JUSTIFYLEFT (every
   * EscMenu panel title inherits `EscMenuTitleTextTemplate`, and that template is
   * JUSTIFYLEFT). We can't shrink-wrap — the text is measured by the browser after layout —
   * so we hand such a frame its parent's width instead, and then JUSTIFYLEFT is suddenly
   * load-bearing and dumps "Game Menu" against the panel's left edge.
   *
   * The anchor is what actually decides it: a box that hugs its content and hangs off its own
   * TOP point is centred on that point, off its TOPLEFT is left of it, off its TOPRIGHT is
   * right of it. So when the width is ours rather than the file's, the anchor's horizontal
   * fraction gives the justification, and this carries that to the renderer.
   */
  autoJustifyH?: "JUSTIFYLEFT" | "JUSTIFYCENTER" | "JUSTIFYRIGHT";
}

const FRAME_POINTS = new Set([
  "TOPLEFT", "TOP", "TOPRIGHT", "LEFT", "CENTER", "RIGHT", "BOTTOMLEFT", "BOTTOM", "BOTTOMRIGHT",
]);

// Fractional position of a named point inside a rect (0..1 from left / from bottom).
function fx(point: string): number {
  if (point === "LEFT" || point === "TOPLEFT" || point === "BOTTOMLEFT") return 0;
  if (point === "RIGHT" || point === "TOPRIGHT" || point === "BOTTOMRIGHT") return 1;
  return 0.5;
}
function fy(point: string): number {
  if (point === "BOTTOM" || point === "BOTTOMLEFT" || point === "BOTTOMRIGHT") return 0;
  if (point === "TOP" || point === "TOPLEFT" || point === "TOPRIGHT") return 1;
  return 0.5;
}

interface PointSpec {
  myPoint: string;
  relName: string | null; // named relative frame, or null → parent
  relPoint: string;
  dx: number;
  dy: number;
}

/** Read the SetPoint/Anchor/SetAllPoints statements off a frame. */
function readPoints(frame: FdfFrame): { setAllPoints: boolean; points: PointSpec[] } {
  const points: PointSpec[] = [];
  const setAllPoints = hasFlag(frame, "SetAllPoints");

  for (const pr of allProps(frame, "SetPoint")) {
    const a = pr.args;
    // Forms: (myPoint, "relFrame", relPoint, dx, dy) or (myPoint, "relFrame", relPoint).
    if (!a.length || !FRAME_POINTS.has(a[0].s)) continue;
    const myPoint = a[0].s;
    let idx = 1;
    let relName: string | null = null;
    if (a[idx]?.str) { relName = a[idx].s; idx++; }
    const relPoint = a[idx] && FRAME_POINTS.has(a[idx].s) ? a[idx++].s : myPoint;
    const dx = a[idx]?.n ?? 0; const dy = a[idx + 1]?.n ?? 0;
    points.push({ myPoint, relName, relPoint, dx, dy });
  }
  // Anchor <point>, dx, dy — used by Texture/String; anchor my point to the parent's.
  for (const pr of allProps(frame, "Anchor")) {
    const a = pr.args;
    if (!a.length || !FRAME_POINTS.has(a[0].s)) continue;
    points.push({ myPoint: a[0].s, relName: null, relPoint: a[0].s, dx: a[1]?.n ?? 0, dy: a[2]?.n ?? 0 });
  }
  return { setAllPoints, points };
}

/**
 * How tall the engine makes an auto-sized TEXT frame of `lines` lines, in world units.
 *
 * **One line is exactly the font's own size** — no leading. OptionsMenu.fdf proves it twice
 * over, and the proof is worth keeping because it is what an eight-row ladder drifts on.
 * That screen runs two parallel chains down the Video panel: the labels, each anchored
 * TOPLEFT to the one above's BOTTOMLEFT, and the pulldown bases, each anchored to the base
 * above. For the two to stay level, one row of label + gap must equal one row of base + gap:
 *
 *   Resolution → Model Detail   label −0.042 + h   ==   base 0.053 + 0.002    ⇒ h = 0.013
 *   Model Detail → Anim Quality label −0.02625 + h ==   base 0.053 − 0.01375  ⇒ h = 0.013
 *
 * and 0.013 is exactly `StandardInfoTextTemplate`'s `FrameFont` size. Two different base
 * offsets, one answer: the engine gives a one-line TEXT frame its font size and nothing more.
 * Carrying the renderer's 1.2 line box here instead put 20% of a line under every label, and
 * eight rows down the Video panel the pulldowns sat 24 px above the labels they belong to.
 *
 * MULTI-line frames keep the 1.2, because there a line box is what stacks: the renderer draws
 * them at `line-height: 1.2` and the frame has to hold all of them. Only the single-line case
 * is the engine's shrink-wrap, and only it lets its glyphs overhang (ui/fdf/render.ts).
 */
const LINE_LEADING = 1.2;
export function textBoxHeight(frame: FdfFrame, lines: number): number {
  return textLinesHeight(fontSizeOf(frame) ?? 0.013, lines);
}
/** The same for a bare font size (a frame a map's script made: compat/frames.ts). */
export const textLinesHeight = (size: number, lines: number): number => (lines <= 1 ? size : lines * size * LINE_LEADING);

/** A text frame's declared type size. `Frame "TEXT"` spells it `FrameFont`; a `String` block
 *  spells it `Font` — same thing, and the resource bar's readouts are the latter. */
export function fontSizeOf(frame: FdfFrame): number | undefined {
  return firstProp(frame, "FrameFont")?.args[1]?.n ?? firstProp(frame, "Font")?.args[1]?.n ?? undefined;
}

/** Frames that hold TEXT and are auto-sized to it by the engine. */
export function isTextFrame(frame: FdfFrame): boolean {
  return frame.type === "TEXT" || frame.type === "STRING";
}

/** Build the LaidOutFrame tree (unsolved), reading explicit Width/Height. */
function buildTree(frame: FdfFrame, parent: LaidOutFrame | null): LaidOutFrame {
  const node: LaidOutFrame = {
    frame, parent,
    x: 0, y: 0,
    w: numProp(frame, "Width") ?? NaN,
    h: numProp(frame, "Height") ?? NaN,
    children: [],
    placed: false,
  };
  node.children = frame.children.map((c) => buildTree(c, node));
  return node;
}

/**
 * Solve a frame subtree into world rects. The root fills the given box (default the
 * whole 0.8×0.6 UI space). Positions resolve iteratively because a SetPoint may
 * reference a sibling that hasn't been placed yet (e.g. buttons chain BOTTOMRIGHT
 * off the button above). Returns a flat name→node index for handler binding.
 */
const BUTTON_TYPES = new Set(["GLUETEXTBUTTON", "GLUEBUTTON", "TEXTBUTTON", "BUTTON", "GLUECHECKBOX"]);

/** Widen each button widget (the button frame + its ornate BACKDROP parent) by
 *  `scale`, before the layout is solved. Text is unaffected — its size comes from
 *  FrameFont, not the frame width, so it just recentres in the wider button.
 *
 *  A SLIDER's KNOB is exempt. It is declared a `Frame "BUTTON"` like any other
 *  (`StandardThumbButtonTemplate`, 0.016 × 0.016) but it is not a button in the sense this
 *  is for — it is a round bead of art, `SinglePlayerSkirmish-ScrollBarKnob.blp`, and widening
 *  it does not fill a wider slot, it draws the bead as an ellipse. Its vertical twin already
 *  escapes for a different reason: a SCROLLBAR's knob is drawn from the frame's own declared
 *  size rather than the solved layout (ui/fdf/render.ts `scrollBarStyle`), which is why the
 *  map list's caret in the Custom Game screen has always been round. */
function scaleButtonWidths(root: LaidOutFrame, scale: number): void {
  const done = new Set<LaidOutFrame>();
  const widen = (n: LaidOutFrame): void => {
    if (done.has(n) || Number.isNaN(n.w)) return;
    n.w *= scale;
    done.add(n);
  };
  const knobs = new Set<string>();
  (function findKnobs(f: FdfFrame): void {
    const name = firstProp(f, "SliderThumbButtonFrame")?.args[0]?.s;
    if (name) knobs.add(name);
    f.children.forEach(findKnobs);
  })(root.frame);
  (function walk(n: LaidOutFrame): void {
    // A GLUEBUTTON is the glue's ICON button (`StandardIconicButtonTemplate`, a 0.031 square) —
    // it carries no caption to fill a chain slot with, and widened it stretches its picture (the
    // hotkey editor's door beside Options → Gameplay → "Hotkeys:", issue #156).
    if (BUTTON_TYPES.has(n.frame.type) && n.frame.type !== "GLUEBUTTON" && !(n.frame.name && knobs.has(n.frame.name))) {
      widen(n);
      if (n.parent && n.parent.frame.type === "BACKDROP") {
        // …but its SOCKET still widens, so the width the icon did not take goes to the caption
        // button it shares the socket with. The main menu's Single Player and Online each sit
        // beside one (`EditionButton`, `RealmButton`, chained TOPRIGHT → TOPLEFT), and without
        // this the pair stopped short of the socket's left end by the icon's missing share.
        if (done.has(n)) {
          for (const icon of n.parent.children) {
            if (icon.frame.type === "GLUEBUTTON" && !Number.isNaN(icon.w)) n.w += icon.w * (scale - 1);
          }
        }
        widen(n.parent);
      }
    }
    n.children.forEach(walk);
  })(root);
}

/**
 * The anchors the ENGINE supplies, not the file.
 *
 * A POPUPMENU's pulldown arrow (`PopupArrowFrame`) carries a size but no SetPoint: the
 * engine parks it against the widget's right edge, inset by `PopupButtonInset`. Without
 * that, an un-anchored frame falls back to its parent's top-left corner — which is where
 * every race / team / handicap arrow on the Custom Game screen ended up (issue #61).
 */
function applyWidgetDefaults(root: FdfFrame): void {
  (function walk(f: FdfFrame): void {
    const arrowName = firstProp(f, "PopupArrowFrame")?.args[0]?.s;
    const arrow = arrowName ? f.children.find((c) => c.name === arrowName) : undefined;
    if (arrow && !hasFlag(arrow, "SetPoint") && !hasFlag(arrow, "Anchor") && !hasFlag(arrow, "SetAllPoints")) {
      const inset = numProp(f, "PopupButtonInset") ?? 0.01;
      arrow.props.push({
        key: "SetPoint",
        args: [
          { s: "RIGHT", n: null, str: false },
          { s: f.name, n: null, str: true },
          { s: "RIGHT", n: null, str: false },
          { s: String(-inset), n: -inset, str: false },
          { s: "0", n: 0, str: false },
        ],
      });
    }
    f.children.forEach(walk);
  })(root);
}

/**
 * Measure a TEXT frame's string, in world units — the engine's auto-size, which the FDF
 * leans on far more heavily than a "nice to have" would suggest. `AllianceDialog.fdf` chains
 * its column headers off ONE ANOTHER's edges:
 *
 *     Frame "TEXT" "PlayersHeader" { SetPoint TOPLEFT, "AllianceDialog", TOPLEFT, …, Text "PLAYERS" }
 *     Frame "TEXT" "AllyHeader"    { SetPoint BOTTOMLEFT, "PlayersHeader", BOTTOMRIGHT, 0.196, 0 }
 *
 * so `PlayersHeader`'s width is the position of every column to its right. Fall back to the
 * parent's width there and "Ally" lands 0.576 off the dialog's left edge — off the screen.
 * Returns undefined when the frame isn't measurable (no text, or no measurer supplied), and
 * the parent-width fallback stands.
 */
export type MeasureText = (frame: FdfFrame) => number | undefined;

/** The HEIGHT half of the same auto-size: how many lines that frame's string takes once it is
 *  wrapped to `widthWorld`. Separate from `MeasureText` because it can only be asked once the
 *  width is settled — see the `lines` note below. */
export type MeasureTextLines = (frame: FdfFrame, widthWorld: number) => number | undefined;

export function layout(
  root: FdfFrame,
  box: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: UI_WIDTH, h: UI_HEIGHT },
  buttonWidthScale = 1,
  measure?: MeasureText,
  measureLines?: MeasureTextLines,
): { tree: LaidOutFrame; byName: Map<string, LaidOutFrame> } {
  applyWidgetDefaults(root);
  const tree = buildTree(root, null);
  // Root fills its box.
  tree.x = box.x; tree.y = box.y;
  if (Number.isNaN(tree.w)) tree.w = box.w;
  if (Number.isNaN(tree.h)) tree.h = box.h;
  tree.placed = true;

  if (buttonWidthScale !== 1) scaleButtonWidths(tree, buttonWidthScale);

  // Index every node by name for sibling lookups + handler binding.
  const byName = new Map<string, LaidOutFrame>();
  const all: LaidOutFrame[] = [];
  (function walk(n: LaidOutFrame) { all.push(n); if (n.frame.name) byName.set(n.frame.name, n); n.children.forEach(walk); })(tree);

  // A node's SetPoint relFrame is resolved against the whole screen by name; if the
  // name is absent, fall back to the node's parent.
  const relOf = (n: LaidOutFrame, name: string | null): LaidOutFrame | null =>
    (name && byName.get(name)) || n.parent;

  // Iterate to a fixpoint. Each pass places any node whose size is known and whose
  // referenced frames are already placed.
  for (let pass = 0; pass < all.length + 4; pass++) {
    let progressed = false;
    for (const n of all) {
      if (n.placed) continue;
      const { setAllPoints, points } = readPoints(n.frame);

      if (setAllPoints && n.parent?.placed) {
        n.x = n.parent.x; n.y = n.parent.y; n.w = n.parent.w; n.h = n.parent.h;
        n.placed = true; progressed = true; continue;
      }

      // TWO opposing SetPoints pin both edges, and in WC3 that WINS over a declared (or
      // inherited) Width/Height — the points are constraints, the size is a default. The
      // quest log is where this stops being theoretical: QuestListItemButton inherits
      // 0.18×0.06 from QuestButtonTemplate and then pins TOPLEFT to the icon and
      // BOTTOMRIGHT to its 0.033-tall row — honour the size and the button overhangs its
      // row by nearly its own height again, every caption anchored to its bottom landing
      // in the next row. An axis whose points DON'T oppose keeps the declared size
      // (placeByTwoPoints falls back per axis).
      if (points.length >= 2 && points.every((pt) => relOf(n, pt.relName)?.placed)) {
        const opposedX = new Set(points.map((pt) => fx(pt.myPoint))).size > 1;
        const opposedY = new Set(points.map((pt) => fy(pt.myPoint))).size > 1;
        if (opposedX || opposedY || Number.isNaN(n.w) || Number.isNaN(n.h)) {
          // A TEXT pinned across its WIDTH (TOPLEFT and TOPRIGHT) and given no Height is as tall
          // as its lines — the engine shrink-wraps TEXT in whichever axis the file leaves out,
          // exactly as for the single anchor below. Solved with no height it came out 0 tall,
          // and a text box clips: the Hive's stock `BoxedText` tooltip (Test of Balance's)
          // pins its title that way and drew an empty box.
          const wrapHeight = isTextFrame(n.frame) && Number.isNaN(n.h) && opposedX && !opposedY;
          placeByTwoPoints(n, points, relOf);
          if (wrapHeight) {
            const lines = measureLines?.(n.frame, n.w) ?? 1;
            n.h = textBoxHeight(n.frame, lines);
            n.shrinkWrapped = lines <= 1;
            placeByTwoPoints(n, points, relOf); // again, now that the height is the text's
          }
          progressed = true;
          continue;
        }
      }

      // Need a size before a single anchor can place us. Inherit parent's if unset.
      if (Number.isNaN(n.w) || Number.isNaN(n.h)) {
        // An ANCHORED TEXT frame with no Height is one LINE tall, not as tall as whatever
        // contains it — the engine auto-sizes TEXT to its string, so the FDF omits the size.
        // Inheriting the parent's height instead is invisible on a centred label (the box
        // grows symmetrically about the anchor) but wrong the moment anything anchors BELOW
        // one: LocalMultiplayerJoin chains title → label → editbox → list down a ladder of
        // BOTTOMLEFTs, and a full-height title pushed the list 1300px off a 625px screen.
        //
        // An UNANCHORED one is a different animal and must keep filling its parent. That is
        // the frame the ENGINE positions rather than the file: a button's label declares
        // neither size nor SetPoint (StandardButtonTextTemplate carries only a font and
        // JUSTIFYCENTER/JUSTIFYMIDDLE), and it is those justifications, applied across the
        // whole button, that centre the caption. Give it one line instead and every button
        // in the game wears its text jammed against the top edge.
        // An ANCHORED TEXT frame is auto-sized by the engine in whichever axis the file
        // leaves out, so measure its string and supply them. The guard is that it must be
        // ANCHORED: an unanchored TEXT frame is the one the ENGINE positions (a button's
        // caption, which declares neither size nor SetPoint) and must keep filling its
        // parent, or every button in the game wears a shrink-wrapped label jammed into its
        // top-left corner.
        if (isTextFrame(n.frame) && points.length) {
          const measured = measure?.(n.frame);
          // A measured box is a shrink-wrap we did ourselves, and it is NOT exact — the
          // measurer leaves a hair of slack so the last glyph's bearing is not clipped. So it
          // is a fabricated width like an inherited one, and its ANCHOR decides where the text
          // sits in it (see `autoJustifyH`); left-justifying inside it parks every centred
          // caption in the game a few pixels left of where the file put it.
          if (Number.isNaN(n.w) && measured !== undefined) { n.w = measured; n.fabricatedWidth = true; }
          if (Number.isNaN(n.h)) {
            // A frame that declares a Width but no Height WRAPS to it, and its height is
            // however many lines that takes. AllianceDialog's column headers are the case:
            // "Share Vision" over a 0.0375-wide box is two lines, and one line tall clips
            // the second — which is exactly how the game draws that header, stacked.
            //
            // Ask the real wrap where a measurer is supplied. The width ratio below is only a
            // LOWER BOUND — it scores a line break as zero width — so a paragraph with breaks
            // in it comes out short and the surplus lines are clipped (see
            // `measureTextFrameLines`). It stays as the fallback for a caller that hands us no
            // measurer at all.
            const lines = measureLines?.(n.frame, n.w)
              ?? (measured !== undefined && n.w > 0
                ? Math.max(1, Math.ceil(measured / n.w - 0.01)) // ε: a self-measured box is 1
                : 1);
            n.h = textBoxHeight(n.frame, lines);
            // A single-line box is the engine's shrink-wrap — exactly the font's size, with
            // no room in it for the leading the renderer draws with. Let it overhang rather
            // than clip (see textBoxHeight, and `shrinkWrapped` in ui/fdf/render.ts).
            n.shrinkWrapped = lines <= 1;
          }
        }
        if (n.parent?.placed) {
          if (Number.isNaN(n.w)) { n.w = n.parent.w; n.fabricatedWidth = true; }
          if (Number.isNaN(n.h)) n.h = n.parent.h;
        } else continue;
      }

      if (!points.length) {
        // No anchor and not SetAllPoints: sit at the parent's top-left.
        if (n.parent?.placed) {
          n.x = n.parent.x; n.y = n.parent.y + n.parent.h - n.h;
          n.placed = true; progressed = true;
        }
        continue;
      }

      const pt = points[0];
      const rel = relOf(n, pt.relName);
      if (!rel?.placed) continue;
      const lx = rel.x + fx(pt.relPoint) * rel.w + pt.dx;
      const ly = rel.y + fy(pt.relPoint) * rel.h + pt.dy;
      n.x = lx - fx(pt.myPoint) * n.w;
      n.y = ly - fy(pt.myPoint) * n.h;
      // A TEXT frame whose width we invented — measured or inherited — is standing in for one
      // the engine would have shrink-wrapped; the anchor, not the file's justification, is
      // what centres it.
      if (n.fabricatedWidth && isTextFrame(n.frame)) {
        const f = fx(pt.myPoint);
        n.autoJustifyH = f === 0 ? "JUSTIFYLEFT" : f === 1 ? "JUSTIFYRIGHT" : "JUSTIFYCENTER";
      }
      n.placed = true; progressed = true;
    }
    if (!progressed) break;
  }

  // Anything still unplaced (dangling reference): pin to its parent's top-left so it
  // still renders rather than vanishing.
  for (const n of all) {
    if (n.placed) continue;
    if (Number.isNaN(n.w)) n.w = n.parent?.w ?? 0;
    if (Number.isNaN(n.h)) n.h = n.parent?.h ?? 0;
    n.x = n.parent?.x ?? 0;
    n.y = (n.parent ? n.parent.y + n.parent.h : UI_HEIGHT) - n.h;
    n.placed = true;
  }

  return { tree, byName };
}

function placeByTwoPoints(
  n: LaidOutFrame,
  points: PointSpec[],
  relOf: (n: LaidOutFrame, name: string | null) => LaidOutFrame | null,
): void {
  // Resolve each point to a world location, then fit x/y/w/h so both are satisfied.
  const loc = points.map((pt) => {
    const rel = relOf(n, pt.relName)!;
    return { p: pt.myPoint, x: rel.x + fx(pt.relPoint) * rel.w + pt.dx, y: rel.y + fy(pt.relPoint) * rel.h + pt.dy };
  });
  const xs = loc.map((l) => ({ f: fx(l.p), v: l.x }));
  const ys = loc.map((l) => ({ f: fy(l.p), v: l.y }));
  // origin + f·size = v. Two points with different fractions give size and origin;
  // otherwise keep the fallback size and anchor by the first point.
  const solve1D = (pts: { f: number; v: number }[], fallbackSize: number): [number, number] => {
    const a = pts[0];
    const b = pts.find((p) => p.f !== a.f);
    if (!b) return [a.v - a.f * fallbackSize, fallbackSize];
    const size = (b.v - a.v) / (b.f - a.f);
    return [a.v - a.f * size, size];
  };
  [n.x, n.w] = solve1D(xs, Number.isNaN(n.w) ? 0 : n.w);
  [n.y, n.h] = solve1D(ys, Number.isNaN(n.h) ? 0 : n.h);
  n.placed = true;
}

/**
 * Fit the UI to the viewport. The UI is scaled by HEIGHT (0.6 → screen height) and
 * fills the full width — the world space becomes `worldW × 0.6` where worldW = the
 * viewport's aspect × 0.6. So a frame anchored to the root's TOPRIGHT lands on the
 * SCREEN's right edge (like WC3's own widescreen glue), instead of on the right edge
 * of a centred 4:3 box. Pass `worldW` as the root frame's width to `layout()`.
 */
export function fitBox(viewportW: number, viewportH: number): FitBox {
  const scale = viewportH / UI_HEIGHT; // height-based → fills the screen height, no letterbox
  return { scale, worldW: viewportW / scale, xScale: 1 };
}

/**
 * Fit the AUTHORED 4:3 box to the viewport by STRETCHING it — the loading screen's rule, and
 * only its (issue #78).
 *
 * A glue screen is furniture arranged on a screen, so it scales by height and spreads to the
 * edges (`fitBox`). The loading screen is a PICTURE: `Loading.fdf`'s root is `SetAllPoints`
 * and so is the background sprite it carries, so on a wide screen the picture itself widens,
 * and everything printed on it — the minimap, the player rows, the load bar — has to widen
 * with it or it stops lining up with the art it is printed on.
 *
 * Positions and widths take `scale × xScale`; TYPE does not (the renderer sizes fonts off
 * `scale` alone), which is why the two are separate numbers rather than one non-uniform
 * transform over the whole overlay.
 */
export function stretchBox(viewportW: number, viewportH: number): FitBox {
  const scale = viewportH / UI_HEIGHT;
  return { scale, worldW: UI_WIDTH, xScale: viewportW / (UI_WIDTH * scale) };
}

/** How a world rect becomes pixels: a height-based `scale`, and how much wider than square
 *  the x axis is drawn (1 everywhere but the loading screen — see `stretchBox`). */
export interface FitBox { scale: number; worldW: number; xScale: number }

/** World rect (y-up, bottom-left origin) → CSS pixel rect (y-down, top-left origin). */
export function toPixels(
  n: LaidOutFrame,
  fit: { scale: number; xScale?: number },
): { left: number; top: number; width: number; height: number } {
  const sx = fit.scale * (fit.xScale ?? 1);
  return {
    left: n.x * sx,
    top: (UI_HEIGHT - (n.y + n.h)) * fit.scale,
    width: n.w * sx,
    height: n.h * fit.scale,
  };
}

// Re-export a couple accessors the renderer wants without re-importing from library.
export { firstProp };
