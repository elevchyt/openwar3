// A DDS may stop its mipmaps early: Classic+'s ground tiles are 1024×512 with eight levels, the
// last 8×4. Direct3D samples what is there. WebGL 1 calls such a texture INCOMPLETE and reads it
// as black, and has no TEXTURE_MAX_LEVEL to say where the chain ends, so the ground went black.

import { DdsImage, FOURCC_DXT1, FOURCC_DXT3, FOURCC_DXT5 } from "mdx-m3-viewer/dist/cjs/parsers/dds/image";

const DDSD_MIPMAPCOUNT = 0x20000;

/**
 * Read a DDS, its smaller levels included when the header counts them and forgets to SAY it does. The parser
 * asks the flag (DDSD_MIPMAPCOUNT) before the count, and every texture of "Kenshin Lab" for Classic+ has the
 * ten levels and not the flag: drawn off the full-size one alone, they shimmered all over, and antialiasing,
 * which smooths a model's outline and never what is painted on it, could do nothing for them.
 */
export function readDds(source: Uint8Array | ArrayBuffer): DdsImage {
  const bytes = new Uint8Array(source).slice(); // the parser reads the header off the START of the buffer behind a view
  const header = new DataView(bytes.buffer);
  if (bytes.length >= 128 && header.getUint32(28, true) > 1) header.setUint32(8, header.getUint32(8, true) | DDSD_MIPMAPCOUNT, true);
  const image = new DdsImage();
  image.load(bytes);
  completeMipmaps(image);
  return image;
}

/** The largest side of a last level whose missing successors may be one flat colour each. */
const FLAT_TAIL = 16;

const isPowerOfTwo = (n: number): boolean => n > 0 && (n & (n - 1)) === 0;

/**
 * Make the chain one WebGL 1 accepts: whole down to 1×1, or level 0 alone. A chain that stops
 * within a step or two of the end gets its last levels filled with the average of the last one it
 * has; one that stops far from it (or whose sides are not powers of two) is drawn without mipmaps.
 */
export function completeMipmaps(image: DdsImage): void {
  const { mipmapWidths: w, mipmapHeights: h, mipmapDatas: data, format } = image;
  let last = data.length - 1;
  if (last <= 0) return;
  const block = format === FOURCC_DXT1 ? 8 : 16;
  // A header may also claim levels the file does not hold.
  while (last > 0 && data[last].length < Math.ceil(w[last] / 4) * Math.ceil(h[last] / 4) * block) last--;
  w.length = h.length = data.length = last + 1;
  if (w[last] === 1 && h[last] === 1) return;
  const known = format === FOURCC_DXT1 || format === FOURCC_DXT3 || format === FOURCC_DXT5;
  if (!known || !isPowerOfTwo(w[0]) || !isPowerOfTwo(h[0]) || Math.max(w[last], h[last]) > FLAT_TAIL) {
    w.length = h.length = data.length = 1;
    return;
  }
  const flat = flatBlock(image.getMipmap(last).data as ArrayLike<number>, format);
  while (w[last] > 1 || h[last] > 1) {
    w.push(Math.max(w[last] / 2, 1));
    h.push(Math.max(h[last] / 2, 1));
    last++;
    const blocks = Math.ceil(w[last] / 4) * Math.ceil(h[last] / 4);
    const level = new Uint8Array(blocks * block);
    for (let i = 0; i < blocks; i++) level.set(flat, i * block);
    data.push(level);
  }
}

/** One 4×4 block of the average colour of these RGBA pixels. */
function flatBlock(rgba: ArrayLike<number>, format: number): Uint8Array {
  const sum = [0, 0, 0, 0];
  for (let i = 0; i < rgba.length; i++) sum[i & 3] += rgba[i];
  const [r, g, b, a] = sum.map((s) => s / (rgba.length / 4));
  const c = (Math.round((r / 255) * 31) << 11) | (Math.round((g / 255) * 63) << 5) | Math.round((b / 255) * 31);
  const colour = [c & 255, c >> 8, c & 255, c >> 8, 0, 0, 0, 0]; // both ends the same, every pixel on the first
  if (format === FOURCC_DXT1) return Uint8Array.from(colour);
  const alpha = Math.round(a);
  if (format === FOURCC_DXT5) return Uint8Array.from([alpha, alpha, 0, 0, 0, 0, 0, 0, ...colour]);
  const nibble = Math.round(a / 17); // DXT3: four bits a pixel
  return Uint8Array.from([...Array<number>(8).fill(nibble * 17), ...colour]);
}
