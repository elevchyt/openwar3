// A model's clips kept on the graphics card (the viewer patch's mdx/ow3clips.js;
// docs/video-options.md, "Clips on the graphics card") against the viewer's own node-by-node walk.
//
// Two copies of each model are played side by side. One is the walk. The other wears its clips off
// the card: what is compared for it is what the vertex shader makes of it — the bones read back out
// of the texture as `fetchMatrix` reads them, two samples mixed, a marked bone out of the body's own
// — and what a click or an emitter is told, which is worked out on the page and has to be exact.
//
// Run: pnpm test render-clips
const { join } = require("node:path");
const { existsSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
const CJS = join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs");
const Parser = require(join(CJS, "parsers", "mdlx", "model")).default;
const MdxModel = require(join(CJS, "viewer", "handlers", "mdx", "model")).default;
const { ow3ClipsOf } = require(join(CJS, "viewer", "handlers", "mdx", "ow3clips"));

let failed = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
};

/** A GL that keeps float textures and nothing else. */
function stubGl() {
  let bound = null;
  const gl = {
    FLOAT: 5126, RGBA: 6408, getExtension: () => ({}), getParameter: () => 4096,
    createTexture: () => ({}), bindTexture: (_t, t) => void (bound = t),
    texImage2D: (...a) => { if (a[7] === 5126) Object.assign(bound, { width: a[3], height: a[4], data: new Float32Array(a[3] * a[4] * 4) }); },
    texSubImage2D: (_t, _l, _x, y, w, h, _f, _type, data) => bound.data.set(data.subarray(0, w * h * 4), y * w * 4),
  };
  return new Proxy(gl, { get: (t, k) => k in t ? t[k] : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => ({}) });
}
const video = (globalThis.__OW3_VIDEO__ = { sharedPoses: true, poseBucket: 1000 / 240, poseLod: null });
const camera = {
  inverseRotation: new Float32Array([0.27, -0.11, 0.35, 0.89]),
  billboardedVectors: Array.from({ length: 7 }, () => new Float32Array([0.3, -0.8, 0.52])),
};
function make(parse, card) {
  const viewer = { gl: stubGl(), frame: 1, ow3SharePoses: card, ow3Crowd: card, load: async () => undefined, promise: () => () => {}, sharedCache: new Map([["mdx", { teamColors: [], teamGlows: [], eventObjectTables: {} }]]) };
  const model = new MdxModel(parse(), { viewer, fetchUrl: "", pathSolver: undefined });
  model.opaqueGroups ??= []; model.translucentGroups ??= []; // a model of bones alone is drawn by nobody
  const inst = model.addInstance();
  inst.load?.();
  for (const n of inst.nodes) if (n.object) n.object = { update() {} };
  inst.eventObjectEmitters.length = 0;
  inst.attachments.length = 0;
  inst.scene = { camera, viewer, grid: { moved() {} } };
  inst.setBlendTime(0.15);
  return { viewer, inst, model };
}

/** `fetchMatrix` of sd.vert, for a body wearing a clip. */
function fetched(inst, bone, out) {
  const tex = inst.model.viewer.ow3Clips.texture.texture;
  const rows = (b) => tex.data.subarray(b * 12, b * 12 + 12);
  const a = rows(inst.ow3ClipAt + bone);
  if (!(a[3] < 1e29)) { out.set(inst.ow3OwnBones.subarray(a[0] * 16, a[0] * 16 + 16)); return out; }
  const n = inst.ow3ClipMix > 0 ? rows(inst.ow3ClipAt + bone + inst.model.bones.length) : a, t = inst.ow3ClipMix;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = a[r * 4 + c] * (1 - t) + n[r * 4 + c] * t;
  out[3] = out[7] = out[11] = 0; out[15] = 1;
  return out;
}
const at3 = (m, p, r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];

/** Play both. `drawn`: how far the picture is off, sorted, in world units; `told`: the worst of
 *  what the page is told; `off`: frames of whole clips not worn off the card. */
function compare(parse, secs, dt = 0.0113) {
  const a = make(parse, true), b = make(parse, false);
  const gaps = [];
  let told = 0, off = 0, frames = 0, where = "", worst = 0;
  const m = new Float32Array(16), w = new Float32Array(16);
  for (let s = 0; s < Math.min(a.model.sequences.length, 12); s++) {
    for (const p of [a, b]) { p.inst.setSequence(s); p.inst.setSequenceLoopMode(2); }
    for (let t = 0; t < secs; t += dt) {
      for (const p of [a, b]) {
        video.sharedPoses = p === a;
        p.viewer.frame++;
        p.inst.setRotation([0, 0, Math.sin(s + t), Math.cos(s + t)]);
        p.inst.updateAnimations(dt);
      }
      if (a.inst.blendRemaining > 0) continue; // the page's own (render-pose-kernel-test.cjs)
      frames++;
      if (a.inst.ow3Piece === null) { off++; continue; }
      // The walk works in the world: this body stands at the origin, turned, so turn it back.
      const q = a.inst.worldRotation, inv = [2 * (q[3] ** 2) - 1, 2 * q[2] * q[3]];
      const back = (x) => { for (let c = 0; c < 4; c++) { const X = x[c * 4], Y = x[c * 4 + 1]; m[c * 4] = X * inv[0] + Y * inv[1]; m[c * 4 + 1] = Y * inv[0] - X * inv[1]; m[c * 4 + 2] = x[c * 4 + 2]; } return m; };
      const jump = a.inst.ow3WornClip.card.jumps?.[Math.min(a.inst.ow3WornClip.card.samples - 1, Math.floor((a.inst.ow3WornFrame - a.inst.ow3WornClip.card.start) / (1000 / 120)))] === 1;
      for (let i = 0; i < a.inst.nodes.length; i++) {
        back(b.inst.nodes[i].worldMatrix);
        const o = a.inst.nodes[i].pivot, points = [o, [o[0] + 20, o[1], o[2]], [o[0], o[1] + 20, o[2]], [o[0], o[1], o[2] + 20]];
        const bones = a.inst.ow3BonesAt(i).subarray(i * 16, i * 16 + 16);
        for (const p of points) for (let r = 0; r < 3; r++) told = Math.max(told, Math.abs(at3(bones, p, r) - at3(m, p, r)));
        if (i >= a.model.bones.length || jump) continue;
        fetched(a.inst, i, w);
        for (const p of points) {
          const gap = Math.hypot(...[0, 1, 2].map((r) => at3(w, p, r) - at3(m, p, r)));
          gaps.push(gap);
          if (gap > worst) { worst = gap; where = `clip ${s} at ${Math.round(a.inst.ow3WornFrame)}, bone ${i}`; }
        }
      }
    }
  }
  gaps.sort((x, y) => x - y);
  return { most: gaps[Math.floor(gaps.length * 0.99)] ?? 0, nearly: gaps[Math.floor(gaps.length * 0.999)] ?? 0, worst, where, told, off, frames, a };
}

// --- 1. made up: an arm that swings, a part that faces the camera, one on its own clock, a jump ---
const q = (a) => `{ 0, 0, ${Math.sin(a / 2)}, ${Math.cos(a / 2)} }`;
const mdl = `Version { FormatVersion 800, }\nModel "Test" { NumBones 6, BlendTime 150, }
Sequences 3 { Anim "Stand" { Interval { 1000, 5000 }, } Anim "Attack" { Interval { 6000, 6733 }, } Anim "Still" { Interval { 8000, 9000 }, } }
GlobalSequences 1 { Duration 700, }
Bone "root" { ObjectId 0, GeosetId Multiple, GeosetAnimId None, Translation 4 { Linear, 1000: { 0, 0, 0 }, 3000: { 9, 4, 2 }, 5000: { 0, 0, 0 }, 6000: { 0, 0, 0 }, } }
Bone "arm" { ObjectId 1, Parent 0, GeosetId Multiple, GeosetAnimId None, Rotation 5 { Linear, 1000: ${q(0)}, 5000: ${q(1)}, 6000: ${q(0)}, 6300: ${q(2)}, 6733: ${q(0)}, } }
Bone "face" { ObjectId 2, Parent 1, Billboarded, GeosetId Multiple, GeosetAnimId None, }
Bone "clock" { ObjectId 3, Parent 1, GeosetId Multiple, GeosetAnimId None, Scaling 3 { Linear, GlobalSeqId 0, 0: { 1, 1, 1 }, 300: { 2, 2, 2 }, 700: { 1, 1, 1 }, } }
Bone "arrow" { ObjectId 4, Parent 1, GeosetId Multiple, GeosetAnimId None, Translation 4 { Linear, 6000: { 0, 0, 0 }, 6400: { 0, 0, 0 }, 6401: { 0, 300, 0 }, 6733: { 0, 300, 0 }, } }
Helper "hand" { ObjectId 5, Parent 1, }
PivotPoints 6 { { 0, 0, 0 }, { 0, 0, 60 }, { 0, 30, 60 }, { 0, 40, 60 }, { 0, 50, 60 }, { 0, 55, 60 }, }\n`;
const madeUp = () => { const p = new Parser(); p.loadMdl(mdl); return p; };
{
  const r = compare(madeUp, 4.5);
  check("a clip off the card is drawn where its tracks put it", r.worst < 0.35 && r.most < 0.1 && r.off === 0, `99 in 100 within ${r.most.toFixed(3)}, worst ${r.worst.toFixed(3)} ${r.where}; ${r.off} of ${r.frames} frames off it`);
  check("what the page is told of a bone is exact", r.told < 0.002, r.told.toExponential(2));
  const { inst, model, viewer } = r.a, clips = viewer.ow3Clips;
  check("a clip longer than a piece goes up in pieces", model.ow3ClipPlans[0].card.pieces.filter(Boolean).length === 4, String(model.ow3ClipPlans[0].card.pieces.length));
  check("a clip nothing moves in is one sample", model.ow3ClipPlans[2].card.samples === 0);

  // The arrow is on one side of its jump or the other, never on the way.
  video.sharedPoses = true;
  inst.setBlendTime(0);
  inst.setSequence(1);
  const m = new Float32Array(16);
  let between = 0;
  inst.frame = 6385;
  for (let k = 0; k < 40; k++) { viewer.frame++; inst.updateAnimations(0.001); fetched(inst, 4, m); const a = fetched(inst, 1, new Float32Array(16)); const d = Math.hypot(m[12] - a[12], m[13] - a[13]); if (d > 5 && d < 295) between++; }
  check("a jump is not mixed", between === 0, `${between} between`);

  // A bigger texture, and a piece nobody has worn for a while: both are posed again when worn.
  const was = clips.texture.height;
  clips.grow(1);
  check("growing drops every piece", clips.texture.height === was * 2 && inst.ow3Piece.dead);
  inst.ow3WearAgain();
  check("…and a body drawn before it is posed again gets its own back", inst.ow3Piece !== null && !inst.ow3Piece.dead);
  const old = inst.ow3Piece;
  viewer.frame += 100;
  clips.free.length = 0; // full
  clips.rows = 2048;
  clips.held = true;
  inst.setSequence(0);
  viewer.frame++;
  inst.updateAnimations(0.01);
  check("a full card drops the longest unworn", old.dead && inst.ow3Piece !== null && inst.ow3Piece !== old);
  // Nothing to drop: the page poses it, and it is not worn off the card.
  clips.free.length = 0;
  inst.setSequence(1);
  inst.updateAnimations(0.01);
  check("…and with none to drop the page poses the body", inst.ow3Piece === null && inst.ow3SharedBones !== null);
}

// --- 2. the game's own models --------------------------------------------------------------------
(async () => {
  const dir = join(REPO, "Warcraft III");
  if (existsSync(dir)) {
    const { openInstall } = require("../install.cjs");
    const { vfs } = await openInstall(dir);
    const names = `Units\\Human\\Footman\\Footman Units\\Human\\Knight\\Knight Units\\Human\\Rifleman\\Rifleman Units\\Orc\\Grunt\\Grunt Units\\Orc\\Shaman\\Shaman
      Units\\NightElf\\Archer\\Archer Units\\NightElf\\HeroDemonHunter\\HeroDemonHunter Units\\Undead\\Abomination\\Abomination Buildings\\Human\\TownHall\\TownHall
      Abilities\\Spells\\Other\\Stampede\\StampedeMissile`.split(/\s+/);
    // (The worst single moment is said and not judged: a few tracks swing wildly for the first
    // milliseconds of a clip whose first key comes later, and no sampling catches that.)
    for (const n of names) {
      const bytes = vfs.rawBytes(`${n}.mdx`);
      if (!bytes) { console.log(`  --    ${n}: not in this install`); continue; }
      const r = compare(() => { const p = new Parser(); p.load(bytes.slice()); return p; }, 0.6);
      check(n.split("\\").pop(), r.most < 0.3 && r.nearly < 1.5 && r.told < 0.02 && r.off === 0,
        `99 in 100 within ${r.most.toFixed(3)}, 999 in 1000 within ${r.nearly.toFixed(2)}, worst ${r.worst.toFixed(2)} ${r.where}; told ${r.told.toExponential(1)}; off ${r.off} of ${r.frames}`);
    }
  } else console.log("  --    no install: the game's own models skipped");
  console.log(failed ? `\n${failed} check(s) failed` : "\nall clip checks passed");
  process.exit(failed ? 1 : 0);
})();
