import ModelViewerCtor from "mdx-m3-viewer/dist/cjs/viewer/viewer";
import mdxHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/handler";
import blpHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/blp/handler";
import tgaHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/tga/handler";
import ddsHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/dds/handler";
import MdlxModel from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model";
import { imageTwins } from "./assetSolver";
import { LOAD_BAR_MODEL } from "../data/loadingScreens";
import { UI_HEIGHT, UI_WIDTH } from "../ui/fdf/layout";
import type { DataSource } from "../vfs/types";

// The loading screen's ART (issue #78) — the background and the load bar, both of them real
// MDX read out of the player's install.
//
// This is NOT a 3D scene, and that is the whole reason it is not `MenuScene.showBackdrop`.
// Dumped from the archives, every loading model — the four multiplayer ones, the generic one,
// each campaign background, the load bar — is a handful of flat quads with **no camera**,
// authored directly in the FDF's own 0.8 × 0.6 UI coordinate space (`Load-Multiplayer-Orc.mdx`
// spans exactly x 0…0.8, y 0…0.59999). So there is nothing to frame: an orthographic window
// over that box IS the authored composition, and the screen's DOM (ui/loadingScreen.ts) lays
// itself out in the same coordinates and lands on the art by construction.
//
// The box is STRETCHED to the viewport rather than pillarboxed — the FDF's `Loading` frame is
// `SetAllPoints` and its background sprite with it, so on a wide screen the picture widens.
// Measured against the reference shot: the load bar's authored x 0.1985…0.6273 lands at 24.8%
// …78.4% of the screen width, which is where it sits in the real client at 16:10.

/** Which background to put up, and which of its clips to play. */
export interface LoadingBackground {
  /** The model's path in the archives. */
  path: string;
  /**
   * Which sequence to play. A CAMPAIGN background carries one clip per chapter (the number
   * comes out of `[LoadingScreens]`, see data/loadingScreens.ts); the multiplayer and generic
   * screens carry a single "Birth" and this is 0 for them.
   */
  sequence: number;
}

type Solver = (src: unknown) => unknown;
interface Camera {
  ortho(left: number, right: number, bottom: number, top: number, near: number, far: number): void;
  moveToAndFace(from: Float32Array, to: Float32Array, up: Float32Array): void;
}
interface Scene {
  alpha: boolean;
  color: Float32Array;
  viewport: Float32Array;
  camera: Camera;
  removeInstance(instance: unknown): void;
}
interface Viewer {
  /** The viewer's own context, and the per-frame clear it does with it — see `transparent`. */
  gl: WebGLRenderingContext;
  startFrame(): void;
  on(event: string, cb: (e: unknown) => void): void;
  addHandler(handler: unknown, ...args: unknown[]): boolean;
  addScene(): Scene;
  load(src: unknown, solver?: Solver): Promise<unknown>;
  whenAllLoaded(): Promise<unknown>;
  updateAndRender(dt: number): void;
}
interface MdxInstance {
  /** The animation's playhead, in the model's own frame times. Writable — which is the whole
   *  of `LoadingScene.setProgress`; see there. */
  frame: number;
  /** What the viewer multiplies the frame's `dt` by before advancing `frame`. Zero on the load
   *  bar, which is seeked rather than played — see `setProgress`. */
  timeScale: number;
  setScene(scene: unknown): void;
  setSequence(index: number): void;
  setSequenceLoopMode(mode: number): void;
  setLocation(v: Float32Array | number[]): void;
  setScale(v: Float32Array | number[]): void;
  isVisible(camera: unknown): boolean;
}
interface MdxModel {
  sequences: Array<{ name: string; interval: Int32Array | number[] }>;
  addInstance(): MdxInstance;
}

const ViewerClass = ModelViewerCtor as unknown as {
  new(canvas: HTMLCanvasElement, options?: WebGLContextAttributes): Viewer;
};

/** `setSequenceLoopMode(1)` — hold the last frame instead of wrapping. The load bar's clip must
 *  not restart from empty when the playhead reaches the end (mode 0 and 2 both wrap it). */
const HOLD_AT_END = 1;

/**
 * Give a SEE-THROUGH canvas the alpha channel its layers mean, for this context only.
 *
 * The viewer sets every MDX layer's blend with `blendFunc(src, dst)`, which applies the same two
 * factors to ALPHA as to colour. On an opaque canvas nothing ever reads the alpha, so that is
 * harmless — and on the loading screen it stays exactly that. On the update overlay's canvas the
 * alpha is the page's own coverage, and `LoadBar.mdx`'s glow is the layer it ruins:
 * `Textures\Loading-BarGlow.blp` is 512×128 texels of alpha 1, nearly all of them dark — a
 * glow painted on black, drawn `Additive` (`SRC_ALPHA, ONE`). Its colour adds almost nothing,
 * but its alpha becomes 1·1 + dst: the WHOLE quad goes opaque, a black box behind the bar that
 * widened as the `Loading Bar Glow` bone scaled with the fill.
 *
 * So the colour keeps the factors the layer asked for, and the alpha takes the ones the
 * browser's premultiplied compositor needs. An ordinary blend (`…, ONE_MINUS_SRC_ALPHA`) covers
 * what is under it — `ONE, ONE_MINUS_SRC_ALPHA`, the "over" operator. Everything else the viewer
 * uses (Additive and AddAlpha's `…, ONE`, both Modulates) is LIGHT on the picture under it and
 * covers nothing — `ZERO, ONE`, which composites the glow additively over the scrim, exactly as it
 * adds onto the black of a real loading screen.
 */
export function separateAlphaBlend(gl: WebGLRenderingContext): void {
  gl.blendFunc = (src: number, dst: number): void => {
    if (dst === gl.ONE_MINUS_SRC_ALPHA) gl.blendFuncSeparate(src, dst, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else gl.blendFuncSeparate(src, dst, gl.ZERO, gl.ONE);
  };
}

export class LoadingScene {
  private viewer: Viewer;
  private scene: Scene;
  private solver: Solver;
  private instances: MdxInstance[] = [];
  /** The load bar, and the frame range of the clip that fills it — see `setProgress`. */
  private bar: { instance: MdxInstance; start: number; end: number } | null = null;
  private raf = 0;
  private last = 0;
  private progress = 0;
  /** A background authored WIDER than the 0.8 box (a 1.32+ editor's), and its x span. */
  private wide: { instance: MdxInstance; min: number; max: number } | null = null;

  /** `transparent` composites the bar over whatever is behind the canvas instead of painting the
   *  screen black — what the UPDATE overlay wants (ui/updateOverlay.ts), where the bar is the only
   *  thing drawn and a scrim shows through around it. The loading screen is the whole picture and
   *  leaves it off. */
  constructor(private canvas: HTMLCanvasElement, private vfs: DataSource, transparent = false) {
    canvas.width = canvas.clientWidth || window.innerWidth;
    canvas.height = canvas.clientHeight || window.innerHeight;
    // The viewer's own default is `{ alpha: false }`, which makes the CANVAS opaque whatever the
    // scene does — a transparent scene over an opaque canvas is still a black rectangle. Both
    // have to say so, which is why this is passed as well as `scene.alpha` below.
    const viewer = new ViewerClass(canvas, transparent ? { alpha: true } : undefined);
    viewer.on("error", (e) => console.error("[loadingscene]", e));
    // A texture the model names under one extension and the archive files under another is found
    // under the other (imageTwins — Direct Strike's `FullScreen.tga` is `FullScreen.dds`).
    this.solver = (src) => {
      if (typeof src !== "string") return src;
      const path = this.vfs.exists(src) ? src : (imageTwins(src).find((p) => this.vfs.exists(p)) ?? src);
      return this.vfs.read(path);
    };
    viewer.addHandler(mdxHandler, this.solver, false);
    viewer.addHandler(blpHandler);
    // …and TGA, which the game reads as readily as BLP: a map's IMPORTED loading screen is
    // usually TGA, because that is what an author exports. Monolith's own
    // `war3mapImported\LoadingScreen.mdx` names four quarters `LoadingScreen{TL,TR,BL,BR}.tga`
    // at the archive root, and with no handler for them every quarter drew as the viewer's
    // missing-texture white — the whole screen a blank page under the blurb. The match's own
    // viewer (War3MapViewer) has always registered it.
    viewer.addHandler(tgaHandler);
    // …and DDS, which a map saved by a 1.32+ editor may name as well: W3Champions' Legion TD's
    // `war3mapImported\LoadingScreen.mdx` is one plane wearing `Fullscreen.dds`, and with no
    // handler the texture failed to load and the whole screen stayed black. The match's viewer
    // registers it already (War3MapViewer's constructor).
    viewer.addHandler(ddsHandler);

    const scene = viewer.addScene();
    scene.alpha = transparent; // the loading screen is the whole picture; nothing shows behind it
    scene.color.set([0, 0, 0]);

    // `scene.alpha` is not enough, and neither is asking for an alpha CONTEXT: the viewer's own
    // `startFrame` clears the whole canvas to `(0, 0, 0, 1)` before any scene draws, so the
    // canvas comes out opaque black however either of them is set. Overridden on OUR instance
    // rather than in the library patch — this is the one place that wants a see-through canvas,
    // and the loading screen (a different instance) must go on clearing to black.
    if (transparent) {
      viewer.startFrame = (): void => {
        const gl = viewer.gl;
        gl.depthMask(true);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      };
      separateAlphaBlend(viewer.gl);
    }
    this.viewer = viewer;
    this.scene = scene;
  }

  /** Put `background` up, with the load bar over it. Resolves once both are decoded, so the
   *  caller can reveal the screen with its art already on it rather than on a black frame.
   *
   *  `null` mounts the BAR ALONE — the same model, seeked the same way, with nothing behind it.
   *  That is the whole of the update overlay's art: the game already owns a progress bar, and a
   *  second one drawn in CSS would be a second answer to what a filling bar looks like here. */
  async load(background: LoadingBackground | null): Promise<void> {
    const bg = background ? await this.model(background.path) : null;
    // A campaign background's clip is chosen by NUMBER, not by name — one model serves a whole
    // campaign and `[LoadingScreens]` says which of its clips is this chapter's.
    if (bg && background) {
      const instance = this.add(bg, Math.min(background.sequence, bg.sequences.length - 1));
      const span = background.path && this.vfs.exists(background.path) ? authoredSpan(await this.vfs.read(background.path)) : null;
      if (span && (span[0] < -SPAN_SLACK || span[1] > UI_WIDTH + SPAN_SLACK)) this.wide = { instance, min: span[0], max: span[1] };
    }

    const barModel = await this.model(LOAD_BAR_MODEL);
    const birth = barModel?.sequences.findIndex((s) => /^birth$/i.test(s.name)) ?? -1;
    if (barModel && birth >= 0) {
      const instance = this.add(barModel, birth, HOLD_AT_END);
      const seq = barModel.sequences[birth];
      this.bar = { instance, start: seq.interval[0], end: seq.interval[1] };
      // The bar is SEEKED, never played — see `setProgress`. `timeScale = 0` is what makes
      // that true of the frame actually drawn, and not only of the one we asked for.
      instance.timeScale = 0;
      this.setProgress(0);
    }

    this.frameCamera();
    await this.viewer.whenAllLoaded();
  }

  /**
   * How full the bar is, 0…1.
   *
   * **The progress IS the animation's playhead.** `LoadBar.mdx` fills itself: its
   * `Loading Bar Fill` and `Loading Bar Glow` bones each carry one `KGSC` scaling track with
   * exactly two keys — x 0.012 at frame 3333 and x 1.0 at frame 26800, linearly interpolated —
   * and those two frames are precisely the bounds of its "Birth" sequence. Both bones pivot at
   * x ≈ 0.1992, the fill quad's left edge, so the clip grows the bar rightwards from empty to
   * full and the engine's only job is to seek it.
   *
   * So we seek it rather than driving the bones ourselves. Poking `localScale` instead is
   * overwritten on the next update by the very track it was imitating, which showed as a bar
   * that ignored `setProgress` entirely and crept up over the clip's own 23.5 seconds.
   *
   * And the seek has to be the LAST word on the playhead, which is why the instance runs at
   * `timeScale = 0` (see `load`). `updateAnimations` does `frame += dt` before it samples the
   * bones, so a bar that is merely re-seeked every frame is drawn at `seek + dt` — the frame we
   * asked for plus however long the LAST frame took. That is the load-screen wobble: the clip
   * spans 23467 frames across 53% of the screen width, so a 100 ms hitch pushes the fill ~4 px
   * right and a 550 ms one ~20 px, and while the real progress sits still (it holds at 0.6 for
   * the whole model preload) the bar jitters back and forth by exactly the jitter in frame
   * time. Measured on `(2)EchoIsles.w3x`: dt swung 0…550 ms across the tail. With the clock
   * stopped the drawn frame is the seeked frame, and the bar only ever moves when we move it.
   */
  setProgress(p: number): void {
    this.progress = Math.max(0, Math.min(1, p));
    this.seekBar();
  }

  /** Park the bar's playhead where the progress says. Re-applied every frame because
   *  `updateAnimations` advances it on its own, and a bar that crept would be lying. */
  private seekBar(): void {
    if (!this.bar) return;
    this.bar.instance.frame = this.bar.start + this.progress * (this.bar.end - this.bar.start);
  }

  start(): void {
    if (this.raf) return;
    const frame = (t: number): void => {
      const dt = this.last ? t - this.last : 1000 / 60;
      this.last = t;
      this.syncCanvasSize();
      this.seekBar();
      this.viewer.updateAndRender(dt);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0;
  }

  dispose(): void {
    this.stop();
    for (const inst of this.instances) {
      try { this.scene.removeInstance(inst); } catch { /* already gone */ }
    }
    this.instances = [];
    this.bar = null;
  }

  private async model(path: string): Promise<MdxModel | null> {
    if (!this.vfs.exists(path)) return null;
    try {
      return (await this.viewer.load(await this.vfs.read(path), this.solver)) as MdxModel ?? null;
    } catch (err) {
      console.warn(`[OpenWar3] loading screen art unavailable: ${path}`, err);
      return null;
    }
  }

  private add(model: MdxModel, sequence: number, loopMode = 2): MdxInstance {
    const instance = model.addInstance();
    instance.setScene(this.scene);
    // Backgrounds loop (a load can outlast any of these clips, and a campaign background's
    // location marker is keyed to its own); the bar holds, because it is seeked, not played.
    instance.setSequenceLoopMode(loopMode);
    instance.setSequence(Math.max(0, sequence));
    // Never culled: this is the whole picture, and the game draws it whatever its bounds say. A
    // map's own screen may carry no extent at all — W3Champions' Legion TD's one plane says
    // min = max = 0, a sphere of radius 0 on the corner of the frustum, which the viewer's
    // sphere test threw away, leaving the screen black behind the bar.
    instance.isVisible = (): boolean => true;
    this.instances.push(instance);
    return instance;
  }

  /** The authored 0.8 × 0.6 box, stretched over the whole canvas (see the file header). */
  private frameCamera(): void {
    const w = this.canvas.width || 1;
    const h = this.canvas.height || 1;
    // The ortho window is the camera's OWN frustum — it is measured from where the eye is,
    // not in world coordinates — so it is the box's half-extents around a centred eye. Given
    // world bounds instead, the view lands one half-box up and to the right of the picture,
    // which shows as three quarters of a black screen and the art's top-right corner in the
    // bottom-left of it.
    this.scene.camera.ortho(-UI_WIDTH / 2, UI_WIDTH / 2, -UI_HEIGHT / 2, UI_HEIGHT / 2, 1, 2000);
    this.scene.camera.moveToAndFace(
      new Float32Array([UI_WIDTH / 2, UI_HEIGHT / 2, 1000]),
      new Float32Array([UI_WIDTH / 2, UI_HEIGHT / 2, 0]),
      new Float32Array([0, 1, 0]),
    );
    this.scene.viewport.set([0, 0, w, h]);
    // A background authored for the WIDE UI of a 1.32+ client spans more than the 0.8 box
    // (Legion TD's runs x -0.1333…0.9333: 16:9 at height 0.6). That client shows the box's
    // middle at the screen's own aspect, so such art is drawn UNSTRETCHED — squeezed back by
    // exactly the stretch the box gets — about the box's centre; a 4:3 screen shows its middle.
    // The stock screens stay stretched, as 1.30.4 draws them (see the file header).
    if (this.wide) {
      const sx = Math.min(1, UI_WIDTH / (UI_HEIGHT * (w / h)));
      this.wide.instance.setScale([sx, 1, 1]);
      this.wide.instance.setLocation([(UI_WIDTH / 2) * (1 - sx), 0, 0]);
    }
  }

  private syncCanvasSize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.frameCamera();
    }
  }
}

/** How far past the 0.8 box a background's geometry may reach and still be a 4:3 screen. */
const SPAN_SLACK = 0.01;

/** The x span of a loading model's geometry, read off its own vertices — the viewer keeps only
 *  GPU buffers, and a map's model may state no extent to read instead. */
function authoredSpan(bytes: Uint8Array): [number, number] | null {
  try {
    const m = new MdlxModel();
    m.load(bytes);
    let min = Infinity;
    let max = -Infinity;
    for (const g of m.geosets) {
      for (let i = 0; i < g.vertices.length; i += 3) {
        min = Math.min(min, g.vertices[i]);
        max = Math.max(max, g.vertices[i]);
      }
    }
    return min <= max ? [min, max] : null;
  } catch {
    return null;
  }
}
