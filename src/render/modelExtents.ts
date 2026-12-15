// WHERE A UNIT'S STATUS BAR FLOATS — the top of its model's EXTENTS.
//
// No unit table says how high a health bar sits: UnitUI.slk has no such column. What places it
// is the MODEL, and modellers on Hive Workshop have been moving it for years by editing one
// thing, the top of the extents — PER ANIMATION:
//
//   · "Open an animation, and lower the Z value in Maximum Extents. Do the same thing for all
//     animations." (the "How to change HP Bar Height on Models?" thread, 2016)
//   · DREADMAN, thread 353328: you set "the height of the coordinate in each animation"; and
//     MN Lahmar, thread 310667, lowering only the Stand sequence's extent did not move the bar
//     for a unit that was playing something else.
//
// So the bar rides on the current SEQUENCE's maximum Z (the MDX `SEQS` chunk), scaled with the
// body, and the model-wide extent (`MODL`) answers for a model with no sequences. Measured
// against a screenshot of the real client: a Peon's Stand reaches z = 88 and its bar sits ON
// the top of its head, overlapping it a little — the bar's middle at that height.
//
// The viewer keeps none of this: mdx-m3-viewer folds each extent into a centre and a radius
// (`Bounds.fromExtents`), which loses the top. So the two chunks are read here straight out of
// the file, and nothing else in it is parsed.

/** The top (maximum Z, in model units) of a model's extents. */
export interface ModelTops {
  /** The whole model's (`MODL` extent) — the answer when a sequence has none. */
  model: number;
  /** One per sequence, in the file's order (= the viewer's sequence index). 0 = unset. */
  seqs: Float32Array;
}

const MODL_MAX_Z = 80 + 260 + 4 + 12 + 8; // name, animation file, bounds radius, min, max.x/y
const SEQ_SIZE = 132;
const SEQ_MAX_Z = 80 + 8 + 16 + 4 + 12 + 8; // name, interval, speed/flags/rarity/sync, radius, min, max.x/y

/** Read the extents' tops out of an MDX file, or null when it is not one (an MDL, a stub). */
export function readModelTops(bytes: Uint8Array): ModelTops | null {
  if (bytes.length < 8 || bytes[0] !== 0x4d || bytes[1] !== 0x44 || bytes[2] !== 0x4c || bytes[3] !== 0x58) return null; // "MDLX"
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let model = 0;
  let seqs = new Float32Array(0);
  for (let at = 4; at + 8 <= bytes.length; ) {
    const tag = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > bytes.length) break;
    if (tag === "MODL" && size >= MODL_MAX_Z + 4) {
      model = view.getFloat32(body + MODL_MAX_Z, true);
    } else if (tag === "SEQS") {
      const n = Math.floor(size / SEQ_SIZE);
      seqs = new Float32Array(n);
      for (let i = 0; i < n; i++) seqs[i] = view.getFloat32(body + i * SEQ_SIZE + SEQ_MAX_Z, true);
    }
    at = body + size;
  }
  return { model: Number.isFinite(model) ? model : 0, seqs };
}

/** The bar's height above the body's base, in MODEL units (× the instance's scale for world
 *  units) for the sequence it is playing, or 0 when the file says nothing usable. */
export function barTop(tops: ModelTops, sequence: number): number {
  const seq = sequence >= 0 && sequence < tops.seqs.length ? tops.seqs[sequence] : 0;
  const z = seq > 0 && Number.isFinite(seq) ? seq : tops.model;
  return z > 0 && Number.isFinite(z) ? z : 0;
}
