import type { Options } from "../data/options";
import { stageAspect, stageSize } from "../ui/stage";
import { setFixedMenuAspect } from "../ui/widescreen";
import { mobilePerf, perfFlag } from "./mobilePerf";

/** The tallest world buffer a phone draws (see renderSize). */
export const PHONE_RENDER_HEIGHT = 720;

// The Video panel, wired to the engine (issue #81 follow-up).
//
// `src/data/options.ts` is the MODEL — the table of settings and their persistence. This is the
// APPLIER for the video half: it turns the stored strings into the handful of numbers the
// renderer and the vendored mdx-m3-viewer actually read, and it is the one place that says what
// each setting means here. The sound half's equivalent is `applyAudioOptions`.
//
// WHERE THE SETTINGS COME FROM. The screen is the game's own `UI\FrameDef\Glue\OptionsMenu.fdf`,
// so the list and the labels are not ours to choose: the FDF names each dropdown's MenuItems
// (`LOW_MODELS`/`MEDIUM_MODELS`/`HIGH_MODELS`, `LOW_ANIM`…, `LOW_TEXTURES`…, `LOW_PARTICLES`…,
// `LOW_LIGHTS`…, and plain `OFF`/`ON` for the two switches), and GlobalStrings.fdf gives each of
// those the same three words. Two rows of that panel are worth knowing about:
//
//   • `COLON_SHADOWS` is **"Unit Shadows:"**, not "Shadows:". It governs the shadows that belong
//     to MODELS — units and buildings — and not the baked `war3map.shd` layer, which is part of
//     how the ground looks and stays on at every setting (docs/lighting.md).
//   • The Spell Detail row is **commented out** in the shipped 1.30.4 FDF (OptionsMenu.fdf, the
//     `SpellFilterMenu` block), so the game has no such control and neither do we.
//
// WHAT IS THE GAME'S AND WHAT IS OURS. Nothing in the install describes what a quality rung DOES
// — these were engine settings, not data — with exactly one exception, noted at PARTICLE_SCALE.
// Every other number here is OURS, chosen for this renderer, and says so.

export type Quality = "low" | "medium" | "high";

/** Everything the Video panel decides, parsed out of the stored option values. */
export interface VideoSettings {
  /** The rung the world is drawn at, as its 16:9 size in device pixels. The HEIGHT is what is
   *  drawn; the width follows the stage's aspect (`renderSize`), so it is this only at 16:9. */
  renderWidth: number;
  renderHeight: number;
  modelDetail: Quality;
  animQuality: Quality;
  textureQuality: Quality;
  particles: Quality;
  lights: Quality;
  /** "Unit Shadows" — the model shadow decals (units AND buildings). */
  unitShadows: boolean;
  occlusion: boolean;
  /** 0–100, 50 = unchanged. */
  gamma: number;
  /** "Antialiasing" — multisample the match's world canvas. A WebGL CONTEXT attribute, so it is
   *  read when a match makes its context (`antialiasing`) and a change lands on the next one. */
  antialias: boolean;
}

/**
 * The two numbers the VENDORED VIEWER has to see, published on a global.
 *
 * mdx-m3-viewer is JavaScript we do not own and cannot import our modules into, and both of
 * these are read from deep inside it — one from the BLP texture handler as a texture is
 * uploaded, one from the particle emitter's per-frame emission step. A global is the whole of
 * the coupling, it is read defensively at both ends, and the two hunks that read it are in
 * `patches/mdx-m3-viewer@5.12.0.patch` under the same name as this interface.
 */
export interface VideoBridge {
  /** Emission-rate multiplier for MDX particle emitters. 1 = the viewer's stock rate. */
  particleScale: number;
  /** Mipmap levels to drop from the top of a BLP's chain as it is uploaded. 0 = full size. */
  textureMipDrop: number;
  /**
   * Does the match's world viewer take the SHARED-SKELETON path (`SHARED_POSES` — every rung):
   * a pose composed in the instance's own space, cached per (model, clip, `poseBucket`) and worn
   * by every instance at that point of that clip, with the instance's matrix applied in the
   * shader. Profiled at 257 units, the MDX node walk was ~41% of all CPU against ~7% for the
   * drawing; this path takes most of that walk away. The cache and the reasoning live at the top
   * of `viewer/handlers/mdx/modelinstance.js` in the patch. False is the old per-instance walk,
   * kept so the two can be measured against each other.
   */
  sharedPoses: boolean;
  /**
   * How often a shared pose is SAMPLED, in ms of animation time — the one dial Animation Quality
   * turns (`POSE_BUCKET_MS`: 1/240 s on High, 1/60 on Medium, 1/30 on Low).
   */
  poseBucket: number;
  /** How much the shared poses may hold, in bytes (`OW3_POSE_BUDGET` in the viewer patch when
   *  absent). A measuring knob. */
  poseBudget?: number;
  /** Poses every clip on every frame, `steadyPose` or not — the A/B switch for it. */
  noSteadyPose?: boolean;
  /**
   * Animation Quality: Low's distance LOD (`POSE_LOD_MS`), or null on the rungs without one: an
   * instance farther than `r` from the camera's focus (`x`, `y`) refreshes its shared pose at
   * most every `ms` of its own clock. `aimPoseLod` moves the focus every frame. Read by
   * `ow3LodSkip` in the viewer patch.
   */
  poseLod: { x: number; y: number; r: number; ms: number } | null;
  /**
   * Model Detail: the instance DEPTH (distance in front of the camera) past which a model is drawn
   * at its first and its second simplified level (`MODEL_LOD`), or null on High — read by
   * `ow3LodLevel` in the viewer patch's batchgroup.js. `aimModelLod` rescales both every frame.
   */
  modelLod: { near: number; far: number } | null;
  /** Makes a geoset's detail levels as the world viewer loads it (render/modelLod.ts), or absent
   *  until the simplifier is ready. Read by setupgeosets.js in the viewer patch, which hands over
   *  each vertex's binding too: its matrix group (`groups`) or an HD model's bones and weights
   *  (`skin`, eight bytes a vertex), and its texture coordinates (`uvs`) where its first layer is
   *  not opaque, since a texture that slides there moves a hole. */
  lodBuild?: (
    faces: Uint16Array,
    positions: Float32Array,
    size: number,
    groups?: Uint8Array,
    skin?: Uint8Array,
    uvs?: Float32Array,
  ) => Uint16Array[] | null;
}

const bridge = (): VideoBridge => {
  const g = globalThis as { __OW3_VIDEO__?: VideoBridge };
  return (g.__OW3_VIDEO__ ??= { particleScale: 1, textureMipDrop: 0, sharedPoses: true, poseBucket: POSE_BUCKET_MS.high, poseLod: null, modelLod: null });
};

/** The bridge, for the modules that hang a hook on it (render/modelLod.ts). */
export const videoBridge = bridge;

/**
 * The shared pose bucket per rung, in ms of animation time — how often a clip is SAMPLED. OURS.
 *
 * Every rung takes the shared-skeleton path now (`SHARED_POSES`), and this is the whole of what
 * separates them there: High samples finer than any display draws (1/240 s, so a 144 Hz or a
 * 240 Hz screen sees a new pose every frame and the animation reads as exact — the bone matrices
 * agree with the per-instance path to ≤0.001 world units on a bucket boundary), Medium at 60 Hz
 * and Low at 30 Hz, which is about the rate an MDX's tracks are authored at.
 *
 * What the buckets are NOT is a speed dial, and that is measured rather than assumed. The saving
 * was expected to come from sharing — instances of one model at one point of one clip taking one
 * pose — and it barely does: in a 300-unit brawl on Bleach vs One Piece (370 models on screen,
 * every clip desynchronised) the animation cost 14.5 ms a frame on the old exact path and 5.2–5.6 ms
 * here at EVERY bucket from 1/144 s to 1/30 s. It is the path itself that is cheap — a pose
 * composed in the instance's own space, with the instance's matrix applied in the shader
 * (`u_instance`), so a unit that moves no longer forces its whole skeleton to be recomposed. Finer
 * buckets only mean fewer cache hits, which cost next to nothing. (15 Hz was worth ~4% more when
 * it was last tried — docs/perf-research.md.)
 */
const POSE_BUCKET_MS: Record<Quality, number> = { high: 1000 / 240, medium: 1000 / 60, low: 1000 / 30 };

/**
 * Animation Quality: Low's distance LOD — how often a unit OUTSIDE the middle of the screen
 * refreshes its pose, in ms of its own animation clock (0 = never skipped). OURS.
 *
 * The rungs above differ only in how often a pose is sampled, which turned out to cost nothing
 * either way, so this is what makes Low a real saving rather than a choppier High: inside
 * `POSE_LOD_RADIUS` of the camera's focus a unit animates as Low always did (30 Hz poses); past
 * it, at 15 Hz. It can skip the skeleton outright because on the shared path a unit's POSITION is
 * not in its bones (the instance matrix places it, in the shader), so a skipped refresh steps a
 * clip and never stops a body; its emitters, sounds and attached models are still placed every
 * frame (`ow3LodSkip` / `ow3WorkObjectNodes` in the viewer patch). Measured in a 300-unit brawl
 * on Bleach vs One Piece (~430 models on screen): Low 7.4 ms of animation a frame, 4.7 ms with the
 * outer half refreshed every 4th frame, 3.2 ms with everything past 400 units every 4th.
 */
const POSE_LOD_MS: Record<Quality, number> = { high: 0, medium: 0, low: 1000 / 15 };

/**
 * How often a STEADY clip refreshes its pose, in ms of its own clock, on every rung. OURS.
 *
 * Late in a long match most of what is animated is not units: twenty minutes into Test of Balance
 * ~30 corpses lay about and ~40 buff models looped at the heroes' feet, against ~30 units — and a
 * corpse cost exactly what a living unit did. Neither is worth a pose a frame:
 *
 *   corpse — once it has FALLEN. The Death clip plays in full; after it, flesh takes tens of
 *            seconds to rot and bones do not move at all.
 *   effect — a buff's or a script's model in its looping Stand. Its Birth and its Death are the
 *            flash the player looks at, and play in full. 30 Hz is about the rate an MDX's tracks
 *            are authored at.
 *
 * Only the skeleton steps. Where the model stands, its particles and what hangs on it are placed
 * every frame (`ow3LodSkip` in the viewer patch), and a clip at a fixed step has few enough poses
 * that every copy of the model shares them (`ow3SteadyFrame`). Both are whole multiples of every
 * rung's `POSE_BUCKET_MS`.
 */
const STEADY_POSE_MS = { corpse: 1000 / 15, effect: 1000 / 30 } as const;

/**
 * With more units than this on screen, only HEROES still blend from one clip into the next; the
 * rest cut (docs/video-options.md, "Blending in a crowd"). A portrait is a viewer of its own and
 * always blends. The number is the developer's pick, not the game's.
 *
 * A blending body is the dear kind: it is between two clips, so its skeleton is its own and the
 * page works out every bone of it, where any other body reads its clip off the graphics card.
 */
export const BLEND_CROWD = 50;

/** The clip `inst` has just been given is a steady one — call it after `setSequence`, which is
 *  also what ends it: the next clip is posed in full again. */
export function steadyPose(inst: object, kind: keyof typeof STEADY_POSE_MS): void {
  (inst as { ow3PoseMs?: number }).ow3PoseMs = STEADY_POSE_MS[kind];
}

/**
 * How far from the camera's focus a unit still animates in full on Low, as a fraction of the
 * camera's DISTANCE — so zooming out widens the full-rate middle with the view rather than
 * shrinking it to a dot. OURS: at the default 1650 that is ~580 units, about the middle half of
 * the screen's width at the focus.
 */
const POSE_LOD_RADIUS = 0.35;

/**
 * Model Detail: where each rung starts drawing a model at its simplified levels
 * (render/modelLod.ts), in CAMERA DISTANCES of instance depth — so a zoom keeps the same part of
 * the SCREEN at each level, as `POSE_LOD_RADIUS` does for animation. Null = always as authored.
 * OURS. At the default camera the focus is ~1 distance deep and the near edge of the screen ~0.75:
 *
 *   High   — the authored mesh everywhere (the default, and the game's look).
 *   Medium — level 1 past the focus: the top half of the screen, where its 0.75 % error bound is
 *            under a pixel.
 *   Low    — level 1 everywhere, level 2 past the focus.
 */
const MODEL_LOD: Record<Quality, { near: number; far: number } | null> = {
  high: null,
  medium: { near: 1, far: Infinity },
  low: { near: 0, far: 1 },
};

/** What OpenWar3 has always rendered at, and what `ui/stage.ts` calls the game frame. */
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;

const DEFAULTS: VideoSettings = {
  renderWidth: DEFAULT_WIDTH,
  renderHeight: DEFAULT_HEIGHT,
  modelDetail: "high",
  animQuality: "high",
  textureQuality: "high",
  particles: "high",
  lights: "high",
  unitShadows: true,
  occlusion: true,
  gamma: 46, // the Options default (data/options.ts) — the developer's pick, off the untouched 50
  antialias: true,
};

let current: VideoSettings = { ...DEFAULTS };

/** The settings in force. Read this per frame — it is a plain object, not a lookup. */
export function videoSettings(): VideoSettings {
  return current;
}

// ---------------------------------------------------------------------------
// The ladders. One per setting that costs something, each with its reasoning.
// ---------------------------------------------------------------------------

/**
 * Mip levels dropped from the top of every BLP as it is uploaded — so "Low" is a quarter-width
 * texture and a SIXTEENTH of the memory. OURS: the rungs are a mip apiece because that is the
 * only free downscale a mipmapped BLP offers (the levels are already in the file; dropping one
 * costs nothing but the upload we skip). Textures with a single level, or non-power-of-two ones,
 * have no chain to climb and are uploaded whole at every setting.
 *
 * Applies as a texture is LOADED, so a change reaches the next map rather than the one on screen.
 */
const MIP_DROP: Record<Quality, number> = { high: 0, medium: 1, low: 2 };

/**
 * Particle emission multiplier, on top of the rate the MDX author wrote.
 *
 * THIS ONE IS THE GAME'S, at the top rung. mdx-m3-viewer's `geometryemitterfuncs.js` records the
 * observation in its own source — *"The game scales the emission rate of particle emitters
 * depending on the particles setting. High seems to double the emission"* — and ships
 * `SETTING_PARTICLES_HIGH = 2`, which every emitter object multiplies its authored rate by. So
 * the authored rate IS Warcraft III's Medium, and High is twice it. We keep that hard-wired 2
 * and scale it here, which makes `high` = 2× authored (what OpenWar3 has always drawn) and
 * `medium` = 1× authored (the game's own middle rung). `low` at a quarter is OURS: the game has
 * a third rung and nothing we have says what it is worth.
 */
const PARTICLE_SCALE: Record<Quality, number> = { high: 1, medium: 0.5, low: 0.25 };

/**
 * How many frames apart the map's widgets are asked whether their stand animation has run out
 * (`Widget.update` — see the anim phase in mapViewer.ts). OURS.
 *
 * This is the honest reach of "Animation Quality" in this engine, and it is smaller than it
 * sounds it should be. The expensive half of animating a model — the skeleton walk and the
 * per-instance bone-texture upload — CANNOT be strided here, because the sim moves a unit by
 * writing its position onto the instance and the bone matrices are what carry that position to
 * the screen: an instance whose animation is skipped is an instance that stops moving. So what
 * is strided is the part that is purely idle bookkeeping — a scan over every doodad and every
 * map-placed unit, thousands of them on a big map, asking a question that is almost always "no".
 * At `low` a finished tree sway waits up to four frames for its next one, which is invisible;
 * decimating the skeletons themselves needs the moved-instance problem solved first.
 */
const ANIM_STRIDE: Record<Quality, number> = { high: 1, medium: 2, low: 4 };

/**
 * Whether a rung takes the SHARED-SKELETON path (`VideoBridge.sharedPoses`) — every rung. OURS.
 *
 * It used to be Low's alone, on the belief that what made it cheap was the 30 Hz stepping, and so
 * High and Medium paid the old per-instance node walk for "exact" animation. The cost of the path
 * turned out not to depend on the stepping at all (see `POSE_BUCKET_MS`), and the path is exact up
 * to the bucket — the per-instance and the shared matrices agree to ≤0.001 world units across the
 * stock heroes, creeps and buildings and a custom map's own models. So every rung takes it, and
 * what a rung chooses is the bucket. Two cases still sample for themselves, as they always did:
 * an instance in the middle of a cross-fade between two clips (the fade mixes in a snapshot only
 * it has), and a model with a `dontInherit*` node (`ow3SkeletonShareable` in the viewer patch).
 * Only the match's world viewer opts in (`viewer.ow3SharePoses`); a portrait or a menu backdrop
 * keeps the per-instance path.
 *
 * The flag stays so the old path can be measured against it (`__OW3_VIDEO__.sharedPoses = false`
 * in a running match).
 */
const SHARED_POSES: Record<Quality, boolean> = { high: true, medium: true, low: true };

/**
 * Point lights uploaded to the shader. OURS.
 *
 * The reach is narrow and worth stating: the only dynamic lights OpenWar3 has are the `LITE`
 * omni lights the GLUE screens' own backdrop models carry (docs/lighting.md — the menus are lit
 * by the diorama, the world is lit by its tileset's day/night pair). So this dials the main menu
 * and the screens behind it, where a weak machine is also asked to draw a 3D scene, and does
 * nothing to a match. `high` is the shader's own ceiling; `low` keeps the ambient term, which is
 * the screen's, and drops the points.
 */
const MAX_LIGHTS: Record<Quality, number> = { high: 8, medium: 4, low: 0 };

/** Whether the NEXT world context a match makes is multisampled (`VideoSettings.antialias`).
 *  Asked once per match, as its canvas gets its context (render/mapViewer.ts). */
export function antialiasing(): boolean {
  return current.antialias;
}

const quality = (v: unknown, fallback: Quality): Quality =>
  v === "low" || v === "medium" || v === "high" ? v : fallback;

/** "1280x720" → [1280, 720]. Anything else — an older store, a hand-edited one — is the
 *  default, which is the size the game rendered at before this option existed. */
function resolution(v: unknown): [number, number] {
  const m = typeof v === "string" ? /^(\d{3,5})x(\d{3,5})$/.exec(v) : null;
  return m ? [Number(m[1]), Number(m[2])] : [DEFAULT_WIDTH, DEFAULT_HEIGHT];
}

/**
 * The size the world's canvas should be, in device pixels — Options → Video → Resolution.
 *
 * THIS IS THE ONE VIDEO SETTING A WEAK GPU CARES MOST ABOUT, and the reason is that it is the
 * only one that changes how many PIXELS are drawn. Every other rung on the panel takes work off
 * the CPU or off the vertex path; this one divides the fill rate, the overdraw of every
 * translucent pass over the world, and the fog veil and weather that cover the screen. 1280×720
 * is 2.25× fewer pixels than 1080p and 800×450 is 5.8× fewer.
 *
 * It costs no framing at all, which is why it can be a plain number rather than a compromise:
 * the buffer is scaled into the stage by CSS, so the camera sees exactly the same world however
 * small this is (ui/stage.ts). The HUD is DOM and is not in this buffer, so it stays sharp at
 * every rung.
 *
 * A rung is named by its 16:9 size, and what it really fixes is the HEIGHT: the stage takes the
 * window's aspect from 4:3 up (issue #151, PR #326), and the buffer has to take the same one or
 * the world is drawn stretched — so "1920 x 1080" on a 4:3 screen draws 1440 × 1080. The lens is
 * vertical, so the height is the dimension that decides how sharp the world is.
 *
 * AND IT REACHES THE WORLD ONLY. There was a prototype here that pushed the same factor onto
 * the DOM interface — laying `#ui` out at `f` of its box and scaling it back up by `1/f`, so
 * the console coarsened with the terrain the way it did in 2003, when the whole frame went
 * through one back buffer. It is gone: the HUD already sizes itself off the viewport (every
 * length in it is `calc(var(--stage-h) * k)` — ui/hud.ts `uiPx`), so it holds its shape on a
 * small screen without being told to, and a second scale on top of that was one authority too
 * many over the same lengths. A rung here changes how many pixels the WORLD is drawn into,
 * and nothing else.
 *
 * NEVER MORE PIXELS THAN THE SCREEN SHOWS. The rung is a CEILING: the height is held to the
 * stage's own height in DEVICE pixels, because a buffer taller than the box it is scaled into
 * is drawn in full and then thrown away by the downscale. That is exactly the machine this
 * setting exists for — a 1366×768 laptop on Intel HD Graphics drew the default 1920×1080 world
 * (2.0× the pixels its panel has, multisampled) and shrank it, for a picture no sharper than
 * drawing 768 lines in the first place (a friend's i5-6300U / HD 520, 25 fps at the start of a
 * 1v1). A HiDPI screen is unaffected: its stage is already that many device pixels tall.
 */
export function renderSize(): { width: number; height: number } {
  // A PHONE draws the world 720 lines tall at most (render/mobilePerf.ts): its GPU fills a
  // 1080-line buffer at its limit, and each new back buffer of that size the browser allocates
  // cost its GPU thread ~20 ms (Galaxy A51: 42–45 fps at 1080, 54–58 at 720 in the same Mini RPG
  // scene). The interface is DOM and stays sharp. `fullres` lifts it for A/B runs.
  const phoneCap = mobilePerf() && !perfFlag("fullres") ? PHONE_RENDER_HEIGHT : Infinity;
  const height = Math.min(current.renderHeight, screenHeight(), phoneCap, perfFlag("res720") || perfFlag("lowres") ? 720 : Infinity);
  return { width: Math.round(height * stageAspect()), height };
}

/** The stage's height in DEVICE pixels — the most lines a world buffer can usefully hold. No
 *  window is a headless test, which is told the stage is as tall as any rung. */
function screenHeight(): number {
  if (typeof window === "undefined") return Infinity;
  const { h } = stageSize();
  if (!(h > 0)) return Infinity; // a window with no size yet (or a test's stub) caps nothing
  return Math.max(1, Math.round(h * (window.devicePixelRatio || 1)));
}

/**
 * The same setting as a FACTOR, for the canvases that are sized by their own CSS box rather
 * than to the game frame — the glue screens' 3D scene, which fills the window at whatever shape
 * the window is. 1080p is 1, so the default changes nothing there either.
 */
export function renderScale(): number {
  return current.renderHeight / DEFAULT_HEIGHT;
}

/** Frames between stand-sequence scans of the map's widgets — see ANIM_STRIDE. */
export function animStride(): number {
  return ANIM_STRIDE[current.animQuality];
}

/** The cap the glue scene fills its omni-light slots up to — see MAX_LIGHTS. */
export function maxOmniLights(): number {
  return MAX_LIGHTS[current.lights];
}

/**
 * Push the Video-panel options onto the renderer. Called at boot with the committed options,
 * and again by the Options screen on every change so the panel previews itself.
 *
 * Three of the five reach their destination through this call; `textureQuality` is read by the
 * loader as textures arrive, and `particles` by the emitters as they emit.
 */
/**
 * Point Animation Quality: Low's distance LOD at what the camera is looking at — called by the
 * match every frame, before the scene's animation advance. A no-op on the rungs without one.
 */
export function aimPoseLod(x: number, y: number, cameraDistance: number): void {
  const lod = bridge().poseLod;
  if (!lod) return;
  lod.x = x;
  lod.y = y;
  lod.r = cameraDistance * POSE_LOD_RADIUS;
}

/**
 * Rescale Model Detail's two distances to the camera — called by the match every frame beside
 * `aimPoseLod`. A no-op on High.
 */
export function aimModelLod(cameraDistance: number): void {
  const lod = bridge().modelLod;
  const rung = MODEL_LOD[current.modelDetail];
  if (!lod || !rung) return;
  lod.near = rung.near * cameraDistance;
  lod.far = rung.far * cameraDistance;
}

export function applyVideoOptions(options: Options): void {
  const [renderWidth, renderHeight] = resolution(options.resolution);
  current = {
    renderWidth,
    renderHeight,
    modelDetail: quality(options.modelDetail, DEFAULTS.modelDetail),
    animQuality: quality(options.animQuality, DEFAULTS.animQuality),
    textureQuality: quality(options.textureQuality, DEFAULTS.textureQuality),
    particles: quality(options.particles, DEFAULTS.particles),
    lights: quality(options.lights, DEFAULTS.lights),
    unitShadows: options.shadows !== "off",
    occlusion: options.occlusion !== "off",
    gamma: typeof options.gamma === "number" ? options.gamma : DEFAULTS.gamma,
    antialias: options.antialias !== false,
  };
  const b = bridge();
  b.particleScale = PARTICLE_SCALE[current.particles];
  b.textureMipDrop = MIP_DROP[current.textureQuality];
  // Animation Quality picks how often the shared poses are sampled (SHARED_POSES, POSE_BUCKET_MS).
  // Live: a change takes effect on the next frame.
  b.sharedPoses = SHARED_POSES[current.animQuality];
  b.poseBucket = POSE_BUCKET_MS[current.animQuality];
  const lodMs = POSE_LOD_MS[current.animQuality];
  b.poseLod = lodMs > 0 ? { x: 0, y: 0, r: Infinity, ms: lodMs } : null;
  // Model Detail picks which simplified level a model is drawn at (MODEL_LOD). Live: the levels
  // are made as every model loads whatever the rung, so a change is the next frame's.
  b.modelLod = MODEL_LOD[current.modelDetail] ? { near: Infinity, far: Infinity } : null;
  applyGamma(current.gamma);
  // "4:3 Menus" is a layout switch rather than a renderer one, but it is a Video row and so it
  // arrives here, live, with the rest (ui/widescreen.ts). Not in `LOWEST_VIDEO` (data/options.ts):
  // the shape of the menus is the player's, like the resolution.
  setFixedMenuAspect(options.menus43 === true);
}

// ---------------------------------------------------------------------------
// Gamma
// ---------------------------------------------------------------------------

/** The `<filter>` the world canvas points at, and the `<svg>` that has to hold it. */
const GAMMA_FILTER = "ow3-gamma";
const GAMMA_HOST = "ow3-gamma-host";

/**
 * The gamma slider, as far as a browser can honour it.
 *
 * Warcraft III's gamma is a HARDWARE ramp: the setting reprograms the display's transfer curve,
 * so it lifts everything on the screen at once and costs nothing to keep. A page has no such
 * knob. What it has is an SVG `feComponentTransfer` with `type="gamma"`, which is the same curve
 * exactly — `out = in^exponent` per channel — applied as a compositing pass over one element.
 *
 * It is hung on the ROOT element (`html`, through a custom property — style.css), so it reaches
 * everything a hardware ramp reaches: the menus, the HUD and the world. It used to be on the
 * world canvas alone, which left the slider doing nothing the player could SEE while they dragged
 * it — the Options screen is a menu, and there was no world under it. The worry that kept it off
 * the page — a `filter` makes its element the containing block of every fixed descendant, the
 * trap `#ui`'s transform documents in ui/stage.ts — does not apply to the root, which CSS Filter
 * Effects 1 exempts by name.
 *
 * The mapping is OURS, and doubles either way from the middle: 50 → 1.0 (untouched), 100 → 0.5
 * (brighter), 0 → 2.0 (darker). At exactly 50 nothing is installed at all — a full-screen filter
 * pass every frame is what a weak machine can least afford, so a player who wants the picture
 * untouched pays nothing for it. The DEFAULT is 46 (data/options.ts — the developer's pick, a
 * little right of the FDF's "1.0" notch), and so does install the pass; 50 is one drag away.
 */
function applyGamma(v: number): void {
  if (typeof document === "undefined") return; // headless (the options test compiles this file)
  const root = document.documentElement;
  if (Math.round(v) === 50) {
    root.style.removeProperty("--ow3-gamma");
    document.getElementById(GAMMA_HOST)?.remove();
    return;
  }
  const exponent = Math.pow(2, (50 - v) / 50);
  gammaFilter().setAttribute("exponent", String(exponent));
  root.style.setProperty("--ow3-gamma", `url(#${GAMMA_FILTER})`);
}

/** The gamma `<filter>`, minted on first use. Its three channel functions share one element
 *  each, so the exponent is written once per channel and the node is reused thereafter. */
let gammaFuncs: SVGElement[] = [];
function gammaFilter(): { setAttribute(name: string, value: string): void } {
  if (!document.getElementById(GAMMA_HOST)) gammaFuncs = [];
  if (gammaFuncs.length) {
    return { setAttribute: (n, val) => gammaFuncs.forEach((f) => f.setAttribute(n, val)) };
  }
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.id = GAMMA_HOST;
  // Out of the layout entirely — it exists only to be referenced by url(#…).
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("aria-hidden", "true");
  svg.style.position = "absolute";
  const filter = document.createElementNS(NS, "filter");
  filter.id = GAMMA_FILTER;
  // A display ramp acts on the values that go to the display. Left at the SVG default
  // (linearRGB) the browser would convert to linear, curve THAT, and convert back — a
  // different curve, and a noticeably wrong one at the ends of the slider.
  filter.setAttribute("color-interpolation-filters", "sRGB");
  const transfer = document.createElementNS(NS, "feComponentTransfer");
  for (const ch of ["feFuncR", "feFuncG", "feFuncB"]) {
    const f = document.createElementNS(NS, ch);
    f.setAttribute("type", "gamma");
    f.setAttribute("amplitude", "1");
    f.setAttribute("offset", "0");
    transfer.appendChild(f);
    gammaFuncs.push(f);
  }
  filter.appendChild(transfer);
  svg.appendChild(filter);
  document.body.appendChild(svg);
  return { setAttribute: (n, val) => gammaFuncs.forEach((f) => f.setAttribute(n, val)) };
}
