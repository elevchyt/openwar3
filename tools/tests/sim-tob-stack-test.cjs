// Test of Balance v1.24's STACKABLE items, on the map's own object data and its own `war3map.j`:
// every copy picked up must raise the bonus (docs/items.md, "Stackable items").
//
// Three things failed at once, reported on the Helm of Valor, the Blood Key and the Acorn:
//  - their stats are `Aamk` (Attribute Bonus, the hero skill) put on an ITEM, a base code
//    `SimWorld.itemBonuses` had no case for, so they gave nothing at all;
//  - the map's `Item_Stack` is a PICKUP trigger that writes `n * GetItemCharges(…)` into
//    `GetManipulatedItem()`'s own ability row, and a pickup poured into a pile named the item
//    that was gone, so no stackable grew past its first copy;
//  - the Acorn's `A0OJ` is made from the row `AIm2`, which is what `AbilityMetaData.slk` lists
//    "Mana Points Gained" for (its code `AIma` is not on the list), and the engine had forgotten
//    the row, so that one write was refused (`AbilityDef.baseId`).
//
// Run: pnpm sim:test   (reads the install's tables and scripts, and the map in Maps\Download)
const { join } = require("node:path");
const { existsSync, readFileSync } = require("node:fs");
const { openStockWorld } = require("../stock-world.cjs");
const { requireInstallScripts } = require("../jass-install-scripts.cjs");

const S = openStockWorld({ dataSet: "custom" });
if (!S) {
  console.log("skip  (no Warcraft III/ExtractedData — run `pnpm data:extract`)");
  process.exit(0);
}
const { abilities, items, units, vfs, world, spawn, check, finish, load, REPO, C } = S;
const MAP = join(REPO, "Warcraft III", "Maps", "Download", "Test of Balance v1.24-4p.w3x");
if (!existsSync(MAP)) {
  console.log("skip  (no Test of Balance v1.24-4p.w3x in Maps\\Download)");
  process.exit(0);
}
const mpq = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
const archive = new (mpq.default ?? mpq).Archive();
archive.load(new Uint8Array(readFileSync(MAP)), true);
const file = (name) => archive.get(name).bytes();
const latin = (bytes) => new TextDecoder("windows-1252").decode(bytes);

const O = load("data", "objectData.js");
const wts = file("war3map.wts");
O.applyMapUnitData(units, file("war3map.w3u"), wts);
O.applyMapAbilityData(abilities, file("war3map.w3a"), vfs.rawBytes("Units\\AbilityMetaData.slk"), wts);
O.applyMapItemData(items, file("war3map.w3t"), wts);

const { simHooks } = load("game", "jassHooks.js");
const { buildInterpreter } = load("jass", "headless.js");
const { COMPAT_PRELUDE } = load("compat", "prelude.js");
const SCRIPTS = requireInstallScripts("common.j", "Blizzard.j");
const glue = `
function OW3_Arm takes nothing returns nothing
    call InitTrig_Item_Stack()
    call InitTrig_Item_Used()
endfunction
`;

const w = world();
w.captureItems = true; // the scene turns this on when a script listens for a pickup
const warn = console.warn;
console.warn = () => {}; // the natives this engine lacks are logged once each; not this test's business
const interp = buildInterpreter([latin(readFileSync(join(SCRIPTS, "common.j"))), COMPAT_PRELUDE, latin(readFileSync(join(SCRIPTS, "Blizzard.j"))), latin(file("war3map.j")), glue], {
  hooks: simHooks(w, (p) => p),
  blzIndexBase: 0, // a map saved by a 1.31+ editor (MapFormatProfile.blzIndexBase)
});
interp.callFunction("OW3_Arm", []);
console.warn = warn;

/** A fresh hero who picks up `n` copies one after another, the script hearing each. */
const carrying = (itemId, n) => {
  const u = spawn(w, "Hpal", C, C, 0, { level: 10 });
  for (let i = 0; i < n; i++) {
    w.unitAddItem(u.id, w.createItem(itemId, u.x, u.y));
    interp.pumpItemEvents(w.drainItemEvents());
  }
  w.recomputeStats(u);
  return u;
};
const bonus = (itemId, n) => {
  const b = w.itemBonuses(carrying(itemId, n));
  const out = {};
  for (const k of ["str", "agi", "int", "damage", "armor", "attackSpeed", "manaRegenPct"]) if (b[k]) out[k] = Math.round(b[k] * 100) / 100;
  return out;
};

// The per-copy numbers are the script's own (`Trig_Item_Stack_Actions`).
const EACH = {
  tmmt: ["Blood Key", { str: 5 }],
  rag1: ["Slippers", { agi: 5 }],
  drph: ["Pendant", { int: 5 }],
  ckng: ["Crown", { str: 4, agi: 4, int: 4 }],
  rat6: ["Claws", { damage: 9 }],
  rde2: ["Ring of Protection", { armor: 2 }],
  ches: ["Cheese", { damage: 6, armor: 1 }],
  gcel: ["Gloves", { attackSpeed: 0.12 }],
  rwiz: ["Sobi Mask", { manaRegenPct: 0.5 }],
};
const times = (o, n) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * n * 100) / 100]));
const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
for (const [id, [name, one]] of Object.entries(EACH)) {
  check(`${id} (${name}): 1, 2 and 4 copies are 1, 2 and 4 bonuses`, [1, 2, 4].map((n) => sorted(bonus(id, n))), [1, 2, 4].map((n) => sorted(times(one, n))));
}
// The two helms carry TWO abilities, one attribute each, and the script writes both attributes into
// the first: the second's own +4 stays beside it. That is the map's arithmetic, taken as it is.
check("hval (Helm of Valor): agility 4 a copy, strength 4 a copy and its second ability's 4", [1, 4].map((n) => sorted(bonus("hval", n))), [{ agi: 4, str: 8 }, { agi: 16, str: 20 }]);
check("hcun (Hood of Cunning): the same, of agility and intelligence", [1, 4].map((n) => sorted(bonus("hcun", n))), [{ agi: 4, int: 8 }, { agi: 16, int: 20 }]);

console.log("\nthe stats reach the hero, and leave with the item");
{
  const bare = carrying("tmmt", 0);
  const u = carrying("tmmt", 3);
  check("three Blood Keys are +15 strength, in one slot", [u.str - bare.str, u.inventory.filter(Boolean).map((h) => h.charges)], [15, [3]]);
  check("…and the hit points it brings (25 a point)", u.maxHp - bare.maxHp, 15 * 25);
  w.unitRemoveItem(u.id, u.inventory.find(Boolean).id);
  w.recomputeStats(u);
  check("dropped, they are gone", [u.str, u.maxHp], [bare.str, bare.maxHp]);
}

console.log("\nthe pressed stackables restore for every charge, and keep them");
for (const [id, name, pool, each] of [["sxpl", "Acorn", "mana", 150], ["shrs", "Shimmerglaze Roast", "hp", 100]]) {
  const got = [1, 3].map((n) => {
    const u = carrying(id, n);
    u.baseMaxHp += 5000; u.baseMaxMana += 5000;
    w.recomputeStats(u);
    u[pool] = 10;
    w.useItem(u.id, u.inventory.findIndex(Boolean));
    interp.pumpItemEvents(w.drainItemEvents());
    return [Math.round(u[pool] - 10), u.inventory.find(Boolean)?.charges];
  });
  check(`${id} (${name}): ${each} for one, ${each * 3} for three`, got, [[each, 1], [each * 3, 3]]);
}

console.log("\na script's write into a hero's OWN Attribute Bonus counts (1.57 stacks its items that way)");
{
  const u = carrying("tmmt", 0);
  const before = u.str;
  w.addAbility(u.id, "A0OE");
  const plain = u.str - before;
  w.setAbilityInstanceField({ kind: "unit", owner: u.id, abilId: "A0OE" }, "Istr", 1, 40);
  w.recomputeStats(u);
  check("+5 from its row, +40 once written", [plain, u.str - before], [5, 40]);
}

finish();
