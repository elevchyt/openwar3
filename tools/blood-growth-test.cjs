// The size a Bloodlust draws its unit at (src/game/bloodGrowth.ts): up over half a second, down
// over half a second when it runs out, and back at once when it is taken off.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { stepBloodGrowth, bloodScale } = require(join(REPO, ".sim-build", "src", "game", "bloodGrowth.js"));

let failed = 0;
function check(what, got, want) {
  const ok = Math.abs(got - want) < 1e-6;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  want ${want}, got ${got}`}`);
}
const DT = 0.05;
/** A unit wearing a Bloodlust of `secs`, its record refreshed only every `every` frames. */
function unit(secs, every = 1) {
  let g, left = secs, seen = [{ group: "bloodlust", timeLeft: secs }], n = 0;
  return {
    run(t) {
      for (let i = 0; i < Math.round(t / DT); i++) {
        left -= DT;
        if (++n % every === 0) seen = left > 1e-9 ? [{ group: "bloodlust", timeLeft: left }] : [];
        g = stepBloodGrowth(g, seen, DT);
      }
      return bloodScale(g);
    },
    strip() { left = 0; seen = []; g = stepBloodGrowth(g, seen, DT); return bloodScale(g); },
  };
}
check("a unit without one is its own size", bloodScale(stepBloodGrowth(undefined, [], DT)), 1);
const a = unit(10);
check("half way up at a quarter of a second", a.run(0.25), 1.125);
check("x1.25 at half a second", a.run(0.25), 1.25);
check("…and no more", a.run(5), 1.25);
check("dispelled or stolen: its own size at once", a.strip(), 1);
const b = unit(2);
check("grown to the end of its time", b.run(1.95), 1.25);
check("run out: half way down a quarter of a second on", b.run(0.25), 1.125);
check("…and its own size after the half second", b.run(0.25), 1);
const c = unit(2, 3); // a LAN client: a snapshot every third frame
c.run(2.1);
check("a client reads a run-out the same way", c.run(0.1) > 1 && c.run(1) === 1 ? 1 : 0, 1);
const d = unit(10, 3);
d.run(2);
check("…and a strip", d.strip(), 1);

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
