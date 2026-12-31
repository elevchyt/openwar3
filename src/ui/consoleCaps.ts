// The console's END CAPS: what finishes the bottom console off, left and right, when Options →
// Gameplay → "HUD Sidepanels" is off (ui/hudLayout.ts).
//
// Reforged came with that option and with art of its own for it. The 1.30.4 client has neither:
// its console is drawn to run on into the side panels (`ConsoleTexture05`/`06`), so with those
// away it stops dead at a straight line through the minimap's frame. So the caps are OURS, and
// they are made where the wall art and the derived icons are made: out of the art the player's
// own install already draws there. The piece of a side panel that touches the console is, on all
// four races, a whole architectural piece — the human merlon on its pilaster, the orc's iron
// corner on its post, the undead's knuckled ridge on a bone post, the night elf's ivied trunk —
// and what each needed was an OUTLINE that ends where the piece ends instead of where the
// picture does. That outline is the drawing below, one SVG path a cap: it follows the mortar,
// the plate's edge, the crack between two bones and the leaves' own tips, and it is cut
// anti-aliased with a rounded, shaded rim (`RIM`), so the end reads as the piece turning away.
// The side that meets the console is untouched, which is why there is no seam.
//
// Nothing here is Blizzard's: a path is a list of our own coordinates, and it draws nothing
// without the player's install under it.

/** A side panel's own size in texels, and where the bottom band starts in it (`ConsoleUI.fdf`'s
 *  `TexCoord` v 0.3125 … 1). One texel is 0.0005 of the UI space (0.256 wide). */
export const PANEL_TEXELS = 512;
export const BAND_ROW = 160;
/** How many columns of the panel a cap may use, counted from the edge that meets the console. */
export const CAP_TEXELS = 104;
/** …and as a width in the UI space. */
export const CAP_WIDTH = CAP_TEXELS * 0.0005;

export type CapRace = "Human" | "Orc" | "Undead" | "NightElf";
export type CapSide = "left" | "right";

/**
 * The outlines, in the LEFT panel's texels: x runs to 512, the column that meets the console, and
 * y runs down to 512, the bottom of the screen. The right-hand panels are the left ones mirrored,
 * so theirs are drawn mirrored too; what differs is the height their tops stand at (the console's
 * right end is lower), hence a path of their own.
 *
 * Every path runs from above the art, round the outer side, to below it, and closes well outside
 * the tile on the console's side and underneath, so that the shaded rim falls only on the edge
 * that is really an end. The art's own transparency still cuts its top.
 */
const INSTALL: Record<CapRace, Record<CapSide, string>> = {
  Human: {
    // The merlon, standing a little proud of the pilaster under it (the art's own runs three
    // times as far, which left the corner sticking out), then the pilaster's stones, each rounded
    // off at its joint (rows 282, 343, 397, 454).
    left: "M540 140 L471 140 L471 185 Q465.5 188.5 465.5 195 L465.5 208 Q466 214.5 472 215.5 Q477.5 216.5 478 223 L477.5 275 Q478.5 281 482 282.5 Q478.5 285 478 291 L477.5 335 Q478.5 341.5 481.5 343 Q477.5 346 477.5 352 L477.5 389 Q478.5 395.5 481 397 Q477 400 476.5 406 L476.5 443 Q477.5 451.5 481 453.5 Q478 457 478 463 L478.5 540 L540 540 Z",
    right: "M540 140 L471 140 L471 192 Q465.5 195.5 465.5 202 L465.5 215 Q466 221.5 472 222.5 Q477.5 223.5 478 230 L477.5 275 Q478.5 281 482 282.5 Q478.5 285 478 291 L477.5 335 Q478.5 341.5 481.5 343 Q477.5 346 477.5 352 L477.5 389 Q478.5 395.5 481 397 Q477 400 476.5 406 L476.5 443 Q477.5 451.5 481 453.5 Q478 457 478 463 L478.5 540 L540 540 Z",
  },
  Orc: {
    // The iron corner plate, cut shorter along its own slope, then the iron post it caps.
    left: "M540 140 L473 140 L472.5 184.5 L460.5 198 Q459 200 459 202.5 L459 216.5 Q459.2 220.5 463 221 L469 221.6 Q473.5 222.2 473.5 226.5 L473.5 540 L540 540 Z",
    right: "M540 140 L473 140 L472.5 203.5 L460.5 217 Q459 219 459 221.5 L459 235.5 Q459.2 239.5 463 240 L469 240.6 Q473.5 241.2 473.5 245.5 L473.5 540 L540 540 Z",
  },
  Undead: {
    // The ridge as far as the first crack past the post, so it ends in one knuckle and not in
    // the three the art runs on with, then the bone post.
    left: "M540 140 L470 140 L470 188.5 C473.5 193 475.5 198 475.7 204 C476 210 474 214 474 219 C474 226 478 231.5 484 234 L491 236.5 Q496.5 238.5 496.5 245 L496.3 330 L495.8 420 L495.8 540 L540 540 Z",
    right: "M540 140 L470 140 L470 188.5 C473.5 193 475.5 198 475.7 204 C476 210 474 214 474 219 C474 226 478 231.5 484 234 L488.5 236 Q493.6 238 493.6 244 L493.6 540 L540 540 Z",
  },
  NightElf: {
    // The crown, tip by tip down its outer leaves, then the trunk, a little uneven as bark is,
    // and spreading at the root.
    left: "M540 140 L413 140 L413.5 173 L415.5 177.5 L419.5 181.5 L419 188 L423 192.8 L429.5 193 L432 204.5 L435.5 205.5 L436 209.5 L441.5 207 L439.5 216 L439.8 227.5 L434 230.5 L430.5 236.5 L436 236.5 L432 247 L437 249.5 L432.8 254 L432.8 263 L438.5 262 L433.5 270 L429.5 283 L433.5 282 C429.5 292 428.5 303 429 318 C429.5 336 430.5 350 430 368 C429.8 384 425.6 390 425.6 398 C425.6 406 428.5 411 429 421 C429.6 437 430 446 429 456 C428 468 426.2 478 425.6 490 L425.4 540 L540 540 Z",
    right: "M540 140 L413 140 L413.5 198 L415.5 202.5 L419.5 206.5 L419 213 L423 217.8 L429.5 218 L432 229.5 L435.5 230.5 L436 234.5 L441.5 232 L439.5 241 L439.8 252.5 L434 255.5 L430.5 261.5 L436 261.5 L432 272 L437 274.5 L432.8 279 L432.8 288 L438.5 287 L433.5 294 L430.5 305 L433.5 304 C429.5 312 428.5 320 429 330 C429.5 342 430.5 354 430 370 C429.8 384 426.4 390 426.4 398 C426.4 406 428.5 411 429 421 C429.6 437 430 446 429 456 C428 468 427 478 426.6 490 L426.6 540 L540 540 Z",
  },
};

/** The same, for the panels WE drew for an install older than the wide console (src/fallback/):
 *  the same four pieces, in slightly other places. */
const REMAKE: Record<CapRace, Record<CapSide, string>> = {
  Human: {
    left: "M540 140 L460 140 L459.5 186 Q457 188 457 192 L457 214 Q457.5 219 461.5 220 Q462 221 462 224 L462 256 Q463 260 465.5 261 Q462 263 462 267 L462 296 Q463 300 465.5 301 Q462 303 462 307 L462 338 Q463 343 465.5 344 Q462 346 462 350 L462 377 Q463 382 465.5 383 Q462 385 462 389 L462 417 Q463 422 465.5 423 Q462 425 462 430 L462 466 Q463 472 465.5 473 Q462 475 462 480 L462 540 L540 540 Z",
    right: "M540 140 L456 140 L455.5 194 Q453 196 453 200 L453 222 Q453.5 227 457.5 228 Q462 229.5 462 235 L462 266 Q463 270 465.5 271 Q462 273 462 277 L462 308 Q463 313 465.5 314 Q462 316 462 320 L462 352 Q463 356 465.5 357 Q462 359 462 363 L462 398 Q463 403 465.5 404 Q462 406 462 410 L462 446 Q463 451 465.5 452 Q462 454 462 458 L462 484 Q463 489 465.5 490 Q462 492 462 496 L462 540 L540 540 Z",
  },
  Orc: {
    left: "M540 140 L464 140 L462 184 L458.5 214 Q458.5 218 462.5 218 L473 219 Q477.5 219.5 477.5 224 L477.5 540 L540 540 Z",
    right: "M540 140 L464 140 L462 203 L458.5 235 Q458.5 239 462.5 239 L472 240 Q476.5 240.5 476.5 245 L476.5 540 L540 540 Z",
  },
  Undead: {
    left: "M540 140 L478 140 L478 198 C477 206 477 212 479 217 C481 222 484 224.5 486 226.5 Q487.5 228.5 487.5 234 L487.5 540 L540 540 Z",
    right: "M540 140 L467 140 L467 203 C466 209 467 215 470 220 C473.5 226 478 230 483 232 Q487.5 234 487.5 239 L487.5 540 L540 540 Z",
  },
  NightElf: {
    left: "M540 140 L413 140 L415 184 L419 199 L415 214 L420 229 L416 246 L421 262 L417 277 L422 290 L419 303 L426.5 306 C427.5 330 426 360 427 390 C428 430 426 470 425.5 499 L425.5 540 L540 540 Z",
    right: "M540 140 L413 140 L415 200 L419 215 L415 230 L420 245 L416 262 L421 277 L417 292 L422 306 L419 320 L426.5 322 C427.5 345 426 370 427 395 C428 430 427 470 426.5 499 L426.5 540 L540 540 Z",
  },
};

/**
 * Is this panel an END PIECE already? A mod may draw its console to stop at its own ends (Kenshin
 * Classic+, Vision Mod: a sixteenth of the picture, the rest empty), so "HUD Sidepanels" had nothing
 * to show, and nothing to cut. `alpha` is the bottom band's, row by row, `width` wide.
 */
export function isEndPiece(alpha: Uint8Array | Uint8ClampedArray, width: number, side: CapSide): boolean {
  let seen = 0;
  for (let i = 0; i < alpha.length; i++) {
    const x = i % width;
    // The half away from the console.
    if (alpha[i] > 16 && (side === "left" ? x < width / 2 : x >= width / 2)) seen++;
  }
  return seen < alpha.length / 2 / 50;
}

/** A piece of a console's own art (`UI\\Console\\Orc\\OrcUITile01`, `…UITile-InventoryCover`). */
export function isConsoleTile(path: string): boolean {
  return /UITile[^\\/]*$/i.test(path);
}

/** The most alpha a stray edge line has: Kenshin Classic+'s go up to 72, and real edges start well over. */
const VEIL_MAX = 96;

/**
 * Wipe the stray line off the edge of a console tile: one row or column of pixels, faintly dark, with
 * nothing at all beside it. Kenshin Classic+'s enlarged tiles have it, and the join of the human
 * console's first two runs down the middle of the portrait's window. `rgba` is changed in place.
 */
export function clearEdgeVeil(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): void {
  if (width < 2 || height < 2) return;
  const line = (edge: number, inner: number, step: number, count: number): void => {
    for (let i = 0; i < count; i++) {
      const at = (edge + i * step) * 4 + 3;
      if (rgba[at] <= VEIL_MAX && rgba[(inner + i * step) * 4 + 3] === 0) rgba[at] = 0;
    }
  };
  line(0, 1, width, height);
  line(width - 1, width - 2, width, height);
  line(0, width, 1, width);
  line((height - 1) * width, (height - 2) * width, 1, width);
}

/** The rim's shade: how wide each stroke along the cut edge is, in texels, and how dark. Several
 *  thin ones over each other are a soft falloff; the narrowest is the dark line every piece of the
 *  console's own art is outlined with. Ours, matched by eye to the edges beside it. */
const RIM = [
  { width: 12, alpha: 0.12 },
  { width: 8, alpha: 0.16 },
  { width: 5, alpha: 0.22 },
  { width: 2.4, alpha: 0.4 },
] as const;

/** Which race's console a side panel belongs to, off its path (`UI\Console\Orc\OrcUITile05`), or
 *  null for one that is none of the four — a mod's own race, whose pieces we know nothing of. */
export function capRace(panel: string): CapRace | null {
  const m = /(Human|Orc|Undead|NightElf)UITile0[56]?(?:\.blp)?$/i.exec(panel);
  if (!m) return null;
  return (Object.keys(INSTALL) as CapRace[]).find((r) => r.toLowerCase() === m[1].toLowerCase()) ?? null;
}

/** The outline a cap is cut along: `remake` for a panel of our own (src/fallback/). */
export function capOutline(race: CapRace, side: CapSide, remake: boolean): string {
  return (remake ? REMAKE : INSTALL)[race][side];
}

/**
 * Cut a side panel's end cap out of it: the `CAP_TEXELS` columns that meet the console, the bottom
 * band's rows alone, everything outside the outline gone. A panel of another size (an HD mod's) is
 * the same drawing larger, so the outline is scaled to it.
 */
export function cutCap(panel: HTMLCanvasElement, race: CapRace, side: CapSide, remake: boolean): HTMLCanvasElement {
  const k = panel.width / PANEL_TEXELS;
  const ky = panel.height / PANEL_TEXELS;
  const out = document.createElement("canvas");
  out.width = Math.round(CAP_TEXELS * k);
  out.height = Math.round((PANEL_TEXELS - BAND_ROW) * ky);
  const g = out.getContext("2d");
  if (!g) return out;
  // Into the outline's own space: the left panel's texels, and for a right-hand cap its mirror.
  const toTexels = (): void => {
    if (side === "left") g.setTransform(k, 0, 0, ky, -(PANEL_TEXELS - CAP_TEXELS) * k, -BAND_ROW * ky);
    else g.setTransform(-k, 0, 0, ky, PANEL_TEXELS * k, -BAND_ROW * ky);
  };
  const outline = new Path2D(capOutline(race, side, remake));
  g.drawImage(panel, side === "left" ? out.width - panel.width : 0, out.height - panel.height);
  toTexels();
  g.globalCompositeOperation = "source-atop";
  g.lineJoin = "round";
  for (const r of RIM) {
    g.strokeStyle = `rgba(0, 0, 0, ${r.alpha})`;
    g.lineWidth = r.width;
    g.stroke(outline);
  }
  g.globalCompositeOperation = "destination-in";
  g.fill(outline);
  return out;
}
