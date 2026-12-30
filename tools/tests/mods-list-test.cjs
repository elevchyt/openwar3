// Headless check of Options → Mods' two rules (src/mods/): what a pasted link is read as, and that
// the HIGHER of two switched-on mods wins the files they share.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { readModLink } = require(join(REPO, ".sim-build", "src", "mods", "links.js"));
const { ModList } = require(join(REPO, ".sim-build", "src", "mods", "mock.js"));

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
const read = (t) => { const l = readModLink(t); return l && [l.site, l.kind, l.name]; };

check("Hive project", read("https://www.hiveworkshop.com/projects/warcraft-3-classic-hd.18/"), ["Hive Workshop", "page", "Warcraft 3 Classic HD"]);
check("Hive thread", read("https://www.hiveworkshop.com/threads/vision-mod.359817/"), ["Hive Workshop", "page", "Vision Mod"]);
check("Mod DB page", read("https://www.moddb.com/downloads/warcraft-3-reforged-mod-czd"), ["Mod DB", "page", "Warcraft 3 Reforged Mod Czd"]);
check("Nexus: a number is no name", read("https://www.nexusmods.com/warcraft3reforged/mods/7"), ["Nexus Mods", "page", "Nexus Mods"]);
check("Google Drive", read("https://drive.google.com/file/d/abc123/view?usp=sharing"), ["Google Drive", "page", "Google Drive"]);
check("a direct archive, no scheme typed", read(" example.com/files/kenshin_lab_v1.01.7z "), ["example.com", "file", "Kenshin Lab v1.01"]);
check("a look-alike host is not the site", read("https://notmoddb.com/x/some-mod")?.[0], "notmoddb.com");
for (const bad of ["", "not a link", "http://example.com/a.zip", "file:///etc/passwd", "javascript:alert(1)"]) check(`refused: ${bad || "(empty)"}`, readModLink(bad), null);

const list = new ModList();
const ids = () => list.mods.map((m) => m.id);
const shared = (id) => { const c = list.conflicts(list.get(id)); return [c.wins.map((w) => w.mod.id), c.loses.map((w) => w.mod.id)]; };
check("above three it shares files with: it wins them all", shared("classicplus"), [["classichd", "vision", "icons"], []]);
list.move("classichd", 0);
check("moved to the top", ids().slice(0, 3), ["classichd", "czd", "classicplus"]);
check("moved above it: that one wins now", shared("classicplus"), [["vision", "icons"], ["classichd"]]);
list.get("classichd").enabled = false;
check("switched off: no conflict either way", [shared("classicplus"), shared("classichd")], [[["vision", "icons"], []], [[], []]]);
list.move("classichd", 99);
check("a move past the end stops at the end", ids().at(-1), "classichd");
list.move("nobody", 0);
list.remove("czd");
check("deleted", ids().includes("czd"), false);
list.add("New", "Mod DB", 5);
check("a new mod goes on top, switched on", [list.mods[0].name, list.mods[0].enabled], ["New", true]);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
