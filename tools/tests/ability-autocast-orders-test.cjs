// Headless check that an autocast row's ON/OFF orders are filled from `UI\TriggerData.txt` when
// its AbilityFunc row states only `Order` (abilities.ts, fillIntrinsicOrders).
//
// The Moon Well's `[Ambt]` carries `Order=recharge` and nothing else, though TriggerData pairs it
// with `rechargeon`/`rechargeoff`.
//
// And that the command card's LEFT button casts every autocast there is, pair or no pair: only a
// STANCE (Defend, Magic Defense) is flipped by it. The card used to read "no Orderon" as "a bare
// toggle", which is what left Frost Arrows, Searing Arrows, Orb of Annihilation, Quill Spray and
// Get Corpse with no way to be aimed.
//
// Run: node tools/tests/ability-autocast-orders-test.cjs (needs `pnpm data:extract`)
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { loadAbilityRegistry, isStance } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return new Uint8Array(fs.readFileSync(dir));
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);

let failed = 0;
const check = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
};
const pair = (id) => {
  const d = ABILITIES.get(id);
  return d ? [d.orderOn, d.orderOff] : null;
};
// The command card's rule (mapViewer pushAbilityButtons): only a stance toggles on the left button.
const leftToggles = (id) => {
  const d = ABILITIES.get(id);
  return !!d && isStance(d);
};

console.log("autocast rows missing Orderon/Orderoff take TriggerData's pair");
check("Ambt (Moon Well Replenish) answers rechargeon/rechargeoff", pair("Ambt"), ["rechargeon", "rechargeoff"]);
check("…so its LEFT button casts rather than toggling", leftToggles("Ambt"), false);
check("…and so does its twin Amb2 (same code)", pair("Amb2"), ["rechargeon", "rechargeoff"]);
check("Heal keeps the pair its own row states", pair("Ahea"), ["healon", "healoff"]);
for (const [id, name] of [["ANfa", "Frost Arrows"], ["AHca", "Cold Arrows"], ["ACcw", "Cold Arrows (creep)"], ["AHfa", "Searing Arrows"], ["ACsa", "Searing Arrows (creep)"], ["Afak", "Orb of Annihilation"], ["ANak", "Quill Spray"], ["Amel", "Get Corpse"]]) {
  check(`${name} (${id}) has no pair to take, and its left button casts all the same`, [pair(id), leftToggles(id)], [["", ""], false]);
}
check("the only autocast rows a left click flips are the stances", ABILITIES.all().filter((d) => d.autocast && leftToggles(d.id)).map((d) => d.id).sort(), ["Adef", "Amdf"]);
check("a stance (Defend) gains no autocast orders", pair("Adef"), ["", ""]);

console.log(failed ? `\nautocast orders: ${failed} FAILED` : "\nautocast orders: all checks passed");
process.exit(failed ? 1 : 0);
