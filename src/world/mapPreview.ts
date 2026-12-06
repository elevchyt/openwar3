import { MpqDataSource } from "../vfs/mpq";
import { readW3i } from "../compat/w3i";
import { CELL } from "./terrain";
import { GOLD_MINE_ID, parseMapUnits } from "./mapUnits";
import { neutralSlot, PlayerSlot } from "../data/enums";

// The markers the Custom Game screen paints over a map's minimap picture (issue #61).
//
// WC3's lobby preview is war3mapMap.blp with three kinds of glyph stamped on it: a yellow ball
// on every gold mine, a house on every neutral building worth visiting (shops, taverns,
// mercenary camps), and each player's start location as a cross in that player's colour. The
// art is the game's own (UI\MiniMap\MiniMapIcon\*) — the icon set the RoC archive keeps for
// exactly this screen, distinct from the in-game minimap's (UI\Minimap\*, added by the
// expansion).
//
// WHERE they go is a file of its own: `war3map.mmp`, which the World Editor writes beside the
// picture for this screen alone — a list of (icon, x, y, BGRA colour) in the picture's own
// 256 × 256 pixel space, icon 0 a gold mine, 1 a neutral building, 2 a start location. It is
// what the reference reads, and it is the only source a PROTECTED or optimised map still has:
// every one of the install's `Maps\Download` hero maps has stripped war3mapUnits.doo (its units
// are made by the script), yet World of Angel Arena's mmp lists its 37 shops. It is read as the
// first answer; the placed-unit table is the fallback for a map saved without one.
//
// Creep camps are deliberately absent: the reference client does not mark them in the
// lobby, only in the match (where they get a difficulty dot — see ui/hud.ts).

export type MarkerKind = "gold" | "building" | "start";

export interface PreviewMarker {
  kind: MarkerKind;
  x: number;
  y: number;
  /** The owning player slot, for a start location (its colour); -1 otherwise. */
  player: number;
}

export interface MapPreview {
  /** World rect the minimap PICTURE covers. The editor contain-fits the map's PLAYABLE AREA
   *  into a square picture and leaves the letterbox transparent (ui/hud.ts
   *  `cropMinimapLetterbox`), so this is that square — the playable rect, widened on its short
   *  side about its centre. Mapping onto the whole terrain grid instead put every glyph a few
   *  pixels off on every map with a black border (all of them): (8)Battleground's red start
   *  sat 13 px right of and 16 px above where its mmp puts it. */
  minX: number;
  minY: number;
  width: number;
  height: number;
  markers: PreviewMarker[];
}

/** `war3map.mmp`'s icon numbers. */
const MMP_GOLD = 0;
const MMP_BUILDING = 1;
/** The picture the mmp's coordinates are measured in — the editor's 256 × 256 minimap. */
const MMP_SIZE = 256;

/**
 * Read a map's preview markers. `showsMinimapIcon` decides which neutral buildings earn a
 * house glyph on a map with no mmp — the engine asks the unit's `nbmmIcon` field ("Art -
 * Neutral Building - Show Minimap Icon"), which is set on the useful ones and clear on the
 * scenery.
 */
export function readMapPreview(bytes: Uint8Array, showsMinimapIcon: (typeId: string) => boolean): MapPreview | null {
  const mpq = new MpqDataSource("map", bytes);
  const grid = terrainBounds(mpq.rawBytes("war3map.w3e"));
  if (!grid) return null;
  const w3iBytes = mpq.rawBytes("war3map.w3i");
  // TOLERANT (src/compat/w3i.ts): a protected map's w3i is truncated, but the build version
  // and the playable area sit before the cut.
  const w3i = w3iBytes ? readW3i(w3iBytes).info : null;
  const frame = pictureFrame(grid, w3i as unknown as W3iPlayable | null);

  const fromMmp = readMmp(mpq.rawBytes("war3map.mmp"), frame);
  if (fromMmp) return { ...frame, markers: fromMmp };

  // No mmp: the placed units. The build version matters — a 1.31+ editor's war3mapUnits.doo
  // carries a skin id per unit, and read as a 1.30 file it parses to NOTHING (Sunhoof Mesa ATR).
  const markers: PreviewMarker[] = [];
  for (const u of parseMapUnits(mpq.rawBytes("war3mapUnits.doo") ?? null, w3i?.getBuildVersion() ?? 0)) {
    if (u.typeId === GOLD_MINE_ID) markers.push({ kind: "gold", x: u.x, y: u.y, player: -1 });
    else if (u.player === neutralSlot(PlayerSlot.NeutralPassive) && showsMinimapIcon(u.typeId)) {
      markers.push({ kind: "building", x: u.x, y: u.y, player: -1 });
    }
  }
  return { ...frame, markers };
}

type Rect = { minX: number; minY: number; width: number; height: number };
/** The w3i fields that place the playable area in the grid: the black border's width in
 *  tiles (left, right, bottom, top) and the playable size in tiles. */
type W3iPlayable = { cameraBoundsComplements?: Int32Array; playableSize?: Int32Array };

/** The square of world the 256 × 256 picture shows — see `MapPreview`. Without a w3i that
 *  says where the playable area is, the whole grid (which is what the editor would have had). */
function pictureFrame(grid: Rect, w3i: W3iPlayable | null): Rect {
  const comp = w3i?.cameraBoundsComplements, size = w3i?.playableSize;
  const play = comp && size && size[0] > 0 && size[1] > 0
    ? { minX: grid.minX + comp[0] * CELL, minY: grid.minY + comp[2] * CELL, width: size[0] * CELL, height: size[1] * CELL }
    : grid;
  const side = Math.max(play.width, play.height);
  return {
    minX: play.minX + (play.width - side) / 2,
    minY: play.minY + (play.height - side) / 2,
    width: side,
    height: side,
  };
}

/**
 * `war3map.mmp`: int32 format (0), int32 count, then per icon int32 type, int32 x, int32 y
 * (pixels of the 256 × 256 picture, y down) and four colour bytes (BGRA — the player colour
 * on a start, white otherwise). Only the gold mines and buildings are taken: the START
 * crosses are drawn off the w3i's slots, because the lobby paints each in the colour its seat
 * has PICKED, not the one the map was saved with. Null when there is no such file (or it is
 * not one), so the caller falls back on the placed units.
 */
function readMmp(bytes: Uint8Array | null, frame: Rect): PreviewMarker[] | null {
  if (!bytes || bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getInt32(4, true);
  if (count < 0 || 8 + count * 16 > bytes.length) return null;
  const markers: PreviewMarker[] = [];
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 16;
    const type = view.getInt32(at, true);
    if (type !== MMP_GOLD && type !== MMP_BUILDING) continue;
    // Back into world units, so the one remap in drawPreviewMarkers serves both sources.
    const px = view.getInt32(at + 4, true) / MMP_SIZE;
    const py = view.getInt32(at + 8, true) / MMP_SIZE;
    markers.push({
      kind: type === MMP_GOLD ? "gold" : "building",
      x: frame.minX + px * frame.width,
      y: frame.minY + (1 - py) * frame.height,
      player: -1,
    });
  }
  return markers;
}

/** war3map.w3e's header alone — the grid size and where its origin sits in the world. The
 *  corners after it are megabytes we have no use for here, so they are never decoded. */
function terrainBounds(bytes: Uint8Array | null): Rect | null {
  if (!bytes || bytes.length < 24) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== "W3E!") return null;
  let at = 4 + 4 + 1 + 4; // version, tileset char, custom-tileset flag
  at += 4 + view.getInt32(at, true) * 4; // ground tileset ids
  at += 4 + view.getInt32(at, true) * 4; // cliff tileset ids
  const cols = view.getInt32(at, true);
  const rows = view.getInt32(at + 4, true);
  return {
    minX: view.getFloat32(at + 8, true),
    minY: view.getFloat32(at + 12, true),
    width: (cols - 1) * CELL,
    height: (rows - 1) * CELL,
  };
}
