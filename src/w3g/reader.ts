// A little-endian byte cursor for the .w3g reader (README.md).
//
// Every read is BOUNDS-CHECKED and throws `W3gError`: a replay is a file somebody downloaded,
// and a record whose layout we have wrong must stop the parse where it went wrong rather than
// read zeros off the end of a DataView and carry on with nonsense.

export class W3gError extends Error {
  constructor(message: string, readonly at = -1) {
    super(at >= 0 ? `${message} (at byte ${at})` : message);
    this.name = "W3gError";
  }
}

const UTF8 = new TextDecoder("utf-8");

export class ByteReader {
  pos = 0;
  private readonly view: DataView;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get length(): number {
    return this.bytes.length;
  }
  get left(): number {
    return this.bytes.length - this.pos;
  }
  get eof(): boolean {
    return this.pos >= this.bytes.length;
  }

  private need(n: number): void {
    if (n < 0 || this.pos + n > this.bytes.length) throw new W3gError(`wanted ${n} bytes, ${this.left} left`, this.pos);
  }

  peek(): number {
    this.need(1);
    return this.bytes[this.pos];
  }
  u8(): number {
    this.need(1);
    return this.bytes[this.pos++];
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
  skip(n: number): void {
    this.need(n);
    this.pos += n;
  }
  /** A VIEW of the next `n` bytes (not a copy). */
  take(n: number): Uint8Array {
    this.need(n);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /** The bytes up to the next NUL, which is consumed and not returned. */
  cbytes(): Uint8Array {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw new W3gError("a string runs off the end", this.pos);
    const out = this.bytes.subarray(this.pos, end);
    this.pos = end + 1;
    return out;
  }
  /** A NUL-terminated string. The game writes names and chat as UTF-8. */
  cstring(): string {
    return UTF8.decode(this.cbytes());
  }
}

/**
 * An "item id" as the action blocks write it: four bytes that are either an object RAWCODE
 * ('hfoo', stored reversed — which read little-endian is the very integer JASS writes for it)
 * or a numeric ORDER id (0x000Dxxxx: smart is 851971). w3g_actions.txt §"ItemID".
 */
export function isOrderId(item: number): boolean {
  return item >>> 16 === 0x000d;
}

/** The four characters of a rawcode integer ('hfoo'), or "" when a byte is not printable. */
export function rawcode(item: number): string {
  let out = "";
  for (let shift = 24; shift >= 0; shift -= 8) {
    const c = (item >>> shift) & 0xff;
    if (c < 0x20 || c > 0x7e) return "";
    out += String.fromCharCode(c);
  }
  return out;
}
