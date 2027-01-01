// Bodies drawn as a CROWD (the viewer patch's mdx/ow3crowd.js; docs/video-options.md, "Drawing a
// crowd") against the same bodies drawn one by one: the same triangles, with the same skeleton,
// place, colour, texture and blending, in an order that shows the same picture.
//
// The viewer's own Scene, models and shaders run over a GL that keeps state and draws nothing: at
// every draw call it works out what the vertex shader would be handed, per instance, whichever way
// it was handed over (uniforms and a bone texture each, or attributes and one bone texture).
//
// Run: pnpm test crowd
const { join } = require("node:path");
const CJS = join(__dirname, "..", "..", "node_modules", "mdx-m3-viewer", "dist", "cjs");
const Parser = require(join(CJS, "parsers", "mdlx", "model")).default;
const MdxModel = require(join(CJS, "viewer", "handlers", "mdx", "model")).default;
const Scene = require(join(CJS, "viewer", "scene")).default;
const WebGL = require(join(CJS, "viewer", "gl", "gl")).default;
const sdVert = require(join(CJS, "viewer", "handlers", "mdx", "shaders", "sd.vert")).default;
const sdFrag = require(join(CJS, "viewer", "handlers", "mdx", "shaders", "sd.frag")).default;

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}${ok ? "" : `  (${detail})`}`);
}

/** The declarations a shader keeps once its #ifdefs are decided. */
function declared(source, kind) {
  const defined = new Set([...source.matchAll(/^#define (\w+)/gm)].map((m) => m[1]));
  const on = [true], out = [];
  for (const line of source.split("\n")) {
    const m = /^\s*#(ifdef|ifndef|if|elif|else|endif)\b\s*(\w*)/.exec(line);
    if (m) {
      if (m[1] === "endif") on.pop();
      else if (m[1] === "else") on.push(!on.pop());
      else if (m[1] === "ifdef") on.push(defined.has(m[2]));
      else if (m[1] !== "elif") on.push(false);
      continue;
    }
    if (on.includes(false)) continue;
    const d = new RegExp(`^\\s*${kind}\\s+\\w+\\s+(\\w+)`).exec(line);
    if (d && !out.includes(d[1])) out.push(d[1]);
  }
  return out;
}

const C = { ACTIVE_UNIFORMS: 1, ACTIVE_ATTRIBUTES: 2, LINK_STATUS: 3, FLOAT: 5126, TEXTURE0: 100, VERTEX_SHADER: 11, FRAGMENT_SHADER: 12,
  ARRAY_BUFFER: 21, ELEMENT_ARRAY_BUFFER: 22, BLEND: 31, CULL_FACE: 32, DEPTH_TEST: 33, MAX_VERTEX_ATTRIBS: 34, TEXTURE_2D: 41, RGBA: 42,
  UNSIGNED_SHORT: 5123, UNSIGNED_BYTE: 5121 };
function stubGl() {
  let program = null, unit = 0, array = null, elements = null;
  const units = [], attribs = [], on = new Set(), draws = [];
  const attrib = (i) => (attribs[i] ??= { enabled: false, divisor: 0, constant: [0, 0, 0, 1] });
  const u = (name) => program.values[name];
  /** What a_c* attribute `name` reads for instance `n`. */
  const read = (name, n) => {
    const at = attrib(program.attributes.indexOf(name));
    if (!at.enabled) return at.constant;
    if (at.divisor !== 1 || at.type !== C.FLOAT) throw new Error(`${name} is not per instance`);
    const f = (at.offset + n * at.stride) / 4;
    return Array.from(at.buffer.data.subarray(f, f + 4));
  };
  const emit = (instances, offset, count) => {
    for (const name of ["a_position", "a_normal", "a_uv", "a_bones", "a_boneNumber"]) {
      const at = attrib(program.attributes.indexOf(name));
      if (!at.enabled || at.divisor !== 0) throw new Error(`${name} is not an array`);
    }
    const crowd = program.attributes.includes("a_c0");
    const bones = u("u_hasBones") ? units[u("u_boneMap")] : null;
    for (let n = 0; n < instances; n++) {
      const d = { elements: elements.name, offset, count, texture: units[0]?.name ?? "none", filter: u("u_filterMode"), unshaded: u("u_unshaded"),
        fogMask: u("u_terrain") ? units[u("u_fogTexture")]?.name ?? "none" : null,
        state: `${on.has(C.BLEND) ? "blend" : ""} ${on.has(C.CULL_FACE) ? "cull" : ""} ${on.has(C.DEPTH_TEST) ? "test" : ""} ${gl.mask}` };
      let base = 0;
      if (crowd) {
        const [r0, r1, r2] = [read("a_c0", n), read("a_c1", n), read("a_c2", n)], misc = read("a_cMisc", n), uv = read("a_cUv", n);
        d.matrix = [0, 1, 2, 3].flatMap((c) => [r0[c], r1[c], r2[c]]);
        d.color = read("a_cColor", n); d.alpha = misc[1]; d.uv = [...uv, misc[2]];
        base = misc[0];
        if (bones && Math.abs(u("u_boneRow") * bones.height - 1) > 1e-6) throw new Error("u_boneRow");
      } else {
        const g = u("u_geosetColor"), v = u("u_vertexColor");
        d.matrix = [0, 1, 2, 3].flatMap((c) => [0, 1, 2].map((r) => u("u_instance")[c * 4 + r]));
        d.color = [v[0] * g[2], v[1] * g[1], v[2] * g[0], g[3] * u("u_layerAlpha")];
        d.alpha = u("u_instanceAlpha"); d.uv = [...u("u_uvTrans"), ...u("u_uvRot"), u("u_uvScale")];
      }
      d.bones = bones ? [0, 1, 2].flatMap((b) => Array.from({ length: 16 }, (_, k) => {
        const texel = (base + b) * 4 + (k >> 2), row = Math.floor(texel / bones.width);
        return bones.data[(row * bones.width + (texel % bones.width)) * 4 + (k & 3)];
      })) : null;
      draws.push(d);
    }
  };
  const keep = (name, n) => (l, ...v) => { if (l) program.values[l.name] = n === 1 ? v[0] : v.slice(0, n); };
  const keepV = (l, ...v) => { if (l) program.values[l.name] = Array.from(v[v.length - 1]); };
  const gl = {
    ...C, draws, calls: 0, mask: true,
    getExtension: (name) => name === "ANGLE_instanced_arrays" ? {
      vertexAttribDivisorANGLE: (i, d) => void (attrib(i).divisor = d),
      drawElementsInstancedANGLE: (_m, count, _t, offset, n) => { gl.calls++; emit(n, offset, count); },
    } : {},
    getParameter: () => 4096,
    createShader: (type) => ({ type }), shaderSource: (s, source) => void (s.source = source),
    createProgram: () => ({ shaders: [], values: {}, bound: [] }), attachShader: (p, s) => void p.shaders.push(s),
    bindAttribLocation: (p, i, name) => void (p.bound[i] = name),
    linkProgram: (p) => {
      p.uniforms = [...new Set(p.shaders.flatMap((s) => declared(s.source, "uniform")))];
      const all = p.shaders.filter((s) => s.type === C.VERTEX_SHADER).flatMap((s) => declared(s.source, "attribute"));
      p.attributes = [...p.bound, ...all.filter((a) => !p.bound.includes(a))];
    },
    getProgramParameter: (p, what) => what === C.ACTIVE_UNIFORMS ? p.uniforms.length : what === C.ACTIVE_ATTRIBUTES ? p.attributes.length : true,
    getActiveUniform: (p, i) => ({ name: p.uniforms[i], size: 1 }), getUniformLocation: (_p, name) => ({ name }),
    getActiveAttrib: (p, i) => ({ name: p.attributes[i], size: 1 }), getAttribLocation: (p, name) => p.attributes.indexOf(name),
    useProgram: (p) => void (program = p),
    uniform1f: keep("1f", 1), uniform1i: keep("1i", 1), uniform2f: keep("2f", 2), uniform3f: keep("3f", 3), uniform4f: keep("4f", 4),
    uniform2fv: keepV, uniform3fv: keepV, uniform4fv: keepV, uniformMatrix4fv: keepV,
    enableVertexAttribArray: (i) => void (attrib(i).enabled = true), disableVertexAttribArray: (i) => void (attrib(i).enabled = false),
    vertexAttrib4f: (i, ...v) => void (attrib(i).constant = v.map(Math.fround)),
    vertexAttribPointer: (i, size, type, _n, stride, offset) => void Object.assign(attrib(i), { size, type, stride, offset, buffer: array }),
    createBuffer: () => ({ name: `buffer${gl.made = (gl.made ?? 0) + 1}` }),
    bindBuffer: (t, b) => { if (t === C.ARRAY_BUFFER) array = b; else elements = b; },
    bufferData: (t, data) => { if (t === C.ARRAY_BUFFER && data instanceof Float32Array) array.data = data.slice(); },
    createTexture: () => ({}), activeTexture: (t) => void (unit = t - C.TEXTURE0), bindTexture: (_t, t) => void (units[unit] = t),
    texImage2D: (...a) => { if (a[7] === C.FLOAT) Object.assign(units[unit], { width: a[3], height: a[4], data: new Float32Array(a[3] * a[4] * 4) }); },
    texSubImage2D: (_t, _l, _x, _y, w, h, _f, type, data) => { if (type === C.FLOAT) units[unit].data.set(data.subarray(0, w * h * 4)); },
    enable: (c) => void on.add(c), disable: (c) => void on.delete(c), depthMask: (m) => void (gl.mask = m),
    drawElements: (_m, count, _t, offset) => { gl.calls++; emit(1, offset, count); },
  };
  return new Proxy(gl, { get: (t, k) => k in t ? t[k] : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => undefined, has: () => true });
}

// Three geosets: a team-coloured body (a solid layer with the skin blended over it), a cut-out, and
// a glow that blends over nothing of its own.
function mdl(bones, tone) {
  const mesh = (material, bone) => `Geoset { Vertices 3 { { 0, 0, 0 }, { 9, 0, 0 }, { 0, 9, 3 }, } Normals 3 { { 0, 0, 1 }, { 0, 0, 1 }, { 0, 0, 1 }, }
    TVertices 3 { { 0, 0 }, { 1, 0 }, { 0, 1 }, } VertexGroup { 0, 0, 0, } Faces 1 3 { Triangles { { 0, 1, 2 }, } }
    Groups 1 1 { Matrices { ${bone} }, } MaterialID ${material}, SelectionGroup 0, }\n`;
  return `Version { FormatVersion 800, }\nModel "T${tone}" { NumBones ${bones}, BlendTime 150, }\n` +
    `Sequences 2 { Anim "Stand" { Interval { 1000, 2000 }, } Anim "Walk" { Interval { 3000, 4000 }, } }\n` +
    `Textures 3 { Bitmap { Image "skin${tone}.blp", } Bitmap { Image "", ReplaceableId 1, } Bitmap { Image "glow.blp", } }\n` +
    `Materials 3 { Material { Layer { FilterMode None, static TextureID 1, } Layer { FilterMode Blend, static TextureID 0, } }
      Material { Layer { FilterMode Transparent, TwoSided, static TextureID 0, } } Material { Layer { FilterMode Additive, Unshaded, static TextureID 2, } } }\n` +
    mesh(0, 0) + mesh(1, 1) + mesh(2, 2) +
    `GeosetAnim { static Alpha 1, GeosetId 1, static Color { 0.2, 0.5, 0.9 }, }\n` +
    Array.from({ length: bones }, (_, i) => `Bone "b${i}" { ObjectId ${i}, ${i ? `Parent ${i - 1},` : ""} GeosetId Multiple, GeosetAnimId None,
      Translation 4 { Linear, 1000: { 0, 0, 0 }, 2000: { ${4 + i}, ${tone}, 2 }, 3000: { 0, 0, 0 }, 4000: { 0, ${7 + i}, 0 }, } }\n`).join("") +
    `PivotPoints ${bones} { ${"{ 0, 0, 0 },".repeat(bones)} }\n`;
}

globalThis.__OW3_VIDEO__ = { sharedPoses: true, poseBucket: 1000 / 240, poseLod: null, modelLod: null };
const gl = stubGl();
const webgl = Object.create(WebGL.prototype);
Object.assign(webgl, { gl, currentShader: null, extensions: {}, emptyTexture: { name: "empty" } });
const tex = (name) => ({ texture: { name, webglResource: { name } }, wrapS: 0, wrapT: 0 });
const viewer = { gl, webgl, frame: 1, ow3SharePoses: true, debugRenderMode: 0, load: async () => undefined, sharedCache: new Map([["mdx", {
  teamColors: Array.from({ length: 12 }, (_, i) => tex(`team${i}`)), teamGlows: [], sdShader: webgl.createShader(sdVert, sdFrag),
}]]) };
const scene = Object.create(Scene.prototype);
Object.assign(scene, { viewer, instances: [], grid: { moved() {} }, lightPosition: new Float32Array(3), camera: { viewProjectionMatrix: new Float32Array(16) } });
const models = [3, 90].map((bones, i) => {
  const parser = new Parser();
  parser.loadMdl(mdl(bones, i));
  const m = new MdxModel(parser, { viewer, fetchUrl: "", pathSolver: undefined });
  m.textures.forEach((t, k) => { if (!t.replaceableId) t.texture = tex(`m${i}t${k}`).texture; });
  return m;
});
for (let i = 0; i < 40; i++) {
  const inst = models[i % 2].addInstance();
  inst.load?.();
  inst.scene = scene;
  inst.setSequence(i % 2);
  inst.setSequenceLoopMode(2);
  inst.setLocation([i * 10, i * 3, 1]);
  inst.setRotation([0, 0, Math.sin(i), Math.cos(i)]);
  inst.setTeamColor?.(i % 5);
  inst.setVertexColor([1, 0.5 + i / 100, 0.8, i === 7 || i === 12 ? 0.4 : 1]);
  if (i === 9) inst.textureOverrides.set(0, { name: "own", webglResource: { name: "own" } });
  scene.instances.push(inst);
}
// Two of a kind at every moment of their clip, so that some of the skeletons are worn twice.
scene.instances.forEach((inst, i) => { for (let k = 0; k <= i >> 2; k++) { viewer.frame++; inst.updateAnimations(0.013); } });

/** One frame drawn, with a mark between the two passes, where the game lays rings and water. */
function draw(crowd) {
  viewer.ow3Crowd = crowd;
  viewer.frame++;
  if (!crowd) for (const i of scene.instances) { i.ow3BonesDirty = true; i.updateBoneTexture(); }
  gl.draws.length = 0;
  gl.calls = 0;
  scene.renderOpaque();
  const opaque = gl.draws.length;
  scene.renderTranslucent();
  return { opaque: gl.draws.slice(0, opaque), rest: gl.draws.slice(opaque), calls: gl.calls };
}
const text = (d) => JSON.stringify(d, (_k, v) => typeof v === "number" ? Math.round(v * 1e4) / 1e4 + 0 : v);
const alone = draw(false), crowd = draw(true), again = draw(true), back = draw(false);

const set = (list) => list.map(text).sort().join("\n");
check("there is something to compare", alone.opaque.length === 38 * 2 && alone.rest.length === 38 * 2 + 2 * 4, `${alone.opaque.length} + ${alone.rest.length}`);
check("the opaque pass draws the same parts, the same way", set(alone.opaque) === set(crowd.opaque));
check("so does the translucent pass", set(alone.rest) === set(crowd.rest));
const skins = crowd.rest.filter((d) => d.filter === 2 && d.alpha === 1).length;
check("skins come first, then everything else in the order it had", skins === 38 && crowd.rest.slice(0, skins).every((d) => d.filter === 2) &&
  crowd.rest.slice(skins).map(text).join() === alone.rest.filter((d) => !(d.filter === 2 && d.alpha === 1)).map(text).join());
check("in far fewer draws", crowd.calls < alone.calls / 2, `${crowd.calls} for ${alone.calls}`);
check("a second frame is the first again", set(again.opaque) === set(crowd.opaque) && set(again.rest) === set(crowd.rest));
check("and the bodies can go back to drawing themselves", set(back.opaque) === set(alone.opaque) && set(back.rest) === set(alone.rest));

// A piece of the TERRAIN (a cave, a ruined floor: `ow3Terrain`) is dimmed by the map's fog mask, and
// its clip comes off the card in the same draw. Both textures sat on unit 13 once, the clips bound
// last, so (2)MeltingValley's floors were lit by animation matrices: black squares and moving stripes.
const War3MapViewerMap = require(join(CJS, "viewer", "handlers", "w3x", "map")).default;
const ground = Object.create(War3MapViewerMap.prototype);
Object.assign(ground, { viewer, fogTexture: { name: "the fog mask" }, fogParams: new Float32Array(4) });
const DataTexture = require(join(CJS, "viewer", "gl", "datatexture")).default;
const card = new DataTexture(gl, 4, 64, 1);
card.texture.name = "the clips";
viewer.ow3Clips = { texture: card, rows: 1 };
for (const m of models) m.ow3Terrain = ground;
for (const on of [true, false]) {
  const { opaque, rest } = draw(on), seen = new Set([...opaque, ...rest].map((d) => d.fogMask));
  check(`a piece of the terrain reads the fog mask, drawn ${on ? "as a crowd" : "alone"}`, seen.size === 1 && seen.has("the fog mask"), [...seen].join());
}

// …and it is GROUND: the host draws it whole, blended layers too, before the water and the shadows
// that lie on it (Scene.ow3RenderTerrain), and neither of the scene's own passes draws it again.
for (const on of [true, false]) {
  models[1].ow3Terrain = null;
  const whole = draw(on), all = whole.opaque.length + whole.rest.length;
  viewer.frame++;
  const passes = ["ow3RenderTerrain", "renderOpaque", "renderTranslucent"].map((pass) => { gl.draws.length = 0; scene[pass](); return gl.draws.map((d) => d.fogMask); });
  const solid = passes[1].filter((m) => m).length, skins = passes[0].filter((m) => m).length;
  check(`the terrain's pieces are drawn with the ground, ${on ? "as a crowd" : "alone"}`, skins > 0 && solid === 0 && passes[0].every((m) => m), `${skins} then ${solid}`);
  check("and everything is drawn once", passes.flat().length === all, `${passes.flat().length} of ${all}`);
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall crowd checks passed");
process.exit(failed ? 1 : 0);
