// INSTANCE CELLS ARE BOXES AT THE MAP'S HEIGHT (src/render/cellCull.ts).
//
// mdx-m3-viewer tests each instance cell as a flat rectangle at z = 0, so a low camera over high
// ground threw out the cells nearest it with everything standing on them — Founders of the
// North's opening shot (3.4° below level, over a road at z = 690) never drew the villager running
// down that road. `cellBoxPlane` tests the cell as a box from the map's lowest to its highest
// ground; this pins that it keeps what the flat test lost, still rejects what is really out of
// view, and agrees with a brute eight-corner test on random frustum planes.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { cellBoxPlane, terrainZRange, CELL_Z_BELOW, CELL_Z_ABOVE } = require(join(REPO, ".sim-build", "src", "render", "cellCull.js"));

let failed = 0;
function check(what, ok) {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}`);
}

// The viewer's own test: four corners at z = 0, outside when all four are behind one plane.
const flat = (planes, l, r, b, t) => {
  for (let i = 0; i < 6; i++) {
    const p = planes[i];
    const d = (x, y) => p[0] * x + p[1] * y + p[3];
    if (d(l, b) < 0 && d(l, t) < 0 && d(r, t) < 0 && d(r, b) < 0) return i;
  }
  return -1;
};
const open = [0, 0, 0, 1];

// A low camera's bottom plane: only what is above z = 600 is in view (the road is at 690).
const low = [[0, 0, 1, -600], open, open, open, open, open];
check("the flat z = 0 test throws the cell under a low camera out", flat(low, 0, 512, 0, 512) === 0);
check("the box at the map's height keeps it", cellBoxPlane(low, 0, 512, 0, 512, -256, 1970, -1) === -1);
// …and a cell really out of view is still out: everything past x = 1000.
const side = [[1, 0, 0, -1000], open, open, open, open, open];
check("a cell beside the frustum is still thrown out", cellBoxPlane(side, 0, 512, 0, 512, -256, 1970, -1) === 0);
// …and a box wholly under a plane facing up (a high camera's floor above the whole map).
check("a box below a floor over it is thrown out", cellBoxPlane([[0, 0, 1, -3000], open, open, open, open, open], 0, 512, 0, 512, -256, 1970, -1) === 0);
// The plane tried first is the one it is told to try first, and the answer does not depend on it.
const two = [open, [1, 0, 0, -1000], open, [0, 1, 0, -1000], open, open];
check("the starting plane is tried first", cellBoxPlane(two, 0, 512, 0, 512, 0, 10, 3) === 3);

// Against a brute force: the box is outside a plane exactly when all eight corners are.
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
let agree = 0;
const N = 20000;
for (let n = 0; n < N; n++) {
  const planes = [];
  for (let i = 0; i < 6; i++) planes.push([rnd(), rnd(), rnd(), rnd() * 2000]);
  const l = rnd() * 1000, b = rnd() * 1000, z0 = rnd() * 500;
  const r = l + 256, t = b + 256, z1 = z0 + 700;
  let brute = -1;
  for (let i = 0; i < 6 && brute < 0; i++) {
    const p = planes[i];
    let all = true;
    for (const x of [l, r]) for (const y of [b, t]) for (const z of [z0, z1]) if (p[0] * x + p[1] * y + p[2] * z + p[3] >= 0) all = false;
    if (all) brute = i;
  }
  if (cellBoxPlane(planes, l, r, b, t, z0, z1, 0) === brute) agree++;
}
check(`agrees with an eight-corner test on ${N} random frusta (${agree})`, agree === N);

// The range is the ground's (and flagged water's), padded; dry corners' stored levels ignored.
const corner = (g, water, wh) => ({ groundHeight: g, layerHeight: 2, rampAdjust: 0, water, waterHeight: wh });
const [lo, hi] = terrainZRange({ width: 2, height: 2, corners: [corner(-1, false, 9), corner(5, false, 9), corner(0, true, 0.5), corner(1, false, -7)] });
check("the range runs from the lowest ground to the highest, padded", lo === -128 - CELL_Z_BELOW && hi === 640 + CELL_Z_ABOVE);

console.log(failed ? `${failed} check(s) FAILED` : "all checks passed");
process.exit(failed ? 1 : 0);
