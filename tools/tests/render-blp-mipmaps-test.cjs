// Headless check of src/render/blpMipmaps.ts: a BLP whose mipmaps stop early (the Classic Terrain pack's
// ground) answers for a whole chain, since WebGL 1 reads any other as black.
//
// Run: pnpm sim:test
globalThis.ImageData = class { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } };
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { completeBlpMipmaps } = require(join(REPO, ".sim-build", "src", "render/blpMipmaps.js"));
const { BlpImage } = require("mdx-m3-viewer/dist/cjs/parsers/blp/image");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
/** An indexed BLP of `levels` levels: colour 1 (red) on the left half of each, colour 2 (blue) on the right. */
function blp(width, height, levels, same = false) {
  const at = [];
  const body = [];
  for (let i = 0; i < levels; i++) {
    const w = Math.max(width >> i, 1), h = Math.max(height >> i, 1);
    at.push([156 + 1024 + (same ? 0 : body.length), w * h]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) body.push(x < w / 2 ? 1 : 2);
  }
  const bytes = new Uint8Array(156 + 1024 + body.length);
  const head = new DataView(bytes.buffer);
  [0x31504c42, 1, 0, width, height, 5, 1].forEach((v, i) => head.setUint32(i * 4, v, true));
  at.forEach(([o, n], i) => { head.setUint32(28 + i * 4, o, true); head.setUint32(92 + i * 4, n, true); });
  bytes.set([0, 0, 200, 0, 100, 0, 0, 0], 156 + 4); // BGRA
  bytes.set(body, 156 + 1024);
  const image = new BlpImage();
  image.load(bytes);
  completeBlpMipmaps(image);
  return image;
}
const sizes = (i) => Array.from({ length: i.mipmaps() }, (_, k) => { const m = i.getMipmap(k); return `${m.width}x${m.height}`; }).join(" ");
const pixels = (i, level) => [...i.getMipmap(level).data];

const ground = blp(64, 32, 4);
check("a chain that stops at 8x4 runs on to 1x1", sizes(ground), "64x32 32x16 16x8 8x4 4x2 2x1 1x1");
check("…each new level the last one shrunk", pixels(ground, 5), [200, 0, 0, 255, 0, 0, 100, 255]);
check("…down to its average", pixels(ground, 6), [100, 0, 50, 255]);
check("a whole chain is left alone", sizes(blp(8, 8, 4)), "8x8 4x4 2x2 1x1");
check("one level stays one level", sizes(blp(64, 64, 1)), "64x64");
check("one level written many times stays that", blp(64, 64, 3, true).fakeMipmaps() > 0 && blp(64, 64, 3, true).mipmaps(), 3);
check("sides WebGL cannot mipmap are left alone", blp(48, 32, 3).mipmaps(), 3);

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
