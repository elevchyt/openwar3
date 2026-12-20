// A map whose object data is written out as the game's own tables in REFORGED's layout
// (docs/map-compatibility.md "A map that ships its own tables") — W3Champions' Castle Fight DE
// beta 10.12 is one — and the two things it took to read one:
//
//   1. bzip2 sectors. Storm's mask bit 0x10; the protector compresses with it, and the stock
//      reader had no bzip2 at all (patches/mdx-m3-viewer@5.12.0.patch adds `parsers/mpq/bzip2.js`,
//      written from the format, and wires it into `File.decompressSector` as the FIRST method
//      undone). The fixtures below were made by the `bzip2` command-line tool from the inputs
//      this file rebuilds, so the decoder is checked against the reference encoder byte for byte:
//      a short text, 1 KiB of noise (-9), 250 000 bytes in three 100k blocks (-1), and a sector
//      that is bzip2 OVER deflate (mask 0x12), as Storm stacks them.
//   2. Reforged's profile layout (src/data/reforgedProfiles.ts): art in `*Skin.txt` with
//      `key:sd`/`key:hd` flavours (`:sd` is the plain field, the rest are dropped), and the
//      Strings-file fields filed in the Func rows (`backfillStrings`; a Strings value wins).
//
// Run: pnpm sim:test (or tsc -p tools/tsconfig.sim.json && node tools/tests/map-reforged-tables-test.cjs)
const { join, resolve } = require("node:path");
const zlib = require("node:zlib");
const REPO = resolve(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { loadProfile, backfillStrings } = require(join(REPO, ".sim-build", "src", "data", "reforgedProfiles.js"));
const bz = require("mdx-m3-viewer/dist/cjs/parsers/mpq/bzip2.js");
const bunzip = bz.default ?? bz;
const MpqFile = require("mdx-m3-viewer/dist/cjs/parsers/mpq/file.js").default;
const { MappedData } = require("mdx-m3-viewer/dist/cjs/utils/mappeddata.js");

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
}
const same = (a, b) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

// --- the inputs, rebuilt exactly as the fixtures' were ---------------------------------------
let seed = 0x2a;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 0xff;
const random = Uint8Array.from({ length: 1024 }, rnd);
const blocks = new Uint8Array(250000);
for (let i = 0; i < blocks.length; i++) blocks[i] = (i % 97) ^ ((i / 9973) & 0xff);
const text = Buffer.from("[h01O]\nName=Turret of Souls\n".repeat(50));

const FIX = {
  text: "QlpoOTFBWSZTWaJJ14oAASvfgAAQQABgAgABjAojRp4AIACAFKqA0yaaaYQo0ZA0aZGmSLdFoi4RaosEWqLBFiixRZIuyLNFmi2RcIuEWyLlFwiyRbovKLui5RaIvSLlF/F3JFOFCQoknXig",
  random: "QlpoOTFBWSZTWZLPO98AAQn///7//////+////+7////+/////////////v/////////wAK9dxrpZ26zkABMGmppjQaaTIMNTEyYAEyMmRkxkCYagYamAAABGCMCZM1GDQTAjAIzSPQAm9UwTE02gJtDTTQ9InpM0GVNNMmmepD1NHohpk0HqNqPUaMI0M1PRAGmjTJ6QekxNlMaGphMg9CZBiek3qeqZlMQ9MoxPKfqjNE9T1HpPU02IEaaeU0emofqmQ0wmhp6hnpT01DKAAmCYmJgAhgg9ATADQGhMmTAaJowADTUwBhBMAAmAEMJk2gABoAEzRMmm0ATAaaAJgaGUBoaJtAmT2p6pgCY9SYhgQxomABoCaYCbU0MABD0AEaYGgTRhoJkYaEYmEZHohiGAAA0Am9QEwTA2CVI79iq2TGhDE2hgctwuabCkh1OEx1CRqxxQAqlilEjsD3u4G3WKTgwmoIZB5H48BEh8N1M5FqfXi28CURchwBbqofhFUEbiHe4RHihz2wFIt5rssYJ80wBHStGGQ7OQYb1W4BV5SRG1QqM8OiWaNpmb3fDpN+7XKZrLW/+NfL/XaNIDhICeIeH02prlw2Ow0f9g8XgECxUk5ENyuJODlvuzlitkj+9ubSirnNb1jyCPQQQiPObs8t4qbvUp+7V/jycK+xzVd6sZXUe8oU1Iz9pJsEiPRylDPsTtAkFPm3WQbZ1LvSMPeVPrx6zTqy0RW62vyhCTxjrQG+KdpJ8RWN9fyYYW9ODm7NQID4pYlwwZiMZ5eN59HTaYcXxKhp6a+hMHhWJawgrHfFtJOQqbmn/ANMAF7Vd0yOYCy/KXyC4EP53eQErIfVkyncQCwKAI1az504cyqubF46NxmjF4PpQs8nQiUQYXmUAOy84qW8ibARGxwMlwZVCyFu4nF7HjRfIP6as7+joAkxWoLOH2EP+uDlx9Mk7+FCuyDxDfLovHMujHOtMNZly+PTNbDu1/zMn9gddb1IaMgBWrGCA8/t6RNMPXxGAKelaSHa6OeUNhiMSue/aThwZ2uLZcy8sTUs9rHoGBMsyUy4sMsau4+m3kAYCFM/KEG/1a8FSWfTXXfT+EncoUWYoXB9VMQvYKcXIbXfX+zCABRnFNbpwX+EQkGUNCG5Xg2nfWQE2r8/4SIoqfj95W/PpQ+HJhzK/FKDQ/k8vMCpo6cTo0DoDLj6jPe2E1hBsi8B5M6IkiSLtmfjf9LJmsdg/Pfhw82Tpp1n4Z+IHFhHKvhJYaGNNrPqmc0fo4AuZIHW+ZJA+6P0cUUEgXjeSFMUlqGvqxIvYlMa1nB3UL4QSfRDNBOuRHT6he6MEAhcO57mgECgwuVUK8EnOxGmu/L528Cn+ftS1YfRhjld/uZsoUvOtYEBYNpeti/Rlm0EkEYExAG5Gx2+cAxni41Fp70KDIR1KbIkQz5E1qbKgRpI0SYpv1a8qSHFyjbLWYGx18oE+EaQOELrGgtrvQxDZ0XQEujVjVp6+DvaD6Mvc5pVuwBwmOW14xTQGkiJ6xob+oGnJKFlr274F51O2V0JOVAF1JByOlLMSfFjImK5g+sAVGRAhoQ2lZ4voMIa1kRC4X4JVcoGDbdKlE4eaYwJXfQjtY/LZOjd6pbkb97JkpEXEO5CQYBmqO9hRUASczoSkePYwVbfdpEwN+xZ5n3VvD2P2Zh5IOFshiQCTTSI22Vpf8bcAsLKIXrHmCW1+nqcEbFdzi7kinChISWed74A=",
  blocks: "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",
  textDeflate: "QlpoOTFBWSZTWfpfWlEAAA1+/8BCAA0AMsAAARq4AABAABiCBAgAAhAARxAAAwAUACAAIigAAPUDTaRnqnpDDIwJpgTIYmjCg2sIk6s9yxN5HA1AtNru1EUQigx6gAfBfIu/F3JFOFCQ+l9aUQ==",
};
const fx = (k) => new Uint8Array(Buffer.from(FIX[k], "base64"));

console.log("bzip2, against the reference encoder");
check("a short text", same(bunzip(fx("text")), text));
check("1 KiB of noise (-9)", same(bunzip(fx("random")), random));
check("250 000 bytes across three blocks (-1)", same(bunzip(fx("blocks")), blocks));
let threw = false;
try { const bad = fx("text"); bad[20] ^= 0xff; bunzip(bad); } catch { threw = true; }
check("a damaged stream throws (its CRC) rather than returning garbage", threw);

console.log("\nthe MPQ sector path (File.decompressSector)");
const sector = (mask, body) => { const b = new Uint8Array(body.length + 1); b[0] = mask; b.set(body, 1); return b; };
const decode = (bytes, size) => MpqFile.prototype.decompressSector.call({ name: "war3map.w3u" }, bytes, size);
check("mask 0x10 — bzip2 alone", same(decode(sector(0x10, fx("text")), text.length), text));
check("mask 0x12 — bzip2 over deflate, undone bzip2 first", same(decode(sector(0x12, fx("textDeflate")), text.length), text));
check("a stored sector (no compression) is handed back as it is", same(decode(random, random.length), random));
check("…and the deflate fixture is what zlib makes, so 0x12 really stacked two", same(zlib.inflateSync(Buffer.from(bunzip(fx("textDeflate")))), text));

console.log("\nReforged's profile layout");
const skin = new MappedData();
loadProfile(skin, [
  "[h000]",
  "file=units\\human\\Footman\\Footman",
  "walk:sd=240",
  "walk:hd=270",
  "modelScale:de=0.8",
  "[h01O]",
  "file:sd=buildings\\other\\Tower\\Tower",
  "file:hd=buildings\\other\\TowerHD\\TowerHD",
].join("\r\n")); // the game's own line ends: IniFile splits on CRLF alone
const h000 = skin.getRow("h000"), h01o = skin.getRow("h01O");
check("`walk:sd` is `walk`", h000.string("walk") === "240", h000.string("walk"));
check("`walk:hd` and `modelScale:de` are dropped", h000.string("walk:hd") === undefined && h000.string("modelScale:de") === undefined && h000.string("modelScale") === undefined);
check("a plain field is kept", h000.string("file") === "units\\human\\Footman\\Footman");
check("an SD-only flavour stands in for the missing plain field", h01o.string("file") === "buildings\\other\\Tower\\Tower", h01o.string("file"));

const strs = new MappedData("[h000]\r\nName=Footman (the Strings file's)\r\n");
const funcs = new MappedData("[h000]\r\nName=Footman (the Func file's)\r\nTip=Train |cffffcc00F|rootman\r\nButtonpos=0,0\r\n[h01O]\r\nName=Turret of Souls\r\nUbertip=Spawns souls.\r\n");
backfillStrings(strs, funcs);
check("a Strings value wins over the Func row's", strs.getRow("h000").string("Name") === "Footman (the Strings file's)");
check("a field only the Func row has is filled in", strs.getRow("h000").string("Tip") === "Train |cffffcc00F|rootman");
check("an id only the Func files name gets a Strings row of its own", strs.getRow("h01O")?.string("Name") === "Turret of Souls");
check("…with every field", strs.getRow("h01O")?.string("Ubertip") === "Spawns souls.");
// One row under two spellings, as the install files Command Aura's buff ([BOac] / [Boac]).
const bs = new MappedData("[Boac]\r\nBufftip=Command Aura\r\n");
backfillStrings(bs, new MappedData("[BOac]\r\nBuffart=ReplaceableTextures\\CommandButtons\\BTNGnollCommandAura.blp\r\n"));
check("a Func row is joined to its Strings row whatever the case of its id", bs.getRow("Boac").string("Buffart")?.endsWith("BTNGnollCommandAura.blp") && !bs.getRow("BOac"), Object.keys(bs.map).join(","));

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nReforged-layout tables: all checks passed");
