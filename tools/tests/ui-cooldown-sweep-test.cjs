// The cooldown sweep on a command button and a pocket (src/ui/cooldownSweep.ts SweepClock). The rules
// tell a cooldown 20 times a second, and drawn as told a 1-second one (Test of Balance's Essence of
// Blight) went round in jumps of 18 degrees.
//
// Run: pnpm test ui-cooldown-sweep
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SweepClock, runningSweep } = require("../../.sim-build/src/ui/cooldownSweep.js");

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
}

const DRAW = 1 / 144, STEP = 1 / 20;
/** Every frame of a cooldown of `total` s, each step told up to `late` s after it was due. */
function play(total, late) {
  const c = new SweepClock(), out = [];
  for (let i = 0; ; i++) {
    const t = i * DRAW;
    let n = Math.floor(t / STEP + 1e-9);
    if (n > 0 && t - n * STEP < late * ((n * 7) % 5) / 4) n--; // this telling is still on its way
    const told = total - n * STEP;
    if (told <= 1e-9) return out;
    out.push({ t, told, left: c.run(told, t) });
  }
}

for (const late of [0, 0.03]) {
  const f = play(1, late);
  const moves = f.slice(1).map((x, i) => (f[i].left - x.left) / DRAW);
  console.log(`a 1-second cooldown at 144 fps, tellings up to ${late * 1000} ms late`);
  check("begins whole", f[0].left === 1);
  check("moves on every frame", moves.every((m) => m > 0.01), `least ${Math.min(...moves).toFixed(2)} frames' worth`);
  check("never jumps a step", Math.max(...moves) < 3.5, `most ${Math.max(...moves).toFixed(2)} frames' worth, a step is ${(STEP / DRAW).toFixed(1)}`);
  check("keeps to the rules' clock", f.every((x) => x.left <= x.told && x.left >= x.told - 0.1 - 1e-9));
}

{
  const c = new SweepClock();
  c.run(1, 0);
  c.run(1, 0.02);
  check("a stopped world holds it still", c.run(1, 0.02) === c.run(1, 0.02));
  check("a rules clock that stops telling holds it too", Math.abs(c.run(1, 9) - 0.9) < 1e-9);
  check("another cooldown begins whole", c.run(8, 9.01) === 8);
  check("a shorter one in the same slot is taken as it is", c.run(3, 9.02) === 3);
  check("the sweep is drawn from it", runningSweep(new SweepClock(), 0.5, 0.5, 0).includes("transparent 0deg 180deg"));
}

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
