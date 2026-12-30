// The one picture a classic model's skin is, made of the two an HD model's is (mods/hdModel.ts).
//
// HD graphics MULTIPLY: where the ORM's alpha is m, the diffuse d (a grey cloth) is drawn as d·team.
// A classic body is two layers: the team's colour, and the skin blended over it by its alpha,
// skin·a + team·(1 − a). For the second to come out as the first, the team's share 1 − a has to be
// m·grey(d), and what is left of the picture itself d·(1 − m), so skin = d·(1 − m)/a. The folds of a
// tabard are kept that way; the diffuse with the mask for its alpha drew it flat.

import { DdsImage, FOURCC_DXT1, FOURCC_DXT5 } from "mdx-m3-viewer/dist/cjs/parsers/dds/image";
import type { HdSkin } from "./hdModel";

/** Longest side a skin is made at: a 2048 one is 5.6 MB on the card, for a body 80 pixels tall. */
export const UNIT_SIDE = 512;
export const BUILDING_SIDE = 1024;
/** …and the longest side its holes and its team colour are looked up in. */
const LOOK_SIDE = 256;

function open(bytes: Uint8Array | null): DdsImage | null {
  if (!bytes || bytes.length < 128 || String.fromCharCode(...bytes.subarray(0, 4)) !== "DDS ") return null;
  const { log } = console;
  console.log = () => undefined; // the library prints the header of every DX10 file
  try {
    const image = new DdsImage();
    image.load(bytes.slice()); // the parser reads the header off the START of the buffer behind the view
    return image;
  } catch {
    return null;
  } finally {
    console.log = log;
  }
}

interface Pixels { width: number; height: number; rgba: Uint8Array }

/** The first level no side of which is over `side`. */
function level(image: DdsImage, side: number): number {
  let i = 0;
  while (i + 1 < image.mipmapDatas.length && Math.max(image.mipmapWidths[i], image.mipmapHeights[i]) > side && image.mipmapWidths[i + 1] >= 4 && image.mipmapHeights[i + 1] >= 4) i++;
  return i;
}

function pixels(image: DdsImage, at: number): Pixels {
  const { width, height, data } = image.getMipmap(at) as { width: number; height: number; data: Uint8Array };
  return { width, height, rgba: data };
}

const sample = (p: Pixels, u: number, v: number, channel: number): number => {
  const x = Math.floor((u - Math.floor(u)) * p.width), y = Math.floor((v - Math.floor(v)) * p.height);
  return p.rgba[(y * p.width + x) * 4 + channel] / 255;
};

/** What a layer's pictures say at a point, for sorting a model's triangles. */
export function skinLook(diffuse: Uint8Array | null, orm: Uint8Array | null, emissive: Uint8Array | null): HdSkin | null {
  const image = open(diffuse);
  if (!image) return null;
  const d = pixels(image, level(image, LOOK_SIDE));
  const of = (bytes: Uint8Array | null, alpha: boolean): Pixels | null => {
    const i = open(bytes);
    return i && !(alpha && i.format === FOURCC_DXT1) ? pixels(i, level(i, LOOK_SIDE)) : null;
  };
  const o = of(orm, true), e = of(emissive, false);
  return {
    alpha: (u, v) => sample(d, u, v, 3),
    team: (u, v) => (o ? sample(o, u, v, 3) : 0),
    glow: (u, v) => (e ? Math.max(sample(e, u, v, 0), sample(e, u, v, 1), sample(e, u, v, 2)) : 0),
  };
}

/** The skin itself, a DXT5 with all its mipmaps, or null when there is no reading either picture. */
export function skinTexture(diffuse: Uint8Array | null, orm: Uint8Array | null, side: number): Uint8Array | null {
  const d = open(diffuse), o = open(orm);
  if (!d || !o) return null;
  const first = level(d, side);
  let { width, height, rgba } = pixels(d, first);
  const mask = pixels(o, level(o, side));
  const out = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor((y * mask.height) / height) * mask.width;
    for (let x = 0; x < width; x++, i += 4) {
      const m = mask.rgba[(row + Math.floor((x * mask.width) / width)) * 4 + 3] / 255;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const a = 1 - (m * (0.299 * r + 0.587 * g + 0.114 * b)) / 255;
      const keep = a > 0.004 ? (1 - m) / a : 0;
      out[i] = r * keep;
      out[i + 1] = g * keep;
      out[i + 2] = b * keep;
      out[i + 3] = a * 255;
    }
  }
  rgba = out;
  const levels: Uint8Array[] = [];
  const size = [width, height];
  for (;;) {
    levels.push(encodeDxt5(rgba, width, height));
    if (width === 1 && height === 1) break;
    const w = Math.max(width >> 1, 1), h = Math.max(height >> 1, 1);
    rgba = half(rgba, width, height, w, h);
    width = w;
    height = h;
  }
  return dds(size[0], size[1], levels);
}

function half(src: Uint8Array, width: number, height: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const dx = width > 1 ? 4 : 0, dy = height > 1 ? width * 4 : 0;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const at = (y * (height > 1 ? 2 : 1) * width + x * (width > 1 ? 2 : 1)) * 4;
      for (let c = 0; c < 4; c++) out[i + c] = (src[at + c] + src[at + dx + c] + src[at + dy + c] + src[at + dx + dy + c] + 2) >> 2;
    }
  }
  return out;
}

const to565 = (r: number, g: number, b: number): number => ((r * 31 + 127) / 255 | 0) << 11 | ((g * 63 + 127) / 255 | 0) << 5 | ((b * 31 + 127) / 255 | 0);

/** Range fit: each 4×4 block between its two extremes, along the corner of the box they span. */
export function encodeDxt5(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const across = Math.max(1, width + 3 >> 2), down = Math.max(1, height + 3 >> 2);
  const out = new Uint8Array(across * down * 16);
  const px = new Uint8Array(64);
  for (let by = 0, o = 0; by < down; by++) {
    for (let bx = 0; bx < across; bx++, o += 16) {
      let r0 = 255, g0 = 255, b0 = 255, a0 = 255, r1 = 0, g1 = 0, b1 = 0, a1 = 0;
      for (let y = 0, i = 0; y < 4; y++) {
        const row = Math.min(by * 4 + y, height - 1) * width;
        for (let x = 0; x < 4; x++, i += 4) {
          const at = (row + Math.min(bx * 4 + x, width - 1)) * 4;
          const r = (px[i] = rgba[at]), g = (px[i + 1] = rgba[at + 1]), b = (px[i + 2] = rgba[at + 2]), a = (px[i + 3] = rgba[at + 3]);
          if (r < r0) r0 = r; if (r > r1) r1 = r;
          if (g < g0) g0 = g; if (g > g1) g1 = g;
          if (b < b0) b0 = b; if (b > b1) b1 = b;
          if (a < a0) a0 = a; if (a > a1) a1 = a;
        }
      }
      // Alpha: eight steps from the most to the least.
      out[o] = a1;
      out[o + 1] = a0;
      if (a1 > a0) {
        let bits = 0, held = 0, at = o + 2;
        for (let i = 3; i < 64; i += 4) {
          const step = Math.round(((a1 - px[i]) * 7) / (a1 - a0));
          bits |= (step === 0 ? 0 : step === 7 ? 1 : step + 1) << held;
          held += 3;
          while (held >= 8) { out[at++] = bits & 255; bits >>= 8; held -= 8; }
        }
      }
      // Colour: does green or blue fall as red rises? Then the line runs along the box's other diagonal.
      let rg = 0, rb = 0;
      const rm = (r0 + r1) / 2, gm = (g0 + g1) / 2, bm = (b0 + b1) / 2;
      for (let i = 0; i < 64; i += 4) { rg += (px[i] - rm) * (px[i + 1] - gm); rb += (px[i] - rm) * (px[i + 2] - bm); }
      if (rg < 0) [g0, g1] = [g1, g0];
      if (rb < 0) [b0, b1] = [b1, b0];
      let c1 = to565(r1, g1, b1), c0 = to565(r0, g0, b0);
      if (c1 < c0) { [c0, c1] = [c1, c0]; [r0, r1] = [r1, r0]; [g0, g1] = [g1, g0]; [b0, b1] = [b1, b0]; }
      out[o + 8] = c1 & 255; out[o + 9] = c1 >> 8; out[o + 10] = c0 & 255; out[o + 11] = c0 >> 8;
      if (c1 === c0) continue;
      const dr = r0 - r1, dg = g0 - g1, db = b0 - b1, len = dr * dr + dg * dg + db * db || 1;
      for (let y = 0, i = 0; y < 4; y++) {
        let bits = 0;
        for (let x = 0; x < 4; x++, i += 4) {
          const t = ((px[i] - r1) * dr + (px[i + 1] - g1) * dg + (px[i + 2] - b1) * db) / len;
          bits |= (t < 1 / 6 ? 0 : t < 0.5 ? 2 : t < 5 / 6 ? 3 : 1) << (x * 2);
        }
        out[o + 12 + y] = bits;
      }
    }
  }
  return out;
}

function dds(width: number, height: number, levels: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(128 + levels.reduce((n, l) => n + l.length, 0));
  const head = new Uint32Array(out.buffer, 0, 32);
  head[0] = 0x20534444; // "DDS "
  head[1] = 124;
  head[2] = 0xa1007; // caps, height, width, pixel format, mipmap count, linear size
  head[3] = height;
  head[4] = width;
  head[5] = levels[0].length;
  head[7] = levels.length;
  head[19] = 32;
  head[20] = 4; // a FourCC
  head[21] = FOURCC_DXT5;
  head[27] = 0x401008; // a texture with mipmaps
  let at = 128;
  for (const l of levels) { out.set(l, at); at += l.length; }
  return out;
}
