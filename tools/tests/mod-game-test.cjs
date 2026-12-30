// Headless check of a whole-GAME mod (src/mods/games.ts, src/vfs/gameMod.ts): its archive is read, its
// tables stand in for the game's row by row, its races are found in its own files, and Computer+ stays out.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const built = (p) => require(join(REPO, ".sim-build", "src", p));
const { Archive } = require("mdx-m3-viewer/dist/cjs/parsers/mpq").default;
const { GameModDataSource } = built("vfs/gameMod.js");
const { setGameMods, playedGame, plusAllowed, gameHeader, sameGame, gameOf, gameName } = built("mods/games.js");
const { modRaces, modRace } = built("mods/races.js");
const { setGame } = built("data/edition.js");
const { MappedData } = require("mdx-m3-viewer/dist/cjs/utils/mappeddata");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const enc = (s) => new TextEncoder().encode(s.replace(/\r?\n/g, "\r\n"));
const dec = (b) => b && new TextDecoder().decode(b);
function source(files) {
  const at = new Map(Object.entries(files).map(([k, v]) => [k.toLowerCase(), v]));
  const key = (p) => p.replace(/\//g, "\\").toLowerCase();
  return {
    label: "game", exists: (p) => at.has(key(p)), rawBytes: (p) => (at.has(key(p)) ? enc(at.get(key(p))) : null),
    read: async (p) => enc(at.get(key(p))), list: () => Object.keys(files),
  };
}
const row = (vfs, path, id) => { const m = new MappedData(); m.load(dec(vfs.rawBytes(path))); return m.map[id]?.map; };

const archive = new Archive();
archive.resizeHashtable(16);
for (const [name, text] of Object.entries({
  "Scripts\\common.j": "type player extends handle\nnative GetRaceIndex takes nothing returns integer\n",
  "Units\\HumanUnitStrings.txt": "[hfoo]\nName=Guard\n",
  "UI\\war3skins.txt": "[Default]\nA=1\n[Human]\nA=1\n[Orc]\nA=1\n[Undead]\nA=1\n[NightElf]\nA=1\n[Naga]\nA=naga\n[BloodElf]\nA=elf\n",
  "UI\\FrameDef\\Glue\\PlayerSlot.fdf": 'Frame "MENU" "RacePopupMenuMenu" {\n MenuItem "RANDOM", -2,\n}\nFrame "MENU" "HandicapPopupMenuMenu" INHERITS "X" {\n'
    + ["RANDOM", "HUMAN", "ORC", "UNDEAD", "NIGHT_ELF", "NAGA", "OTHER"].map((k) => ` MenuItem "${k}", -2,\n`).join("") + "}\n",
  "UI\\FrameDef\\GlobalStrings.fdf": 'StringList {\n HUMAN "Human",\n ORC "Orc",\n UNDEAD "Undead",\n NIGHT_ELF "Night Elf",\n NAGA "Naga",\n OTHER "Blood Elf",\n}\n',
})) archive.set(name, enc(text));
const bytes = archive.save();
const tides = {
  id: "tides", title: "Tides", url: "", paths: ["English/Tides.mpq", "readme.txt"], archives: [{ path: "English/Tides.mpq", size: bytes.length }], game: true,
  read: async () => { throw new Error("not asked for"); }, readSync: () => null, open: () => bytes,
};
const game = source({
  "Scripts\\common.j": "type player extends handle\n",
  "Units\\HumanUnitStrings.txt": "[hfoo]\nName=Footman\nTip=Train Footman\n[hkni]\nName=Knight\n",
  "UI\\war3skins.txt": "[Human]\nA=1\nB=2\n",
});
const vfs = new GameModDataSource(game);

check("no such mod: the button stays a switch of two", [playedGame(), plusAllowed(), gameName()], [null, true, "The Frozen Throne"]);
setGameMods([tides]);
check("installed, and not chosen: still the game's own", [playedGame(), row(vfs, "Units\\HumanUnitStrings.txt", "hfoo").name, modRaces(vfs)], [null, "Footman", []]);
const saved = gameHeader();

setGame("tft", "tides");
check("chosen: it is what is played, and Computer+ is not", [playedGame()?.id, gameName(), plusAllowed()], ["tides", "Tides", false]);
check("a unit is the mod's alone, not a mix of the two", row(vfs, "Units\\HumanUnitStrings.txt", "hfoo"), { name: "Guard" });
check("…and one it does not mention is the game's", row(vfs, "Units\\HumanUnitStrings.txt", "hkni"), { name: "Knight" });
check("a list of settings keeps those it leaves out", row(vfs, "UI\\war3skins.txt", "Human"), { a: "1", b: "2" });
check("its races, by its own numbers", modRaces(vfs).map((r) => [r.index, r.label, r.skin, r.base]), [
  [1, "Human", "Human", "human"], [2, "Orc", "Orc", "orc"], [3, "Undead", "Undead", "undead"], [4, "Night Elf", "NightElf", "nightelf"],
  [5, "Naga", "Naga", "human"], [6, "Blood Elf", "BloodElf", "human"],
]);
check("a race still to be rolled is none", [modRace(vfs, 0), modRace(vfs, undefined), modRace(vfs, 5).label], [null, null, "Naga"]);
check("a match saved on the game is refused on the mod, by name", [sameGame(saved), gameOf(saved), gameOf(gameHeader())], [false, "The Frozen Throne", "Tides"]);

setGame("roc", null);
check("back again", [playedGame(), plusAllowed(), gameName(), row(vfs, "Units\\HumanUnitStrings.txt", "hfoo").name], [null, true, "Reign of Chaos", "Footman"]);
setGame("tft", "gone");
check("a mod since deleted leaves The Frozen Throne", [playedGame(), gameName()], [null, "The Frozen Throne"]);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
