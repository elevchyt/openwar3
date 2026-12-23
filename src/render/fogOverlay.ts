// The fog-of-war terrain overlay — the black/grey mask drawn over the ground.
//
// mdx-m3-viewer renders the terrain internally with no shader hook we can reach, so
// we draw fog as our OWN GL pass after `viewer.render()`, sharing the viewer's canvas
// and camera. Each vertex carries a "darkness" (0 = in sight, 0.67 = explored veil,
// 1 = unexplored black) sampled from the VisionMap; the GPU interpolates it across the
// mesh so fog edges are soft.
//
// CRUCIAL: the fog mesh is built on the EXACT terrain corner grid — same 128-unit
// spacing, same corner heights (`cornerHeight`, matching the viewer's height texture),
// and the same per-cell diagonal (BR–TL, faces [BL,BR,TL, BR,TR,TL]) that the viewer's
// terrain uses (map.js: verts [0,0],[1,0],[0,1],[1,1], faces [0,1,2,1,3,2]). That makes
// the fog surface genuinely COPLANAR with the rendered terrain everywhere — flats,
// slopes, and cliffs alike. An earlier version sampled a bilinear height at an unaligned
// 96-unit spacing; on cliffs it diverged from the terrain's triangle-linear surface by
// tens of units and sank below it, so the fog lost the depth test and terrain showed
// through (the "no fog past your units at screen edges" bug). Coplanar + a slope-scaled
// glPolygonOffset now makes the fog reliably win LEQUAL against the terrain.
//
// Depth-tested (LEQUAL, no depth write) so the fog is correctly occluded behind hills
// and does NOT cover units (which stand above the ground sheet). Tall doodads/units in
// never-explored fog are hidden separately by the map viewer.

import { FogState, type VisionMap } from "../sim/vision";
import { pipelineState } from "./glPipelineState";
import { boundaryCorners, CELL, cornerHeight, type TerrainData } from "../world/terrain";
import { FOG_OF_WAR } from "../data/gameplayConstants";

const VERT_SRC = `
attribute vec3 aPos;
attribute float aDark;
uniform mat4 uViewProj;
varying float vDark;
void main() {
  vDark = aDark;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FRAG_SRC = `
precision mediump float;
uniform vec3 uFogged;
uniform float uExplored;
varying float vDark;
void main() {
  // Alpha IS the darkness. Discard fully-clear fragments so visible ground stays untouched. The
  // colour is FoggedTerrain's blue-grey up to the explored level and runs to black past it.
  if (vDark <= 0.01) discard;
  gl_FragColor = vec4(uFogged * clamp((1.0 - vDark) / (1.0 - uExplored), 0.0, 1.0), vDark);
}`;

/** `UI\MiscData.txt` [FogOfWar] FoggedTerrain = 170,16,16,32 — remembered ground, read off the real
 *  client: land (20,71,22) lit is (12,31,26) under it, its blue going UP. */
const EXPLORED_DARK = FOG_OF_WAR.FoggedTerrain[0] / 255;
/**
 * How fast the drawn fog moves toward the vision map, in darkness per millisecond: black to clear
 * in one second. Read off 1.30.4 at 30 fps: the image keeps changing for a second after a Peasant
 * stops, and the slow part of a `iseedeadpeople` reveal is a straight line one second long.
 */
export const FOG_FADE_PER_MS = 1 / 1000;
/** The drawn fog re-uploads at most this often: at FOG_FADE_PER_MS a step is 1/30 of the range. */
const FADE_STEP_MS = 33;
/**
 * How dark the UNPLAYABLE area is at its LIGHTEST (issue #117) — `UI\MiscData.txt`
 * [FogOfWar] `BoundaryTerrain = 230,0,0,0`, an ARGB whose alpha is the whole of it.
 *
 * A floor, not a value: the game's own pair of rows says a boundary tile in sight takes this
 * black-at-230 tint while one under fog takes the ordinary fog tint, so the boundary can only
 * ever make a corner darker than vision already made it. Applied AFTER the softening blur,
 * because unlike a sight edge this is not a vision boundary that wants easing — it is a fixed
 * property of the ground, and a blur would dissolve a one-tile strip of "Nothing" (weight
 * 1/5 at radius 2) into almost nothing at all. The per-tile mask is dilated to the corner
 * grid instead (`boundaryCorners`), which spends the falloff on the playable side.
 */
const BOUNDARY_DARK = FOG_OF_WAR.BoundaryTerrain[0] / 255;
/** The [FogOfWar] rows for the things STANDING in the unplayable area, as rgb 0..1. Their
 *  ARGB alpha is dropped on purpose: both are 255, which is the file saying "replace the
 *  colour", not "blend by this much" — so what the shader needs is only the colour. */
const rgbOf = (argb: readonly number[]): Float32Array => new Float32Array([argb[1] / 255, argb[2] / 255, argb[3] / 255]);

/** What the patched MODEL shader (mdx sd.frag) reads to black out a unit or doodad standing
 *  in the unplayable area. Handed to the world scene as `scene.boundaryMask`. */
export interface BoundaryMask {
  /** The per-corner RGBA mask — B is the boundary flag, G the fog-only brightness. */
  texture: WebGLTexture;
  /** World XY → mask UV: originX, originY, invSpanX, invSpanY. */
  params: Float32Array;
  lit: Float32Array; // BoundaryObject
  fogged: Float32Array; // FoggedBoundaryObject
}
// The vision map is a coarse grid with HARD per-cell states, so a cliff's line-of-sight
// shadow or a sight-radius edge renders as a razor-sharp, geometric dark wedge — reads as
// an artifact, not fog. Blur the per-corner darkness (separable box, radius in corners at
// 128 units each) so edges become soft gradients like WC3's fog. Purely visual — gameplay
// visibility (unit hiding, minimap) still reads the hard `vision.stateAt`.
const FOG_BLUR_RADIUS = 2;
// The fog mesh is now coplanar with the terrain (same corner grid + triangulation), so
// only a slope-scaled depth bias is needed to make it win LEQUAL against the terrain.
// glPolygonOffset biases depth in screen space, scaled by the surface's screen-space
// depth slope AND the local depth resolution — so it compensates MORE where precision
// is worse (far field), exactly where a fixed world lift failed.
// No world lift any more. It was 4 units, "belt-and-suspenders for ramp/diagonal residue" —
// and the ramps are no longer veiled at all (skipCells). A lift is not free: raising the veil
// shifts its edge UP the screen, so the near edge of every plateau tile above a cliff was left
// three pixels short of its own veil, a bright unfogged strip that only the (now dropped)
// cliff-tile quad hanging below it used to hide. Measured without it: no speckle anywhere in
// unexplored fog at any zoom, which the polygon offset alone wins.
const LIFT = 0;
const POLYGON_OFFSET_FACTOR = -2; // pull fog toward the camera in depth (slope-scaled)
const POLYGON_OFFSET_UNITS = -4;

type GL = WebGLRenderingContext;

/**
 * World XY → UV for a texture that holds one texel PER CORNER of the terrain grid (`width` ×
 * `height` corners, CELL apart, corner 0 at `origin`): originX, originY, invSpanX, invSpanY, as
 * the patched shaders read it (`uv = (xy - params.xy) * params.zw`).
 *
 * A corner's value is a POINT sample, so under LINEAR filtering it lives at its texel's CENTRE,
 * `(i + 0.5) / width` — the origin moves back half a cell and the span is `width` cells, not
 * `width - 1`. The old mapping put corner i at `i / (width - 1)`, which reads the texture
 * `i / (width - 1) - 0.5` texels off: nothing at the middle of the map and nearly HALF A CELL
 * toward its edges, which is exactly where the unplayable border is. The veil mesh carries each
 * corner's exact value, so every cliff or ramp tile (darkened by the cliff shader through this
 * mapping instead) disagreed with the veiled ground beside it, and along a cliff at the edge of
 * the border that drew a staircase of hard, lighter squares — Human09's opening, beside the
 * start. The water sheet and the model shader's boundary tint take the same params.
 */
export function cornerTexParams(origin: readonly [number, number], width: number, height: number): Float32Array {
  return new Float32Array([origin[0] - CELL / 2, origin[1] - CELL / 2, 1 / (width * CELL), 1 / (height * CELL)]);
}

export class FogOverlay {
  private gl: GL;
  private program: WebGLProgram;
  private posBuf: WebGLBuffer;
  private darkBuf: WebGLBuffer;
  private idxBuf: WebGLBuffer;
  private idx: Uint16Array | Uint32Array; // CPU copy of idxBuf, for skipCells
  /** The WATER cells' half of the veil (`waterCells`): the same grid and the same six-per-cell
   *  layout as `idx`, each cell that is not under water collapsed onto one vertex. Null until a
   *  map with water says which cells those are. */
  private waterIdxBuf: WebGLBuffer | null = null;
  private waterIdx: Uint16Array | Uint32Array | null = null;
  /** The full, uncollapsed index list — what `skipCells`/`waterCells` collapse copies of. */
  private allIdx: Uint16Array | Uint32Array;
  private noGround: Uint8Array | null = null;
  private water: Uint8Array | null = null;
  private idxDirty = false; // idx changed since the last upload (skipCells → render)
  private aPos: number;
  private aDark: number;
  private uViewProj: WebGLUniformLocation;
  private uFogged: WebGLUniformLocation;
  private uExplored: WebGLUniformLocation;
  private indexCount: number;
  private indexType: number; // UNSIGNED_SHORT or UNSIGNED_INT (large maps)
  private maxAttribs: number; // GL_MAX_VERTEX_ATTRIBS, cached for the per-frame attrib sweep
  private vx: Float32Array; // per-vertex world X (for sampling the vision map)
  /** The corners are a LATTICE, so the vision map is asked once for the whole of it
   *  (VisionMap.statesAtGrid, issue #392): its columns' X and rows' Y — read back out of `vx`/`vy`,
   *  so they are the very float32 values the per-corner `stateAt` was asked with — and the
   *  answers. */
  private gridXs: Float64Array;
  private gridYs: Float64Array;
  private gridStates: Uint8Array;
  private vy: Float32Array;
  private dark: Float32Array; // per-vertex darkness as drawn (uploaded when it changes)
  private shown: Float32Array; // per-vertex darkness before the boundary floor, easing toward `blurred`
  private blurred: Float32Array; // per-vertex darkness the vision map asks for
  private fadeAccum = 0; // ms of fade owed since the last upload
  private settling = false; // `shown` has not reached `blurred` yet
  private primed = false; // the first update snaps: a match does not open on a fade
  // Fog mask handed to the viewer's patched CLIFF, WATER and MODEL shaders. The ground veil
  // is a mesh; cliff FACES are batched instanced models inside the viewer's own terrain
  // pass, whose rocky overhang pokes through the veil's diagonal from the WC3 camera —
  // so cliffs stayed fully lit in fog. Instead those shaders multiply their colour by
  // this per-corner BRIGHTNESS texture (1=in sight, 1/3=explored, 0=unexplored),
  // dimming cliffs exactly like the ground. Same per-corner data as the mesh (1 - dark),
  // so cliff and ground fog agree at every shared corner.
  //
  // RGBA rather than one luminance byte, because the boundary needs three facts told apart
  // (issue #117) and folding them into one channel loses two of them:
  //   R — terrain brightness WITH the boundary floor. What the cliff/water shaders sample
  //       (`.r`), and what the ground mesh's own darkness agrees with.
  //   G — fog brightness WITHOUT it. An OBJECT standing in the boundary needs to know
  //       whether the player can see that spot, and R has already been flattened to ~0.1
  //       there whatever the fog says.
  //   B — the boundary mask itself, 0 or 255. `BoundaryObject` vs `FoggedBoundaryObject` is
  //       a REPLACEMENT colour, not a dimming, so the model shader has to know it applies.
  private fogTex: WebGLTexture;
  private bright: Uint8Array; // per-corner RGBA, uploaded each update
  private rawDark: Float32Array; // per-corner darkness before the softening blur
  private blurTmp: Float32Array; // scratch for the separable blur's horizontal pass
  /** 1 on every corner of an unplayable tile — the boundary mask (see BOUNDARY_DARK). */
  private boundary: Uint8Array;
  /** `EnableWorldFogBoundary` — the map's own switch for the tint above. Blizzard.j drops it
   *  for the length of a cinematic (CinematicModeExBJ) so a flythrough can leave the playable
   *  area, and puts it back on the way out. */
  boundaryTint = true;
  private gridW: number;
  private gridH: number;
  readonly fogParams: Float32Array; // world→UV: originX, originY, invSpanX, invSpanY

  constructor(gl: GL, terrain: TerrainData) {
    this.gl = gl;
    this.maxAttribs = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number;
    const { width, height, centerOffset, corners } = terrain; // corners = width×height grid
    const n = width * height;
    const pos = new Float32Array(n * 3);
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.dark = new Float32Array(n).fill(1); // start fully unexplored (black)
    // One vertex per terrain corner, at the corner's exact world height (matching the
    // viewer's height texture: cornerHeight = groundHeight + layerHeight - 2 [+ramp]).
    for (let cy = 0; cy < height; cy++) {
      for (let cx = 0; cx < width; cx++) {
        const i = cy * width + cx;
        const x = centerOffset[0] + cx * CELL;
        const y = centerOffset[1] + cy * CELL;
        this.vx[i] = x;
        this.vy[i] = y;
        pos[i * 3] = x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = cornerHeight(corners[i]) * CELL + LIFT;
      }
    }
    this.gridXs = Float64Array.from({ length: width }, (_, cx) => this.vx[cx]);
    this.gridYs = Float64Array.from({ length: height }, (_, cy) => this.vy[cy * width]);
    this.gridStates = new Uint8Array(n);
    // Two triangles per cell, split on the SAME diagonal as the viewer's terrain
    // (BR–TL): faces [BL,BR,TL, BR,TR,TL]. Large maps overflow Uint16 vertex indices
    // (257² = 66049 > 65535) → use OES_element_index_uint when available.
    const cells = (width - 1) * (height - 1);
    const useUint32 = n > 65535 && !!gl.getExtension("OES_element_index_uint");
    const idx = useUint32 ? new Uint32Array(cells * 6) : new Uint16Array(cells * 6);
    this.indexType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
    let k = 0;
    for (let cy = 0; cy < height - 1; cy++) {
      for (let cx = 0; cx < width - 1; cx++) {
        const bl = cy * width + cx;
        const br = bl + 1;
        const tl = bl + width;
        const tr = tl + 1;
        idx[k++] = bl; idx[k++] = br; idx[k++] = tl;
        idx[k++] = br; idx[k++] = tr; idx[k++] = tl;
      }
    }
    // If the map is too big for Uint16 and the uint-index extension is missing, the
    // buffer was clamped to Uint16 above — clamp the count so we never read past it.
    this.indexCount = this.indexType === gl.UNSIGNED_SHORT && n > 65535 ? 0 : idx.length;

    this.program = compileProgram(gl, VERT_SRC, FRAG_SRC);
    this.aPos = gl.getAttribLocation(this.program, "aPos");
    this.aDark = gl.getAttribLocation(this.program, "aDark");
    this.uViewProj = gl.getUniformLocation(this.program, "uViewProj")!;
    this.uFogged = gl.getUniformLocation(this.program, "uFogged")!;
    this.uExplored = gl.getUniformLocation(this.program, "uExplored")!;
    this.posBuf = createBuffer(gl, gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    this.darkBuf = createBuffer(gl, gl.ARRAY_BUFFER, this.dark, gl.DYNAMIC_DRAW);
    this.idx = idx;
    this.allIdx = idx.slice();
    this.idxBuf = createBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);

    // Per-corner brightness texture for the cliff shader (see field comment), one TEXEL PER
    // CORNER (cornerTexParams). LINEAR so a cliff face reads a smooth brightness across the
    // tile it spans; CLAMP at edges.
    this.gridW = width;
    this.gridH = height;
    this.bright = new Uint8Array(n * 4); // 0 everywhere = start fully unexplored (black)
    this.boundary = boundaryCorners(terrain);
    this.rawDark = new Float32Array(n);
    this.shown = new Float32Array(n).fill(1);
    this.blurred = new Float32Array(n).fill(1);
    this.blurTmp = new Float32Array(n);
    this.fogParams = cornerTexParams(centerOffset, width, height);
    this.fogTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.fogTex);
    // RGBA rows are 4·width bytes, so the viewer's default 4-byte unpack alignment already
    // fits — no pixelStorei dance (the LUMINANCE version needed one).
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.bright);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.boundaryMask = {
      texture: this.fogTex,
      params: this.fogParams,
      lit: rgbOf(FOG_OF_WAR.BoundaryObject),
      fogged: rgbOf(FOG_OF_WAR.FoggedBoundaryObject),
    };
  }

  /**
   * Stop veiling the cells that have NO GROUND — the cliff and ramp tiles, where the viewer
   * draws a model in place of the ground (`noGround`: one byte per cell, row-major).
   *
   * The veil was laid over them anyway, as a plane slanting from the tile's low corners to its
   * high ones, and the cliff shader ALSO dims those models by this mask. So wherever the plane
   * landed on the rock it was dimmed twice — a ramp in explored fog drew at a quarter of the
   * grass beside it rather than at half, a hard-edged dark rectangle — and wherever it cut
   * through a curved cliff face it painted a jagged black wedge. The cliff shader alone is the
   * right owner of those tiles (it is the only one that can follow their overhang).
   *
   * Each skipped cell keeps its six indices, collapsed onto one vertex, so a run of cells is
   * still a run of indices for the terrain cull (render()). Only the CPU copy changes here;
   * render() uploads it, with its own index buffer bound under its own state discipline.
   */
  skipCells(noGround: Uint8Array): void {
    if (noGround.length !== (this.gridW - 1) * (this.gridH - 1)) return;
    this.noGround = noGround;
    this.rebuildIndices();
  }

  /**
   * Which cells carry the WATER sheet (one byte per cell, row-major — the viewer's own
   * `isWater`: any of the four corners flagged water). Those cells are veiled by
   * `renderUnderWater`, BEFORE the water is drawn, and taken out of `render`'s veil.
   *
   * The sheet writes no depth, so the veil — drawn last, laid on the GROUND under the water —
   * passed the depth test straight through it and darkened the sea a SECOND time, on top of
   * the fog the water shader already applies to itself (it has to: on a cliff or ramp tile
   * there is no veil at all, `skipCells`). So every water cell with ground under it was dimmed
   * twice and every one over a cliff tile once, and where the two kinds alternate — the deep
   * water along a map's unplayable border, (2)MysticIsles' south edge — the fogged sea broke
   * into hard-edged rectangles of two brightnesses. Veiled first, the floor is dimmed once and
   * the water over it dims ITSELF once, the same as it always did over the cliffs.
   */
  waterCells(water: Uint8Array): void {
    if (water.length !== (this.gridW - 1) * (this.gridH - 1)) return;
    this.water = water;
    this.rebuildIndices();
  }

  /**
   * Where the map's see-through scenery stands, a disc per prop: a waterfall, above all. The same
   * fault as the water's, one prop at a time. Such a prop wears the fog as a tint of its own and
   * writes no depth, so the veil on the dry ground behind it went over it as well — and only
   * there, since the water and the cliffs beside it carry no late veil. Founders of the North's
   * waterfall (`LWw0`) hangs over one flat cell between a cliff and its pool, and wore that cell
   * as a dark square at night. So the dry cells under it are veiled early, with the water's.
   *
   * Only where the prop reaches water or a cliff: over plain ground the veil crosses the whole of
   * it, evenly, and there is no edge to see.
   */
  seeThrough(discs: ReadonlyArray<{ x: number; y: number; r: number }>): void {
    this.glass = discs;
    this.rebuildIndices();
  }

  /** The cells `seeThrough` moves under the props, one byte per cell, or null for none. */
  private glassCells(): Uint8Array | null {
    const cellsX = this.gridW - 1, cellsY = this.gridH - 1;
    let out: Uint8Array | null = null;
    for (const { x, y, r } of this.glass) {
      const x0 = Math.max(0, Math.floor((x - r - this.vx[0]) / CELL)), x1 = Math.min(cellsX - 1, Math.floor((x + r - this.vx[0]) / CELL));
      const y0 = Math.max(0, Math.floor((y - r - this.vy[0]) / CELL)), y1 = Math.min(cellsY - 1, Math.floor((y + r - this.vy[0]) / CELL));
      let bare = false;
      for (let cy = y0; cy <= y1 && !bare; cy++) {
        for (let cx = x0; cx <= x1 && !bare; cx++) bare = !!this.noGround?.[cy * cellsX + cx] || !!this.water?.[cy * cellsX + cx];
      }
      if (!bare) continue;
      out ??= new Uint8Array(cellsX * cellsY);
      for (let cy = y0; cy <= y1; cy++) out.fill(1, cy * cellsX + x0, cy * cellsX + x1 + 1);
    }
    return out;
  }

  /** Re-derive both index lists from the full one: the main veil skips groundless and water
   *  cells, the under-water veil keeps only water cells that have ground (and `seeThrough`'s). A skipped cell keeps
   *  its six indices collapsed onto one vertex, so a run of cells is still a run of indices for
   *  the terrain cull (render()). Uploaded by the draw that next uses each list. */
  private rebuildIndices(): void {
    const cellsX = this.gridW - 1;
    const idx = this.idx;
    idx.set(this.allIdx);
    const water = this.water;
    const glass = this.glassCells();
    let wIdx = this.waterIdx;
    if ((water || glass) && !wIdx) {
      wIdx = this.waterIdx = this.allIdx.slice();
      this.waterIdxBuf = createBuffer(this.gl, this.gl.ELEMENT_ARRAY_BUFFER, wIdx, this.gl.DYNAMIC_DRAW);
    }
    if (wIdx) wIdx.set(this.allIdx);
    for (let c = 0; c < idx.length / 6; c++) {
      const collapsed = Math.floor(c / cellsX) * this.gridW + (c % cellsX);
      const groundless = !!this.noGround?.[c];
      const wet = !!water?.[c] || !!glass?.[c];
      if (groundless || wet) idx.fill(collapsed, c * 6, c * 6 + 6);
      if (wIdx && (groundless || !wet)) wIdx.fill(collapsed, c * 6, c * 6 + 6);
    }
    this.idxDirty = true;
    this.waterIdxDirty = true;
  }
  private waterIdxDirty = false;
  private glass: ReadonlyArray<{ x: number; y: number; r: number }> = [];

  /** The per-corner fog brightness texture, for the viewer's patched cliff shader. */
  get fogTexture(): WebGLTexture {
    return this.fogTex;
  }

  /** The same texture read the OTHER way — as the unplayable-area mask the model shader
   *  needs (issue #117). Built once: the object is stable, its contents refresh in update(). */
  readonly boundaryMask: BoundaryMask;

  /** Re-sample the vision map into the darkness the fog is heading for. Throttle the caller —
   *  the vision itself only changes a few times a second. `fade` does the drawing's half. */
  update(vision: VisionMap): void {
    // 1) Raw per-corner darkness from the hard fog states.
    const states = this.gridStates;
    vision.statesAtGrid(this.gridXs, this.gridYs, states); // states[cy * width + cx], as rawDark is laid out
    for (let i = 0; i < this.rawDark.length; i++) {
      const state = states[i];
      this.rawDark[i] = state === FogState.Visible ? 0 : state === FogState.Explored ? EXPLORED_DARK : 1;
    }
    // 2) Soften the hard cell edges into gradients (separable box blur) → this.blurred.
    this.blurDark();
    this.settling = true;
    if (!this.primed) {
      this.primed = true;
      this.shown.set(this.blurred);
      this.upload();
    }
  }

  /** Make the next `update` SNAP to the vision rather than ease toward it — a LOADED match
   *  (a saved game, a replay's keyframe) whose sight is not the one the veil was primed with at
   *  the map's start. Eased on the WORLD's clock, a paused replay seeked back to a keyframe held
   *  the start's black veil over a map its watcher can see all of (issue #454). */
  snap(): void {
    this.primed = false;
  }

  /**
   * Ease what is drawn toward what the vision map says, at FOG_FADE_PER_MS. A straight line rather
   * than a curve, because that is what the real client's reveal is, and it also means a frame in
   * which nothing is settling costs one boolean. `dt` is the WORLD's, so a pause holds the fog.
   */
  fade(dt: number): void {
    if (!this.settling) return;
    this.fadeAccum += dt;
    if (this.fadeAccum < FADE_STEP_MS) return;
    const step = this.fadeAccum * FOG_FADE_PER_MS;
    this.fadeAccum = 0;
    const shown = this.shown, want = this.blurred;
    let moved = false;
    let settling = false;
    for (let i = 0; i < shown.length; i++) {
      const d = want[i] - shown[i];
      if (d === 0) continue;
      moved = true;
      if (d > step) { shown[i] += step; settling = true; }
      else if (d < -step) { shown[i] -= step; settling = true; }
      else shown[i] = want[i];
    }
    this.settling = settling;
    if (moved) this.upload();
  }

  /** The eased darkness → the veil's vertices and the mask the cliff, water and model shaders read. */
  upload(): void {
    // 3) The FOG-only brightness, banked before the boundary touches it (channel G): what an
    //    object standing in the unplayable area needs in order to pick between
    //    `BoundaryObject` and `FoggedBoundaryObject`.
    for (let i = 0; i < this.dark.length; i++) {
      this.dark[i] = this.shown[i];
      this.bright[i * 4 + 1] = (1 - this.shown[i]) * 255;
    }
    // 4) …then floor the unplayable area at BoundaryTerrain's alpha. After the blur (see
    //    BOUNDARY_DARK) and as a MAX, so fog that is already blacker than the boundary tint
    //    stays that way — `FoggedBoundaryTerrain` is the ordinary fog tint to the byte.
    const tinting = this.boundaryTint;
    if (tinting) {
      for (let i = 0; i < this.dark.length; i++) {
        if (this.boundary[i] && this.dark[i] < BOUNDARY_DARK) this.dark[i] = BOUNDARY_DARK;
      }
    }
    // 5) Terrain brightness (R) from the floored field, so cliff, water and ground agree —
    //    which is also what darkens the CLIFF FACES and the water sheet inside the boundary —
    //    and the mask itself (B). `EnableWorldFogBoundary(false)` clears both, which is how a
    //    cinematic gets its unlit border AND its unblackened doodads back in one switch.
    for (let i = 0; i < this.dark.length; i++) {
      this.bright[i * 4] = (1 - this.dark[i]) * 255;
      this.bright[i * 4 + 2] = tinting && this.boundary[i] ? 255 : 0;
      this.bright[i * 4 + 3] = 255;
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.darkBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dark);
    gl.bindTexture(gl.TEXTURE_2D, this.fogTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.gridW, this.gridH, gl.RGBA, gl.UNSIGNED_BYTE, this.bright);
  }

  /** Separable box blur of `rawDark` → `dark` (edges clamped). Radius is in corners,
   *  so it softens the fog boundary over ~2·R·CELL world units without touching the
   *  hard vision states the sim reads. Symmetric, so the boundary stays centred. */
  private blurDark(): void {
    const W = this.gridW, H = this.gridH, R = FOG_BLUR_RADIUS;
    const src = this.rawDark, tmp = this.blurTmp, out = this.blurred;
    const inv = 1 / (2 * R + 1);
    for (let y = 0; y < H; y++) { // horizontal pass: src → tmp
      const row = y * W;
      for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let k = -R; k <= R; k++) {
          const xx = x + k < 0 ? 0 : x + k >= W ? W - 1 : x + k;
          sum += src[row + xx];
        }
        tmp[row + x] = sum * inv;
      }
    }
    for (let y = 0; y < H; y++) { // vertical pass: tmp → out
      for (let x = 0; x < W; x++) {
        let sum = 0;
        for (let k = -R; k <= R; k++) {
          const yy = y + k < 0 ? 0 : y + k >= H ? H - 1 : y + k;
          sum += tmp[yy * W + x];
        }
        out[y * W + x] = sum * inv;
      }
    }
  }

  /** Draw the fog. Call every frame, AFTER the viewer has rendered the world.
   *
   *  CRITICAL: mdx-m3-viewer wraps WebGL with a JS-side state cache — it only calls
   *  gl.useProgram/enables when its cached value differs. We change GL state directly
   *  (bypassing that cache), so we must save EVERYTHING we touch and restore it, or
   *  the viewer's cache goes stale and it draws the next frame's whole world with our
   *  fog shader (→ black screen). Every state set below has a matching restore. */
  render(viewProj: Float32Array | Iterable<number>, runs?: Int32Array | null): void {
    this.draw(viewProj, runs, false);
  }

  /** The veil over the cells under WATER, drawn just before the water pass — see `waterCells`.
   *  Nothing to draw on a map with neither water nor see-through scenery beside a cliff. */
  renderUnderWater(viewProj: Float32Array | Iterable<number>, runs?: Int32Array | null): void {
    if (this.waterIdxBuf) this.draw(viewProj, runs, true);
  }

  private draw(viewProj: Float32Array | Iterable<number>, runs: Int32Array | null | undefined, wet: boolean): void {
    if (this.indexCount === 0) return; // map too big for Uint16 and no uint-index ext
    const gl = this.gl;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevArrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const prevElemBuf = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    // The scalar pipeline state, from our own shadow of it — reading these eight off the
    // driver is a blocking round-trip to the GPU process and was ~1.1 ms a frame across the
    // overlays. See render/glPipelineState.ts.
    const pipeline = pipelineState(gl);
    const prevPipeline = pipeline.save();
    const prevPolyOffset = gl.isEnabled(gl.POLYGON_OFFSET_FILL);
    // Snapshot EVERY vertex-attrib array's enabled flag. mdx-m3-viewer's terrain/unit
    // passes leave several arrays enabled with NO buffer bound (e.g. slots 5–8). WebGL
    // rejects a drawElements when ANY enabled array lacks a buffer — even arrays our
    // shader never reads — with INVALID_OPERATION, so our fog draw silently failed and
    // NO veil ever painted. We must disable those strays before drawing, then restore
    // the exact enabled state so the viewer's own state cache stays consistent.
    const prevAttribEnabled: boolean[] = [];
    for (let i = 0; i < this.maxAttribs; i++) {
      prevAttribEnabled[i] = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED) as boolean;
    }

    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false); // read the world's depth, don't overwrite it
    gl.disable(gl.CULL_FACE);
    // Slope-scaled depth bias so the near-coplanar fog reliably wins LEQUAL vs terrain.
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(POLYGON_OFFSET_FACTOR, POLYGON_OFFSET_UNITS);
    // Disable every array except the two our shader binds, so no enabled-but-bufferless
    // array left by the viewer trips INVALID_OPERATION on drawElements (see above).
    for (let i = 0; i < this.maxAttribs; i++) {
      if (i !== this.aPos && i !== this.aDark) gl.disableVertexAttribArray(i);
    }
    gl.uniformMatrix4fv(this.uViewProj, false, viewProj as Float32Array);
    gl.uniform3f(this.uFogged, FOG_OF_WAR.FoggedTerrain[1] / 255, FOG_OF_WAR.FoggedTerrain[2] / 255, FOG_OF_WAR.FoggedTerrain[3] / 255);
    gl.uniform1f(this.uExplored, EXPLORED_DARK);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.darkBuf);
    gl.enableVertexAttribArray(this.aDark);
    gl.vertexAttribPointer(this.aDark, 1, gl.FLOAT, false, 0, 0);
    if (wet) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.waterIdxBuf);
      if (this.waterIdxDirty && this.waterIdx) {
        gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.waterIdx);
        this.waterIdxDirty = false;
      }
    } else {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
      if (this.idxDirty) {
        gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, this.idx);
        this.idxDirty = false;
      }
    }
    // Camera culling (docs/terrain-culling.md). The veil is a second mesh the size of the
    // terrain — one quad per cell over the WHOLE map — so it was the biggest full-map sweep
    // left after the ground itself, and it is the same mesh in the same order: the index
    // buffer is built cell row by cell row, six indices apiece, over the same
    // (width-1) × (height-1) grid the cull counts in. So a run of cells IS a run of indices,
    // and the whole of it is a first/count on the draw. No runs (or a caller that does not
    // pass any) draws the lot, exactly as before.
    if (runs && runs.length) {
      const stride = this.indexType === this.gl.UNSIGNED_INT ? 4 : 2;
      for (let i = 0; i < runs.length; i += 2) {
        const cells = runs[i + 1];
        if (cells > 0) gl.drawElements(gl.TRIANGLES, cells * 6, this.indexType, runs[i] * 6 * stride);
      }
    } else {
      gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
    }

    // Restore every touched state so the viewer's cached GL state stays valid.
    gl.useProgram(prevProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuf);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, prevElemBuf);
    setEnabled(gl, gl.BLEND, prevBlend);
    setEnabled(gl, gl.DEPTH_TEST, prevDepthTest);
    setEnabled(gl, gl.CULL_FACE, prevCull);
    setEnabled(gl, gl.POLYGON_OFFSET_FILL, prevPolyOffset);
    pipeline.restore(prevPipeline);
    for (let i = 0; i < this.maxAttribs; i++) {
      if (prevAttribEnabled[i]) gl.enableVertexAttribArray(i);
      else gl.disableVertexAttribArray(i);
    }
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.posBuf);
    gl.deleteBuffer(this.darkBuf);
    gl.deleteBuffer(this.idxBuf);
    if (this.waterIdxBuf) gl.deleteBuffer(this.waterIdxBuf);
    gl.deleteTexture(this.fogTex);
    gl.deleteProgram(this.program);
  }
}

function setEnabled(gl: GL, cap: number, on: boolean): void {
  if (on) gl.enable(cap);
  else gl.disable(cap);
}

function compileShader(gl: GL, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Fog shader compile failed: ${log}`);
  }
  return sh;
}

function compileProgram(gl: GL, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`Fog program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

function createBuffer(gl: GL, target: number, data: ArrayBufferView, usage: number): WebGLBuffer {
  const buf = gl.createBuffer()!;
  gl.bindBuffer(target, buf);
  gl.bufferData(target, data, usage);
  return buf;
}
