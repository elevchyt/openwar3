// Headless check of src/render/ddsMipmaps.ts: a DDS whose mipmaps stop early (Classic+'s ground
// tiles) comes out with a chain WebGL 1 will sample, since it reads any other as black.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { completeMipmaps, readDds } = require(join(REPO, ".sim-build", "src", "render/ddsMipmaps.js"));
const { DdsImage } = require("mdx-m3-viewer/dist/cjs/parsers/dds/image");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}
/** A DDS of flat orange blocks: `held` levels in the file, `claimed` in its header. */
function dds(format, width, height, claimed, held = claimed, flag = 0x20000) {
  const block = format === "DXT1" ? [0, 252, 0, 252, 0, 0, 0, 0]
    : [...(format === "DXT5" ? [128, 128, 0, 0, 0, 0, 0, 0] : Array(8).fill(0x88)), 0, 252, 0, 252, 0, 0, 0, 0];
  const body = [];
  for (let i = 0, w = width, h = height; i < held; i++, w = Math.max(w / 2, 1), h = Math.max(h / 2, 1)) {
    for (let k = 0; k < Math.ceil(w / 4) * Math.ceil(h / 4); k++) body.push(...block);
  }
  const bytes = new Uint8Array(128 + body.length);
  const head = new DataView(bytes.buffer);
  [[0, 0x20534444], [4, 124], [8, flag], [12, height], [16, width], [28, claimed], [80, 4]].forEach(([at, v]) => head.setUint32(at, v, true));
  bytes.set([...format].map((c) => c.charCodeAt(0)), 84);
  bytes.set(body, 128);
  if (!flag) return readDds(bytes);
  const image = new DdsImage();
  image.load(bytes);
  completeMipmaps(image);
  return image;
}
const sizes = (i) => i.mipmapWidths.map((w, k) => `${w}x${i.mipmapHeights[k]}`).join(" ");
const pixel = (i, level) => [...i.getMipmap(level).data.slice(0, 4)];

const ground = dds("DXT5", 1024, 512, 8);
check("a ground tile's chain runs on to 1x1", sizes(ground).split(" ").slice(7).join(" "), "8x4 4x2 2x1 1x1");
check("…each new level in the last one's colour and alpha", [pixel(ground, 8), pixel(ground, 10)], [pixel(ground, 7), pixel(ground, 7)]);
for (const f of ["DXT1", "DXT3"]) { const i = dds(f, 16, 16, 3); check(`${f} the same`, [sizes(i), pixel(i, 4)], ["16x16 8x8 4x4 2x2 1x1", pixel(i, 2)]); }
check("a whole chain is left alone", sizes(dds("DXT5", 8, 8, 4)), "8x8 4x4 2x2 1x1");
check("one level stays one level", sizes(dds("DXT5", 64, 64, 1)), "64x64");
check("a chain that stops far from the end is dropped", sizes(dds("DXT5", 1024, 1024, 3)), "1024x1024");
check("…and so is one on sides WebGL cannot mipmap", sizes(dds("DXT5", 96, 64, 7)), "96x64");
check("levels the file does not hold are made too", sizes(dds("DXT5", 16, 16, 5, 3)), "16x16 8x8 4x4 2x2 1x1");

check("levels the header counts and has no flag for are read (Kenshin Lab)", sizes(dds("DXT5", 8, 8, 4, 4, 0)), "8x8 4x4 2x2 1x1");
check("…and a file with one level is as it was", sizes(dds("DXT5", 8, 8, 0, 1, 0)), "8x8");

console.log(failed ? `\n${failed} FAILED` : "\nall ok");
process.exit(failed ? 1 : 0);
