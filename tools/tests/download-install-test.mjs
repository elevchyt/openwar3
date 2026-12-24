// "Download from a link" (issue #496): what a pasted link resolves to (electron/downloadLink.mjs), and
// the download → unpack → find → keep that follows (electron/downloadInstall.mjs), against a local
// server that drops the connection and folders this test packs itself. No network, no game data.

import { createServer } from "node:http";
import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { bestArchive, isArchive, megaCipher, parseLink, resolveLink } from "../../electron/downloadLink.mjs";
import { checkLink, downloadInstall, STAGING_PREFIX } from "../../electron/downloadInstall.mjs";
import { looksLikeInstall } from "../../electron/install.mjs";

const SevenZip = createRequire(import.meta.url)("7z-wasm");
let failed = 0;
const ok = (what, pass, detail = "") => {
  if (!pass) failed++;
  console.log(`  ${pass ? "ok  " : "FAIL"} ${what}${detail ? `  [${detail}]` : ""}`);
};
const throws = async (what, run, re) => {
  const msg = await run().then(() => "nothing thrown", (e) => e.message);
  ok(what, re.test(msg), msg);
};

const tmp = mkdtempSync(join(tmpdir(), "ow3-download-test-"));
const src = join(tmp, "src");
const served = join(tmp, "served");
mkdirSync(served);

/** Pack `src/<folder>` (or a served archive) into `served/<name>`. */
async function pack(name, what, cwd = src, extra = []) {
  const zip = await SevenZip({ print() {}, printErr() {} });
  zip.FS.mkdir("/s"); zip.FS.mount(zip.NODEFS, { root: cwd }, "/s");
  zip.FS.mkdir("/d"); zip.FS.mount(zip.NODEFS, { root: served }, "/d");
  zip.FS.chdir("/s");
  const code = zip.callMain(["a", "-y", "-snl", ...extra, `/d/${name}`, what]);
  if (code) throw new Error(`packing ${name} failed (${code})`);
}
const put = (path, data = "x") => { mkdirSync(dirname(join(src, path)), { recursive: true }); writeFileSync(join(src, path), data); };
const store = (dir, version) => put(`${dir}/.build.info`, `Branch!STRING:0|Active!DEC:1|Version!STRING:0\neu|1|${version}\n`);

// The kinds of thing a player's archive holds.
put("mpq/My Games/old [stuff] Игры/Warcraft III/Warcraft III.exe");
for (const f of ["war3.mpq", "War3x.mpq"]) put(`mpq/My Games/old [stuff] Игры/Warcraft III/${f}`, randomBytes(400_000));
put("mpq/readme.txt");
store("casc", "1.31.1.12164"); put("casc/Data/data/data.000"); put("casc/x86_64/Warcraft III.exe");
store("reforged/Warcraft III", "2.0.4.1"); put("reforged/Warcraft III/Data/x"); put("reforged/Warcraft III/_retail_/x86_64/Warcraft III.exe");
put("roc/Warcraft III/war3.mpq"); put("roc/Warcraft III/war3.exe");
put("installer/Setup.exe"); put("installer/Installer Tome.mpq");
if (process.platform !== "win32") symlinkSync("/etc", join(src, "mpq", "outside"));

await Promise.all([
  pack("deep.7z", "mpq"), pack("root.zip", "*", join(src, "casc")), pack("reforged.zip", "reforged"),
  pack("roc.zip", "roc"), pack("installer.zip", "installer"), pack("locked.zip", "roc", src, ["-psecret"]),
  pack("hidden.7z", "roc", src, ["-psecret", "-mhe=on"]), pack("inner.tar", "mpq"),
]);
await pack("item.tar.gz", "inner.tar", served);
await pack("item.zip", "deep.7z", served);
writeFileSync(join(served, "page.zip"), "<html>not an archive</html>");
{ // a byte wrong in the middle: the archive opens, and one file in it does not come out
  const bad = readFileSync(join(served, "deep.7z"));
  bad[200_000] ^= 0xff;
  writeFileSync(join(served, "bad.7z"), bad);
}
writeFileSync(join(served, "cut.7z"), readFileSync(join(served, "deep.7z")).subarray(0, 300_000));

/** `/drop/` closes after a third of the file each time, `/plain/` ignores Range, `/late/` answers
 *  after six seconds, `/slow/` stops after its first bytes. */
const seen = [];
const server = createServer((req, res) => {
  const [, how, name] = decodeURIComponent(req.url).split("/");
  seen.push(`${how} ${req.headers.range ?? "-"}`);
  if (how === "html") return res.writeHead(200, { "content-type": "text/html" }).end("<h1>Sign in</h1>");
  if (how === "moved") return res.writeHead(302, { location: `/ok/${name}` }).end();
  const file = join(served, basename(name ?? ""));
  if (!existsSync(file)) return res.writeHead(404).end();
  const data = readFileSync(file);
  const from = how === "plain" ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? "")?.[1] ?? 0);
  const ranged = how !== "plain" && !!req.headers.range;
  res.writeHead(ranged ? 206 : 200, {
    "content-type": "application/octet-stream", "content-length": data.length - from,
    ...(ranged ? { "content-range": `bytes ${from}-${data.length - 1}/${data.length}` } : {}),
  });
  const rest = data.subarray(from);
  if (how === "drop" && rest.length > data.length / 3) return res.write(rest.subarray(0, Math.ceil(data.length / 3)), () => setTimeout(() => res.destroy(), 20));
  if (how === "late") return void setTimeout(() => res.end(rest), 6000);
  if (how === "slow") return void res.write(rest.subarray(0, 1000));
  res.end(rest);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const at = (path) => `http://127.0.0.1:${server.address().port}/${path}`;

let n = 0;
async function get(path, opts = {}) {
  const parent = join(tmp, `games${n++}`);
  mkdirSync(parent);
  const result = await downloadInstall(at(path), parent, { retryMs: 5, first: await checkLink(at(path)), ...opts })
    .catch((err) => ({ error: err.message }));
  return { ...result, parent, left: readdirSync(parent) };
}

try {
  console.log("what a pasted link is");
  const url = async (l) => (await resolveLink(l)).url;
  const id = "1AbCdEfGhIjKlMnOpQrStUv";
  for (const l of [`https://drive.google.com/file/d/${id}/view?usp=sharing`, `drive.google.com/open?id=${id}`, `https://drive.google.com/uc?export=download&id=${id}`]) {
    ok(`Drive: ${l.slice(0, 44)}…`, (await url(l)).includes(`usercontent.google.com/download?id=${id}&export=download&confirm=t`));
  }
  ok("Dropbox is asked for the file, not its page", (await url("https://www.dropbox.com/scl/fi/abc/w.zip?rlkey=k&dl=0")).endsWith("rlkey=k&dl=1"));
  ok("Pixeldrain", (await url("https://pixeldrain.com/u/abcd1234")) === "https://pixeldrain.com/api/file/abcd1234?download");
  ok("an Internet Archive file link is the file", (await url("https://archive.org/download/some-item/a%20b.rar")).endsWith("/some-item/a%20b.rar"));
  ok("any other link is taken as it is", (await url("https://example.com/w.7z")) === "https://example.com/w.7z");
  await throws("a torrent is refused by name", async () => parseLink("magnet:?xt=urn:btih:1"), /Torrents/);
  await throws("words are not a link", async () => parseLink("warcraft"), /not a link/);
  await throws("nor is a file on this machine", async () => parseLink("file:///etc/passwd"), /not a link/);
  await throws("a MEGA link without its key says so", () => resolveLink("https://mega.nz/file/abc"), /missing its key/);
  await throws("a browser-only host is named", () => resolveLink("https://1drv.ms/u/s!x"), /OneDrive/);
  ok("of a shared folder, the archive that says it is the game", bestArchive([
    { name: "photos.zip", size: 9e9 }, { name: "Warcraft III.rar", size: 2e9 }, { name: "Warcraft III.torrent", size: 1 }]).name === "Warcraft III.rar");
  ok("a split archive is its first volume", isArchive("w.part1.rar") && isArchive("w.part01.rar") && !isArchive("w.part2.rar") && !isArchive("w.part10.rar"));
  {
    const key = randomBytes(32);
    const plain = randomBytes(5000);
    const aes = Buffer.from(key.subarray(0, 16).map((v, i) => v ^ key[i + 16]));
    const c = createCipheriv("aes-128-ctr", aes, Buffer.concat([key.subarray(16, 24), Buffer.alloc(8)]));
    const enc = Buffer.concat([c.update(plain), c.final()]);
    ok("a MEGA file is decrypted from any byte, so it can resume", [0, 16, 1234, 4999].every((o) => megaCipher(key)(o).update(enc.subarray(o)).equals(plain.subarray(o))));
  }

  console.log("the game, wherever it is in the archive");
  const same = (dir) => ["war3.mpq", "War3x.mpq"].every((f) => readFileSync(join(dir, f)).equals(readFileSync(join(src, "mpq/My Games/old [stuff] Игры/Warcraft III", f))));
  const [deep, dropped, plain, moved, root, nested, targz, late] = await Promise.all(
    ["ok/deep.7z", "drop/deep.7z", "plain/deep.7z", "moved/deep.7z", "ok/root.zip", "ok/item.zip", "ok/item.tar.gz", "late/root.zip"].map((p) => get(p)));
  ok("three folders down in a .7z", deep.path === join(deep.parent, "Warcraft III") && looksLikeInstall(deep.path) && same(deep.path), deep.error);
  ok("…and only that folder is left", deep.left.join() === "Warcraft III", deep.left.join());
  ok("a connection that keeps dropping is resumed, bytes intact", !!dropped.path && same(dropped.path) && seen.some((s) => /^drop bytes=[1-9]/.test(s)), dropped.error);
  ok("a server that ignores Range still works", !!plain.path && same(plain.path), plain.error);
  ok("a redirect is followed", !!moved.path, moved.error);
  ok("a server that takes six seconds to answer is waited for", !!late.path, late.error);
  ok("an install at the archive's own root (a .zip of the store)", !!root.path && looksLikeInstall(root.path), root.error);
  ok("an archive inside an archive", !!nested.path && same(nested.path), nested.error);
  ok("a .tar.gz", !!targz.path && same(targz.path), targz.error);

  console.log("what is refused, and in which words");
  const [reforged, roc, installer, locked, hidden, page, cut, bad] = await Promise.all(
    ["reforged.zip", "roc.zip", "installer.zip", "locked.zip", "hidden.7z", "page.zip", "cut.7z", "bad.7z"].map((p) => get(`ok/${p}`)));
  ok("Reforged is refused by its version", reforged.refused?.version === "2.0.4.1", JSON.stringify(reforged.refused ?? reforged.error));
  ok("Reign of Chaos alone is refused as that", roc.refused?.reignOfChaos === true, JSON.stringify(roc.refused ?? roc.error));
  ok("an installer is not an install", /not its installer/.test(installer.error), installer.error);
  ok("a password is said to be one", /password/.test(locked.error) && /password/.test(hidden.error), hidden.error);
  ok("something that is not an archive", /not an archive/.test(page.error), page.error);
  ok("a truncated one", /not an archive|damaged/.test(cut.error), cut.error);
  ok("a damaged one, never kept half unpacked", /damaged/.test(bad.error), bad.error);
  ok("and none of them leaves anything behind", [reforged, roc, installer, locked, hidden, page, cut, bad].every((r) => !r.left.length));
  await throws("a web page instead of a file", () => checkLink(at("html/x")), /opened a web page/);
  await throws("a missing file", () => checkLink(at("ok/none.zip")), /does not have that file/);

  console.log("Cancel, and a folder already there");
  const abort = new AbortController();
  const slow = get("slow/deep.7z", { signal: abort.signal, onProgress: (p) => { if (p.received) abort.abort(); } });
  const stopped = await slow;
  ok("a cancelled download stops and clears up", !!stopped.error && !stopped.left.length, stopped.left.join());
  const parent = join(tmp, "taken");
  mkdirSync(join(parent, "Warcraft III"), { recursive: true });
  writeFileSync(join(parent, "Warcraft III", "mine.txt"), "mine");
  const beside = await downloadInstall(at("ok/deep.7z"), parent, {});
  ok("a Warcraft III folder already there is left alone", beside.path.endsWith("Warcraft III (2)") && readFileSync(join(parent, "Warcraft III", "mine.txt"), "utf8") === "mine");
  ok("no staging folder survives", !readdirSync(parent).some((f) => f.startsWith(STAGING_PREFIX)) && statSync(beside.path).isDirectory());
} finally {
  server.closeAllConnections?.();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
