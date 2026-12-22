import { CELL, cornerHeight, type TerrainData } from "../world/terrain";

// Instance-cell culling at the height the map is actually AT.
//
// mdx-m3-viewer files every model instance into a coarse 2D grid of cells and, each frame, first
// asks which CELLS the camera can see; an instance in a cell that fails is neither drawn nor
// tested itself. Stock, that question is asked of the cell's four corners at z = 0
// (`testCell` → `distanceToPlane2`, which drops the plane's z term): the cell is a flat
// rectangle on the map's datum plane.
//
// That is harmless for the game camera, which looks 56° down from 1650 away — the frustum is a
// steep cone and a rectangle a few hundred units under the ground is still inside it. It is
// plainly wrong for a LOW camera. Founders of the North opens on `CameraSetupApply` with an
// angle of attack of 356.6 — 3.4° below level — its eye 186 units over a road that lies at
// z = 690. The cells nearest the lens have their z = 0 rectangles far under the frustum's bottom
// plane, so they are thrown out with everything standing on them: the villager who chases the
// runaway horse down that road was never drawn at all, and the horse itself popped into
// existence part-way along it, at the first cell whose datum rectangle happened to reach the
// view. Every near-level cinematic shot on high or low ground has the same hole.
//
// So a cell is tested as what it is — a BOX from the lowest ground on the map to well over the
// highest — and, like the terrain cull beside it (terrainCull.ts), only ever errs towards
// keeping a cell: the instances in a kept cell are still tested one by one against the frustum
// (`ModelInstance.isVisible`, a sphere), so a generous box costs a few sphere tests at the
// screen's edge and can never hide anything.

/** A frustum plane as the viewer keeps it: (a, b, c, d), a point is inside when a·x+b·y+c·z+d ≥ 0. */
export type Plane = ArrayLike<number>;

/** Below the lowest ground: a model's bounding sphere reaches under its origin. OURS. */
export const CELL_Z_BELOW = 256;
/** Above the highest ground: the tallest stock buildings stand ~600 over their base and a flyer
 *  rides up to a few hundred more (`moveHeight`). OURS, and deliberately generous. */
export const CELL_Z_ABOVE = 1280;

/** The map's lowest and highest ground or water, in world units, padded for what stands on it. */
export function terrainZRange(terrain: TerrainData): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of terrain.corners) {
    const h = cornerHeight(c);
    if (h < lo) lo = h;
    if (h > hi) hi = h;
    if (c.water) {
      if (c.waterHeight < lo) lo = c.waterHeight;
      if (c.waterHeight > hi) hi = c.waterHeight;
    }
  }
  if (!(lo <= hi)) return [-CELL_Z_BELOW, CELL_Z_ABOVE];
  return [lo * CELL - CELL_Z_BELOW, hi * CELL + CELL_Z_ABOVE];
}

/**
 * The viewer's `testCell`, for a box: −1 when the box may be in view, else the index of a plane
 * the whole box is behind. `first` is the plane that rejected it last frame, tried first (the
 * viewer's own trick: a cell that was outside is almost always outside the same plane again).
 *
 * For one plane, the box's corner FARTHEST along its normal decides, so only one z is tried per
 * plane: `zMax` where the plane faces up, `zMin` where it faces down.
 */
export function cellBoxPlane(
  planes: ArrayLike<Plane>,
  left: number,
  right: number,
  bottom: number,
  top: number,
  zMin: number,
  zMax: number,
  first: number,
): number {
  if (first < 0) first = 0;
  for (let i = 0; i < 6; i++) {
    const index = (first + i) % 6;
    const p = planes[index];
    const base = p[2] * (p[2] >= 0 ? zMax : zMin) + p[3];
    const x = p[0] >= 0 ? right : left;
    const y = p[1] >= 0 ? top : bottom;
    if (p[0] * x + p[1] * y + base < 0) return index;
  }
  return -1;
}

interface GridCell {
  left: number;
  right: number;
  bottom: number;
  top: number;
  plane: number;
  isVisible: (camera: { planes: ArrayLike<Plane> }) => boolean;
}

/** Make every cell of a scene's grid answer for the box [zMin, zMax] over it. */
export function installCellHeights(grid: { cells: unknown[] }, zMin: number, zMax: number): void {
  const visible = function (this: GridCell, camera: { planes: ArrayLike<Plane> }): boolean {
    this.plane = cellBoxPlane(camera.planes, this.left, this.right, this.bottom, this.top, zMin, zMax, this.plane);
    return this.plane === -1;
  };
  for (const cell of grid.cells as GridCell[]) cell.isVisible = visible;
}
