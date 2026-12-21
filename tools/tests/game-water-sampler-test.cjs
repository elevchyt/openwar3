// THE WATER SURFACE is where water IS (src/game/heightmap.ts, makeWaterSampler).
//
// Every w3e corner stores a water level whether it is wet or not; the level is only drawn on a
// cell one of whose four corners carries the water flag. Founders of the North's dungeon is
// dug far below the level its dry corners store, and a sampler that answered the level there
// put a sea over the whole of it — `surfaceZ` is what the click ray marches against, so no
// click reached the floor: a chest could not be picked and a move landed short.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { makeWaterSampler, makeHeightSampler } = require(join(REPO, ".sim-build", "src", "game", "heightmap.js"));

let failed = 0;
function check(what, ok) {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
}

// An 8x8-corner map: a pit dug to -4 cells in the west with NO water flag, a pond in the east
// whose corners are flagged. Every corner stores the same level, 5.3 cells, as a map's do.
const W = 8, H = 8;
const corners = [];
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++)
    corners.push({ groundHeight: x < 4 ? -4 : 3, layerHeight: 2, rampAdjust: 0, waterHeight: 5.3, water: x >= 6 });
const terrain = { width: W, height: H, centerOffset: [0, 0], corners };
const water = makeWaterSampler(terrain, () => -0.7);
const ground = makeHeightSampler(terrain);

console.log("a dry pit below the stored water level has no water surface");
check("the pit's floor is far under the level (floor " + ground(200, 400) + ")", ground(200, 400) < 5.3 * 128 - 400);
check("…and the sampler answers no water there", water(200, 400) === -Infinity);
check("…so the surface is the floor", Math.max(ground(200, 400), water(200, 400)) === ground(200, 400));
console.log("a cell with a flagged corner still has its surface");
check("in the pond: level + the tileset offset (" + water(880, 400).toFixed(1) + ")", Math.abs(water(880, 400) - (5.3 - 0.7) * 128) < 1e-3);
check("on the shore cell, one flagged corner is enough (as the renderer draws it)", Number.isFinite(water(700, 400)));
check("one cell further inland there is none", water(560, 400) === -Infinity);
check("off the map's edge it answers as the edge does", water(-500, 400) === -Infinity && Number.isFinite(water(5000, 400)));

if (failed) { console.log(`\nwater sampler: ${failed} check(s) FAILED`); process.exit(1); }
console.log("\nwater sampler: ok");
