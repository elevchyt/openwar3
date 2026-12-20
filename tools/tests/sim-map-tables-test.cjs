// A MAP's own object tables over the install's (src/vfs/mapTables.ts, docs/map-compatibility.md
// "A map that ships its own tables").
//
// WC3 mounts the map archive above the game's, so a map that carries `Units\AbilityData.slk`
// REPLACES the game's copy — and an optimised map (Vexorian's Optimizer, W3x2Lni "slk" mode)
// defines its whole object set that way, with little or nothing left in its w3 files. Read
// past the map and every custom id is a type nothing knows: on DotA v6.77b AI the script's
// CreateUnit calls made nothing, and the w3a's 769 rows modified ids that did not exist.
//
//   1. the source itself: the map's copy wins, a ZERO-byte copy is an answer, a path it lacks
//      is the install's, `shadows` lists what it shadows out of what the readers asked for,
//      and taking the map off puts the install back;
//   2. the registries read through it see the map's types (against the developer's own copy of
//      DotA v6.77b AI when it is in the install).
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { MapTableSource } = B("vfs", "mapTables.js");
const { loadUnitRegistry } = B("data", "units.js");
const { loadAbilityRegistry } = B("data", "abilities.js");
const { loadItemRegistry } = B("data", "items.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

/** A DataSource over a plain table of files, case- and slash-insensitive like an archive. */
function memory(label, files) {
  const key = (p) => p.replace(/\//g, "\\").replace(/^\\+/, "").toLowerCase();
  const map = new Map(Object.entries(files).map(([p, s]) => [key(p), new TextEncoder().encode(s)]));
  const src = {
    label,
    exists: (p) => map.has(key(p)),
    rawBytes: (p) => map.get(key(p)) ?? null,
    read: async (p) => { const b = src.rawBytes(p); if (!b) throw new Error(p); return b; },
    list: () => [...map.keys()],
  };
  return src;
}
const text = (b) => (b ? new TextDecoder().decode(b) : null);

console.log("the source");
{
  const install = memory("install", { "Units\\UnitData.slk": "install units", "Units\\CampaignUpgradeFunc.txt": "[Rhme]", "Units\\ItemFunc.txt": "install items" });
  const map = memory("map", { "units/unitdata.slk": "map units", "Units\\CampaignUpgradeFunc.txt": "" });
  const tables = new MapTableSource(install);
  check("with no map on it, it is the install", text(tables.rawBytes("Units\\UnitData.slk")), "install units");
  tables.rawBytes("Units\\CampaignUpgradeFunc.txt");
  tables.rawBytes("Units\\ItemFunc.txt");
  check("it shadows only the files a reader asked for and the map carries (any case, any slash)",
    tables.shadows(map).sort(), ["units\\campaignupgradefunc.txt", "units\\unitdata.slk"]);
  tables.setMap(map);
  check("the map's copy wins", text(tables.rawBytes("Units\\UnitData.slk")), "map units");
  check("a ZERO-byte copy is the map's answer, not a miss", text(tables.rawBytes("Units\\CampaignUpgradeFunc.txt")), "");
  check("a file the map lacks is the install's", text(tables.rawBytes("Units\\ItemFunc.txt")), "install items");
  tables.setMap(null);
  check("taking the map off puts the install back", text(tables.rawBytes("Units\\UnitData.slk")), "install units");
}

console.log("\nthe Optimizer's merged profiles (MiniDota 0.49): an empty Func file beside a full Strings one");
{
  const merged = "[n005]\nArt=BTNTavern.blp\nName=Tavern\nSellunits=U000,H001\n";
  const tables = new MapTableSource(memory("install", { "Units\\CampaignUnitFunc.txt": "install", "Units\\OrcUnitFunc.txt": "install" }));
  tables.setMap(memory("map", { "Units\\CampaignUnitFunc.txt": "", "Units\\CampaignUnitStrings.txt": merged, "Units\\OrcUnitFunc.txt": "", "Units\\OrcUnitStrings.txt": "" }));
  check("the Func half answers with the file the keys are in", text(tables.rawBytes("Units\\CampaignUnitFunc.txt")), merged);
  check("a pair that is empty on both sides still says 'none'", text(tables.rawBytes("Units\\OrcUnitFunc.txt")), "");
}

console.log("\nan omitted Data cell is ZERO, a dash is not this ability's column");
{
  // One custom spell on Blizzard, the way an optimised map writes it: DataA1 set, DataB1 a
  // dash, DataC1 simply not in the file (an SLK writes no cell for a 0).
  const slk = [
    "ID;PWXL;N;E", "B;X7;Y3;D0",
    'C;X1;Y1;K"alias"', 'C;X2;K"code"', 'C;X3;K"levels"', 'C;X4;K"DataA1"', 'C;X5;K"DataB1"', 'C;X6;K"DataC1"', 'C;X7;K"Cast1"',
    'C;X1;Y2;K"A15S"', 'C;X2;K"AHbz"', "C;X3;K1", "C;X4;K10", 'C;X5;K"-"',
    'C;X1;Y3;K"A06P"', 'C;X2;K"AHbz"', "C;X3;K1", "C;X4;K10", "C;X7;K1",
    "E",
  ].join("\r\n");
  const reg = loadAbilityRegistry(memory("map", {
    "Units\\AbilityData.slk": slk,
    // A rank a map EMPTIED keeps its place (DotA's `A20L`: rank 1 blanked so it draws no button).
    "Units\\HumanAbilityStrings.txt": '[A15S]\r\nTip="","Decay - [Level 2]"\r\nUbertip="","Second rank."\r\n',
    // Two buffs: one tooltip written bare, as a map's own file may, and one quoted as every
    // stock one with a comma in it is.
    "Units\\OrcAbilityStrings.txt": '[B000]\r\nBufftip=Cursed\r\nBuffubertip=Lasts <A15S,Dur1> seconds, then ends.\r\n' +
      '[B001]\r\nBuffubertip="This unit is stunned; it cannot move, attack or cast spells."\r\n',
  }));
  check("an emptied rank-1 Tip stays rank 1's", reg.get("A15S")?.tips, ["", "Decay - [Level 2]"]);
  check("…and its Ubertip", reg.get("A15S")?.uberTips, ["", "Second rank."]);
  // Hive "Facts Megathread" fact 34: a buff's extended tooltip ends at its first comma.
  check("a bare buff tooltip ends at its first comma, placeholder and all", reg.buff("B000")?.tip, "Lasts <A15S");
  check("…a quoted one keeps its commas, as the stock stun's does", reg.buff("B001")?.tip, "This unit is stunned; it cannot move, attack or cast spells.");
  const lvl = reg.get("A15S")?.levelData[0];
  check("the cell that is there reads its number", lvl?.data[0], 10);
  check("a dash stays 'not stated', so a handler's default can speak", Number.isNaN(lvl?.data[1]), true);
  check("an omitted cell is 0 — not the stock spell's number", lvl?.data[2], 0);

  // …and the gap between a wave spell's waves is its Casting Time: the same ten waves are a
  // ten-second channel with Cast 1 (DotA's Upheaval) and no channel at all with none (Decay).
  const { waveSchedule } = B("sim", "spells.js");
  const length = (id) => { const w = waveSchedule(reg.get(id).levelData[0]); return w.waves * w.interval; };
  check("ten waves a Casting Time of 1 apart channel for ten seconds", length("A06P"), 10);
  check("ten waves with no Casting Time are instant", length("A15S"), 0);
}

console.log("\nan optimised map (DotA v6.77b AI)");
const DOTA = join(REPO, "Warcraft III", "Maps", "Download", "DotA v6.77b AI 1.1.7 Fun 2.7c.w3x");
const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(DOTA) || !fs.existsSync(join(EXTRACT, "Units", "UnitData.slk"))) {
  console.log("  skip  no DotA v6.77b AI in Maps\\Download, or no extracted data (`pnpm data:extract`)");
} else {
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
  const install = {
    label: "ExtractedData",
    exists: (p) => onDisk(p) !== null,
    rawBytes: (p) => { const f = onDisk(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; },
    read: async (p) => install.rawBytes(p),
    list: () => [],
  };
  const mpqMod = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
  const archive = new (mpqMod.default ?? mpqMod).Archive();
  archive.load(new Uint8Array(fs.readFileSync(DOTA)), true);
  const norm = (p) => p.replace(/\//g, "\\").replace(/^\\+/, "");
  const map = {
    label: "map",
    exists: (p) => archive.has(norm(p)),
    rawBytes: (p) => archive.get(norm(p))?.bytes() ?? null,
    read: async (p) => map.rawBytes(p),
    list: () => archive.getFileNames(),
  };

  const tables = new MapTableSource(install);
  const stockUnits = loadUnitRegistry(tables);
  const stockAbilities = loadAbilityRegistry(tables);
  loadItemRegistry(tables);
  const shadowed = tables.shadows(map);
  check("the map ships its own unit, ability and item tables", ["units\\unitdata.slk", "units\\abilitydata.slk", "units\\itemdata.slk"].every((p) => shadowed.includes(p)), true);
  // `ncop` the Circle of Power is stock; `u00B` and `A00Y` are ids only the map's tables define.
  check("the install alone knows none of the map's ids", [stockUnits.get("u00B") !== undefined, stockAbilities.get("A00Y") !== undefined], [false, false]);
  tables.setMap(map);
  const units = loadUnitRegistry(tables);
  const abilities = loadAbilityRegistry(tables);
  check("read through the map, its unit types exist", [units.get("u00B") !== undefined, units.get("ncop") !== undefined], [true, true]);
  check("…and so do its abilities", abilities.get("A00Y") !== undefined, true);
  check("…a few hundred heroes' worth of them", units.all().filter((d) => d.isHero).length > 100, true);
  // Channel (`ANcl`) aims, hides and answers to an order per ROW (data/abilities.ts shapeChannel):
  // Treant Protector's three are a no-target, a unit-target and a unit-or-point spell.
  const ch = (id) => { const d = abilities.get(id); return d ? [d.target, d.order, !!d.buttonHidden] : null; };
  check("a Channel's aim and order come off its own row (Overgrowth / Leech Seed / Living Armor)",
    [ch("A07Z"), ch("A26N"), ch("A2ML")], [["none", "channel", false], ["unit", "thunderbolt", false], ["point", "creepheal", false]]);
  // A skill with no Researchbuttonpos sits at 0,0 on the learn page, not at its Buttonpos.
  check("Forked Lightning (no Researchbuttonpos) learns from the top-left cell", [abilities.get("A010")?.learnX, abilities.get("A010")?.learnY], [0, 0]);
  // A map's own UnitUI.slk may write `file` WITH the extension the author typed — eleven of
  // this map's rows do (`units\\orc\\WolfRider\\WolfRider.mdl`, `cloud7777.mdx`), where the
  // stock table writes it bare. Appended to blindly that asked for `WolfRider.mdl.mdx`.
  check("a `file` written .mdl is its .mdx", units.get("H721")?.model, "units\\orc\\WolfRider\\WolfRider.mdx");
  check("a `file` written .mdx is not doubled", units.get("H704")?.model, "cloud7777.mdx");
  check("no unit asks for a doubled extension", units.all().filter((d) => /\.(mdl|mdx)\.mdx$/i.test(d.model)).map((d) => d.id), []);

  // A map optimizer drops every "-" cell, so this map's UnitData.slk has rows with NO turnRate
  // where the stock table writes "-". A blank in a row that exists is "cannot turn" all the
  // same: the Scourge's Ziggurat towers must not swivel, the Sentinel's Ancient Protectors
  // (turnRate 0.4, written out) still do, and so does the stock Tree of Life.
  check("a tower row with no turnRate cell cannot turn", ["u00M", "u00D", "u00N", "u00T"].map((id) => units.get(id)?.turnRate), [0, 0, 0, 0]);
  check("…a row that states one keeps it", [units.get("e00R")?.turnRate, stockUnits.get("etol")?.turnRate, stockUnits.get("uzg1")?.turnRate], [0.4, 0.4, 0]);

  // Every hero skill DotA defines is built on a base code the engine knows — Channel, Magic
  // Leash, the Spellbook, Phase Shift, Permanent Invisibility/Immolation and the item codes a
  // map hands a hero (Spell Shield's AIdd, Darkness' AIct…); an unknown code is dropped from the
  // hero (RtsController.buildInitialAbilities), which is how 200 skills were missing.
  const { KNOWN_ABILITIES } = B("data", "abilities.js");
  const unknown = new Set();
  for (const d of units.all()) if (d.isHero) for (const id of d.heroAbilities) { const ab = abilities.get(id); if (ab && !KNOWN_ABILITIES[ab.code]) unknown.add(ab.code); }
  check("every DotA hero skill's base code is one the engine casts or applies", [...unknown], []);
  check("a spellbook's contents come off its row (Job Change)", abilities.get("A5OZ")?.bookSpells?.slice(0, 3), ["A5PH", "A5PI", "A5QV"]);
  // …and a type's Point Value, which DotA routes every shop purchase on.
  check("a sold dummy unit carries its Point Value (UnitData.slk points)", units.get("h02G")?.points, 200);
}

// A HERO's vitals are its base columns plus its attributes, worked out by the loader. The derived
// `realHP`/`realM`/`realdef` are Blizzard's spreadsheet of that same sum, and an optimiser drops them
// (MiniDota 0.49 ships none): read off them, its Paladin was born with 90 hit points and no mana.
console.log("\na hero's life, mana and armour with the derived columns dropped");
{
  const sheet = (rows) => "ID;PWXL;N;E\r\n" + rows.flatMap((r, y) => r.map((v, x) => `C;X${x + 1};Y${y + 1};K${typeof v === "number" ? v : `"${v}"`}`)).join("\r\n") + "\r\nE\r\n";
  const src = memory("map", {
    "Units\\UnitData.slk": sheet([["unitID", "race"], ["Hpal", "human"], ["hfoo", "human"]]),
    "Units\\unitUI.slk": sheet([["unitUIID", "file"], ["Hpal", "units\\human\\HeroPaladin\\HeroPaladin"], ["hfoo", "units\\human\\Footman\\Footman"]]),
    "Units\\UnitBalance.slk": sheet([["unitBalanceID", "HP", "manaN", "def", "STR", "INT", "AGI", "Primary"], ["Hpal", 200, 0, 2, 22, 17, 13, "STR"], ["hfoo", 420, 0, 2, 0, 0, 0, "_"]]),
  });
  const reg = loadUnitRegistry(src);
  const of = (id) => { const d = reg.get(id); return d && [d.hitPoints, d.mana, d.armor]; };
  check("the Paladin: 200 + 22×25, 17×15, 2 − 2 + 13×0.3", of("Hpal"), [750, 255, 3.9]);
  check("a Footman has no attributes to add", of("hfoo"), [420, 0, 2]);
}
if (fs.existsSync(join(EXTRACT, "Units", "UnitBalance.slk"))) {
  // …and the install's own derived columns agree with the sum, hero for hero.
  const { MappedData } = require("mdx-m3-viewer/dist/cjs/utils/mappeddata");
  // Case-insensitive, as the archives are: the files on disk are spelled as the extractor found them.
  const find = (p) => p.split("\\").filter(Boolean).reduce((dir, part) => {
    const hit = dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase()) : undefined;
    return hit ? join(dir, hit) : null;
  }, EXTRACT);
  const disk = { label: "disk", exists: (p) => find(p) !== null, list: () => [], read: async (p) => disk.rawBytes(p), rawBytes: (p) => { const f = find(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; } };
  const reg = loadUnitRegistry(disk);
  const table = new MappedData(fs.readFileSync(join(EXTRACT, "Units", "UnitBalance.slk"), "latin1"));
  let heroes = 0;
  const off = [];
  for (const d of reg.all()) {
    if (!d.isHero) continue;
    heroes++;
    const r = table.getRow(d.id);
    const [hp, mp, def] = [r.number("realHP"), r.number("realM"), r.number("realdef")];
    if (d.hitPoints !== hp || d.mana !== mp || Math.abs(d.armor - def) > 0.051) off.push(`${d.id} ${d.hitPoints}/${hp} ${d.mana}/${mp} ${d.armor}/${def}`);
  }
  check(`the install's realHP/realM/realdef, ${heroes} heroes`, [heroes > 40, off], [true, []]);
}

// Two maps that keep the install's tables and edit them through their w3u/w3a: every STOCK
// ability their units and heroes carry is one the engine casts or applies — the melee units' own
// (Taunt, War Club, Spell Steal, Mana Flare, Phoenix Fire, Sentinel…), Mal'Ganis's two and
// Monsoon (tools/tests/sim-stock-abilities-test.cjs runs each).
{
  const { applyMapUnitData, applyMapAbilityData } = B("data", "objectData.js");
  const { KNOWN_ABILITIES } = B("data", "abilities.js");
  const WANTED = ["ANsl", "ANdc", "ANmo", "Atau", "Asps", "Apos", "ANsu", "Aesn", "Assp", "Aspd", "Amfl", "Acor", "Agra", "Afrz",
    "Apxf", "Asac", "Arng", "Acoi", "Adec", "Abof", "Aflk", "Afsh", "Acha", "Aimp", "Agyv", "Alit", "Awan"];
  for (const file of ["BleachVsOnepiece13.w3x", "Balanced Hero Survival v0.91.w3x"]) {
    const path = join(REPO, "Warcraft III", "Maps", "Download", file);
    if (!fs.existsSync(path) || !fs.existsSync(join(EXTRACT, "Units", "UnitData.slk"))) {
      console.log(`  skip  no ${file} in Maps\\Download, or no extracted data`);
      continue;
    }
    console.log(`\n${file}`);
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
    const install = { label: "ExtractedData", exists: (p) => onDisk(p) !== null, rawBytes: (p) => { const f = onDisk(p); return f ? new Uint8Array(fs.readFileSync(f)) : null; }, read: async (p) => install.rawBytes(p), list: () => [] };
    const mpqMod = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
    const archive = new (mpqMod.default ?? mpqMod).Archive();
    archive.load(new Uint8Array(fs.readFileSync(path)), true);
    const get = (p) => archive.get(p)?.bytes() ?? null;
    const map = { label: "map", exists: (p) => archive.has(p.replace(/\//g, "\\")), rawBytes: (p) => get(p.replace(/\//g, "\\")), read: async (p) => map.rawBytes(p), list: () => archive.getFileNames() };
    const tables = new MapTableSource(install);
    tables.setMap(map);
    const units = loadUnitRegistry(tables);
    const abilities = loadAbilityRegistry(tables);
    const wts = get("war3map.wts") ?? undefined;
    if (get("war3map.w3u")) applyMapUnitData(units, get("war3map.w3u"), wts);
    if (get("war3map.w3a")) applyMapAbilityData(abilities, get("war3map.w3a"), install.rawBytes("Units\\AbilityMetaData.slk"), wts);
    const seen = new Set();
    const unknown = new Set();
    for (const d of units.all()) for (const id of [...d.abilities, ...d.heroAbilities]) {
      const ab = abilities.get(id);
      if (!ab || !WANTED.includes(ab.code)) continue;
      seen.add(ab.code);
      if (!KNOWN_ABILITIES[ab.code]) unknown.add(ab.code);
    }
    check(`the map's units carry some of them (${seen.size} codes)`, seen.size > 10, true);
    check("…and every one is a code the engine knows", [...unknown], []);
  }
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall map-table checks passed");
