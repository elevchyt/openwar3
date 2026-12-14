// Whose map is it? The game says so with the scroll beside the map's name
// (MapInfoPane.fdf `AuthIcon`), and it knows from the file: an official map is an MPQ carrying
// the STRONG SIGNATURE, four bytes "NGIS" and a 2048-bit RSA signature laid straight AFTER the
// archive (StormLib documents the layout). Measured on the install's own Maps folder: every map
// Blizzard shipped — the patches' Community and Scenario maps too — ends in exactly those 260
// bytes, and none of the W3Champions or downloaded ones does, "BootyBay_v.2.2" included.
//
// We ask only whether the signature is THERE, and do not check it against Blizzard's public key.
// What reads it is a label (the scroll) and a courtesy (which maps a dropped player may come back
// to, world/reconnect.ts), neither worth forging; an editor that re-saves a map drops the trailer.

/** "MPQ\x1A" and "NGIS", as the little-endian words they are read as. */
const MPQ_MAGIC = 0x1a51504d;
const STRONG_SIGNATURE_MAGIC = 0x5349474e;
/** The magic and the 256 bytes of signature behind it. */
const STRONG_SIGNATURE_SIZE = 4 + 256;

/** Whether the map file ends in Blizzard's strong signature. */
export function hasBlizzardSignature(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The archive starts on a 512-byte boundary: a map puts its own "HM3W" header in the first.
  for (let at = 0; at + 32 <= bytes.length; at += 512) {
    if (view.getUint32(at, true) !== MPQ_MAGIC) continue;
    const end = at + view.getUint32(at + 8, true); // the header's archive size
    return end + STRONG_SIGNATURE_SIZE <= bytes.length && view.getUint32(end, true) === STRONG_SIGNATURE_MAGIC;
  }
  return false;
}

/** Blizzard's own map, a community map Blizzard shipped, or anybody else's. */
export type MapMaker = "blizzard" | "community" | "player";

/**
 * Who made a map, from its signature and the author its w3i names. Every signed map in the
 * install is by "Blizzard Entertainment" except the nine of `Maps\FrozenThrone\Community`, which
 * credit the player who made them. The exe has a COMM scroll and no word on when it is shown; the
 * author is our reading of it, and unlike the folder it goes with the file. A signed map that
 * names nobody is Blizzard's.
 */
export function mapMaker(signed: boolean, author: string): MapMaker {
  if (!signed) return "player";
  return !author.trim() || /^blizzard\b/i.test(author.trim()) ? "blizzard" : "community";
}
