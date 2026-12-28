// The cursor a match puts under the pointer (src/ui/pointerCursor.ts): which one wins, and that it
// is only ever written onto ONE element. A body-wide rule cost a style recalc of the whole HUD,
// 31–41 ms on the dev box, every time an order was armed.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { PointerCursor, pointerCursorFor } = require("../../.sim-build/src/ui/pointerCursor.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

const state = (o) => ({ cinematic: false, replaced: false, armed: "", map: "", ...o });
check("nothing armed or hovered leaves the gauntlet", pointerCursorFor(state({}), true), "");
check("the hover hand is the map's", pointerCursorFor(state({ map: "hand" }), true), "hand");
check("...and never the console's", pointerCursorFor(state({ map: "hand" }), false), "");
check("an armed order's reticle is worn over the console", pointerCursorFor(state({ armed: "teal" }), false), "teal");
check("over a target on the map it is tinted", pointerCursorFor(state({ armed: "teal", map: "red" }), true), "red");
check("...and stays teal over the console", pointerCursorFor(state({ armed: "teal", map: "red" }), false), "teal");
check("the chevron or a carried item takes the pointer's place", pointerCursorFor(state({ replaced: true, armed: "teal", map: "red" }), true), "none");
check("a cinematic leaves it to the stylesheet", pointerCursorFor(state({ cinematic: true, replaced: true, armed: "teal" }), true), "");

const el = () => {
  const e = { cursor: "", writes: 0, style: {} };
  e.style.setProperty = (n, v, p) => { e.writes++; e.cursor = `${n}:${v}:${p}`; };
  e.style.removeProperty = () => { e.writes++; e.cursor = ""; return ""; };
  return e;
};
const map = el(), button = el(), c = new PointerCursor();
c.wear(map, "teal");
check("it outranks the gauntlet's own !important rule", map.cursor, "cursor:teal:important");
for (let i = 0; i < 100; i++) c.wear(map, "teal");
check("asked every frame, it is written once", map.writes, 1);
c.wear(button, "teal");
check("crossing to a button takes it off the map", [map.cursor, button.cursor], ["", "cursor:teal:important"]);
c.wear(button, "");
check("disarmed, nothing wears one", [map.cursor, button.cursor], ["", ""]);
c.wear(map, "red");
c.wear(null, "red");
check("a pointer over nothing takes it off too", map.cursor, "");
c.wear(map, "red");
c.clear();
check("clear leaves no element styled", map.cursor, "");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
