// THE TWO-FINGER CAMERA (src/render/touchCamera.ts, docs/android.md): each finger keeps its own
// point of the ground, within the limits the mouse has, and at a limit they slip as little as can be.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { touchRay, touchProject, solveTouchCamera } = require(join(REPO, ".sim-build", "src", "render", "touchCamera.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

const lens = { left: 40, top: 10, width: 900, height: 420, pitch: (56 * Math.PI) / 180, yaw: Math.PI / 2, fov: Math.PI / 4, aspect: 900 / 420 };
const MIN = 700;

/** Put two fingers down at `from` on a camera at (0, 0, distance), move them to `to`. */
function gesture(from, to, { distance = 1650, max = 2400, l = lens } = {}) {
  const anchors = from.map(([x, y]) => touchRay(l, x, y).map((v) => v * distance));
  const view = solveTouchCamera(l, anchors, to, MIN, max);
  const slip = anchors.map((a, i) => {
    const p = touchProject(l, a[0], a[1], view.x, view.y, view.distance);
    return [p[0] - to[i][0], p[1] - to[i][1]];
  });
  return { ...view, slip, worst: Math.max(...slip.map((s) => Math.hypot(...s))) };
}
const px = (g) => `${g.worst.toFixed(2)} px at ${g.distance.toFixed(0)}`;

{
  const p = touchRay(lens, 300, 200);
  const back = touchProject(lens, p[0] * 1650 + 50, p[1] * 1650 - 70, 50, -70, 1650);
  check("a ray and its projection are each other's inverse", Math.hypot(back[0] - 300, back[1] - 200) < 1e-6);
}
{
  const g = gesture([[300, 200], [600, 220]], [[300, 200], [600, 220]]);
  check("fingers that have not moved leave the camera where it was", Math.hypot(g.x, g.y) < 0.01 && Math.abs(g.distance - 1650) < 0.01);
}
for (const [name, from, to] of [
  ["a pan", [[300, 200], [600, 220]], [[400, 170], [700, 190]]],
  ["a pinch in", [[200, 200], [700, 200]], [[270, 200], [630, 200]]],
  ["a spread", [[350, 200], [550, 200]], [[250, 200], [650, 200]]],
  ["an upright pinch", [[450, 120], [450, 320]], [[450, 150], [450, 290]]],
]) {
  const g = gesture(from, to);
  check(`${name}: each finger keeps its ground`, g.worst < 3, px(g));
}
{
  const yawed = { ...lens, yaw: 0.7 };
  const g = gesture([[300, 200], [600, 200]], [[330, 220], [570, 220]], { l: yawed });
  check("…and with the view swung round", g.worst < 3, px(g));
}
{
  const out = gesture([[100, 200], [800, 200]], [[430, 200], [470, 200]]);
  check("a pinch never zooms past the far limit", out.distance === 2400, `${out.distance}`);
  const near = gesture([[400, 200], [500, 200]], [[50, 200], [900, 200]]);
  check("…nor a spread past the near one", near.distance === MIN, `${near.distance}`);
}
{
  // A match opens ON the far limit, so this is what most first gestures are: a pan whose fingers
  // drift together a little. It must still pan.
  const g = gesture([[200, 130], [600, 300]], [[320, 130], [700, 300]], { distance: 2400 });
  check("a pan at the far limit still pans", g.distance === 2400 && Math.abs(g.x) > 100, `x ${g.x.toFixed(0)}`);
  // The least slip there is at that distance: no nudge of the focus brings the fingers closer.
  const anchors = [[200, 130], [600, 300]].map(([x, y]) => touchRay(lens, x, y).map((v) => v * 2400));
  const to = [[320, 130], [700, 300]];
  const cost = (dx, dy) => anchors.reduce((acc, a, i) => {
    const p = touchProject(lens, a[0], a[1], g.x + dx, g.y + dy, 2400);
    return acc + (p[0] - to[i][0]) ** 2 + (p[1] - to[i][1]) ** 2;
  }, 0);
  const here = cost(0, 0);
  check("…with the least slip that distance allows", [[5, 0], [-5, 0], [0, 5], [0, -5]].every(([dx, dy]) => cost(dx, dy) > here), px(g));
}
{
  const g = gesture([[300, 200], [600, 200]], [[350, 120], [550, 290]]);
  check("a twist is answered with a finite view", [g.x, g.y, g.distance].every(Number.isFinite), px(g));
  check("two fingers on one point have no answer", solveTouchCamera(lens, [[0, 0], [100, 0]], [[300, 200], [300, 200]], MIN, 2400) === null);
}

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll touch camera checks passed.");
process.exit(failures ? 1 : 0);
