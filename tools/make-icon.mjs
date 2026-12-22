// The app's icon, in every shape the platforms ask for, derived from ONE source image.
//
//   node tools/make-icon.mjs        → build/icon.png, build/icon.ico, build/icon.icns,
//                                     build/icons/<N>x<N>.png, and the web icons in public/
//
// The source is `art/openwar3-logo.png` — OpenWar3's own wordmark, the one image the project
// carries that no install can supply (it ships zero Blizzard assets, so the icon cannot be one).
// Everything below is DERIVED from it, because the alternative is a hand-made .ico that quietly
// stops matching the .icns: each platform wants its own container and its own set of sizes, and
// only a generated set can be trusted to be the same picture at all of them.
//
//   build/icon.png    1024², what electron-builder reads when a platform has nothing more exact
//   build/icon.ico    Windows (also the NSIS installer's icon) — 16…256
//   build/icon.icns   macOS — the PNG-in-icns types, 16…1024
//   build/icons/      Linux: electron-builder reads this DIRECTORY as an icon SET, one file per
//                     size named `512x512.png`, and it is what lands in the AppImage and in the
//                     hicolor theme the .desktop entry resolves against
//   public/           the web build's favicon and touch icons; these are also what the desktop
//                     window wears on Linux, since `dist/` is what gets packaged and `build/`
//                     never is (electron/main.mjs reads `dist/icon-512.png`)
//
// No image library: a PNG is a header, one deflate stream of filtered rows and three CRCs, an ICO
// is a directory of DIBs, and an ICNS is a length-prefixed list of PNGs. The one thing worth
// caring about is the DOWNSAMPLE — a wordmark at 16 px is nearly all edge — so every resize is a
// box filter in PREMULTIPLIED alpha, which is what keeps the transparent surround from bleeding
// grey into the black outline.

import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = join(root, "art", "openwar3-logo.png");

/** How much of the square the wordmark spans. It is WIDE (16:9-ish), so width is what fills and
 *  the padding that matters is the pair of hairlines left and right: at 16 px a single pixel of
 *  margin is 6 % of the icon, and losing the outline into the panel edge costs more than it. */
const FILL = 0.96;

// ---------------------------------------------------------------------------- PNG in

/** Decode an 8-bit RGBA, non-interlaced PNG — which is what `art/` holds, and all we need. */
function decodePng(bytes) {
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8, width = 0, height = 0, colour = 0, depth = 0;
  const idat = [];
  while (pos < bytes.length) {
    const len = bytes.readUInt32BE(pos);
    const type = bytes.toString("ascii", pos + 4, pos + 8);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colour = data[9];
      if (data[12] !== 0) throw new Error("interlaced PNGs are not read here");
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
  }
  if (depth !== 8 || (colour !== 6 && colour !== 2)) {
    throw new Error(`${SOURCE}: need an 8-bit RGB/RGBA PNG, got depth ${depth} colour type ${colour}`);
  }
  const bpp = colour === 6 ? 4 : 3;
  const rows = unfilter(inflateSync(Buffer.concat(idat)), width, height, bpp);
  if (bpp === 4) return { width, height, rgba: rows };
  const rgba = Buffer.alloc(width * height * 4, 0xff);
  for (let i = 0, o = 0; i < rows.length; i += 3, o += 4) {
    rgba[o] = rows[i]; rgba[o + 1] = rows[i + 1]; rgba[o + 2] = rows[i + 2];
  }
  return { width, height, rgba };
}

/** Undo the per-row filter each PNG scanline carries (spec §9). */
function unfilter(raw, width, height, bpp) {
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const row = raw.subarray(pos, pos + stride);
    pos += stride;
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0;               // the pixel to the left
      const b = y > 0 ? out[o - stride + x] : 0;               // the one above
      const c = x >= bpp && y > 0 ? out[o - stride + x - bpp] : 0; // above-left
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`unknown PNG filter ${filter}`);
      out[o + x] = v & 0xff;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------- shaping

/** The smallest rectangle holding every pixel that is not fully transparent. The source is drawn
 *  on a transparent field with slack around it; centring the SLACK rather than the mark would
 *  put the logo off-centre in every icon by however much the field is lopsided. */
function tightBox({ width, height, rgba }) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error(`${SOURCE} is fully transparent`);
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Box-filter resample of a sub-rectangle, in PREMULTIPLIED alpha.
 *
 *  Premultiplied is the whole point: a transparent pixel still carries SOME colour, and averaging
 *  it in straight would drag the black outline towards whatever that is. Weighting each sample by
 *  its own alpha and dividing the result back out means an edge pixel is the colour of the ink
 *  that is actually there, at the coverage it actually has. Every destination pixel integrates
 *  the exact source box it covers, fractional edges included, so no source pixel is skipped —
 *  which a nearest-neighbour or a 2×2 tap would do at 16 px and lose whole strokes to. */
function resample(src, sw, box, dw, dh) {
  const dst = Buffer.alloc(dw * dh * 4);
  const scaleX = box.width / dw, scaleY = box.height / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = box.y + y * scaleY, y1 = y0 + scaleY;
    for (let x = 0; x < dw; x++) {
      const x0 = box.x + x * scaleX, x1 = x0 + scaleX;
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let py = Math.floor(y0); py < Math.ceil(y1); py++) {
        const wy = Math.min(y1, py + 1) - Math.max(y0, py);
        for (let px = Math.floor(x0); px < Math.ceil(x1); px++) {
          const w = wy * (Math.min(x1, px + 1) - Math.max(x0, px));
          if (w <= 0) continue;
          const i = (py * sw + px) * 4;
          const alpha = src[i + 3] * w;
          r += src[i] * alpha; g += src[i + 1] * alpha; b += src[i + 2] * alpha;
          a += alpha; area += w;
        }
      }
      const o = (y * dw + x) * 4;
      if (a > 0) { dst[o] = Math.round(r / a); dst[o + 1] = Math.round(g / a); dst[o + 2] = Math.round(b / a); }
      dst[o + 3] = area > 0 ? Math.min(255, Math.round(a / area)) : 0;
    }
  }
  return dst;
}

/** One square icon: the wordmark scaled to `fill` of the width and centred, on `under` (an
 *  [r, g, b] the transparent field is laid on) or on transparency. */
function square(source, box, size, fill = FILL, under = null) {
  const w = Math.max(1, Math.round(size * fill));
  const h = Math.max(1, Math.round((w * box.height) / box.width));
  const mark = resample(source.rgba, source.width, box, w, h);
  const canvas = Buffer.alloc(size * size * 4);
  const ox = (size - w) >> 1, oy = (size - h) >> 1;
  for (let y = 0; y < h; y++) {
    mark.copy(canvas, ((y + oy) * size + ox) * 4, y * w * 4, (y + 1) * w * 4);
  }
  if (under) {
    for (let i = 0; i < canvas.length; i += 4) {
      const a = canvas[i + 3] / 255;
      for (let c = 0; c < 3; c++) canvas[i + c] = Math.round(canvas[i + c] * a + under[c] * (1 - a));
      canvas[i + 3] = 255;
    }
  }
  return canvas;
}

// ---------------------------------------------------------------------------- PNG out

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function encodePng(rgba, size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0, p = 0; y < size; y++) {
    raw[p++] = 0; // filter: none
    rgba.copy(raw, p, y * size * 4, (y + 1) * size * 4);
    p += size * 4;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------- ICO / ICNS

/** One ICO image as a 32-bit DIB: BITMAPINFOHEADER, then bottom-up BGRA rows, then the 1-bit AND
 *  mask. The mask is legacy — the alpha channel already says what is transparent — but it is not
 *  optional: the header's doubled height counts its rows, and a reader that trusts the mask (the
 *  NSIS installer among them) draws a black square without it. */
function dib(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR rows + AND rows
  header.writeUInt16LE(1, 12);      // planes
  header.writeUInt16LE(32, 14);     // bits per pixel
  const xor = Buffer.alloc(size * size * 4);
  const stride = ((size + 31) >> 5) << 2; // the mask's rows are padded to 32 bits
  const mask = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size; // bottom-up
    for (let x = 0; x < size; x++) {
      const s = (src + x) * 4, d = (y * size + x) * 4;
      xor[d] = rgba[s + 2]; xor[d + 1] = rgba[s + 1]; xor[d + 2] = rgba[s]; xor[d + 3] = rgba[s + 3];
      if (rgba[s + 3] === 0) mask[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  header.writeUInt32LE(xor.length + mask.length, 20);
  return Buffer.concat([header, xor, mask]);
}

/** An .ico: a directory of entries, each a DIB — except 256, which is stored as a PNG because the
 *  directory records a size in ONE byte and 256 is written there as 0. */
function ico(images) {
  const dir = Buffer.alloc(6 + images.length * 16);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(images.length, 4);
  const blobs = [];
  let offset = dir.length;
  images.forEach(({ size, rgba }, i) => {
    const data = size >= 256 ? encodePng(rgba, size) : dib(rgba, size);
    const e = 6 + i * 16;
    dir[e] = size >= 256 ? 0 : size;
    dir[e + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, e + 4);   // planes
    dir.writeUInt16LE(32, e + 6);  // bits per pixel
    dir.writeUInt32LE(data.length, e + 8);
    dir.writeUInt32LE(offset, e + 12);
    offset += data.length;
    blobs.push(data);
  });
  return Buffer.concat([dir, ...blobs]);
}

/** An .icns: `icns`, a total length, then one length-prefixed PNG per named slot. The names are
 *  Apple's and each is a SIZE (`icp4` = 16, `ic10` = 1024); the `ic11`…`ic14` set are the retina
 *  twins of the four below them, which is why two slots can hold the same picture. */
const ICNS_SLOTS = [
  ["icp4", 16], ["icp5", 32], ["ic11", 32], ["ic12", 64], ["ic07", 128],
  ["ic13", 256], ["ic08", 256], ["ic14", 512], ["ic09", 512], ["ic10", 1024],
];
function icns(pngFor) {
  const parts = ICNS_SLOTS.map(([type, size]) => {
    const png = pngFor(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write("icns", 0, "ascii");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

// ---------------------------------------------------------------------------- writing it out

const write = (path, bytes) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  console.log(`${path.slice(root.length + 1)} (${(bytes.length / 1024).toFixed(1)} kB)`);
};

const source = decodePng(readFileSync(SOURCE));
const box = tightBox(source);

/** Every size any output asks for, rendered once. */
const SIZES = [16, 24, 32, 48, 64, 128, 180, 192, 256, 512, 1024];
const bitmap = new Map(SIZES.map((size) => [size, square(source, box, size)]));
const at = (size) => ({ size, rgba: bitmap.get(size) });
const pngAt = (size) => encodePng(bitmap.get(size), size);

// electron-builder's fallback for any platform with nothing more exact, and the master it warns
// about if it is under 512².
write(join(root, "build", "icon.png"), pngAt(1024));
write(join(root, "build", "icon.ico"), ico([16, 24, 32, 48, 64, 128, 256].map(at)));
write(join(root, "build", "icon.icns"), icns(pngAt));
// The Linux SET. NOT `build/icon*.png` in one directory: the name `icons` is what electron-builder
// reads as a set, and the file names are the sizes it installs them under.
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  write(join(root, "build", "icons", `${size}x${size}.png`), pngAt(size));
}
// The web build's icons — served from `public/`, copied into `dist/`, and so the only ones that
// are inside the packaged app (electron/main.mjs dresses the Linux window out of `icon-512.png`).
write(join(root, "public", "favicon.ico"), ico([16, 24, 32, 48].map(at)));
write(join(root, "public", "icon-192.png"), pngAt(192));
write(join(root, "public", "icon-512.png"), pngAt(512));
write(join(root, "public", "apple-touch-icon.png"), pngAt(180));
// The Android launcher (docs/android.md). An ADAPTIVE icon (every Android the app supports, API
// 26+) is two layers the launcher masks to its own shape: a black background
// (`values/ic_launcher_background.xml`) and the wordmark as the foreground, on a 108 dp canvas of
// which only the middle 66 dp is guaranteed visible — so the mark spans 60 % of it, inside that
// circle. The legacy squares beside it are the mark on black, for any launcher that asks for them.
// The launch splash (`drawable/splash.xml`) is that foreground on black too.
const ANDROID_RES = join(root, "android", "app", "src", "main", "res");
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [density, scale] of Object.entries(DENSITIES)) {
  const dir = join(ANDROID_RES, `mipmap-${density}`);
  const fg = Math.round(108 * scale);
  write(join(dir, "ic_launcher_foreground.png"), encodePng(square(source, box, fg, 0.6), fg));
  const legacy = Math.round(48 * scale);
  const onBlack = encodePng(square(source, box, legacy, 0.86, [0, 0, 0]), legacy);
  write(join(dir, "ic_launcher.png"), onBlack);
  write(join(dir, "ic_launcher_round.png"), onBlack);
}

// ---------------------------------------------------------------------------- the test tool's icon

// The HEADLESS TEST TOOL (docs/headless-tests.md) has an icon of its own: the same wordmark with an
// alchemist's FLASK badged on its bottom-right corner, the developer's pick, so the tool reads as
// OpenWar3's own experiment bench. The flask is Lucide's `flask-conical` (ISC, the glyph set the
// project already draws its UI from — web/, packages/ui), copied here as its path data and drawn by
// the small rasteriser below, since this file takes no image library. Its outputs:
//
//   build/headless-tests.ico         the launcher exe's icon (packaging/headless-tests-launcher.nsi)
//   public/headless-tests-256.png    the tool's WINDOW icon (tools/headless-test-tool/shell/tool.mjs)

/** lucide-react 1.86 `flask-conical`, on its 24-unit grid, stroke 2, round caps and joins. The
 *  first path is the vessel and also bounds the liquid; the second is the liquid's surface. */
const FLASK = [
  "M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2",
  "M6.453 15h11.094",
  "M8.5 2h7",
];
const LIQUID_TOP = 15;

/** An SVG path as polylines: M/L/H/V/A in both cases, which is everything `FLASK` uses. Arcs are
 *  flattened through the spec's endpoint→centre conversion (SVG 1.1 §F.6.5). */
function flatten(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d*\.\d+|\d+\.?)(?:e-?\d+)?/g);
  const lines = [];
  let line = null, x = 0, y = 0, i = 0, cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case "M": {
        const nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0);
        x = nx; y = ny;
        line = [[x, y]];
        lines.push(line);
        cmd = rel ? "l" : "L"; // further pairs after a moveto are linetos
        break;
      }
      case "L": { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); line.push([x, y]); break; }
      case "H": { x = num() + (rel ? x : 0); line.push([x, y]); break; }
      case "V": { y = num() + (rel ? y : 0); line.push([x, y]); break; }
      case "A": {
        let rx = Math.abs(num()), ry = Math.abs(num());
        const phi = (num() * Math.PI) / 180, large = num() !== 0, sweep = num() !== 0;
        const x2 = num() + (rel ? x : 0), y2 = num() + (rel ? y : 0);
        const cos = Math.cos(phi), sin = Math.sin(phi);
        const dx = (x - x2) / 2, dy = (y - y2) / 2;
        const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
        const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
        if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
        const num2 = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
        const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num2 / (rx * rx * y1p * y1p + ry * ry * x1p * x1p)));
        const cxp = (k * rx * y1p) / ry, cyp = (-k * ry * x1p) / rx;
        const cx = cos * cxp - sin * cyp + (x + x2) / 2, cy = sin * cxp + cos * cyp + (y + y2) / 2;
        const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        const t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
        let dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
        if (!sweep && dt > 0) dt -= 2 * Math.PI;
        if (sweep && dt < 0) dt += 2 * Math.PI;
        const steps = 12;
        for (let s = 1; s <= steps; s++) {
          const t = t1 + (dt * s) / steps;
          const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
          line.push([cos * ex - sin * ey + cx, sin * ex + cos * ey + cy]);
        }
        x = x2; y = y2;
        break;
      }
      default: throw new Error(`flatten: unsupported path command ${cmd}`);
    }
  }
  return lines;
}

/** Distance from a point to a segment. */
function segDist(px, py, [ax, ay], [bx, by]) {
  const vx = bx - ax, vy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1)));
  const dx = px - (ax + t * vx), dy = py - (ay + t * vy);
  return Math.hypot(dx, dy);
}

/** Is a point inside a closed polygon (even-odd)? */
function inside(px, py, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const FLASK_LINES = FLASK.flatMap(flatten);
const VESSEL = FLASK_LINES[0]; // closed across the neck: the liquid never reaches it anyway

/**
 * The badge at `px` pixels square, straight RGBA: the flask ALONE (the developer's pick — a disc
 * behind it drew the eye away from the wordmark). Drawn ANALYTICALLY: each layer's coverage is how
 * far the pixel's centre sits inside the shape's edge, clamped to one pixel — exact anti-aliasing
 * for round-capped strokes, at any size, with no supersampling. Bottom to top:
 *
 *   a thin black outline around the whole flask, so the gold glass parts from the gold wordmark;
 *   dark glass inside the vessel, so the letters behind do not show through it;
 *   the liquid, a potion green, below Lucide's own surface line;
 *   the glass, the wordmark's gold.
 *
 * Small sizes get a heavier stroke: at 16 px the whole badge is ten pixels across, and Lucide's
 * 2-unit line would be a third of a pixel.
 */
function flaskBadge(px) {
  const out = Buffer.alloc(px * px * 4);
  const SCALE = 0.95, CX = 12, CY = 12;      // the flask on the badge's own 24-unit grid
  const toPx = (px / 24) * SCALE;            // pixels per FLASK unit
  const stroke = px < 20 ? 3.4 : px < 40 ? 2.8 : 2; // flask units (2 is Lucide's own)
  const outline = Math.max(1, px / 40) / toPx; // the black edge: a pixel at least, in flask units
  const over = (o, [r, g, b], a) => {
    if (a <= 0) return;
    const da = out[o + 3] / 255, oa = a + da * (1 - a);
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(([r, g, b][c] * a + out[o + c] * da * (1 - a)) / oa);
    out[o + 3] = Math.round(oa * 255);
  };
  const cov = (signedPx) => Math.max(0, Math.min(1, signedPx + 0.5)); // positive = inside, in pixels
  for (let y = 0; y < px; y++) {
    for (let x = 0; x < px; x++) {
      const o = (y * px + x) * 4;
      // This pixel's centre in the flask's own coordinates.
      const fx = ((x + 0.5) / px * 24 - CX) / SCALE + 12, fy = ((y + 0.5) / px * 24 - CY) / SCALE + 12;
      let line = Infinity;
      for (const l of FLASK_LINES) for (let i = 1; i < l.length; i++) line = Math.min(line, segDist(fx, fy, l[i - 1], l[i]));
      const inVessel = inside(fx, fy, VESSEL);
      let wall = Infinity;
      for (let i = 1; i < VESSEL.length; i++) wall = Math.min(wall, segDist(fx, fy, VESSEL[i - 1], VESSEL[i]));
      const interior = inVessel ? cov(wall * toPx) : 0;
      over(o, [0, 0, 0], Math.max(interior, cov((stroke / 2 + outline - line) * toPx)));
      over(o, [34, 24, 14], interior);
      over(o, [96, 226, 110], Math.min(interior, cov((fy - LIQUID_TOP) * toPx)));
      over(o, [255, 214, 74], cov((stroke / 2 - line) * toPx));
    }
  }
  return out;
}

/** The wordmark icon at `size` with the badge laid over its bottom-right corner. The badge is a
 *  bigger share of a small icon, where it would otherwise be a smudge. */
function testToolIcon(size) {
  const canvas = Buffer.from(square(source, box, size));
  const share = size <= 24 ? 0.62 : size <= 48 ? 0.52 : 0.46;
  const b = Math.max(8, Math.round(size * share));
  const badge = flaskBadge(b);
  const ox = size - b, oy = size - b;
  for (let y = 0; y < b; y++) {
    for (let x = 0; x < b; x++) {
      const s = (y * b + x) * 4, d = ((y + oy) * size + x + ox) * 4;
      const a = badge[s + 3] / 255;
      if (a === 0) continue;
      const da = canvas[d + 3] / 255, oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) canvas[d + c] = Math.round((badge[s + c] * a + canvas[d + c] * da * (1 - a)) / oa);
      canvas[d + 3] = Math.round(oa * 255);
    }
  }
  return canvas;
}

const TOOL_SIZES = [16, 24, 32, 48, 64, 128, 256];
const toolBitmaps = new Map(TOOL_SIZES.map((size) => [size, testToolIcon(size)]));
write(join(root, "build", "headless-tests.ico"), ico(TOOL_SIZES.map((size) => ({ size, rgba: toolBitmaps.get(size) }))));
write(join(root, "public", "headless-tests-256.png"), encodePng(toolBitmaps.get(256), 256));
