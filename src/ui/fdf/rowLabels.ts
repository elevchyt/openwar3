// A settings row's label stays on ONE line: smaller type, never a second line.
//
// The Options screens are a CHAIN of rows — every label hangs off the BOTTOMLEFT of the one above
// it (OptionsMenu.fdf: `SetPoint TOPLEFT, "LightsLabel", BOTTOMLEFT, 0.0, -0.02625`), and the
// row of checkboxes we add under "Occlusion:" hangs off the last of them. So a label that takes
// two lines is not a local blemish: it pushes every row under it down a line and off its own
// pulldown. Two things make one:
//
// * A line break IN THE STRING. A translator wrote one where the English fit: the German 1.27b
//   `COLON_SHADOWS` is "Einheiten-|nSchatten:", which stacked "Unit Shadows" over two lines and
//   dropped "Vertical Sync" under the other two boxes. The break is joined before layout — after
//   a hyphen with nothing, else with a space — so the chain measures one line.
// * A label LONGER than the room before its control. The label is unsized (the engine shrinks
//   it to its string), so nothing stops it but the pulldown beside it, which it would run under.
//   It is set smaller instead, by `fitLine` — the same shrink-to-fit, ellipsis-at-the-floor
//   policy every other one-line label here has.
//
// Opt-in per screen (`mountFdfScreen`'s `oneLineLabels`): a description or a dialog's message
// is MEANT to wrap, and a break in one is the author's.

import { isTextFrame } from "./layout";
import { strProp, type FdfLibrary } from "./library";
import type { FdfFrame } from "./parser";
import { fitLine } from "./widgets";

/** A row label, by the files' own naming: `ShadowsLabel`, `RendererLabel`, `VsyncLabel`. */
const ROW_LABEL = /Label$/;

/** WC3's line break (`|n`, either case) or a literal newline, with the space around it. */
const BREAK = /\s*(?:\|n|\r?\n)\s*/gi;

/** "Einheiten-|nSchatten:" → "Einheiten-Schatten:"; "Unit|nShadows:" → "Unit Shadows:". */
export function joinLineBreaks(text: string): string {
  return text.replace(BREAK, (_m, at: number) => (at > 0 && text[at - 1] === "-" ? "" : " ")).trim();
}

/**
 * Write the one-line text of every row label in `root` whose string carries a line break into
 * `into` (frame name → text) — the screen's text overrides, which the layout measures. A label
 * the caller already overrides keeps the caller's text.
 */
export function joinLabelBreaks(root: FdfFrame, lib: FdfLibrary, into: Record<string, string>, caller: Record<string, string>): void {
  (function walk(f: FdfFrame): void {
    if (isTextFrame(f) && ROW_LABEL.test(f.name) && !(f.name in caller)) {
      const raw = lib.string(strProp(f, "Text") ?? "");
      const joined = joinLineBreaks(raw);
      if (joined !== raw) into[f.name] = joined;
    }
    f.children.forEach(walk);
  })(root);
}

/**
 * Shrink every row label that would reach the pulldown beside it (`<row>Label` →
 * `<row>Backdrop`, the files' own pairing) to the room it has. Read off the INLINE box the
 * renderer wrote rather than off the live layout, because a panel that is not the one showing is
 * `display: none` and measures zero — and both frames must share a parent for the two `left`s to
 * be in one frame of reference. `gapPx` is the space kept before the pulldown's edge.
 */
export function fitRowLabels(elements: ReadonlyMap<string, HTMLElement>, gapPx: number): void {
  for (const [name, el] of elements) {
    if (!ROW_LABEL.test(name)) continue;
    const control = elements.get(name.replace(ROW_LABEL, "Backdrop"));
    if (!control || control.parentElement !== el.parentElement) continue;
    const left = parseFloat(el.style.left);
    const width = parseFloat(el.style.width);
    const edge = parseFloat(control.style.left);
    if (![left, width, edge].every(Number.isFinite) || edge <= left) continue; // a control on the label's LEFT is not in its way
    const room = edge - gapPx - left;
    if (width <= room) continue;
    el.style.width = `${room}px`;
    fitLine(el);
  }
}
