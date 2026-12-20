// The fog mask's world → texture mapping (src/render/fogOverlay.ts cornerTexParams).
//
// The mask holds one texel per terrain CORNER. The veil mesh carries each corner's value exactly
// and the GPU interpolates it across the cell; the cliff shader, the water sheet and the model
// shader's boundary tint instead sample the texture at a fragment's world XY under LINEAR
// filtering. The two must read the same number everywhere, or a cliff tile beside veiled ground
// is a hard-edged square of another brightness — Human09's opening had a staircase of them along
// the cliffs at the unplayable border, where the old mapping was nearly half a cell off.
//
// This emulates GL's LINEAR + CLAMP_TO_EDGE sampling over a per-corner field and checks it
// against plain bilinear interpolation of the corners.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { cornerTexParams } = require(join(REPO, ".sim-build", "src", "render", "fogOverlay.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${!ok && detail ? `\n        ${detail}` : ""}`);
}

const CELL = 128;
const W = 129, H = 161; // Human09's corner grid
const origin = [-8192, -8192];
// A field with a sharp feature near the map's edge (a one-cell ramp, like the border's floor).
const field = new Float64Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) field[y * W + x] = x < 9 ? 0.9 : x === 9 ? 0.45 : (Math.sin(x * 0.7) + Math.cos(y * 0.3)) * 0.25 + 0.5;

const at = (x, y) => field[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
/** GL LINEAR, CLAMP_TO_EDGE: texel centres at (i + 0.5) / size. */
function sampleLinear(u, v) {
  const tx = u * W - 0.5, ty = v * H - 0.5;
  const x0 = Math.floor(tx), y0 = Math.floor(ty);
  const fx = tx - x0, fy = ty - y0;
  return at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
}
/** What the corners say at a world point: bilinear inside its cell. */
function cornersAt(wx, wy) {
  const gx = (wx - origin[0]) / CELL, gy = (wy - origin[1]) / CELL;
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = gx - x0, fy = gy - y0;
  return at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
}
function worst(params) {
  let err = 0;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 20000; i++) {
    const wx = origin[0] + rnd() * (W - 1) * CELL, wy = origin[1] + rnd() * (H - 1) * CELL;
    const u = (wx - params[0]) * params[2], v = (wy - params[1]) * params[3];
    err = Math.max(err, Math.abs(sampleLinear(u, v) - cornersAt(wx, wy)));
  }
  return err;
}

const p = cornerTexParams(origin, W, H);
for (const i of [0, 8, 64, 128]) {
  const u = (origin[0] + i * CELL - p[0]) * p[2];
  check(`corner ${i} lands on its texel's centre`, Math.abs(u * W - 0.5 - i) < 1e-6, `texel ${u * W - 0.5}`);
}
const e = worst(p);
check("the shaders' sample agrees with the veil's corners everywhere", e < 1e-5, `worst ${e}`);
// …and the old mapping (corner i at i / (W - 1)) did not, which is the bug this pins.
const old = [origin[0], origin[1], 1 / ((W - 1) * CELL), 1 / ((H - 1) * CELL)];
check("(the old mapping was a visible step off near the edge)", worst(old) > 0.05, `worst ${worst(old)}`);

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
