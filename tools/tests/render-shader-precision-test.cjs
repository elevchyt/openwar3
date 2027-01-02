// Every texture a VERTEX shader reads says `highp`. GLSL ES gives a sampler with no precision LOWP,
// and a driver that honours the hint (NVIDIA's through Vulkan, a phone's) rounds what is read to
// 16 bits: a bone 300 units from its model's origin moved in steps of 0.25, and the Warden and the
// Tree of Life jittered on the spot. Desktop OpenGL ignores it, so no picture taken there shows it.
const { readFileSync, readdirSync } = require("node:fs");
const { join, resolve } = require("node:path");

const HANDLERS = resolve(__dirname, "../../node_modules/mdx-m3-viewer/dist/cjs/viewer/handlers");
let failed = 0;
const check = (name, pass, more = "") => { console.log(`  ${pass ? "ok  " : "FAIL"}  ${name}${pass ? "" : more}`); if (!pass) failed++; };

// bonetexture is the vertex shaders' own include: it has no `.vert` in its name.
const files = readdirSync(HANDLERS, { recursive: true }).map(String).filter((f) => /\.vert\.js$|bonetexture\.glsl\.js$/.test(f));
let samplers = 0;
for (const f of files) {
  for (const line of readFileSync(join(HANDLERS, f), "utf8").split("\n").filter((l) => /^\s*uniform\b.*\bsampler/.test(l))) {
    samplers++;
    check(`${f}: ${line.trim()}`, /\bhighp\b/.test(line), " has no precision, which is lowp");
  }
}
check("the skeletons, the clips and the three height maps were found", samplers >= 7, `: only ${samplers} samplers`);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
