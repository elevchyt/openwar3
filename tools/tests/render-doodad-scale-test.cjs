// A doodad's scale is applied along the MAP's axes, after its rotation (src/render/doodadScale.ts).
// Pinned on the shape that proved it: Direct Strike's build-area outline, a 60 x 60 wall cap
// stretched 18.5 x 0.25 and turned a quarter-turn, which must still run along world X.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { worldAxisScale, DoodadScale } = require(join(REPO, ".sim-build", "src", "render", "doodadScale.js"));

let failed = 0;
const round = (v) => v.map((x) => Math.round(x * 1000) / 1000);
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

check("unturned: the scale is the scale", round(worldAxisScale(18.5, 0.25, 0)), [18.5, 0.25]);
check("a quarter-turn swaps it, so the stretch stays on world X", round(worldAxisScale(18.5, 0.25, Math.PI / 2)), [0.25, 18.5]);
check("…either way round", round(worldAxisScale(0.25, 28, -Math.PI / 2)), [28, 0.25]);
check("a half-turn changes nothing", round(worldAxisScale(3, 1, Math.PI)), [3, 1]);
check("even X and Y are left alone at any angle", round(worldAxisScale(1.5, 1.5, Math.PI / 4)), [1.5, 1.5]);

const quatZ = (t) => new Float32Array([0, 0, Math.sin(t / 2), Math.cos(t / 2)]);
const doodad = (sx, sy, t, id = "LTw0") => ({
  instance: { localRotation: quatZ(t), localScale: new Float32Array([sx, sy, 0.01]) },
  row: { string: (c) => (c === "doodid" ? id : undefined) },
});
const dest = { ...doodad(4, 1, Math.PI / 2), row: { string: (c) => (c === "destructableid" ? "LTlt" : undefined) } };
const list = [doodad(18.5, 0.25, Math.PI / 2), dest];
const pass = new DoodadScale();
pass.update(list);
check("a doodad is rescaled", round([...list[0].instance.localScale]), [0.25, 18.5, 0.01]);
check("a destructable is not", round([...dest.instance.localScale]), [4, 1, 0.01]);
list.push(doodad(0.25, 28, -Math.PI / 2));
pass.update(list);
check("each doodad once: the first is not swapped back", round([...list[0].instance.localScale]), [0.25, 18.5, 0.01]);
check("…and one that arrived later is taken", round([...list[2].instance.localScale]), [28, 0.25, 0.01]);

console.log(failed ? `\n${failed} failure(s).` : "\nAll doodad scale checks passed.");
process.exit(failed ? 1 : 0);
