// The cursor a MATCH shows over its resting gauntlet: the armed reticle, the tinted hover hand, or
// nothing at all while a DOM stand-in (the edge-scroll chevron, the carried item) is the pointer.
//
// It is worn by ONE element, the one the pointer is over, as an inline `cursor:`. It used to be a
// class on <body> with a `body.armed-on *` rule behind it, and that made arming ANY order — a
// spell, Attack, Move — a style recalc of every element in the HUD (727 of them), each resolving a
// 61 KB list of data URLs: 31–41 ms on the dev box at every press and 118 ms at the match's first,
// with another 7–10 ms when the order was spent. A pointer is only ever over one element, so only
// that one has to say what it looks like.

/** What the match wants the pointer to be, read fresh whenever any of it changes. */
export interface PointerCursorState {
  /** A letterboxed cinematic with no dialog up: the stylesheet hides the cursor (`cine-on`). */
  cinematic: boolean;
  /** The edge-scroll chevron or a carried item is drawn in the pointer's place. */
  replaced: boolean;
  /** The armed order's resting reticle, worn over the whole screen, console included; "" for none. */
  armed: string;
  /** A tinted cursor — the hover hand, or the reticle over a target — worn over the map alone. */
  map: string;
}

/** The `cursor:` value for an element, or "" for the stylesheet's own (the race's gauntlet). */
export function pointerCursorFor(state: PointerCursorState, onMap: boolean): string {
  if (state.cinematic) return "";
  if (state.replaced) return "none";
  return (onMap && state.map) || state.armed;
}

/** The little of an element this needs — an HTML or an SVG one. */
export interface CursorWearer {
  style: { setProperty(name: string, value: string, priority?: string): void; removeProperty(name: string): string };
}

/** Keeps one element wearing one cursor, and touches a style only when either of them changes. */
export class PointerCursor {
  private el: CursorWearer | null = null;
  private rule = "";

  wear(el: CursorWearer | null, rule: string): void {
    if (!el || !rule) {
      el = null;
      rule = "";
    }
    if (el === this.el && rule === this.rule) return;
    if (this.el && this.el !== el) this.el.style.removeProperty("cursor");
    this.el = el;
    this.rule = rule;
    // `!important`, as the gauntlet's own rule is: an inline one outranks it.
    el?.style.setProperty("cursor", rule, "important");
  }

  clear(): void {
    this.wear(null, "");
  }
}
