// A prop the occlusion fade has made see-through (src/render/occlusion.ts) is one pane: its solid
// body is laid into the depth buffer before any of it is blended, and it is drawn after the rest
// of the world. Drawn in its turn with no depth, everything inside it came through — the fountain
// under Founders of the North's obelisk showed the square water planes authored inside its stone.
//
// Drives the viewer patch's own Scene / ModelInstance methods over a recording GL.
const Scene = require("mdx-m3-viewer/dist/cjs/viewer/scene.js").default;
const Instance = require("mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/modelinstance.js").default;

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok ? "" : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
}

const log = [];
let colour = true;
const gl = { colorMask: (r) => void (colour = r) };
const scene = Object.create(Scene.prototype);
Object.assign(scene, { viewer: {}, instances: [] });

function instance(name, fade) {
  const group = (kind) => ({ render: (i) => log.push(`${name} ${kind} ${colour ? "colour" : "depth"} ${i.ow3Fade}`) });
  const it = Object.create(Instance.prototype);
  Object.assign(it, {
    scene, ow3Fade: fade, vertexColor: [1, 1, 1, 1],
    model: { viewer: { gl }, opaqueGroups: [group("stone")], translucentGroups: [group("water")] },
  });
  return it;
}

const fountain = instance("fountain", 0.5);
const lamp = instance("lamp", 1);
scene.instances = [lamp, fountain]; // front to back; translucent things draw from the back

scene.ow3FadedProps = [];
scene.renderTranslucent();
check("a faded prop waits, a solid one draws in its turn", log, ["lamp water colour 1"]);
log.length = 0;
scene.ow3RenderFadedProps();
check("its body goes into the depth first, solid, then it is blended", log,
  ["fountain stone depth 1", "fountain stone colour 0.5", "fountain water colour 0.5"]);
check("the fade is put back", fountain.ow3Fade, 0.5);
log.length = 0;
scene.ow3RenderFadedProps();
check("it is drawn once a frame", log, []);

scene.ow3FadedProps = undefined;
scene.renderTranslucent();
check("a scene without the list draws it in its turn", log,
  ["fountain stone colour 0.5", "fountain water colour 0.5", "lamp water colour 1"]);

console.log(failed ? `\n${failed} FAILED` : "\nall faded-prop checks passed");
process.exit(failed ? 1 : 0);
