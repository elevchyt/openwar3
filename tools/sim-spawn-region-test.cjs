// Headless check that a trained unit is born where it can WALK AWAY from
// (PathingGrid.openRegionAround, used by MapViewerScene.trainSpawnSpot).
//
// A spot an n×n footprint fits on is not enough. A Priestess of the Moon (collision 32, a 3×3
// footprint) trained at an Altar of Elders backed against a tree line was set down in the gap
// between the trunks and the altar: it held her, but its ways out were two cells wide, and
// every order she was ever given failed to find a path. The spawn now asks for the BIGGEST
// region her footprint has around the building; this pins that question on a grid laid out
// the same way.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `\n      want ${JSON.stringify(want)}\n      got  ${JSON.stringify(got)}`}`);
}

const W = 40, H = 40;
const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
const wall = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid.block(x, y); };
// The building: cells 20..23 × 10..13.
wall(20, 10, 23, 13);
// A pocket on top of it, cells 18..25 × 14..16 — three rows, room for a 3×3 — shut in by a tree
// line above (y 17), walls either side, and the row the building's shoulders stand on (y 13)…
wall(17, 17, 26, 17);
wall(17, 13, 26, 13);
wall(26, 14, 26, 16);
wall(17, 14, 17, 16);
// …except a gap two cells high on its west side.
grid.unblock(17, 15);
grid.unblock(17, 16);

const POCKET = [21, 15], OPEN = [5, 5];
check("a 3×3 body FITS in the pocket", grid.footprintClear(POCKET[0], POCKET[1], 3), true);
check("…but the pocket is not the open map's region for it", grid.sameRegion(POCKET[0], POCKET[1], OPEN[0], OPEN[1], "ground", 3), false);
check("a 2×2 body gets out through the gap", grid.sameRegion(POCKET[0], POCKET[1], OPEN[0], OPEN[1], "ground", 2), true);

const open3 = grid.openRegionAround(20, 10, 23, 13, 3, 7);
check("the region a 3×3 is born into beside the building is the open map's", open3, grid.regionAt(OPEN[0], OPEN[1], "ground", 3));
check("…and never the pocket's", open3 === grid.regionAt(POCKET[0], POCKET[1], "ground", 3), false);
check("for a 2×2 the pocket and the open map are one region", grid.openRegionAround(20, 10, 23, 13, 2, 7), grid.regionAt(POCKET[0], POCKET[1], "ground", 2));

// Walled in on every side, there is no open region near it at all: the spawn keeps its old answer.
const shut = new PathingGrid({ width: 12, height: 12, flags: new Uint8Array(144) }, [0, 0]);
for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) shut.block(x, y);
check("no cell near the box fits: -1", shut.openRegionAround(5, 5, 6, 6, 3, 4), -1);

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
