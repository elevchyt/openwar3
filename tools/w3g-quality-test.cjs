// WHERE A RE-ENACTMENT STOPS BEING TRUSTED (src/w3g/quality.ts, issue #459) — the cut read
// off a driver's outcome log. Pure: logs are made here, no match is played.
//
//   node tools/w3g-quality-test.cjs        (after `tsc -p tools/tsconfig.w3g.json`)
const { join } = require("node:path");
const { qualityReport, QUALITY_DEFAULTS, Outcome } = require(join(__dirname, "..", ".w3g-build", "src", "w3g", "quality.js"));

let failed = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};

const { Ok, Refused, NoUnits, HeroGone } = Outcome;
/** One intent every `every` ms from `from` to `to`, each `pick(ms)`. */
const run = (from, to, every, pick) => {
  const out = [];
  for (let ms = from; ms < to; ms += every) out.push([ms, 1, pick(ms)]);
  return out;
};
const log = (events, endMs = 300_000, forced = []) => ({ endMs, events, forced });

// A clean match: nothing cut, all of it kept.
{
  const r = qualityReport(log(run(0, 300_000, 2000, () => Ok)));
  check("a clean re-enactment is kept whole", [r.cutMs, r.cutBy, r.keptFraction, r.errorRate], [null, null, 1, 0]);
}

// Drift from 200 s: every other order fails. The cut is the FIRST failure in the first window
// over the threshold — not the window's start, whose orders still landed.
{
  const ev = run(0, 300_000, 2000, (ms) => (ms >= 200_000 && ms % 4000 === 0 ? NoUnits : Ok));
  const r = qualityReport(log(ev));
  check("drift is cut at its first failure", [r.cutMs, r.cutBy], [200_000, "errors"]);
  check("…keeping two thirds of the match, clean", [r.keptMs, +r.keptFraction.toFixed(3), r.keptErrorRate], [200_000, 0.667, 0]);
  check("…while the whole file's rate still counts every failure", [r.orders, r.errors], [150, 25]);
}

// A scattered refusal now and then is not drift.
{
  const ev = run(0, 300_000, 2000, (ms) => (ms % 30_000 === 0 ? Refused : Ok));
  const r = qualityReport(log(ev));
  check("an occasional refusal cuts nothing", [r.cutMs, +r.errorRate.toFixed(3)], [null, 0.067]);
}

// Two refusals in a quiet minute are 100 % of it — and still not drift: too few orders.
{
  const ev = [[10_000, 1, Ok], [100_000, 1, Refused], [120_000, 1, Refused], [250_000, 1, Ok]];
  const r = qualityReport(log(ev));
  check("a quiet minute's failures cut nothing below minOrders", r.cutMs, null);
  check("…but do with minOrders lowered", qualityReport(log(ev), { minOrders: 2 }).cutMs, 100_000);
}

// A hero the original still orders and ours lost: three such orders in 30 s cut, under the
// error rate's own threshold.
{
  const ev = run(0, 300_000, 1000, () => Ok);
  ev.push([150_000, 1, HeroGone], [160_000, 1, HeroGone], [175_000, 1, HeroGone]);
  const r = qualityReport(log(ev));
  check("three orders to a hero we lost, close together, cut at the first", [r.cutMs, r.cutBy], [150_000, "hero"]);
  const spread = run(0, 300_000, 1000, () => Ok);
  spread.push([60_000, 1, HeroGone], [150_000, 1, HeroGone], [240_000, 1, HeroGone]);
  check("…spread over minutes they do not", qualityReport(log(spread)).cutMs, null);
}

// Whichever comes first cuts; a retry logged late is read back in the file's order.
{
  const ev = run(0, 300_000, 2000, (ms) => (ms >= 220_000 && ms % 4000 === 0 ? Refused : Ok));
  ev.push([100_000, 1, HeroGone], [110_000, 1, HeroGone], [115_000, 1, HeroGone]);
  ev.push([5_000, 1, Ok]); // a retry that landed later, logged under its intent's time
  const r = qualityReport(log(ev));
  check("the earlier of the two cuts wins", [r.cutMs, r.cutBy], [100_000, "hero"]);
  check("thresholds can be changed after the fact", qualityReport(log(ev), { heroGone: 4 }).cutBy, "errors");
}

check("forced deaths are reported, never a cut by themselves", (() => {
  const r = qualityReport(log(run(0, 300_000, 2000, () => Ok), 300_000, [{ player: 2, type: "Obla", aliveMs: 236_600, reviveMs: 259_600 }]));
  return [r.forcedDeaths, r.cutMs];
})(), [1, null]);
check("the defaults are the documented ones", QUALITY_DEFAULTS, { windowMs: 60_000, threshold: 0.15, minOrders: 10, heroGone: 3, heroWindowMs: 30_000 });

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall checks passed");
