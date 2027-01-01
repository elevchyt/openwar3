// The ground tile a terrain corner is drawn in, beside cliffs and ramps (the viewer patch's
// `cornerTexture`; docs/lighting.md "Cliffs and ramps"). A corner beside a cliff takes the cliff
// type's own ground; one the map flagged as RAMP keeps the tile painted there unless a ramp model
// stands on it (HiveWE terrain.ixx `real_tile_texture`). Founders of the North runs a cobbled road
// up such a ramp, and it was drawn as grass.
const War3MapViewerMap = require("mdx-m3-viewer/dist/cjs/viewer/handlers/w3x/map.js").default;

let failed = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "  ok " : "FAIL "} ${name}${ok ? "" : `: got ${got}, want ${want}`}`);
};

const ROAD = 2, GRASS = 0, BLIGHT = 9;
/** 8 x 8 corners, all road; the ground steps up one layer from column 4 on. */
const make = (edit = () => {}) => {
  const map = Object.create(War3MapViewerMap.prototype);
  map.columns = 7;
  map.rows = 7;
  map.corners = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, (_, x) => ({ groundTexture: ROAD, cliffTexture: 15, layerHeight: x >= 4 ? 3 : 2, ramp: 0, blight: 0 })));
  map.rompFlags = new Uint8Array(49);
  map.blightTextureIndex = BLIGHT;
  map.cliffTilesets = [0, 1].map(() => ({ string: () => "grass" }));
  map.tilesets = [{ string: () => "grass" }, { string: () => "dirt" }, { string: () => "road" }];
  edit(map);
  return map;
};

check("away from the cliff: the painted tile", make().cornerTexture(1, 3), ROAD);
check("beside a cliff: the cliff's own ground", make().cornerTexture(4, 3), GRASS);
const ramp = (m) => { for (const row of m.corners) for (const c of row) c.ramp = 1; };
check("on a ramp's slope: the painted road runs on", make(ramp).cornerTexture(4, 3), ROAD);
check("a blighted ramp corner is blight", make((m) => { ramp(m); m.corners[3][4].blight = 1; }).cornerTexture(4, 3), BLIGHT);
check("under a ramp model: the cliff's ground again", make((m) => { ramp(m); m.rompFlags[3 * 7 + 4] = 1; }).cornerTexture(4, 3), GRASS);
check("a plain corner beside a ramp's cliff edge still takes the cliff's", make((m) => { ramp(m); m.corners[3][4].ramp = 0; }).cornerTexture(4, 3), GRASS);

// A cliff DOODAD (a cave, a ruined floor) is the terrain of every tile it stands on: no ground is
// drawn there, not even when blight reaches the tile later (docs/wc3-data-formats.md).
{
  const sent = [];
  const map = make((m) => { m.corners = m.corners.map((row) => row.map((c) => ({ ...c, layerHeight: 2, groundVariation: 0 }))); });
  map.viewer = { gl: { ARRAY_BUFFER: 1, bindBuffer() {}, bufferSubData: (_t, at) => sent.push(at / 4) } };
  map.getVariation = () => 0;
  Object.assign(map, { terrainReady: true, blightDirty: new Set(), cornerTextures: new Uint8Array(49 * 4), cornerVariations: new Uint8Array(49 * 4) });
  map.ow3DoodadTiles = new Uint8Array(49);
  map.ow3DoodadTiles[3 * 7 + 3] = 1;
  check("the tile under a cliff doodad is the doodad's", map.ow3DoodadCovers(3 * 7 + 3), true);
  check("the one beside it is not", map.ow3DoodadCovers(3 * 7 + 2), false);
  map.setBlight(3, 3, true);
  map.flushBlight();
  check("blight on its corner repaints the tiles beside it", [...new Set(sent)].sort((a, b) => a - b).join(), "16,17,23");
  check("and leaves it without ground", map.cornerTextures[(3 * 7 + 3) * 4], 0);
}

if (failed) process.exit(1);
console.log("\nALL CHECKS PASSED");
