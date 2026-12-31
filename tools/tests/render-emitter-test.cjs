// The viewer patch's particle emitters, after a frame that took half a minute.
//
// A hidden window hands the scene one enormous `dt` when it comes back. The viewer emitted
// `rate × dt` particles for it — nearly all dead on arrival — and then, since an emitter's pool
// never shrinks and the upload walked the WHOLE pool, paid for every one of them on every frame
// the emitter was drawn for the rest of the match: Test of Balance v1.30 (100 glows on one spot)
// went from 220 fps to 47 after one 30 s stall, 206 590 pooled for 3 700 alive.
//
// Run: node tools/tests/render-emitter-test.cjs
const { join } = require("node:path");
const { readFileSync } = require("node:fs");
const MDX = join(__dirname, "..", "..", "node_modules", "mdx-m3-viewer", "dist", "cjs", "viewer", "handlers", "mdx");
const ParticleEmitter2 = require(join(MDX, "particleemitter2.js")).default;

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`}`);
}

// BarkSkinTarget.mdx's own numbers: 33 a second, twice over, half a second each.
const emitterObject = { index: 0, lifeSpan: 0.5, squirt: false, getEmissionRate: (out) => { out[0] = 66; return -1; } };
const emitter = () => new ParticleEmitter2({ nodes: [{}], allowParticleSpawn: true, sequence: 0, frame: 0, counter: 0 }, emitterObject);

const one = emitter();
one.updateEmission(1 / 60);
check("an ordinary frame emits rate × dt", Math.round(one.currentEmission * 100) / 100, 1.1);
const stalled = emitter();
stalled.updateEmission(30);
check("a 30 s frame emits one lifetime's worth, not thirty seconds'", stalled.currentEmission, 33);

// bindParticleEmitter2Buffer is not exported, so the rule is pinned where it is written.
const src = readFileSync(join(MDX, "geometryemitterfuncs.js"), "utf8");
check("no upload walks an emitter's whole pool", /for \(const object of objects\)/.test(src), false);

// The rate the real client emits at (docs/lighting.md), and a glow drawn over its model's own smoke.
const { Batch } = require(join(MDX, "batch.js"));
const { default: Emitter2Object } = require(join(MDX, "particleemitter2object.js"));
const { default: setupGroups } = require(join(MDX, "setupgroups.js"));
const { OW3_PARTICLE2_RATE } = require(join(MDX, "geometryemitterfuncs.js"));
check("a steady emitter runs at 0.9 of the rate in its file", OW3_PARTICLE2_RATE, 0.9);
const groups = (layers, emitters) => {
  const make = (Class, index, fields) => Object.assign(Object.create(Class.prototype), { index, ...fields });
  const model = {
    batches: layers.map(([filterMode, priorityPlane], i) => make(Batch, i, { skinningType: 0, isHd: false, layer: { filterMode, priorityPlane } })),
    eventObjects: [], ribbonEmitters: [], opaqueGroups: [], translucentGroups: [],
    particleEmitters2: emitters.map(([filterMode, priorityPlane], i) => make(Emitter2Object, i, { filterMode, priorityPlane, geometryEmitterType: 0 })),
  };
  setupGroups(model);
  return model.translucentGroups.map((g) => (g.skinningType === undefined ? "e" : "b") + g.objects.join(""));
};
check("a glow draws after its model's smoke, a blended skin before it", groups([[3, 0], [2, 0]], [[0, 0]]), ["b1", "e0", "b0"]);
check("sparks alone leave the layers in one group", groups([[3, 0], [2, 0]], [[1, 0]]), ["b10", "e0"]);
check("a priority plane still comes first", groups([[3, -1], [2, 0]], [[0, 0]]), ["b01", "e0"]);

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
