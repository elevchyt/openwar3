// The in-memory copy every font takes before FontFace sees it (src/ui/unhintFont.ts): the
// hinting stripped, and the RESERVED point-flag bit (0x80, "must be set to zero") cleared.
//
// Chromium's font sanitiser rejects a whole font over that bit — W3Champions' Castle Fight
// ships a 47 060-glyph `universal.ttf` whose glyph 47050 sets it, and every stat icon the
// map writes as a Private Use character drew as an empty box. Windows ignores the bit, so
// clearing it changes no outline.
//
// The font here is built in the test: one simple glyph with an instruction block (so the
// flags MOVE in the copy) and 130 points written as ONE flag repeated 129 times, where both
// the flag and its repeat COUNT (0x81) have the high bit set — only the flag may change.
//
// Run: pnpm sim:test (or tsc -p tools/tsconfig.sim.json && node tools/tests/font-unhint-test.cjs)
const { join, resolve } = require("node:path");
const REPO = resolve(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { unhintTrueType } = require(join(REPO, ".sim-build", "src", "ui", "unhintFont.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
}

const POINTS = 130;
const FLAG = 0x80 | 0x08 | 0x37; // reserved | REPEAT | on-curve, x and y short and positive
// The glyph: 1 contour, a bbox, endPts = 129, 2 instruction bytes, the flag + count, x's, y's.
const glyph = [];
const u16 = (a, n) => a.push((n >> 8) & 0xff, n & 0xff);
u16(glyph, 1); u16(glyph, 0); u16(glyph, 0); u16(glyph, 200); u16(glyph, 200);
u16(glyph, POINTS - 1);
u16(glyph, 2); glyph.push(0xb0, 0x01); // PUSHB[0] 1 — anything; it is dropped
glyph.push(FLAG, POINTS - 1);
for (let i = 0; i < POINTS; i++) glyph.push(1 + (i % 9)); // x deltas
for (let i = 0; i < POINTS; i++) glyph.push(2 + (i % 5)); // y deltas
while (glyph.length % 4) glyph.push(0);

const head = new Uint8Array(54);
new DataView(head.buffer).setUint32(12, 0x5f0f3cf5); // magic
new DataView(head.buffer).setInt16(50, 1); // long loca
const maxp = new Uint8Array(32);
new DataView(maxp.buffer).setUint32(0, 0x00010000);
new DataView(maxp.buffer).setUint16(4, 1); // one glyph
new DataView(maxp.buffer).setUint16(26, 2); // maxSizeOfInstructions
const loca = new Uint8Array(8);
new DataView(loca.buffer).setUint32(4, glyph.length);
const tables = [["glyf", Uint8Array.from(glyph)], ["head", head], ["loca", loca], ["maxp", maxp]];
let size = 12 + 16 * tables.length;
for (const [, t] of tables) size += (t.length + 3) & ~3;
const font = new Uint8Array(size);
const fv = new DataView(font.buffer);
fv.setUint32(0, 0x00010000);
fv.setUint16(4, tables.length);
let off = 12 + 16 * tables.length;
tables.forEach(([tag, t], i) => {
  for (let c = 0; c < 4; c++) font[12 + 16 * i + c] = tag.charCodeAt(c);
  fv.setUint32(12 + 16 * i + 8, off);
  fv.setUint32(12 + 16 * i + 12, t.length);
  font.set(t, off);
  off += (t.length + 3) & ~3;
});

const out = unhintTrueType(font);
check("the font is rebuilt", out instanceof Uint8Array);
const ov = new DataView(out.buffer, out.byteOffset, out.byteLength);
let glyf = -1;
for (let i = 0; i < ov.getUint16(4); i++) {
  const rec = 12 + 16 * i;
  if (String.fromCharCode(...out.subarray(rec, rec + 4)) === "glyf") glyf = ov.getUint32(rec + 8);
}
const g = out.subarray(glyf);
const at = 12; // instructionLength, now 0, then the flags straight after it
check("the instructions are gone", g[at] === 0 && g[at + 1] === 0, `${g[at]} ${g[at + 1]}`);
check("the reserved bit is cleared off the flag", g[at + 2] === (FLAG & 0x7f), g[at + 2].toString(16));
check("…and NOT off its repeat count, which is a number", g[at + 3] === POINTS - 1, String(g[at + 3]));
const xs = g.subarray(at + 4, at + 4 + POINTS), ys = g.subarray(at + 4 + POINTS, at + 4 + 2 * POINTS);
check("every coordinate is where it was", xs.every((x, i) => x === 1 + (i % 9)) && ys.every((y, i) => y === 2 + (i % 5)));

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nfont copy: all checks passed");
