// Headless check of the viewer patch's tolerant collision-shape reader (parsers/mdlx/
// collisionshape.js + model.js `loadDynamicObjects` in patches/mdx-m3-viewer@5.12.0.patch).
//
// "TROLL CAMPAIGN v2.02" ships two models (`GlowFog.mdx`, `Ashenvale Water.mdx`) whose CLID
// chunk ends on a "Plane_Col" shape typed Cylinder with 8 bytes left where 28 belong. The stock
// reader threw "premature end" and the whole model was lost — seven of the campaign's doodad
// types never drew. The shape must survive as a NODE (every node index after it counts on it),
// read as a Plane (which the click ray skips, render/modelCollision.ts), and a WHOLE shape before
// it must read exactly as it did. Built from bytes so CI needs no campaign.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const Model = require(join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "parsers", "mdlx", "model")).default;

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

class W {
  constructor() { this.b = []; }
  u32(v) { const a = Buffer.alloc(4); a.writeUInt32LE(v >>> 0); this.b.push(a); return this; }
  i32(v) { const a = Buffer.alloc(4); a.writeInt32LE(v); this.b.push(a); return this; }
  f32(v) { const a = Buffer.alloc(4); a.writeFloatLE(v); this.b.push(a); return this; }
  tag(s) { this.b.push(Buffer.from(s, "latin1")); return this; }
  str(s, n) { const a = Buffer.alloc(n); a.write(s, "latin1"); this.b.push(a); return this; }
  bytes(buf) { this.b.push(buf); return this; }
  done() { return Buffer.concat(this.b); }
}
/** The 96-byte generic-object header with no animation tracks. */
const header = (name, id, parent) => new W().u32(96).str(name, 80).i32(id).i32(parent).u32(0x2000).done();

function model(clidBody, { declared } = {}) {
  return new Uint8Array(new W()
    .tag("MDLX")
    .tag("VERS").u32(4).u32(800)
    .tag("CLID").u32(declared ?? clidBody.length).bytes(clidBody)
    .done());
}

// A whole Sphere (centre + radius) — what every stock model's shapes look like.
const sphere = new W().bytes(header("Head", 0, -1)).u32(2).f32(1).f32(2).f32(3).f32(40).done();
// The campaign's shape: a Cylinder with only two floats left in the chunk.
const cutCylinder = new W().bytes(header("Plane_Col", 1, 0)).u32(3).f32(100).f32(100).done();

{
  const m = new Model();
  let threw = null;
  try { m.load(model(Buffer.concat([sphere, cutCylinder]))); } catch (e) { threw = String(e); }
  check("a CLID chunk ending on a cut-short shape no longer throws", threw, null);
  check("both shapes are kept as nodes", m.collisionShapes.map((c) => c.name), ["Head", "Plane_Col"]);
  check("the whole shape before it reads exactly", [m.collisionShapes[0].type, [...m.collisionShapes[0].vertices[0]], m.collisionShapes[0].boundsRadius], [2, [1, 2, 3], 40]);
  check("the cut-short one becomes an unclickable Plane", [m.collisionShapes[1].type, m.collisionShapes[1].ow3Truncated], [1, true]);
}
{
  // A whole Cylinder still reads as a Cylinder: the tolerance changes nothing that fits.
  const whole = new W().bytes(header("Body", 0, -1)).u32(3).f32(0).f32(0).f32(0).f32(0).f32(0).f32(90).f32(25).done();
  const m = new Model();
  m.load(model(whole));
  check("a whole Cylinder is untouched", [m.collisionShapes[0].type, [...m.collisionShapes[0].vertices[1]], m.collisionShapes[0].boundsRadius, m.collisionShapes[0].ow3Truncated], [3, [0, 0, 90], 25, undefined]);
}

console.log(failed ? `\nmdx clid: ${failed} check(s) FAILED` : "\nmdx clid: all checks passed");
process.exit(failed ? 1 : 0);
