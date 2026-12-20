// The viewer patch's SHARED POSE CACHE, driven headless through the real MdxModel and
// MdxModelInstance (patches/mdx-m3-viewer@5.12.0.patch, handlers/mdx/modelinstance.js) on a
// stub GL that counts the textures alive. docs/video-options.md, "The pose cache's budget" and
// "Steady clips".
//
// Two halves, each a bug or a saving found on a 20-minute Test of Balance replay:
//
//   1. THE BOUND. The cache was capped by a count and cleared whole, and after the first clear
//      only the model that triggered one was ever cleared again: 270,773 poses, 2.4 GB and
//      138,669 textures by the end. It is a byte budget with least-recently-used eviction now, and
//      must stay inside it whatever number of models come through, without ever freeing a texture
//      something on screen is wearing.
//   2. STEADY CLIPS (`ow3PoseMs`): a corpse at 15 Hz, a looping aura at 30 — the skeleton steps,
//      the body does not, the last frame is exact, and a new clip is posed in full again.
//
// Run: pnpm test pose-cache
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
const CJS = join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs");
const Parser = require(join(CJS, "parsers", "mdlx", "model")).default;
const MdxModel = require(join(CJS, "viewer", "handlers", "mdx", "model")).default;

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  (${detail})`}`);
}

/** Every GL call is a no-op; textures are counted, and binding a deleted one is recorded. */
function stubGl() {
  const alive = new Set();
  const g = { alive, deleted: 0 };
  g.gl = new Proxy({}, {
    get(_, name) {
      if (name === "createTexture") return () => { const t = {}; alive.add(t); return t; };
      if (name === "deleteTexture") return (t) => { if (alive.delete(t)) g.deleted++; };
      if (/^[A-Z_0-9]+$/.test(String(name))) return 1;
      return () => ({});
    },
  });
  return g;
}

/** A model of `bones` bones, each swinging through its clips: a one-shot and a loop. */
function model(viewer, bones = 12) {
  let mdl = `Version { FormatVersion 800, }\nModel "Test" { NumBones ${bones}, BlendTime 150, }\n` +
    `Sequences 2 { Anim "Decay Flesh" { Interval { 1000, 3010 }, NonLooping, } Anim "Stand" { Interval { 5000, 6000 }, } }\n`;
  for (let i = 0; i < bones; i++) {
    mdl += `Bone "b${i}" { ObjectId ${i}, ${i ? `Parent ${i - 1},` : ""} GeosetId Multiple, GeosetAnimId None,\n` +
      `Translation 4 { Linear, 1000: { 0, 0, 0 }, 3010: { ${10 + i}, 5, 2 }, 5000: { 0, 0, 0 }, 6000: { 0, ${20 + i}, 0 }, } }\n`;
  }
  mdl += `PivotPoints ${bones} { ${"{ 0, 0, 0 },".repeat(bones)} }\n`;
  const parser = new Parser();
  parser.loadMdl(mdl);
  return new MdxModel(parser, { viewer, fetchUrl: "", pathSolver: undefined });
}

const g = stubGl();
const newViewer = () => ({ gl: g.gl, frame: 1, ow3SharePoses: true, load: async () => undefined });
const MB = 1024 * 1024;
const DT = 1 / 60;
const video = (globalThis.__OW3_VIDEO__ = { sharedPoses: true, poseBucket: 1000 / 240, poseLod: null, poseBudget: 1 * MB });

function play(m, seq, loop) {
  const inst = m.addInstance();
  inst.load?.();
  inst.setSequence(seq);
  inst.setSequenceLoopMode(loop);
  return inst;
}
const step = (viewer, insts, dt = DT) => {
  viewer.frame++;
  for (const i of insts) i.updateAnimations(dt);
};

// --- 1. the budget ---------------------------------------------------------------------
{
  const viewer = newViewer();
  const survivor = play(model(viewer), 1, 2); // on screen the whole time
  let worst = 0, wornDead = 0;
  // Sixty waves of a model each, the shape of the map that found the leak.
  for (let wave = 0; wave < 60; wave++) {
    const m = model(viewer);
    const crowd = [play(m, 1, 2), play(m, 0, 0), survivor];
    for (let f = 0; f < 90; f++) {
      step(viewer, crowd);
      worst = Math.max(worst, viewer.ow3Poses?.bytes ?? 0); // (an instance's first frame is its own)
      for (const i of crowd) if (i.ow3SharedTexture && !g.alive.has(i.ow3SharedTexture.texture)) wornDead++;
    }
  }
  const list = viewer.ow3Poses;
  check("the instances share (the path under test is the one running)", survivor.ow3LocalPose === true && survivor.ow3SharedTexture !== null);
  check("poses are evicted once the budget is reached", list.evicted > 1000, `evicted ${list.evicted}`);
  check("the cache never passes its budget", worst <= video.poseBudget, `${worst} bytes`);
  check("nothing on screen ever wears a freed texture", wornDead === 0, `${wornDead} frames`);
  check("an evicted pose's texture is deleted, once", g.deleted > 1000 && g.deleted <= list.evicted, `${g.deleted} of ${list.evicted}`);
  // The list is the truth about the maps: walk it both ways.
  let n = 0, bytes = 0, back = 0;
  for (let p = list.newest; p; p = p.older) { n++; bytes += p.bytes; if (p.cache.get(p.key) !== p || p.dead) n = NaN; }
  for (let p = list.oldest; p; p = p.newer) back++;
  check("the list, the models' maps and the byte count agree", n === list.count && back === n && bytes === list.bytes, `${n}/${back}/${list.count}, ${bytes}/${list.bytes}`);

  // Off camera for longer than the keep window, while others take the whole budget.
  const worn = survivor.ow3LodPose;
  for (let wave = 0; wave < 12; wave++) {
    const c = [play(model(viewer), 1, 2), play(model(viewer), 0, 0)];
    for (let f = 0; f < 90; f++) step(viewer, c);
  }
  check("a pose nobody asks for is evicted", worn.dead === true);
  survivor.ow3PoseMs = 1000; // would go on wearing it…
  survivor.ow3LodAt = survivor.counter;
  step(viewer, [survivor], 0.001);
  check("an instance never goes on wearing an evicted pose", survivor.ow3LodPose !== worn && !survivor.ow3LodPose.dead && g.alive.has(survivor.ow3SharedTexture.texture));

  // A crowd bigger than the budget keeps what it is wearing.
  video.poseBudget = 1;
  step(viewer, [survivor]);
  step(viewer, [survivor]);
  check("a budget smaller than the screen frees nothing on it", g.alive.has(survivor.ow3SharedTexture.texture));
  video.poseBudget = 1 * MB;
}

// --- 2. steady clips ---------------------------------------------------------------------
/** Distinct skeletons drawn over `secs`, and the worst gap from what the full rate draws. */
function drawn(ms, seq, loop, secs, count = 1) {
  const viewer = newViewer();
  const m = model(viewer);
  const insts = Array.from({ length: count }, () => play(m, seq, loop));
  insts.forEach((i, k) => { i.ow3PoseMs = ms; i.frame += k * 37; });
  const seen = new Set();
  let changes = 0, last = null;
  for (let t = 0; t < secs; t += DT) {
    step(viewer, insts);
    for (const i of insts) if (i.ow3LodPose) seen.add(i.ow3LodPose);
    if (insts[0].ow3LodPose !== last) { changes++; last = insts[0].ow3LodPose; }
  }
  return { poses: seen.size, changes, inst: insts[0], viewer };
}
video.poseBudget = 64 * MB;
{
  const full = drawn(0, 1, 2, 3), aura = drawn(1000 / 30, 1, 2, 3), corpse = drawn(1000 / 15, 1, 2, 3);
  check("at full rate a clip is posed every frame", full.changes > 160, `${full.changes} in 3 s`);
  check("a looping effect is posed about 30 times a second", aura.changes >= 70 && aura.changes <= 95, `${aura.changes} in 3 s`);
  check("a corpse about 15", corpse.changes >= 36 && corpse.changes <= 48, `${corpse.changes} in 3 s`);

  const alone = drawn(0, 1, 2, 4, 20), shared = drawn(1000 / 30, 1, 2, 4, 20);
  check("twenty effects at twenty phases share one lap of poses", shared.poses <= 33 && alone.poses > 100, `${shared.poses} against ${alone.poses}`);

  const end = drawn(1000 / 15, 0, 0, 4).inst, endFull = drawn(0, 0, 0, 4).inst;
  check("a clip that has played out holds its exact last pose", end.sequenceEnded && end.ow3LodFrame === endFull.ow3LodFrame, `${end.ow3LodFrame} against ${endFull.ow3LodFrame}`);

  // The body is placed by the instance's matrix, which a skipped refresh must not hold back.
  const { inst, viewer } = corpse;
  step(viewer, [inst]);
  const pose = inst.ow3LodPose;
  inst.setLocation([100, 200, 300]);
  step(viewer, [inst], 0.001);
  check("a body moved between refreshes moves at once", inst.worldMatrix[12] === 100 && inst.ow3LodPose === pose);

  inst.setSequence(0);
  check("the next clip is posed in full again", inst.ow3PoseMs === 0);
}

// --- 3. the app's rates -------------------------------------------------------------------
{
  const src = readFileSync(join(REPO, "src", "render", "videoQuality.ts"), "utf8");
  const rates = /STEADY_POSE_MS = \{ corpse: 1000 \/ (\d+), effect: 1000 \/ (\d+) \}/.exec(src);
  const buckets = /POSE_BUCKET_MS[^{]*\{ high: 1000 \/ (\d+), medium: 1000 \/ (\d+), low: 1000 \/ (\d+) \}/.exec(src);
  check("both steady rates divide every rung's bucket rate", !!rates && !!buckets &&
    rates.slice(1).every((r) => buckets.slice(1).every((b) => b % r === 0)), `${rates} / ${buckets}`);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall pose-cache checks passed");
process.exit(failed ? 1 : 0);
