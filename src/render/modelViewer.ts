import ModelViewerCtor from "mdx-m3-viewer/dist/cjs/viewer/viewer";
import mdxHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/mdx/handler";
import blpHandler from "mdx-m3-viewer/dist/cjs/viewer/handlers/blp/handler";
import type { DataSource } from "../vfs/types";
import { CanvasSize } from "./canvasSize";
import { mobilePerf, perfFlag } from "./mobilePerf";
import { applyAnimProps, portraitClips } from "./unitAnims";

// Phase 3: render real animated MDX (v800) models using mdx-m3-viewer's own
// WebGL renderer (plan §1.1 — borrow the renderer behind a thin interface). The
// viewer owns its own WebGL1 context, so this uses a dedicated canvas separate
// from the Phase 2 terrain scene. Textures + team color resolve through our VFS.
//
// mdx-m3-viewer's exported types drag in their own gl-matrix identity, so we type
// only the small surface we touch locally and cast the imports.

type Solver = (src: unknown) => unknown;

interface Camera {
  perspective(fov: number, aspect: number, near: number, far: number): void;
  moveToAndFace(from: Float32Array, to: Float32Array, up: Float32Array): void;
}
interface Scene {
  color: Float32Array;
  viewport: Float32Array;
  camera: Camera;
  removeInstance(instance: unknown): void;
}
interface Viewer {
  on(event: string, cb: (e: unknown) => void): void;
  addHandler(handler: unknown, ...args: unknown[]): boolean;
  addScene(): Scene;
  load(src: unknown, solver?: Solver): Promise<unknown>;
  whenAllLoaded(): Promise<unknown>;
  updateAndRender(dt: number): void;
}
interface MdxSequence { name: string; }
interface MdxInstance {
  setScene(scene: unknown): void;
  setSequence(index: number): void;
  setSequenceLoopMode(mode: number): void;
  setTeamColor(id: number): void;
  setVertexColor?(c: ArrayLike<number>): void;
  /** Where the instance's animation is right now — what the camera's own tracks are
   *  sampled at (see applyCamera). -1 sequence = no clip playing. */
  sequence: number;
  frame: number;
  counter: number;
}
interface MdxCamera {
  position: Float32Array;
  targetPosition: Float32Array;
  fieldOfView: number;
  nearClippingPlane: number;
  farClippingPlane: number;
  /** An MDX camera is an ANIMATED object: `position`/`targetPosition` are its rest pose and
   *  the KCTR/KTTR/KCRL tracks say where it actually is in the clip being played. */
  getTranslation(out: Float32Array, sequence: number, frame: number, counter: number): number;
  getTargetTranslation(out: Float32Array, sequence: number, frame: number, counter: number): number;
  getRotation(out: Float32Array, sequence: number, frame: number, counter: number): number;
}
interface MdxModel {
  sequences: MdxSequence[];
  cameras: MdxCamera[];
  bounds: { x: number; y: number; z: number; r: number };
  addInstance(): MdxInstance;
}

const ViewerClass = ModelViewerCtor as unknown as { new (canvas: HTMLCanvasElement): Viewer };

// How far a portrait dollies the bust's own camera toward its target (<1 = closer). Matched
// by eye against the real client's console (issue #180: Rexxar's bust, eyes about a third of
// the way down the frame and the helmet's crown just inside it). There used to be a pedestal
// DOWN beside this as well, meant to seat the face lower — but lowering the camera raises
// what it looks at, so it pushed every face UP and cropped the eyes off the top of the arch.
const PORTRAIT_ZOOM = 0.8;

// Scratch for the camera's animated offset, sampled once per frame (see applyCamera).
const CAM_TR = new Float32Array(3);
const CAM_TTR = new Float32Array(3);

export interface SequenceInfo {
  index: number;
  name: string;
}

export class ModelViewerScene {
  private viewer: Viewer;
  private scene: Scene;
  private solver: Solver;
  private model: MdxModel | null = null;
  private instance: MdxInstance | null = null;
  /** Whole-mesh multiply applied to the bust. The HUD portrait must wear whatever wash the
   *  unit on the terrain does — an illusion's blue, say — or the two disagree about what
   *  you have selected. Held here (not just written once) because `load` rebuilds the
   *  instance on every re-select and has to re-apply it. See docs/illusions.md. */
  private tint: ArrayLike<number> = [1, 1, 1, 1];
  private modelCache = new Map<string, MdxModel>(); // parsed portrait models by path
  private raf = 0;
  private last = 0;
  private camZoom = 1; // <1 dollies the model camera closer (portraits zoom in)
  private camPanLeft = 0; // >0 pans the portrait camera left (fraction of eye→target distance)
  private idleSeq = -1; // the portrait's resting sequence (reverted to after talking)
  private talkSeq = -1; // the "Portrait Talk" sequence, or -1 if the model has none
  private talkRemaining = 0; // ms left playing the talk clip before reverting to idle

  /** The canvas's on-screen size, observed rather than measured — `syncCanvasSize` runs
   *  inside the render frame, and asking the canvas directly there forces a synchronous
   *  reflow of everything the frame has already written (see CanvasSize). */
  private size: CanvasSize;

  constructor(private canvas: HTMLCanvasElement, private vfs: DataSource) {
    this.size = new CanvasSize(canvas);
    // Canvas must have a nonzero size before addScene() (viewport/aspect read here).
    this.syncCanvasSize();

    const viewer = new ViewerClass(canvas);
    viewer.on("error", (e) => console.error("[modelviewer]", e));

    // pathSolver: bytes pass through; string (backslash WC3) paths resolve from
    // the VFS. A path that is in NO layer answers `undefined`, which the viewer takes as
    // "nothing to load" and draws the model without that texture. It used to REJECT, and the
    // viewer loads textures fire-and-forget, so every miss surfaced as an uncaught exception:
    // sixteen of Test of Balance's imported models name `Textures\Clouds8x8.blp`, which a
    // 1.30.4 install does not ship (it has the eight `Clouds8x8Fire`/`Mod`/`Fade`/… variants
    // and not the plain one).
    this.solver = (src) => (typeof src === "string" ? (this.vfs.exists(src) ? this.vfs.read(src) : undefined) : src);

    viewer.addHandler(mdxHandler, this.solver, false); // also loads team-color textures
    viewer.addHandler(blpHandler);

    const scene = viewer.addScene();
    // Black behind the bust, as the game's portrait is: the model is drawn over nothing.
    scene.color.set([0, 0, 0]);

    this.viewer = viewer;
    this.scene = scene;
  }

  /** Tint the bust (a whole-mesh multiply; [1,1,1,1] = the model's own colours). Applies to
   *  the live instance and is remembered for the next `load`. */
  setTint(c: ArrayLike<number>): void {
    this.tint = c;
    this.instance?.setVertexColor?.(c);
  }

  /** Re-tint the bust that is up now. The colour is otherwise set once, at `load`, and the
   *  unit it is a picture of can change colour while it stays selected: Ally Color Mode, a
   *  script's `SetUnitColor`, a change of owner (mapViewer.updatePortrait asks every frame). */
  setTeamColor(teamColor: number): void {
    this.instance?.setTeamColor(teamColor);
  }

  /** Load an MDX by VFS path, attach an instance, and play idle/walk (or the
   *  "Portrait" idle clip when `portrait` is set — portrait busts have no
   *  walk/stand, and a stray Walk clip on some models otherwise wins).
   *
   *  `animProps` are the unit's Animprops AS IT IS NOW (unitAnims.animPropsFor — a morphed
   *  Druid of the Claw's are `alternateex`), and they pick which HALF of a two-form bust
   *  talks: DruidoftheClaw_portrait.mdx carries "Portrait Alternate AlternateEx - 1" for the
   *  bear beside "Portrait - 1" for the elf, and taking the first `/^portrait/` clip showed
   *  the bear whichever form was selected. `applyAnimProps` blanks the other half and renames
   *  ours to its plain action, so the same two patterns then find the right clip. */
  async load(path: string, teamColor = 0, portrait = false, panLeft = 0, animProps: string[] = []): Promise<SequenceInfo[]> {
    // Portraits dolly the bust camera in a bit for a tighter close-up; panLeft
    // nudges it sideways for models whose authored camera crops the face.
    this.camZoom = portrait ? PORTRAIT_ZOOM : 1;
    this.camPanLeft = panLeft;

    if (this.instance) {
      this.scene.removeInstance(this.instance);
      this.instance = null;
    }

    // Cache parsed models by path so re-selecting a unit type is instant (avoids
    // re-parsing the MDX + re-uploading GL resources — the selection FPS spike).
    let model = this.modelCache.get(path);
    if (!model) {
      const bytes = await this.vfs.read(path);
      model = (await this.viewer.load(bytes, this.solver)) as MdxModel | undefined;
      if (model) this.modelCache.set(path, model);
    }
    if (!model) throw new Error(`failed to load model: ${path}`);
    this.model = model;

    const instance = model.addInstance();
    instance.setScene(this.scene);
    instance.setSequenceLoopMode(2); // always loop
    instance.setTeamColor(teamColor);
    instance.setVertexColor?.(this.tint);
    this.instance = instance;

    const sequences = this.sequences();
    // The clips as this FORM sees them (see the doc above): the other half blanked, ours
    // renamed to the plain action, everything else as authored.
    // A bust's two clips are picked for the FORM it is in (unitAnims.portraitClips — the
    // ogre's bust must neither rest nor talk on the goblin's clips).
    const bust = portrait ? portraitClips(sequences, animProps) : null;
    const mine = applyAnimProps(sequences, animProps).map((s, index) => ({ index, name: s.name }));
    const preferred = bust
      ? sequences[bust.rest] ?? sequences[0]
      : mine.find((s) => /walk/i.test(s.name)) ??
        mine.find((s) => /stand/i.test(s.name)) ??
        sequences[0];
    if (preferred) instance.setSequence(preferred.index);
    // Remember the resting clip and the talking clip so a voice line can drive the
    // bust's mouth (names vary: "Portrait Talk", "Portrait Talk - 1", …).
    this.idleSeq = preferred?.index ?? -1;
    this.talkSeq = bust?.talk ?? -1;
    this.talkRemaining = 0;

    this.applyCamera();
    await this.viewer.whenAllLoaded(); // wait for textures so it isn't untextured
    return sequences;
  }

  /** Parse + upload a model into the cache WITHOUT displaying it, so a later
   *  load() of the same path reuses it instantly instead of parsing the MDX and
   *  uploading its textures inside the render frame (the first-select FPS spike).
   *  Shares the viewer + modelCache with load() by design — pre-filling the cache
   *  load() reads is the whole point. No-op if already cached. */
  async preload(path: string): Promise<void> {
    if (this.modelCache.has(path)) return;
    const bytes = await this.vfs.read(path);
    const model = (await this.viewer.load(bytes, this.solver)) as MdxModel | undefined;
    if (model) this.modelCache.set(path, model);
    await this.viewer.whenAllLoaded(); // decode + upload textures now (idle), not on first show
  }

  sequences(): SequenceInfo[] {
    return (this.model?.sequences ?? []).map((s, index) => ({ index, name: s.name }));
  }

  setSequence(index: number): void {
    this.instance?.setSequence(index);
  }

  /** Play the "Portrait Talk" clip for a voice line, then fall back to the resting
   *  clip after `durationSec`. Re-triggers cleanly if the unit speaks again while
   *  already talking (extends the window). No-op if the model has no talk clip. */
  playTalk(durationSec: number): void {
    if (this.talkSeq < 0 || !this.instance) return;
    if (this.talkRemaining <= 0) this.instance.setSequence(this.talkSeq);
    this.talkRemaining = Math.max(this.talkRemaining, durationSec * 1000);
  }

  start(): void {
    if (this.raf) return; // idempotent — never run two loops
    let owed = 0;
    let turn = 0;
    const frame = (t: number) => {
      let dt = this.last ? t - this.last : 1000 / 60;
      this.last = t;
      // A phone draws the bust on every other frame, handed both frames' time: it is a second
      // WebGL canvas, and each frame of it is a surface the browser's GPU thread makes and
      // composites — on a Galaxy A51 that thread is what holds the match below 60.
      if (mobilePerf() && !perfFlag("portraitfull") && (++turn & 1) === 1) {
        owed += dt;
        this.raf = requestAnimationFrame(frame);
        return;
      }
      dt += owed;
      owed = 0;
      if (this.talkRemaining > 0) {
        this.talkRemaining -= dt;
        if (this.talkRemaining <= 0 && this.idleSeq >= 0) this.instance?.setSequence(this.idleSeq); // done talking → rest
      }
      this.syncCanvasSize();
      this.viewer.updateAndRender(dt); // dt in milliseconds
      // …then re-aim: the model's camera is animated, so its pose belongs to the frame
      // that was just advanced (applyCamera).
      this.applyCamera();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.last = 0; // fresh dt on resume
  }

  /** Done with this viewer for good — as opposed to `stop`, which is a pause the portrait
   *  resumes from on the next selection. Releases the observer watching its canvas, which
   *  would otherwise keep a disposed match's console element alive. */
  dispose(): void {
    this.stop();
    this.size.dispose();
  }

  /**
   * Point the scene camera at the model the way the model itself asks to be looked at.
   *
   * A portrait bust is framed by the camera the ARTIST put in the file, and that camera is an
   * **animated object** like any bone: `position`/`targetPosition` are only its rest pose, and
   * the KCTR (translation), KTTR (target translation) and KCRL (roll) tracks say where it
   * actually sits for the clip being played. We read the rest pose and stopped there, so every
   * bust whose camera is animated was framed from a pose the artist never intended anyone to
   * see — the Spirit Walker's camera pulls back 32 units over its Portrait clip, so his bust
   * arrived a third too close and cropped to the muzzle. (Models with no camera track — the
   * Peasant is one — sample to zero and are unaffected, which is why most portraits looked
   * right and the fancy hero/creep models a custom map reaches for did not.)
   *
   * Sampled at the INSTANCE's current sequence/frame, and re-applied every frame from the
   * render loop, so the camera drifts through the clip as it does in the game.
   */
  private applyCamera(): void {
    if (!this.model) return;
    // Portrait (and many unit) models ship their own camera aimed at the face —
    // using it gives the authentic close-up instead of a distant bounds view.
    const cam = this.model.cameras?.[0];
    if (cam) {
      this.scene.camera.perspective(cam.fieldOfView, this.aspect(), cam.nearClippingPlane || 1, cam.farClippingPlane || 10000);
      // The camera's animated offset at the frame the bust is on. `sequence` is -1 before a
      // clip is set (and on a model with none), which the tracks read as "rest pose".
      const seq = this.instance?.sequence ?? -1;
      const frame = this.instance?.frame ?? 0;
      const counter = this.instance?.counter ?? 0;
      cam.getTranslation(CAM_TR, seq, frame, counter);
      cam.getTargetTranslation(CAM_TTR, seq, frame, counter);
      // Dolly the eye toward the target by camZoom (<1 = closer) for the portrait
      // close-up, keeping the model's authored framing/angle.
      const tgt = new Float32Array([
        cam.targetPosition[0] + CAM_TTR[0],
        cam.targetPosition[1] + CAM_TTR[1],
        cam.targetPosition[2] + CAM_TTR[2],
      ]);
      const pos = [cam.position[0] + CAM_TR[0], cam.position[1] + CAM_TR[1], cam.position[2] + CAM_TR[2]];
      const eye = new Float32Array([
        tgt[0] + (pos[0] - tgt[0]) * this.camZoom,
        tgt[1] + (pos[1] - tgt[1]) * this.camZoom,
        tgt[2] + (pos[2] - tgt[2]) * this.camZoom,
      ]);
      // Pan the camera sideways (eye + target together) by a fraction of the
      // eye→target distance. "Left" is the horizontal axis perpendicular to the
      // view: for view dir (fx,fy) with Z up, left = (-fy, fx)·? → the +Z cross
      // of forward. Used to recentre a face the authored camera crops.
      if (this.camPanLeft) {
        const fx = tgt[0] - eye[0];
        const fy = tgt[1] - eye[1];
        const fz = tgt[2] - eye[2];
        const dist = Math.hypot(fx, fy, fz) || 1;
        // camera "left" = up × forward (up = +Z): (0,0,1)×(fx,fy,fz) = (-fy, fx, 0)
        const lx = -fy;
        const ly = fx;
        const ln = Math.hypot(lx, ly) || 1;
        const shift = this.camPanLeft * dist;
        const sx = (lx / ln) * shift;
        const sy = (ly / ln) * shift;
        eye[0] += sx; eye[1] += sy;
        tgt[0] += sx; tgt[1] += sy;
      }
      this.scene.camera.moveToAndFace(eye, tgt, new Float32Array([0, 0, 1]));
      return;
    }
    const b = this.model.bounds;
    const r = Math.max(b.r, 1);
    const to = new Float32Array([b.x, b.y, b.z]);
    const from = new Float32Array([b.x + r * 2.5, b.y - r * 2.5, b.z + r * 1.5]);
    this.scene.camera.perspective(Math.PI / 4, this.aspect(), 1, r * 20);
    this.scene.camera.moveToAndFace(from, to, new Float32Array([0, 0, 1])); // WC3 is Z-up
  }

  private aspect(): number {
    return this.canvas.width / this.canvas.height || 1;
  }

  private syncCanvasSize(): void {
    const w = Math.floor(this.size.clientWidth * devicePixelRatio) || 800;
    const h = Math.floor(this.size.clientHeight * devicePixelRatio) || 600;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      if (this.scene) {
        this.scene.viewport[2] = w;
        this.scene.viewport[3] = h;
        this.applyCamera();
      }
    }
  }
}
