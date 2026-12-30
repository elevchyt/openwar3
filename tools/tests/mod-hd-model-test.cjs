// Headless check of an HD model turned classic (src/mods/hdModel.ts, hdSkin.ts), on a version 1800 model
// made here with one of each thing that differs: two-byte skin weights, six textures a layer, a second
// level of detail, a longer light and a camera with a flag in its size.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const built = (p) => require(join(REPO, ".sim-build", "src", p));
const { classicModel, isHdModel, SKIN_FOLDER } = built("mods/hdModel.js");
const { encodeDxt5, skinTexture } = built("mods/hdSkin.js");
const { ModsDataSource } = built("vfs/mods.js");
const Model = require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model").default;
const { DdsImage } = require("mdx-m3-viewer/dist/cjs/parsers/dds/image");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

// --- a file, little-endian
const u32 = (...v) => Buffer.from(new Uint32Array(v.map((x) => x >>> 0)).buffer);
const f32 = (...v) => Buffer.from(new Float32Array(v).buffer);
const u16 = (...v) => Buffer.from(new Uint16Array(v).buffer);
const tag = (t) => Buffer.from(t, "latin1");
const text = (s, n) => { const b = Buffer.alloc(n); b.write(s, "latin1"); return b; };
const all = (...b) => Buffer.concat(b);
const chunk = (t, ...b) => { const body = all(...b); return all(tag(t), u32(body.length), body); };
const sized = (...b) => { const body = all(...b); return all(u32(body.length + 4), body); };
const part = (t, count, ...b) => all(tag(t), u32(count), ...b);
const node = (name, id, flags) => sized(text(name, 80), u32(id, -1, flags));
const EXTENT = f32(10, -1, -1, -1, 1, 1, 1);

const TEXTURES = [[0, "Units/Test/Body_Diffuse.tif"], [0, "Units/Test/Body_Normal.tif"], [0, "Units/Test/Body_ORM.tif"], [0, "Textures/Black32.blp"], [1, ""], [0, "ReplaceableTextures/EnvironmentMap.blp"]];
/** Three triangles, a corner of the picture each: plain, the team's, and one with a hole under it. */
const CORNERS = [[0, 0], [0.5, 0], [0, 0.5]];
const UVS = CORNERS.flatMap(([u, v]) => [u + 0.1, v + 0.1, u + 0.4, v + 0.1, u + 0.1, v + 0.4]);
// Four bones and their weights: whole, half and half, three to one, and one too light to count.
const WEIGHTS = [[0, 0, 0, 0, 255, 0, 0, 0], [0, 1, 0, 0, 128, 127, 0, 0], [0, 1, 0, 0, 191, 64, 0, 0], [1, 0, 0, 0, 250, 5, 0, 0]];
const mesh = (lod, vertices, uvs, wide) => sized(
  part("VRTX", vertices, f32(...Array.from({ length: vertices * 3 }, (_, i) => i))), part("NRMS", vertices, f32(...Array(vertices).fill([0, 0, 1]).flat())),
  part("PTYP", 1, u32(4)), part("PCNT", 1, u32(vertices)), part("PVTX", vertices, u16(...Array.from({ length: vertices }, (_, i) => i))),
  part("GNDX", 0), part("MTGC", 0), part("MATS", 0),
  u32(0, 0, 0), u32(lod), text("", 80), EXTENT, u32(0),
  part("TANG", vertices, f32(...Array(vertices * 4).fill(0))),
  part("SKIN", vertices * 8, (wide ? u16 : (...v) => Buffer.from(v))(...Array.from({ length: vertices }, (_, i) => WEIGHTS[i % 4]).flat())),
  part("UVAS", 1), part("UVBS", vertices, f32(...uvs)),
);
const model = ({ version = 1800, textures = TEXTURES, flight = Buffer.alloc(0) } = {}) => {
  const wide = version >= 1400;
  return new Uint8Array(all(
    tag("MDLX"), chunk("VERS", u32(version)), chunk("MODL", text("test", 80), text("", 260), EXTENT, u32(150)),
    chunk("SEQS", text("Stand", 80), u32(0, 1000), f32(0), u32(0), f32(0), u32(0), EXTENT),
    chunk("TEXS", ...textures.map(([r, p]) => all(u32(r), text(p, 260), u32(0)))),
    chunk("MTLS", sized(u32(0, 0), tag("LAYS"), u32(1), sized(u32(1, 16, 0, -1, 0), f32(1), f32(1, 0, 0, 0, 0, 0), u32(1, 6), ...[0, 1, 2, 3, 4, 5].map((i) => u32(i, i))))),
    chunk("GEOS", mesh(0, 9, UVS, wide), mesh(1, 3, UVS.slice(0, 6), wide)),
    chunk("GEOA", sized(f32(1), u32(0), f32(1, 1, 1), u32(0))),
    chunk("BONE", node("Hip", 0, 256), u32(0, 0), node("Arm", 1, 256), u32(-1, -1)),
    chunk("LITE", sized(node("Lamp", 2, 512), u32(0), f32(80, 200, 1, 1, 1, 5, 1, 1, 1, 0), wide ? f32(0, 0, 0, 0, 0, 0, 0) : Buffer.alloc(0))),
    chunk("PIVT", f32(0, 0, 0, 0, 0, 5, 0, 0, 9)),
    chunk("CAMS", u32(((wide ? 1 << 24 : 0) | (120 + flight.length)) >>> 0), text("Portrait", 80), f32(-40, 0, 12, 0.7, 1000, 8, -30, 0, 12), flight),
  ));
};
const cutAt = (bytes, t) => bytes.slice(0, Buffer.from(bytes).indexOf(t) + 40);
const parse = (bytes) => { const m = new Model(); m.load(bytes); return m; };

// --- its pictures: 16×16, grey 128; the ORM's alpha is the team's mask, over the top right quarter
const picture = (at) => {
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) rgba.set(at(x >= 8, y >= 8), (y * 16 + x) * 4);
  const head = new Uint8Array(new Uint32Array([0x20534444, 124, 0x81007, 16, 16, 256, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 32, 4, 0x35545844, 0, 0, 0, 0, 0, 0x1000, 0, 0, 0, 0]).buffer);
  return new Uint8Array(all(head, encodeDxt5(rgba, 16, 16)));
};
const DIFFUSE = picture((right, low) => [128, 128, 128, low && !right ? 0 : 255]);
const ORM = picture((right, low) => [255, 128, 0, right && !low ? 255 : 0]);
const BLACK = picture(() => [0, 0, 0, 255]);

(async () => {
  check("told from a classic model", [isHdModel(model()), isHdModel(model({ version: 1200 })), isHdModel(cutAt(model({ version: 1200 }), "LAYS")), isHdModel(new Uint8Array(all(tag("MDLX"), chunk("VERS", u32(800))))), isHdModel(new Uint8Array(3))], [true, true, false, false, false]);

  const files = { "units/test/body.mdx": model(), "units/test/body_diffuse.dds": DIFFUSE, "units/test/body_orm.dds": ORM, "textures/black32.dds": BLACK };
  const mod = (id, of) => ({ id, title: id, url: "", paths: Object.keys(of), archives: [], game: false, open: () => null, read: async (p) => of[p], readSync: (p) => of[p] });
  const GAME = new Uint8Array(all(tag("MDLX"), chunk("VERS", u32(800))));
  const PATH = "Units\\Test\\Body.mdx";
  const game = { label: "game", exists: (p) => p.toLowerCase() === PATH.toLowerCase(), rawBytes: (p) => (p.toLowerCase() === PATH.toLowerCase() ? GAME : null), read: async (p) => (p.toLowerCase() === PATH.toLowerCase() ? GAME : Promise.reject(new Error(p))), list: () => [PATH] };
  const vfs = new ModsDataSource(game, [mod("hd", files)]);
  const m = parse(vfs.rawBytes(PATH));

  check("a version our reader has, and nothing in it unread", [m.version, m.unknownChunks.length], [800, 0]);
  check("the first level of detail alone, holes apart from the rest", m.geosets.map((g) => g.faces.length / 3), [2, 1]);
  const layers = (g) => m.materials[g.materialId].layers.map((l) => [l.filterMode, m.textures[l.textureId].replaceableId || m.textures[l.textureId].path]);
  check("the team's colour under the skin; the holes cut out", m.geosets.map(layers), [
    [[0, 1], [2, `${SKIN_FOLDER}Units\\Test\\Body_Diffuse.blp|Units\\Test\\Body_ORM.blp`]],
    [[1, "Units\\Test\\Body_Diffuse.blp"]],
  ]);
  check("a layer keeps its flags (two-sided)", m.materials.every((x) => x.layers.every((l) => l.flags === 16)), true);

  // Each vertex's bones: the group's, by plain average.
  const g = m.geosets[0];
  const starts = [...g.matrixGroups].map((_, i, a) => a.slice(0, i).reduce((x, y) => x + y, 0));
  const bones = [...g.vertexGroups].map((i) => [...g.matrixIndices.slice(starts[i], starts[i] + g.matrixGroups[i])].join(""));
  check("weights as repeated bones: 1, ½+½, ¾+¼, and a trace left out", bones.slice(0, 4), ["0", "0011", "0001", "1"]);
  check("one-byte weights, before version 1400, come to the same", (() => { const o = parse(classicModel(model({ version: 1200 }), { find: (p) => p, skin: () => null })); return [...o.geosets[0].matrixGroups]; })(), [1, 4, 4, 1]);
  check("vertices keep their places and their pictures", [[...g.vertices.slice(0, 3)], [...g.uvSets[0].slice(0, 2)].map((v) => v.toFixed(1)), g.vertices.length / 3], [[0, 1, 2], ["0.1", "0.1"], 6]);
  check("both halves are animated, and the bone names the first", [m.geosetAnimations.map((a) => a.geosetId), m.bones.map((b) => [b.geosetId, b.geosetAnimationId])], [[0, 1], [[0, 0], [-1, -1]]]);
  check("the light and the camera are read to their ends", [m.lights.length, m.lights[0].name, m.cameras.length, m.cameras[0].name, m.cameras[0].farClippingPlane], [1, "Lamp", 1, "Portrait", 1000]);
  // Its target was ten units off, whatever it looks at. The nine vertices run from x = 0 to 24, the middle one at 12.
  const seen = m.cameras[0], drop = 0.25 * Math.tan(0.35) * 52;
  check("the camera's target is as far as the body, both a little lower", [...seen.position, ...seen.targetPosition].map((v) => v.toFixed(2)), [-40, 0, 12 - drop, 12, 0, 12 - drop].map((v) => v.toFixed(2)));
  const track = (x) => all(tag("KCTR"), u32(1, 0, -1, 0), f32(x, 0, 0));
  const shot = (x) => parse(classicModel(model({ flight: track(x) }), { find: (p) => p, skin: () => null })).cameras[0].targetPosition[0];
  check("…unless its own track flies it", [shot(0), shot(30)], [12, -30]);

  // The skin over the team's colour comes out as the HD picture does: diffuse × team where the mask is.
  const skin = new DdsImage();
  skin.load(vfs.rawBytes(`${SKIN_FOLDER}Units\\Test\\Body_Diffuse.blp|Units\\Test\\Body_ORM.blp`));
  const { data } = skin.getMipmap(0);
  const over = (x, y, team) => { const i = (y * 16 + x) * 4, a = data[i + 3] / 255; return Math.round((data[i] * a + team * (1 - a)) / 16); };
  check("the picture where no team's colour goes", over(2, 2, 255), 8);
  check("half the team's colour over a half-grey cloth, nothing of the grey itself", [over(12, 2, 255), over(12, 2, 0)], [8, 0]);
  check("…with every mipmap", skin.mipmapDatas.length, 5);
  check("no skin without both pictures", skinTexture(DIFFUSE, null, 512), null);

  // What the mod leaves to the Reforged it was made for is not there: the next mod's stands, then the game's.
  const { "units/test/body_diffuse.dds": _, ...bare } = files;
  const low = { "units/test/body.mdx": new Uint8Array([...GAME, 0]) };
  check("no diffuse: the game's own model", new ModsDataSource(game, [mod("hd", bare)]).rawBytes(PATH) === GAME, true);
  check("…or a lower mod's", new ModsDataSource(game, [mod("hd", bare), mod("low", low)]).rawBytes(PATH).length, GAME.length + 1);
  check("…read ahead too", (await new ModsDataSource(game, [mod("hd", bare)]).read(PATH)) === GAME, true);
  const { warn } = console;
  console.warn = () => undefined;
  check("a file cut short is refused, not thrown", new ModsDataSource(game, [mod("hd", { ...files, "units/test/body.mdx": cutAt(model(), "SKIN") })]).rawBytes(PATH) === GAME, true);
  console.warn = warn;

  // A tree's leaves are the map's: HD ones for an HD tree, never on a classic one.
  const LEAVES = "ReplaceableTextures\\LordaeronTree\\LordaeronSummerTree.blp";
  const tree = model({ textures: [[31, ""], ...TEXTURES.slice(1)] });
  const leaves = { "replaceabletextures/lordaerontree/lordaeronsummertree_diffuse.dds": DIFFUSE };
  const grown = new ModsDataSource(game, [mod("hd", { "doodads/terrain/lordaerontree/lordaerontree0.mdx": tree, ...leaves })]);
  check("an HD tree asks for the map's leaves", parse(grown.rawBytes("Doodads\\Terrain\\LordaeronTree\\LordaeronTree0.mdx")).textures.map((t) => t.replaceableId), [31]);
  check("…and has the mod's", grown.rawBytes(LEAVES) === DIFFUSE, true);
  check("…which a mod with no HD trees keeps to itself", new ModsDataSource(game, [mod("hd", leaves)]).exists(LEAVES), false);

  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("all ok");
})();
