// Footprints and blood are drawn with everybody's (the viewer patch's Scene.ow3DrawSplats): one
// draw per ROW of SplatData whoever left the print, every live print in it with its own corners and
// age, before the instances draw, and never a second time in the instance's own turn.
//
// The viewer's own Scene, EmitterGroup and buffer, over a GL that only records.
//
// Run: pnpm test splats
const { join } = require("node:path");
const VIEWER = join(__dirname, "..", "..", "node_modules", "mdx-m3-viewer", "dist", "cjs", "viewer");
const Scene = require(join(VIEWER, "scene")).default;
const EmitterGroup = require(join(VIEWER, "handlers", "mdx", "emittergroup")).default;
const G = require(join(VIEWER, "handlers", "mdx", "geometryemitterfuncs"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  (${detail})`}`);
}

const draws = [];
let uploaded = null, texture = null;
const gl = new Proxy({}, { get: (_, k) => {
  if (k === "bufferSubData") return (_t, _o, bytes) => { uploaded = new Float32Array(bytes.slice().buffer); };
  return /^[A-Z]/.test(String(k)) ? String(k) : () => {};
} });
const bytes = new ArrayBuffer(1 << 20);
const buffer = { floatView: new Float32Array(bytes), byteView: new Uint8Array(bytes), reserve() {}, bindAndUpdate(size) { gl.bufferSubData(0, 0, this.byteView.subarray(0, size)); } };
const ext = { vertexAttribDivisorANGLE() {}, drawArraysInstancedANGLE(_m, _f, _c, n) { draws.push({ n, texture, floats: uploaded.slice(0, (n * G.BYTES_PER_OBJECT) / 4) }); } };
const attribs = new Proxy({}, { get: () => 0 });
const shader = { attribs, uniforms: new Proxy({}, { get: (_, k) => k }), use() { webgl.currentShader = shader; } };
const webgl = { extensions: { ANGLE_instanced_arrays: ext }, currentShader: null, useShader() {}, bindTextureAndWrap(t) { texture = t; }, bindTexture(t) { texture = t; } };
const viewer = { gl, webgl, buffer, sharedCache: new Map([["mdx", { particlesShader: shader, rectBuffer: {} }]]) };
const scene = Object.assign(Object.create(Scene.prototype), { viewer, instances: [], camera: { viewProjectionMatrix: new Float32Array(16) } });

let print = 0;
/** A model with one emitter per SplatData id, each with `alive` prints of its own. */
function body(ids, alive) {
  const model = { viewer, translucentGroups: [], opaqueGroups: [] };
  const instance = { model, scene, ow3Fade: 1, textureOverrides: new Map(), nodes: [], eventObjectEmitters: [] };
  const group = new EmitterGroup(model);
  ids.forEach((id, index) => {
    const f = (n) => new Float32Array(n);
    const emitterObject = { id, index, model, geometryEmitterType: G.EMITTER_SPLAT, internalTexture: { texture: { name: id }, wrapS: 0, wrapT: 0 }, lifeSpan: 7, columns: 1, rows: 1, blendSrc: 1, blendDst: 2,
      intervalTimes: f(3), intervals: [f(3), f(3)], colors: [f(4), f(4), f(4)] };
    // One spare past the live ones: the pool keeps its dead, and they are not to be drawn.
    const objects = Array.from({ length: alive + 1 }, () => ({ vertices: Float32Array.from({ length: 12 }, (_, i) => ++print * 100 + i), health: print / 8 }));
    const emitter = { instance, emitterObject, alive, objects };
    instance.nodes[index] = { object: emitter };
    instance.eventObjectEmitters.push(emitter);
    group.objects.push(index);
  });
  instance.renderTranslucent = () => { draws.push({ body: instance }); group.render(instance); };
  return instance;
}
scene.ow3DropDetached = () => {};
scene.instances = [body(["FKR0", "FKL0", "FKR0"], 5), body(["FKL0", "HBL0"], 3), body(["FKR0"], 0), body(["FKR0"], 2)];
scene.renderTranslucent();

const firstBody = draws.findIndex((d) => d.body);
const splats = draws.filter((d) => d.n);
check("one draw for each row of the table, in the rows' order", splats.map((d) => d.texture.name).join() === "FKL0,FKR0,HBL0", splats.map((d) => d.texture?.name).join());
check("all of them before the first body draws", draws.slice(0, firstBody).length === 3 && draws.slice(firstBody).every((d) => d.body), JSON.stringify(draws.map((d) => d.n ?? "body")));
const stride = G.BYTES_PER_OBJECT / 4;
for (const d of splats) {
  const want = scene.instances.flatMap((i) => i.eventObjectEmitters).filter((e) => e.emitterObject.id === d.texture.name).flatMap((e) => e.objects.slice(0, e.alive));
  const key = (v, h) => `${Array.from(v).join()}|${h}`;
  const got = Array.from({ length: d.n }, (_, n) => key(d.floats.slice(n * stride + G.FLOAT_OFFSET_P0, n * stride + G.FLOAT_OFFSET_P0 + 12), d.floats[n * stride + G.FLOAT_OFFSET_HEALTH]));
  check(`${d.texture.name}: ${d.n} prints, each live one once with its corners and its age`, got.sort().join() === want.map((o) => key(o.vertices, o.health)).sort().join());
}

// A prop faded out of a unit's way draws all of itself later, prints included, and is not taken here.
draws.length = 0;
scene.ow3FadedProps = [];
scene.instances[0].ow3Fade = 0.5;
scene.ow3DrawSplats();
check("a faded prop keeps its own for later", draws.reduce((n, d) => n + d.n, 0) === 3 + 3 + 2, JSON.stringify(draws.map((d) => d.n)));
// The switch that turns batching off puts each print back in its instance's turn.
draws.length = 0;
scene.instances[0].ow3Fade = 1;
viewer.ow3EmitterBatch = false;
scene.renderTranslucent();
check("switched off, each emitter draws itself", draws.filter((d) => d.n).length === 6 && !!draws[0].body, JSON.stringify(draws.map((d) => d.n ?? "body")));

console.log(failed ? `\n${failed} check(s) failed` : "\nsplats: all checks passed");
process.exit(failed ? 1 : 0);
