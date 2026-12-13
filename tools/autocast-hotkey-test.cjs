// Alt + an autocast ability's hotkey switches its autocast (data/hotkeys.ts autocastButton). What
// this pins is which BUTTON the chord names, and that it names none wherever Alt + letter already
// means something else and no autocast wears that letter.
//
// Run: node tools/autocast-hotkey-test.cjs
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { autocastButton, applyHotkeyOptions } = require(join(REPO, ".sim-build", "src", "data", "hotkeys.js"));

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
};
const press = (key, code, o = {}) => ({ altKey: true, ctrlKey: false, metaKey: false, key, code, ...o });
const alt = (e, card) => autocastButton(e, card)?.altId ?? null;

// A Sea Witch's card: Frost Arrows on R at 1,2 beside a plain order and a plain spell.
const card = [
  { row: 0, col: 0, hotkey: "M" },
  { row: 2, col: 0, hotkey: "F" },
  { row: 2, col: 1, hotkey: "R", altId: "autocast:AHca" },
  { row: 2, col: 3, hotkey: "T" },
];

console.log("Legacy and Custom: the letter on the button");
for (const hotkeys of ["legacy", "custom"]) {
  applyHotkeyOptions({ hotkeys });
  check(`${hotkeys}: Alt+R is Frost Arrows'`, alt(press("r", "KeyR"), card), "autocast:AHca");
  check(`${hotkeys}: …with Shift or Caps Lock too`, alt(press("R", "KeyR"), card), "autocast:AHca");
  check(`${hotkeys}: …and where Alt composes a character (macOS)`, alt(press("®", "KeyR"), card), "autocast:AHca");
  check(`${hotkeys}: plain R is not the switch`, alt(press("r", "KeyR", { altKey: false }), card), null);
  check(`${hotkeys}: nor is Ctrl+Alt+R (AltGr)`, alt(press("r", "KeyR", { ctrlKey: true }), card), null);
  check(`${hotkeys}: a button with no autocast does not answer, so Alt+T stays the minimap's`, alt(press("t", "KeyT"), card), null);
}

console.log("Grid: the button's place");
applyHotkeyOptions({ hotkeys: "grid" });
check("Alt+X (row 2, column 1) is Frost Arrows'", alt(press("x", "KeyX"), card), "autocast:AHca");
check("…its letter no longer is, so Alt+R stays the minimap's", alt(press("r", "KeyR"), card), null);

console.log("a button that cannot be pressed has no key");
applyHotkeyOptions({ hotkeys: "legacy" });
check("greyed", alt(press("r", "KeyR"), [{ ...card[2], disabled: true }]), null);
check("passive", alt(press("r", "KeyR"), [{ ...card[2], passive: true }]), null);

console.log(failed ? `\nautocast hotkey: ${failed} FAILED` : "\nautocast hotkey: all checks passed");
process.exit(failed ? 1 : 0);
