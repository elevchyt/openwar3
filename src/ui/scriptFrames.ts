// The map's own frames, on screen (docs/map-compatibility.md — Test of Balance's panel).
//
// The model is compat/frames.ts; the tree is ui/scriptFrameTree.ts; this mounts that tree with
// the same `mountFdfScreen` the leaderboard and the dialogs use, so a stamped `BoxedText` is
// drawn by the code that draws the game's own tooltip-bordered panels, out of the map's .fdf
// laid over the install's.
//
// Two kinds of change, two costs. Anything that moves or reveals a frame bumps the model's
// `revision` and rebuilds the screen — throttled, and swapped only once the new one is up, as
// the leaderboard does. TEXT bumps only `textRevision`, and is patched into the frames already
// on screen: Test of Balance rewrites a player's damage total on every blow, and rebuilding a
// panel per blow would be the whole cost of the frame. A bar's VALUE is the same (`valueRevision`):
// only how much of its picture shows changes.
//
// The mouse: a BUTTON takes the pointer and raises FRAMEEVENT_CONTROL_CLICK; a frame with a
// TOOLTIP takes it too, and its tooltip frame is drawn only while it is hovered — the engine's
// behaviour for `BlzFrameSetTooltip`, and the whole of how Test of Balance shows a skill's name
// over its icon. Mouse enter/leave are raised for a frame a trigger registered them on.
//
// A tooltip is drawn OVER everything that is not one. In the tree it is a child of whatever the
// script parented it to — Test of Balance hangs a skill's tooltip on the skill's own icon — so the
// next icon of the row, and any panel above the map's, painted over it. It is lifted out of the
// tree into a layer of its own (`.script-tips`) for as long as it shows.

import { barFill, type FrameBox, type FrameModel, type FrameObj } from "../jass/index";
import type { DataSource } from "../vfs/types";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import type { BoardSizes } from "./multiboard";
import MdlxModel from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model";
import { blpToCanvas } from "../render/blputil";
import { MODAL_FX_OVERHANG, modalRampOf, ModalButtonFx } from "./modalButtonFx";
import { MinimapMarks } from "./minimapMarks";
import { buildScriptFrameTree, SCRIPT_UI_ROOT, type ScriptFrameTree } from "./scriptFrameTree";

/** common.j's FRAMEEVENT_CONTROL_CLICK / _MOUSE_ENTER / _MOUSE_LEAVE (ConvertFrameEventType). */
const CONTROL_CLICK = 1;
const MOUSE_ENTER = 2;
const MOUSE_LEAVE = 3;

/** How often a changing panel may be rebuilt. Ours: a rebuild is a whole FDF mount. */
const REBUILD_MS = 100;

/** Any FDF the screen must load for its strings; the map's own are laid over it at build. */
const HERO_SPARK = "Textures\\HeroLevel-Particle.blp";
const STRINGS_FDF = "UI\\FrameDef\\GlobalStrings.fdf";

/** The sizes a script gave the game's own multiboard (ui/multiboard.ts `BoardSizes`). */
export function scriptBoardSizes(model: FrameModel): BoardSizes {
  const out: BoardSizes = {};
  for (const f of model.boardPieces) {
    if (!f.sized) continue;
    if (f.name === "MultiboardTitleBackdrop" && f.width > 0) out.width = f.width;
    else if (f.name === "MultiboardBackdrop" && f.height > 0) out.bodyHeight = f.height;
  }
  return out;
}

export class ScriptFrameOverlay {
  private screen: FdfScreen | null = null;
  /** The tree the screen on display was last built from (a resize rebuilds it). */
  private tree: ScriptFrameTree | null = null;
  /** The text overrides handed to the mount. The renderer reads this object at EVERY build,
   *  a resize's included, so a text patched in later is written here as well as on screen. */
  private texts: Record<string, string> = {};
  private mounting = false;
  private builtRevision = -1;
  private textRevision = -1;
  private valueRevision = -1;
  private lastBuild = 0;
  /** Where a tooltip is drawn while it shows — see the header. */
  private tipLayer: HTMLElement | null = null;
  /** The decoded art, kept across rebuilds (`FdfScreenOptions.artCache`): a map's HUD is
   *  rebuilt whenever a frame moves, out of the same files every time. One overlay is one
   *  map's, so nothing here outlives the archive it was read from. */
  private art = new Map<string, HTMLCanvasElement | null>();
  /** Model path → the effect that draws it; null for a model we have no drawing for. */
  private effects = new Map<string, ModalButtonFx | null>();
  private lastTick = 0;

  constructor(
    private container: HTMLElement,
    private files: () => DataSource,
    private skin: string,
    private onEvent: (frameHandle: number, eventIndex: number) => void,
    /** The screen box of one of the game's own frames (the multiboard's pieces), null while it
     *  is not up. */
    private stockElement: (name: string) => DOMRect | null = () => null,
  ) {
    this.marks = new MinimapMarks(container, files);
    window.addEventListener("mousemove", this.onMouse, true);
  }
  private readonly marks: MinimapMarks;

  /** A game frame's place in frame units. The 4:3 box is centred on the stage, which is what the
   *  container is: 0.6 tall, whatever its aspect. */
  private readonly stockRect = (name: string): FrameBox | null => {
    const r = this.stockElement(name);
    const stage = (this.screen?.element ?? this.container).getBoundingClientRect();
    if (!r?.height || !stage.height) return null;
    const k = 0.6 / stage.height;
    const left = stage.left + stage.width / 2 - 0.4 / k;
    return { left: (r.left - left) * k, right: (r.right - left) * k, top: (stage.bottom - r.top) * k, bottom: (stage.bottom - r.bottom) * k };
  };
  /** Where the game's pieces the map hangs frames on stood at the last build: a board that moves,
   *  folds or goes is a rebuild. */
  private stockKey(model: FrameModel): string {
    let key = "";
    for (const name of this.tree?.stock ?? model.boardPieces.map((f) => f.name)) {
      const r = this.stockRect(name);
      key += r ? `${r.left.toFixed(3)},${r.top.toFixed(3)},${r.right.toFixed(3)},${r.bottom.toFixed(3)};` : "-;";
    }
    return key;
  }
  private builtStock = "";

  /** Poll, every frame. `model` null (or holding no frame of the map's) takes it down. */
  /**
   * Where one of the map's frames is ON SCREEN, in the frame API's own units — the 0.8 × 0.6
   * box, y up from its bottom edge. Null while the frame is not drawn. For the game's own
   * console pieces a script anchors to a frame it built (compat/stockFrames.ts).
   */
  rectOf(handle: number): FrameBox | null {
    const name = this.tree?.names.get(handle);
    const el = name ? this.screen?.frame(name) : null;
    const box = this.tree ? this.screen?.frame(this.tree.clipped) : null;
    if (!el || !box) return null;
    const b = box.getBoundingClientRect();
    if (!b.height) return null;
    const r = el.getBoundingClientRect();
    const k = 0.6 / b.height;
    return { left: (r.left - b.left) * k, right: (r.right - b.left) * k, top: (b.bottom - r.top) * k, bottom: (b.bottom - r.bottom) * k };
  }

  update(model: FrameModel | null): void {
    this.marks.update(model);
    if (!model || !model.frames.size) {
      this.teardown();
      return;
    }
    const at = performance.now();
    for (const fx of this.effects.values()) fx?.tick(at - this.lastTick);
    this.lastTick = at;
    const stock = this.stockKey(model);
    if (model.revision !== this.builtRevision || stock !== this.builtStock) {
      const now = performance.now();
      if (this.mounting || now - this.lastBuild < REBUILD_MS) return;
      this.lastBuild = now;
      void this.build(model);
      return;
    }
    if (model.textRevision !== this.textRevision && this.screen && this.tree) {
      this.textRevision = model.textRevision;
      for (const h of model.textChanged) {
        const name = this.tree.textNames.get(h) ?? this.tree.names.get(h);
        const f = model.frames.get(h);
        if (!name || !f) continue;
        this.texts[name] = f.text; // a later RESIZE rebuilds from these
        this.screen.setText(name, f.text);
      }
      model.textChanged.clear();
    }
    if (model.valueRevision !== this.valueRevision && this.screen && this.tree) {
      this.valueRevision = model.valueRevision;
      for (const h of model.valueChanged) this.fill(this.screen, this.tree.bars.get(h));
      model.valueChanged.clear();
    }
  }

  /** Show as much of a bar's picture as its value says (scriptFrameTree `fillBar`). */
  private fill(screen: FdfScreen, bar: { fill: string; frame: FrameObj } | undefined): void {
    const el = bar && screen.frame(bar.fill);
    if (el) el.style.clipPath = `inset(0 ${((1 - barFill(bar.frame)) * 100).toFixed(2)}% 0 0)`;
  }

  private async build(model: FrameModel): Promise<void> {
    this.mounting = true;
    const revision = model.revision;
    const textRevision = model.textRevision;
    const valueRevision = model.valueRevision;
    try {
      const prev = this.screen;
      const texts: Record<string, string> = {};
      const next = await mountFdfScreen({
        container: this.container,
        vfs: this.files(),
        fdfPath: STRINGS_FDF,
        // The install's own files the script's templates came out of (compat/frames.ts).
        includeFdf: [...model.gameFiles],
        rootFrame: SCRIPT_UI_ROOT,
        overlayClass: "fdf-ingame script-frames",
        skin: this.skin,
        artCache: this.art,
        // Per build, resize included: the model as it stands, and its texts copied into the
        // override object before the renderer reads it.
        buildRoot: (lib) => {
          for (const s of model.sources) lib.loadOverride(s.id, s.text);
          const tree = buildScriptFrameTree(model, lib, this.stockRect);
          Object.assign(texts, tree.texts);
          this.tree = tree;
          return tree.root;
        },
        textOverrides: texts,
        onBuild: (screen) => this.wire(screen),
      });
      this.screen = next;
      this.texts = texts;
      model.textChanged.clear();
      this.builtRevision = revision;
      this.textRevision = textRevision;
      this.valueRevision = valueRevision;
      this.builtStock = this.stockKey(model); // off the tree just built: it names what to watch
      prev?.dispose(); // swap only once the new one is up, so the panel never blinks
      this.leaveGone(next);
    } catch (err) {
      console.warn("[script frames] could not mount the map's frames:", err);
      this.screen = null;
      this.builtRevision = model.revision; // do not retry a broken tree every frame
      this.builtStock = this.stockKey(model);
    } finally {
      this.mounting = false;
    }
  }

  /** Per build (and rebuild on resize): hide the tooltips, and hang the mouse on the frames
   *  that answer it. */
  private wire(screen: FdfScreen): void {
    const tree = this.tree;
    if (!tree) return;
    this.tipLayer?.replaceChildren(); // the last build's tooltips are not this one's
    // The 4:3 box holds the frames the game will not let out of it (scriptFrameTree's header).
    const box = screen.frame(tree.clipped);
    if (box) box.style.overflow = "hidden";
    // A TEXT taller than the box its script gave it spills over, half above and half below when it
    // is centred. OURS: no source says what the client does there, and the clip the game's own
    // FDF boxes get cut Survival Chaos Reborn's two-line instructions through the letters.
    for (const name of tree.textFrames) {
      const el = screen.frame(name);
      if (el) el.style.overflow = "visible";
    }
    for (const { tip } of tree.tooltips) {
      const el = screen.frame(tip);
      if (el) el.style.visibility = "hidden";
    }
    for (const bar of tree.bars.values()) this.fill(screen, bar);
    this.raise(screen, tree.overConsole);
    for (const fx of this.effects.values()) fx?.clearOverlays();
    for (const { name, model } of tree.sprites) {
      const el = screen.frame(name);
      const fx = el ? this.effectOf(model) : null;
      if (!el || !fx) continue;
      const ring = fx.makeOverlay();
      ring.style.setProperty("--modal-fx-overhang", `${(MODAL_FX_OVERHANG * 100).toFixed(3)}%`);
      ring.hidden = false;
      el.style.overflow = "visible";
      el.appendChild(ring);
    }
    for (const [name, opacity] of Object.entries(tree.alpha)) {
      const el = screen.frame(name);
      if (el) el.style.opacity = String(opacity);
    }
    for (const [name, level] of Object.entries(tree.levels)) {
      const el = screen.frame(name);
      if (el) el.style.zIndex = String(level);
    }
    for (const name of tree.disabled) screen.setEnabled(name, false);
    for (const l of tree.listen) {
      const el = screen.frame(l.name);
      if (!el) continue;
      el.style.pointerEvents = "auto";
      const tips = tree.tooltips.filter((t) => t.owner === l.name).flatMap((t) => {
        const el = screen.frame(t.tip);
        return el ? [{ el, grow: t.grow }] : [];
      });
      el.addEventListener("mouseenter", (e) => {
        for (const t of tips) {
          this.lift(t.el);
          this.fit(screen, t.el, t.grow);
          t.el.style.visibility = "visible";
        }
        this.mouse = { x: e.clientX, y: e.clientY };
        // A REBUILD puts a new element under a mouse that never moved, and the browser calls that
        // an enter. It is the same frame, so the script hears nothing: a map that scales a button
        // on ENTER (Kobold Kingdom, every button) would change the panel, which is a rebuild, which
        // was an enter again, for as long as the mouse stood there.
        if (this.hovered?.handle === l.handle) return;
        const last = this.hovered;
        this.hovered = { handle: l.handle, leaves: l.events.includes(MOUSE_LEAVE) };
        if (last?.leaves) this.onEvent(last.handle, MOUSE_LEAVE); // its element went with a rebuild
        if (l.events.includes(MOUSE_ENTER)) this.onEvent(l.handle, MOUSE_ENTER);
      });
      el.addEventListener("mouseleave", (e) => {
        this.mouse = { x: e.clientX, y: e.clientY };
        for (const t of tips) t.el.style.visibility = "hidden";
        if (this.hovered?.handle !== l.handle) return; // already told (leaveGone)
        // Onto the same frame's newer element, or off the old one as it is taken down.
        const now = this.tree?.listen.find((x) => x.handle === l.handle);
        const fresh = now && this.screen?.frame(now.name);
        if (fresh && fresh !== el && fresh.contains(e.relatedTarget as Node | null)) return;
        this.hovered = null;
        if (l.events.includes(MOUSE_LEAVE)) this.onEvent(l.handle, MOUSE_LEAVE);
      });
      if (l.button || l.events.includes(CONTROL_CLICK)) {
        el.addEventListener("mousedown", (e) => {
          if (e.button === 0) this.pressed = { handle: l.handle, el };
        });
        const click = (): void => {
          if (el.classList.contains("fdf-disabled")) return;
          if (l.events.includes(CONTROL_CLICK)) this.onEvent(l.handle, CONTROL_CLICK);
        };
        // A press and its release are one click when they are on one FRAME. The browser wants one
        // ELEMENT, and makes no click of a press a rebuild came in the middle of.
        el.addEventListener("mouseup", (e) => {
          const down = this.pressed;
          if (e.button !== 0) return;
          this.pressed = null;
          if (down?.handle === l.handle && down.el !== el) click();
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          click();
        });
      }
    }
  }

  /** The frame the mouse is on, as the script has been told. A frame, not an element: a panel that
   *  changes is rebuilt under the mouse. */
  private hovered: { handle: number; leaves: boolean } | null = null;
  /** Where the mouse is, wherever that is: an element a rebuild took away says nothing when the
   *  mouse goes, so the last place seen OVER it is not where the mouse is now. */
  private mouse = { x: -1, y: -1 };
  /** The frame the left button went down on, and the element it then was. */
  private pressed: { handle: number; el: HTMLElement } | null = null;
  private readonly onMouse = (e: MouseEvent): void => {
    this.mouse = { x: e.clientX, y: e.clientY };
    if (this.screen && !this.mounting) this.leaveGone(this.screen);
  };

  /**
   * A frame that is hidden, destroyed or moved away UNDER the mouse has been left, and the script is
   * told so. A browser says nothing when an element goes from under the pointer, and a map may have no
   * other cue: Kobold Kingdom hides its tooltips on FRAMEEVENT_MOUSE_LEAVE alone, so the words of the
   * title button that was pressed stayed on screen for the rest of the game.
   */
  private leaveGone(screen: FdfScreen): void {
    const h = this.hovered;
    if (!h) return;
    const l = this.tree?.listen.find((x) => x.handle === h.handle);
    const r = l && screen.frame(l.name)?.getBoundingClientRect();
    const { x, y } = this.mouse;
    if (r && x >= r.left && x < r.right && y >= r.top && y < r.bottom) return;
    this.hovered = null;
    if (h.leaves) this.onEvent(h.handle, MOUSE_LEAVE);
  }

  /**
   * What draws a SPRITE frame's model. One model so far, the ring of sparks the game lays over a
   * button that stands on, in whatever colours the map's copy has (ui/modalButtonFx.ts): it is what
   * a script marks a picked button with, by sizing the sprite over it. Any other model is not drawn.
   */
  private effectOf(path: string): ModalButtonFx | null {
    const key = path.replace(/\//g, "\\").replace(/\.mdl$/i, ".mdx").toLowerCase();
    const known = this.effects.get(key);
    if (known !== undefined) return known;
    let fx: ModalButtonFx | null = null;
    const bytes = this.files().rawBytes(key);
    if (bytes) {
      try {
        const model = new MdlxModel();
        model.load(bytes);
        const ramp = modalRampOf(model);
        const spark = ramp && this.files().rawBytes(HERO_SPARK);
        if (ramp) fx = new ModalButtonFx(spark ? blpToCanvas(spark) : null, ramp);
      } catch (err) {
        console.warn(`[script frames] could not read the model ${path}:`, err);
      }
    }
    this.effects.set(key, fx);
    return fx;
  }

  /** Put the frames a script pinned to the console's buttons over the console, where they stood:
   *  the overlay itself is under our HUD, whose empty slot took the mouse from W3Champions' loot
   *  icons. */
  private raise(screen: FdfScreen, names: string[]): void {
    if (names.length && !this.overLayer) {
      this.overLayer = document.createElement("div");
      this.overLayer.className = "script-over-console";
      this.container.appendChild(this.overLayer);
    }
    const layer = this.overLayer;
    if (!layer) return;
    const at = layer.getBoundingClientRect();
    const put = names.flatMap((n) => {
      const el = screen.frame(n);
      return el ? [{ el, r: el.getBoundingClientRect() }] : [];
    });
    layer.replaceChildren(...put.map((p) => p.el)); // the last build's are not this one's
    for (const { el, r } of put) {
      el.style.left = `${r.left - at.left}px`;
      el.style.top = `${r.top - at.top}px`;
    }
  }
  private overLayer: HTMLElement | null = null;

  /** Put a tooltip in the layer over everything, where it stood. Once a build: it stays there,
   *  hidden, until the frames are built again. */
  private lift(tip: HTMLElement): void {
    if (!this.tipLayer) {
      this.tipLayer = document.createElement("div");
      this.tipLayer.className = "script-tips";
      document.body.appendChild(this.tipLayer);
    }
    if (tip.parentElement === this.tipLayer) return;
    const at = tip.getBoundingClientRect();
    tip.style.left = `${at.left}px`;
    tip.style.top = `${at.top}px`;
    tip.dataset.top = String(at.top);
    tip.dataset.height = String(at.height);
    this.tipLayer.appendChild(tip);
  }

  /** Make a tooltip as tall as what it says. The script sizes its box by counting letters, so a
   *  long name wraps, and the line that wrapped hung out under the border. Measured at every
   *  hover, since the text changes between them, and never smaller than the script's own box. */
  private fit(screen: FdfScreen, tip: HTMLElement, grow: "down" | "up" | "middle"): void {
    const top = Number(tip.dataset.top);
    const base = Number(tip.dataset.height);
    tip.style.top = `${top}px`;
    let first = Infinity;
    let last = -Infinity;
    for (const span of tip.querySelectorAll("span")) {
      if (!span.textContent?.trim()) continue;
      // A box the file sized clips what overflows it (ui/fdf/render.ts paintText), so it grows too.
      const box = span.parentElement!;
      if (box !== tip && span.offsetHeight > box.offsetHeight + 1) box.style.height = `${span.offsetHeight}px`;
      const r = span.getBoundingClientRect();
      first = Math.min(first, r.top);
      last = Math.max(last, r.bottom);
    }
    if (last < first) return;
    // The air under the last line is the air over the first.
    const at = tip.getBoundingClientRect().top;
    const height = Math.max(base, Math.ceil(last - at + Math.max(0, first - at)));
    if (height !== tip.offsetHeight && !screen.resizeBackdrop(tip, height)) tip.style.height = `${height}px`;
    const extra = height - base;
    const y = grow === "up" ? top - extra : grow === "middle" ? top - extra / 2 : top;
    tip.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height))}px`;
  }

  private teardown(): void {
    this.tipLayer?.remove();
    this.tipLayer = null;
    this.overLayer?.remove();
    this.overLayer = null;
    this.screen?.dispose();
    this.screen = null;
    this.tree = null;
    this.effects.clear();
    this.hovered = null;
    this.pressed = null;
    this.builtRevision = -1;
    this.textRevision = -1;
    this.valueRevision = -1;
  }

  dispose(): void {
    window.removeEventListener("mousemove", this.onMouse, true);
    this.marks.dispose();
    this.teardown();
  }
}
