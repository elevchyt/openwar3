// The script's timer dialogs — the countdown windows (Phase 7.21 — issue #33; see docs/triggers.md).
//
// The little panel WC3 hangs top-right: "Remaining  00:01:59", "Next Level  00:00:23". The
// natives live in src/jass/natives/timerdialog.ts; this is the panel.
//
// The chrome is the GAME'S OWN — `UI\FrameDef\UI\TimerDialog.fdf` declares the whole frame,
// and unlike the leaderboard it needs nothing injected: the title and the time are already
// TEXT frames in the file, so we only override their strings.
//
//     Frame "FRAME" "TimerDialog" {  Width 0.17f,  Height 0.03f,
//         Frame "BACKDROP" "TimerDialogBackdrop" { … DecorateFileNames … }
//         Frame "TEXT" "TimerDialogValue" { FontJustificationH JUSTIFYRIGHT, Text "00:00:00", }
//         Frame "TEXT" "TimerDialogTitle" { FontJustificationH JUSTIFYLEFT,  Text "DEFAULTTIMERDIALOGTEXT", } }
//
// Two things the file can't tell us, and the game decides at runtime:
//   • WHERE it sits — the frame carries no SetPoint (CGameUI places it). WC3 puts it
//     top-right under the resource bar, and the multiboard and leaderboard hang BELOW it.
//   • That there can be SEVERAL. A map can display more than one at once (a wave timer and
//     a hero-revive timer), so we clone the frame per displayed dialog. They stand SIDE BY
//     SIDE, right to left in the order they were first shown, not in a column.
// Both were read off the real 1.30.4 client with a probe map (docs/triggers.md 7.21).
//
// The TIME is not pushed, it is polled: a timerdialog holds no clock of its own, it reads
// the timer it was created over. So the panel is rebuilt only when the set of dialogs or
// their titles change (revision), and every frame we just re-stamp the value text.

import type { TimerDialogObj } from "../jass/runtime";
import type { DataSource } from "../vfs/types";
import type { Arg, FdfFrame } from "./fdf/parser";
import { numProp, type FdfLibrary } from "./fdf/library";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { fitLine } from "./fdf/widgets";

const TIMER_FDF = "UI\\FrameDef\\UI\\TimerDialog.fdf";

// FDF 0.8×0.6 world units.
// Measured off the real client at 1440×1080, the frame's box being its visible edge plus the
// border art's own 0.0035 inset.
const MARGIN_X = 0.005; // gap from the right edge
const MARGIN_Y = 0.035; // gap from the top: clears the resource bar
const GAP = 0.002; // between neighbouring windows, and between the row and what hangs under it
const HEIGHT = 0.03; // TimerDialog.fdf's own Height

/** Where the next panel down starts, from the top of the screen, while a window is up. */
export const UNDER_TIMER_DIALOGS = MARGIN_Y + HEIGHT + GAP;

const s = (v: string): Arg => ({ s: v, n: null, str: true });
const word = (v: string): Arg => ({ s: v, n: null, str: false });
const num = (v: number): Arg => ({ s: String(v), n: v, str: false });

/** Format a countdown the way the engine does: always `%02d:%02d:%02d`, hours and all — the
 *  shape of the FDF's own placeholder, "00:00:00" — and to the NEAREST second. Both are read
 *  off a 60 fps recording of the real client's crippled timer, which re-reads its clock every
 *  0.4 s: 119.6 s left shows 00:02:00, 119.2 shows 00:01:59 and 117.6 still shows 00:01:58,
 *  so it neither rounds up nor down. (Game.dll's other format, `%d:%02d`, is not this one.) */
export function formatTimerValue(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(sec)}`;
}

/** 0xAARRGGBB → a CSS colour (the natives take r/g/b/a 0–255). */
function cssColor(argb: number): string {
  const a = ((argb >>> 24) & 0xff) / 255;
  return `rgba(${(argb >>> 16) & 0xff}, ${(argb >>> 8) & 0xff}, ${argb & 0xff}, ${a})`;
}

/** The element that holds a TEXT frame's letters. The renderer puts them in a span inside the
 *  frame's box, and the span carries the FDF's font colour and shadow, so writing to the box
 *  wipes both, and a colour set on the box is never seen. */
function textOf(screen: FdfScreen, frame: string): HTMLElement | null {
  const box = screen.element.querySelector<HTMLElement>(`[data-frame="${frame}"]`);
  return box?.querySelector<HTMLElement>("span") ?? box;
}

export class TimerDialogOverlay {
  private screen: FdfScreen | null = null;
  private mounting = false;
  /** What we last built for — the displayed dialogs and their revisions. */
  private builtFor = "";
  private shown: TimerDialogObj[] = [];
  /** The value <div>s, in the same order as `shown`, so the per-frame tick is a lookup. */
  private valueEls: HTMLElement[] = [];

  /** `skin` is the war3skins.txt section the chrome is decorated from — the local player's
   *  race, as with every other in-game panel. */
  constructor(private container: HTMLElement, private vfs: DataSource, private skin: string) {}

  /** Poll, every frame. Answers whether any window is up, so the boards can hang below. */
  update(dialogs: ReadonlyArray<TimerDialogObj>, secondsOf: (td: TimerDialogObj) => number): boolean {
    const shown = dialogs.filter((d) => d.displayed);
    const key = shown.map((d) => `${d.handleId}:${d.revision}`).join("|");
    if (key !== this.builtFor && !this.mounting) {
      this.builtFor = key;
      if (!shown.length) this.teardown();
      else void this.build(shown);
    }
    // The time itself is re-stamped every frame regardless — it is read live off the timer,
    // and a rebuild would be absurd once a second.
    for (let i = 0; i < this.valueEls.length && i < this.shown.length; i++) {
      const text = formatTimerValue(secondsOf(this.shown[i]));
      if (this.valueEls[i].textContent !== text) this.valueEls[i].textContent = text;
    }
    return shown.length > 0;
  }

  private teardown(): void {
    this.screen?.dispose();
    this.screen = null;
    this.shown = [];
    this.valueEls = [];
  }

  private async build(shown: TimerDialogObj[]): Promise<void> {
    this.mounting = true;
    try {
      const overrides: Record<string, string> = {};
      shown.forEach((d, i) => {
        // Never titled: leave the file's own DEFAULTTIMERDIALOGTEXT, which reads "Remaining".
        if (d.title !== null) overrides[`TimerDialogTitle${i}`] = d.title;
        overrides[`TimerDialogValue${i}`] = formatTimerValue(0); // re-stamped immediately below
      });
      const prev = this.screen;
      this.screen = await mountFdfScreen({
        container: this.container,
        vfs: this.vfs,
        fdfPath: TIMER_FDF,
        rootFrame: "TimerDialog",
        overlayClass: "fdf-ingame",
        skin: this.skin,
        buildRoot: (lib) => this.rootFrame(lib, shown),
        textOverrides: overrides,
        // Every build of the screen, a resize's included, is new DOM: bind and dress it there.
        onBuild: (screen) => this.dress(screen, shown),
      });
      prev?.dispose(); // swap only once the new stack is up, so the windows never blink
    } catch (err) {
      console.warn("[timerDialog] could not mount the FDF panel:", err);
      this.screen = null;
      this.shown = [];
      this.valueEls = [];
    } finally {
      this.mounting = false;
    }
  }

  /** One clone of the game's TimerDialog frame per displayed dialog, in a row running left
   *  from the top-right corner. */
  private rootFrame(lib: FdfLibrary, shown: TimerDialogObj[]): FdfFrame {
    const base = lib.resolveRoot("TimerDialog");
    if (!base) throw new Error("FDF: frame \"TimerDialog\" not found");
    const width = numProp(base, "Width") ?? 0.17;

    const children = shown.map((_, i) => {
      const clone = sizeText(renameFrame(base, i), i, width);
      const dx = -(MARGIN_X + i * (width + GAP));
      clone.props = [
        ...clone.props.filter((p) => p.key !== "SetPoint"),
        { key: "SetPoint", args: [word("TOPRIGHT"), s("TimerDialogRoot"), word("TOPRIGHT"), num(dx), num(-MARGIN_Y)] },
      ];
      return clone;
    });

    return { type: "FRAME", name: "TimerDialogRoot", inherits: null, withChildren: false, props: [], children };
  }

  private dress(screen: FdfScreen, shown: TimerDialogObj[]): void {
    this.shown = shown;
    this.valueEls = shown.map((_, i) => textOf(screen, `TimerDialogValue${i}`)).filter((e): e is HTMLElement => !!e);
    this.applyColors(screen, shown);
    this.fitTitles(screen, shown);
  }

  /** A title is ONE line, whatever the map wrote. The window is a fixed 0.17 × 0.03 box and
   *  its title has the room left of the value's 0.06 column — but `TimerDialogSetTitle` takes
   *  any string, and a map names its timers in its own words: World of Angel Arena's second
   *  window is a long Russian phrase that wrapped onto two lines and was sliced through the
   *  middle by the window's edge. The same policy as the resource bar's Upkeep label, the
   *  other line a map routinely rewrites (consoleUi `paint`): shrink the type to fit, ellipsis
   *  past the floor. Re-asked on every mount, which is every title change (revision). */
  private fitTitles(screen: FdfScreen, shown: TimerDialogObj[]): void {
    shown.forEach((_, i) => {
      const el = screen.element.querySelector<HTMLElement>(`[data-frame="TimerDialogTitle${i}"]`);
      if (el) fitLine(el);
    });
  }

  /** TimerDialogSetTitleColor / SetTimeColor. Only applied when the script actually set one
   *  — otherwise the FDF's own font colour (which is the game's) must stand. */
  private applyColors(screen: FdfScreen, shown: TimerDialogObj[]): void {
    const paint = (name: string, argb: number | null): void => {
      const el = argb === null ? null : textOf(screen, name);
      if (el) el.style.color = cssColor(argb!);
    };
    shown.forEach((d, i) => {
      paint(`TimerDialogTitle${i}`, d.titleColor);
      paint(`TimerDialogValue${i}`, d.timeColor);
    });
  }

  dispose(): void {
    this.teardown();
  }
}

/** Give the two TEXT frames a real box.
 *
 *  Same trap the leaderboard's title fell into: in WC3 a TEXT frame is one line tall and
 *  sized to its anchors, and neither of these carries a Height. Worse, the FDF sizes the
 *  TITLE purely by *two opposing anchors* (`SetPoint LEFT, "TimerDialogBackdrop", …` +
 *  `SetPoint RIGHT, "TimerDialogValue", …`), which our layout solver doesn't derive a width
 *  from — so the title collapsed to a 0×0 box and simply never drew, while the value (which
 *  does declare `Width 0.06`) rendered fine. That's exactly what the first live run showed:
 *  a window counting down "1:43" with no "Build Town Hall" beside it.
 *
 *  So: pin the title to the backdrop's LEFT and give it the width the two anchors imply
 *  (the window, less the value's column and both insets), and give both a one-line height.
 *  A LEFT/RIGHT anchor is mid-height, so they stay vertically centred, as the file intends. */
function sizeText(f: FdfFrame, i: number, width: number): FdfFrame {
  const LINE = 0.014; // one line of the templates' 0.011 FrameFont, plus leading
  const INSET = 0.01; // the file's own left/right inset
  const VALUE_W = 0.06; // TimerDialogValue's declared Width
  const children = f.children.map((c) => {
    if (c.name === `TimerDialogValue${i}`) {
      return { ...c, props: [...c.props.filter((p) => p.key !== "Height"), { key: "Height", args: [num(LINE)] }] };
    }
    if (c.name === `TimerDialogTitle${i}`) {
      return {
        ...c,
        props: [
          ...c.props.filter((p) => p.key !== "SetPoint" && p.key !== "Width" && p.key !== "Height"),
          { key: "SetPoint", args: [word("LEFT"), s(`TimerDialogBackdrop${i}`), word("LEFT"), num(INSET), num(0)] },
          { key: "Width", args: [num(Math.max(0.02, width - VALUE_W - 2 * INSET))] },
          { key: "Height", args: [num(LINE)] },
        ],
      };
    }
    return c;
  });
  return { ...f, children };
}

/** Clone a frame subtree under a per-instance suffix. The layout solver indexes frames by
 *  name across the whole screen, so two stacked windows sharing a child name would collide —
 *  and TimerDialog's children anchor to each OTHER by name (`SetPoint RIGHT,
 *  "TimerDialogValue", …`), so the relative-frame argument has to be rewritten too, not just
 *  the frame's own name. Miss that and every window's text would pin to the first window's. */
function renameFrame(f: FdfFrame, i: number): FdfFrame {
  const names = new Set<string>();
  const collect = (src: FdfFrame): void => {
    if (src.name) names.add(src.name);
    src.children.forEach(collect);
  };
  collect(f);
  const rename = (name: string): string => (names.has(name) ? `${name}${i}` : name);
  const walk = (src: FdfFrame): FdfFrame => ({
    ...src,
    name: rename(src.name),
    props: src.props.map((p) =>
      // SetPoint <point> "<relativeFrame>" <relativePoint> <x> <y> — arg 1 names a sibling.
      p.key === "SetPoint" && p.args[1]?.str ? { key: p.key, args: p.args.map((a, j) => (j === 1 ? s(rename(a.s)) : a)) } : { key: p.key, args: p.args.slice() },
    ),
    children: src.children.map(walk),
  });
  return walk(f);
}
