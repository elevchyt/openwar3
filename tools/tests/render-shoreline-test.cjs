// FOAM IS LAID WHERE THERE IS WATER (src/render/shoreline.ts, coastMask).
//
// The w3e water flag is set under plenty of dry land. On Last Refuge v1.5 over half of the flag's
// edges run under plain grass, and foam laid by the flag alone streaked across the start bases.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { coastMask } = require(join(REPO, ".sim-build", "src", "render", "shoreline.js"));

let failed = 0;
function check(what, ok) {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
}

const OFFSET = -0.7; // Water.slk [LSha] height
const corner = (water, ground) => ({ water, groundHeight: ground, layerHeight: 2, rampAdjust: 0, waterHeight: 1 });
const LAND = corner(false, 1), SEA = corner(true, -1), COVERED = corner(true, 1);
const cell = (bl, br, tl, tr) => coastMask([bl, br, tl, tr], 0, 2, OFFSET);

check("a flag edge under the ground is no coast", cell(COVERED, LAND, COVERED, LAND) === 0);
check("a real waterline is, on its wet side (BL 1 | TL 4)", cell(SEA, LAND, SEA, LAND) === 5);
check("one corner of the edge under the surface is enough", cell(SEA, LAND, COVERED, LAND) === 5);
check("open water is no coast", cell(SEA, SEA, SEA, SEA) === 0);
check("nor is dry land", cell(LAND, LAND, LAND, LAND) === 0);

if (failed) { console.log(`\nshoreline: ${failed} check(s) FAILED`); process.exit(1); }
console.log("\nshoreline: ok");
