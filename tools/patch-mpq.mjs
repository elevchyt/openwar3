// Rebuild the `War3Patch.mpq` a patch INSTALLER would have left (issue #319, docs/versions.md).
//
//   node tools/patch-mpq.mjs --patch War3TFT_118a.exe --base <1.07…1.27 install> --out <folder>
//   node tools/patch-mpq.mjs --patch … --base … --check <a real War3Patch.mpq>
//
// Before 1.28 a release reached a player as a patch .exe, and for most of those builds that .exe
// is all that survives: nobody kept an install. It is enough. The .exe carries an MPQ, that MPQ
// carries `Patch_War3x.mpq`, and THAT holds every file of the release's `War3Patch.mpq` — whole,
// or as a delta against the copy the game's own disc archives hold (patches are cumulative: the
// delta is always against the disc, never against the last patch). So a patch .exe plus anybody's
// install of any build ≤ 1.27b (the three archives under War3Patch.mpq are the disc's and never
// change) gives that release's install, which tools/version-survey.mjs then reads as any other.
//
// `--out` becomes a folder with the rebuilt War3Patch.mpq in it and the base's three archives
// beside it as links. It is the developer's own files on the developer's own disk; *.mpq is
// gitignored and this writes nothing else.
//
// An entry, measured off the 1.13 … 1.27b installers (all integers little-endian):
//   0  u16 0x18 header size · u8 4 · u8 KIND — 1 whole file, 4 delta, 0 an older delta (≤ 1.14)
//   4  u32 checksum of the OLD file (it is not a CRC-32 of it; not used here)
//   8  u32 old size · 12 u32 new size · 16 u64 file time
//   24 the file itself, or for a delta: u32 size (which counts these 24 bytes too), then the delta
//      run-length coded — a byte ≥ 0x80 is followed by (b & 0x7f) + BIAS literals, any other byte
//      is b + BIAS zeros. BIAS is 1 from 1.20 on and 32 before it; which one is read off the
//      length, which only one of the two can produce.
//   The delta is BSDIFF40 with its three blocks stored plain and its control entries 12 bytes
//   (u32 add, u32 copy, sign-and-magnitude i32 seek).
//
// Checked by rebuilding 1.21a's from its installer and comparing every file with a real 1.21a
// install's (`--check`).

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { Archive } = require(path.join(REPO, "node_modules/mdx-m3-viewer/dist/cjs/parsers/mpq")).default;

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

/** An MPQ out of `bytes`, wherever in them it starts (an installer's is after its code). */
function openMpq(bytes, what) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while ((at = buf.indexOf("MPQ\x1a", at, "latin1")) >= 0 && at % 512) at++;
  if (at < 0) throw new Error(`${what}: no MPQ in it`);
  const copy = new Uint8Array(buf.length - at); // the parser wants its tables aligned from 0
  copy.set(buf.subarray(at));
  const a = new Archive();
  a.load(copy, true);
  return a;
}

const DISC = ["war3x.mpq", "war3xlocal.mpq", "war3local.mpq", "war3.mpq"];
function openDisc(dir) {
  const names = fs.readdirSync(dir);
  return DISC.map((d) => names.find((n) => n.toLowerCase() === d)).filter(Boolean)
    .map((n) => ({ name: n, archive: openMpq(fs.readFileSync(path.join(dir, n)), n) }));
}

function runLength(b, bias) {
  let n = 0;
  for (let i = 0; i < b.length;) {
    const x = b[i++];
    const len = (x & 127) + bias;
    n += len;
    if (x & 128) i += len;
  }
  return n;
}

function expand(b, size) {
  // Before 1.20 the last run may reach past the end, so the exact reading is tried first.
  const bias = runLength(b, 1) === size ? 1 : 32;
  if (runLength(b, bias) < size) throw new Error("run-length data too short");
  const out = Buffer.alloc(size);
  for (let i = 0, w = 0; i < b.length && w < size;) {
    const x = b[i++];
    const len = (x & 127) + bias;
    if (x & 128) { b.copy(out, w, i, Math.min(b.length, i + len)); i += len; }
    w += len;
  }
  return out;
}

function bspatch(old, p) {
  if (p.toString("latin1", 0, 8) !== "BSDIFF40") throw new Error("not a BSDIFF40 delta");
  const ctrlLen = p.readUInt32LE(8), diffLen = p.readUInt32LE(16), size = p.readUInt32LE(24);
  let ctrl = 32, diff = 32 + ctrlLen, extra = diff + diffLen;
  const out = Buffer.alloc(size);
  for (let at = 0, from = 0; at < size;) {
    const add = p.readUInt32LE(ctrl), copy = p.readUInt32LE(ctrl + 4), seek = p.readUInt32LE(ctrl + 8);
    ctrl += 12;
    if (at + add + copy > size || ctrl > 32 + ctrlLen) throw new Error("a control entry runs past the file");
    for (let i = 0; i < add; i++) out[at + i] = p[diff + i] + (old[from + i] ?? 0);
    diff += add; at += add; from += add;
    p.copy(out, at, extra, extra + copy);
    extra += copy; at += copy;
    from += seek & 0x80000000 ? -(seek & 0x7fffffff) : seek;
  }
  return out;
}

/** Every file of the release: path → bytes. */
function rebuild(patchFile, disc) {
  const outer = openMpq(fs.readFileSync(patchFile), patchFile);
  const inner = outer.get("Patch_War3x.mpq");
  if (!inner) throw new Error(`${patchFile}: no Patch_War3x.mpq — not a Frozen Throne patch this reads (1.11 and 1.12 are built otherwise)`);
  const patch = openMpq(inner.bytes(), "Patch_War3x.mpq");
  // Files the patch lays on the DISK (melee maps, replays.ico) are in the same list and are not
  // the archive's; their deltas are against the player's own folder.
  const onDisk = new Set((patch.get("hdfiles.lst")?.text() ?? "").split(/\r?\n/).map((l) => l.split(";")[0].toLowerCase()));
  const files = new Map();
  const failed = [];
  for (const line of patch.get("patch.lst").text().split(/\r?\n/)) {
    const [name, entry] = line.split(";");
    if (!name || !entry || onDisk.has(name.toLowerCase())) continue;
    const raw = patch.get(entry)?.bytes();
    if (!raw) { failed.push(`${name}: no entry ${entry}`); continue; }
    const b = Buffer.from(raw);
    if (b.readUInt16LE(0) !== 0x18 || b[2] !== 4) { failed.push(`${name}: not a patch entry`); continue; }
    const kind = b[3], oldSize = b.readUInt32LE(8), newSize = b.readUInt32LE(12);
    try {
      let out;
      if (kind === 1) out = b.subarray(24);
      else if (kind === 4) {
        const old = disc.map((d) => d.archive.get(name)?.bytes()).find((x) => x && x.length === oldSize);
        if (!old) throw new Error(`no disc copy of ${oldSize} bytes to apply the delta to`);
        out = bspatch(old, expand(b.subarray(28), b.readUInt32LE(24) - 24));
      } else throw new Error(`delta kind ${kind} (≤ 1.14) is not read`);
      if (out.length !== newSize) throw new Error(`${out.length} bytes, should be ${newSize}`);
      files.set(name, new Uint8Array(out));
    } catch (e) {
      failed.push(`${name}: ${e.message}`);
    }
  }
  return { files, failed };
}

const patchFile = opt("--patch"), base = opt("--base");
if (!patchFile || !base) {
  console.log("usage: --patch <patch .exe> --base <install ≤ 1.27b> [--out <folder>] [--check <War3Patch.mpq>]");
  process.exit(1);
}
const { files, failed } = rebuild(patchFile, openDisc(base));
console.log(`${path.basename(patchFile)}: ${files.size} files, ${failed.length} not rebuilt`);
for (const f of failed.slice(0, 20)) console.log(`  ${f}`);
// A release with a table missing from it is a different release: anything in Units\ must be there.
if (failed.some((f) => /units\\[^\\]+\.(slk|txt):/i.test(f))) process.exitCode = 1;

if (opt("--check")) {
  const real = openMpq(fs.readFileSync(opt("--check")), "--check");
  let same = 0;
  const differ = [];
  for (const [name, bytes] of files) {
    const theirs = real.get(name)?.bytes();
    if (theirs && Buffer.compare(Buffer.from(theirs), Buffer.from(bytes)) === 0) same++;
    else differ.push(`${name}${theirs ? ` (${bytes.length} rebuilt, ${theirs.length} real)` : " (not in the real one)"}`);
  }
  console.log(`  ${same} identical to the real archive's, ${differ.length} not`);
  for (const d of differ.slice(0, 20)) console.log(`  ${d}`);
  if (differ.length) process.exitCode = 1;
}

if (opt("--out") && !process.exitCode) {
  const out = opt("--out");
  fs.mkdirSync(out, { recursive: true });
  const archive = new Archive();
  archive.hashTable.clear();
  archive.hashTable.addEmpties(4096);
  for (const [name, bytes] of files) if (!archive.set(name, bytes)) throw new Error(`could not add ${name}`);
  fs.writeFileSync(path.join(out, "War3Patch.mpq"), Buffer.from(archive.save()));
  for (const n of fs.readdirSync(base)) {
    if (!DISC.includes(n.toLowerCase())) continue;
    fs.rmSync(path.join(out, n), { force: true });
    fs.symlinkSync(path.resolve(base, n), path.join(out, n));
  }
  console.log(`  wrote ${out}`);
}
