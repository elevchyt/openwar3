// Options → Mods, the desktop shell's half (electron/modStore.mjs): a mod by link from a local server
// and off the disk, found whatever it is wrapped in, kept in order and deleted. No network, no game data.

import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { serveMod } from "../../electron/install.mjs";
import { createModStore } from "../../electron/modStore.mjs";

const SevenZip = createRequire(import.meta.url)("7z-wasm");
let failed = 0;
const ok = (what, pass, detail = "") => {
  if (!pass) failed++;
  console.log(`  ${pass ? "ok  " : "FAIL"} ${what}${detail ? `  [${detail}]` : ""}`);
};

const tmp = mkdtempSync(join(tmpdir(), "ow3-mods-test-"));
const src = join(tmp, "src");
const out = join(tmp, "out");
const mods = join(tmp, "mods");
mkdirSync(out);
const put = (path, data = "x") => { mkdirSync(dirname(join(src, path)), { recursive: true }); writeFileSync(join(src, path), data); };
async function pack(name, what, cwd = src) {
  const zip = await SevenZip({ print() {}, printErr() {} });
  zip.FS.mkdir("/s"); zip.FS.mount(zip.NODEFS, { root: cwd }, "/s");
  zip.FS.mkdir("/d"); zip.FS.mount(zip.NODEFS, { root: out }, "/d");
  zip.FS.chdir("/s");
  if (zip.callMain(["a", "-y", `/d/${name}`, what])) throw new Error(`packing ${name} failed`);
}
const MPQ = "MPQ\x1a and then some";
put("voices/Pack v1/README.txt", "\ufeffVoices.\r\nSecond line.");
put("voices/Pack v1/Sound/a.wav", "voice"); put("voices/Pack v1/Units/u.txt"); put("voices/Pack v1/Bandit_Skin.blp"); put("voices/Pack v1/Install.exe"); put("voices/Pack v1/Units/x.dll");
put("game/War/War Mod.mpq", MPQ); put("game/War/War Mod.exe"); put("game/English/WarTW", MPQ);
put("part1/Textures/one.blp"); put("part2/textures/two.blp");
put("nothing/setup.exe"); put("nothing/notes.txt");
put("loose/tree.mdx", "tree"); put("latin/readme.txt", Buffer.from([0x9a, 0xe8, 0x20, 0x41])); put("latin/ui/a.fdf");
put("sound2/sound/A.WAV", "other");
put("hive/Hall/Hall.mdx", "hall"); put("hive/Hall/Roof.blp", "roof"); put("hive/Hall/Out.blp", "out"); put("hive/Hall/assets/Icon/BTNHall.dds", "icon");
put("hive/Hall/readme.html", "<p>Hall</p><ul><li>Roof.blp => Textures/New/Roof.blp</li><li>Out.blp =&gt; Textures/../../../Out.blp</li><li>Gone.blp => Textures/Gone.blp</li></ul>");
await Promise.all(["voices", "game", "part1", "part2", "nothing", "latin", "sound2", "hive"].map((n) => pack(`${n}.zip`, n)));
mkdirSync(join(tmp, "parts"));
for (const n of ["part1.zip", "part2.zip"]) writeFileSync(join(tmp, "parts", n), readFileSync(join(out, n)));
await pack("parts.7z", "*", join(tmp, "parts"));

const server = createServer((req, res) => {
  if (req.url === "/stall.zip") { res.writeHead(200, { "content-length": 1e6 }); return void res.write("PK"); }
  const file = join(out, basename(req.url));
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const at = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
const fails = (run) => run.then(() => "nothing thrown", (e) => e.message);

try {
  let store = createModStore(mods);
  ok("no folder, no mods", (await store.list()).length === 0);

  const stages = new Set();
  const voices = await store.importLink(at("voices.zip"), { title: "Voices", from: "a site" }, { onProgress: (p) => stages.add(p.stage) });
  const files = store.locate(voices);
  ok("a link: the game folders are at the top, out of their wrapper", existsSync(join(files, "Sound/a.wav")) && existsSync(join(files, "Units/u.txt")), readdirSync(files).join());
  ok("programs are not kept", !existsSync(join(files, "Install.exe")) && !existsSync(join(files, "Units/x.dll")));
  ok("the download and the unpacking are both told", stages.has("download") && stages.has("unpack"));
  const [row] = await store.list();
  ok("the row says what it is", row.title === "Voices" && row.from === "a site" && row.file === "voices.zip" && row.files === 4 && row.enabled, JSON.stringify(row));
  ok("its readme is its description", row.about === "Voices.\nSecond line.", JSON.stringify(row.about));

  const war = await store.importFiles([join(out, "game.zip")], { title: "" });
  ok("an MPQ is found, one with no extension too", readdirSync(store.locate(war)).sort().join() === "War Mod.mpq,WarTW", readdirSync(store.locate(war)).join());
  const parts = await store.importLink(at("parts.7z"), { title: "Parts", from: "" });
  ok("archives inside the archive are one mod", (await store.list())[0].files === 2 && !!store.locate(parts));
  const two = await store.importFiles(["part1.zip", "part2.zip"].map((n) => join(out, n)), { title: "Two" });
  const list = await store.list();
  ok("two files picked as one mod", list[0].id === two && list[0].files === 2);
  const voice = (await store.started()).find((m) => m.id === voices);
  ok("a texture beside the folders is one of its files, and the readme is not", !!voice && voice.paths.includes("Bandit_Skin.blp") && !voice.paths.some((p) => /readme/i.test(p)), voice?.paths.join());
  ok("a new mod goes on top", list.map((m) => m.id).join() === [two, parts, war, voices].join());
  ok("shared files are counted", list[1].shares[two] === 2, JSON.stringify(list[1].shares));
  await store.importFiles([join(out, "sound2.zip")], { title: "Case" });
  ok("…whatever case they are written in", Object.values((await store.list()).at(-1).shares).includes(1));
  await store.importFiles([join(src, "loose/tree.mdx")], { title: "Tree" });
  ok("a loose model is taken as it is, and stays where it was", readFileSync(join(store.locate((await store.list())[0].id), "_loose/tree.mdx"), "utf8") === "tree" && existsSync(join(src, "loose/tree.mdx")));
  ok("…and the game is told of it, though it is in no folder", (await store.started())[0].paths.join() === "_loose/tree.mdx");
  await store.importFiles([join(out, "hive.zip")], { title: "Hall" });
  const hall = (await store.started())[0].paths.filter((p) => !/readme/.test(p)).sort().join();
  ok("a pack's textures go where its readme says, the rest is known by name", hall === "Textures/New/Roof.blp,_loose/Out.blp,_loose/assets/Icon/BTNHall.dds,_loose/Hall.mdx".split(",").sort().join(), hall);
  await store.importFiles([join(out, "latin.zip")], { title: "Latin" });
  ok("a readme in another encoding is left out", (await store.list())[0].about === "");

  const before = (await store.list()).length;
  ok("an archive with no game files says so", /no Warcraft III files/.test(await fails(store.importLink(at("nothing.zip"), { title: "", from: "" }))));
  ok("a dead link fails", (await fails(store.importLink(at("gone.zip"), { title: "", from: "" }))) !== "nothing thrown");
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 300);
  ok("a cancelled one stops", (await fails(store.importLink(at("stall.zip"), { title: "", from: "" }, { signal: abort.signal }))) !== "nothing thrown");
  ok("no file chosen on the site is no mod", (await store.importFetched(async () => null, { title: "", from: "" })) === null);
  const caught = await store.importFetched(async (dir) => { writeFileSync(join(dir, "archive.zip"), readFileSync(join(out, "part1.zip"))); return { path: join(dir, "archive.zip"), name: "From-3-1-0-1699999999.zip" }; }, { title: "", from: "Nexus Mods" });
  ok("one caught in the browser window is", (await store.list())[0].id === caught);
  await store.remove(caught);
  ok("none of those left anything behind", (await store.list()).length === before && !readdirSync(mods).some((n) => n.startsWith(".")), readdirSync(mods).join());

  store.arrange([{ id: voices, enabled: false }, { id: "../../etc", enabled: true }, { id: voices, enabled: true }]);
  mkdirSync(join(mods, ".importing-dead"));
  store = createModStore(mods);
  const again = await store.list();
  ok("order and switch survive a restart, and nothing was lost", again[0].id === voices && !again[0].enabled && again.length === before);
  const started = await store.started();
  ok("the game is given the ones that are on, in order", started.map((m) => m.id).join() === again.filter((m) => m.enabled).map((m) => m.id).join());
  const get = async (id, path) => { const res = await serveMod(store.locate, new Request(`ow3-install://local/mod?id=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`)); return res.status === 200 ? await res.text() : res.status; };
  const spelt = started.flatMap((m) => m.paths.map((p) => [m.id, p])).find(([, p]) => p === "sound/A.WAV");
  ok("…their files as the disk spells them, and served", !!spelt && (await get(...spelt)) === "other");
  ok("…and nothing else is", (await get(spelt[0], "../mod.json")) === 404 && (await get("..", "mods.json")) === 404);
  ok("an import that died is cleared", !existsSync(join(mods, ".importing-dead")));
  ok("only a mod on the list can be deleted", !(await store.remove("../src")) && existsSync(src) && store.locate("..") === null);
  await store.remove(voices);
  ok("deleted, files and row", !existsSync(join(mods, voices)) && !(await store.list()).some((m) => m.id === voices));
} finally {
  server.closeAllConnections?.();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all ok");
