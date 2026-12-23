// Options → Video → Model Detail's simplified levels (src/render/modelLod.ts) may not TEAR an
// animated model.
//
// The simplifier measures its error in the bind pose, and a unit is drawn animated. An edge whose
// ends hang off two different bones is short in the bind pose and any length once the bones part,
// so collapsing one is a tear that the error bound never priced. That is what hollowed out a custom
// campaign's Khadgar (Warcraft: the Beginning) and made his feet come and go as he walked. So
// every vertex on a BINDING SEAM (a triangle that reaches two matrix groups) is locked.
//
// The invariant that follows, and that this pins on real models out of the install: in every
// level, a triangle that spans two bindings has ALL its corners on the seam. A collapse that pulls
// a vertex across a seam produces a triangle that breaks it. The control half runs the same
// models with the bindings withheld (the old behaviour) and requires the invariant to FAIL
// somewhere, so the test cannot pass by testing nothing.
//
// The size handed over is the model's body without its Unselectable geosets (the hero team glow
// planes), which is how the viewer patch's setupgeosets.js measures it.
//
// Run: pnpm sim:test (needs the install: data: true)
const { join, resolve } = require("node:path");
const { writeFileSync } = require("node:fs");
const REPO = resolve(__dirname, "..", "..");
writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { openInstall } = require("../install.cjs");
const Parser = require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default;
const { installModelLod } = require(join(REPO, ".sim-build", "src", "render", "modelLod.js"));
const { videoBridge } = require(join(REPO, ".sim-build", "src", "render", "videoQuality.js"));

let failed = 0;
function check(what, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${!ok && detail ? `\n        ${detail}` : ""}`);
}

// Heroes (every one stands on a team glow plane) and the ordinary units with the most bones.
const MODELS = [
  "units\\human\\HeroArchMage\\HeroArchMage.mdx",
  "units\\human\\HeroPaladin\\HeroPaladin.mdx",
  "units\\human\\Jaina\\Jaina.mdx",
  "units\\undead\\HeroDeathKnight\\HeroDeathKnight.mdx",
  "units\\nightelf\\HeroDemonHunter\\HeroDemonHunter.mdx",
  "units\\human\\Footman\\Footman.mdx",
  "units\\orc\\Grunt\\Grunt.mdx",
  "units\\human\\Knight\\Knight.mdx",
];

/** Bind-pose diagonal of the geosets that pass `keep`. */
function diagonal(geosets, keep) {
  const a = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const g of geosets) {
    if (!keep(g)) continue;
    const v = g.vertices;
    for (let j = 0; j < v.length; j += 3) {
      for (let k = 0; k < 3; k++) {
        a[k] = Math.min(a[k], v[j + k]);
        a[k + 3] = Math.max(a[k + 3], v[j + k]);
      }
    }
  }
  return Math.hypot(a[3] - a[0], a[4] - a[1], a[5] - a[2]);
}

/** Total surface area of the triangles `faces` draws out of `v`. */
function area(faces, v) {
  let a = 0;
  for (let t = 0; t < faces.length; t += 3) {
    const i = faces[t] * 3, j = faces[t + 1] * 3, k = faces[t + 2] * 3;
    const ux = v[j] - v[i], uy = v[j + 1] - v[i + 1], uz = v[j + 2] - v[i + 2];
    const wx = v[k] - v[i], wy = v[k + 1] - v[i + 1], wz = v[k + 2] - v[i + 2];
    a += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
  }
  return a;
}

/** Vertices with a triangle that reaches another matrix group, computed here independently. */
function seamVertices(g) {
  const seam = new Uint8Array(g.vertices.length / 3);
  const f = g.faces, vg = g.vertexGroups;
  for (let t = 0; t < f.length; t += 3) {
    if (vg[f[t]] !== vg[f[t + 1]] || vg[f[t + 1]] !== vg[f[t + 2]]) seam[f[t]] = seam[f[t + 1]] = seam[f[t + 2]] = 1;
  }
  return seam;
}

/** Triangles of `level` that span two bindings with a corner OFF the seam: each one is a tear. */
function tears(level, g, seam) {
  let n = 0;
  const vg = g.vertexGroups;
  for (let t = 0; t < level.length; t += 3) {
    const a = level[t], b = level[t + 1], c = level[t + 2];
    const mixed = vg[a] !== vg[b] || vg[b] !== vg[c];
    if (mixed && !(seam[a] && seam[b] && seam[c])) n++;
  }
  return n;
}

main().catch((e) => { console.error(e); process.exit(1); });

async function main() {
  await installModelLod();
  const build = videoBridge().lodBuild;
  check("the simplifier is installed", typeof build === "function");
  if (!build) process.exit(1);
  const install = await openInstall(join(REPO, "Warcraft III"));
  let controlTears = 0;
  for (const path of MODELS) {
    const bytes = install.vfs.rawBytes(path);
    if (!bytes) { check(`${path} is in the install`, false); continue; }
    const m = new Parser();
    m.load(new Uint8Array(bytes));
    const geosets = m.geosets.filter((g) => (g.lod === 0 || g.lod === -1) && g.faceTypeGroups[0] === 4);
    const body = diagonal(geosets, (g) => !(g.selectionFlags & 4));
    const all = diagonal(geosets, () => true);
    let levelsMade = 0, torn = 0;
    for (const g of geosets) {
      const seam = seamVertices(g);
      const levels = build(g.faces, g.vertices, body, g.vertexGroups, g.skin);
      if (levels) {
        levelsMade++;
        for (const level of levels) torn += tears(level, g, seam);
      }
      // The old behaviour, as the control: no bindings handed over, the size boxed with the glow.
      const old = build(g.faces, g.vertices, all);
      if (old) for (const level of old) controlTears += tears(level, g, seam);
    }
    const name = path.split("\\").pop();
    check(`${name}: some geoset is still simplified (${levelsMade})`, levelsMade > 0);
    check(`${name}: no simplified triangle crosses a binding seam`, torn === 0, `${torn} torn triangles`);
  }
  check("control: without the bindings the same models DO tear", controlTears > 0, `${controlTears} torn triangles`);

  // Two ways a level can open a HOLE while its shape stays inside the error bound, both found on
  // Founders of the North. A texture with cut-outs must not SLIDE: the haystack (LOhb) kept its
  // outline and lost a third of what it draws, so its texture coordinates go in, and the level
  // that remains may not move them. And a thin piece must not collapse onto its own axis: the city
  // buildings lost their timbers.
  {
    const geosets = (path) => {
      const m = new Parser();
      m.load(new Uint8Array(install.vfs.rawBytes(path)));
      return m.geosets;
    };
    const hay = geosets("Doodads\\LordaeronSummer\\Props\\Hay\\Hay1.mdx")[0];
    const size = diagonal([hay], () => true);
    const uvArea = (faces) => {
      let a = 0;
      const u = hay.uvSets[0];
      for (let t = 0; t < faces.length; t += 3) {
        const i = faces[t] * 2, j = faces[t + 1] * 2, k = faces[t + 2] * 2;
        a += Math.abs((u[j] - u[i]) * (u[k + 1] - u[i + 1]) - (u[j + 1] - u[i + 1]) * (u[k] - u[i])) / 2;
      }
      return a;
    };
    const share = (levels) => (levels ? Math.min(...levels.map((l) => uvArea(l) / uvArea(hay.faces))) : 1);
    const blind = share(build(hay.faces, hay.vertices, size, hay.vertexGroups, hay.skin));
    const seen = share(build(hay.faces, hay.vertices, size, hay.vertexGroups, hay.skin, hay.uvSets[0]));
    check(`the haystack keeps its texture where it was (${seen.toFixed(2)})`, Math.abs(seen - 1) < 0.02, String(seen));
    check(`control: without its texture coordinates it does not (${blind.toFixed(2)})`, Math.abs(blind - 1) > 0.02, String(blind));
    let least = 1;
    const house = geosets("Buildings\\Other\\CityBuildingSmall0_0\\CityBuildingSmall0_0.mdx");
    const body = diagonal(house, () => true);
    for (const g of house) {
      const levels = build(g.faces, g.vertices, body, g.vertexGroups, g.skin);
      for (const l of levels ?? []) least = Math.min(least, area(l, g.vertices) / area(g.faces, g.vertices));
    }
    check(`no piece of a city house loses its surface (${least.toFixed(2)})`, least >= 0.9);
  }

  // The size is capped by the STAND clip's own extent (setupgeosets.js): a model's construction
  // scaffolding and Birth/Death-only geosets widen its bind-pose box — the Orc Watch Tower's is
  // 741 units against a Stand of 375 — and at that size the far level collapsed the tower's legs,
  // leaving a roof floating over the ground (the orc prologue). Measured as the share of the
  // main body geoset's SURFACE the far level keeps: a pole collapsed to a sliver keeps none.
  {
    const path = "Buildings\\Orc\\WatchTower\\WatchTower.mdx";
    const bytes = install.vfs.rawBytes(path);
    if (!bytes) check(`${path} is in the install`, false);
    else {
      const m = new Parser();
      m.load(new Uint8Array(bytes));
      const g = m.geosets[0];
      const stand = m.sequences.find((s) => /^stand/i.test(s.name));
      const e = stand.extent;
      const standSize = Math.hypot(e.max[0] - e.min[0], e.max[1] - e.min[1], e.max[2] - e.min[2]);
      const body = diagonal(m.geosets.filter((x) => x.lod === 0 || x.lod === -1), (x) => !(x.selectionFlags & 4));
      const kept = (size) => {
        const levels = build(g.faces, g.vertices, size, g.vertexGroups, g.skin);
        return levels ? area(levels[levels.length - 1], g.vertices) / area(g.faces, g.vertices) : 1;
      };
      const capped = kept(Math.min(body, standSize)), uncapped = kept(body);
      check(`WatchTower: the far level keeps its legs (${(capped * 100).toFixed(0)}% of the body's surface)`, capped >= 0.8);
      // Before a level had to keep its surface (MIN_SURFACE) this kept under 70 %, legs and all gone.
      check(`…and sized by the whole box the surface floor still holds them (${(uncapped * 100).toFixed(0)}%)`, uncapped >= 0.9);
    }
  }
  console.log(failed ? `\n${failed} check(s) failed` : "\nall model-lod checks passed");
  process.exit(failed ? 1 : 0);
}
