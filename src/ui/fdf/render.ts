import type { DataSource } from "../../vfs/types";
import { modalOver } from "../modal";
import { blpToCanvas } from "../../render/blputil";
import { isConsoleTile } from "../consoleCaps";
import { imageBytes } from "../../render/assetSolver";
import { wc3StripMarkup, wc3ToHtml } from "../wc3Text";
import { gameFontStack, gameFontsReady, onGameFontsReady } from "../gameFont";
import type { FdfFrame } from "./parser";
import { FdfLibrary, firstProp, hasFlag, numProp, propagateDecorate, strProp } from "./library";
import {
  fitBox, fontSizeOf, layout, stretchBox, toPixels, UI_HEIGHT,
  type FitBox, type LaidOutFrame, type MeasureTextLines,
} from "./layout";
import { fadePanels, FADE_MS, LATE_PANEL_DELAY_MS, type PanelDirection } from "./anim";
import { applyOverride, layer, type FdfOverride } from "../../overrides";
import { widescreen } from "../widescreen";
import { fitRowLabels, joinLabelBreaks } from "./rowLabels";
import {
  buildCheckBox, buildEditBox, buildList, buildPopup, buildScrollFrame, buildSlider, buildTextArea,
  widgetKind,
  type CheckBoxControl, type EditBoxControl, type ListControl, type PopupControl,
  type PopupMenuStyle, type ScrollBarStyle, type SliderControl, type TextAreaControl, type WidgetKind,
} from "./widgets";

// FDF → DOM renderer (issue #54). Builds the game's frames as absolutely-positioned
// DOM over the 3D background: BACKDROP as composited chrome from the real BLPs,
// TEXT with WC3 markup, and the button family (GLUETEXTBUTTON/GLUEBUTTON/TEXTBUTTON)
// with mouse-over / pushed states and shortcut keys. We ship no Blizzard assets —
// every texture is read from the user's own mounted install at runtime.

// The BackdropEdgeFile is one row of 8 square tiles. Determined empirically from the
// real GlueScreen-Button1-BackdropBorder.blp (256×32): tiles 0–3 are straight edge
// strips, 4–7 are the corners. These indices are tuned against the live render.
const EDGE_TILE = { L: 0, R: 1, T: 2, B: 3, UL: 4, UR: 5, LL: 6, LR: 7 };

/** The space (world units) a `oneLineLabels` row label keeps before its pulldown's frame. Ours:
 *  the pulldown's blue face starts 0.012 inside that frame (`OptionsPopupMenuTemplate`'s
 *  SetPoint), so this is a little under half the gap the visible type ends up with. */
const ROW_LABEL_GAP = 0.004;

/**
 * OUR flag, not the game's: "put an opaque plate under this backdrop's background".
 *
 * WC3's backdrops are see-through by default and most of them mean it — the map list, the
 * tooltips, the campaign chapter rows are all a wash over what is behind them. The cinematic
 * letterbox is the exception: its bars hide the world outright, and the night elf stone that
 * makes them carries enough alpha that a bright map read straight through it.
 *
 * The bars used to get that from `background: #000` on the ELEMENT, which is wrong in the
 * other direction: an element's colour fills the whole frame, and these two frames
 * deliberately do not — each insets its background so its border ornament overhangs open
 * screen (see backgroundInsets). So the plate is drawn here instead, inside the inset, and
 * only for the frames that ask. `ui/cinematicPanel.ts` is the only thing that asks.
 */
export const OPAQUE_BACKDROP = "OpenWar3OpaqueBackdrop";

/** Font stack for menu text: Warcraft III's own Friz Quadrata TT, read out of the
 *  player's archives at runtime (ui/gameFont.ts) — the glue screens use the same
 *  face as the rest of the game. Call it, don't cache it: the stack is only the
 *  fallback chain until an install is mounted. */
export const uiFont = gameFontStack;

// The click a button makes belongs to the UI, not to any one screen: every FDF button in
// the game answers with the same sound (UISounds.slk's `GlueScreenClick` in the menus,
// `MenuButtonClick` in-game — and both rows name the same Sound\Interface\BigButtonClick.wav).
// So it is wired once, as a hook the host fills in with its SoundBoard, rather than passed
// down through every screen's mount options to end up at the same place anyway.
let clickSound: (() => void) | null = null;

/** Give every FDF button its click sound (null to silence them). */
export function setFdfClickSound(play: (() => void) | null): void {
  clickSound = play;
}

/**
 * Make that same sound for something that was NOT a click.
 *
 * A screen has two doors and the game does not tell them apart: F9 opens the Quest Log and
 * Escape shuts it with exactly the click its Done button makes. So the keyboard routes call
 * this rather than reaching for a sound of their own — whatever the buttons are playing, they
 * play, and the two can never drift apart.
 */
export function playFdfClick(): void {
  clickSound?.();
}

/** Any of the behaviour controllers a widget frame gets (ui/fdf/widgets.ts). */
type FdfControl = EditBoxControl | PopupControl | ListControl | CheckBoxControl | TextAreaControl | SliderControl;

export interface FdfScreenHandlers {
  /** frameName → click handler. Also fired by the frame's ControlShortcutKey. Most frames
   *  have none, so a lookup is honestly `| undefined`. */
  [frameName: string]: (() => void) | undefined;
}

export interface FdfScreenOptions {
  container: HTMLElement;
  vfs: DataSource;
  fdfPath: string;
  /** Further .fdf files to load into the library before `buildRoot` runs. A screen the
   *  engine composes from several files (the Custom Game screen pulls its list, its player
   *  rows and its info pane from three more) needs their templates in scope. */
  includeFdf?: string[];
  /** The FDF frame to mount. Ignored when `buildRoot` is given. */
  rootFrame: string;
  /** Synthesize the root instead of looking one up (7.19). The engine's in-game panels
   *  aren't whole screens in the FDF — the game *composes* them from templates at
   *  runtime: a `ScriptDialog` gets N `ScriptDialogButton`s stacked inside it, a
   *  `Leaderboard` gets a row per player. This is the hook for building that composite
   *  out of the real templates, so the chrome still comes from the game's own files. */
  buildRoot?(lib: FdfLibrary, measureLines?: MeasureTextLines): FdfFrame;
  /** Place the root at the centre of the screen at its own Width/Height, rather than
   *  stretching it over the whole viewport — how WC3 puts a dialog on screen. */
  centerRoot?: boolean;
  /** Centre the root across the screen but hang its TOP edge `IN_GAME_PANEL_TOP` below the top
   *  of it, so a taller panel grows DOWNWARDS. For the four menus the console's buttons open (F9
   *  Quests, F10 Menu, F11 Allies, F12 Log) and nothing else, the developer's call: every other
   *  box over a match is centred. Takes `centerRoot`'s place. */
  hangRoot?: boolean;
  /** Lay the screen out in the authored 4:3 box STRETCHED across the viewport, rather than
   *  scaled by height with the extra width given away. For a screen that is one full-screen
   *  PICTURE with things printed on it — see `stretchBox`. The loading screen is the only one. */
  stretchRoot?: boolean;
  /** Extra class on the overlay. `fdf-ingame` keeps it visible during a match (the glue
   *  screens hide themselves then — see style.css). */
  overlayClass?: string;
  /** Which `UI\war3skins.txt` section decorates this screen's textures ("Human", "Orc",
   *  "NightElf", "Undead"). WC3 skins the in-game panels by the local player's race.
   *  Default: the table's own `[Default]` (Human art). */
  skin?: string;
  handlers?: FdfScreenHandlers;
  /** frameName → literal text, overriding the FDF (e.g. "Battle.net" → "Online"). */
  textOverrides?: Record<string, string>;
  /**
   * Keep every row label (a TEXT frame named `…Label`) on ONE line: a line break its string
   * carries is joined, and a label that would reach its `…Backdrop` pulldown is set smaller.
   * For a settings screen, whose rows chain off each other's labels — see `rowLabels.ts`.
   */
  oneLineLabels?: boolean;
  /** BUTTON frameName → accelerator letter, overriding its `ControlShortcutKey`. The
   *  accelerator and the gilded letter in the caption are one thing to the player, so a
   *  screen that renames a button with `textOverrides` has to re-point its shortcut too —
   *  "Battle.net" answers B, and "Online" has no B in it to gild. */
  shortcutOverrides?: Record<string, string>;
  /**
   * Turn this screen's one-letter button accelerators OFF (issue #137).
   *
   * For a screen whose letters are something else's: the hotkey editor's key box takes them.
   * (The two map-list screens once mounted with it too, while typing at the list was the map
   * search; the search is a Ctrl+F box now — ui/mapFind.ts — and their buttons answer again.)
   */
  noShortcutKeys?: boolean;
  /** Optional SPRITE frameName → BLP path, to draw a static stand-in for a 3D sprite. */
  sprites?: Record<string, string>;
  /** Frame names to skip (WC3's glue scripts hide these sub-panels initially). */
  hidden?: string[];
  /** Widen the button widgets by this factor (text size unchanged) — as tuned at 16:9, and
   *  blended back to 1 on a 4:3 screen, which has no extra width to fill (ui/widescreen.ts).
   *  Default 1. */
  buttonWidthScale?: number;
  /** The frames that make up this screen's PANELS — the groups whose contents fade out and
   *  back in between menus (issue #61). Each named frame fades as one. Defaults to the
   *  root's direct children. */
  panels?: string[];
  /** Panels that come in LATE: they fade out with everything else, but on the way in they
   *  wait for the chrome to finish landing and only then appear (ui/fdf/anim.ts). For the
   *  contents a screen fills itself in with, rather than the furniture it arrives with. */
  latePanels?: string[];
  /** BUTTON frames that behave as dropdowns (PlayerSlot's TeamButton / ColorButton are
   *  declared as plain BUTTONs in the FDF; the engine gives them a menu). */
  dropdownButtons?: string[];
  /**
   * The BUTTON frames whose click makes NO sound — a predicate on the frame name, because the
   * frames that need it are stamped at runtime under names of their own (`QuestListItemButton7`).
   * Every other FDF button answers with the UI's click (`setFdfClickSound`); the Quest Log's
   * rows are the exception the real client shows: selecting a quest is silent.
   */
  silentButton?: (frameName: string) => boolean;
  /** Called after every build — including the rebuilds a resize triggers — so the screen
   *  can (re)fill its widgets from its own model. Widgets are DOM, and a rebuild throws
   *  the old DOM away; this is the hook that puts the contents back. */
  onBuild?: (screen: FdfScreen) => void;
  /**
   * OpenWar3's OWN FrameDef layers on top of this screen's files — see `src/overrides/`.
   *
   * The install's `UI\FrameDef\` belongs to the player and is never modified, so a control
   * the 2003 UI has no frame for (the Computer+ checkbox of issue #124) arrives this way
   * instead: the override's frames and strings go into the library once, at mount, and its
   * add/remove edits are applied to the frame tree on every build.
   */
  overrides?: readonly FdfOverride[];
  /** The decoded art, kept by the CALLER across mounts — for a screen that is mounted again
   *  and again out of the same files. A mount otherwise decodes for itself and forgets, which
   *  is right for a glue screen opened once and was most of a frame for the map's own panels
   *  (ui/scriptFrames.ts): Gaias Retaliation's HUD changes several times a second, and every
   *  rebuild decoded each of its TGAs afresh and encoded each back into a PNG — 43% of all
   *  CPU in a profiled minute, and 5 frames a second. The same canvas build after build is
   *  also what lets the encoders below (`artUrl`, `glowUrl`) answer from memory. */
  artCache?: Map<string, HTMLCanvasElement | null>;
}

/** A mounted FDF screen: a full-viewport overlay that relayouts on resize. */
export interface FdfScreen {
  element: HTMLElement;
  relayout(): void;
  dispose(): void;
  /** The DOM element built for a named frame, if it is on screen. */
  frame(name: string): HTMLElement | null;
  /** Replace a TEXT frame's contents (WC3 markup allowed). */
  setText(name: string, text: string): void;
  /** Make a BACKDROP `height` px tall and draw its border again at that size — its art is
   *  composed to its box, so a stretched one would stretch the border with it. False for an
   *  element that is not a backdrop of this build. */
  resizeBackdrop(el: HTMLElement, height: number): boolean;
  /** Grey a control out — buttons take their FDF ControlDisabledBackdrop. */
  setEnabled(name: string, on: boolean): void;
  /**
   * Stop the screen answering the mouse and the keyboard, WITHOUT greying it out. Used on
   * the screen that is arriving: it must not be clickable before it has landed, but it also
   * must not fade up looking disabled and then pop to normal once it does.
   */
  setInteractive(on: boolean): void;
  /**
   * Disable EVERY button and control on the screen at once — the reference does this the
   * moment a menu button is clicked, so the whole panel is visibly dead while it leaves.
   * A screen-wide gate, not a bulk setEnabled: it doesn't clobber the per-control state the
   * screen chose (a greyed-out "Advanced Options" is still greyed out when it's lifted).
   */
  setAllDisabled(on: boolean): void;
  editBox(name: string): EditBoxControl | null;
  popup(name: string): PopupControl | null;
  list(name: string): ListControl | null;
  checkBox(name: string): CheckBoxControl | null;
  textArea(name: string): TextAreaControl | null;
  slider(name: string): SliderControl | null;
  /** Fade this screen's panel contents out or in across the chrome clip's window (ui/fdf/anim.ts).
   *  The panel itself is moved by the 3D chrome; only its contents live here. */
  animatePanels(dir: PanelDirection, durationMs: number): Promise<void>;
}

/** Parse `fdfPath`, resolve `rootFrame` (or synthesize one), and build it into `container`. */
export async function mountFdfScreen(opts: FdfScreenOptions): Promise<FdfScreen> {
  const lib = new FdfLibrary(opts.vfs);
  if (opts.skin) lib.skin = opts.skin;
  await lib.load(opts.fdfPath);
  for (const path of opts.includeFdf ?? []) await lib.load(path);
  // …and OUR layer last, so an override's frames and strings sit on top of every file the
  // install supplied (src/overrides/).
  for (const o of opts.overrides ?? []) layer(lib, o);
  // buildRoot runs per BUILD, not once: a composed screen's frame tree depends on state
  // that changes (the Custom Game screen grows a player row per slot in the chosen map).
  // `measureLines` is the layout's own word-wrap, handed to a composed root that has to size
  // ITSELF off its text (a ScriptDialog grows to hold a message that wraps). It needs the
  // screen's fit, so only a build has one — the first call below is a dry run.
  const makeRoot = (measureLines?: MeasureTextLines): FdfFrame => {
    const r = opts.buildRoot ? opts.buildRoot(lib, measureLines) : lib.resolveRoot(opts.rootFrame);
    if (!r) throw new Error(`FDF: frame "${opts.rootFrame}" not found in ${opts.fdfPath}`);
    // After `buildRoot`, so an override can edit a tree the screen composed for itself — the
    // Custom Game screen's Advanced Options pane only exists once it has been adopted.
    for (const o of opts.overrides ?? []) applyOverride(lib, r, o);
    propagateDecorate(r); // an ancestor's DecorateFileNames covers everything beneath it
    return r;
  };
  let root = makeRoot();

  const blpCache = opts.artCache ?? new Map<string, HTMLCanvasElement | null>();
  const blpCanvas = (path: string): HTMLCanvasElement | null => {
    if (!path) return null;
    if (blpCache.has(path)) return blpCache.get(path)!;
    // The skin table is inconsistent about the extension — `GoldIcon` ends in `.blp` and
    // `ConsoleTexture01` does not (`UI\Console\Human\HumanUITile01`). The engine does not
    // care; neither should we, or the entire console strip resolves to nothing.
    // A map's own skin may name the twin of what it ships (imageBytes).
    const bytes = imageBytes(path, (p) => opts.vfs.rawBytes(p));
    // `reviveDeadAlpha` is the UI chrome's own quirk: the night elf and undead button faces
    // are painted textures shipped with an all-zero alpha channel, and the game draws them
    // (see render/blputil.ts). It has to be asked for at DECODE time — a canvas premultiplies,
    // so by the time a backdrop is composed the colour is already gone.
    const canvas = bytes ? blpToCanvas(bytes, { reviveDeadAlpha: true, consoleTile: isConsoleTile(path) }) : null;
    blpCache.set(path, canvas);
    return canvas;
  };

  const overlay = document.createElement("div");
  overlay.className = opts.overlayClass ? `fdf-screen ${opts.overlayClass}` : "fdf-screen";

  const shortcuts = new Map<string, () => void>(); // key (lowercase) → handler
  const elements = new Map<string, HTMLElement>(); // frame name → its DOM node
  const backdrops = new WeakMap<HTMLElement, (height: number) => void>();
  const controls = new Map<string, EditBoxControl | PopupControl | ListControl>();
  let disposers: Array<() => void> = [];

  const build = (): void => {
    for (const off of disposers) off();
    disposers = [];
    // A scrolling FRAME keeps its place across the rebuild. The lobby relayouts whenever the
    // seating changes shape (a joiner takes a bench seat, a row's widgets come and go), and
    // a host that had scrolled down to the bench would otherwise be thrown back to the top
    // every time somebody arrived.
    const scrollAt = new Map<string, number>();
    for (const [name, el] of elements) {
      const view = el.querySelector<HTMLElement>(":scope > .fdf-scroll-view");
      if (view) scrollAt.set(name, view.scrollTop);
    }
    overlay.textContent = "";
    shortcuts.clear();
    elements.clear();
    controls.clear();
    // Fit to the overlay's OWN box, not the window. CSS decides what that box is — the whole
    // window for the menus, the 16:9 game stage for the in-game screens (style.css) — so a
    // frame anchored TOPRIGHT lands on the right edge of the frame it belongs to. Measuring
    // the window here is what threw the multiboard and the leaderboard off once the game got
    // letterboxed: they were laid out for a box wider than the one they were drawn in.
    const vw = overlay.clientWidth || window.innerWidth;
    const vh = overlay.clientHeight || window.innerHeight;
    const fit = opts.stretchRoot ? stretchBox(vw, vh) : fitBox(vw, vh);
    // The text every frame is measured and painted with: the caller's overrides, and on a screen
    // whose row labels stay on one line, those labels with their line breaks joined (rowLabels.ts).
    let texts: Record<string, string> = opts.textOverrides ?? {};
    const measureLines: MeasureTextLines = (f, w) => measureTextFrameLines(f, lib, texts, fit, w);
    root = makeRoot(measureLines);
    if (opts.oneLineLabels) {
      const joined: Record<string, string> = {};
      joinLabelBreaks(root, lib, joined, texts);
      texts = { ...joined, ...texts };
    }
    // Root fills the full screen width (worldW × 0.6) so TOPRIGHT-anchored frames land
    // on the screen's right edge, not a centred 4:3 box's right edge. A CENTRED root
    // instead keeps its own Width/Height and sits in the middle — how the game puts a
    // dialog up: ScriptDialog declares Width 0.288f / Height 0.112f and nothing else.
    const box = opts.centerRoot || opts.hangRoot
      ? centreBox(numProp(root, "Width") ?? fit.worldW, numProp(root, "Height") ?? UI_HEIGHT, fit.worldW, opts.hangRoot)
      : { x: 0, y: 0, w: fit.worldW, h: UI_HEIGHT };
    // A shrink-wrapped TEXT frame is measured in PIXELS and handed back a world width, and the
    // two axes of that conversion are DIFFERENT on a stretched screen: the glyphs are set at
    // `scale` (type never stretches) while the box they land in is drawn at `scale × xScale`.
    // Use one number for both and the box comes out `xScale` too wide for its own text, which
    // on the loading screen parked "WAITING FOR OTHER PLAYERS" 45px left of its bar.
    const { tree } = layout(
      root, box, widescreen(opts.buttonWidthScale ?? 1, 1, vw / vh),
      (f) => measureTextFrame(f, lib, texts, fit),
      measureLines,
    );
    renderFrame(tree, overlay, {
      lib, fit, blpCanvas, overlay,
      handlers: opts.handlers ?? {},
      textOverrides: texts,
      shortcutOverrides: opts.shortcutOverrides ?? {},
      sprites: opts.sprites ?? {},
      hidden: new Set(opts.hidden ?? []),
      dropdownButtons: new Set(opts.dropdownButtons ?? []),
      silentButton: opts.silentButton,
      scrollAt, shortcuts, elements, controls, disposers, backdrops,
    });
    if (opts.oneLineLabels) fitRowLabels(elements, ROW_LABEL_GAP * fit.scale);
    opts.onBuild?.(screen);
    // A rebuild in the middle of a panel fade (see `animate`) carries the fade's current alpha
    // onto the elements it just made — fresh DOM is fully opaque, and painted so it would put
    // the contents up before the chrome carrying them has landed.
    for (const [lateOnes, t] of [[false, fadeEarly], [true, fadeLate]] as const) {
      if (t.alpha === null) continue;
      for (const el of panelEls(lateOnes)) el.style.opacity = t.alpha >= 1 ? "" : String(t.alpha);
    }
  };

  const late = new Set(opts.latePanels ?? []);
  /** The live alpha of an in-flight `animate`, per group; null when nothing is fading. */
  const fadeEarly: { alpha: number | null } = { alpha: null };
  const fadeLate: { alpha: number | null } = { alpha: null };

  /** The panel elements this screen slides — the named panels, else the root's children. */
  const panelEls = (lateOnes: boolean): HTMLElement[] => {
    const names = opts.panels ?? root.children.map((c) => c.name).filter(Boolean);
    return names
      .filter((n) => late.has(n) === lateOnes)
      .map((n) => elements.get(n))
      .filter((el): el is HTMLElement => !!el);
  };

  /**
   * Fade the screen's contents. The late panels ride the SAME call — going out they leave
   * with everyone else, and coming in they get a longer window, which is all "late" means:
   * fadePanels puts an entrance at the END of the window it is given, so handing the late
   * ones the chrome's window plus a beat plus the fade lands their fade just after the
   * chrome has settled. Both are awaited, so the screen isn't live before it is all there.
   */
  const animate = (dir: PanelDirection, durationMs: number): Promise<void> => {
    const lateWindow = dir === "in" ? durationMs + LATE_PANEL_DELAY_MS + FADE_MS : durationMs;
    return Promise.all([
      fadePanels(() => panelEls(false), dir, durationMs, fadeEarly),
      fadePanels(() => panelEls(true), dir, lateWindow, fadeLate),
    ]).then(() => undefined);
  };

  const screen: FdfScreen = {
    element: overlay,
    relayout: build,
    frame: (name) => elements.get(name) ?? null,
    setText(name, text): void {
      const el = elements.get(name);
      if (!el) return;
      // A TEXTAREA's words are its lines, not a label. ONE line, whatever breaks are in it: a
      // colour left open runs on across them.
      const area = controls.get(name) as Partial<TextAreaControl> | undefined;
      if (area?.setLines) return area.setLines([text]);
      // An EDITBOX: its text is the input's value (see the "edit" branch of the build).
      const edit = controls.get(name);
      if (edit && el.querySelector("input.fdf-editbox-input")) {
        (edit as EditBoxControl).value = wc3StripMarkup(text);
        return;
      }
      const span = el.querySelector("span");
      if (span) span.innerHTML = wc3ToHtml(text);
    },
    resizeBackdrop(el, height): boolean {
      const repaint = backdrops.get(el);
      if (!repaint) return false;
      el.style.height = `${height}px`;
      repaint(height);
      return true;
    },
    setEnabled(name, on): void {
      const el = elements.get(name);
      if (el) el.classList.toggle("fdf-disabled", !on);
      const control = controls.get(name);
      control?.setEnabled(on);
    },
    // Both gates are ONE CLASS on the overlay, so neither touches per-control state and both
    // lift cleanly. `inert` only takes the pointer events; `disabled` also greys everything.
    setInteractive(on): void {
      overlay.classList.toggle("fdf-screen-inert", !on);
    },
    setAllDisabled(on): void {
      overlay.classList.toggle("fdf-screen-disabled", on);
    },
    editBox: (name) => (controls.get(name) as EditBoxControl | undefined) ?? null,
    popup: (name) => (controls.get(name) as PopupControl | undefined) ?? null,
    list: (name) => (controls.get(name) as ListControl | undefined) ?? null,
    checkBox: (name) => (controls.get(name) as CheckBoxControl | undefined) ?? null,
    textArea: (name) => (controls.get(name) as TextAreaControl | undefined) ?? null,
    slider: (name) => (controls.get(name) as SliderControl | undefined) ?? null,
    animatePanels: (dir, durationMs) => animate(dir, durationMs),
    dispose(): void {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      offFontReady();
      for (const off of disposers) off();
      disposers = [];
      overlay.remove();
    },
  };

  // Mount BEFORE the first build: the layout measures the overlay's own box, and an element
  // that isn't in the document yet measures 0.
  opts.container.appendChild(overlay);
  build();

  // The layout measures every TEXT frame's width off a canvas in the game font (measureTextFrame
  // → uiFont()). When this screen is built while the archives' faces are still decoding — the
  // main menu, mounted the instant applyGameFont() fires — those widths are the FALLBACK's, and
  // the DOM glyphs then swap to Friz Quadrata (font-family is live) inside frames still sized for
  // the wrong face. Relayout once the real faces land so the measurements match what's drawn
  // (issue #82). Only when they WEREN'T ready at mount — a screen built after the faces loaded
  // (every in-game panel) already measured them, so it needs no second build. Off on dispose.
  const offFontReady = gameFontsReady()
    ? () => {}
    : onGameFontsReady(() => { if (overlay.isConnected) build(); });

  const onResize = (): void => build();
  window.addEventListener("resize", onResize);

  const onKey = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // Only when the menu is actually on screen — it stays mounted but hidden during a
    // match or the game-setup lobby (display:none), and its accelerators must not fire
    // then (e.g. "S" is a HUD hotkey in-game, not "Single Player"). offsetParent is
    // always null for a position:fixed element, so check the effective display.
    if (getComputedStyle(overlay).display === "none") return;
    // Mid-transition: the screen is either leaving (disabled) or has not landed yet (inert).
    if (overlay.classList.contains("fdf-screen-disabled")) return;
    if (overlay.classList.contains("fdf-screen-inert")) return;
    // A MODAL is up: the screen under it answers nothing, the keyboard included. Typing in the
    // dialog's own field was already safe (the INPUT check below), but a keystroke with the
    // focus anywhere else — after pressing one of its buttons, after clicking a list row —
    // reached the accelerators of the screen behind and pressed Create Game from inside a
    // dialog. The scrim is the modal (ui/modal.ts knows both kinds), and a screen mounted INSIDE
    // one is the modal itself, which must keep its own keys.
    if (modalOver(overlay)) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    if (opts.noShortcutKeys) return; // a screen whose letters are typed into something
    const h = shortcuts.get(e.key.toLowerCase());
    if (h) { e.preventDefault(); h(); }
  };
  window.addEventListener("keydown", onKey);

  return screen;
}

interface RenderCtx {
  lib: FdfLibrary;
  fit: FitBox;
  blpCanvas: (path: string) => HTMLCanvasElement | null;
  handlers: FdfScreenHandlers;
  textOverrides: Record<string, string>;
  shortcutOverrides: Record<string, string>;
  sprites: Record<string, string>;
  hidden: Set<string>;
  /** BUTTON frames the screen wants treated as dropdowns (PlayerSlot's Team/Colour). */
  dropdownButtons: Set<string>;
  /** `FdfScreenOptions.silentButton`. */
  silentButton?: (frameName: string) => boolean;
  /** Where each scrolling FRAME (`renderScrollFrame`) stood before this rebuild, by frame
   *  name — a relayout must not throw the player back to the top of a list they had scrolled. */
  scrollAt: Map<string, number>;
  overlay: HTMLElement;
  shortcuts: Map<string, () => void>;
  elements: Map<string, HTMLElement>;
  controls: Map<string, FdfControl>;
  disposers: Array<() => void>;
  /** Each BACKDROP → draw it again at another height (FdfScreen.resizeBackdrop). */
  backdrops: WeakMap<HTMLElement, (height: number) => void>;
}

const BUTTON_TYPES = new Set(["GLUETEXTBUTTON", "GLUEBUTTON", "TEXTBUTTON", "BUTTON", "GLUECHECKBOX"]);

// `parentAbs` is the parent frame's absolute pixel origin. Frames nest in the DOM
// and each is `position:absolute`, so a child's CSS left/top must be relative to its
// parent's box — subtract the parent origin or the offsets compound down the tree.
function renderFrame(
  node: LaidOutFrame,
  parentEl: HTMLElement,
  ctx: RenderCtx,
  parentAbs: { left: number; top: number } = { left: 0, top: 0 },
): HTMLElement | null {
  const f = node.frame;
  if (f.name && ctx.hidden.has(f.name)) return null; // WC3 glue scripts hide these sub-panels
  const px = toPixels(node, ctx.fit);
  const el = document.createElement("div");
  el.className = "fdf-frame";
  el.style.position = "absolute";
  el.style.left = `${px.left - parentAbs.left}px`;
  el.style.top = `${px.top - parentAbs.top}px`;
  el.style.width = `${px.width}px`;
  el.style.height = `${px.height}px`;
  if (f.name) el.dataset.frame = f.name;

  // A dropdown may be declared as a plain BUTTON (PlayerSlot's TeamButton / ColorButton),
  // so the screen's own list wins over the frame type.
  const kind = ctx.dropdownButtons.has(f.name) ? "popup" : widgetKind(f);
  const isButton = !kind && BUTTON_TYPES.has(f.type);
  if (f.type === "BACKDROP") {
    paintBackdrop(el, f, px, ctx);
    ctx.backdrops.set(el, (height) => {
      el.querySelector(":scope > canvas")?.remove();
      paintBackdrop(el, f, { width: px.width, height }, ctx);
    });
  } else if (f.type === "TEXTURE") {
    paintTexture(el, f, ctx);
  } else if (f.type === "TEXT" || f.type === "STRING") {
    // A STRING *is* a text element — the glue screens only ever used them as templates
    // (`String "StandardButtonTextTemplate"`), so nothing drew one until the resource bar,
    // whose gold/lumber/supply readouts are String frames sitting in the frame directly.
    paintText(el, f, ctx, node.autoJustifyH, node.shrinkWrapped);
  } else if (f.type === "SIMPLEBUTTON") {
    wireButton(el, f, ctx);
  } else if (isButton) {
    wireButton(el, f, ctx);
  } else if (f.type === "HIGHLIGHT") {
    paintHighlight(el, f, ctx);
  } else if ((f.type === "SPRITE" || f.type === "MODEL") && ctx.sprites[f.name]) {
    const canvas = ctx.blpCanvas(ctx.sprites[f.name]);
    if (canvas) el.style.background = `url(${artUrl(canvas)}) center/contain no-repeat`;
  }

  parentEl.appendChild(el);
  if (f.name) ctx.elements.set(f.name, el);
  const abs = { left: px.left, top: px.top };

  if (kind) {
    renderWidget(kind, el, node, f, px, ctx, abs);
  } else if (f.type === "SIMPLEBUTTON") {
    // A SIMPLEBUTTON may carry its picture as an INLINE `Texture` block instead of naming four
    // face templates — a custom UI's button whose art the script sets on that child
    // (Gaias Retaliation's `GaiasHideableButton`). Under the faces, so the highlight adds over it.
    for (const child of node.children) if (child.frame.type === "TEXTURE" || child.frame.type === "STRING") renderFrame(child, el, ctx, abs);
    renderSimpleButtonLayers(el, f, ctx);
  } else if (isButton) {
    renderButtonLayers(el, node, f, px, ctx, abs);
  } else if (f.type === "FRAME" && node.children.some((c) => c.frame.type === "SCROLLBAR")) {
    renderScrollFrame(el, node, f, ctx, abs);
  } else {
    for (const child of node.children) renderFrame(child, el, ctx, abs);
  }
  return el;
}

/**
 * A FRAME handed a SCROLLBAR scrolls its children — ui/fdf/widgets.ts `buildScrollFrame`, and
 * our own idea rather than the engine's (a FRAME in the game is a bare container). The bar
 * is not rendered as a child: the builder draws it from its art, as a list's is. The rest
 * render into the viewport at the frame's own origin, since the viewport fills the frame's
 * box and the layout already solved them against it.
 */
function renderScrollFrame(
  el: HTMLElement,
  node: LaidOutFrame,
  f: FdfFrame,
  ctx: RenderCtx,
  abs: { left: number; top: number },
): void {
  const { view, sync } = buildScrollFrame(el, scrollBarStyle(node, ctx));
  for (const child of node.children) {
    if (child.frame.type === "SCROLLBAR") continue;
    renderFrame(child, view, ctx, abs);
  }
  view.scrollTop = ctx.scrollAt.get(f.name) ?? 0;
  sync(); // now that there are rows to measure: the bar shows only if they overrun the box
}

/**
 * A SIMPLEBUTTON's faces and label — the console's own button, and a different animal from
 * the glue screens' BACKDROP-per-state buttons.
 *
 * It names four TOP-LEVEL `Texture` blocks rather than carrying child frames, and all four
 * are sub-rects of ONE atlas: `UpperButtonBar.fdf` slices `UpperMenuButtonTexture` (the
 * per-race `*-console-buttonstates2.blp`) into normal / pushed / disabled / highlight rows by
 * `TexCoord`. Its label is likewise a named `String` TEMPLATE plus a string key —
 * `NormalText "UpperButtonBarButtonTextTemplate" "KEY_QUESTS"` — with a separate template for
 * the moused-over and disabled colours, which is how the caption goes gold under the cursor
 * without the screen touching it.
 */
function renderSimpleButtonLayers(el: HTMLElement, f: FdfFrame, ctx: RenderCtx): void {
  const face = (key: string, cls: string): void => {
    const name = strProp(f, key);
    // The four faces are TOP-LEVEL Texture blocks, so they sit outside the tree
    // `propagateDecorate` walked — it is the BUTTON that carries DecorateFileNames, and its
    // flag is what says the atlas is named by skin key rather than by path.
    const tex = name ? decorated(ctx.lib.template(name), f) : undefined;
    const art = tex ? textureImage(tex, ctx) : null;
    if (!art) return;
    const layer = document.createElement("div");
    // `fdf-simple-layer` on ALL FOUR, because all four are the same thing: an empty div that
    // has to be stretched over the button to show its slice of the atlas. Only the normal face
    // and the highlight used to get that (from `.fdf-simple-face` and `.fdf-button-glow`,
    // which have positioning of their own for other reasons) — the pushed and DISABLED faces
    // were laid out in normal flow, where an empty div is zero pixels tall, so they were
    // revealed at full opacity and painted nothing. That is why a greyed console button kept
    // its live blue face and only its CAPTION changed. The glue screens' buttons take the same
    // two class names on CANVAS elements, which carry their own intrinsic size and never had
    // the bug, so the fix belongs on this class rather than on those.
    layer.className = `fdf-simple-layer ${cls}`;
    layer.style.background = `url(${art}) center/100% 100% no-repeat`;
    el.appendChild(layer);
  };
  face("NormalTexture", "fdf-simple-face");
  face("PushedTexture", "fdf-pushed");
  face("DisabledTexture", "fdf-disabled-face");
  face("UseHighlight", "fdf-button-glow");

  // The three captions are the same words in three colours; stack them and let the button's
  // state decide which is visible, so a hover costs a class rather than a re-render.
  const caption = (key: string, cls: string): void => {
    const pr = firstProp(f, key);
    const tmpl = pr?.args[0]?.s ? ctx.lib.template(pr.args[0].s) : undefined;
    if (!pr) return;
    const label = document.createElement("div");
    label.className = `fdf-simple-text ${cls}`;
    const span = document.createElement("span");
    span.innerHTML = wc3ToHtml(ctx.lib.string(pr.args[1]?.s ?? ""));
    label.appendChild(span);
    const font = tmpl ? firstProp(tmpl, "Font") ?? firstProp(tmpl, "FrameFont") : undefined;
    label.style.fontFamily = uiFont();
    label.style.fontSize = `${Math.max(8, (font?.args[1]?.n ?? 0.01) * ctx.fit.scale)}px`;
    const colour = tmpl ? firstProp(tmpl, "FontColor")?.args : undefined;
    if (colour && colour.length >= 3) span.style.color = rgba(colour);
    el.appendChild(label);
  };
  caption("NormalText", "fdf-simple-text-normal");
  caption("HighlightText", "fdf-simple-text-high");
  caption("DisabledText", "fdf-simple-text-dis");

  const push = firstProp(f, "ButtonPushedTextOffset")?.args;
  if (push && push.length >= 2) {
    el.style.setProperty("--push-x", `${(push[0].n ?? 0) * ctx.fit.scale}px`);
    el.style.setProperty("--push-y", `${-(push[1].n ?? 0) * ctx.fit.scale}px`);
  }
}

/** Draw a widget's chrome from its FDF frames, then attach the controller that gives it
 *  behaviour. Only the normal-state backdrop is drawn as a layer; the disabled backdrop
 *  is composited on top and revealed by `.fdf-disabled`, mirroring the button states. */
function renderWidget(
  kind: WidgetKind,
  el: HTMLElement,
  node: LaidOutFrame,
  f: FdfFrame,
  px: { width: number; height: number },
  ctx: RenderCtx,
  abs: { left: number; top: number },
): void {
  if (kind === "check") { renderCheckBox(el, node, f, px, ctx, abs); return; }
  const stateNames = stateLayerNames(f);
  const baseName = strProp(f, "ControlBackdrop");
  const baseChild = baseName ? node.children.find((c) => c.frame.name === baseName) : undefined;
  if (baseChild) renderFrame(baseChild, el, ctx, abs);
  appendDisabledFace(el, node, f, px, ctx);

  // Everything else the FDF gives the widget (the pulldown arrow, the colour swatch, the
  // title text) still draws — it is the widget's own chrome. The scrollbar frames do not:
  // the list scrolls natively, so a fake bar would just sit there dead.
  //
  // Keep the elements we build HERE, and resolve the widget's parts out of this map rather
  // than the screen-wide one: the three POPUPMENUs in a PlayerSlot row all inherit
  // WITHCHILDREN from the same template, so each owns a child called
  // "PlayerSlotPopupMenuTitle" — screen-wide, they overwrite one another, and which row's
  // element a name resolves to would depend on the order the siblings happened to render in.
  const parts = new Map<string, HTMLElement>();
  for (const child of node.children) {
    if (child === baseChild) continue;
    if (child.frame.name && stateNames.has(child.frame.name)) continue;
    if (child.frame.type === "SCROLLBAR" || child.frame.type === "MENU") continue;
    const childEl = renderFrame(child, el, ctx, abs);
    if (childEl && child.frame.name) parts.set(child.frame.name, childEl);
  }

  const scale = ctx.fit.scale;
  if (kind === "slider") {
    // The knob is the frame named by SliderThumbButtonFrame — one of the `parts` just rendered.
    // buildSlider takes over its position and makes it drag along the track (el).
    const thumbName = strProp(f, "SliderThumbButtonFrame");
    const thumbEl = thumbName ? parts.get(thumbName) ?? null : null;
    ctx.controls.set(f.name, buildSlider(el, f, thumbEl));
  } else if (kind === "edit") {
    const box = buildEditBox(el, f, scale);
    ctx.controls.set(f.name, box);
    // A script's `BlzFrameSetText` on an EDITBOX is the box's CONTENT, the way a map hands a
    // player a link to copy (Legion TD 11.5's Discord invite). The box draws an <input>, not
    // a label, so the text goes into its value — plain, since an input cannot colour.
    const text = ctx.textOverrides[f.name];
    if (text) box.value = wc3StripMarkup(text);
  } else if (kind === "textarea") {
    const area = buildTextArea(el, f, scale, scrollBarStyle(node, ctx));
    ctx.controls.set(f.name, area);
    const text = ctx.textOverrides[f.name];
    if (text) area.setLines([text]);
  } else if (kind === "popup") {
    // A POPUPMENU names its label frame outright (PopupTitleFrame). A BUTTON pressed into
    // service as a dropdown (PlayerSlot's TeamButton / ColorButton) doesn't, and names its
    // parts by convention: "<Button>Title" for the label, "<Button>Value" for the colour
    // swatch. Mind the row suffix — the Custom Game screen's rows are copies of one template
    // with every name suffixed, so TeamButton3 owns TeamButtonTitle3, not TeamButton3Title.
    const base = f.name.replace(/\d+$/, "");
    const row = f.name.slice(base.length);
    const titleName = strProp(f, "PopupTitleFrame") ?? `${base}Title${row}`;
    const titleEl = parts.get(titleName) ?? null;
    const swatchEl = parts.get(`${base}Value${row}`) ?? null;
    // The selection's label must never run past the widget. Its TEXT frame is as wide as the
    // whole dropdown — but the pulldown arrow sits at the right end of that box (parked there
    // by PopupButtonInset), so the label's room stops where the arrow begins, and a little
    // before it: room that ends AT the arrow lets a label fitted to it run its last glyph into
    // the chevron ("Only damaged or missing mana" did, on Options → Gameplay). `fitLabel`
    // shrinks the type to whatever room this leaves, so the gap is all it takes.
    const span = titleEl?.querySelector("span") ?? null;
    const labelBox = span?.parentElement;
    if (labelBox) {
      labelBox.classList.add("fdf-popup-title");
      const arrowName = strProp(f, "PopupArrowFrame");
      const arrowFrame = arrowName ? node.children.find((c) => c.frame.name === arrowName)?.frame : undefined;
      // The arrow's own Width (0.011 in both the glue and the in-game templates, 0.009 in the
      // small one), and the inset the engine parks it at (layout.ts applyWidgetDefaults).
      const arrowW = (arrowFrame && numProp(arrowFrame, "Width")) ?? 0.011;
      const inset = (numProp(f, "PopupButtonInset") ?? 0.01) + arrowW + POPUP_ARROW_GAP;
      labelBox.style.paddingRight = `${inset * scale}px`;
      // The label's size is the one the WIDGET declares (0.011 across every PlayerSlot
      // dropdown), not the one its own TEXT frame carries: StandardPopupMenuTitleTextTemplate
      // declares no font at all, and left to inherit our renderer's default it came out a
      // size larger than the Team button beside it, which does declare 0.011.
      // A notch below that again — our font sets larger than WC3's, and a player row packs
      // five of these boxes across.
      const titleFrame = node.children.find((c) => c.frame.name === titleName)?.frame;
      const declared = firstProp(titleFrame ?? f, "FrameFont")?.args[1]?.n
        ?? firstProp(f, "FrameFont")?.args[1]?.n ?? 0.011;
      labelBox.style.fontSize = `${Math.max(8, declared * scale * POPUP_LABEL_SCALE)}px`;
    }
    ctx.controls.set(f.name, buildPopup(el, f, scale, ctx.overlay, {
      titleEl: span ?? titleEl,
      swatchEl,
      paintSwatch: swatchEl ? (target, value) => { target.style.background = value; } : undefined,
      menu: popupMenuStyle(f, node, ctx),
    }, ctx.disposers));
  } else {
    ctx.controls.set(f.name, buildList(el, f, scale, scrollBarStyle(node, ctx)));
  }
}

/**
 * A GLUECHECKBOX: the button's state faces plus the one layer a button has no use for —
 * the TICK. `CheckBoxCheckHighlight` names a HIGHLIGHT frame whose `HighlightAlphaFile` is
 * the check mark (or, for a radio button, the dot), and it is drawn ONLY while the box is
 * checked. It is not a sibling that always draws: composite it and let `.fdf-checked` reveal
 * it, the same split the pushed and disabled faces already use.
 */
function renderCheckBox(
  el: HTMLElement,
  node: LaidOutFrame,
  f: FdfFrame,
  px: { width: number; height: number },
  ctx: RenderCtx,
  abs: { left: number; top: number },
): void {
  const stateNames = stateLayerNames(f);
  const baseName = strProp(f, "ControlBackdrop");
  const baseChild = baseName ? node.children.find((c) => c.frame.name === baseName) : undefined;
  if (baseChild) renderFrame(baseChild, el, ctx, abs);

  // Pushed face (:active), then the greyed face (.fdf-disabled) — as on a button.
  const pushedName = strProp(f, "ControlPushedBackdrop");
  const pushedChild = pushedName ? node.children.find((c) => c.frame.name === pushedName) : undefined;
  if (pushedChild) {
    const canvas = compositeBackdrop(pushedChild.frame, Math.round(px.width), Math.round(px.height), ctx);
    if (canvas) el.appendChild(stretched(canvas, "fdf-pushed"));
  }
  appendDisabledFace(el, node, f, px, ctx);

  // The tick, revealed by .fdf-checked. Its twin (CheckBoxDisabledCheckHighlight) is the
  // greyed tick a dead-but-ticked box wears — a state the Allies dialog is full of, since
  // an observer's row shows its alliances without letting you change them.
  appendCheck(el, f, strProp(f, "CheckBoxCheckHighlight"), "fdf-check-face", ctx);
  appendCheck(el, f, strProp(f, "CheckBoxDisabledCheckHighlight"), "fdf-check-disabled-face", ctx);

  // Anything else the FDF hangs off the box still draws (a label, a colour swatch); the
  // state layers above do not, or they would stack into one opaque block.
  for (const child of node.children) {
    if (child === baseChild) continue;
    if (child.frame.name && stateNames.has(child.frame.name)) continue;
    renderFrame(child, el, ctx, abs);
  }
  ctx.controls.set(f.name, buildCheckBox(el));
}

/**
 * A HIGHLIGHT frame standing on its own — a wash the SCREEN turns on and off, rather than one
 * of a control's mouse-over states.
 *
 * The game uses exactly two kinds and both are here: `SHADE` is a flat `HighlightColor` rgba
 * over the frame's box (the loading screen's green "this player has finished loading" band, and
 * the editor-ish red washes elsewhere), `FILETEXTURE` is a `HighlightAlphaFile` stretched over
 * it. It starts HIDDEN (`.fdf-highlight` in style.css) — nothing in the FDF says when it lights
 * up, so that is its screen's to say, by putting `fdf-highlight-on` on the element.
 */
function paintHighlight(el: HTMLElement, f: FdfFrame, ctx: RenderCtx): void {
  el.classList.add("fdf-highlight");
  const type = (strProp(f, "HighlightType") ?? "SHADE").toUpperCase();
  if (type === "FILETEXTURE") {
    const art = texture(f, "HighlightAlphaFile", ctx);
    if (art) el.style.background = `url(${artUrl(art)}) center/100% 100% no-repeat`;
    return;
  }
  const c = firstProp(f, "HighlightColor")?.args ?? [];
  const ch = (i: number): number => Math.round(Math.max(0, Math.min(1, c[i]?.n ?? 1)) * 255);
  el.style.background = `rgba(${ch(0)}, ${ch(1)}, ${ch(2)}, ${Math.max(0, Math.min(1, c[3]?.n ?? 1))})`;
}

/** Composite a named HIGHLIGHT frame's alpha file as a full-box overlay layer. */
function appendCheck(el: HTMLElement, f: FdfFrame, name: string | undefined, cls: string, ctx: RenderCtx): void {
  const highlight = name ? findByName(f, name) : undefined;
  const raw = highlight ? texture(highlight, "HighlightAlphaFile", ctx) : null;
  if (!raw) return;
  // An ADD tick is light, not paint — the score screen's sort boxes wear
  // `scorescreen-tab-hilight.blp`, a gold smear on OPAQUE black, which drawn as it stands put a
  // black bar over the header box it was meant to light (see `addedLight`).
  const add = highlight && strProp(highlight, "HighlightAlphaMode")?.toUpperCase() === "ADD";
  const art = add ? addedLight(raw) : raw;
  const layer = document.createElement("div");
  layer.className = cls;
  layer.style.background = `url(${art.toDataURL()}) center/100% 100% no-repeat`;
  el.appendChild(layer);
}

/** An overlay canvas stretched over its parent, hidden until its state class says otherwise. */
function stretched(canvas: HTMLCanvasElement, cls: string): HTMLCanvasElement {
  canvas.className = cls;
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  return canvas;
}

/**
 * The list's scrollbar, from the SCROLLBAR frame the FDF hangs off it (MapListBox.fdf's
 * MapListScrollBar, a StandardScrollBarTemplate). Its four pieces — the tiled track, the
 * two arrow buttons and the knob — are the game's own art; the behaviour is ours, as the
 * engine's is.
 */
function scrollBarStyle(node: LaidOutFrame, ctx: RenderCtx): ScrollBarStyle | null {
  const bar = node.children.find((c) => c.frame.type === "SCROLLBAR")?.frame;
  return bar ? barStyle(bar, ctx) : null;
}

/** …from the SCROLLBAR frame itself. */
function barStyle(bar: FdfFrame, ctx: RenderCtx): ScrollBarStyle {
  const scale = ctx.fit.scale;
  /** A named sub-frame's ControlBackdrop, composited at a pixel size. */
  const face = (name: string | undefined) => {
    const owner = name ? findByName(bar, name) : bar;
    const backdropName = owner ? strProp(owner, "ControlBackdrop") : undefined;
    const backdrop = owner && backdropName ? findByName(owner, backdropName) : undefined;
    return (w: number, h: number): HTMLCanvasElement | null =>
      backdrop ? compositeBackdrop(backdrop, Math.round(w), Math.round(h), ctx) : null;
  };
  const inc = strProp(bar, "ScrollBarIncButtonFrame");
  const dec = strProp(bar, "ScrollBarDecButtonFrame");
  const thumb = strProp(bar, "SliderThumbButtonFrame");
  /** A sub-frame's own declared height, in pixels. */
  const heightOf = (name: string | undefined, fallback: number): number =>
    (numProp((name && findByName(bar, name)) || bar, "Height") ?? fallback) * scale;
  return {
    width: (numProp(bar, "Width") ?? 0.0165) * scale,
    // No stepper frames ⇒ no steppers, and the knob then has the WHOLE track to travel.
    // EscMenuScrollBarTemplate (every in-game bar) is that case: its two button blocks are
    // commented out in the shipped .fdf.
    arrow: inc || dec ? heightOf(inc, 0.015) : 0,
    // The knob is a fixed bead (StandardThumbButton: 0.01 × 0.01), not a bar that grows
    // and shrinks with the list — it slides the same size however long the list is.
    knob: heightOf(thumb, 0.01),
    track: face(undefined),
    // The FDF's INC button carries the UP arrow and the DEC button the DOWN one — the
    // scrollbar's "increment" is towards the top of the list, not the bottom of the screen.
    up: inc ? face(inc) : undefined,
    down: dec ? face(dec) : undefined,
    thumb: face(thumb),
  };
}

/**
 * The open dropdown's look, from the game's own MENU frame. A POPUPMENU names it in
 * `PopupMenuFrame` and carries it as a child (PlayerSlot's RaceMenu → RacePopupMenuMenu,
 * itself a StandardPopupMenuMenuTemplate); a plain BUTTON pressed into service as a dropdown
 * (TeamButton / ColorButton) has none, so it falls back to that same shared template — which
 * is what the engine draws for it too.
 */
/** How much smaller than the FDF says a dropdown's text is drawn (label and menu alike). */
const POPUP_LABEL_SCALE = 0.88;

/** Clear space between a dropdown's label and its pulldown arrow, in world units — ours (no
 *  file states it; the engine's narrower font simply never reached the arrow). About four
 *  pixels on a 1080-line screen. */
const POPUP_ARROW_GAP = 0.003;

function popupMenuStyle(f: FdfFrame, node: LaidOutFrame, ctx: RenderCtx): PopupMenuStyle | null {
  const named = strProp(f, "PopupMenuFrame");
  const own = node.children.find((c) => c.frame.type === "MENU" && (!named || c.frame.name === named))?.frame;
  const menu = own ?? ctx.lib.resolveRoot("StandardPopupMenuMenuTemplate");
  if (!menu) return null;
  const scale = ctx.fit.scale;
  const backdropName = strProp(menu, "ControlBackdrop");
  const backdrop = backdropName ? findByName(menu, backdropName) : undefined;
  const highlight = firstProp(menu, "MenuTextHighlightColor")?.args;
  return {
    backdrop: (w, h) => (backdrop ? compositeBackdrop(backdrop, w, h, ctx) : null),
    itemHeight: (numProp(menu, "MenuItemHeight") ?? 0.014) * scale,
    border: (numProp(menu, "MenuBorder") ?? 0.009) * scale,
    fontSize: Math.max(8, (firstProp(menu, "FrameFont")?.args[1]?.n ?? 0.011) * scale * POPUP_LABEL_SCALE),
    highlight: highlight && highlight.length >= 3 ? rgba(highlight) : "rgb(252, 211, 18)",
    // The glue's bar, or — a screen built from the in-game templates alone — the in-game one.
    bar: () => {
      const bar = ctx.lib.resolveRoot("StandardScrollBarTemplate") ?? ctx.lib.resolveRoot("EscMenuScrollBarTemplate");
      return bar ? barStyle(bar, ctx) : null;
    },
  };
}

/** Composite the frame's ControlDisabledBackdrop over it, shown only when disabled. */
function appendDisabledFace(
  el: HTMLElement,
  node: LaidOutFrame,
  f: FdfFrame,
  px: { width: number; height: number },
  ctx: RenderCtx,
): void {
  const name = strProp(f, "ControlDisabledBackdrop");
  const child = name ? node.children.find((c) => c.frame.name === name) : undefined;
  if (!child) return;
  const canvas = compositeBackdrop(child.frame, Math.round(px.width), Math.round(px.height), ctx);
  if (!canvas) return;
  canvas.className = "fdf-disabled-face";
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  el.appendChild(canvas);
}

/** Render a button's layers in paint order: normal face → pushed face (shown on
 *  :active) → mouse-over glow (shown on :hover) → the label on top. The FDF holds
 *  the states as sibling backdrops referenced by ControlBackdrop/ControlPushedBackdrop
 *  etc.; drawing them all at once would just stack into one block, so we split them. */
function renderButtonLayers(
  el: HTMLElement,
  node: LaidOutFrame,
  f: FdfFrame,
  px: { width: number; height: number },
  ctx: RenderCtx,
  abs: { left: number; top: number },
): void {
  const baseName = strProp(f, "ControlBackdrop");
  const pushedName = strProp(f, "ControlPushedBackdrop");
  const stateNames = stateLayerNames(f);
  const baseChild = baseName ? node.children.find((c) => c.frame.name === baseName) : undefined;

  // 1) normal face. TAGGED, because the engine draws exactly ONE face per state: its
  // ControlBackdrop / ControlPushedBackdrop / ControlDisabledBackdrop are alternatives, not
  // layers. Ours are stacked canvases, so the pushed face going to opacity 1 leaves the normal
  // one lit underneath it — and every one of these faces is alpha-blended (`BackdropBlendAll`),
  // so wherever the Down art is transparent the normal art shows through it. On the campaign
  // rows' arrow that is the arrow itself: the Down twin draws it pressed in a couple of pixels,
  // and the button came up wearing BOTH arrows the moment it was held. `.fdf-base-face` is what
  // the stylesheet turns off while another face is up.
  if (baseChild) renderFrame(baseChild, el, ctx, abs)?.classList.add("fdf-base-face");

  // 2) pushed face (a composited overlay toggled by :active)
  const pushedChild = pushedName ? node.children.find((c) => c.frame.name === pushedName) : undefined;
  if (pushedChild) {
    const canvas = compositeBackdrop(pushedChild.frame, Math.round(px.width), Math.round(px.height), ctx);
    if (canvas) {
      canvas.className = "fdf-pushed";
      // Only a button WITH a Down face trades its normal one for it while held: one with none
      // (the Quest Log's rows, ui/questDialog.ts) keeps the face it has, as the engine's single
      // backdrop-per-state does, instead of going blank under the cursor.
      el.classList.add("fdf-has-pushed");
      canvas.style.position = "absolute";
      canvas.style.inset = "0";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      el.appendChild(canvas);
    }
  }

  // 3) disabled face (the FDF's greyed backdrop, revealed by .fdf-disabled)
  appendDisabledFace(el, node, f, px, ctx);

  // 4) mouse-over glow
  appendGlow(el, f, ctx);

  // 5) the label + any remaining children (drawn last → on top)
  const textName = strProp(f, "ButtonText");
  const push = firstProp(f, "ButtonPushedTextOffset")?.args;
  if (push && push.length >= 2) {
    el.style.setProperty("--push-x", `${(push[0].n ?? 0) * ctx.fit.scale}px`);
    el.style.setProperty("--push-y", `${-(push[1].n ?? 0) * ctx.fit.scale}px`);
  }
  for (const child of node.children) {
    const nm = child.frame.name;
    if (child === baseChild) continue;
    if (nm && stateNames.has(nm)) continue; // pushed/disabled/highlight handled above
    const childEl = renderFrame(child, el, ctx, abs);
    if (childEl && nm && nm === textName) childEl.classList.add("fdf-btn-text");
  }
}

/** Names of a button's non-default state backdrops/highlights (rendered only on state). */
function stateLayerNames(f: FdfFrame): Set<string> {
  const names = new Set<string>();
  for (const key of [
    "ControlPushedBackdrop", "ControlDisabledBackdrop", "ControlDisabledPushedBackdrop",
    "ControlFocusHighlight", "ControlMouseOverHighlight",
    // A check box's tick and its greyed twin — drawn only while checked (renderCheckBox).
    "CheckBoxCheckHighlight", "CheckBoxDisabledCheckHighlight",
  ]) {
    const nm = strProp(f, key);
    if (nm) names.add(nm);
  }
  return names;
}

/** Paint a BACKDROP's chrome into `el` as a background canvas. */
function paintBackdrop(el: HTMLElement, f: FdfFrame, px: { width: number; height: number }, ctx: RenderCtx): void {
  const canvas = compositeBackdrop(f, Math.round(px.width), Math.round(px.height), ctx);
  if (!canvas) return;
  canvas.style.position = "absolute";
  canvas.style.inset = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.pointerEvents = "none";
  el.insertBefore(canvas, el.firstChild);
}

/** A frame's texture name → a real BLP path. A frame flagged `DecorateFileNames` names
 *  its textures by SKIN KEY ("EscMenuEditBoxBackground") rather than by path, and the
 *  engine resolves them through UI\war3skins.txt (FdfLibrary.decorate). Frames without
 *  the flag name their files literally, so the lookup is a pass-through for them. */
function texture(f: FdfFrame, key: string, ctx: RenderCtx): HTMLCanvasElement | null {
  const name = strProp(f, key);
  if (!name) return null;
  return ctx.blpCanvas(hasFlag(f, "DecorateFileNames") ? ctx.lib.decorate(name) : name);
}

/** Compose a WC3 backdrop (BlendAll single-stretch, or 9-slice edge/corner) to a canvas. */
function compositeBackdrop(f: FdfFrame, w: number, h: number, ctx: RenderCtx): HTMLCanvasElement | null {
  if (w < 1 || h < 1) return null;
  const bg = texture(f, "BackdropBackground", ctx);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.imageSmoothingEnabled = true;

  // BackdropBlendAll is NOT "stretch one texture and stop" — the frames that carry it still
  // name an edge file and still tile (the map list's own StandardEditBoxBackdropTemplate does
  // both), and taking it as a short-circuit is what left the Game Settings list a bare dark
  // rectangle with no frame around it. Every backdrop composes the same way; a frame with no
  // edge file simply has no border to draw, which is the ornate menu buttons' case.

  // 9-slice: interior background + edge-file border. cornerSize/backgroundSize are in
  // 0.8×0.6 world units; scale them to pixels with the same factor as the layout.
  const cornerPx = Math.max(2, Math.round((prop(f, "BackdropCornerSize") ?? 0.012) * ctx.fit.scale));
  const inset = backgroundInsets(f, ctx.fit.scale);
  const edge = texture(f, "BackdropEdgeFile", ctx);

  if (bg) {
    // Fill the (inset) interior. With BackdropTileBackground the background tiles
    // (the dark button face); without it the background is a single image stretched
    // to fill (an icon like the search-region magnifying glass), so it fits its
    // container instead of tiling/cropping at native pixels.
    // (A face whose alpha channel is entirely dead — the night elf / undead button
    // backgrounds — was already made opaque by the loader above, and CANNOT be repaired here:
    // a canvas stores premultiplied pixels, so by this point the colour is already black.
    // See reviveDeadAlpha in render/blputil.ts.)
    const ix = inset.left, iy = inset.top;
    const iw = Math.max(0, w - inset.left - inset.right), ih = Math.max(0, h - inset.top - inset.bottom);
    if (f.props.some((p) => p.key === "BackdropTileBackground")) {
      const bgSizeWorld = prop(f, "BackdropBackgroundSize");
      const tileW = bgSizeWorld ? bgSizeWorld * ctx.fit.scale : bg.width;
      const tileH = bgSizeWorld ? bgSizeWorld * ctx.fit.scale : bg.height;
      // A tile at least as big as the interior is not a PATTERN — it is one face, and the
      // insets are what pulled the interior in from the frame's own size. Fit it, exactly as
      // an untiled background is fitted below.
      //
      // The campaign chapter buttons are the case that proves it: CampaignArrowButtonTemplate
      // is 0.032 square, its backdrop declares `BackdropBackgroundSize 0.032` — one tile the
      // size of the whole button — and `BackdropBackgroundInsets 0.007` on every side, leaving
      // an 0.018 interior for the border to sit around. Tiling that draws the 32×32 face at
      // 0.032 anchored to the interior's TOP-LEFT and clips away the rest, so the arrow (which
      // is centred in its own art) ends up shoved up and left inside its frame. Fitting puts it
      // back in the middle, which is where the reference has it.
      if (tileW >= iw && tileH >= ih) {
        g.drawImage(bg, ix, iy, iw, ih);
      } else {
        g.save();
        g.beginPath(); g.rect(ix, iy, iw, ih); g.clip();
        // Most tiled backgrounds are MEANT to be see-through — the map list, the tooltips, the
        // campaign chapter rows are all a translucent wash over whatever is behind them, and
        // painting a plate under every one of them flattened the lot. Only a frame that asks
        // (see OPAQUE_BACKDROP) gets one, and then only inside the inset, so a border ornament
        // that hangs past the background still hangs over open screen.
        if (hasFlag(f, OPAQUE_BACKDROP)) {
          g.fillStyle = "#000";
          g.fillRect(ix, iy, iw, ih);
        }
        // ONE repeating pattern, never a drawImage per tile. A tile is a fractional number of
        // pixels wide (0.032 world units is not a whole pixel at any real scale), and each
        // separately smoothed drawImage blends its own edge texels against the transparency
        // OUTSIDE the image — so every tile border came out a thin translucent line, a faint
        // grid over the map list and every dropdown. A pattern samples ACROSS the seam (it
        // wraps), which is how the engine's own tiled quad reads it.
        const pattern = g.createPattern(bg, "repeat");
        if (pattern) {
          pattern.setTransform(new DOMMatrix().translateSelf(ix, iy).scaleSelf(tileW / bg.width, tileH / bg.height));
          g.fillStyle = pattern;
          g.fillRect(ix, iy, iw, ih);
        }
        g.restore();
      }
    } else {
      g.drawImage(bg, ix, iy, iw, ih);
    }
  }

  if (edge) {
    // BackdropCornerFlags names WHICH edges and corners of the border actually draw. Every
    // panel we mounted before this declared all eight ("UL|UR|BL|BR|T|L|B|R"), so ignoring the
    // property cost nothing — but the cinematic letterbox declares only its INNER edge
    // ("UL|UR|T" on the bottom bar, "BL|BR|B" on the top one), because the other three sides
    // run off the screen. Draw all eight there and the bars get a decorative frame around a
    // void.
    const flags = strProp(f, "BackdropCornerFlags");
    const on = (name: string): boolean => !flags || flags.split("|").includes(name);
    const ts = edge.height; // tile size in source px (square tiles)
    const tile = (idx: number, dx: number, dy: number, dw: number, dh: number, rot = 0): void => {
      g.save();
      g.translate(dx + dw / 2, dy + dh / 2);
      if (rot) g.rotate((rot * Math.PI) / 180);
      const [ww, hh] = rot % 180 === 0 ? [dw, dh] : [dh, dw];
      g.drawImage(edge, idx * ts, 0, ts, ts, -ww / 2, -hh / 2, ww, hh);
      g.restore();
    };
    const c = cornerPx;

    /**
     * An edge REPEATS its tile along the run; it does not stretch to fill it.
     *
     * `BackdropCornerSize` is the tile's size, and it is the only size the tile is ever drawn
     * at — that is what makes a border look the same on a 200 px button and a 1900 px letterbox
     * bar. Stretching instead smears one 64 px tile across the whole run, which on the small
     * frames this was first tuned against passed for a border and on the cinematic bars did
     * not: the real panel's top edge is a row of evenly spaced metal clasps and its bottom
     * edge a run of leaves, and ours was a single clasp and a single leaf pulled the width of
     * the screen (issue: cinematic HUD doesn't match the original).
     *
     * The last tile is CLIPPED rather than squeezed, for the same reason: a partial repeat is
     * what the run is short by, and rescaling the final tile to fit would put a different-sized
     * ornament at one end of every bar.
     *
     * `across` is the run's direction and is passed EXPLICITLY rather than inferred from `rot`.
     * The two are usually the same thing — a top edge is a horizontal run of a quarter-turned
     * side strip — but not always: a bar paves its run with its own end-cap art, which is
     * already horizontal and needs no turn at all (see below). Deriving one from the other laid
     * that case out down the screen instead of across it.
     */
    const edgeRun = (idx: number, dx: number, dy: number, run: number, rot: number, across: "x" | "y"): void => {
      if (run <= 0) return;
      g.save();
      g.beginPath();
      g.rect(dx, dy, across === "x" ? run : c, across === "x" ? c : run);
      g.clip();
      for (let at = 0; at < run; at += c) {
        if (across === "x") tile(idx, dx + at, dy, c, c, rot);
        else tile(idx, dx, dy + at, c, c, rot);
      }
      g.restore();
    };

    // Edges (tiles 2/3 are vertical strips in the source → rotate for top/bottom).
    if (on("L")) edgeRun(EDGE_TILE.L, 0, c, h - 2 * c, 0, "y");
    if (on("R")) edgeRun(EDGE_TILE.R, w - c, c, h - 2 * c, 0, "y");
    if (on("T")) edgeRun(EDGE_TILE.T, c, 0, w - 2 * c, 90, "x");
    if (on("B")) edgeRun(EDGE_TILE.B, c, h - c, w - 2 * c, 90, "x");
    // Corners.
    if (on("UL")) tile(EDGE_TILE.UL, 0, 0, c, c);
    if (on("UR")) tile(EDGE_TILE.UR, w - c, 0, c, c);
    if (on("BL") || on("LL")) tile(EDGE_TILE.LL, 0, h - c, c, c);
    if (on("BR") || on("LR")) tile(EDGE_TILE.LR, w - c, h - c, c, c);
  }

  return hasFlag(f, "BackdropMirrored") ? mirrored(canvas) : canvas;
}

/**
 * `BackdropMirrored` — the finished backdrop, flipped left-to-right.
 *
 * The ornate menu bases are ONE asymmetric picture (`StandardMenuButtonBaseBackdrop` is
 * GlueScreen-Button1-Border.blp stretched, no tiling and no edge file): a fleur end at the
 * left, plain plate to the right, and the widget sits in the plate. A widget that fills its
 * base from the LEFT instead — every pulldown on the Options screen, which anchors its
 * POPUPMENU TOPLEFT inside a 0.256-wide base — needs that picture the other way round, and
 * the file says so with this flag. Ignored, the fleur is drawn underneath the dropdown where
 * nothing can see it and the base's right quarter reads as an empty dark strip.
 */
function mirrored(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = src.width; out.height = src.height;
  const g = out.getContext("2d");
  if (!g) return src;
  g.translate(src.width, 0);
  g.scale(-1, 1);
  g.drawImage(src, 0, 0);
  return out;
}

/** A referenced template, wearing the referrer's `DecorateFileNames` if it has one of its
 *  own to inherit. Returns the template untouched when there is nothing to add. */
function decorated(tmpl: FdfFrame | undefined, referrer: FdfFrame): FdfFrame | undefined {
  if (!tmpl || !hasFlag(referrer, "DecorateFileNames") || hasFlag(tmpl, "DecorateFileNames")) return tmpl;
  return { ...tmpl, props: [...tmpl.props, { key: "DecorateFileNames", args: [] }] };
}

/**
 * A `Texture` frame's own image, as a data URL — honouring `TexCoord`.
 *
 * `TexCoord left, right, top, bottom` is a UV sub-rect of `File`, and the console leans on it
 * hard: every state of every upper-bar button is one row of a single atlas, and the top strip
 * is four slices of the console tiles. Cut the rect out here rather than trying to express it
 * as a CSS background-position, because the frame it lands in is stretched to its own size.
 */
function textureImage(f: FdfFrame, ctx: RenderCtx): string | null {
  const src = texture(f, "File", ctx);
  if (!src) return null;
  // ADD means the texel's BRIGHTNESS is what it contributes, and these atlas rows ship no
  // alpha — so an additive slice has to earn its transparency the same way the mouse-over
  // glow does, or it draws as the black rectangle it literally is. (That is exactly what a
  // SIMPLEBUTTON's `UseHighlight` row did under the cursor.)
  const additive = strProp(f, "AlphaMode") === "ADD";
  const uv = firstProp(f, "TexCoord")?.args;
  if (!uv || uv.length < 4) return artUrl(src, additive ? "add" : "", () => (additive ? intensityAsAlpha(src) : src));
  const [l, r, t, b] = [uv[0].n ?? 0, uv[1].n ?? 1, uv[2].n ?? 0, uv[3].n ?? 1];
  return artUrl(src, `${additive ? "add" : ""}:${l},${r},${t},${b}`, () => cutTexture(src, l, r, t, b, additive));
}

/** `textureImage`'s UV sub-rect, cut out of the decoded file. */
function cutTexture(src: HTMLCanvasElement, l: number, r: number, t: number, b: number, additive: boolean): HTMLCanvasElement {
  const sx = Math.round(l * src.width);
  const sy = Math.round(t * src.height);
  const sw = Math.max(1, Math.round((r - l) * src.width));
  const sh = Math.max(1, Math.round((b - t) * src.height));
  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  out.getContext("2d")?.drawImage(src, sx, sy, sw, sh, 0, 0, sw, sh);
  return additive ? intensityAsAlpha(out) : out;
}

/**
 * A decoded texture as a data URL, ONCE per (texture, treatment) — `glowUrl`'s rule for every
 * other image a frame wears. Encoding a canvas to a PNG is the dear half of painting one, and
 * a screen rebuilt out of a kept `artCache` asks for the same few images every time. Keyed on
 * the decoded canvas, which is never drawn on again once it is in a cache.
 */
const artUrls = new WeakMap<HTMLCanvasElement, Map<string, string>>();
function artUrl(src: HTMLCanvasElement, treatment = "", make: () => HTMLCanvasElement = () => src): string {
  let urls = artUrls.get(src);
  if (!urls) artUrls.set(src, (urls = new Map()));
  let url = urls.get(treatment);
  if (url === undefined) urls.set(treatment, (url = make().toDataURL()));
  return url;
}

/** Paint a `Texture` frame — an image element in its own right (the console's tiles, the
 *  resource bar's gold/lumber/supply icons), not a backdrop behind something else. */
function paintTexture(el: HTMLElement, f: FdfFrame, ctx: RenderCtx): void {
  const art = textureImage(f, ctx);
  if (!art) return;
  el.style.background = `url(${art}) center/100% 100% no-repeat`;
  // ALPHAKEY is a colour-key/straight-alpha blit — ordinary compositing. ADD is additive,
  // and takes the same treatment the mouse-over glow does (see intensityAsAlpha).
  if (strProp(f, "AlphaMode") === "ADD") el.style.mixBlendMode = "screen";
}

/** Paint a TEXT frame: markup → html, font/colour/justification from the FDF. `autoJustifyH`
 *  overrides the file's when the frame is one the ENGINE would have shrink-wrapped and we
 *  gave a fabricated width to instead (see LaidOutFrame.autoJustifyH). `shrinkWrapped` says
 *  its HEIGHT is the engine's one-line box — the font's own size (see `textBoxHeight`). */
function paintText(
  el: HTMLElement,
  f: FdfFrame,
  ctx: RenderCtx,
  autoJustifyH?: string,
  shrinkWrapped?: boolean,
): void {
  const raw = ctx.textOverrides[f.name] ?? ctx.lib.string(strProp(f, "Text") ?? "");
  el.style.display = "flex";
  // A shrink-wrapped box is exactly one font-size tall, which is what the engine chains the
  // next frame off — but the line the browser draws in it carries leading (1.2 below), so the
  // glyph box is a hair taller than the frame. Let it hang over the edge; clipping it is how
  // the tail of every g and y goes missing. Everything else still clips: a box the FILE sized
  // is a box the text is meant to stay inside.
  el.style.overflow = shrinkWrapped ? "visible" : "hidden";
  el.innerHTML = "";
  const span = document.createElement("span");
  span.innerHTML = wc3ToHtml(raw);
  el.appendChild(span);

  // `FrameFont` on a TEXT frame, `Font` on a String block — fontSizeOf takes either.
  const sizeWorld = fontSizeOf(f) ?? 0.013;
  el.style.fontFamily = uiFont();
  el.style.fontSize = `${Math.max(8, sizeWorld * ctx.fit.scale)}px`;
  // The line box must hold the whole glyph, descenders and all. At 1.05 it did not: a text
  // frame clips its overflow, and the FDF's own JUSTIFYBOTTOM labels ("Suggested Players:",
  // "Large") sit their line flush against the bottom edge — so the tail of every g and y was
  // cut off against it.
  el.style.lineHeight = "1.2";
  el.style.whiteSpace = "pre-wrap";

  const color = firstProp(f, "FontColor")?.args;
  if (color && color.length >= 3) span.style.color = rgba(color);

  // FontDisabledColor is what the label goes when its control is disabled (0.5 0.5 0.5 for a
  // button, 0.2 0.2 0.2 for a title). It has to be handed to CSS as a variable: FontColor is
  // set INLINE above, and an inline colour beats any stylesheet rule trying to grey it out.
  const disabled = firstProp(f, "FontDisabledColor")?.args;
  if (disabled && disabled.length >= 3) el.style.setProperty("--fdf-disabled-color", rgba(disabled));

  const shadow = firstProp(f, "FontShadowColor")?.args;
  const soff = firstProp(f, "FontShadowOffset")?.args;
  if (shadow && shadow.length >= 3) {
    const ox = (soff?.[0]?.n ?? 0.001) * ctx.fit.scale;
    const oy = -(soff?.[1]?.n ?? -0.001) * ctx.fit.scale;
    span.style.textShadow = `${ox}px ${oy}px 0 ${rgba(shadow)}`;
  }

  const jh = autoJustifyH ?? strProp(f, "FontJustificationH") ?? firstProp(f, "FontJustificationH")?.args[0]?.s;
  const jv = strProp(f, "FontJustificationV") ?? firstProp(f, "FontJustificationV")?.args[0]?.s;
  el.style.justifyContent = jh === "JUSTIFYRIGHT" ? "flex-end" : jh === "JUSTIFYCENTER" ? "center" : "flex-start";
  el.style.alignItems = jv === "JUSTIFYTOP" ? "flex-start" : jv === "JUSTIFYBOTTOM" ? "flex-end" : "center";
  span.style.textAlign = jh === "JUSTIFYRIGHT" ? "right" : jh === "JUSTIFYCENTER" ? "center" : "left";

  // FontJustificationOffset — the text's inset from the edge it justifies against. The
  // dropdown label (StandardPopupMenuTitleTextTemplate) is the reason this matters: its box
  // is the whole widget, so with no offset the label sits ON the widget's left border.
  const ox = (firstProp(f, "FontJustificationOffset")?.args[0]?.n ?? 0) * ctx.fit.scale;
  if (ox) el.style[jh === "JUSTIFYRIGHT" ? "paddingRight" : "paddingLeft"] = `${ox}px`;
}

/** Wire a button frame's click/shortcut handlers. The cursor stays the WC3 hand at
 *  all times (see ui/cursor.ts) — no per-element pointer, per the reference. */
function wireButton(el: HTMLElement, f: FdfFrame, ctx: RenderCtx): void {
  el.classList.add("fdf-button");

  const handler: (() => void) | undefined = ctx.handlers[f.name];
  const silent = ctx.silentButton?.(f.name) ?? false;
  // A disabled button eats its click rather than firing — as does a button on a screen that
  // is mid-transition, which is what stops a second menu button being pressed while the
  // panels are already on their way out (issue #61). CSS kills the pointer events, but a
  // focused button would still answer Enter/Space, so check here too.
  const fire = (): void => {
    if (el.classList.contains("fdf-disabled")) return;
    if (el.closest(".fdf-screen-disabled, .fdf-screen-inert")) return;
    if (!silent) clickSound?.(); // the button answers before its handler runs — the screen may leave
    handler?.();
  };
  if (handler) {
    el.addEventListener("click", fire);
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fire(); } });
  }

  // ControlShortcutKey → global accelerator.
  //
  // What the property holds is a STRING-TABLE KEY, exactly as `Text` does — every
  // ControlShortcutKey in the game's whole FrameDef tree names a `KEY_*_SHORTCUT` entry
  // (`ControlShortcutKey "KEY_SINGLE_PLAYER_SHORTCUT"`), and GlobalStrings.fdf holds the
  // letter beside the caption that gilds it:
  //     KEY_SINGLE_PLAYER          "|CffffffffS|Ringle Player",
  //     KEY_SINGLE_PLAYER_SHORTCUT "S",
  // Read literally, every accelerator on every glue screen was registered under the name of
  // its string rather than under a letter, so no keystroke could ever match one and none of
  // them fired (issue #122). All 102 of the table's *_SHORTCUT entries are a single
  // character, so anything else here is a key that did not resolve — ignore it rather than
  // bind a whole word.
  const key = ctx.shortcutOverrides[f.name] ?? ctx.lib.string(strProp(f, "ControlShortcutKey") ?? "");
  if (key.length === 1 && handler) ctx.shortcuts.set(key.toLowerCase(), fire);
}

/** Append the mouse-over highlight (ControlMouseOverHighlight → HighlightAlphaFile). */
function appendGlow(el: HTMLElement, f: FdfFrame, ctx: RenderCtx): void {
  const highlightName = strProp(f, "ControlMouseOverHighlight");
  const highlight = highlightName ? findByName(f, highlightName) : undefined;
  const highCanvas = highlight ? texture(highlight, "HighlightAlphaFile", ctx) : null;
  if (!highCanvas) return;
  const glow = document.createElement("div");
  glow.className = "fdf-button-glow";
  glow.style.background = `url(${glowUrl(highCanvas)}) center/100% 100% no-repeat`;
  el.appendChild(glow);
}

/**
 * The glow's image, ONCE per decoded texture. Every button on a screen wears the same one or
 * two highlight files, and re-encoding them on every build — a PNG per button — was most of
 * what a rebuild cost: two thirds of the half second the Custom Game screen stalled for each
 * time its map list re-filled under the search box. The source canvas is the screen's cached
 * decode (`blpCanvas`), so it is the same object build after build and keys this exactly.
 */
const glowUrls = new WeakMap<HTMLCanvasElement, string>();
function glowUrl(src: HTMLCanvasElement): string {
  let url = glowUrls.get(src);
  if (url === undefined) glowUrls.set(src, (url = intensityAsAlpha(src).toDataURL()));
  return url;
}

/**
 * Give an ADD-mode highlight the alpha its brightness implies.
 *
 * These files carry their intensity in the COLOUR and ship with no alpha channel at all:
 * `EscMenuButtonMouseOverHighlight` decodes fully opaque — black around the rim, blue in the
 * middle — and `HighlightAlphaMode "ADD"` is the instruction to add that. Left opaque, the
 * layer does not merely fail to glow at the rim, it DARKENS there: CSS resolves a blend over
 * a partially transparent backdrop as `(1-αb)·Cs + αb·B(Cb, Cs)`, so a black source over an
 * in-game panel (whose own art is ~75% opaque) comes out as `αb·Cb` — the button's face and
 * border knocked down by a quarter the moment the mouse touches it. That is the "dark
 * background on hover", and it never showed up on the glue screens because nothing there is
 * translucent enough for the missing quarter to read.
 *
 * Carrying the intensity as alpha instead makes the rim genuinely absent rather than
 * genuinely black, which is what ADD meant in the first place. A file that DOES ship an alpha
 * channel is left exactly as it is.
 */
function intensityAsAlpha(src: HTMLCanvasElement): HTMLCanvasElement {
  const g = src.getContext("2d");
  if (!g) return src;
  const img = g.getImageData(0, 0, src.width, src.height);
  const d = img.data;
  for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) return src; // already has real alpha
  // Brightest channel, not a luminance weighting: this is "how much light does this texel
  // add", and a pure-blue glow must not be dimmed for having no red in it.
  for (let i = 0; i < d.length; i += 4) d[i + 3] = Math.max(d[i], d[i + 1], d[i + 2]);
  const out = document.createElement("canvas");
  out.width = src.width;
  out.height = src.height;
  out.getContext("2d")?.putImageData(img, 0, 0);
  return out;
}

/**
 * An ADD layer as close to ADDING as a layer that cannot see its backdrop gets.
 *
 * `intensityAsAlpha` alone composites a texel as `rgb·a + under·(1−a)` with `a = max(rgb)`, which
 * for a dim glow is roughly rgb² — the score screen's sort highlight (a smear that peaks around
 * half brightness) came out as a barely-there tint where the reference shows a clear gold bar.
 * Stretching each texel's colour to full brightness, keeping its hue, makes that `rgb + under·(1−a)`:
 * exactly the light ADD would put there, at the cost of dimming what is under it by the same
 * fraction. The DOM layer is in its own stacking context over a WebGL canvas, so a real blend
 * mode has nothing beneath it to add to. A file with a real alpha channel is left alone.
 */
function addedLight(src: HTMLCanvasElement): HTMLCanvasElement {
  const out = intensityAsAlpha(src);
  if (out === src) return src;
  const g = out.getContext("2d");
  if (!g) return out;
  const img = g.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const peak = d[i + 3];
    if (peak === 0) continue;
    d[i] = Math.round((d[i] * 255) / peak);
    d[i + 1] = Math.round((d[i + 1] * 255) / peak);
    d[i + 2] = Math.round((d[i + 2] * 255) / peak);
  }
  g.putImageData(img, 0, 0);
  return out;
}

// --- text measurement (the engine's TEXT auto-size) -------------------------------

/** One 2D context, reused: creating a canvas per frame per build is pure waste. */
let measureCtx: CanvasRenderingContext2D | null = null;

/**
 * A TEXT frame's natural width in world units — what the engine shrink-wraps it to, and
 * what any frame anchored off its edge depends on (see layout.ts's MeasureText).
 *
 * Measured with the FONT WE WILL ACTUALLY DRAW IT IN, at the size the FDF declares and the
 * scale the screen is laid out at, then divided back into world units. Measuring in our own
 * font rather than the game's is the point: our face sets wider than Friz Quadrata, so a
 * column placed off a width measured in WC3's metrics would be right for a screen we are not
 * drawing. The markup is stripped first — `|cffffffff` is styling, not glyphs.
 */
function measureTextFrame(
  f: FdfFrame,
  lib: FdfLibrary,
  overrides: Record<string, string>,
  fit: FitBox,
): number | undefined {
  const raw = overrides[f.name] ?? lib.string(strProp(f, "Text") ?? "");
  // A frame the ENGINE fills has no text to measure yet — and the file says so with
  // `TextLength`, which is there for exactly this: the resource readouts declare 8 because
  // that is the widest number they will ever hold. Reserve that many digits.
  const reserve = numProp(f, "TextLength");
  // Measured as it is DRAWN — markup gone, whitespace kept. See `wc3StripMarkup`.
  const text = raw ? wc3StripMarkup(raw) : reserve ? "0".repeat(reserve) : "";
  if (!text) return undefined;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return undefined;
  const sizeWorld = fontSizeOf(f) ?? 0.013;
  // Set at the size the renderer will set it at — `fit.scale` alone, because `paintText` sizes
  // type off the height and never off the stretch…
  const px = Math.max(8, sizeWorld * fit.scale);
  measureCtx.font = `${px}px ${uiFont()}`;
  // …then back to world units through the factor the BOX will be drawn at, which is the one
  // that carries the stretch. A hair of slack first: a box measured to the exact advance width
  // clips the last glyph's right side bearing on some faces, and `overflow: hidden` on a TEXT
  // frame is unforgiving.
  return (widestLine(measureCtx, raw ?? "", text) * 1.04) / (fit.scale * fit.xScale);
}

/** The advance of the WIDEST line of a string. A text with breaks in it is as wide as its
 *  longest line, not as all of them laid end to end — `wc3StripMarkup` flattens a `|n` to a
 *  space, so the breaks are put back first. `plain` is the stripped text (a reserve of digits
 *  has no `raw`). */
function widestLine(ctx: CanvasRenderingContext2D, raw: string, plain: string): number {
  const text = /\|n|[\r\n]/i.test(raw) ? wc3StripMarkup(raw.replace(/\|[nN]/g, "\n")) : plain;
  let w = 0;
  for (const line of text.split(/\r\n|[\r\n]/)) w = Math.max(w, ctx.measureText(line).width);
  return w;
}

/**
 * The size a string takes, in world units, outside any build — what a map's script reads back
 * off a TEXT frame it never sized (`BlzFrameGetWidth` / `Height`, compat/frames.ts). The same
 * arithmetic the layout uses, so the box the script lays out by is the box that is drawn.
 * `widthWorld` 0 = not wrapped.
 */
export function measureUiText(raw: string, sizeWorld: number, widthWorld: number, scale: number): { width: number; lines: number } {
  const text = raw ? wc3StripMarkup(raw.replace(/\|[nN]/g, "\n")) : "";
  if (!text || !(scale > 0)) return { width: 0, lines: 1 };
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return { width: 0, lines: 1 };
  measureCtx.font = `${Math.max(8, sizeWorld * scale)}px ${uiFont()}`;
  const paras = text.split(/\r\n|[\r\n]/);
  const width = (widestLine(measureCtx, raw, text) * 1.04) / scale;
  let lines = 0;
  for (const para of paras) lines += widthWorld > 0 ? wrappedLines(measureCtx, para, widthWorld * scale) : 1;
  return { width, lines: Math.max(1, lines) };
}

/**
 * How many LINES that string takes inside a box `widthWorld` wide — the other half of the
 * engine's TEXT auto-size, and the height a frame that declares a Width but no Height gets.
 *
 * It has to be a real word-wrap rather than `naturalWidth / boxWidth`, because that ratio is a
 * lower bound and a bad one: it counts a line break as nothing at all. A map's loading-screen
 * blurb is the case that shows it — Extreme Candy War's is three bullet points separated by
 * blank lines, eight lines as drawn, and the ratio called it two. The box was then sized for
 * two, and `JUSTIFYMIDDLE` centred the eight inside it, so the screen printed the middle
 * bullet and clipped the rest against `overflow: hidden`.
 *
 * Counted with the FONT WE WILL ACTUALLY DRAW IT IN and against the BOX AS DRAWN — the same
 * two-axis conversion `measureTextFrame` undoes, run the other way: glyphs at `scale`, box at
 * `scale × xScale`.
 */
function measureTextFrameLines(
  f: FdfFrame,
  lib: FdfLibrary,
  overrides: Record<string, string>,
  fit: FitBox,
  widthWorld: number,
): number | undefined {
  const raw = overrides[f.name] ?? lib.string(strProp(f, "Text") ?? "");
  if (!raw) return undefined;
  // `|n` is a BREAK here, where `wc3StripMarkup` flattens it to a space — that helper measures
  // a width, and this counts the lines the same string will be laid out on.
  const text = wc3StripMarkup(raw.replace(/\|[nN]/g, "\n"));
  if (!text) return undefined;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return undefined;
  measureCtx.font = `${Math.max(8, (fontSizeOf(f) ?? 0.013) * fit.scale)}px ${uiFont()}`;
  const boxPx = widthWorld * fit.scale * fit.xScale;
  if (!(boxPx > 0)) return undefined;
  let lines = 0;
  for (const para of text.split(/\r\n|[\r\n]/)) lines += wrappedLines(measureCtx, para, boxPx);
  return Math.max(1, lines);
}

/** Lines one paragraph takes in a `boxPx`-wide box, wrapped greedily on whitespace — where
 *  CSS `white-space: pre-wrap` breaks it. A blank paragraph is still a line. */
function wrappedLines(ctx: CanvasRenderingContext2D, para: string, boxPx: number): number {
  if (!para.trim()) return 1;
  // Each word carries the whitespace BEFORE it, so the run measured is the run drawn; a break
  // then drops that leading space, exactly as the line box does.
  const words = para.match(/\s*\S+/g) ?? [];
  let lines = 1;
  let width = 0;
  for (const word of words) {
    const w = ctx.measureText(word).width;
    if (width > 0 && width + w > boxPx) {
      lines++;
      width = ctx.measureText(word.replace(/^\s+/, "")).width;
    } else {
      width += w;
    }
  }
  return lines;
}

// --- small helpers ---------------------------------------------------------------

/**
 * How far below the top of the screen the in-game panels start: just under the day/night clock,
 * overlapping the lower rim of it. No file states it (the FDFs give each panel a size and no
 * anchor); 0.048 is MEASURED, off a capture of the 1.30.4 client's F10 menu (the panel's top edge
 * 69-70 px down an 864-line frame) and off a recording of its End Game panel, which is a different
 * height and starts at the same line.
 */
export const IN_GAME_PANEL_TOP = 0.048;

/** Centre a `w × h` frame in the `worldW × 0.6` screen (world units, y-up), or hang it from the
 *  top of the screen. A panel too tall to hang there (none is) stops at the bottom edge. */
function centreBox(w: number, h: number, worldW: number, hang = false): { x: number; y: number; w: number; h: number } {
  return { x: (worldW - w) / 2, y: hang ? Math.max(0, UI_HEIGHT - IN_GAME_PANEL_TOP - h) : (UI_HEIGHT - h) / 2, w, h };
}

function rgba(args: { n: number | null }[]): string {
  const c = (i: number) => Math.round((args[i]?.n ?? 0) * 255);
  const a = args[3]?.n ?? 1;
  return `rgba(${c(0)}, ${c(1)}, ${c(2)}, ${a})`;
}

function prop(f: FdfFrame, key: string): number | undefined {
  return firstProp(f, key)?.args[0]?.n ?? undefined;
}

/**
 * `BackdropBackgroundInsets` — how far the interior pulls back from each side, in pixels.
 *
 * All FOUR values, which matters exactly twice in the whole game and both times on the thing
 * that reported it. Every other backdrop in every shipped FDF declares the four the same
 * (`0.004 0.004 0.004 0.004` and friends), so reading only the first passed everywhere — but
 * the two cinematic letterbox bars are asymmetric, and they are asymmetric on purpose:
 *
 *     CinematicBottomBorder   0.0 0.01 0.0 0.0     ornament along its TOP
 *     CinematicTopBorder      0.0 0.0 0.01 0.0     ornament along its BOTTOM
 *
 * Each bar pulls its background back from the side its border ornament sits on, so the
 * ornament hangs over open screen rather than over its own stone — which is what lets the
 * night elf bar's leaves cover the panel edge instead of stopping a hair short of it. That
 * pairing is also the only evidence there is for the ORDER: slots 2 and 3 are the top and the
 * bottom, because that is the only reading under which both declarations do the same sensible
 * thing. (Slots 1 and 4 are then left and right; nothing in the game distinguishes them, and
 * nothing in the game sets them differently either.)
 */
function backgroundInsets(f: FdfFrame, scale: number): { left: number; top: number; bottom: number; right: number } {
  const args = firstProp(f, "BackdropBackgroundInsets")?.args ?? [];
  const at = (i: number): number => (args[i]?.n ?? 0) * scale;
  return { left: at(0), top: at(1), bottom: at(2), right: at(3) };
}

/** Find a named sub-frame anywhere under `f` (for Control* backdrop references). */
function findByName(f: FdfFrame, name: string): FdfFrame | undefined {
  for (const c of f.children) {
    if (c.name === name) return c;
    const deep = findByName(c, name);
    if (deep) return deep;
  }
  return undefined;
}
