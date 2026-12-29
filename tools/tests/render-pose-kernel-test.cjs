// The viewer patch's POSE KERNEL (`ow3WearSkeleton`, handlers/mdx/modelinstance.js) against the
// viewer's own node-by-node walk: on the shared path a body's whole pose — the bucket's skeleton,
// a cross-fade into it, its billboards and own-clock parts — is composed over flat arrays, and
// must put every bone where the walk does. docs/video-options.md, "The pose kernel".
//
// Two copies of each model are played side by side, one with sharing off (the walk), through its
// clips, a turn, a move, a scale, the cross-fades between clips and fades cut short by the next;
// what is compared is what the SHADER draws and what an emitter or an attached model is placed by.
//
// The models are made up here (every interpolation, a moving parent over a still child, a
// billboard, a node on its own clock, keys out of order); with the install in `Warcraft III/`
// the game's own units and effects are run through it as well.
//
// Run: pnpm test pose-kernel
const { join } = require("node:path");
const { existsSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
const CJS = join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs");
const Parser = require(join(CJS, "parsers", "mdlx", "model")).default;
const MdxModel = require(join(CJS, "viewer", "handlers", "mdx", "model")).default;
// `POSE_CONTROL=<a dist/cjs folder>` plays the walk out of another copy of the viewer.
const Control = process.env.POSE_CONTROL ? require(join(process.env.POSE_CONTROL, "viewer", "handlers", "mdx", "model")).default : MdxModel;
// Each copy wants a parser of its own: MdxModel asks `instanceof`.
const ControlParser = process.env.POSE_CONTROL ? require(join(process.env.POSE_CONTROL, "parsers", "mdlx", "model")).default : Parser;

let failed = 0;
const check = (what, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${detail ? `  (${detail})` : ""}`);
};

const gl = new Proxy({}, { get: (_, n) => (/^[A-Z_0-9]+$/.test(String(n)) ? 1 : () => ({})) });
const video = (globalThis.__OW3_VIDEO__ = { sharedPoses: true, poseBucket: 1, poseLod: null });
const camera = {
  inverseRotation: new Float32Array([0.27, -0.11, 0.35, 0.89]),
  billboardedVectors: Array.from({ length: 7 }, () => new Float32Array([0.3, -0.8, 0.52])),
};
const DT = 0.011; // whole milliseconds, so a bucket's frame IS the walk's and the two must agree exactly

function make(parse, Model = MdxModel) {
  const viewer = { gl, frame: 1, ow3SharePoses: true, load: async () => undefined, promise: () => () => {}, sharedCache: new Map([["mdx", { teamColors: [], teamGlows: [], eventObjectTables: {} }]]) };
  const model = new Model(parse(Model === MdxModel ? Parser : ControlParser), { viewer, fetchUrl: "", pathSolver: undefined });
  const inst = model.addInstance();
  inst.load?.();
  // Only the skeleton is under test: what a node carries is replaced by something inert, so it is
  // still a node the world reads its position from.
  for (const n of inst.nodes) if (n.object) n.object = { update() {} };
  inst.eventObjectEmitters.length = 0;
  inst.attachments.length = 0;
  inst.scene = { camera, viewer, grid: { moved() {} } };
  inst.setBlendTime(0.15);
  return { viewer, inst, model };
}

/** The matrix a bone is DRAWN with, in the world: what the texture holds, times `u_instance`. */
function drawn(inst, i, out) {
  const local = inst.ow3LocalPose === true;
  const src = inst.ow3SharedBones ?? inst.worldMatrices;
  const m = src.subarray(i * 16, i * 16 + 16);
  if (!local) { out.set(m); return out; }
  const w = inst.worldMatrix;
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c * 4 + r] = w[r] * m[c * 4] + w[4 + r] * m[c * 4 + 1] + w[8 + r] * m[c * 4 + 2] + w[12 + r] * m[c * 4 + 3];
  }
  return out;
}

/** Play both; the worst gap seen, in world units, and where. */
function compare(parse, secs = 0.5) {
  const a = make(parse), b = make(parse, Control);
  const clips = a.model.sequences.length;
  let worst = 0, at = "", shared = 0, frames = 0, fades = 0;
  const ma = new Float32Array(16), mb = new Float32Array(16);
  const gap = (x, y, where) => {
    const d = Math.abs(x - y);
    if (Number.isNaN(x) !== Number.isNaN(y)) { worst = Infinity; at = `${where}: ${x} / ${y}`; }
    else if (d > worst) { worst = d; at = where; }
  };
  // Every clip in turn; then the first few again, each cut off in the middle of its fade.
  const plays = [];
  for (let s = 0; s < Math.min(clips, 12); s++) plays.push([s, secs]);
  for (let s = 0; s < Math.min(clips, 5); s++) plays.push([s, 0.06]);
  if (clips > 1) plays.push([0, 0.3]);
  for (const [s, long] of plays) {
    for (const p of [a, b]) { p.inst.setSequence(s); p.inst.setSequenceLoopMode(2); }
    for (let t = 0, f = 0; t < long; t += DT, f++) {
      for (const p of [a, b]) {
        video.sharedPoses = p === a;
        p.viewer.frame++;
        const yaw = s + f * 0.05;
        p.inst.setRotation([0, 0, Math.sin(yaw / 2), Math.cos(yaw / 2)]);
        p.inst.setLocation([f * 2, -s * 9, 5]);
        p.inst.setUniformScale(1 + s * 0.05);
        p.inst.updateAnimations(DT);
      }
      frames++;
      if (a.inst.ow3LocalPose) shared++;
      if (a.inst.blendRemaining > 0) fades++;
      if (b.inst.ow3LocalPose) shared = NaN; // the control has to be the walk
      for (let i = 0; i < a.inst.nodes.length; i++) {
        drawn(a.inst, i, ma); drawn(b.inst, i, mb);
        // Where the matrix puts the node's own pivot (a far-off origin would say nothing), and its axes.
        const p = a.inst.nodes[i].pivot;
        for (let r = 0; r < 3; r++) {
          const at3 = (m) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
          gap(at3(ma), at3(mb), `clip ${s} frame ${f} node ${i} place`);
          for (let c = 0; c < 3; c++) gap(ma[c * 4 + r] * 50, mb[c * 4 + r] * 50, `clip ${s} frame ${f} node ${i} axis`);
        }
        const na = a.inst.nodes[i], nb = b.inst.nodes[i];
        if (!na.object && na.children.length === 0) continue;
        for (let r = 0; r < 3; r++) {
          gap(na.worldLocation[r], nb.worldLocation[r], `clip ${s} frame ${f} object node ${i} location`);
          gap(na.worldScale[r] * 50, nb.worldScale[r] * 50, `clip ${s} frame ${f} object node ${i} scale`);
        }
        for (let r = 0; r < 4; r++) gap(na.worldRotation[r] * 50, nb.worldRotation[r] * 50, `clip ${s} frame ${f} object node ${i} rotation`);
      }
    }
  }
  return { worst, at, ok: (shared === frames || (a.model.ow3DontInherit && shared === 0)) && (clips < 2 || fades > 0), frames, fades };
}

// --- 1. made-up models -------------------------------------------------------------------------
const T = (type, keys) => `Translation ${keys.length} { ${type}, ${keys.map(([f, v]) => key(type, f, v)).join(" ")} }\n`;
const key = (type, f, v) => `${f}: { ${v.join(", ")} },` + (/Hermite|Bezier/.test(type) ? ` InTan { ${v.map((x) => x * 0.9).join(", ")} }, OutTan { ${v.map((x) => x * 1.1).join(", ")} },` : "");
const q = (x, y, z, a) => { const s = Math.sin(a / 2), l = Math.hypot(x, y, z); return [x / l * s, y / l * s, z / l * s, Math.cos(a / 2)]; };
const R = (type, keys) => `Rotation ${keys.length} { ${type}, ${keys.map(([f, v]) => key(type, f, v)).join(" ")} }\n`;
const S = (type, keys) => `Scaling ${keys.length} { ${type}, ${keys.map(([f, v]) => key(type, f, v)).join(" ")} }\n`;
function madeUp({ type = "Linear", billboard = false, clock = false, still = false } = {}) {
  const bones = [
    // the root moves in clip 1 only; its child has no track; the grandchild turns in both
    ["", still ? "" : T(type, [[1000, [0, 0, 0]], [1400, [12, 5, 2]], [2000, [0, 9, 0]]])],
    ["Parent 0,", ""],
    ["Parent 1,", R(type, [[1000, q(1, 2, 3, 0.2)], [2000, q(0, 1, 0, 1.4)], [3000, q(1, 0, 0, 0.5)], [3300, q(1, 1, 0, 2)], [4000, q(0, 0, 1, 1)]])],
    ["Parent 2,", S(type, [[1000, [1, 1, 1]], [2000, [1.5, 0.7, 2]], [3000, [1, 1, 1]], [4000, [2, 2, 2]]])],
    ["Parent 2,", ""],
    [`Parent 3,${billboard ? " Billboarded," : ""}`, ""],
    ["Parent 5,", T(type, [[1000, [1, 0, 0]], [2000, [4, 4, 0]]])],
    ["Parent 1,", clock ? `Scaling 3 { ${type}, GlobalSeqId 0, ${[[0, [1, 1, 1]], [300, [2, 2, 2]], [700, [1, 1, 1]]].map(([f, v]) => key(type, f, v)).join(" ")} }\n` : ""],
    ["Parent 7,", ""],
    ["", ""],
  ];
  const mdl = `Version { FormatVersion 800, }\nModel "Test" { NumBones ${bones.length}, BlendTime 150, }\n` +
    `Sequences 2 { Anim "Stand" { Interval { 1000, 2000 }, } Anim "Walk" { Interval { 3000, 4000 }, } }\n` +
    `GlobalSequences 1 { Duration 700, }\n` +
    bones.map(([head, tracks], i) => `Bone "b${i}" { ObjectId ${i}, ${head} GeosetId Multiple, GeosetAnimId None,\n${tracks} }\n`).join("") +
    `PivotPoints ${bones.length} { ${bones.map((_, i) => `{ ${i * 3}, ${i * i}, ${10 + i * 5} },`).join(" ")} }\n`;
  return (P) => { const p = new P(); p.loadMdl(mdl); return p; };
}
const LIMIT = 0.002; // world units, as the shared path itself was accepted at (0.0011)
for (const type of ["DontInterp", "Linear", "Hermite", "Bezier"]) {
  const r = compare(madeUp({ type }), 1.3);
  check(`${type} tracks`, r.ok && r.worst < LIMIT, `worst ${r.worst.toExponential(2)} ${r.at}, ${r.fades} fading of ${r.frames}`);
}
for (const [what, o] of [["a billboarded subtree", { billboard: true }], ["a node on its own clock", { clock: true }], ["both, under a root that never moves", { billboard: true, clock: true, still: true }]]) {
  const r = compare(madeUp(o), 1.3);
  check(what, r.ok && r.worst < LIMIT, `worst ${r.worst.toExponential(2)} ${r.at}, ${r.fades} fading of ${r.frames}`);
}

// --- 2. a fade starts from what was drawn --------------------------------------------------------
{
  const p = make(madeUp({ clock: true }));
  video.sharedPoses = true;
  p.inst.setSequence(0);
  p.inst.setSequenceLoopMode(2);
  for (let t = 0; t < 2.5; t += DT) { p.viewer.frame++; p.inst.updateAnimations(DT); } // round the clip twice
  const was = Array.from(p.inst.nodes, (n, i) => { const c = [0, 0, 0]; if (i === 7) p.model.genericObjects[7].getScale(c, 0, 0, p.inst.counter); return c[0]; })[7];
  p.inst.setSequence(1);
  const k = p.model.hierarchy.indexOf(7);
  check("a node on its own clock fades from the value it was wearing", Math.abs(p.inst.blendSnapshot[k * 10 + 7] - was) < 1e-5, `${p.inst.blendSnapshot[k * 10 + 7]} / ${was}`);
}

// --- 3. the search for a key ---------------------------------------------------------------------
{
  // Halving must name the key the walk names, on every frame, and a clip whose keys are out of
  // order must still be walked.
  const model = make(madeUp({})).model;
  const sd = model.genericObjects[2].animations.get("KGRT").sequences[1];
  const walk = (f) => { for (let i = 1; i < sd.frames.length; i++) if (sd.frames[i] > f) return i - 1; };
  const out = new Float32Array(4);
  let same = true;
  for (let f = 3000; f < 4000; f += 0.7) same = same && sd.getValue(out, f) === walk(f);
  check("the halving search names the key the walk did", same);
  sd.frames = [3300, 3100, 4000];
  sd.ow3Sorted = undefined;
  same = true;
  for (let f = 3300; f < 4000; f += 0.7) same = same && sd.getValue(out, f) === walk(f);
  check("keys out of order are walked", same && sd.ow3Sorted === false);
}

// --- 4. blending in a crowd: heroes alone (src/render/videoQuality.ts BLEND_CROWD) ------------------
{
  const { viewer, inst } = make(madeUp({}));
  const fades = (clip) => {
    viewer.frame++;
    inst.updateAnimations(DT);
    inst.setSequence(clip);
    return inst.blendRemaining > 0;
  };
  inst.setSequence(0);
  check("a change of clip blends", fades(1));
  viewer.ow3Crowded = true;
  check("…in a crowd it cuts", !fades(0));
  inst.ow3KeepBlend = true;
  check("…but a hero's still blends", fades(1));
  viewer.ow3Crowded = false;
  inst.ow3KeepBlend = false;
  check("…and everybody's does once the crowd is gone", fades(0));
}

// --- 5. the game's own models ---------------------------------------------------------------------
(async () => {
  const dir = join(REPO, "Warcraft III");
  if (existsSync(dir)) {
    const { openInstall } = require("../install.cjs");
    const { vfs } = await openInstall(dir);
    const names = `Units\\Human\\Footman\\Footman Units\\Human\\Knight\\Knight Units\\Human\\Priest\\Priest Units\\Human\\HeroBloodElf\\HeroBloodElf
      Units\\Human\\WaterElemental\\WaterElemental Units\\Human\\Rifleman\\Rifleman Units\\Orc\\Grunt\\Grunt Units\\Orc\\Shaman\\Shaman Units\\Orc\\HeroBladeMaster\\HeroBladeMaster
      Units\\Undead\\HeroDreadLord\\HeroDreadLord Units\\Undead\\Abomination\\Abomination Units\\NightElf\\HeroDemonHunter\\HeroDemonHunter Units\\NightElf\\Archer\\Archer
      Units\\Creeps\\HeroTinker\\HeroTinker Units\\Creeps\\LavaSpawn\\LavaSpawn Units\\Creeps\\RockGolem\\RockGolem Buildings\\Human\\TownHall\\TownHall
      Abilities\\Spells\\Other\\Volcano\\VolcanoMissile Abilities\\Spells\\Demon\\RainOfFire\\RainOfFireTarget Abilities\\Spells\\Other\\Stampede\\StampedeMissile`.split(/\s+/);
    let ran = 0;
    for (const n of names) {
      const bytes = vfs.rawBytes ? vfs.rawBytes(`${n}.mdx`) : vfs.read(`${n}.mdx`);
      if (!bytes) { console.log(`  --    ${n}: not in this install`); continue; }
      const parse = (P) => { const p = new P(); p.load(bytes.slice()); return p; };
      const r = compare(parse, 0.35);
      ran++;
      check(n.split("\\").pop(), r.ok && r.worst < 0.01, `worst ${r.worst.toExponential(2)} ${r.at}, ${r.fades} fading of ${r.frames}`);
    }
    check("most of them were found", ran > names.length * 0.7, `${ran} of ${names.length}`);
  } else console.log("  --    no install: the game's own models skipped");
  console.log(failed ? `\n${failed} check(s) failed` : "\nall pose-kernel checks passed");
  process.exit(failed ? 1 : 0);
})();
