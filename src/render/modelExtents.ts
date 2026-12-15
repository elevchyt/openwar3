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
// But the bar does NOT follow the animation being played: in the real 1.30.4 client it holds
// one height whatever the unit is doing (the developer's own test, 2026-12-16 — a Peon's
// Stand Work reaches 127 against its Stand's 88, and its bar does not rise when it starts
// chopping). So the height is ONE value per model: the top of its STAND sequence — the first
// plain one ("Stand", "Stand - 1", "Stand -1"), else the first whose name starts with "stand",
// else the model-wide extent (`MODL`) — scaled with the body. Measured against a screenshot of
// the real client: a Peon's Stand reaches z = 88 and its bar sits ON the top of its head,
// overlapping it a little — the bar's middle at that height. The model-wide extent is not
// it: a Grunt's is 235 (its Stand Victory raises a weapon over its head), against a bar that
// sits just over the helmet.
//
// The viewer keeps none of this: mdx-m3-viewer folds each extent into a centre and a radius
// (`Bounds.fromExtents`), which loses the top. So the two chunks are read here straight out of
// the file, and nothing else in it is parsed.

/** Where a model's status bar floats: the top (maximum Z) of its Stand sequence's extents, in
 *  MODEL units (× the instance's scale for world units). 0 when the file says nothing usable. */
export type ModelTops = number;

const MODL_MAX_Z = 80 + 260 + 4 + 12 + 8; // name, animation file, bounds radius, min, max.x/y
const SEQ_SIZE = 132;
const SEQ_MAX_Z = 80 + 8 + 16 + 4 + 12 + 8; // name, interval, speed/flags/rarity/sync, radius, min, max.x/y
const PLAIN_STAND = /^stand(\s*-?\s*\d+)?$/i;

const usable = (z: number): number => (z > 0 && Number.isFinite(z) ? z : 0);

/** Read the bar's height out of an MDX file, or null when it is not one (an MDL, a stub). */
export function readModelTops(bytes: Uint8Array): ModelTops | null {
  if (bytes.length < 8 || bytes[0] !== 0x4d || bytes[1] !== 0x44 || bytes[2] !== 0x4c || bytes[3] !== 0x58) return null; // "MDLX"
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let model = 0;
  let plain = 0;
  let stand = 0;
  for (let at = 4; at + 8 <= bytes.length; ) {
    const tag = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (body + size > bytes.length) break;
    if (tag === "MODL" && size >= MODL_MAX_Z + 4) {
      model = usable(view.getFloat32(body + MODL_MAX_Z, true));
    } else if (tag === "SEQS") {
      for (let i = 0, n = Math.floor(size / SEQ_SIZE); i < n; i++) {
        const seq = body + i * SEQ_SIZE;
        let name = "";
        for (let c = 0; c < 80 && bytes[seq + c]; c++) name += String.fromCharCode(bytes[seq + c]);
        name = name.trim();
        if (!/^stand/i.test(name)) continue;
        const z = usable(view.getFloat32(seq + SEQ_MAX_Z, true));
        if (!z) continue;
        if (!stand) stand = z;
        if (!plain && PLAIN_STAND.test(name)) plain = z;
      }
    }
    at = body + size;
  }
  return plain || stand || model;
}
