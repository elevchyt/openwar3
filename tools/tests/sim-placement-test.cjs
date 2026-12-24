// Headless check of WHAT GROUND a building may be founded on.
//
// UnitBalance `preventPlace` names the kinds of cell no part of the footprint may cover, and
// UnitData `requireWaterRadius` how near water has to be. The stock rows this pins:
//   every ordinary building   preventPlace "unbuildable"
//   the five shipyards        preventPlace "unwalkable", requireWaterRadius 384
// so a shipyard goes in the SHALLOWS (war3map.wpm 0x08: wadeable, unbuildable) or on the shore,
// never in the deep (0x0a) and never away from the water. Reported from Founders of the North:
// its Sea Dock was refused in the shallows and taken anywhere on land.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { footprintBuildable, stampFootprint } = require(join(REPO, ".sim-build", "src", "sim", "destructibles.js"));

let failed = 0;
const check = (name, got, want = true) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

// West to east over 96 cells: land (0x40) to 40, shallows (0x08) to 60, deep (0x0a) to 80, cliff (0xca) on.
const W = 96, H = 32;
const flags = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) flags[y * W + x] = x < 40 ? 0x40 : x < 60 ? 0x08 : x < 80 ? 0x0a : 0xca;
const make = () => new PathingGrid({ width: W, height: H, flags: flags.slice() }, [0, 0]);

const square = (n) => ({ w: n, h: n, blocked: new Uint8Array(n * n).fill(1), buildBlocked: new Uint8Array(n * n).fill(1) });
const YARD = square(6); // PathTextures\6x6SimpleSolid.tga
const at = (cell) => cell * 32;
const FARM = { preventPlace: ["unbuildable"], requirePlace: "" };
const DOCK = { preventPlace: ["unwalkable"], requirePlace: "" };
const grid = make();
const may = (rule, cell, g = grid) => footprintBuildable(g, YARD, at(cell), at(16), undefined, rule);

console.log("\nland, shallows, deep, cliff");
check("an ordinary building: land alone", [20, 50, 70, 88].map((c) => may(FARM, c)), [true, false, false, false]);
check("…which is what a type with no rule gets", [20, 50, 70, 88].map((c) => may(undefined, c)), [true, false, false, false]);
check("a shipyard: land and shallows", [20, 50, 70, 88].map((c) => may(DOCK, c)), [true, true, false, false]);
check("…astride the waterline too, and not over the drop-off", [may(DOCK, 40), may(DOCK, 60)], [true, false]);
check("a building that prevents only `unfloat` wants water, however deep", [20, 50, 70, 88].map((c) => may({ preventPlace: ["unfloat"] }, c)), [false, true, true, false]);
check("one that REQUIRES `unwalkable` wants the deep or the rock", [20, 50, 70, 88].map((c) => may({ preventPlace: [], requirePlace: "unwalkable" }, c)), [false, false, true, true]);

console.log("\nwhat stands there already refuses every type");
{
  const g = make();
  stampFootprint(g, YARD, at(50), at(16));
  check("a second dock on the first", may(DOCK, 50, g), false);
  check("…nor one that prevents nothing at all", may({ preventPlace: [], requirePlace: "" }, 50, g), false);
  check("…and beside it is fine", may(DOCK, 44, g));
}

console.log("\n`requireWaterRadius` 384");
check("on the water and at its edge", [grid.waterWithin(at(50), at(16), 384), grid.waterWithin(at(36), at(16), 384)], [true, true]);
check("twelve cells inland is the limit", [grid.waterWithin(at(29), at(16), 384), grid.waterWithin(at(26), at(16), 384)], [true, false]);
check("a cliff is not water", grid.waterWithin(at(94), at(16), 384), false);

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
