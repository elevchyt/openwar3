// A model's SPAWN events (`SPNx<id>`, Splats\SpawnData.slk) on the viewer patch's real Scene, with
// a model that spawns ITSELF, as the install's ImpaleTargetDust.mdx does (`SPNxCLID` 966 ms into
// its clip, and CLID is ImpaleTargetDust). patches/mdx-m3-viewer@5.12.0.patch,
// handlers/mdx/eventobjectspnemitter.js.
//
// Each copy used to make the next, for ever; and on a frame longer than those 966 ms, all of them
// inside that one frame, because a new instance joins the very cell the scene is walking. The page
// ran out of memory and the window went black (Kobold Kingdom 2.0). So the counter below THROWS
// past a few copies: a regression has to fail here, not hang.
//
// Run: pnpm test spawn-event
const { join } = require("node:path");
const CJS = join(__dirname, "..", "..", "node_modules", "mdx-m3-viewer", "dist", "cjs");
const Parser = require(join(CJS, "parsers", "mdlx", "model")).default;
const MdxModel = require(join(CJS, "viewer", "handlers", "mdx", "model")).default;
const Scene = require(join(CJS, "viewer", "scene")).default;

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  (${detail})`}`);
}

const gl = new Proxy({}, { get: (_, n) => (/^[A-Z_0-9]+$/.test(String(n)) ? 1 : () => ({})) });

/** A scene holding one instance of a self-spawning model, in view or off camera. */
function world(inView) {
  const viewer = { gl, canvas: { width: 100, height: 100 }, frame: 1, load: async () => undefined, promise: () => () => {}, loadGeneric: async () => undefined };
  const parser = new Parser();
  parser.loadMdl(
    'Version { FormatVersion 800, }\nModel "Dust" { NumBones 1, NumEvents 1, BlendTime 150, }\n' +
    'Sequences 1 { Anim "Birth" { Interval { 1000, 4000 }, NonLooping, } }\n' +
    'Bone "b" { ObjectId 0, GeosetId Multiple, GeosetAnimId None, }\n' +
    'PivotPoints 2 { { 0, 0, 0 }, { 0, 0, 0 }, }\n' +
    'EventObject "SPNxCLID" { ObjectId 1, EventTrack 1 { 1966, } }\n',
  );
  const model = new MdxModel(parser, { viewer, fetchUrl: "", pathSolver: undefined });
  const event = model.eventObjects[0];
  event.internalModel = model; // what SpawnData.slk answers for CLID
  event.ok = true;
  const made = [];
  const addInstance = model.addInstance.bind(model);
  model.addInstance = () => {
    if (made.length > 8) throw new Error("spawning without end");
    const i = addInstance();
    made.push(i);
    return i;
  };
  const scene = new Scene(viewer);
  scene.grid.cells.forEach((c) => { c.isVisible = () => inView; });
  const root = addInstance();
  root.setScene(scene);
  root.setSequence(0);
  root.setSequenceLoopMode(1); // never loops: one event
  const inScene = () => new Set(scene.grid.cells.flatMap((c) => [...c.instances])).size;
  const step = (dt) => { viewer.frame++; scene.update(dt); };
  return { scene, root, made, step, inScene };
}

for (const inView of [false, true]) {
  const where = inView ? "in view" : "off camera";
  for (const dt of [1 / 60, 0.3, 1.25]) {
    const w = world(inView);
    let error = "";
    try {
      for (let t = 0; t < 12; t += dt) w.step(dt);
    } catch (e) {
      error = e.message;
    }
    check(`${where}, ${Math.round(dt * 1000)} ms frames: the event spawns its model once`, !error && w.made.length === 1, error || `${w.made.length} made`);
    check(`${where}, ${Math.round(dt * 1000)} ms frames: and the finished copy leaves the scene`, !error && w.inScene() === 1, `${w.inScene()} in the scene`);
  }
}

// Played again, the same copy comes back rather than a second one being made.
{
  const w = world(false);
  for (let round = 0; round < 3; round++) {
    w.root.setSequence(0);
    let seen = 0;
    for (let f = 0; f < 60; f++) { w.step(0.1); if (w.inScene() === 2) seen++; }
    check(`round ${round + 1}: the copy is in the scene for its clip`, seen > 25 && seen < 35, `${seen} frames`);
  }
  check("three rounds are served by one copy", w.made.length === 1, `${w.made.length} made`);
}

// The copy finishes AFTER the frame's draw list is made (the emitted objects are updated last), so
// on that one frame the list still holds an instance that has just left the scene. Drawn, it read
// `scene.camera` off null, and the match's frame loop died with it: every death whose blood ran
// out on screen could freeze 0.4.73 for good. Drawn here as the game does, in both of the
// renderer's opaque paths (`ow3Instancing` is the phone's).
for (const instancing of [false, true]) {
  const w = world(true);
  w.scene.ow3Instancing = instancing;
  const drawn = [];
  const watch = (i) => {
    i.isVisible = () => true; // the stand-in camera sees nothing by itself
    i.renderOpaque = i.renderTranslucent = () => drawn.push(i);
    if (instancing) i.ow3BatchKey = () => (drawn.push(i), null);
  };
  watch(w.root);
  let detached = 0, copyDrawn = 0, finishes = 0, was = false;
  for (let f = 0; f < 60; f++) {
    w.step(0.1);
    w.made.forEach(watch);
    drawn.length = 0;
    w.scene.renderOpaque();
    w.scene.renderTranslucent();
    detached += drawn.filter((i) => i.scene !== w.scene).length;
    const here = drawn.some((i) => i !== w.root);
    if (here) copyDrawn++;
    if (was && !here) finishes++;
    was = here;
  }
  const how = instancing ? "instanced" : "one by one";
  check(`${how}: the copy is drawn while it plays`, copyDrawn > 20 && finishes === 1, `${copyDrawn} frames, ${finishes} finishes`);
  check(`${how}: and never once it has left the scene`, detached === 0, `${detached} draws of a detached instance`);
  check(`${how}: the model that spawned it is still drawn`, drawn.includes(w.root));
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
