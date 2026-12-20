// Headless check of a 1.33+ map's SKIN object files (src/data/objectData.ts `ObjectLayer`), against
// the developer's own copy of Test of Balance (Warcraft III/Maps/Download — skipped if absent).
//
// A map saved by a 1.33+ editor splits every object in two: the gameplay columns stay in
// war3map.w3u/.w3a/.w3t and the ART and WORDS (model, icon, name, tooltips) move to
// war3mapSkin.w3u/.w3a/.w3t, same ids, same field codes. What is pinned:
//   * the skin pass lays its fields on the row the MAIN pass built — the hero pillar keeps the
//     1500 hit points war3map.w3u gave it and takes the Obelisk model and its name from the skin;
//   * without the skin pass it is a Marketplace, which is what the map looked like before;
//   * an ability's NAME comes from the skin — and the map's whole ability system matches abilities
//     by name (`GetAbilityName(a) == udg_Abilities[n] + " Q"`), so without it no pick ever landed;
//   * a unit a script put on a shop's shelf (AddUnitToStock) is one the shop sells.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { existsSync, readFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { applyMapUnitData, applyMapAbilityData } = B("data", "objectData.js");
const { UnitRegistry } = B("data", "units.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const MAP = join(REPO, "Warcraft III", "Maps", "Download", "Test of Balance v1.24-4p.w3x");
const META = join(REPO, "Warcraft III", "ExtractedData", "merged", "Units", "AbilityMetaData.slk");
if (!existsSync(MAP) || !existsSync(META)) {
  console.log("  (skip — needs the local Test of Balance map and `pnpm data:extract`)");
} else {
  const mpq = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
  const Archive = (mpq.default ?? mpq).Archive;
  const buf = readFileSync(MAP);
  const bytes = new Uint8Array(buf.byteLength);
  bytes.set(buf);
  const archive = new Archive();
  archive.load(bytes, true);
  const file = (name) => archive.get(name)?.bytes();
  const wts = file("war3map.wts");

  // Just enough of the install's rows for the two objects under test to clone from.
  const baseUnit = (id, name, model) => ({
    id, name, model, isHero: false, hitPoints: 500, mana: 0, armor: 0, strength: 0, agility: 0, intelligence: 0,
    primaryAttr: "", abilities: [], heroAbilities: [], classification: [], properNames: [], animProps: [],
    attachAnimProps: [], attachLinkProps: [], upgradesUsed: [], tint: [255, 255, 255], modelScale: 1,
    weapons: [{ damage: 0, dice: 1, sides: 1, targets: [], splashTargets: [] }],
  });
  const units = () => new UnitRegistry(new Map([
    ["nmrk", baseUnit("nmrk", "Marketplace", "Buildings\\Other\\Marketplace\\Marketplace.mdx")],
    ["hpea", baseUnit("hpea", "Peasant", "Units\\Human\\Peasant\\Peasant.mdx")],
  ]));

  console.log("a unit: gameplay from war3map.w3u, art and words from war3mapSkin.w3u");
  {
    const plain = units();
    applyMapUnitData(plain, file("war3map.w3u"), wts);
    check("without the skin file, the pillar is a Marketplace", [plain.get("n02S").name, plain.get("n02S").model.split("\\").pop()], ["Marketplace", "Marketplace.mdx"]);
    const reg = units();
    applyMapUnitData(reg, file("war3map.w3u"), wts);
    applyMapUnitData(reg, file("war3mapSkin.w3u"), wts, { skin: true });
    const pillar = reg.get("n02S");
    check("with it, the Sacred Pillar wears the map's Obelisk", [pillar.name, pillar.model], ["Sacred Pillar", "war3mapImported\\Obelisk.mdx"]);
    check("…and keeps the 1500 hit points the MAIN file gave it", pillar.hitPoints, 1500);
    const picker = reg.get("h000");
    check("the hero-picker is the invisible Dummy, not a Peasant", [picker.name, picker.model], ["Dummy", "none.mdx"]);
    check("…still at the 0 speed war3map.w3u set", picker.speed ?? 0, 0);
  }

  console.log("\nan ability's NAME is the skin's — the map matches abilities by it");
  {
    const meta = readFileSync(META);
    const abil = (id) => ({ id, code: id, name: "Base " + id, levels: 1, levelData: [{ data: [], dataStr: [], buffs: [] }], targetFlags: [], tips: [], uberTips: [], buffFx: [], lightning: [], animNames: [], targetAttach: [] });
    // The REAL registry, as the item half below uses the real ItemRegistry: a hand-rolled stand-in
    // went stale the day the ability applier started asking `buffSource` (a buff a w3a edit points
    // at — 6e97e848), and crashed this whole section on the first ability that names one.
    const { AbilityRegistry } = B("data", "abilities.js");
    const reg = new AbilityRegistry(new Map([["AIgx", abil("AIgx")]]));
    applyMapAbilityData(reg, file("war3map.w3a"), meta, wts);
    check("without the skin, A03G reads as its base", reg.get("A03G")?.name, "Base AIgx");
    applyMapAbilityData(reg, file("war3mapSkin.w3a"), meta, wts, { skin: true });
    check("with it, A03G is the map's Glow", reg.get("A03G")?.name, "Glow");
  }

  console.log("\nan item a LATER patch added is the map's own fields over an empty row");
  {
    const { ItemRegistry } = B("data", "items.js");
    const { applyMapItemData } = B("data", "objectData.js");
    const items = new ItemRegistry(new Map()); // 1.30.4 has no `sxpl` row (1.32 added it)
    applyMapItemData(items, file("war3map.w3t"), wts);
    applyMapItemData(items, file("war3mapSkin.w3t"), wts, { skin: true });
    const sxpl = items.get("sxpl");
    check("sxpl exists, with the class, charges, price and ability the map gave it",
      sxpl && [sxpl.classType, sxpl.charges, sxpl.gold, sxpl.abilities], ["Charged", 1, 250, ["A0OJ"]]);
    check("…and the skin file's name", !!sxpl && sxpl.name !== "sxpl" && sxpl.name.length > 0, true);
    check("…still droppable, as every stock item but one is", sxpl?.droppable, true);
    check("I045, built on it, exists too", items.get("I045")?.abilities, ["AIm1"]);
    // The one field the map never restated, and the one the blank row can still answer: the
    // later game reused icons 1.30.4 already ships (items.ts LATER_ITEM_ART).
    check("…and the Acorn's own icon, which the map never restated", sxpl?.icon, "ReplaceableTextures\\CommandButtons\\BTNAcorn.blp");
    // …and its RESTOCK TIME (items.ts LATER_ITEM_STOCK, 2.0.4's ItemData.slk: 120 s, as the Cheese
    // beside it), which the map does not restate — its ceiling it does (`isto` 5). Read as 0 it was
    // a ware that never left the pillar (the developer, 2026-12-16).
    check("…and the Acorn's own restock time, which the map never restated", sxpl && [sxpl.stockMax, sxpl.stockRegen, sxpl.stockStart], [5, 120, 0]);
    {
      const { LATER_ITEM_ART } = B("data", "items.js");
      const { PATCH_ART } = B("patches", "art.js");
      const index = join(REPO, "Warcraft III", "ExtractedData", "_index", "all-files.tsv");
      if (existsSync(index)) {
        const have = new Set(readFileSync(index, "latin1").split("\n").map((l) => l.split("\t")[0].toLowerCase()));
        for (const p of Object.keys(PATCH_ART)) have.add(p.toLowerCase());
        check("every later item's icon is a file this install (or our own art) has",
          Object.entries(LATER_ITEM_ART).filter(([, p]) => !have.has(p.toLowerCase())).map(([id]) => id), []);
      }
    }
    const units = new ItemRegistry(new Map());
    applyMapItemData(units, file("war3map.w3u"), wts);
    check("…while the UNIT file's rows stay units (no item field, no item)", units.all().length, 0);
  }
}

const UPG_META = join(REPO, "Warcraft III", "ExtractedData", "merged", "Units", "UpgradeMetaData.slk");
if (existsSync(UPG_META)) {
  // Warhammer: Eternal Strife keeps all its 953 upgrades' names and icons in war3mapSkin.w3q. Until
  // that file was read, every one of them wore its base's: "Doctrine of Wealth" was a Ghoul Frenzy.
  console.log("\nan upgrade: effects from war3map.w3q, name and key from war3mapSkin.w3q");
  const { UpgradeRegistry } = B("data", "upgrades.js");
  const { applyMapUpgradeData } = B("data", "objectData.js");
  // A v2 level-indexed table of one custom upgrade: no stock rows, then R001 made from Rhme.
  const w3q = (mods) => {
    const out = [];
    const int = (n) => out.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255);
    const text = (s) => out.push(...Buffer.from(s, "latin1"));
    int(2); int(0); int(1);
    text("Rhme"); text("R001"); int(mods.length);
    for (const [field, level, value] of mods) {
      text(field); int(typeof value === "number" ? 0 : 3); int(level); int(0);
      if (typeof value === "number") int(value);
      else { text(value); out.push(0); }
      int(0);
    }
    return new Uint8Array(out);
  };
  const meta = readFileSync(UPG_META);
  const strings = Buffer.from("STRING 7\r\n{\r\nW\r\n}\r\n");
  const reg = new UpgradeRegistry(new Map([["Rhme", {
    id: "Rhme", name: "Iron Forged Swords", maxLevel: 3, effects: [], names: ["Iron Forged Swords"], tips: [], uberTips: [], hotkeys: ["S"], icons: ["BTNSteelMelee.blp"],
  }]]));
  applyMapUpgradeData(reg, w3q([["glvl", 0, 1]]), meta);
  applyMapUpgradeData(reg, w3q([["gnam", 1, "Doctrine of Wealth"], ["ghk1", 1, "TRIGSTR_007"], ["gar1", 1, "BTNDoc.tga"]]), meta, strings, { skin: true });
  const got = reg.get("R001");
  check("the main file's level count stands under the skin's words", [got.maxLevel, got.names[0], got.icons[0]], [1, "Doctrine of Wealth", "BTNDoc.tga"]);
  check("…and a hotkey stored as a string key is its letter", got.hotkeys[0], "W");
}

console.log("\na unit a SCRIPT stocked is one the shop sells");
{
  const { SimWorld } = B("sim", "world.js");
  const w = new SimWorld({ width: 8, height: 8, cell: 128, blocked: new Uint8Array(64) }, 1);
  const shop = { id: 3, owner: 0, hp: 100, building: { stock: null, unitSlots: 11, itemSlots: 11 } };
  w.units.set(shop.id, shop);
  w.typeSlots = () => 11;
  check("nothing on the shelf, nothing sold", w.stockedUnits(3), []);
  w.addToStock(3, "H01A", "unit", 1, 1); // AddUnitToStockBJ(heroType, pillar, 1, 1)
  w.addToStock(3, "ratf", "item", 1, 1);
  check("the stocked hero is listed — and the item is not a unit", w.stockedUnits(3), ["H01A"]);
  // A ware with a restock time is TAKEN from a script's shelf: two Acorns stocked, two sold, the
  // third refused (`shopStock` 0) until 120 s have passed.
  w.itemReg = { get: (id) => (id === "sxpl" ? { stockRegen: 120 } : undefined) };
  w.addToStock(3, "sxpl", "item", 2, 2);
  const takes = [w.takeStock(shop, "sxpl"), w.takeStock(shop, "sxpl"), w.takeStock(shop, "sxpl")];
  check("a stocked Acorn goes down by one a sale and runs out", [takes, w.shopStock(3, "sxpl")], [[true, true, false], 0]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall object-skin checks passed");
process.exit(failed ? 1 : 0);
