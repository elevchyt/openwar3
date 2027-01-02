import { plusAllowed } from "../mods/games";
import type { DataSource } from "../vfs/types";
import type { SoundBoard } from "../audio/sounds";
import { mountFdfScreen, type FdfScreen, type FdfScreenHandlers } from "./fdf/render";
import { fadePanels } from "./fdf/anim";
import type { FdfLibrary } from "./fdf/library";
import { MODS_OVERRIDE, OPTIONS_MENU_OVERRIDE, OW3_STRINGS } from "../overrides";
import { adopt } from "./mapBrowser";
import { ModsPanel } from "./modsPanel";
import { widescreen } from "./widescreen";
import {
  OPTION_DEFS,
  loadOptions,
  saveOptions,
  applyAudioOptions,
  type Options,
  type OptionDef,
} from "../data/options";
import { applyVideoOptions } from "../render/videoQuality";
import { applyHealthBarOptions } from "../render/worldOverlays";
import { applyHotkeyOptions } from "../data/hotkeys";
import { applyRangeIndicatorOptions } from "../game/rangeIndicator";
import { applyScrollOptions } from "../render/scrollOptions";
import { ZOOM_MAX_DEFAULT } from "../render/zoomRange";
import { bindMaxZoomRow } from "./maxZoomRow";
import { applyHudOptions } from "./hudLayout";
import { bindHudScaleRow } from "./hudScaleRow";
import { applyVoiceOptions } from "../voice/control";
import { nativeGraphicsCard, nativeRenderer, nativeVsync, relaunchNative, setNativeGraphicsCard, setNativeRenderer, setNativeVsync, type GraphicsCard, type Renderer } from "../assets/nativeInstall";
import { showGlueDialog } from "./glueDialog";
import { dressHotkeyEditorButton, showHotkeyEditor } from "./hotkeyEditor";
import { bindGamepadButton, gamepadButtonPressed } from "./gamepad";
import { bindVoiceRow, voiceDownloadPressed } from "./voiceOptions";

// The Options screen (issue #81), built from the game's own UI\FrameDef\Glue\OptionsMenu.fdf:
// the three category buttons (Gameplay / Video / Sound) down the right, the settings for the
// chosen one on the left, and OK / Cancel at the bottom. The values are persisted to
// localStorage (src/data/options.ts).
//
// Two things the FDF doesn't do that the engine's glue code did, and so we do here:
//   • Show ONE panel at a time, and SWAP it the way the screen was built to. GameplayPanel /
//     VideoPanel / SoundPanel are three overlapping frames in the file, and they are three
//     different heights — so the left-hand frame that carries them, being a fixed piece of
//     3D art, cannot just resize under the player. It leaves and comes back: the panel plays
//     its Death, the contents cross over behind it, and it plays its Birth around the new
//     ones (MenuScene.replayPanel, and on this screen those two clips are the Morph pair the
//     model carries for exactly this — see LEFT_PANEL_CLIPS).
//   • Give OK / Cancel their meaning. We edit a WORKING copy of the options and apply the audio
//     ones live so a volume drag is heard immediately; OK commits the copy to localStorage,
//     Cancel throws it away and restores the committed values (re-applying the audio it touched).
//
// All three panels have a live backend now — applyAudioOptions, applyVideoOptions,
// applyHealthBarOptions and applyScrollOptions, each called from `commit` as its own panel is
// touched, so a volume drag is heard, a gamma drag is seen, a health bar changes colour under
// the pulldown and the camera pans at the speed the slider was left at. Only the two video rows
// this engine has no feature behind are remembered and unread (see OPTION_DEFS `applied:false`,
// which says why for each).
//
// This screen has an IN-GAME twin — F10 → Options, ui/escOptions.ts — over the game's own
// smaller panel. The two are one model and one store: every row there is an `OPTION_DEFS` row
// bound through the same table.
//
// WHERE THE BIG PANEL BEHIND THESE CONTROLS COMES FROM. Nothing in this file draws it: the
// settings frame is 3D chrome in the LEFT sprite layer, and it is the one screen in the game
// whose two panels play different clips of their triple — the right panel's buttons are
// "Options Stand", the left panel's frame is "Options Stand *Alternate*". See
// `LEFT_PANEL_CLIPS` in render/menuScene.ts; the FDF's left column is authored to land inside
// that frame and needs no nudge (unlike the right-hand columns of the wider screens).

/** The category and OK/Cancel buttons fill the widescreen chain slot. */
const BUTTON_WIDTH_SCALE = 1.35;

const OPTIONS_FDF = "UI\\FrameDef\\Glue\\OptionsMenu.fdf";

type PanelName = "gameplay" | "video" | "sound" | "mods";
const PANEL_FRAME: Record<PanelName, string> = {
  gameplay: "GameplayPanel",
  video: "VideoPanel",
  sound: "SoundPanel",
  mods: "ModsPanel", // ours (ui/modsPanel.ts)
};
/** The button column on the RIGHT-hand panel, which stays up while the settings frame swings
 *  away and back — so it is what has to say, visibly, that it is dead meanwhile. */
const COLUMN_BUTTONS = ["GameplayButton", "VideoButton", "SoundButton", "ModsButton", "OKButton", "CancelButton"] as const;

export interface OptionsHandlers {
  /** The live SoundBoard, so the Sound panel is audible as you drag it. */
  sounds?: SoundBoard | null;
  /** Leave the Options screen — both OK and Cancel go here (back to the main menu). */
  onClose: () => void;
  /**
   * Send the left-hand settings frame away and bring it back, and say how long each half
   * takes — `MenuScene.replayPanel("left")`. Handed in rather than reached for, because the
   * 3D scene is main.ts's and this screen only ever asks it one question.
   *
   * Absent (or answering 0) the panels simply cross over where they stand, which is what a
   * screen mounted with no scene behind it should do.
   */
  swapPanel?: () => { death: number; birth: number };
}

export async function mountOptions(
  container: HTMLElement,
  vfs: DataSource,
  h: OptionsHandlers,
): Promise<FdfScreen> {
  const committed = loadOptions();
  // "Vertical Sync" is the SHELL's (electron/main.mjs — a launch switch), so in the desktop app its
  // saved choice wins over whatever this page's store remembers; in a browser there is no choice
  // to make, and the box is shown ticked and greyed (see `bindOne`).
  const shellVsync = await nativeVsync();
  if (shellVsync !== null) committed.vsync = shellVsync;
  // "Renderer" is the shell's too, and for the same reason. The SAVED rung is what the row shows:
  // the one this launch runs differs only until the relaunch that applies it.
  const shellRenderer = await nativeRenderer();
  if (shellRenderer !== null) committed.renderer = shellRenderer.saved;
  // …and so is "Graphics Card", which has something to choose on a machine with two alone.
  const shellCards = await nativeGraphicsCard();
  committed.graphicsCard = shellCards?.cards ? shellCards.saved : "auto";
  // The screen edits this copy; OK commits it, Cancel discards it. So a player who fiddles
  // and cancels is exactly where they started, audio included.
  const working: Options = { ...committed };
  let activePanel: PanelName = "gameplay";
  /** True while the frame is away and the panels are crossing over (see showPanel). */
  let swapping = false;
  let lib: FdfLibrary | null = null;

  const applyAudio = (opts: Options): void => {
    if (h.sounds) applyAudioOptions(h.sounds, opts);
  };
  // The video half applies live for the same reason the audio half does: a gamma slider you
  // cannot see move is not a gamma slider. Both are applied off the WORKING copy, so Cancel
  // putting the committed values back through the same two calls is a complete undo.
  const applyVideo = (opts: Options): void => applyVideoOptions(opts);
  // The Gameplay panel has a live half too now (issue #141): the two health-bar rows are read
  // per frame by the world overlays, so a bar changes colour as the pulldown is used — the
  // "Hotkeys:" row (issue #142), which the HUD's key handler asks before every keystroke — and
  // the two scroll sliders, which the camera asks every frame (render/scrollOptions.ts).
  const applyGameplay = (opts: Options): void => { applyHealthBarOptions(opts); applyHotkeyOptions(opts); applyRangeIndicatorOptions(opts); applyScrollOptions(opts); applyHudOptions(opts); applyVoiceOptions(opts); };

  const num = (v: unknown, fallback: number): number => (typeof v === "number" ? v : fallback);
  const str = (v: unknown, fallback: string): string => (typeof v === "string" ? v : fallback);
  const bool = (v: unknown): boolean => v === true;

  // Options → Mods (ui/modsPanel.ts). Its rows are a list, so it stamps its own frames into every
  // build and hands the screen the handlers and words that go with them.
  const handlers: FdfScreenHandlers = {};
  const texts: Record<string, string> = {};
  const mods = new ModsPanel({
    container, vfs, handlers, texts,
    relayout: () => screen.relayout(),
    buttonScale: () => widescreen(BUTTON_WIDTH_SCALE, 1),
  });

  const screen = await mountFdfScreen({
    container,
    vfs,
    fdfPath: OPTIONS_FDF,
    rootFrame: "OptionsMenu",
    // Capture the library so choice labels (LOW/MEDIUM/HIGH…) resolve through GlobalStrings,
    // and keep the default root.
    buildRoot: (l) => {
      lib = l;
      const root = l.resolveRoot("OptionsMenu");
      if (!root) throw new Error("OptionsMenu frame not found in OptionsMenu.fdf");
      adopt(root, "OptionsControlLayer", [mods.build(l)]);
      return root;
    },
    // Our own layer on the Gameplay panel (issue #124): the Game Port and Chat Support rows
    // out, "Use Computer+ as default AI" in. Expressed as an FDF override rather than as DOM
    // surgery here, so the panel stays one declarative file — see src/overrides/.
    overrides: [OW3_STRINGS, OPTIONS_MENU_OVERRIDE, MODS_OVERRIDE],
    textOverrides: texts,
    buttonWidthScale: BUTTON_WIDTH_SCALE, // the category + OK/Cancel buttons fill the widescreen chain slot
    // A row label is one line, smaller if it must: the rows chain off each other's labels, and a
    // translation that breaks one (German "Einheiten-|nSchatten:") pushed every row under it down.
    oneLineLabels: true,
    handlers: Object.assign(handlers, {
      GameplayButton: () => void showPanel("gameplay"),
      VideoButton: () => void showPanel("video"),
      SoundButton: () => void showPanel("sound"),
      ModsButton: () => void showPanel("mods"),
      OKButton: () => {
        saveOptions(working);
        const vsyncChanged = shellVsync !== null && working.vsync !== committed.vsync;
        const rendererChanged = shellRenderer !== null && working.renderer !== committed.renderer;
        const cardChanged = !!shellCards?.cards && working.graphicsCard !== committed.graphicsCard;
        void leave(vsyncChanged, rendererChanged, cardChanged);
      },
      // The hotkey editor (issue #156) — its own modal over this screen, saving its own file.
      HotkeyEditorButton: () => void openHotkeyEditor(),
      // Detect a gamepad to pair, or unpair the one that is (issue #162) — ui/gamepad.ts.
      GamepadButton: () => gamepadButtonPressed(),
      // Fetch Voice Control's speech model (src/voice/) — the row's face until it is here.
      VoiceDownloadButton: () => voiceDownloadPressed(container, vfs),
      // Undo everything this visit changed — including the audio applied live along the way.
      CancelButton: () => { Object.assign(working, committed); applyAudio(committed); applyVideo(committed); applyGameplay(committed); void leave(false, false, false); },
    }),
    onBuild: (s) => bind(s),
  });

  /**
   * Leave the options, offering a restart when something changed that only a new launch applies.
   *
   * The mods are one: the game reads them as it starts (ui/modsPanel.ts). They ask on Cancel too,
   * since that panel saves as it goes. "Vertical Sync", "Renderer" and "Graphics Card" are Chromium launch switches
   * (electron/main.mjs): nothing in Electron changes one on a running window — the GPU process reads
   * it once, and restarting that process loses every WebGL context the game holds. Those are
   * handed to the shell BEFORE asking, so either answer leaves them saved: Yes relaunches the game
   * for the player, No keeps the choice for next time. The Options screen is only reachable from
   * the menus, so a relaunch never costs a match.
   */
  async function leave(vsync: boolean, renderer: boolean, card: boolean): Promise<void> {
    if (!vsync && !renderer && !card && !mods.changed) return h.onClose();
    screen.setInteractive(false);
    if (vsync) await setNativeVsync(working.vsync === true);
    if (renderer) await setNativeRenderer(str(working.renderer, "webgl") as Renderer);
    if (card) await setNativeGraphicsCard(str(working.graphicsCard, "auto") as GraphicsCard);
    // One restart applies them all, so one question asks it.
    const key = mods.changed ? (vsync || renderer || card ? "RESTART_ALL" : "MODS_RESTART")
      : card ? (vsync || renderer ? "RESTART_ALL" : "GRAPHICS_CARD_RESTART")
      : vsync && renderer ? "RESTART_BOTH" : renderer ? "RENDERER_RESTART" : "VSYNC_RESTART";
    try {
      await showGlueDialog({
        container,
        vfs,
        text: lib?.string(key) ?? key,
        buttons: "yesno",
        onConfirm: () => relaunchNative(),
        onCancel: () => h.onClose(),
      });
    } catch {
      h.onClose(); // no dialog to ask with — the choice is saved, and applies next launch
    }
  }

  /**
   * Switch the visible settings panel — as a TRANSITION, not a swap.
   *
   * The frame these three panels sit on leaves on its Death and comes back on its Birth
   * (see the file header), so the contents go with it: they fade out into the departing
   * frame, change over while there is nothing on screen to change under, and fade up on the
   * frame as it lands. `fadePanels` puts an exit at the start of the window it is given and
   * an entrance at the end, so handing it the two clip lengths is all the timing there is.
   *
   * The screen is inert for the duration, and the button column — which lives on the OTHER
   * panel and stays up throughout — is GREYED until the frame has landed, as every other glue
   * transition greys the buttons it leaves (GlueManager.goTo). Those buttons alone and not
   * `setAllDisabled`: the arriving panel's controls must not fade up grey and then pop.
   */
  async function showPanel(panel: PanelName): Promise<void> {
    if (panel === activePanel || swapping) return;
    swapping = true;
    screen.setInteractive(false);
    syncColumn(screen);
    try {
      const { death, birth } = h.swapPanel?.() ?? { death: 0, birth: 0 };
      const leaving = screen.frame(PANEL_FRAME[activePanel]);
      if (leaving) await fadePanels([leaving], "out", death);
      activePanel = panel;
      applyPanelState(screen);
      const arriving = screen.frame(PANEL_FRAME[activePanel]);
      if (arriving) await fadePanels([arriving], "in", birth);
    } finally {
      swapping = false;
      syncColumn(screen);
      screen.setInteractive(true);
    }
  }

  /** The button column is live unless a swap is under way. Asked by every build too, so a
   *  resize mid-swap does not hand back live-looking buttons. */
  function syncColumn(s: FdfScreen): void {
    for (const name of COLUMN_BUTTONS) s.setEnabled(name, !swapping);
  }

  function applyPanelState(s: FdfScreen): void {
    for (const name of Object.keys(PANEL_FRAME) as PanelName[]) {
      const el = s.frame(PANEL_FRAME[name]);
      if (el) el.style.display = name === activePanel ? "" : "none";
    }
  }

  /** (Re)fill every widget from the working copy — called on first build and each rebuild. */
  function bind(s: FdfScreen): void {
    applyPanelState(s);
    syncColumn(s);
    mods.fill(s);
    for (const d of OPTION_DEFS) bindOne(s, d);
    // "Maximum Zoom:"'s edit box, kept in step with its slider (ui/maxZoomRow.ts).
    bindMaxZoomRow(s, {
      get: () => num(working.maxZoom, ZOOM_MAX_DEFAULT),
      set: (v) => { working.maxZoom = v; applyGameplay(working); },
    });
    bindHudScaleRow(s, () => working.hudScale);
    syncEditorButton(s);
    bindGamepadButton(s, {
      detect: lib?.string("DETECT_GAMEPAD") ?? "Detect Gamepad",
      unpair: lib?.string("UNPAIR_GAMEPAD") ?? "Unpair Gamepad",
    });
    bindVoiceRow(s, {
      enabled: () => { committed.voiceControl = true; working.voiceControl = true; },
      container,
      vfs,
    });
  }

  /** The editor's button stands beside "Hotkeys:" only while it says Custom — the one rung with
   *  a file behind it. Asked of the WORKING copy, so it appears the moment Custom is picked. */
  function syncEditorButton(s: FdfScreen): void {
    const el = s.frame("HotkeyEditorBackdrop");
    if (el) el.hidden = working.hotkeys !== "custom";
    // The cog over the button's plain glue face (OptionsMenu.fdf), and its hover name.
    const btn = s.frame("HotkeyEditorButton");
    if (btn) dressHotkeyEditorButton(btn);
  }

  /**
   * Put the hotkey editor up. The screen underneath is left exactly as it is: the editor is a
   * modal with its own scrim, so this screen's keys and clicks are already gated by `modalOver`
   * while it is open, and its Save writes the FILE — nothing on this screen's working copy
   * changes, so OK and Cancel here mean what they meant before it opened.
   */
  async function openHotkeyEditor(): Promise<void> {
    try {
      await showHotkeyEditor({ container, vfs });
    } catch (err) {
      console.error("[options] hotkey editor failed to open", err);
    }
  }

  function bindOne(s: FdfScreen, d: OptionDef): void {
    const commit = (v: Options[string]): void => {
      working[d.key] = v;
      if (d.panel === "sound") applyAudio(working); // heard the instant it changes
      if (d.panel === "video") applyVideo(working); // …and seen the instant it changes
      if (d.panel === "gameplay") applyGameplay(working); // …so are the health-bar rows
      if (d.key === "hotkeys") syncEditorButton(s);
    };
    if (d.kind === "bool") {
      const c = s.checkBox(d.frame);
      if (!c) return;
      if (d.key === "vsync" && shellVsync === null) {
        // A browser tab keeps the browser's own vsync, and no page can switch it off.
        c.checked = true;
        c.setEnabled(false);
        return;
      }
      if (d.key === "computerPlusDefault" && !plusAllowed()) {
        // Another game's computers play a whole-game mod (mods/games.ts): what is saved is kept.
        c.checked = false;
        c.setEnabled(false);
        s.setEnabled(d.frame.replace("CheckBox", "Label"), false);
        return;
      }
      c.checked = bool(working[d.key]);
      c.onChange = (v) => commit(v);
    } else if (d.kind === "range") {
      const c = s.slider(d.frame);
      if (!c) return;
      c.value = num(working[d.key], num(d.def, 0));
      c.onChange = (v) => commit(v);
    } else if (d.kind === "choice") {
      const c = s.popup(d.frame);
      if (!c) return;
      const choices = d.choices ?? [];
      if (d.key === "renderer" && shellRenderer === null) {
        // A browser tab draws with whatever GPU the BROWSER picked, and no page can relaunch it.
        c.setOptions(choices.map((ch) => ({ value: ch.value, label: lib?.string(ch.label) ?? ch.label })));
        c.value = "webgl";
        c.setEnabled(false);
        return;
      }
      if (d.key === "graphicsCard") {
        // "Dedicated (NVIDIA)": the role, and whose it is where the shell knows.
        const cards = shellCards?.cards ?? null;
        c.setOptions(choices.map((ch) => {
          const maker = ch.value === "auto" ? "" : cards?.[ch.value as "integrated" | "dedicated"] ?? "";
          const word = lib?.string(ch.label) ?? ch.label;
          return { value: ch.value, label: maker ? `${word} (${maker})` : word };
        }));
        c.value = str(working.graphicsCard, "auto");
        if (cards) c.onChange = (v) => commit(v);
        else c.setEnabled(false); // one card, or a browser tab: nothing to choose
        return;
      }
      if (choices.length) {
        c.setOptions(choices.map((ch) => ({ value: ch.value, label: lib?.string(ch.label) ?? ch.label })));
        c.value = str(working[d.key], String(d.def));
        c.onChange = (v) => commit(v);
      } else {
        // A dropdown the game fills at runtime (the resolution list): nothing to
        // offer here, so it's shown empty and inert rather than pretending to choices.
        c.setEnabled(false);
      }
    } else {
      const c = s.editBox(d.frame);
      if (!c) return;
      c.value = str(working[d.key], String(d.def));
      c.onChange = (v) => commit(v);
    }
  }

  return screen;
}
