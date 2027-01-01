// "Show range indicators" (src/game/rangeIndicator.ts): the radius each KIND of ability is given,
// read off the install's own rows, and the ones that must have no circle at all.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const stock = require("../stock-world.cjs").openStockWorld();
if (!stock) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const { abilityReach, applyRangeIndicatorOptions, rangeIndicatorsOn } = stock.load("game", "rangeIndicator.js");
const { defaultOptions } = stock.load("data", "options.js");

const HULL = 32;
const WEAPON = 600;
const row = (id) => {
  const def = stock.abilities.get(id);
  if (!def) throw new Error(`no ability row ${id}`);
  return def;
};
const reach = (id, rank = 1, pressed = false) => abilityReach(row(id), rank, { radius: HULL, weaponRange: WEAPON }, pressed);

console.log("the checkbox");
stock.check("off by default", defaultOptions().rangeIndicators, false);
applyRangeIndicatorOptions({ ...defaultOptions(), rangeIndicators: true });
stock.check("…and live once ticked", rangeIndicatorsOn(), true);

console.log("aimed: Rng1 from the hull");
stock.check("Storm Bolt", reach("AHtb"), row("AHtb").levelData[0].castRange + HULL);
stock.check("Blizzard", reach("AHbz"), row("AHbz").levelData[0].castRange + HULL);
stock.check("Staff of Sanctuary", reach("ANsa", 1, true), row("ANsa").levelData[0].castRange + HULL);
stock.check("Wand of Illusion", reach("AIil", 1, true), row("AIil").levelData[0].castRange + HULL);
stock.check("Searing Arrows is the bow's own range", reach("AHfa"), WEAPON + HULL);
stock.check("Blink is its DataA at each rank", [1, 2, 3].map((r) => reach("AEbl", r)), row("AEbl").levelData.slice(0, 3).map((l) => l.data[0]));
stock.check("a Moon Well is its Area1", reach("Ambt"), row("Ambt").levelData[0].area + HULL);

console.log("pressed: Area1 round the caster");
stock.check("Thunder Clap", reach("AHtc", 3), row("AHtc").levelData[2].area);
stock.check("Scroll of Regeneration", reach("AIsl", 1, true), 600);
stock.check("…which is no circle as a mere passive", reach("AIsl"), 0);

console.log("passive: an aura and a detector");
stock.check("Devotion Aura", reach("AHad"), 900);
stock.check("Magic Sentry", reach("Adts"), row("Adts").levelData[0].castRange);

console.log("no circle");
for (const [id, what] of [
  ["AOfs", "Far Sight"], ["AHmt", "Mass Teleport"], ["AIta", "Crystal Ball"], ["AItp", "Town Portal (its halls are ringed instead)"],
  ["AHwe", "Water Elemental"], ["AOmi", "Mirror Image"], ["AHav", "Avatar"], ["AHds", "Divine Shield"], ["ANlm", "Lava Spawn"],
  ["AHbh", "Bash"], ["Arep", "Repair"], ["Ahar", "Harvest"], ["Aloa", "Load"], ["Acan", "Cannibalize"],
]) stock.check(what, reach(id, 1, row(id).isItem), 0);

stock.finish();
