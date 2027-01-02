// A body leans with the slope it stands on, as far as its row lets it (src/render/slopeLean.ts).
//
// Run: pnpm test slope-lean
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { leanQuat, slopeUnder, DEG } = require(join(REPO, ".sim-build", "src", "render", "slopeLean.js"));

let failed = 0;
function check(what, ok, detail) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  got ${JSON.stringify(detail)}`}`);
}
/** `v` turned by the quaternion. */
function turn([x, y, z, w], [a, b, c]) {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}
const near = (a, b, e = 1e-5) => Math.abs(a - b) < e;
const q = new Float32Array(4), slope = [0, 0];
const hill = (x, y) => 0.3 * x - 0.4 * y + 17;

slopeUnder(hill, 500, -200, 50, slope);
check("the slope of a plane", near(slope[0], 0.3) && near(slope[1], -0.4), slope);
slopeUnder((x) => (x > 30 ? 200 : 0), 0, 0, 50, slope);
check("a ledge beside it is an edge, not a slope", slope[0] === 0 && slope[1] === 0, slope);

leanQuat(q, 1.1, 0, 0, 1, 1);
check("on the level it is the facing alone", q[0] === 0 && q[1] === 0 && near(q[2], Math.sin(0.55)) && near(q[3], Math.cos(0.55)), [...q]);

let worst = 0, side = 0;
for (let f = -3; f < 3.2; f += 0.37) {
  leanQuat(q, f, 0.3, -0.4, 90 * DEG, 0);
  // Nose and tail both on the hill, and the heading kept.
  const nose = turn(q, [50, 0, 0]);
  worst = Math.max(worst, Math.abs(nose[2] - (hill(nose[0], nose[1]) - 17)), Math.abs(Math.atan2(nose[1], nose[0]) - f));
  leanQuat(q, f, 0.3, -0.4, 0, 90 * DEG);
  const left = turn(q, [0, 50, 0]);
  side = Math.max(side, Math.abs(left[2] - (hill(left[0], left[1]) - 17)));
}
check("facing any way, the nose lies along the hill and the heading is kept", worst < 1e-3, worst);
check("…and so does its side", side < 1e-3, side);

leanQuat(q, 0, 1, 0, 10 * DEG, 10 * DEG);
check("no further than its own limit", near(Math.asin(turn(q, [1, 0, 0])[2]) / DEG, 10, 1e-3), turn(q, [1, 0, 0]));
leanQuat(q, 0, 1, 1, 0, 0);
check("and not at all with none", turn(q, [0, 0, 1])[2] === 1, [...q]);

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall slope checks passed");
