// Headless check of Options → Mods' two rules (src/mods/): what a pasted link is read as, and that
// the HIGHER of two switched-on mods wins the files they share.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { readModLink, modNameFrom } = require(join(REPO, ".sim-build", "src", "mods", "links.js"));
const { ModList, modFromRow } = require(join(REPO, ".sim-build", "src", "mods", "list.js"));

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
check("Nexus: a number is no name", read("https://www.nexusmods.com/warcraft3reforged/mods/7"), ["Nexus Mods", "page", ""]);
check("Google Drive", read("https://drive.google.com/file/d/abc123/view?usp=sharing"), ["Google Drive", "file", ""]);
check("MEGA, its key kept", [read("https://mega.nz/file/AbC123#k3y-_x"), readModLink("mega.nz/file/AbC123#k3y-_x").url], [["MEGA", "file", ""], "https://mega.nz/file/AbC123#k3y-_x"]);
check("MediaFire names the file", read("https://www.mediafire.com/file/x1y2/big_mod.rar/file")?.slice(0, 2), ["MediaFire", "file"]);
check("Dropbox", read("https://www.dropbox.com/scl/fi/abc/big_mod.zip?rlkey=k&dl=0"), ["Dropbox", "file", "Big Mod"]);
for (const [site, url] of [["Pixeldrain", "https://pixeldrain.com/u/abcd1234"], ["Internet Archive", "https://archive.org/details/some-mod"]]) check(site, read(url)?.slice(0, 2), [site, "file"]);
for (const [site, url] of [["OneDrive", "https://1drv.ms/u/s!x"], ["Gofile", "https://gofile.io/d/x"], ["1fichier", "https://1fichier.com/?x"]]) check(`${site} only opens in a browser`, read(url)?.slice(0, 2), [site, "page"]);
check("an address nobody knows is opened", read("https://kenshin.pl/classicplus/")?.slice(0, 2), ["kenshin.pl", "page"]);
check("a Nexus download's name", modNameFrom("CZD Dubbing-7-1-0-1699999999.zip"), "CZD Dubbing");
check("no name anywhere: the file is it", modFromRow({ title: "", file: "a|b.mpq", from: "", about: "", bytes: 0, files: 1, enabled: true, shares: {}, id: "x" }).name, "ab.mpq");
check("a direct archive, no scheme typed", read(" example.com/files/kenshin_lab_v1.01.7z "), ["example.com", "file", "Kenshin Lab v1.01"]);
check("a look-alike host is not the site", read("https://notmoddb.com/x/some-mod")?.[0], "notmoddb.com");
for (const bad of ["", "not a link", "ftp://example.com/a.zip", "file:///etc/passwd", "javascript:alert(1)"]) check(`refused: ${bad || "(empty)"}`, readModLink(bad), null);

const list = new ModList();
const row = (id, shares = {}) => ({ id, name: id, enabled: true, shares });
list.mods = [row("voices"), row("models", { tiles: 34 }), row("tiles"), row("more", { models: 210 }), row("icons", { models: 7 })];
const ids = () => list.mods.map((m) => m.id);
const shared = (id) => { const c = list.conflicts(list.get(id)); return [c.wins.map((w) => w.mod.id), c.loses.map((w) => w.mod.id)]; };
check("above three it shares files with: it wins them all", shared("models"), [["tiles", "more", "icons"], []]);
list.move("tiles", 0);
check("moved to the top", ids().slice(0, 3), ["tiles", "voices", "models"]);
check("moved above it: that one wins now", shared("models"), [["more", "icons"], ["tiles"]]);
list.get("tiles").enabled = false;
check("switched off: no conflict either way", [shared("models"), shared("tiles")], [[["more", "icons"], []], [[], []]]);
list.move("tiles", 99);
check("a move past the end stops at the end", ids().at(-1), "tiles");
list.move("nobody", 0);
check("a move of nothing changes nothing", ids().length, 5);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
