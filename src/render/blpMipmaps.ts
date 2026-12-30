// A BLP may stop its mipmaps early too (ddsMipmaps.ts says what that does to WebGL 1): the Classic
// Terrain pack's ground is 1024×512 in eight levels, and every tile of it was black.

import type { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image";

const isPowerOfTwo = (n: number): boolean => n > 0 && (n & (n - 1)) === 0;

/** Make the image answer for a whole chain, down to 1×1: each level it lacks is the last one it has,
 *  shrunk. An image with one level, or with one repeated, is drawn without mipmaps as it always was. */
export function completeBlpMipmaps(image: BlpImage): void {
  const has = image.mipmaps();
  const wants = Math.log2(Math.max(image.width, image.height)) + 1;
  if (has < 2 || has >= wants || image.fakeMipmaps() || !isPowerOfTwo(image.width) || !isPowerOfTwo(image.height)) return;
  const own = image.getMipmap.bind(image);
  let last: ImageData | null = null;
  image.mipmaps = () => wants;
  image.getMipmap = (level) =>
    level < has ? own(level) : shrink((last ??= own(has - 1)), Math.max(image.width >> level, 1), Math.max(image.height >> level, 1));
}

/** Each new pixel is the average of the ones it covers. A JPEG level's own size may not be the one it stands for. */
function shrink(from: ImageData, width: number, height: number): ImageData {
  const out = new ImageData(width, height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * from.height) / height);
    const y1 = Math.max(Math.floor(((y + 1) * from.height) / height), y0 + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * from.width) / width);
      const x1 = Math.max(Math.floor(((x + 1) * from.width) / width), x0 + 1);
      const sum = [0, 0, 0, 0];
      for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) for (let c = 0; c < 4; c++) sum[c] += from.data[(v * from.width + u) * 4 + c];
      for (let c = 0; c < 4; c++) out.data[(y * width + x) * 4 + c] = sum[c] / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}
