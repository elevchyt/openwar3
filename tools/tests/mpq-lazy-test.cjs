// An MPQ read ON DEMAND (the Android app's 1.2x archives: src/assets/syncRange.ts and the parser's
// `ow3LoadLazy`) against the same one read whole: the same files, byte for byte. `ow3LoadLazy` is
// `load` said a second time, so this is what holds the two together.
//
// Run: pnpm sim:test. More archives (a map, an install's War3.mpq) may be named:
//   node tools/tests/mpq-lazy-test.cjs "Warcraft III/Maps/(2)EchoIsles.w3x"
const { join } = require("node:path");
const { readFileSync, writeFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { syncRangeFile } = require(join(REPO, ".sim-build", "src", "assets", "syncRange.js"));
const mpqMod = require("mdx-m3-viewer/dist/cjs/parsers/mpq");
const Archive = (mpqMod.default ?? mpqMod).Archive;

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
}
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

/** The app's two ways in, played by `bytes`: the JavaScript interface and the read-ahead's fetch. */
function reader(bytes) {
  const asked = { sync: 0, ahead: 0 };
  globalThis.ow3InstallSync = {
    read64: (_path, start, length) => (asked.sync++, start + length > bytes.length ? null : Buffer.from(bytes.subarray(start, start + length)).toString("base64")),
  };
  globalThis.fetch = async (url) => {
    asked.ahead++;
    const [a, b] = url.split("-").map(Number);
    return { ok: true, arrayBuffer: async () => bytes.slice(a, b + 1).buffer };
  };
  return { lazy: syncRangeFile(bytes.length, (a, b) => `${a}-${b}`, "x.mpq"), asked };
}

function compare(label, bytes) {
  const whole = new Archive();
  whole.load(bytes, true);
  const { lazy } = reader(bytes);
  const part = new Archive();
  part.load(lazy, true);
  const names = (a) => a.files.filter(Boolean).map((f) => f.name);
  check(`${label}: the same files (${names(whole).length})`, names(whole).join("\n") === names(part).join("\n"));
  const read = (a, name) => {
    try { return a.get(name)?.bytes() ?? null; } catch (e) { return String(e); }
  };
  const bad = names(whole).filter((name) => {
    const a = read(whole, name), b = read(part, name);
    return typeof a === "object" && a && typeof b === "object" && b ? !same(a, b) : typeof a !== typeof b;
  });
  check(`${label}: …with the same bytes`, bad.length === 0, bad.slice(0, 5).join(", "));
  const again = names(whole)[0];
  if (again && read(whole, again)?.length) check(`${label}: …and a second read gives them again`, same(read(whole, again), read(part, again)));
}

(async () => {
  // --- the reader: any range, across its chunks, before and after the read-ahead has landed
  const CHUNK = 1 << 18;
  const bytes = Uint8Array.from({ length: CHUNK * 12 + 777 }, (_, i) => (i * 31 + (i >> 9)) & 0xff);
  const { lazy, asked } = reader(bytes);
  const ranges = [[0, 10], [CHUNK - 5, 10], [CHUNK * 2 + 3, CHUNK * 2], [bytes.length - 9, 9], [5, 0]];
  check("any range reads back", ranges.every(([at, n]) => same(lazy.ow3ReadSync(at, n), bytes.slice(at, at + n))));
  await new Promise((r) => setTimeout(r, 20));
  const before = asked.sync;
  check("…and from what was read ahead", same(lazy.ow3ReadSync(CHUNK * 4, CHUNK * 3), bytes.slice(CHUNK * 4, CHUNK * 7)) && asked.sync === before, `${asked.sync - before} reads`);
  check("a range past the end is cut at it", lazy.ow3ReadSync(bytes.length - 4, 100).length === 4);

  // --- an archive: stored and packed files, one longer than a chunk
  const a = new Archive();
  a.hashTable.addEmpties(16 - a.hashTable.entries.length);
  a.set("war3map.j", new TextEncoder().encode("function main takes nothing returns nothing\nendfunction\n".repeat(400)));
  a.set("war3mapImported\\Big.blp", Uint8Array.from({ length: 700000 }, (_, i) => (i * i * 7 + (i >> 5)) & 0xff));
  a.set("Small.txt", Uint8Array.from([1, 2, 3]));
  compare("a built archive", new Uint8Array(a.save()));

  for (const path of process.argv.slice(2)) compare(path, new Uint8Array(readFileSync(path)));
  console.log(failed ? `\n${failed} check(s) FAILED` : "\nAll on-demand MPQ checks passed.");
  process.exit(failed ? 1 : 0);
})();
