// Building ground textures — WC3's "ubersplats": the dirt/foundation decals painted
// on the terrain under buildings and gold mines (issue #12). A building's `uberSplat`
// code (UnitUI.slk) resolves via UberSplatData.slk to a texture + half-width `scale`
// (see src/data/ubersplats.ts). We draw them as our OWN GL pass after viewer.render()
// and BEFORE the fog, exactly like FogOverlay — mdx-m3-viewer renders terrain with no
// shader hook we can reach.
//
// Each splat is a textured quad tessellated over the terrain's OWN corner grid (same
// 128-unit spacing, same corner heights via cornerHeight, same BR–TL diagonal as the
// viewer's terrain and the fog mesh), so the decal is genuinely COPLANAR with the
// ground on flats, slopes, and ramps — no z-fighting. Per-vertex UVs map the splat's
// [center ± scale] box to [0,1]; the fragment shader discards outside that box, so the
// decal is clipped to a clean square regardless of which whole cells we tessellated.
//
// CRUCIAL (same as FogOverlay): mdx-m3-viewer wraps WebGL with a JS-side state cache.
// We change GL state directly, so we snapshot and restore EVERYTHING we touch — else
// the viewer's cache goes stale and it draws the next frame's world with our shader.

import { CELL, cornerHeight, type TerrainData } from "../world/terrain";
import { rangeStyle } from "../game/rangeStyle";
import { pipelineState } from "./glPipelineState";

const VERT_SRC = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec3 aNormal;
uniform mat4 uViewProj;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = aUv;
  vNormal = aNormal;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float; // a range circle is measured in world units out to thousands: a phone's mediump is not enough
#else
precision mediump float;
#endif
uniform sampler2D uTex;
uniform vec3 uTint;
uniform float uAlpha; // whole-splat opacity — a temporary spell splat's Birth/Pause/Decay fade
uniform float uMask;
uniform float uDotted; // 1 = the DOTTED ring (shared control, issue #397)
uniform float uHalf; // ring outer radius in WORLD units (the splat half-width) — for mask mode
uniform float uRange; // a RANGE indicator's radius in world units, 0 = not one (game/rangeIndicator.ts)
uniform float uRangeStyle; // which of its looks
uniform float uLit; // 1 = shaded by the hour, exactly as the ground under it is
uniform vec3 uAmbient;
uniform vec3 uDiffuse;
uniform vec3 uLightDir;
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  // Clip to the splat's [0,1] box: cells we tessellated may spill past it.
  if (vUv.x < 0.0 || vUv.x > 1.0 || vUv.y < 0.0 || vUv.y > 1.0) discard;
  if (uRange > 0.5) {
    // RANGE INDICATOR: procedural like the selection ring below, and deliberately quieter. Every
    // width is in WORLD units, so a reach of 200 and one of 1200 are drawn with the same line.
    vec2 q = (vUv - 0.5) * 2.0 * uHalf;
    float d = length(q);
    float in_ = uRange - d;                     // world units INSIDE the edge (negative = outside)
    float a = 0.0;
    if (uRangeStyle < 1.5) {                    // 1: a hairline
      a = 0.62 * smoothstep(-1.5, 1.5, in_) * (1.0 - smoothstep(3.0, 6.0, in_));
    } else if (uRangeStyle < 2.5) {             // 2: fine dashes, the same length at any radius
      float n = max(12.0, floor(6.2831853 * uRange / 64.0 + 0.5));
      float s = abs(fract(atan(q.y, q.x) / 6.2831853 * n) - 0.5) * 6.2831853 * uRange / n; // units from the dash's middle
      a = 0.8 * smoothstep(-1.5, 1.5, in_) * (1.0 - smoothstep(4.0, 7.0, in_)) * (1.0 - smoothstep(17.0, 20.0, s));
    } else if (uRangeStyle < 3.5) {             // 3: a hairline that fades inward
      float line = 0.5 * smoothstep(-1.5, 1.5, in_) * (1.0 - smoothstep(2.5, 5.5, in_));
      float glow = 0.34 * step(0.0, in_) * pow(1.0 - clamp(in_ / min(130.0, uRange * 0.5), 0.0, 1.0), 2.0);
      a = max(line, glow);
    } else {                                    // 4: a faint disc with an edge
      float line = 0.5 * smoothstep(-1.5, 1.5, in_) * (1.0 - smoothstep(2.5, 5.5, in_));
      a = max(line, 0.12 * smoothstep(-1.5, 1.5, in_));
    }
    if (a < 0.004) discard;
    gl_FragColor = vec4(uTint, a * uAlpha);
    return;
  }
  if (uMask > 0.5) {
    // Selection ring — drawn PROCEDURALLY, not from the BLP. WC3's SelectionCircle BLP is
    // a 2px hairline on an opaque black field, authored for additive blend; painted as a
    // terrain splat it washes out on bright grass (visible only over dark dirt) and dims
    // further with distance (issue #34 f/u). Drawing a clean, thick, fully-opaque uTint
    // band ourselves gives a crisp, high-contrast ring on ANY terrain at a controllable
    // width, while the tessellated geometry still makes it conform to slopes/ramps.
    vec2 p = (vUv - 0.5) * 2.0;                 // [-1,1] — a circle inscribed in the box
    float r = length(p) * uHalf;                // WORLD distance from the ring centre
    // Band width in WORLD units, not a fraction of the radius — otherwise a big building
    // ring (large half-width) looks many times thicker than a unit's. Capped so a huge
    // ring stays a thin border; small units keep their (already-good) proportional width.
    float thick = min(uHalf * 0.16, 8.0);
    float aa = 1.5;                             // soft edge, world units
    float a = smoothstep(uHalf - thick - aa, uHalf - thick + aa, r) * (1.0 - smoothstep(uHalf - aa, uHalf + aa, r));
    // The DOTTED twin: the install's SelectionCircle{Small,Med,Large}Dotted.blp are this band
    // broken into EIGHT arcs, a gap centred on every 45 degrees (one at each compass point and
    // diagonal), about 72% of the circumference lit — measured off the BLPs' own alpha.
    if (uDotted > 0.5) {
      float seg = fract(atan(p.y, p.x) / 0.78539816);   // 0..1 across one 45-degree segment
      float edge = 0.14;                                  // half the gap, as a fraction of a segment
      a *= smoothstep(edge - 0.02, edge + 0.02, seg) * (1.0 - smoothstep(1.0 - edge - 0.02, 1.0 - edge + 0.02, seg));
    }
    if (a < 0.02) discard;
    gl_FragColor = vec4(uTint, a * uAlpha);
    return;
  }
  // Foundation / AoE splats: the texture as-authored, recoloured by uTint (white = as-is).
  vec4 c = texture2D(uTex, vUv);
  if (c.a < 0.01) discard; // skip the fully-transparent margin of the splat texture
  c.rgb *= uTint;
  // A foundation is ground: the terrain shader's own formula (the viewer patch's ground.frag), so a
  // building's dirt goes dark at night with the earth round it.
  if (uLit > 0.5) c.rgb *= clamp(uAmbient + uDiffuse * max(dot(normalize(vNormal), uLightDir), 0.0), 0.0, 1.0);
  gl_FragColor = vec4(c.rgb, c.a * uAlpha);
}`;

// A hair of world lift + a slope-scaled depth bias so the coplanar decal reliably wins
// LEQUAL against the terrain it sits on (mirrors FogOverlay's proven values).
const LIFT = 3;
const POLYGON_OFFSET_FACTOR = -2;
const POLYGON_OFFSET_UNITS = -4;

type GL = WebGLRenderingContext;

/** Loader the scene provides: decode a BLP path to a canvas (or null if absent). */
export type TextureLoader = (path: string) => HTMLCanvasElement | null;

interface SplatEntry {
  posBuf: WebGLBuffer;
  normalBuf: WebGLBuffer;
  uvBuf: WebGLBuffer;
  count: number; // vertex count (non-indexed triangles)
  texture: string; // BLP path (key into the texture cache)
  tint: [number, number, number]; // colour ([1,1,1] = texture unchanged; the ring's colour when `mask`)
  additive: boolean; // ADDITIVE blend vs alpha blend (default)
  mask: boolean; // draw a PROCEDURAL `tint` ring from UV, ignoring the texture (selection rings)
  dotted: boolean; // …broken into the dotted ring's eight arcs (`mask` only)
  range: number; // a range indicator's radius in world units (0 = this is not one)
  unlit: boolean; // an aiming mark, not ground: the hour does not shade it
  half: number; // the splat half-width in world units (ring outer radius, for `mask`)
  alpha: number; // whole-splat opacity (1 = as-authored); driven by setAlpha for fading splats
  /** Withheld from the frame without forgetting the geometry — a building's splat is part of
   *  its IMAGE, so it shows exactly when the building's model does (live or remembered) and
   *  hides with it. Distinct from `remove`: a fogged building still exists; a dead one does
   *  not. Default false; driven per frame by the splat-visibility sync in mapViewer. */
  hidden: boolean;
  /** What the geometry was built from — `add` keeps the buffers when these are all the same. */
  at: { x: number; y: number; scale: number; halfY: number; floor: number | undefined };
}

/** Per-splat options. `tint` recolours the texture (default white), or is the ring
 *  colour when `mask`; `additive` switches to additive blending (default alpha blend);
 *  `mask` draws a procedural ring band from the UV (crisp on any terrain) instead of
 *  sampling the texture — the texture only has to exist so the entry is drawn. */
export interface SplatOptions {
  tint?: [number, number, number];
  additive?: boolean;
  mask?: boolean;
  /** With `mask`: the DOTTED ring — a unit of ours an ally is commanding (issue #397). */
  dotted?: boolean;
  /** A RANGE INDICATOR of this radius in world units: a procedural circle of its own, quieter than
   *  the selection ring. `scale` is then only the square it is drawn in, a little wider than it. */
  range?: number;
  alpha?: number;
  /** An aiming mark (the spell's area circle) keeps its own colours at night; ground does not. */
  unlit?: boolean;
  /**
   * Draw the splat FLAT at this world height instead of conforming to the terrain.
   *
   * For a WALKABLE DESTRUCTIBLE's deck — a bridge, a ramp, one of the platforms a mapmaker
   * builds an upper storey out of (docs/walkable-destructibles.md). The terrain under a bridge
   * is the streambed it spans, so the ordinary corner-by-corner tessellation puts a unit's
   * selection circle in the river, hundreds of units below the planks the unit is standing on.
   * A deck is its own floor and has no terrain corners to follow, so one quad is the whole of
   * it.
   */
  floor?: number;
  /** Half-HEIGHT in world units, for a rectangle: `scale` is then the half-width alone. A
   *  script's `CreateImage` is sizeX × sizeY, where every ubersplat is square. */
  halfY?: number;
}

/** The ground's light at this hour (render/dayNight.ts), as the terrain shader is given it. */
export interface SplatLight {
  ambient: ArrayLike<number>;
  diffuse: ArrayLike<number>;
  direction: ArrayLike<number>;
}

interface CachedTexture {
  canvas: HTMLCanvasElement | null; // decoded once at add time
  tex: WebGLTexture | null; // GL texture, created lazily inside the render pass
}

export class UberSplatOverlay {
  private gl: GL;
  private terrain: TerrainData;
  private loader: TextureLoader;
  private program: WebGLProgram;
  private aPos: number;
  private aUv: number;
  private aNormal: number;
  private uViewProj: WebGLUniformLocation;
  private uTex: WebGLUniformLocation;
  private uTint: WebGLUniformLocation;
  private uAlpha: WebGLUniformLocation;
  private uMask: WebGLUniformLocation;
  private uDotted: WebGLUniformLocation;
  private uHalf: WebGLUniformLocation;
  private uRange: WebGLUniformLocation;
  private uRangeStyle: WebGLUniformLocation;
  private uLit: WebGLUniformLocation;
  private uAmbient: WebGLUniformLocation;
  private uDiffuse: WebGLUniformLocation;
  private uLightDir: WebGLUniformLocation;
  private maxAttribs: number;
  private entries = new Map<string, SplatEntry>();
  private textures = new Map<string, CachedTexture>();

  constructor(gl: GL, terrain: TerrainData, loader: TextureLoader) {
    this.gl = gl;
    this.terrain = terrain;
    this.loader = loader;
    this.maxAttribs = gl.getParameter(gl.MAX_VERTEX_ATTRIBS) as number;
    this.program = compileProgram(gl, VERT_SRC, FRAG_SRC);
    this.aPos = gl.getAttribLocation(this.program, "aPos");
    this.aUv = gl.getAttribLocation(this.program, "aUv");
    this.aNormal = gl.getAttribLocation(this.program, "aNormal");
    this.uViewProj = gl.getUniformLocation(this.program, "uViewProj")!;
    this.uTex = gl.getUniformLocation(this.program, "uTex")!;
    this.uTint = gl.getUniformLocation(this.program, "uTint")!;
    this.uAlpha = gl.getUniformLocation(this.program, "uAlpha")!;
    this.uMask = gl.getUniformLocation(this.program, "uMask")!;
    this.uDotted = gl.getUniformLocation(this.program, "uDotted")!;
    this.uHalf = gl.getUniformLocation(this.program, "uHalf")!;
    this.uRange = gl.getUniformLocation(this.program, "uRange")!;
    this.uRangeStyle = gl.getUniformLocation(this.program, "uRangeStyle")!;
    this.uLit = gl.getUniformLocation(this.program, "uLit")!;
    this.uAmbient = gl.getUniformLocation(this.program, "uAmbient")!;
    this.uDiffuse = gl.getUniformLocation(this.program, "uDiffuse")!;
    this.uLightDir = gl.getUniformLocation(this.program, "uLightDir")!;
  }

  has(id: string | number): boolean {
    return this.entries.has(String(id));
  }

  /** Add (or replace) a splat centred at world (x, y): a `2*scale`-wide square of
   *  `texture`, tessellated over the terrain cells it overlaps. Cheap — a building
   *  splat covers only a handful of cells. */
  add(id: string | number, x: number, y: number, scale: number, texture: string, opts?: SplatOptions): void {
    const key = String(id);
    const halfY = opts?.halfY ?? scale;
    const floor = opts?.floor;
    // The same square at the same place is the same geometry — the terrain's heights never
    // change in a match (RtsController.floorEpoch says why) — so only the look is replaced. A
    // selection ring is re-added every frame, and this was two GL buffers made and deleted per
    // ring per frame (issue #392).
    const prev = this.entries.get(key);
    if (prev && prev.at.x === x && prev.at.y === y && prev.at.scale === scale && prev.at.halfY === halfY && prev.at.floor === floor) {
      prev.texture = texture;
      prev.tint = opts?.tint ?? [1, 1, 1];
      prev.additive = opts?.additive ?? false;
      prev.mask = opts?.mask ?? false;
      prev.dotted = opts?.dotted ?? false;
      prev.range = opts?.range ?? 0;
      prev.unlit = opts?.unlit ?? false;
      prev.half = scale;
      prev.alpha = opts?.alpha ?? 1;
      prev.hidden = false;
      if (!this.textures.has(texture)) this.textures.set(texture, { canvas: this.loader(texture), tex: null });
      return;
    }
    this.remove(key); // drop any prior geometry for this id
    const { pos, uv, normal, count } = this.buildGeometry(x, y, scale, halfY, floor);
    if (count === 0) return;
    const gl = this.gl;
    const posBuf = createBuffer(gl, gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    const uvBuf = createBuffer(gl, gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
    const normalBuf = createBuffer(gl, gl.ARRAY_BUFFER, normal, gl.STATIC_DRAW);
    this.entries.set(key, { posBuf, uvBuf, normalBuf, count, texture, tint: opts?.tint ?? [1, 1, 1], additive: opts?.additive ?? false, mask: opts?.mask ?? false, dotted: opts?.dotted ?? false, range: opts?.range ?? 0, unlit: opts?.unlit ?? false, half: scale, alpha: opts?.alpha ?? 1, hidden: false, at: { x, y, scale, halfY, floor } });
    // Decode the BLP once (synchronous); the GL texture is uploaded lazily in render().
    if (!this.textures.has(texture)) {
      this.textures.set(texture, { canvas: this.loader(texture), tex: null });
    }
  }

  /** Re-fade an existing splat without rebuilding its geometry (a spell splat's
   *  Birth/Pause/Decay envelope, ticked per frame). */
  setAlpha(id: string | number, alpha: number): void {
    const e = this.entries.get(String(id));
    if (e) e.alpha = alpha;
  }

  /** Recolour an existing splat without rebuilding it (a script's ubersplat, whose row
   *  envelope moves its colour as well as its alpha; SetImageColor). */
  setTint(id: string | number, tint: [number, number, number]): void {
    const e = this.entries.get(String(id));
    if (e) e.tint = tint;
  }

  /** Show or withhold a splat without forgetting it (see `SplatEntry.hidden`). Idempotent
   *  and cheap — a flag flip, no geometry work — so a per-frame visibility sync may call it
   *  for every building splat every frame. */
  setVisible(id: string | number, visible: boolean): void {
    const e = this.entries.get(String(id));
    if (e) e.hidden = !visible;
  }

  remove(id: string | number): void {
    const key = String(id);
    const e = this.entries.get(key);
    if (!e) return;
    this.gl.deleteBuffer(e.posBuf);
    this.gl.deleteBuffer(e.uvBuf);
    this.gl.deleteBuffer(e.normalBuf);
    this.entries.delete(key);
  }

  /** Prune splats whose id no longer passes `alive` (a destroyed sim building).
   *  Only the caller's tracked ids should be passed as `managed`. */
  reconcile(managed: Iterable<string | number>, alive: (id: string | number) => boolean): void {
    for (const id of managed) {
      if (this.entries.has(String(id)) && !alive(id)) this.remove(id);
    }
  }

  /** Tessellate a splat's square over the terrain corner grid it covers. Each corner
   *  sits at the terrain's own height (cornerHeight·CELL) so the decal is coplanar
   *  with the ground; UVs map the [center ± scale] box to [0,1]. Non-indexed tris,
   *  BR–TL diagonal to match the viewer's terrain + the fog mesh. */
  private buildGeometry(cx: number, cy: number, scale: number, halfY: number, floor?: number): { pos: Float32Array; uv: Float32Array; normal: Float32Array; count: number } {
    // A splat on a DECK follows no terrain: one quad at the deck's own height (see
    // SplatOptions.floor). Same two triangles and the same UV box as a cell of the
    // tessellation below, so nothing downstream can tell the two apart.
    if (floor !== undefined) {
      const z = floor + LIFT;
      const x0 = cx - scale, x1 = cx + scale, y0 = cy - halfY, y1 = cy + halfY;
      return {
        pos: new Float32Array([x0, y0, z, x1, y0, z, x0, y1, z, x1, y0, z, x1, y1, z, x0, y1, z]),
        uv: new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]),
        normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        count: 6,
      };
    }
    const { width, height, centerOffset, corners } = this.terrain;
    const ox = centerOffset[0];
    const oy = centerOffset[1];
    const minX = cx - scale;
    const minY = cy - halfY;
    const spanX = 2 * scale;
    const spanY = 2 * halfY;
    // Corner-grid cell range overlapping the box (clamped to the map).
    const gx0 = clamp(Math.floor((minX - ox) / CELL), 0, width - 2);
    const gx1 = clamp(Math.ceil((cx + scale - ox) / CELL), gx0 + 1, width - 1);
    const gy0 = clamp(Math.floor((minY - oy) / CELL), 0, height - 2);
    const gy1 = clamp(Math.ceil((cy + halfY - oy) / CELL), gy0 + 1, height - 1);

    const cellsX = gx1 - gx0;
    const cellsY = gy1 - gy0;
    const pos = new Float32Array(cellsX * cellsY * 6 * 3);
    const uv = new Float32Array(cellsX * cellsY * 6 * 2);
    const normal = new Float32Array(cellsX * cellsY * 6 * 3);
    let pi = 0;
    let ui = 0;
    // The slope the terrain shader lights by: the RAW ground height, never a cliff's layer.
    const raw = (gxi: number, gyi: number): number => corners[clamp(gyi, 0, height - 1) * width + clamp(gxi, 0, width - 1)].groundHeight;
    const cw = (gxi: number, gyi: number): number => cornerHeight(corners[gyi * width + gxi]) * CELL + LIFT;
    const emit = (gxi: number, gyi: number): void => {
      const wx = ox + gxi * CELL;
      const wy = oy + gyi * CELL;
      normal[pi] = raw(gxi - 1, gyi) - raw(gxi + 1, gyi);
      normal[pi + 1] = raw(gxi, gyi - 1) - raw(gxi, gyi + 1);
      normal[pi + 2] = 2;
      pos[pi++] = wx;
      pos[pi++] = wy;
      pos[pi++] = cw(gxi, gyi);
      uv[ui++] = (wx - minX) / spanX;
      uv[ui++] = (wy - minY) / spanY;
    };
    for (let gy = gy0; gy < gy1; gy++) {
      for (let gx = gx0; gx < gx1; gx++) {
        // faces [BL, BR, TL, BR, TR, TL] — same split as terrain.ts / fogOverlay.
        emit(gx, gy); emit(gx + 1, gy); emit(gx, gy + 1);
        emit(gx + 1, gy); emit(gx + 1, gy + 1); emit(gx, gy + 1);
      }
    }
    return { pos, uv, normal, count: cellsX * cellsY * 6 };
  }

  /** Draw all splats. Call every frame AFTER the viewer renders the world and BEFORE
   *  the fog (so the fog veil dims the decals like the ground). No-op if empty. `light` is
   *  the ground's at this hour; null draws every splat as its texture is. */
  render(viewProj: Float32Array | Iterable<number>, light: SplatLight | null = null): void {
    if (this.entries.size === 0) return;
    const gl = this.gl;
    const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
    const prevArrayBuf = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    const prevBlend = gl.isEnabled(gl.BLEND);
    const prevDepthTest = gl.isEnabled(gl.DEPTH_TEST);
    const prevCull = gl.isEnabled(gl.CULL_FACE);
    // The scalar pipeline state, from our own shadow of it — reading these eight off the
    // driver is a blocking round-trip to the GPU process and was ~1.1 ms a frame across the
    // overlays. See render/glPipelineState.ts.
    const pipeline = pipelineState(gl);
    const prevPipeline = pipeline.save();
    const prevPolyOffset = gl.isEnabled(gl.POLYGON_OFFSET_FILL);
    const prevActiveTex = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
    gl.activeTexture(gl.TEXTURE0);
    const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    // Snapshot every vertex-attrib array's enabled flag — the viewer leaves strays
    // enabled with no buffer bound, which trips INVALID_OPERATION on our draw (see
    // FogOverlay). Disable all but ours, then restore exactly.
    const prevAttribEnabled: boolean[] = [];
    for (let i = 0; i < this.maxAttribs; i++) {
      prevAttribEnabled[i] = gl.getVertexAttrib(i, gl.VERTEX_ATTRIB_ARRAY_ENABLED) as boolean;
    }

    gl.useProgram(this.program);
    gl.enable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(false); // sit on the world's depth, don't overwrite it (units stay in front)
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(POLYGON_OFFSET_FACTOR, POLYGON_OFFSET_UNITS);
    for (let i = 0; i < this.maxAttribs; i++) {
      if (i !== this.aPos && i !== this.aUv && i !== this.aNormal) gl.disableVertexAttribArray(i);
    }
    gl.uniformMatrix4fv(this.uViewProj, false, viewProj as Float32Array);
    gl.uniform1i(this.uTex, 0);
    gl.enableVertexAttribArray(this.aPos);
    gl.enableVertexAttribArray(this.aUv);
    gl.enableVertexAttribArray(this.aNormal);
    if (light) {
      gl.uniform3f(this.uAmbient, light.ambient[0], light.ambient[1], light.ambient[2]);
      gl.uniform3f(this.uDiffuse, light.diffuse[0], light.diffuse[1], light.diffuse[2]);
      gl.uniform3f(this.uLightDir, light.direction[0], light.direction[1], light.direction[2]);
    }

    for (const e of this.entries.values()) {
      if (e.hidden || e.alpha <= 0) continue; // fog-withheld, or fully faded out
      const tex = this.resolveTexture(e.texture);
      if (!tex) continue; // texture missing/undecodable — skip
      // Per-entry blend: additive for glowing selection rings, alpha for foundation
      // decals. SRC_ALPHA on both so the texture's alpha still shapes the mark.
      if (e.additive) gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      else gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform3fv(this.uTint, e.tint);
      gl.uniform1f(this.uAlpha, e.alpha);
      gl.uniform1f(this.uMask, e.mask ? 1 : 0);
      gl.uniform1f(this.uDotted, e.dotted ? 1 : 0);
      gl.uniform1f(this.uHalf, e.half);
      gl.uniform1f(this.uRange, e.range);
      if (e.range > 0) gl.uniform1f(this.uRangeStyle, rangeStyle());
      gl.uniform1f(this.uLit, light && !e.unlit && !e.additive ? 1 : 0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bindBuffer(gl.ARRAY_BUFFER, e.posBuf);
      gl.vertexAttribPointer(this.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, e.uvBuf);
      gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, e.normalBuf);
      gl.vertexAttribPointer(this.aNormal, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, e.count);
    }

    // Restore everything we touched so the viewer's cached GL state stays valid.
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActiveTex);
    gl.useProgram(prevProgram);
    gl.bindBuffer(gl.ARRAY_BUFFER, prevArrayBuf);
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

  /** Lazily upload a decoded BLP canvas to a GL texture (inside render's saved state).
   *  Returns null if the BLP was absent/undecodable. */
  private resolveTexture(path: string): WebGLTexture | null {
    const cached = this.textures.get(path);
    if (!cached || !cached.canvas) return null;
    if (cached.tex) return cached.tex;
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cached.canvas);
    // Mipmap only power-of-two textures — WebGL1 rejects generateMipmap on NPOT.
    // WC3 splat BLPs are POT (e.g. 256²), but guard so an odd one still renders.
    const pot = isPow2(cached.canvas.width) && isPow2(cached.canvas.height);
    if (pot) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    cached.tex = tex;
    return tex;
  }

  dispose(): void {
    const gl = this.gl;
    for (const e of this.entries.values()) {
      gl.deleteBuffer(e.posBuf);
      gl.deleteBuffer(e.uvBuf);
      gl.deleteBuffer(e.normalBuf);
    }
    this.entries.clear();
    for (const t of this.textures.values()) if (t.tex) gl.deleteTexture(t.tex);
    this.textures.clear();
    gl.deleteProgram(this.program);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function isPow2(n: number): boolean {
  return (n & (n - 1)) === 0;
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
    throw new Error(`UberSplat shader compile failed: ${log}`);
  }
  return sh;
}

function compileProgram(gl: GL, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`UberSplat program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

function createBuffer(gl: GL, target: number, data: ArrayBufferView, usage: number): WebGLBuffer {
  const buf = gl.createBuffer()!;
  gl.bindBuffer(target, buf);
  gl.bufferData(target, data, usage);
  return buf;
}
