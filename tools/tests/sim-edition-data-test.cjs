// EDITIONS — a unit's stats, attack class and armour class are the ones the game IN PLAY states.
//
// Reign of Chaos and The Frozen Throne are not a reskin of each other: **232 of the 468 units
// they share disagree about their armour class alone**, and the damage table they are read
// against is a different table too. A Footman is Medium armour on Reign of Chaos and Heavy on
// the expansion; a Raider is Light/0 against Medium/1; a Knight hits for 19+2d5 against 28+2d5.
// Read the wrong set and nothing crashes — every fight is just quietly balanced for the other
// game, which is exactly the kind of bug that survives for months.
//
// Three things have to agree for that not to happen, and this file pins all three against the
// install itself rather than against numbers typed in here:
//
//   1. `EditionDataSource` — a path with a `Melee_V0\` twin reads the twin while on RoC
//      (docs/editions.md; common.j calls the folder pair "Melee (Latest Patch)" / "Custom (1.01)").
//   2. `loadUnitRegistry` therefore builds different rows per edition, and the switch is read at
//      every lookup rather than baked in — so a registry built after a switch is the new game's.
//   3. `damageTable()` reads the matching `DamageBonus*` block (MISC_GAME_V0), so the classes
//      those rows name mean what that edition says they mean.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { EditionDataSource } = require(join(REPO, ".sim-build", "src", "vfs", "edition.js"));
const { setEdition, isRoc, ROC_DATA_SET, setMapDataSet, mapDataSet, mapKind, dataSetFolder } = require(join(REPO, ".sim-build", "src", "data", "edition.js"));
const { loadUnitRegistry } = require(join(REPO, ".sim-build", "src", "data", "units.js"));
const { damageTable, damageMultiplier, setMapMiscOverlay } = require(join(REPO, ".sim-build", "src", "data", "gameplayConstants.js"));
const { setPatchLevel, BASE_PATCH, LATEST_PATCH } = require(join(REPO, ".sim-build", "src", "patches", "index.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, ROC_DATA_SET, "Units", "UnitBalance.slk"))) {
  console.log(`skip  no extracted ${ROC_DATA_SET} data set (run \`pnpm data:extract\` on a 1.30.4 install)`);
  process.exit(0);
}

/** The extracted tree as a DataSource. Case-insensitive, like the archives it came out of —
 *  which matters here: the RoC twin of `UI\FrameDef\…` is filed under `UI\Framedef\…`. */
const onDisk = (p) => {
  let dir = EXTRACT;
  for (const part of p.replace(/\//g, "\\").split("\\")) {
    if (!part) continue;
    let hit;
    try { hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()); } catch { return null; }
    if (!hit) return null;
    dir = join(dir, hit);
  }
  return fs.statSync(dir).isFile() ? dir : null;
};
const base = {
  label: "ExtractedData",
  exists: (p) => onDisk(p) !== null,
  rawBytes: (p) => { const f = onDisk(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; },
  read: async (p) => { const b = base.rawBytes(p); if (!b) throw new Error(p); return b; },
  list: () => [],
};
const vfs = new EditionDataSource(base);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}
/** The row a registry built RIGHT NOW gives this unit — the registry has to be rebuilt per
 *  edition, which is what a match does. */
const statsOf = (reg, id) => {
  const d = reg.get(id);
  return d ? { armor: d.armorType, def: d.armor, atk: d.weapons[0]?.attackType, dmg: d.weapons[0]?.damage } : null;
};

console.log("the data set follows the edition");
{
  setEdition("tft");
  const tftBytes = vfs.rawBytes("Units\\UnitBalance.slk");
  const liveBytes = base.rawBytes("Units\\UnitBalance.slk");
  const rocBytes = base.rawBytes(`${ROC_DATA_SET}\\Units\\UnitBalance.slk`);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  check("…which is the live table", same(tftBytes, liveBytes), true);
  check("…and not the Reign of Chaos one", same(tftBytes, rocBytes), false);
  setEdition("roc");
  check("on Reign of Chaos the SAME path reads the Melee_V0 twin", same(vfs.rawBytes("Units\\UnitBalance.slk"), rocBytes), true);
  // The armour TIPS are the other overlaid file, and its twin is filed under a different
  // spelling of the folder (`UI\Framedef\`), so this is a case-folding check as much as a
  // routing one.
  check("…and so does the info panel's own string table",
    same(vfs.rawBytes("UI\\FrameDef\\InfoPanelStrings.fdf"), base.rawBytes(`${ROC_DATA_SET}\\UI\\Framedef\\InfoPanelStrings.fdf`)), true);
  check("a path with no twin falls through untouched",
    same(vfs.rawBytes("UI\\MiscData.txt"), base.rawBytes("UI\\MiscData.txt")), true);
}

console.log("\n…and so do the rows a match is built from");
setEdition("tft");
const TFT = loadUnitRegistry(vfs);
setEdition("roc");
const ROC = loadUnitRegistry(vfs);
{
  // Every one of these is read straight out of the two UnitBalance/UnitWeapons tables; they are
  // here because they are the units a player meets first in each game.
  check("Footman: Heavy on the expansion, Medium on Reign of Chaos",
    [statsOf(TFT, "hfoo").armor, statsOf(ROC, "hfoo").armor], ["large", "medium"]);
  check("Grunt likewise", [statsOf(TFT, "ogru").armor, statsOf(ROC, "ogru").armor], ["large", "medium"]);
  // The Raider is the one the report named — the Blackrock warlord of Strahnbrad (`oC16`) is a
  // clone of it, and the chapter places one plain `orai` besides.
  check("Raider: Medium/1 armour on the expansion, Light/0 on Reign of Chaos",
    [statsOf(TFT, "orai").armor, statsOf(TFT, "orai").def, statsOf(ROC, "orai").armor, statsOf(ROC, "orai").def],
    ["medium", 1, "small", 0]);
  check("…with the same SIEGE attack in both", [statsOf(TFT, "orai").atk, statsOf(ROC, "orai").atk], ["siege", "siege"]);
  check("Wind Rider goes the other way — Light on the expansion, Heavy on RoC",
    [statsOf(TFT, "owyv").armor, statsOf(ROC, "owyv").armor], ["small", "large"]);
  check("and a STAT moves too: the Knight's base damage",
    [statsOf(TFT, "hkni").dmg, statsOf(ROC, "hkni").dmg], [28, 19]);
  // The point of the whole exercise, in one number. Counted over the units BOTH UnitBalance
  // tables actually carry a class for — Reign of Chaos's has 469 rows against the expansion's
  // 837, and a unit its game never had is not a disagreement.
  const classed = (d) => d && d.armorType && d.armorType !== "unknown";
  const shared = [...TFT.defs.keys()].filter((id) => classed(TFT.defs.get(id)) && classed(ROC.defs.get(id)));
  const moved = shared.filter((id) => TFT.defs.get(id).armorType !== ROC.defs.get(id).armorType);
  check("…and they are not a handful of units", moved.length > 150, true);
  console.log(`        (${moved.length} of ${shared.length} units both games carry change armour class)`);
}

console.log("\nthe damage table is the edition's too");
{
  // `Units\MiscGame.txt` against `Melee_V0\Units\MiscGame.txt`, verbatim: the expansion's
  // Piercing hits Light for 200%, Reign of Chaos's hits HEAVY for 150% and Light for 75%.
  setEdition("tft");
  // …as the INSTALL says it. 2.0.3 moved Piercing-vs-Heavy to 90 % (src/patches/, the live
  // melee corner only), so the file's own number is read at the install's patch level, and the
  // patched one beside it — while the custom table and Reign of Chaos never move.
  setPatchLevel(BASE_PATCH);
  check("expansion: Piercing 200% vs Light, 100% vs Heavy (1.30.4)",
    [damageMultiplier("pierce", "small"), damageMultiplier("pierce", "large")], [2, 1]);
  setPatchLevel(LATEST_PATCH);
  check("expansion, latest patch: Piercing 90% vs Heavy (2.0.3)", damageMultiplier("pierce", "large"), 0.9);
  setMapDataSet("custom");
  check("expansion, custom map: Piercing vs Heavy stays 100% whatever the patch", damageMultiplier("pierce", "large"), 1);
  setMapDataSet("melee");
  check("expansion: Magic 200% vs Heavy, 75% vs Medium",
    [damageMultiplier("magic", "large"), damageMultiplier("magic", "medium")], [2, 0.75]);
  setEdition("roc");
  check("Reign of Chaos: Piercing 75% vs Light, 150% vs Heavy",
    [damageMultiplier("pierce", "small"), damageMultiplier("pierce", "large")], [0.75, 1.5]);
  check("Reign of Chaos: Magic 200% vs MEDIUM, 100% vs Heavy",
    [damageMultiplier("magic", "large"), damageMultiplier("magic", "medium")], [1, 2]);
  check("Reign of Chaos: Normal 150% vs Light", damageMultiplier("normal", "small"), 1.5);
  // Chaos and Hero are the two rows the two files agree on, so `damageTable` falling back to
  // the expansion's for a key MISC_GAME_V0 does not restate is harmless — but only for those.
  check("Chaos is full damage to everything in both",
    ["small", "medium", "large", "fort", "hero"].map((a) => damageMultiplier("chaos", a)), [1, 1, 1, 1, 1]);
  const rows = Object.keys(damageTable());
  check("every attack class has a row", rows.length, 7);
  // The table is KEPT between blows (issue #384), so it must also be dropped when a map's own
  // war3mapMisc.txt restates a row, and again when that overlay comes down.
  setEdition("tft");
  setMapDataSet("melee");
  const before = damageMultiplier("pierce", "small");
  setMapMiscOverlay(new Map([["DamageBonusPierce", "1.00,0.25,0.50,0.50,1.00,0.50,1.00,0.50"]]));
  check("a map that restates Piercing is graded by its own row at once", damageMultiplier("pierce", "medium"), 0.25);
  setMapMiscOverlay(null);
  check("…and the data set's row is back once the overlay is down", damageMultiplier("pierce", "small"), before);
}

// The switch must be read at the LOOKUP, not baked in when the source was made: the menu flips
// editions on a mounted install (docs/editions.md), so a source built on the expansion has to
// start answering with Reign of Chaos's tables the moment the button is pressed.
console.log("\nthe switch is read at every lookup");
{
  setEdition("tft");
  const live = base.rawBytes("Units\\UnitBalance.slk");
  const roc = base.rawBytes(`${ROC_DATA_SET}\\Units\\UnitBalance.slk`);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const source = new EditionDataSource(base); // made while on the expansion…
  check("…it reads the expansion's table", same(source.rawBytes("Units\\UnitBalance.slk"), live), true);
  setEdition("roc");
  check("…and after the switch, the same object reads RoC's", same(source.rawBytes("Units\\UnitBalance.slk"), roc), true);
  check("isRoc() agrees", isRoc(), true);
}

// THE SECOND AXIS. The edition is only half of which tables a match plays on: the install keeps
// FOUR complete sets, (Reign of Chaos | expansion) × (melee | custom), and the map's own w3i
// melee flag picks the second half. Melee carries the balance patches 1.29+ made; custom is
// frozen where the game shipped, so every campaign chapter, scenario and custom map plays on
// the numbers it was written for.
//
// The report this was written for: a Grunt in Scourge of Lordaeron with 700 hit points where
// the reference client gives it 680. Nothing in either MELEE table says 680 — only
// `Custom_V0\Units\UnitBalance.slk` does.
console.log("\nthe map KIND picks the other half of the set");
{
  const same = (a, b) => a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]);
  const has = (folder) => base.exists(`${folder}\\Units\\UnitBalance.slk`);
  if (!has("Custom_V0") || !has("Custom_V1")) {
    console.log("skip  no extracted Custom_V0/Custom_V1 data set");
  } else {
    setEdition("tft");
    check("a melee map on the expansion reads the LIVE tables (the fourth corner)", dataSetFolder(), null);
    setMapDataSet("custom");
    check("…and a custom one reads Custom_V1", dataSetFolder(), "Custom_V1");
    check("…which is what the path resolves to",
      same(vfs.rawBytes("Units\\UnitBalance.slk"), base.rawBytes("Custom_V1\\Units\\UnitBalance.slk")), true);
    setEdition("roc");
    check("Reign of Chaos + custom is Custom_V0", dataSetFolder(), "Custom_V0");
    setMapDataSet("melee");
    check("…and Reign of Chaos + melee is back to Melee_V0", dataSetFolder(), ROC_DATA_SET);

    // The number the report was about, read through the registry a match is actually built from.
    setEdition("roc");
    setMapDataSet("melee");
    const rocMelee = loadUnitRegistry(vfs);
    setMapDataSet("custom");
    const rocCustom = loadUnitRegistry(vfs);
    setEdition("tft");
    setMapDataSet("custom");
    const tftCustom = loadUnitRegistry(vfs);
    check("the Grunt: 680 in a Reign of Chaos CAMPAIGN, 700 in a Reign of Chaos melee game",
      [rocCustom.get("ogru").hitPoints, rocMelee.get("ogru").hitPoints], [680, 700]);
    check("…and 700 on the expansion, which is why only RoC showed it",
      tftCustom.get("ogru").hitPoints, 700);
    // The melee-only balance patches, from the other direction: these three are 1.29+ changes
    // that a custom map must never see.
    check("the Knight, the Headhunter and the Archer keep their shipped hit points on a custom map",
      [tftCustom.get("hkni").hitPoints, tftCustom.get("ohun").hitPoints, tftCustom.get("earc").hitPoints],
      [800, 350, 310]);
    setMapDataSet("melee");
    const tftMelee = loadUnitRegistry(vfs);
    check("…and the patched ones on a melee map",
      [tftMelee.get("hkni").hitPoints, tftMelee.get("ohun").hitPoints, tftMelee.get("earc").hitPoints],
      [835, 375, 260]);
    // The DAMAGE TABLE moves with the kind too, in exactly one cell. MiscGame.txt is compiled
    // in (MISC_GAME / MISC_GAME_V0 / MISC_GAME_CUSTOM — the VFS overlay cannot reach a literal),
    // so this is the check that the third block is wired to `damageTable()` and not just
    // written down. `pnpm data:verify` is the other half: it checks the block against BOTH
    // custom files AND that no other modelled row quietly differs.
    setEdition("tft"); setMapDataSet("melee");
    const meleeSpells = damageMultiplier("spells", "hero");
    setMapDataSet("custom");
    const customSpells = damageMultiplier("spells", "hero");
    check("Spells vs HERO armour: 0.70 on the expansion's melee tables, 0.75 on a custom map",
      [meleeSpells, customSpells], [0.7, 0.75]);
    setEdition("roc");
    const rocCustomSpells = damageMultiplier("spells", "hero");
    setMapDataSet("melee");
    const rocMeleeSpells = damageMultiplier("spells", "hero");
    check("…and Reign of Chaos says 0.75 whichever kind of map it is",
      [rocMeleeSpells, rocCustomSpells], [0.75, 0.75]);
    setEdition("tft"); setMapDataSet("custom");
    check("no other cell moves with the kind — Piercing vs Light is 2.0 on both",
      damageMultiplier("pierce", "small"), 2);
    setMapDataSet("melee");

    check("that is not a handful of units either",
      [...tftMelee.defs.keys()].filter((id) => tftCustom.defs.get(id) && tftCustom.defs.get(id).hitPoints !== tftMelee.defs.get(id).hitPoints).length > 50,
      true);
  }
}

// A MAP MAY STATE ITS SET. A later editor's w3i carries a "Game Data Set" (v25+: Default /
// Custom / Melee) and a "Game Data Version" (v31+: RoC / TFT), and "Data Set + Data Version pick
// the balance tables" — Custom + RoC reads the custom v0 set, and a map that states neither keeps
// the 2×2 above (Hive "Game & Editor — Facts Megathread" fact 67, Reforged 3.0.x; issue #428).
console.log("\nthe seats a script's config() fills  (scriptSeats)");
{
  // A protected map can deny its build: Survival Chaos 4.33 stamps none and seats people on 12–15,
  // which only the 24-player table has. All three spellings of an integer are in its own script.
  const { scriptSeats } = require(join(REPO, ".sim-build", "src", "compat", "mapFormat.js"));
  check("decimal, $hex and 0xhex", scriptSeats(`
call SetPlayerController(Player(3),MAP_CONTROL_COMPUTER)
call SetPlayerController(Player($A),MAP_CONTROL_USER)
call SetPlayerController( Player( 0x0F ), MAP_CONTROL_USER)
call SetPlayerController(Player(12),MAP_CONTROL_USER)
call SetPlayerController(p,MAP_CONTROL_USER)`), [3, 10, 15, 12]);
}

console.log("\nthe players a script builds for that its config() never seats  (scriptOwners)");
{
  // TROLL CAMPAIGN's opening cinematic: one seat in its w3i and in config(), and its cast built
  // for players 12, 20, 22 and 23 — which only the 24-player table has as players at all.
  const { scriptOwners } = require(join(REPO, ".sim-build", "src", "compat", "mapFormat.js"));
  check("the editor's CreateUnits/BuildingsForPlayerN, and a literal Player(16…23)", scriptOwners(`
function CreateBuildingsForPlayer0 takes nothing returns nothing
function CreateUnitsForPlayer12 takes nothing returns nothing
    local player p = Player(12)
function CreateUnitsForPlayer20 takes nothing returns nothing
    local player p = Player(20)
    call SetPlayerColorBJ( Player(23), PLAYER_COLOR_MAROON, true )`), [0, 12, 20, 20, 23]);
  check("a literal Player(12…15) alone is no evidence: on the old table those are the neutrals",
    scriptOwners("call CreateUnit( Player(12), 'nfrl', 0, 0, 0 )\ncall CreateUnit( Player(15), 'nshe', 0, 0, 0 )"), []);
}

console.log("\na map's own Game Data Set / Data Version pick the set  (statedDataSet)");
{
  const { statedDataSet } = require(join(REPO, ".sim-build", "src", "compat", "mapFormat.js"));
  check("a v18 map states nothing, whatever the int in that place reads",
    statedDataSet(18, 2, 1), { set: null, version: null });
  check("a v25 map states a set (0/−1 = default) and no version",
    [statedDataSet(25, 0, 0), statedDataSet(25, -1, 0), statedDataSet(25, 1, 0), statedDataSet(25, 2, 0)].map((d) => [d.set, d.version]),
    [[null, null], [null, null], ["custom", null], ["melee", null]]);
  check("a v31+ map states its version too", [statedDataSet(31, 0, 0).version, statedDataSet(33, 2, 1).version], [0, 1]);

  setEdition("tft");
  setMapDataSet("custom", { set: null, version: 0 });
  check("Custom + RoC reads custom v0 — on the expansion's client too", dataSetFolder(), "Custom_V0");
  setMapDataSet("custom", { set: "melee", version: 1 });
  check("an altered-melee map (no melee flag) asking for Melee (Latest Patch) reads the live tables", [dataSetFolder(), mapDataSet(), mapKind()], [null, "melee", "custom"]);
  setMapDataSet("melee", { set: "custom", version: null });
  check("a melee map asking for Custom reads the custom set of the client's edition", dataSetFolder(), "Custom_V1");
  setEdition("roc");
  setMapDataSet("melee", { set: null, version: 1 });
  check("…and a stated TFT version wins over a Reign of Chaos client", dataSetFolder(), null);
  setMapDataSet("custom", { set: null, version: 0 });
  check("the damage table follows the stated version (RoC's Piercing 150% vs Heavy)", damageMultiplier("pierce", "large"), 1.5);
  setEdition("tft");
  check("…whatever the client's edition", damageMultiplier("pierce", "large"), 1.5);
  setMapDataSet("custom");
  check("a map that states nothing keeps the 2×2", [dataSetFolder(), damageMultiplier("pierce", "large")], ["Custom_V1", 1]);
}

console.log("\nthe expansion's abilities and items are not in Reign of Chaos, though its tables list them");
{
  // Every line here was asked of the 1.30.4 client itself, both ways (docs/editions.md).
  const { loadAbilityRegistry } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
  const { loadItemRegistry } = require(join(REPO, ".sim-build", "src", "data", "items.js"));
  const IDS = ["Adec", "ACfu", "Absk", "ACf2", "ACdm"], ITEMS = ["hslv", "pclr", "phea", "stwp"];
  for (const [ed, set] of [["roc", "melee"], ["roc", "custom"], ["tft", "melee"], ["tft", "custom"]]) {
    setEdition(ed);
    setMapDataSet(set);
    const abil = loadAbilityRegistry(vfs), items = loadItemRegistry(vfs), tft = ed === "tft";
    check(`${ed} ${set}: Dismount, the naga's Frost Armor, Berserk | the creeps' Frost Armor, Abolish Magic`, IDS.map((id) => abil.has(id)), [tft, tft, tft, true, true]);
    check(`${ed} ${set}: Healing Salve, Clarity Potion | Potion of Healing, Town Portal`, ITEMS.map((id) => items.has(id)), [tft, tft, true, true]);
    check(`${ed} ${set}: "berserk" is an ability's order the edition has no ability for`, abil.absentOrders.has("berserk"), !tft);
    if (!tft) check("…131 items in all, as the client makes", items.size, 131);
  }
  setEdition("roc");
  setMapDataSet("custom", { set: null, version: 1 });
  check("a map that states The Frozen Throne's data keeps its abilities", loadAbilityRegistry(vfs).has("Absk"), true);
}

setEdition("tft"); // leave the module as the suite found it
setMapDataSet("melee");
check("the module is left on the melee tables", [isRoc(), mapDataSet()], [false, "melee"]);
console.log(failed ? `\neditions: ${failed} check(s) FAILED` : "\neditions: all checks passed");
process.exit(failed ? 1 : 0);
