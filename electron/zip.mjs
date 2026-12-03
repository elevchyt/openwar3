// Reading a .zip's central directory through ranged reads — used by the replay bundles
// (electron/replayBundles.mjs), which list a downloaded bundle of OUR OWN files before unpacking it.
// It imports nothing and touches no I/O: the caller hands it a ranged reader.

const EOCD = 0x06054b50;
const EOCD64_LOCATOR = 0x07064b50;
const EOCD64 = 0x06064b50;
const CENTRAL = 0x02014b50;
const U32 = 0xffffffff;

const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const utf8 = new TextDecoder();

/**
 * Every entry of the archive behind `readRange`, from its central directory.
 *
 * `readRange(start, endInclusive)` resolves to exactly those bytes; `size` is the archive's
 * length. ZIP64 is honoured (a Windows "Send to → Compressed folder" of a big folder writes it).
 */
export async function readZipIndex(readRange, size) {
  // The end-of-central-directory record is 22 bytes plus a comment of up to 65535.
  const tailStart = Math.max(0, size - (22 + 0xffff));
  const tail = await readRange(tailStart, size - 1);
  const dv = view(tail);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === EOCD) { at = i; break; }
  }
  if (at < 0) throw new Error("That file is not a .zip archive.");

  let count = dv.getUint16(at + 10, true);
  let cdSize = dv.getUint32(at + 12, true);
  let cdOffset = dv.getUint32(at + 16, true);
  if (count === 0xffff || cdSize === U32 || cdOffset === U32) {
    const loc = at - 20;
    if (loc < 0 || dv.getUint32(loc, true) !== EOCD64_LOCATOR) throw new Error("The .zip archive is damaged (no ZIP64 locator).");
    const recAt = Number(dv.getBigUint64(loc + 8, true));
    const rec = view(await readRange(recAt, recAt + 55));
    if (rec.getUint32(0, true) !== EOCD64) throw new Error("The .zip archive is damaged (no ZIP64 record).");
    count = Number(rec.getBigUint64(32, true));
    cdSize = Number(rec.getBigUint64(40, true));
    cdOffset = Number(rec.getBigUint64(48, true));
  }

  const cd = await readRange(cdOffset, cdOffset + cdSize - 1);
  const cv = view(cd);
  const entries = [];
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (cv.getUint32(p, true) !== CENTRAL) throw new Error("The .zip archive is damaged (bad central directory).");
    const method = cv.getUint16(p + 10, true);
    let compressedSize = cv.getUint32(p + 20, true);
    let uncompressedSize = cv.getUint32(p + 24, true);
    const nameLen = cv.getUint16(p + 28, true);
    const extraLen = cv.getUint16(p + 30, true);
    const commentLen = cv.getUint16(p + 32, true);
    let offset = cv.getUint32(p + 42, true);
    const name = utf8.decode(cd.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, "/");

    // ZIP64 extra field: the 64-bit values, in this order, for exactly the fields saturated above.
    let e = p + 46 + nameLen;
    const extraEnd = e + extraLen;
    while (e + 4 <= extraEnd) {
      const id = cv.getUint16(e, true);
      const len = cv.getUint16(e + 2, true);
      if (id === 0x0001) {
        let f = e + 4;
        if (uncompressedSize === U32) { uncompressedSize = Number(cv.getBigUint64(f, true)); f += 8; }
        if (compressedSize === U32) { compressedSize = Number(cv.getBigUint64(f, true)); f += 8; }
        if (offset === U32) { offset = Number(cv.getBigUint64(f, true)); }
      }
      e += 4 + len;
    }
    entries.push({ name, method, compressedSize, uncompressedSize, offset });
    p = extraEnd + commentLen;
  }
  return entries;
}
