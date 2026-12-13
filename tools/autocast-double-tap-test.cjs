// A double tap of an autocast ability's hotkey switches its autocast (data/hotkeys.ts). What this
// pins is which pairs of presses are one, and above all which are not: the first tap has already
// cast, so two quick casts must never read as the switch.
//
// Run: node tools/autocast-double-tap-test.cjs
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { autocastTap, isAutocastDoubleTap, DOUBLE_TAP_MS } = require(join(REPO, ".sim-build", "src", "data", "hotkeys.js"));

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
};

const arrows = { id: "ability:AHca", altId: "autocast:AHca" };
const first = autocastTap(arrows, "KeyR", true, 1000); // R: the reticle is up

console.log("Frost Arrows, R then R");
check("a quick second R is the switch", isAutocastDoubleTap(first, "KeyR", true, 1200), true);
check("…and it runs the button's right click", first.altId, "autocast:AHca");
check("a slow one is not", isAutocastDoubleTap(first, "KeyR", true, 1000 + DOUBLE_TAP_MS), false);
check("another key is not", isAutocastDoubleTap(first, "KeyT", true, 1200), false);
check("R, click, R is two casts: the reticle has been spent", isAutocastDoubleTap(first, "KeyR", false, 1200), false);
check("with nothing pressed before it, R is a first tap", isAutocastDoubleTap(null, "KeyR", true, 1200), false);

console.log("an ability with no target (Raise Dead) puts up no reticle, and doubles all the same");
check("R, R", isAutocastDoubleTap(autocastTap({ id: "ability:Arai", altId: "autocast:Arai" }, "KeyR", false, 1000), "KeyR", false, 1200), true);

console.log("buttons with nothing to double");
check("a plain spell", autocastTap({ id: "ability:AHtb" }, "KeyT", true, 1000), null);
check("a stance, whose one press is the switch", autocastTap({ id: "autocast:Adef", altId: "autocast:Adef" }, "KeyD", false, 1000), null);

console.log(failed ? `\nautocast double tap: ${failed} FAILED` : "\nautocast double tap: all checks passed");
process.exit(failed ? 1 : 0);
