// "Control Groups on HUD" (src/game/groupSummary.ts): whose picture stands for a group, how many it
// counts, and when its slot is lit. And the option: off until ticked, and on both Gameplay panels.
//
// Run: pnpm test game-control-groups
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const built = (...path) => require(join(REPO, ".sim-build", "src", ...path));
const { GROUP_KEYS, groupEntry } = built("game", "groupSummary.js");
const { applyHudOptions, controlGroupsOnHud } = built("ui", "hudLayout.js");
const { defaultOptions } = built("data", "options.js");

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const grunt = (id) => ({ id, priority: 7, icon: "grunt" });
const hero = (id, icon) => ({ id, priority: 9, icon });

check("the keys stand as on the keyboard, 0 last", GROUP_KEYS.join(""), "1234567890");
check("a group with nobody in it has no slot", groupEntry("2", [], new Set()), null);
check("the highest priority leads, however it was added", groupEntry("1", [grunt(4), grunt(5), hero(9, "blademaster")], new Set()),
  { key: "1", icon: "blademaster", count: 3, selected: false });
check("of two alike, the older leads", groupEntry("1", [hero(9, "far seer"), hero(3, "blademaster")], new Set()).icon, "blademaster");
check("lit while it IS the selection", groupEntry("3", [grunt(4), grunt(5)], new Set([5, 4])).selected, true);
check("…not while only part of it is selected", groupEntry("3", [grunt(4), grunt(5)], new Set([4])).selected, false);
check("…nor while it is part of a bigger selection", groupEntry("3", [grunt(4)], new Set([4, 5])).selected, false);

check("off by default", defaultOptions().controlGroupsHud, false);
check("…so the console shows none", controlGroupsOnHud(), false);
applyHudOptions({ ...defaultOptions(), controlGroupsHud: true });
check("…and live once ticked, with nothing else about the console changed", controlGroupsOnHud(), true);

// Under "Show range indicators" on both panels, with the row that used to hang there moved down.
for (const [file, next] of [["OptionsMenu.fdf", "MaxZoomLabel"], ["EscMenuOptionsPanel.fdf", "HeroStatusBarsCheckBox"]]) {
  const src = readFileSync(join(REPO, "src", "overrides", "ui", file), "utf8");
  const anchor = (frame) => new RegExp(`"${frame}"[^{]*\\{[^}]*?SetPoint \\w+, "(\\w+)"`).exec(src)?.[1];
  check(`${file}: the row hangs off Show range indicators`, anchor("ControlGroupsHudCheckBox"), "RangeIndicatorsCheckBox");
  check(`${file}: and ${next} off it`, anchor(next), "ControlGroupsHudCheckBox");
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
