// Headless check of the mods laid over the install (src/vfs/mods.ts, vfs/mergeText.ts): the higher mod
// wins, and whatever a mod leaves out, a file or one entry of a table, is the game's own.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const built = (p) => require(join(REPO, ".sim-build", "src", p));
const { ModsDataSource, modGamePath, GAME_FOLDER } = built("vfs/mods.js");
const { isEndPiece, clearEdgeVeil, isConsoleTile } = built("ui/consoleCaps.js");
const { EditionDataSource } = built("vfs/edition.js");
const { PatchDataSource } = built("vfs/patch.js");
const { setMapDataSet } = built("data/edition.js");
const { soundLength } = built("audio/soundLength.js");
const { MappedData } = require("mdx-m3-viewer/dist/cjs/utils/mappeddata");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => b && new TextDecoder().decode(b);
function source(files) {
  const at = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  const key = (p) => p.replace(/\//g, "\\").toLowerCase();
  return {
    label: "game", exists: (p) => at.has(key(p)), rawBytes: (p) => (at.has(key(p)) ? enc(at.get(key(p))) : null),
    read: async (p) => { if (!at.has(key(p))) throw new Error(p); return enc(at.get(key(p))); }, list: () => Object.keys(files),
  };
}
const mod = (id, files) => ({
  id, title: id, url: "", paths: Object.keys(files), archives: [], game: false, open: () => null,
  read: async (p) => { if (files[p] === null) throw new Error("gone"); return enc(files[p]); }, readSync: (p) => (files[p] === null ? null : enc(files[p])),
});
const row = (vfs, path, id) => { const m = new MappedData(); m.load(dec(vfs.rawBytes(path))); return m.map[id]?.map; };
const slk = (rows) => ["ID;PWXL;N;E", ...rows.flatMap((r, y) => r.map((v, x) => (v === null ? null : `C;X${x + 1};Y${y + 1};K${typeof v === "number" ? v : `"${v}"`}`)).filter(Boolean)), "E"].join("\r\n");

(async () => {
  const game = source({
    "Units\\Orc\\Grunt\\GruntWhat1.wav": "game grunt", "Units\\Orc\\Peon\\PeonWhat1.wav": "game peon", "UI\\Icon.blp": "game icon", "UI\\Path.tga": "game path",
    "Movies\\Audio\\IntroX.mp3": "game film",
    "Units\\OrcUnitStrings.txt": "// words\r\n[ogru]\r\nName=Grunt\r\nTip=Train Grunt\r\n\r\n[opeo]\r\nName=Peon\r\n",
    "Custom_V1\\Units\\OrcUnitStrings.txt": "[ogru]\r\nName=Custom Grunt\r\nUbertip=Custom words\r\n",
    "Units\\UnitBalance.slk": slk([["unitBalanceID", "goldcost", "HP"], ["ogru", 200, 700], ["opeo", 75, 250]]),
    "Custom_V1\\Units\\UnitBalance.slk": slk([["unitBalanceID", "goldcost", "HP"], ["ogru", 200, 680]]),
    "UI\\FrameDef\\GlobalStrings.fdf": 'StringList {\n  OK "OK",\n  CANCEL "Cancel",\n}\n',
    "UI\\FrameDef\\Glue\\Menu.fdf": 'Frame "FRAME" "Menu" {\n}\n',
  });
  const low = {
    "Units/Orc/Grunt/GruntWhat1.mp3": "low grunt", "Units/Orc/Peon/PeonWhat1.wav": "low peon", "ui/icon.dds": "low icon", "ui/path.dds": "not a tga",
    "Units/OrcUnitStrings.txt": "[ogru]\nName=Low Grunt\nHotkey=G\n[onew]\nName=New\n",
    "Units/UnitBalance.slk": slk([["unitBalanceID", "HP", "extra"], ["ogru", 999, 5], ["onew", 1, null]]),
    "readme.txt": "hello", "New/Sound.wav": "new",
    "UI/FrameDef/GlobalStrings.fdf": 'StringList {\n  OK "Dobře",\n}\n', "UI/FrameDef/Glue/Menu.fdf": 'Frame "FRAME" "Other" {\n}\n',
    "movies/audio/introx.flac": "low film",
  };
  const high = { "Units/Orc/Grunt/GruntWhat1.wav": "high grunt", "Units/OrcUnitStrings.txt": "[ogru]\r\nname=High Grunt\r\n", "UI/Icon.blp": null };
  const vfs = new ModsDataSource(game, [mod("high", high), mod("low", low)]);

  check("the higher mod wins, by either name", dec(vfs.rawBytes("units/orc/grunt/gruntwhat1.wav")), "high grunt");
  check("…and the other way up", dec(new ModsDataSource(game, [mod("low", low), mod("high", high)]).rawBytes("Units\\Orc\\Grunt\\GruntWhat1.wav")), "low grunt");
  check("a file only the lower one has is its", dec(await vfs.read("Units\\Orc\\Peon\\PeonWhat1.wav")), "low peon");
  check("a .flac answers for the game's .mp3", dec(await vfs.read("Movies\\Audio\\IntroX.mp3")), "low film");
  check("a .dds never answers for a .tga", dec(vfs.rawBytes("UI\\Path.tga")), "game path");
  check("a .dds answers for a .blp", dec(new ModsDataSource(game, [mod("low", low)]).rawBytes("UI\\Icon.blp")), "low icon");
  check("a mod file that is gone leaves the next one's", [dec(vfs.rawBytes("UI\\Icon.blp")), dec(await vfs.read("UI\\Icon.blp"))], ["low icon", "low icon"]);
  check("…then the game's", dec(new ModsDataSource(game, [mod("high", high)]).rawBytes("UI\\Icon.blp")), "game icon");
  check("no mod, no change", dec(vfs.rawBytes("UI\\FrameDef\\Glue\\None.fdf")), null);
  check("only new names are listed", vfs.list().filter((n) => !game.exists(n)), ["ui\\path.dds", "New\\Sound.wav"]);

  check("words: each entry from the highest that has it", row(vfs, "Units\\OrcUnitStrings.txt", "ogru"), { name: "High Grunt", tip: "Train Grunt", hotkey: "G" });
  check("…an entry no mod has is the game's", row(vfs, "Units\\OrcUnitStrings.txt", "opeo"), { name: "Peon" });
  check("…and one only a mod has is there", row(vfs, "Units\\OrcUnitStrings.txt", "onew"), { name: "New" });
  check("a table: cell by cell, by name", row(vfs, "Units\\UnitBalance.slk", "ogru"), { unitbalanceid: "ogru", goldcost: "200", hp: "999", extra: "5" });
  check("…rows a mod leaves out stay", row(vfs, "Units\\UnitBalance.slk", "opeo").hp, "250");
  check("…rows it adds are there", row(vfs, "Units\\UnitBalance.slk", "onew").hp, "1");
  check("a StringList keeps what the mod lacks", /OK "OK"[\s\S]*CANCEL "Cancel"[\s\S]*OK "Dobře"/.test(dec(vfs.rawBytes("UI\\FrameDef\\GlobalStrings.fdf"))), true);
  check("a screen is replaced whole", dec(vfs.rawBytes("UI\\FrameDef\\Glue\\Menu.fdf")), low["UI/FrameDef/Glue/Menu.fdf"]);

  // The whole mount, on a campaign chapter (docs/editions.md): the dub is heard there, the numbers are the chapter's.
  const mounted = new EditionDataSource(new PatchDataSource(vfs));
  setMapDataSet("custom");
  check("a campaign has the mod's words", row(mounted, "Units\\OrcUnitStrings.txt", "ogru"), { name: "High Grunt", ubertip: "Custom words", hotkey: "G" });
  check("…and its own numbers", row(mounted, "Units\\UnitBalance.slk", "ogru").hp, "680");
  setMapDataSet("melee");

  check("a plain path", modGamePath("Units/Orc/Grunt/Grunt.mdx"), "Units\\Orc\\Grunt\\Grunt.mdx");
  check("Reforged's store, a language", modGamePath("war3.w3mod/_locales/enus.w3mod/Units/OrcUnitStrings.txt"), "Units\\OrcUnitStrings.txt");
  check("…a tileset, with no outer folder", modGamePath("_tilesets/z.w3mod/ReplaceableTextures/Cliff/Cliff0.dds"), "Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.dds");
  check("…its HD graphics are not ours to draw", modGamePath("war3.w3mod/_hd.w3mod/Units/x.mdx"), null);
  check("a readme stands for nothing", modGamePath("readme.txt"), null);
  check("…but a texture beside the folders is one a model names with no folder", modGamePath("Bandit_Skin.blp"), "Bandit_Skin.blp");

  // A picture where no one has one is the mod's own by that name (Rebirth's Ancient of Wonders).
  const stray = new ModsDataSource(source({ "Textures\\Dust.blp": "game dust" }), [
    mod("above", { "Units/A/Skin.tga": "above skin", "Units/A/Dust.blp": "above dust", "Units/A/Icon.blp": "above icon", "Units/A/Both.blp": "above both" }), mod("below", { "Both.blp": "below both", "Units/A.txt": "" }),
  ]);
  const got = (p) => dec(stray.rawBytes(p));
  check("a picture named with no folder, and by its other kind", [got("skin.tga"), got("Skin.blp"), stray.exists("Textures\\Skin.blp")], ["above skin", "above skin", true]);
  check("…never in place of the game's, or of a mod's that is where it is named", [got("Textures\\Dust.blp"), got("Both.blp")], ["game dust", "below both"]);
  check("…and a missing icon stays missing", [got("ReplaceableTextures\\CommandButtons\\Icon.blp"), got("UI\\Icon.blp"), stray.exists("Nobody.blp")], [null, null, false]);

  // The ground's later names: Classic Remastered's cliffs, and its terrain pack's `_diffuse`.
  const ground = new ModsDataSource(source({ "TerrainArt\\Ruins\\Ruins_Dirt.blp": "game dirt", "Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp": "game cliff", "Z.mpq:ReplaceableTextures\\Cliff\\Cliff1.blp": "game cliff 1" }), [
    mod("pack", { "terrainart/ruins/ruins_dirt_diffuse.blp": "pack dirt", "terrainart/lordaeronsummer/lords_cliff1_diffuse.blp": "pack cliff" }),
    mod("remaster", { "terrainart/ruins/ruins_dirt.blp": "remaster dirt", "terrainart/ruins/ruins_cliff0.blp": "remaster cliff" }),
  ]);
  check("a tile by its HD name, the higher mod first", dec(ground.rawBytes("TerrainArt\\Ruins\\Ruins_Dirt.blp")), "pack dirt");
  check("a tileset's cliff, from beside its tiles", dec(ground.rawBytes("Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp")), "remaster cliff");
  check("…and one no mod has is the game's", dec(ground.rawBytes("Z.mpq:ReplaceableTextures\\Cliff\\Cliff1.blp")), "game cliff 1");
  // Vision Mod's are the same names as `.dds`, its cliffs under the word Reforged gives the classic ones.
  const later = new ModsDataSource(source({ "TerrainArt\\Ruins\\Ruins_Dirt.blp": "game dirt", "Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp": "game cliff" }), [
    mod("vision", { "terrainart/ruins/ruins_dirt_diffuse.dds": "vision dirt", "_tilesets/z.w3mod/replaceabletextures/cliff/cliff0legacy_diffuse.dds": "vision cliff" }),
  ]);
  check("both as DDS", [dec(later.rawBytes("TerrainArt\\Ruins\\Ruins_Dirt.blp")), dec(later.rawBytes("Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp"))], ["vision dirt", "vision cliff"]);
  check("Lordaeron Summer's, which the game keeps in no archive", [ground.exists("L.mpq:ReplaceableTextures\\Cliff\\Cliff1.blp"), ground.exists("A.mpq:ReplaceableTextures\\Cliff\\Cliff1.blp")], [true, false]);

  // A pack for a map's Import Manager: no game folders, each file known by its name.
  const pack = { "_loose/Hall.mdx": "pack hall", "_loose/Roof_HD.blp": "pack roof", "_loose/assets/Icon/BTNHall.dds": "pack icon", "_loose/Splats/W_Splat.blp": "winter splat", "_loose/Splat.blp": "pack splat", "_loose/Cliff0.blp": "pack cliff", "_loose/readme.html": "words" };
  const own = { "W.mpq:ReplaceableTextures\\Splats\\Splat.blp": "game winter", "Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp": "ruins cliff" };
  const hall = source({ "Buildings\\Human\\Hall\\Hall.mdx": "game hall", "ReplaceableTextures\\CommandButtons\\BTNHall.blp": "game icon", "UI\\readme.html": "game words", ...own });
  const packed = new ModsDataSource(hall, [mod("pack", pack)]);
  const says = (p, v = packed) => dec(v.rawBytes(p));
  check("a loose model stands for the game's of that name", says("Buildings\\Human\\Hall\\Hall.mdx"), "pack hall");
  check("…its texture for the path the model asks", says("Textures\\Roof_HD.blp"), "pack roof");
  check("…a .dds icon for the .blp", says("ReplaceableTextures\\CommandButtons\\BTNHall.blp"), "pack icon");
  check("…a tileset's by its letter, the plain one for the rest", [says("W.mpq:ReplaceableTextures\\Splats\\Splat.blp"), packed.exists("A.mpq:ReplaceableTextures\\Splats\\Splat.blp"), says("ReplaceableTextures\\Splats\\Splat.blp")], ["winter splat", false, "pack splat"]);
  check("…one tileset's cliff never on another's", [says("Z.mpq:ReplaceableTextures\\Cliff\\Cliff0.blp"), says("ReplaceableTextures\\Cliff\\Cliff0.blp")], ["ruins cliff", "pack cliff"]);
  check("…and only art", says("UI\\readme.html"), "game words");
  check("a higher mod still wins over a pack", says("Buildings\\Human\\Hall\\Hall.mdx", new ModsDataSource(hall, [mod("top", { "buildings/human/hall/hall.mdx": "top hall" }), mod("pack", pack)])), "top hall");

  check("the game's own file under a mod's", [dec(vfs.rawBytes(GAME_FOLDER + "UI\\Icon.blp")), dec(vfs.rawBytes(GAME_FOLDER + "Units\\Orc\\Peon\\PeonWhat1.wav")), dec(await vfs.read(GAME_FOLDER + "Units\\Orc\\Peon\\PeonWhat1.wav")), vfs.exists(GAME_FOLDER + "New\\Sound.wav")],
    ["game icon", "game peon", "game peon", false]);
  // A side panel of the game's fills its picture; Kenshin Classic+'s is 39 texels of 512, by the console.
  const panel = (from, to) => Uint8Array.from({ length: 64 * 8 }, (_, i) => (i % 64 >= from && i % 64 < to ? 255 : 0));
  check("a side panel that is an end piece already", [isEndPiece(panel(0, 64), 64, "left"), isEndPiece(panel(59, 64), 64, "left"), isEndPiece(panel(0, 5), 64, "right")], [false, true, true]);
  // Its human tiles have a faint line down each edge, over nothing: the seam in the portrait's window.
  const tile = Uint8Array.from({ length: 5 * 4 * 4 }, (_, i) => (i % 4 < 3 ? 0 : [
    36, 0, 0, 0, 40,
    36, 0, 0, 0, 255, // a real edge
    36, 9, 0, 0, 40, // art beside the left one
    0, 0, 0, 0, 0,
  ][i >> 2]));
  clearEdgeVeil(tile, 5, 4);
  check("a stray line on a console tile's edge is wiped", [...tile].filter((_, i) => i % 4 === 3),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 36, 9, 0, 0, 0, 0, 0, 0, 0, 0]);
  check("…and it is asked of console tiles alone", ["UI\\Console\\Human\\HumanUITile01", "UI\\Console\\Orc\\OrcUITile-InventoryCover.blp", "UI\\Widgets\\Console\\Human\\CommandButton\\human-button-lvls-overlay.blp"].map(isConsoleTile), [true, true, false]);
  const flac = new Uint8Array(42);
  flac.set(enc("fLaC"));
  flac.set([0x0a, 0xc4, 0x42, 0xf0, 0x00, 0x06, 0xba, 0xa8], 18); // 44 100 Hz, 441 000 samples
  check("a FLAC's length", soundLength(flac), 10);

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("all ok");
})();
