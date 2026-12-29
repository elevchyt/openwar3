// A crit's number and a "miss" STAY where they went up (src/render/textTags.ts, textAnchor): riding
// the unit, they pointed out a Blademaster who had just Wind Walked away under one. A credit is on
// its owner's screen alone and still follows.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { CombatTextTags, TextTagOverlay, textAnchor } = require(join(REPO, ".sim-build", "src", "render", "textTags.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `  got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
}

// Just enough of a page for the overlay to write its transforms into.
const made = [];
global.document = {
  createElement: () => {
    const el = { style: {}, className: "", innerHTML: "", appendChild() {}, remove() {} };
    made.push(el);
    return el;
  },
};
const unit = { x: 100, y: 100, flyHeight: 0 };
const ctx = { uiScale: 0, stepLag: 0, groundHeight: () => 0, unitAt: () => unit, visible: () => true, project: (x, y, z) => ({ x, y: y - z }) };

/** Where the text is drawn when it goes up, and after its unit has walked 500 away. */
function drawn(kind, flyHeight = 0) {
  Object.assign(unit, { x: 100, y: 100, flyHeight });
  const tags = new CombatTextTags();
  const overlay = new TextTagOverlay({ appendChild() {} });
  const a = textAnchor(kind, 7, flyHeight);
  tags.spawn({ text: "x", color: 0xffffffff, x: unit.x, y: unit.y, z: 0 + a.lift, followUnit: a.followUnit });
  overlay.update(tags.live, ctx);
  const at = () => made[made.length - 1].style.transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px/).slice(1).map(Number);
  const first = at();
  unit.x += 500;
  overlay.update(tags.live, ctx);
  return [first, at()];
}

check("a miss stays where it went up", drawn("miss"), [[100, 100], [100, 100]]);
check("so does a crit's number", drawn("crit"), [[100, 100], [100, 100]]);
check("over a flyer it keeps the height the body was at", drawn("crit", 240), [[100, -140], [100, -140]]);
check("a gold credit still rides its unit", drawn("gold"), [[100, 100], [600, 100]]);

if (failed) { console.log(`\ntext anchor: ${failed} check(s) FAILED`); process.exit(1); }
console.log("\ntext anchor: ok");
