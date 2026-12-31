// Which worker of a selected GROUP raises the next building (src/game/buildShare.ts).
//
// Reported beside a video of the original: five Wisps selected and five buildings placed are five
// Wisps at work, with Shift held or without. Ours gave every order to the first Wisp, so without
// Shift each building took the last one's place, and with it one Wisp had a queue of five.
//
// Run: node tools/run-tests.mjs sim build-share
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { nextBuilder } = require(join(REPO, ".sim-build", "src", "game", "buildShare.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

const worker = (id, over = {}) => ({ id, hp: 120, buildPending: null, constructing: 0, insideBuild: false, inMine: false, inBurrow: false, devouredBy: 0, vanished: false, hidden: false, orderQueue: [], ...over });
/** Place `n` buildings one after another, as the page does, and say who got each. */
function place(group, n, queued, leader = group[0].id) {
  const got = [];
  for (let i = 0; i < n; i++) {
    const id = nextBuilder(group, leader, queued);
    got.push(id);
    const u = group.find((w) => w.id === id);
    if (!queued) { u.orderQueue = []; u.buildPending = { defId: "emow" }; }
    else if (u.buildPending) u.orderQueue.push({ kind: "buildnew" });
    else u.buildPending = { defId: "emow" };
  }
  return got;
}
const five = () => [1, 2, 3, 4, 5].map((id) => worker(id));

check("five buildings, five Wisps", place(five(), 5, false), [1, 2, 3, 4, 5]);
check("…with Shift held too", place(five(), 5, true), [1, 2, 3, 4, 5]);
check("the one the card is showing goes first", place(five(), 5, false, 3), [3, 1, 2, 4, 5]);
check("with Shift, a sixth and seventh go behind whoever has the fewest", place(five(), 7, true), [1, 2, 3, 4, 5, 1, 2]);
check("without it, a sixth is the leader's and replaces its own", place(five(), 6, false), [1, 2, 3, 4, 5, 1]);
check("a worker alone takes them all", place([worker(9)], 3, true), [9, 9, 9]);

const busy = [worker(1, { constructing: 40 }), worker(2, { orderQueue: [{ kind: "buildnew" }] }), worker(3, { orderQueue: [{ kind: "move" }] })];
check("one hammering, or with a building queued, is not free; one with a walk queued is", nextBuilder(busy, 1, false), 3);
const inside = [worker(1, { constructing: 40, insideBuild: true }), worker(2, { buildPending: { defId: "obar" } })];
check("a Peon inside its building is never asked", [nextBuilder(inside, 1, false), nextBuilder(inside, 1, true)], [2, 2]);
check("…nor one in a mine, nor a dead one", nextBuilder([worker(1, { inMine: true }), worker(2, { hp: 0 }), worker(3)], 1, false), 3);
check("nobody to ask", nextBuilder(inside.slice(0, 1), 1, false), null);

console.log(failed ? `\nBuild share: ${failed} FAILED` : "\nBuild share: OK");
process.exit(failed ? 1 : 0);
