// What an MPQ inside a mod is (electron/modStore.mjs), read from its header and hash table alone:
// a whole GAME (it brings the engine's own scripts), an ordinary archive, or a file we cannot open.

import { open } from "node:fs/promises";

const TABLE = new Uint32Array(0x500);
for (let i = 0, seed = 0x00100001; i < 0x100; i++) {
  for (let j = 0; j < 5; j++) {
    seed = (seed * 125 + 3) % 0x2aaaab;
    const high = (seed & 0xffff) << 16;
    seed = (seed * 125 + 3) % 0x2aaaab;
    TABLE[i + j * 0x100] = (high | (seed & 0xffff)) >>> 0;
  }
}

/** Storm's string hash: `kind` 0 a place in the table, 1 and 2 the name, 3 a key. */
function hash(text, kind) {
  let a = 0x7fed7fed;
  let b = 0xeeeeeeee;
  for (const ch of text.toUpperCase()) {
    const c = ch.charCodeAt(0);
    a = (TABLE[kind * 0x100 + c] ^ (a + b)) >>> 0;
    b = (c + a + b + b * 32 + 3) >>> 0;
  }
  return a;
}

function decrypt(bytes, key) {
  let k = key;
  let s = 0xeeeeeeee;
  for (let at = 0; at + 4 <= bytes.length; at += 4) {
    s = (s + TABLE[0x400 + (k & 0xff)]) >>> 0;
    const v = (bytes.readUInt32LE(at) ^ (k + s)) >>> 0;
    k = (((~k << 21) + 0x11111111) | (k >>> 11)) >>> 0;
    s = (v + s + s * 32 + 3) >>> 0;
    bytes.writeUInt32LE(v, at);
  }
}

/** The scripts only the game itself has: an archive with one replaces the game rather than adds to it. */
const GAME_SCRIPTS = ["Scripts\\common.j", "Scripts\\Blizzard.j"];
/** A header stands on a 512-byte line; one this far in is not a game archive's. */
const HEADER_WITHIN = 1 << 20;

/** `{ game }` for an MPQ at `path`, or null when it is not one (whatever its name says). */
export async function peekMpq(path) {
  const f = await open(path, "r");
  try {
    const { size } = await f.stat();
    const read = async (at, length) => {
      const { buffer, bytesRead } = await f.read(Buffer.alloc(length), 0, length, at);
      return bytesRead === length ? buffer : null;
    };
    for (let base = 0; base < Math.min(size, HEADER_WITHIN); base += 512) {
      const head = await read(base, 32);
      if (!head) return null;
      if (head.toString("latin1", 0, 4) !== "MPQ\x1a") continue;
      const count = head.readUInt32LE(24);
      if (!count || (count & (count - 1)) || count > 1 << 20) return null;
      const table = await read(base + head.readUInt32LE(16), count * 16);
      if (!table) return null;
      decrypt(table, hash("(hash table)", 3));
      const has = (name) => {
        const [a, b] = [hash(name, 1), hash(name, 2)];
        for (let i = hash(name, 0) & (count - 1), n = 0; n < count; i = (i + 1) & (count - 1), n++) {
          const block = table.readUInt32LE(i * 16 + 12);
          if (block === 0xffffffff) return false; // never used: the search ends here
          if (block !== 0xfffffffe && table.readUInt32LE(i * 16) === a && table.readUInt32LE(i * 16 + 4) === b) return true;
        }
        return false;
      };
      return { game: GAME_SCRIPTS.some(has) };
    }
    return null;
  } finally {
    await f.close();
  }
}
