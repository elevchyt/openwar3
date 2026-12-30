/**
 * HOW MUCH HIGHER A FLYER RIDES OVER THE TREES.
 *
 * `Units\DestructableData.slk` has a column nothing here used to read: `flyH`, "Fly-Over
 * Height" (WESTRING_BEVAL_BFLH). It is 100 on all 21 tree walls and 256 on the six canopy trees,
 * and it is the engine's answer to a number that does not add up without it: a Chimaera flies at
 * `moveHeight` 280 and dips 110 below that as it beats its wings, while an Ashenvale tree is 326
 * tall. Flown at 280 over the bare ground it went THROUGH the forest. (The bridges state a
 * height too; what a flyer rides over there is already the deck, `RtsController.groundOrDeck`.)
 *
 * The column gives the height and not the way up to it, so the slope is OURS: the full height over
 * the wood, falling away to nothing `RAMP` further out, so that a flyer rises as it comes up to
 * the trees. Picture only: what a flyer can hit, and be hit by, never asks its height.
 */

/** `flyH` of a tree nobody can name the type of: what every tree wall in the game says. */
export const TREE_FLY_OVER = 100;
/** From the edge of a tree to where a flyer stops noticing it. Ours. */
const RAMP = 192;
/** The full height starts this far out from a tree's own footprint, so the gaps in a wood are
 *  not dips: trees stand 128 apart. Ours. */
const TREE_PAD = 32;
/** One bucket, and so the furthest any tree reaches: a query asks the nine about it. */
const CELL = 256;

type Trees = ReadonlyMap<number, { x: number; y: number; blockRadius: number }>;

/** 1 on the body, 0 `RAMP` away, smooth at both ends. */
function ramp(d: number): number {
  if (d <= 0) return 1;
  if (d >= RAMP) return 0;
  const t = 1 - d / RAMP;
  return t * t * (3 - 2 * t);
}

export class FlyOver {
  private readonly cells = new Map<number, Array<{ x: number; y: number; r: number; h: number }>>();
  private known = -1;
  /** A tree's own `flyH`, by its sim id: the scene knows which type each one is. */
  flyHOf: (treeId: number) => number = () => TREE_FLY_OVER;

  /** The height to add for a flyer at (x, y), given the trees that stand now. */
  heightAt(x: number, y: number, trees: Trees): number {
    // A tree felled or grown changes how many there are, and a wood is a few thousand additions.
    if (trees.size !== this.known) this.index(trees);
    let best = 0;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let j = cy - 1; j <= cy + 1; j++) {
      for (let i = cx - 1; i <= cx + 1; i++) {
        const cell = this.cells.get(j * 4096 + i);
        if (cell) for (const t of cell) if (t.h > best) best = Math.max(best, t.h * ramp(Math.hypot(t.x - x, t.y - y) - t.r));
      }
    }
    return best;
  }

  private index(trees: Trees): void {
    this.cells.clear();
    this.known = trees.size;
    for (const [id, t] of trees) {
      const key = Math.floor(t.y / CELL) * 4096 + Math.floor(t.x / CELL);
      const at = { x: t.x, y: t.y, r: Math.min(CELL - RAMP, t.blockRadius + TREE_PAD), h: this.flyHOf(id) };
      const cell = this.cells.get(key);
      if (cell) cell.push(at);
      else this.cells.set(key, [at]);
    }
  }
}
