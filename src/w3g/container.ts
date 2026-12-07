// The .w3g CONTAINER: the plain header, and the zlib blocks behind it (README.md).
//
// Layout from "w3g_format.txt" (blue & nagger, the community's replay format description) §2–3,
// checked against a replay 1.30.4 itself wrote (version 10030, build 6061): a 0x44-byte header
// and one 8-byte-headed block inflating to 8192 bytes.
//
// The reader takes its INFLATE from the caller (Node's zlib in the tools, anything else in a
// page) so this directory imports nothing and runs anywhere.
import { ByteReader, W3gError } from "./reader";

/** "Warcraft III recorded game\x1A\0" — 28 bytes. */
const MAGIC = "Warcraft III recorded game\u001a\u0000";

/** The sub-header's version field from which a block header carries 32-bit sizes. Reforged
 *  (1.32, written 10032) widened them from 16 bits; `blockHeaderSize` also CHECKS the guess
 *  against the zlib magic, so a build that disagrees with this number is still read. */
const WIDE_BLOCKS_FROM = 10032;

export interface W3gHeader {
  /** 0x40 (header version 0, ≤ 1.06) or 0x44 (version 1). */
  headerSize: number;
  compressedSize: number;
  headerVersion: number;
  decompressedSize: number;
  blockCount: number;
  /** "W3XP" (The Frozen Throne) or "WAR3" (Reign of Chaos); "" in a version-0 header. */
  product: string;
  /** The game version as the file writes it: 26 for 1.26, 10030 for 1.30, 10032 for 1.32. */
  version: number;
  build: number;
  flags: number;
  /** flags & 0x8000 — a multiplayer game (a single-player one writes 0). */
  multiplayer: boolean;
  lengthMs: number;
}

/** zlib bytes in, at least `size` bytes out. A block is a zlib stream that may END ON A SYNC
 *  FLUSH rather than a final block, so the caller's inflate must accept a truncated stream
 *  (Node: `inflateSync(b, { finishFlush: constants.Z_SYNC_FLUSH })`). */
export type Inflate = (zlibBytes: Uint8Array, size: number) => Uint8Array;

export function readHeader(r: ByteReader): W3gHeader {
  const magic = r.take(28);
  for (let i = 0; i < 28; i++) if (magic[i] !== MAGIC.charCodeAt(i)) throw new W3gError("not a Warcraft III replay (bad magic)", 0);
  const headerSize = r.u32();
  const compressedSize = r.u32();
  const headerVersion = r.u32();
  const decompressedSize = r.u32();
  const blockCount = r.u32();
  let product = "";
  let version: number;
  if (headerVersion === 0) {
    r.skip(2);
    version = r.u16();
  } else if (headerVersion === 1) {
    // 'W3XP' is stored reversed, as every four-character code in the file is.
    const id = r.take(4);
    product = String.fromCharCode(id[3], id[2], id[1], id[0]);
    version = r.u32();
  } else {
    throw new W3gError(`header version ${headerVersion} is not one we know`, 0x24);
  }
  const build = r.u16();
  const flags = r.u16();
  const lengthMs = r.u32();
  r.skip(4); // CRC32 of the header
  if (r.pos !== headerSize) throw new W3gError(`the header says it is ${headerSize} bytes and we read ${r.pos}`, 0x1c);
  return { headerSize, compressedSize, headerVersion, decompressedSize, blockCount, product, version, build, flags, multiplayer: (flags & 0x8000) !== 0, lengthMs };
}

/** 8 (two u16 sizes) or 12 (two u32 sizes), then a u32 checksum either way. */
function blockHeaderSize(bytes: Uint8Array, at: number, version: number): number {
  const guess = version >= WIDE_BLOCKS_FROM ? 12 : 8;
  // Every block is a zlib stream, whose first byte is 0x78 (deflate, 32K window).
  if (bytes[at + guess] === 0x78) return guess;
  const other = guess === 8 ? 12 : 8;
  return bytes[at + other] === 0x78 ? other : guess;
}

/** The header, and every block inflated and joined: the replay's whole data stream. */
export function readContainer(bytes: Uint8Array, inflate: Inflate): { header: W3gHeader; data: Uint8Array } {
  const r = new ByteReader(bytes);
  const header = readHeader(r);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < header.blockCount; i++) {
    const wide = blockHeaderSize(bytes, r.pos, header.version) === 12;
    const compressed = wide ? r.u32() : r.u16();
    const size = wide ? r.u32() : r.u16();
    r.skip(4); // two CRC16s
    const at = r.pos;
    let part: Uint8Array;
    try {
      part = inflate(r.take(compressed), size);
    } catch (e) {
      throw new W3gError(`block ${i} of ${header.blockCount} did not inflate: ${(e as Error).message}`, at);
    }
    if (part.length < size) throw new W3gError(`block ${i} inflated to ${part.length} bytes, its header says ${size}`, at);
    part = part.subarray(0, size);
    parts.push(part);
    total += part.length;
  }
  const data = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    data.set(p, o);
    o += p.length;
  }
  return { header, data };
}
