// The lobby / loading-screen minimap markers (src/world/mapPreview.ts) against the install's
// own maps.
//
// Two things are pinned. WHERE the picture is: war3mapMap.blp shows the PLAYABLE area
// contain-fitted into a square, so a gold mine read off war3mapUnits.doo must land on the
// pixel the map's own war3map.mmp puts it — across every stock map that has both. And WHAT
// the markers come from: a custom map's mmp, which is all a protected hero map still has (its
// units are made by the script), and a 1.31+ editor's war3mapUnits.doo, which parses to
// nothing unless it is read with the w3i's build version (Sunhoof Mesa ATR, doo v8).
//
// Run: pnpm sim:test (needs `Warcraft III/Maps`; the Download maps are checked when present).
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
const MAPS = join(REPO, "Warcraft III", "Maps");
if (!fs.existsSync(MAPS)) { console.log("Run with a Warcraft III install in `Warcraft III/`."); process.exit(2); }
fs.writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const B = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { readMapPreview } = B("world", "mapPreview.js");
const { MpqDataSource } = B("vfs", "mpq.js");
const { readW3i } = B("compat", "w3i.js");
const { hasBlizzardSignature, mapMaker } = B("world", "mapSignature.js");
const { minimapPicture, parseMapInfo } = B("world", "mapInfo.js");
const { supportsReconnect } = B("world", "reconnect.js");
const { parseMapUnits } = B("world", "mapUnits.js");

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
}
const read = (path) => new Uint8Array(fs.readFileSync(path));
const px = (preview, d) => (d / preview.width) * 256;

// 1. Every stock melee map: each placed gold mine on an mmp gold marker, within 1.5 px of 256.
let maps = 0, worst = 0, worstMap = "";
for (const name of fs.readdirSync(MAPS).filter((n) => /\.w3m$/i.test(n))) {
  const bytes = read(join(MAPS, name));
  const preview = readMapPreview(bytes, () => true);
  const mpq = new MpqDataSource("m", bytes);
  const build = readW3i(mpq.rawBytes("war3map.w3i")).info.getBuildVersion();
  const mines = parseMapUnits(mpq.rawBytes("war3mapUnits.doo"), build).filter((u) => u.typeId === "ngol");
  const marked = preview.markers.filter((m) => m.kind === "gold");
  if (mines.length !== marked.length) { worst = Infinity; worstMap = `${name}: ${mines.length} mines, ${marked.length} marked`; continue; }
  for (const g of mines) {
    const d = Math.min(...marked.map((m) => Math.hypot(px(preview, m.x - g.x), px(preview, m.y - g.y))));
    if (d > worst) { worst = d; worstMap = name; }
  }
  maps++;
}
check(`stock melee maps: every gold mine on its mmp marker (${maps} maps, worst ${worst.toFixed(2)} px)`, maps > 30 && worst <= 1.5, worstMap);

// 2. The frame is the playable area, not the grid: (8)Battleground's red start is at the
//    mmp's (63, 216) — the whole-grid mapping put it at (76, 200).
{
  const bytes = read(join(MAPS, "(8)Battleground.w3m"));
  const preview = readMapPreview(bytes, () => true);
  const red = readW3i(new MpqDataSource("m", bytes).rawBytes("war3map.w3i")).info.players.find((p) => p.id === 0);
  const x = px(preview, red.startLocation[0] - preview.minX), y = 256 - px(preview, red.startLocation[1] - preview.minY);
  check(`Battleground: red's start lands on the mmp's (63, 216) — got (${x.toFixed(1)}, ${y.toFixed(1)})`, Math.hypot(x - 63, y - 216) <= 1.5);
}

// 3. Custom maps from Maps\Download, when the developer has them.
const DL = join(MAPS, "Download");
const optional = (file, fn) => {
  const path = join(DL, file);
  if (fs.existsSync(path)) fn(read(path));
  else console.log(`  skip  ${file} not in Maps\\Download`);
};
optional("(2)SunhoofMesa_v1.4_ATR.w3m", (bytes) => {
  const preview = readMapPreview(bytes, () => true);
  const count = (k) => preview.markers.filter((m) => m.kind === k).length;
  check(`Sunhoof Mesa ATR: 6 gold mines and 7 buildings (got ${count("gold")} / ${count("building")})`, count("gold") === 6 && count("building") === 7);
  const mpq = new MpqDataSource("m", bytes);
  const build = readW3i(mpq.rawBytes("war3map.w3i")).info.getBuildVersion();
  const units = parseMapUnits(mpq.rawBytes("war3mapUnits.doo"), build);
  check(`Sunhoof Mesa ATR: its v8 war3mapUnits.doo parses with the w3i's build version (${units.length} units)`, units.some((u) => u.typeId === "ngol"));
});
optional("Wofaa_v17_5_AI_2.w3x", (bytes) => {
  const preview = readMapPreview(bytes, () => true);
  const buildings = preview.markers.filter((m) => m.kind === "building").length;
  check(`World of Angel Arena: no war3mapUnits.doo, still its 37 mmp buildings (got ${buildings})`, buildings === 37);
});

// 3. The scroll beside the name (world/mapSignature.ts): every map the game shipped is
// signed, and a player's own — BootyBay_v.2.2 is an edited official one — is not.
const unsigned = fs.readdirSync(MAPS).filter((n) => /\.w3m$/i.test(n) && !hasBlizzardSignature(read(join(MAPS, n))));
check("every stock map carries Blizzard's signature", unsigned.length === 0, unsigned.join(", "));
optional("(2)BootyBay_v.2.2.w3m", (bytes) => check("an edited Booty Bay does not", !hasBlizzardSignature(bytes)));
const COMMUNITY = join(MAPS, "FrozenThrone", "Community");
if (fs.existsSync(COMMUNITY)) {
  const makerOf = (path) => parseMapInfo(read(path), "").maker;
  const wrong = fs.readdirSync(COMMUNITY).filter((n) => /\.w3x$/i.test(n) && makerOf(join(COMMUNITY, n)) !== "community");
  check("every Community map is a community one", wrong.length === 0, wrong.join(", "));
  const not = fs.readdirSync(MAPS).filter((n) => /\.w3m$/i.test(n) && makerOf(join(MAPS, n)) !== "blizzard");
  check("every stock map is Blizzard's own, its name misspelt or not", not.length === 0, not.join(", "));
}
check("an unsigned map is a player's, whoever it says it is by", mapMaker(false, "Blizzard Entertainment") === "player");
check("a file that is no archive does not", !hasBlizzardSignature(new Uint8Array(1024)));

// 4. Which maps a dropped player may come back to (world/reconnect.ts): every one the game shipped,
// the altered melee maps, and nobody else's custom map — an edited Candy War included.
const reconnects = (path) => supportsReconnect(parseMapInfo(read(path), ""));
for (const dir of [["Scenario"], ["FrozenThrone", "Scenario"], ["FrozenThrone", "Community"], ["FrozenThrone"], []]) {
  const at = join(MAPS, ...dir);
  if (!fs.existsSync(at)) continue;
  const not = fs.readdirSync(at).filter((n) => /\.w3[mx]$/i.test(n) && !reconnects(join(at, n)));
  check(`every map in Maps\\${dir.join("\\")} can be reconnected to`, not.length === 0, not.join(", "));
}
for (const [name, want] of [
  ["(2) Fairy Tale v1.3 ATR.w3x", true], ["(2)SunhoofMesa_v1.4_ATR.w3m", true], ["(2)BootyBay_v.2.2.w3m", true],
  ["ExtremeCandyWarAI.w3x", false], ["DotA v6.71b AI.w3x", false], ["BleachVsOnepiece13.w3x", false], ["Test of Faith v3.00.w3x", false],
]) {
  const at = join(MAPS, "Download", name);
  if (fs.existsSync(at)) check(`${name}: ${want ? "can" : "cannot"} be reconnected to`, reconnects(at) === want);
}

// 5. The author's own minimap picture (war3mapMap.tga) wins over the one the editor writes
// (war3mapMap.blp): Founders of the North's parchment over its dungeons.
{
  const holds = (files) => ({ rawBytes: (path) => files[path] ?? null });
  const tga = new Uint8Array([1]), blp = new Uint8Array([2]);
  check("a map with both minimaps shows the .tga", minimapPicture(holds({ "war3mapMap.tga": tga, "war3mapMap.blp": blp })) === tga);
  check("...and one with only the .blp shows that", minimapPicture(holds({ "war3mapMap.blp": blp })) === blp);
  check("...and one with neither has none", minimapPicture(holds({})) === null);
  const at = join(MAPS, "Download", "Founders Of The North 1.24.w3x");
  if (fs.existsSync(at)) {
    const own = new MpqDataSource("m", read(at)).rawBytes("war3mapMap.tga");
    const got = parseMapInfo(read(at), "").minimap;
    check("Founders of the North's minimap is its own .tga", !!own && !!got && Buffer.compare(Buffer.from(own), Buffer.from(got)) === 0);
  }
}

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nmap preview: all ok");
