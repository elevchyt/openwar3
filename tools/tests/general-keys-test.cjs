// Headless check of the player's own general keys (src/data/generalBinds.ts) and what a press of one
// comes to (src/ui/generalKeyInput.ts `meant`): the key an action was given IS the game's own key, the
// one it no longer has is dead, and no action is ever left without one.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const built = (p) => require(join(REPO, ".sim-build", "src", p));
const { GeneralBindings, GENERAL_BINDS, chordLabel, codeOf, rekeyed, saveGeneralBindings } = built("data/generalBinds.js");
const { meant } = built("ui/generalKeyInput.js");
const { applyHotkeyOptions } = built("data/hotkeys.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const says = (b, held, code) => { const m = meant(b, held, code); return m && [m.bind?.id ?? "dead", ...m.mods]; };

const b = new GeneralBindings();
check("nothing changed", [b.changed, says(b, [], "F10"), says(b, ["Ctrl"], "KeyC"), says(b, [], "KeyA")], [false, ["menu"], ["centre", "Ctrl"], null]);

check("the menu on G", b.set("menu", "KeyG"), { ok: true });
check("…G opens it, F10 is dead, and Alt+G is still the signal", [says(b, [], "KeyG"), says(b, [], "F10"), says(b, ["Alt"], "KeyG")], [["menu"], ["dead"], ["signal", "Alt"]]);
check("a key another action has is swapped with it", [b.set("quests", "F11"), b.get("allies")], [{ ok: true, swapped: "allies" }, "F9"]);
check("a card may not have that letter", [b.letterOwner("G")?.id, b.letterOwner("Q")], ["menu", null]);

b.set("group1", "KeyQ");
check("a group's key is pressed under the two modifiers", [says(b, [], "KeyQ"), says(b, ["Ctrl"], "KeyQ"), says(b, ["Shift"], "KeyQ"), says(b, ["Ctrl"], "Digit1")], [["group1"], ["group1", "Ctrl"], ["group1", "Shift"], ["dead"]]);
check("…so it takes no chord of its own", [b.set("group1", "Ctrl+KeyX").ok, b.get("group1")], [false, "KeyQ"]);
check("…nor is handed one", [b.set("centre", "Digit2").ok, b.get("group2")], [false, "Digit2"]);

check("assign on Alt", b.set("assign", "Alt"), { ok: true });
check("…Alt assigns and Ctrl does not", [says(b, ["Alt"], "KeyQ"), says(b, ["Ctrl"], "KeyQ")], [["group1", "Ctrl"], ["group1"]]);
check("two modifiers over an order trade places", [b.set("queue", "Ctrl"), b.get("subgroup"), b.get("assign")], [{ ok: true, swapped: "subgroup" }, "Shift", "Alt"]);
check("a modifier row takes a modifier", b.set("queue", "KeyX").ok, false);

check("Tab still goes back under Shift", says(b, ["Shift"], "Tab"), ["tab", "Shift"]);
check("the drag-scroll on a side button, or a key", [b.set("pan", "Mouse3").ok, b.set("up", "Mouse4").ok, b.set("pan", "KeyV").ok, says(b, [], "KeyV")], [true, false, true, ["pan"]]);
check("a key held to talk is refused", b.set("alert", "Slash").ok, false);

{
  // Shift queues an order and the camera goes on moving under it, on the player's own keys as on the arrows.
  const c = new GeneralBindings();
  check("Shift + an arrow scrolls, and stays Shift", says(c, ["Shift"], "ArrowUp"), ["up", "Shift"]);
  c.set("up", "KeyV");
  check("…and so does Shift + the key it was given", says(c, ["Shift"], "KeyV"), ["up", "Shift"]);
  check("…whose arrow is dead with Shift as without", [meant(c, ["Shift"], "ArrowUp").bind, meant(c, [], "ArrowUp").bind], [null, null]);
}
check("the store holds what changed and reads back", new GeneralBindings(JSON.parse(JSON.stringify(b))).same(b), true);
check("…and two actions on one key is no store at all", new GeneralBindings({ quests: "KeyG", menu: "KeyG" }).changed, false);
check("every action has a key of its own, whatever was swapped", new Set(GENERAL_BINDS.map((x) => `${x.context ?? ""}|${b.get(x.id)}`)).size, GENERAL_BINDS.length);
b.set("menu", "F10");
check("putting one back", [b.get("menu"), b.letterOwner("G")], ["F10", null]);

check("the keypad with Num Lock off is the arrows", [codeOf({ key: "ArrowUp", code: "Numpad8" }), codeOf({ key: "8", code: "Numpad8" }), codeOf({ key: "-", code: "Slash" })], ["ArrowUp", "Numpad8", "Minus"]);
check("how a chord is printed", ["Ctrl+KeyC", "Numpad7", "ArrowUp", "Digit0", "Mouse3"].map(chordLabel), ["Ctrl+C", "Num 7", "↑", "0", "Mouse 4"]);

const own = new GeneralBindings();
own.set("menu", "Ctrl+KeyE");
saveGeneralBindings(own);
const menu = "Menu (|Cfffed312F10|R)";
check("the game's strings keep their own key off the Custom rung", rekeyed(menu), menu);
applyHotkeyOptions({ hotkeys: "custom" });
check("…and print the player's on it", [rekeyed(menu), rekeyed("Set Ally Color Mode (|Cfffed312Alt-A|R)")], ["Menu (|Cfffed312Ctrl-E|R)", "Set Ally Color Mode (|Cfffed312Alt-A|R)"]);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
