// TOOLTIP VALUE REFERENCES ROUND DOWN (src/data/tipRefs.ts, issue #447).
//
// Hive "Game & Editor — Facts Megathread" fact 34, measured on Reforged 3.0.x: a `<ID,Field>`
// placeholder drops its fraction rather than rounding it, `,%` prints the value × 100 and `,.`
// one decimal. The three examples are the issue's own: the Warsong Battle Drums' 0.075 reads 7%
// (issue #196 had printed 7.5%), Call to Arms' Dur1 of 42.5 reads 42, a DataB of 2.5 reads 2.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".sim-build");
require("node:fs").writeFileSync(join(BUILD, "package.json"), '{"type":"commonjs"}');
const { resolveTipRefs } = require(join(BUILD, "src", "data", "tipRefs.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

/** A rank of an ability row: `data` is DataA..DataI. */
const rank = (data, duration = 0) => ({ data, duration, heroDuration: 0, cost: 0, cooldown: 0, area: 0, castRange: 0, castTime: 0 });
const abilities = new Map([
  ["AIwd", { levelData: [rank([0.075])] }],
  ["Amil", { levelData: [rank([], 42.5)] }],
  ["AHhb", { levelData: [rank([0, 2.5])] }],
  ["AHad", { levelData: [rank([1.5]), rank([3]), rank([4.5])] }],
  ["AIsp", { levelData: [rank([0.6, 0.29, 0.57])] }],
  ["AEsh", { levelData: [rank([], 15.1)] }],
  ["Aneg", { levelData: [rank([-2.5, 0.26])] }],
]);
const tables = { abilities, items: new Map(), units: new Map(), upgrades: new Map() };
const tip = (s) => resolveTipRefs(s, tables);

console.log("round down (fact 34)");
check("the Warsong Battle Drums' 0.075 is 7%, not 7.5% or 8%", tip("<AIwd,DataA1,%>%"), "7%");
check("Call to Arms' 42.5 seconds read 42", tip("<Amil,Dur1>"), "42");
check("a DataB of 2.5 reads 2", tip("<AHhb,DataB1>"), "2");
check("Shadow Meld's 15.1 reads 15", tip("<AEsh,Dur1>"), "15");
check("a percent that lands whole stays whole (0.6, 0.29, 0.57)", tip("<AIsp,DataA1,%> <AIsp,DataB1,%> <AIsp,DataC1,%>"), "60 29 57");
check("a negative drops its fraction toward zero", tip("<Aneg,DataA1>"), "-2");

console.log("one decimal under `,.`");
check("Devotion Aura's +1.5 / +3 / +4.5", tip("<AHad,DataA1,.> <AHad,DataA2,.> <AHad,DataA3,.>"), "1.5 3 4.5");
check("a second decimal is dropped, not rounded", tip("<Aneg,DataB1,.>"), "0.2");

console.log("unknown references");
check("a row no table knows prints nothing", tip("[<Acyc,DataC1>]"), "[]");

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall tooltip reference checks passed");
