// Headless check of where a shop's wares sit on the command card (src/data/shopSlots.ts).
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { shopWareSlots } = require(join(REPO, ".sim-build", "src", "data", "shopSlots.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
const at = (col, row) => col + row * 4;

/** `wants` in the order the wares came; the answer in the same order, -1 for one off the card. */
const seats = (wants, { listed = 0, held = [], was } = {}) => {
  const wares = wants.map((want, i) => ({ id: `i${i}`, want }));
  const out = shopWareSlots({ wares, listed, held, was });
  return wares.map((w) => out.get(w.id) ?? -1);
};

// Test of Balance v1.30, the pillar's card read off the real client. In the order the script stocks
// it: Vampiric Potion (names no cell), Acorn (0,0), Ring of Regeneration and the Roast (none), four
// wares that all name 0,1, and a Tome that names 0,2 — where Essence of Blight already is.
check("the Sacred Pillar's card is the real client's",
  seats([-1, 0, -1, -1, 4, 4, 4, 4, at(0, 2)], { held: [at(0, 2)] }), [0, 1, 2, 3, 4, 5, 6, 7, at(1, 2)]);
// The same pillar's DRAFT: seven heroes at 2,2 and one at 0,2 fill rows two and three, top row empty.
for (const z of [0, 3, 7]) {
  const wants = Array(8).fill(at(2, 2)); wants[z] = at(0, 2);
  check(`the draft leaves the top row empty (the 0,2 hero stocked at ${z})`, seats(wants).sort((a, b) => a - b), [4, 5, 6, 7, 8, 9, 10, 11]);
}
check("a lost cell sends the ware on from there, not back to the corner", seats([5, 5]), [5, 6]);
check("…and back from there only past the end of the card", seats([10, 10, 10, 10]), [10, 11, 9, 8]);
check("a short shelf leaves the ability its corner too", seats([at(0, 2)], { held: [at(0, 2)] })[0] !== at(0, 2), true);
// The Goblin Merchant's own list ([ngme] Sellitems with ItemFunc's Buttonpos): put out together, so
// the Circlet (cnob) has its 0,0 although the Boots (bspd, no cell) are listed before it.
check("a shop type's own list seats the wares that name a cell first",
  seats([6, -1, 3, 8, 1, 0, 7, 10, 9, -1, -1], { listed: 11 }), [6, 2, 3, 8, 1, 0, 7, 10, 9, 4, 5]);
check("…and what a script adds to it comes after", seats([0, -1, 1], { listed: 2 }), [0, 1, 2]);
check("a ware stays where it is when another leaves the shelf", seats([0], { was: new Map([["i0", 1]]) }), [1]);
check("…unless an ability has taken the cell", seats([0], { was: new Map([["i0", 1]]), held: [1] }), [0]);
check("twelve wares fill the card, corner and all (issue #455)", seats(Array(12).fill(0), { listed: 12 }).sort((a, b) => a - b), [...Array(12).keys()]);
check("a ware with no room left is off the card", seats(Array(12).fill(-1), { held: [11] })[11], -1);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall shop slot checks passed");
process.exit(failed ? 1 : 0);
