import { blpToCanvas } from "../render/blputil";
import type { DataSource } from "../vfs/types";

// The WC3 human hand cursor for the menus (issue #54 follow-up). WC3's cursor is an
// animated model (UI\Cursor\HumanCursor.mdl, per UI\war3skins.txt) whose art is the
// sprite sheet UI\Cursor\HumanCursor.blp — an 8-column grid whose top-left cell is
// the idle gauntlet pointer. We take that cell and set it as the CSS cursor while the
// menu is up. In-game, the race cursor system in mapViewer.ts (applyRaceCursor) owns
// the cursor instead, so this rule is scoped to :not(.in-game).

/** How much larger than its own art every cursor is drawn. The sheet's cell is 32 px — the
 *  size WC3 drew a pointer at on a 2003 display — which reads as a very small pointer on a
 *  modern one, so every cell we cut is blown up by this factor. It is ONE number because the
 *  cursor is several images that must agree: the `cursor:` rules here and in mapViewer, the
 *  DOM stand-ins that replace the pointer (the reticle, the hover hand, the edge-scroll
 *  chevron, the carried gauntlet) and the hotspot they all offset by. Everything derived
 *  from it is ROUNDED, since it need not be a whole number (1.25 puts the 32-px cell at 40)
 *  and neither a canvas nor a `cursor:` hotspot wants half a pixel.
 *
 *  The blow-up is BILINEAR (`imageSmoothingEnabled`, the canvas default, left on and said
 *  out loud at each of the five cuts) rather than nearest-neighbour: at a fractional scale
 *  nearest-neighbour doubles some rows of the gauntlet and not others, which reads as a
 *  ragged edge rather than as pixel art. */
export const CURSOR_SCALE = 1.25;

/** `n` cursor texels at the scale above, as whole pixels. */
export function cursorPx(n: number): number {
  return Math.round(n * CURSOR_SCALE);
}

/** The largest custom cursor Chromium will draw wherever the pointer is — see `cursorValue`. */
const MAX_UNCLIPPED_CURSOR = 32;

/**
 * The `cursor:` value for the idle pointer: the sheet's top-left cell enlarged by CURSOR_SCALE, and
 * the edge crops of it (`cursorImageValue`).
 *
 * Chromium refuses a custom cursor larger than 32 px whenever the image would reach outside the
 * viewport — so a page cannot draw over the browser's own UI (Blink `EventHandler::SelectCursor`,
 * `kMaximumCursorSizeWithoutFallback`) — and moves on to the NEXT entry in the list. At 1.25 the
 * cell is 40 px, so with nothing but `auto` behind it the OS I-beam showed over the menu's
 * bottom-right version line, and with only a 32 px twin behind it the hand visibly SHRANK along all
 * four edges of the screen. Clipped, it looks like any cursor going off the edge.
 */
export function cursorValue(sheet: CanvasImageSource, cell: number): string {
  const size = cursorPx(cell);
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = true; // bilinear — a fractional scale has no clean pixel step
  ctx.drawImage(sheet, 0, 0, cell, cell, 0, 0, size, size);
  return cursorImageValue(c, cursorPx(3), cursorPx(3));
}

/** How far apart the edge crops in `cursorImageValue` are cut. */
const EDGE_CROP_STEP = 8;

/** The largest image whose corners get crops of their own, instead of a shrunken twin. */
const CORNER_CROP_MAX = 48;

/**
 * A `cursor:` value for ANY enlarged cursor image: the idle pointer, the tinted hover hand and the
 * target reticle. `hotX`/`hotY` are in `img`'s own pixels.
 *
 * The list is the image, then EDGE CROPS of it, then one entry of ≤32 px, which Chromium never
 * refuses (see `cursorValue`), then `default`. Each side the image reaches past the hotspot is
 * offered cut back EDGE_CROP_STEP px at a time, down to the hotspot's own row or column. Near an
 * edge the first crop that fits is the one drawn — which looks like the screen edge clipping the
 * cursor, as an OS clips its own, instead of the cursor changing size. Entries are tried in order
 * and a position near one edge can satisfy only that edge's crops, so each side's run goes from
 * least cut to most. A CORNER needs two sides cut at once, so those pairs come after the single
 * sides; an image too big for that many entries falls through to a SHRUNKEN twin there.
 */
export function cursorImageValue(img: HTMLCanvasElement, hotX: number, hotY: number): string {
  const hx = Math.round(hotX);
  const hy = Math.round(hotY);
  const w = img.width;
  const h = img.height;
  const fits = (cw: number, ch: number): boolean => cw <= MAX_UNCLIPPED_CURSOR && ch <= MAX_UNCLIPPED_CURSOR;
  if (fits(w, h)) return `url(${img.toDataURL()}) ${hx} ${hy}, default`;

  const entries = [`url(${img.toDataURL()}) ${hx} ${hy}`];
  /** `img` cut to (sx, sy, cw, ch), with the hotspot moved along with the cut. */
  const crop = (sx: number, sy: number, cw: number, ch: number): string => {
    const c = document.createElement("canvas");
    c.width = cw;
    c.height = ch;
    c.getContext("2d")!.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
    return `url(${c.toDataURL()}) ${hx - sx} ${hy - sy}`;
  };
  // How much of each side past the hotspot's own row/column to keep, least cut first. The last is
  // 0: with the pointer on the very edge nothing past the hotspot fits.
  const keeps = (reach: number): number[] => {
    const out: number[] = [];
    for (let e = reach - EDGE_CROP_STEP; e > 0; e -= EDGE_CROP_STEP) out.push(e);
    if (reach > 0) out.push(0);
    return out;
  };
  const [up, down, left, right] = [hy, h - hy - 1, hx, w - hx - 1];
  /** Keep these many pixels on each side of the hotspot; true when the cut is one never refused. */
  const keep = (t: number, b: number, l: number, r: number): boolean => {
    const cw = l + 1 + r;
    const ch = t + 1 + b;
    entries.push(crop(hx - l, hy - t, cw, ch));
    return fits(cw, ch); // …so nothing cut further on that side could ever be reached
  };
  for (const b of keeps(down)) if (keep(up, b, left, right)) break;
  for (const r of keeps(right)) if (keep(up, down, left, r)) break;
  for (const t of keeps(up)) if (keep(t, down, left, right)) break;
  for (const l of keeps(left)) if (keep(up, down, l, right)) break;

  if (Math.max(w, h) <= CORNER_CROP_MAX) {
    for (const t of keeps(up)) for (const r of keeps(right)) if (keep(t, down, left, r)) break;
    for (const b of keeps(down)) for (const l of keeps(left)) if (keep(up, b, l, right)) break;
    for (const t of keeps(up)) for (const l of keeps(left)) if (keep(t, down, l, right)) break;
    for (const b of keeps(down)) for (const r of keeps(right)) if (keep(up, b, left, r)) break;
  }

  const k = MAX_UNCLIPPED_CURSOR / Math.max(w, h);
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingEnabled = true; // bilinear, like every other cut (see CURSOR_SCALE)
  ctx.drawImage(img, 0, 0, c.width, c.height);
  entries.push(`url(${c.toDataURL()}) ${Math.round(hx * k)} ${Math.round(hy * k)}`);
  return `${entries.join(", ")}, default`;
}

let styleEl: HTMLStyleElement | null = null;

/** Apply a race's hand cursor across the (non-in-game) menu screens. Human everywhere except
 *  the Campaign screen, which wears the cursor its campaign names (`Cursor=3` → Night Elf —
 *  see data/campaigns.ts); the four sheets are the same 8-cell grid. */
export function applyMenuCursor(vfs: DataSource, race: "Human" | "Orc" | "Undead" | "NightElf" = "Human"): void {
  const bytes = vfs.rawBytes(`UI\\Cursor\\${race}Cursor.blp`) ?? vfs.rawBytes("UI\\Cursor\\HumanCursor.blp");
  const sheet = bytes ? blpToCanvas(bytes) : null;
  if (!sheet) return;
  const cell = Math.round(sheet.width / 8); // 8 cells wide; top-left = idle pointer
  if (!styleEl) {
    styleEl = document.createElement("style");
    document.head.appendChild(styleEl);
  }
  // Hotspot near the gauntlet's fingertip (top-left), matching applyRaceCursor — and scaled
  // with the art, since it is a texel INSIDE the image we just enlarged. Use !important so
  // the hand shows in every state (buttons, hovers, LINKS) — the reference menu never changes
  // the cursor, and neither may an anchor or a line of text. The in-game race cursor is also
  // !important and scoped to body.in-game, so it still wins during a match.
  styleEl.textContent = `body:not(.in-game), body:not(.in-game) * { cursor: ${cursorValue(sheet, cell)} !important; }`;
}
