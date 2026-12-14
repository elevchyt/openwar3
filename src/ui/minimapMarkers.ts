import { ICON_GOLD_MINE, ICON_NEUTRAL_BUILDING } from "../game/minimapView";

// OpenWar3's OWN minimap markers for a melee map: a lettered house per kind of neutral building,
// a gold mine and a creep camp.
//
// The game draws ONE house for every neutral building (`UI\MiniMap\MiniMap-NeutralBuilding.blp`,
// 16 × 16) and says nothing about which is which. The letters, the shapes and the sizes here are
// the developer's pick, not the game's; the camp's colour still is (`campMarker`). Two rules:
//
//   • MELEE matches only (the map's flag, or a script that runs the whole melee init). A custom map's minimap is its author's, and keeps the game's art.
//   • THE MAP WINS. A map that ships its own file at the stock path, or whose script stands an
//     icon of its own on the building (`CreateMinimapIcon`), is drawn as it always was.
//
// The art is SVG, so it is sharp at any size — but it is never drawn AS vector: `MarkerSprites`
// rasterises each marker once at the size it is shown, and a redraw only blits the bitmap.

/** Which letter a neutral building's house wears; a type not named here keeps the stock house. */
const HOUSE_LETTER: Readonly<Record<string, HouseLetter>> = {
  ntav: "T", // Tavern
  ngme: "S", // Goblin Merchant
  ngad: "L", // Goblin Laboratory
  nmrk: "S", // Marketplace — a shop, for all that its id sits among the mercenary camps'
  nfoh: "F", // Fountain of Health
  nmoo: "F", // Fountain of Mana
  nwgt: "W", // Way Gate
  // The Mercenary Camps, one per tileset (UnitUI.slk `mercenarycamp*`).
  nmer: "M", nmr0: "M", nmr2: "M", nmr3: "M", nmr4: "M", nmr5: "M", nmr6: "M", nmr7: "M", nmr8: "M", nmr9: "M",
  nmra: "M", nmrb: "M", nmrc: "M", nmrd: "M", nmre: "M", nmrf: "M",
};
type HouseLetter = "T" | "S" | "L" | "M" | "F" | "W";

/** The letters as outlines in the house's own 200 × 200 box. */
const LETTER_PATH: Readonly<Record<HouseLetter, string>> = {
  T: "M62 64H138V88H114V150H86V88H62Z",
  S: "M84 66H118L132 80V92H108V86H92V94L94 96H118L132 109V136L118 150H82L68 136V123H92V130H108V120L106 118H82L68 105V80Z",
  L: "M74 64H101V126H128V150H74Z",
  M: "M60 68H83L100 93L117 68H140V150H116V108L100 131L84 108V150H60Z",
  F: "M72 64H130V87H99V99H123V121H99V150H72Z",
  W: "M60 68H84V110L100 87L116 110V68H140V150H117L100 125L83 150H60Z", // the M, turned over
};

/** Sides as a fraction of the minimap's longest side, black rim included. */
export const HOUSE_SIDE = 0.09;
export const GOLD_SIDE = 0.08;
/** A weak camp's; `MinimapMiddleCampScale` widens it from level 10, as it does the stock dot. */
export const CAMP_SIDE = 0.054;

/**
 * A camp's disc moved off the building or the mine it guards, so that neither hides the other: a
 * guard's post IS the spot it guards, and a disc on a house covers the one letter that says what
 * the house is. It slides straight away from the nearest marker, as little as clears `gap`
 * centre to centre (a concentric pair parts downward), and stays inside the picture. Returns the
 * new spot, in the space the arguments are in.
 */
export function campBeside(
  camp: { x: number; y: number; r: number }, glyphs: ReadonlyArray<{ x: number; y: number; r: number }>, width: number, height: number,
): { x: number; y: number } {
  let near: { x: number; y: number; r: number } | null = null, best = Infinity;
  for (const g of glyphs) {
    const d = Math.hypot(camp.x - g.x, camp.y - g.y) - g.r;
    if (d < best) { best = d; near = g; }
  }
  if (!near) return camp;
  const gap = near.r * 0.8 + camp.r * 0.8; // the rims may overlap; the letter and the ball may not
  const dx = camp.x - near.x, dy = camp.y - near.y, d = Math.hypot(dx, dy);
  if (d >= gap) return camp;
  const ux = d > 0.5 ? dx / d : 0, uy = d > 0.5 ? dy / d : 1;
  const x = near.x + ux * gap, y = near.y + uy * gap;
  // At the picture's edge there is no room that way: take the other side.
  const out = x < 0 || x > width || y < 0 || y > height;
  return out ? { x: near.x - ux * gap, y: near.y - uy * gap } : { x, y };
}

/** How near (world units) a script's own icon must stand to a marker to be standing ON it: such
 *  scripts snap the spot to a 128-unit tile, so up to a tile's diagonal away. */
const SCRIPT_ICON_REACH = 192;

/** The files the game's own camp marker is made of (`MiniMap-CreepLoc-*.mdx` and its texture). */
export const CAMP_MODELS = { small: "UI\\MiniMap\\MiniMap-CreepLoc-Small.mdx", large: "UI\\MiniMap\\MiniMap-CreepLoc-Large.mdx" } as const;
export const CAMP_FILES: readonly string[] = [
  CAMP_MODELS.small, CAMP_MODELS.large, "UI\\MiniMap\\MinimapIconCreepLoc.blp", "UI\\MiniMap\\MinimapIconCreepLoc2.blp",
];

export interface OwnMarker { key: string; svg: string; side: number }

/** Our marker for one of the map's glyphs, or null where the stock art (or the map's) stands. */
export function ownMarker(
  mark: { x: number; y: number; icon: string; typeId?: string },
  scriptIcons: ReadonlyArray<{ x: number; y: number }>,
  mapShips: (path: string) => boolean,
): OwnMarker | null {
  const gold = mark.icon === ICON_GOLD_MINE;
  const letter = mark.icon === ICON_NEUTRAL_BUILDING ? HOUSE_LETTER[mark.typeId ?? ""] : undefined;
  if (!gold && !letter) return null;
  if (mapShips(mark.icon)) return null;
  if (scriptIcons.some((i) => Math.hypot(i.x - mark.x, i.y - mark.y) <= SCRIPT_ICON_REACH)) return null;
  return letter ? HOUSES[letter] : GOLD;
}

const svg = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="64" height="64">${body}</svg>`;

function houseSvg(letter: HouseLetter): string {
  return svg(
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffff3c"/><stop offset=".45" stop-color="#fff81e"/><stop offset="1" stop-color="#dcc800"/></linearGradient></defs>' +
    '<path d="M88 24H112L174 82V90H148V164H52V90H26V82Z" fill="url(#g)" stroke="#000" stroke-width="24" stroke-linejoin="round" paint-order="stroke"/>' +
    `<path d="${LETTER_PATH[letter]}"/>`,
  );
}

const GOLD_SVG = svg(
  '<defs><radialGradient id="g" cx=".64" cy=".3" r=".78"><stop offset="0" stop-color="#ffff5a"/><stop offset=".35" stop-color="#ffee14"/><stop offset="1" stop-color="#a87e00"/></radialGradient></defs>' +
  '<circle cx="100" cy="100" r="96"/><circle cx="100" cy="100" r="76" fill="url(#g)"/>',
);

// Built once: `ownMarker` is asked of every glyph at each minimap redraw.
const house = (letter: HouseLetter): OwnMarker => ({ key: `house${letter}`, svg: houseSvg(letter), side: HOUSE_SIDE });
const HOUSES: Readonly<Record<HouseLetter, OwnMarker>> = { T: house("T"), S: house("S"), L: house("L"), M: house("M"), F: house("F"), W: house("W") };
const GOLD: OwnMarker = { key: "gold", svg: GOLD_SVG, side: GOLD_SIDE };

/** A creep camp's disc in its difficulty colour (`campMarker`). */
export function campSvg(colour: string): string {
  return svg(
    '<defs><radialGradient id="g" cx=".62" cy=".32" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".4"/></radialGradient></defs>' +
    `<circle cx="100" cy="100" r="96"/><circle cx="100" cy="100" r="72" fill="${colour}"/><circle cx="100" cy="100" r="72" fill="url(#g)"/>`,
  );
}

/** Each marker rasterised ONCE per pixel size. A new size (the window resized) drops the rest. */
export class MarkerSprites {
  private readonly sprites = new Map<string, HTMLCanvasElement | null>();
  private scale = 0;

  /** `onReady` is called as each bitmap lands — an SVG decodes asynchronously. */
  constructor(private readonly onReady: () => void) {}

  /** The bitmap, `px` on a side, or null until it has decoded. `scale` is the layer's. */
  get(key: string, source: string, px: number, scale: number): HTMLCanvasElement | null {
    if (scale !== this.scale) {
      this.sprites.clear();
      this.scale = scale;
    }
    const size = Math.max(1, Math.round(px));
    const id = `${key}@${size}`;
    const cached = this.sprites.get(id);
    if (cached !== undefined) return cached;
    this.sprites.set(id, null);
    const img = new Image();
    img.onload = () => {
      if (scale !== this.scale) return;
      const c = document.createElement("canvas");
      c.width = c.height = size;
      c.getContext("2d")!.drawImage(img, 0, 0, size, size);
      this.sprites.set(id, c);
      this.onReady();
    };
    img.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
    return null;
  }
}
