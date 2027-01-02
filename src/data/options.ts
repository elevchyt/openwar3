import { SOUND_GROUP, type SoundBoard } from "../audio/sounds";
import { plusAllowed } from "../mods/games";
import { ZOOM_MAX_DEFAULT } from "../render/zoomRange";
import { HUD_SCALE_MAX } from "../ui/hudLayout";

// The game options (issue #81) — the settings the Options screen exposes, persisted to
// localStorage. The screen itself is built from the real UI\FrameDef\Glue\OptionsMenu.fdf
// (src/ui/fdfOptions.ts); THIS module is the model behind it: the list of options, their
// defaults, load/save, and the applier that pushes the audio ones onto the live SoundBoard.
//
// One table, `OPTION_DEFS`, is the single source of truth: each entry pairs an option KEY
// with the FDF FRAME that drives it and the kind of control it is, so the screen can bind
// every widget generically instead of naming each one twice. Defaults match Warcraft III's.
//
// Not every option the FDF carries maps to something this engine does — the resolution list is
// meaningless to a client that renders into a buffer of the window's aspect (ui/stage.ts). Those are kept as remembered UI state rather than
// faked behaviour, and are marked `applied:false` with the reason next to them. The rest have a
// live backend: the Sound panel through `applyAudioOptions` here, the Video panel through
// `applyVideoOptions` in render/videoQuality.ts, which is also where each video setting's
// meaning (and which of its numbers are the game's) is written down, and the Gameplay panel's
// two health-bar rows through `applyHealthBarOptions` in render/worldOverlays.ts — the module
// that draws the bars they describe — its "Hotkeys:" row through `applyHotkeyOptions` in
// data/hotkeys.ts, which is where the three keyboard schemes are written down, and its two
// scroll sliders through `applyScrollOptions` in render/scrollOptions.ts.
//
// The table serves BOTH options screens: the glue one the main menu opens and the in-game one
// behind F10 → Options (ui/escOptions.ts), which is the same settings out of the game's own
// `UI\FrameDef\UI\EscMenuOptionsPanel.fdf`. A row whose two files name it differently carries
// an `escFrame`; a row only one of the two panels has simply never binds on the other.

/** The kind of control an option is bound to, which decides how its value is read/written. */
export type OptionKind = "bool" | "range" | "choice" | "text";

export interface OptionDef {
  key: string;
  /** The FDF frame name the control lives under (CheckBox / Slider / PopupMenu / EditBox). */
  frame: string;
  /** The same control's frame name on the IN-GAME panel, when `UI\FrameDef\UI\EscMenuOptionsPanel.fdf`
   *  spells it differently from the glue screen's `UI\FrameDef\Glue\OptionsMenu.fdf` (ui/escOptions.ts).
   *  Most rows need none — the two files name the same row the same way, which is how the two
   *  screens end up being one table. A row the in-game panel does not carry at all needs none
   *  either: its frame is simply not in that tree and binding it is a no-op. */
  escFrame?: string;
  kind: OptionKind;
  /** The Options panel it sits on — used to bind and to switch tabs. */
  panel: "gameplay" | "video" | "sound";
  /** Default value: boolean for bool, 0–100 for range (the slider's own range where the FDF gives
   *  it another — "Maximum Zoom:" is a distance), a choice value for choice, string for text. */
  def: boolean | number | string;
  /** `choice` options: the value/label pairs. Labels are GlobalStrings keys resolved by the
   *  screen (`LOW_MODELS`, `HIGH_PARTICLES`, `OFF`/`ON`, …). Empty for the dropdowns WC3 fills at
   *  runtime (resolution) — those stay empty and disabled, having nothing to
   *  offer us. */
  choices?: Array<{ value: string; label: string }>;
  /** False when the option is remembered but nothing in the engine reads it yet. Documented so
   *  a future feature knows the value is already there, and so the screen can dim it if wanted. */
  applied?: boolean;
}

// The three-rung dropdowns each have their OWN label keys — the FDF spells the MenuItems out
// per row (`LOW_MODELS`/`MEDIUM_MODELS`/`HIGH_MODELS`, `LOW_ANIM`…, and so on) and GlobalStrings
// gives every one of them the same three words. There is no generic `LOW`/`MEDIUM`/`HIGH` in
// GlobalStrings at all, so a shared table left every video dropdown showing its raw key.
const quality = (suffix: string) => [
  { value: "low", label: `LOW_${suffix}` },
  { value: "medium", label: `MEDIUM_${suffix}` },
  { value: "high", label: `HIGH_${suffix}` },
];
const ON_OFF = [
  { value: "off", label: "OFF" },
  { value: "on", label: "ON" },
];

/**
 * What the Resolution dropdown offers — the size of the buffer the game is DRAWN into.
 *
 * This is the one list WC3 built at runtime rather than writing into the FDF (the `MENU` frame
 * under `ResolutionMenu` is empty in the file), because it enumerated the display modes the
 * hardware would give it. A browser has no display modes: the page renders into a canvas and CSS
 * scales it into the window. So the analogue is the ladder of buffer sizes, and the frame it is
 * scaled into is unchanged — which is why every rung here is named EXACTLY 16:9. A stage of any
 * other aspect — a 4:3 or 16:10 screen, or a 21:9 one, which the stage fills (ui/stage.ts) —
 * draws the rung's HEIGHT at its own aspect (render/videoQuality.ts `renderSize`), so a rung
 * names what a 16:9 screen draws and how many lines every other one does. A 4:3 rung off the 2003 list would name a width that
 * only some screens draw.
 *
 * Ascending, as the game's own list was. Labels are plain text rather than GlobalStrings keys —
 * there are none for these, for the same reason the list was built at runtime.
 */
/**
 * What the "Healthbars:" pulldown offers (issue #141) — how the bar floating over every unit
 * is COLOURED. Not a WC3 row: the 2003 options screen has no such setting, so the frame comes
 * from `src/overrides/ui/OptionsMenu.fdf` and the labels from our GlobalStrings layer.
 *
 *  · `default` — WC3's own bar: one green slab that turns yellow past 60% lost and red past
 *    70%, the same for your units, an ally's and an enemy's.
 *  · `team` — the bar is the OWNER's colour and does not shift as it drains, so which player
 *    a body belongs to is readable at a glance from the bar alone (Reforged's "Team Colored
 *    Health Bars"). The colour follows the Ally Color Mode, because it is the same question
 *    the body itself is painted by — see render/worldOverlays.ts.
 */
/** What the "Renderer:" pulldown offers — the desktop shell's three launch switches
 *  (electron/main.mjs RENDERER). Order is the developer's: the default first, then the safe
 *  fallback, then the gamble. */
const RENDERERS = [
  { value: "webgl", label: "RENDERER_WEBGL" },
  { value: "software", label: "RENDERER_SOFTWARE" },
  { value: "experimental", label: "RENDERER_EXPERIMENTAL" },
];

/** What the "Graphics Card:" pulldown offers, by role (electron/graphicsCard.mjs). The screen adds
 *  the maker's name where the shell knows it (ui/fdfOptions.ts). */
const GRAPHICS_CARDS = [
  { value: "auto", label: "GRAPHICS_CARD_AUTO" },
  { value: "integrated", label: "GRAPHICS_CARD_INTEGRATED" },
  { value: "dedicated", label: "GRAPHICS_CARD_DEDICATED" },
];

/**
 * What the "Bars Visibility:" pulldown offers (issue #401) — WHICH units float a status bar.
 * It replaces the game's "Always show Health Bars" checkbox, whose two states are the first two
 * entries here, and adds a third the 2003 game never had:
 *
 *  · `off` — the checkbox unticked: only the body under the cursor carries a bar (ALT shows
 *    them all for as long as it is held, as the game's HEALTH_BARS_INFO says).
 *  · `always` — the checkbox ticked, and the default (ALT hides them all while held).
 *  · `damaged` — ours: a health bar only over a body that has LOST health, and a mana bar only
 *    over one that has SPENT mana, each on its own — a full-health caster at half mana floats
 *    its mana bar alone (in the place it holds beside a health bar, so nothing moves when one
 *    appears). A HERO missing either floats its whole panel; a body missing neither floats
 *    nothing. The cursor changes nothing here, and ALT HIDES every bar while held.
 *    See render/worldOverlays.ts.
 *
 * The first entry is the game's own word — OFF "Off", read rather than restated; "Always" and
 * "Damaged" are ours (bare words like the Healthbars row's, since the label says what they are).
 */
const BAR_VISIBILITIES = [
  { value: "off", label: "OFF" },
  { value: "always", label: "BARS_VISIBILITY_ALWAYS" },
  { value: "damaged", label: "BARS_VISIBILITY_DAMAGED" },
];

/**
 * What the Sound panel's "Unit Responses:" pulldown offers — how often your units ANSWER you.
 * It replaces the game's "Unit Responses" checkbox (UNIT_SOUNDS), whose two states are the first
 * two entries here, and adds a third the 2003 game never had:
 *
 *  · `off` — the checkbox unticked: the UNITSOUNDS volume group at zero, exactly as before.
 *  · `on` — the checkbox ticked, and the default: every click and order is answered.
 *  · `less` — ours, after Dota 2: a selection or move line starts a 12 s timer and an attack
 *    line a 12 s timer of its own, both GLOBAL, and a line of that kind waits them out. Buildings
 *    run on timers of their own, apart from the units'. A trained unit's "Ready", a warcry and a
 *    death cry are never paced (audio/responsePacing.ts).
 *
 * The first two entries are the game's own OFF and ON; the third is ours.
 */
const UNIT_RESPONSES = [
  { value: "off", label: "OFF" },
  { value: "on", label: "ON" },
  { value: "less", label: "UNIT_RESPONSES_LESS" },
];

const HEALTH_BAR_STYLES = [
  { value: "default", label: "DEFAULT_HEALTHBARS" },
  { value: "team", label: "TEAM_COLORED_HEALTHBARS" },
];

/**
 * What the "Hotkeys:" pulldown offers (issue #142) — which KEY presses a command button.
 * Another row of ours on a frame of ours, directly under the health-bar pair it closes the
 * panel with. What each mode means is in data/hotkeys.ts, which is what reads this value.
 */
const HOTKEY_MODES = [
  { value: "legacy", label: "HOTKEYS_LEGACY" },
  { value: "grid", label: "HOTKEYS_GRID" },
  { value: "custom", label: "HOTKEYS_CUSTOM" },
];

const RESOLUTIONS = [
  { value: "800x450", label: "800 x 450" },
  { value: "1024x576", label: "1024 x 576" },
  { value: "1280x720", label: "1280 x 720" },
  { value: "1600x900", label: "1600 x 900" },
  { value: "1920x1080", label: "1920 x 1080" },
  { value: "2560x1440", label: "2560 x 1440" },
];

// Ordered by panel, then by the FDF's own top-to-bottom order.
export const OPTION_DEFS: readonly OptionDef[] = [
  // --- Gameplay ---
  // The two scroll sliders and the switch between them, live through `applyScrollOptions`
  // (render/scrollOptions.ts) — which is also where the only invented number on this panel is
  // written down and justified: what a notch MEANS is engine-internal and in no game file, so
  // the middle of either slider is the speed OpenWar3 has always panned at.
  { key: "mouseScrollSpeed", frame: "MouseScrollSlider", kind: "range", panel: "gameplay", def: 50 },
  { key: "mouseScrollDisable", frame: "MouseScrollDisableCheckBox", escFrame: "MouseScrollDisable", kind: "bool", panel: "gameplay", def: false },
  { key: "keyScrollSpeed", frame: "KeyScrollSlider", kind: "range", panel: "gameplay", def: 50 },
  // Four rows the game had here are GONE (issue #142), and the panel is shorter for it. Three
  // of them — Enhanced Tooltips, the Subgroup order modifier key and Enable formation movement
  // toggle — are simply how OpenWar3 behaves: all three are what a player wants on, none of
  // them was ever a question this engine asked (they were remembered and unread, `applied:
  // false`), and a setting whose only honest value is ON is not a setting. The fourth, "Custom
  // Keyboard Shortcuts", is not retired so much as PROMOTED: a checkbox that turns
  // CustomKeys.txt on is one of three answers to "which keys?", which is the `hotkeys` row at
  // the bottom of this panel.
  //
  // Issue #142 also REORDERS what is left: the two rows that are about the match itself sit
  // above the three that are about the screen, so the health bars and the keyboard read as one
  // block at the bottom.
  // Live since issue #158: every match's replay is also kept under its own name in the replay
  // folder's `Autosaved\` — the game's own AUTOSAVE_REPLAY_INFO, "This option will automatically
  // save replays to the replay/autosaved folder." (`autosaveReplay()`, MapViewerScene.closeReplay).
  { key: "autosaveReplay", frame: "AutosaveReplayCheckBox", kind: "bool", panel: "gameplay", def: true },
  // Issue #124. The first gameplay option with a live backend: it is the DEFAULT value of the
  // Custom Game screen's "Computer+ (Improved AI)" switch (ui/fdfSkirmish.ts), so ticking it
  // here decides which AI a match starts with. Its frame is not the game's — no 2003 UI file
  // has a row for a second melee AI — it comes from `src/overrides/ui/OptionsMenu.fdf`, which
  // is also where the Game Port and Chat Support rows that used to sit under this one go.
  //
  // ON by default: Computer+ is the AI we want a new player to meet (and the only one that plays
  // Extreme Candy War at all — src/ai/plus/extreme-candy-war/). See `loadOptions` for the stored `false` an
  // older store carries without anybody having chosen it.
  { key: "computerPlusDefault", frame: "ComputerPlusDefaultCheckBox", kind: "bool", panel: "gameplay", def: true },
  // "Use special hero status bars" (PR #488): whether a HERO's floating bar is the framed panel
  // — its level in a dark square, health over mana in a gold frame, shown whole under "Only
  // damaged or missing mana" — or the plain bar every other unit wears, with the health and mana
  // tracks stacked flush. Ours, on a frame of ours under the Computer+ default (both panels: the
  // in-match one hangs it under "Show hotkeys on command buttons"). ON by default, so a player who
  // never touches it keeps the panel; live through `applyHealthBarOptions` (render/worldOverlays.ts).
  { key: "heroStatusBars", frame: "HeroStatusBarsCheckBox", kind: "bool", panel: "gameplay", def: true },
  // Issue #401: WHICH bodies float a status bar (see BAR_VISIBILITIES). It replaces the game's
  // "Always show Health Bars" checkbox (issue #141's `healthBars`, whose stored value
  // `loadOptions` carries over), on a frame of ours where the checkbox stood. "Always" by
  // default, and live: `applyHealthBarOptions` (render/worldOverlays.ts) is what reads it.
  { key: "barsVisibility", frame: "BarsVisibilityMenu", escFrame: "EscBarsVisibilityMenu", kind: "choice", panel: "gameplay", def: "always", choices: BAR_VISIBILITIES },
  // …and what those bars are COLOURED like (see HEALTH_BAR_STYLES). A row of ours, on a frame
  // of ours, directly under the row it qualifies.
  { key: "healthBarStyle", frame: "HealthBarStyleMenu", escFrame: "EscHealthBarStyleMenu", kind: "choice", panel: "gameplay", def: "default", choices: HEALTH_BAR_STYLES },
  // …and which KEY presses a command button (issue #142). Live, through `applyHotkeyOptions`
  // in data/hotkeys.ts, which is where the three rungs are written down.
  { key: "hotkeys", frame: "HotkeysMenu", escFrame: "EscHotkeysMenu", kind: "choice", panel: "gameplay", def: "legacy", choices: HOTKEY_MODES },
  // …and whether that key is PRINTED on the button, in the corner box the game already stamps a
  // quantity into (`.hud-count-badge`). Not a WC3 row — the 2003 card shows its key only inside
  // the tooltip — so it is ours, on a frame of ours, under the row whose answer it prints. ON by
  // default, and live through the same `applyHotkeyOptions`.
  { key: "showHotkeys", frame: "ShowHotkeysCheckBox", kind: "bool", panel: "gameplay", def: true },
  // …and the circle that shows how far an ability or an item REACHES, round whoever would use it,
  // while its button is hovered or its aim is armed (game/rangeIndicator.ts). Not a WC3 row either.
  // OFF by default: the original never draws a range. Live through `applyRangeIndicatorOptions`.
  { key: "rangeIndicators", frame: "RangeIndicatorsCheckBox", kind: "bool", panel: "gameplay", def: false },
  // The control groups along the console's top edge (ui/controlGroupBar.ts). Ours, and off: the
  // original shows nothing of a group until its key is pressed.
  { key: "controlGroupsHud", frame: "ControlGroupsHudCheckBox", kind: "bool", panel: "gameplay", def: false },
  // "Maximum Zoom:" — the far end of the mouse wheel, as a camera distance (render/zoomRange.ts,
  // docs/camera.md "Zoom"). Not a WC3 row: the real client has no player zoom to limit, so frame,
  // label, range and the whole idea are ours. The DEFAULT is the engine's own far end (2400), so a
  // player who never touches the row zooms exactly as before. A slider on the game's slider
  // template plus an edit box beside it for a typed value; the edit box is not a row of its own
  // here — it is the same value, kept in step by the screen (ui/fdfOptions.ts `bindMaxZoomRow`).
  // Live through `applyScrollOptions`; a match reads it as it opens and at every notch.
  { key: "maxZoom", frame: "MaxZoomSlider", kind: "range", panel: "gameplay", def: ZOOM_MAX_DEFAULT },
  // "HUD Sidepanels" and "HUD Scale" — Reforged's two rows (its strings `HUD_SIDEPANELS` and
  // `HUD_SCALE`; 1.30.4 has neither), on frames of ours. The first takes the panels either side of
  // the bottom console away and finishes the console off with an end of its own (ui/consoleCaps.ts);
  // the second is the bottom console's size, as a percentage of the game's. The strip along the
  // top is touched by neither. Both default to what the game draws, and both are live through
  // `applyHudOptions` (ui/hudLayout.ts).
  { key: "hudSidepanels", frame: "HudSidepanelsCheckBox", kind: "bool", panel: "gameplay", def: true },
  { key: "hudScale", frame: "HudScaleSlider", kind: "range", panel: "gameplay", def: HUD_SCALE_MAX },
  // "Voice Control": push-to-talk commands on the "." key (src/voice/). Not a WC3 row — nothing
  // in the 2003 game listens — so frame, label and behaviour are all ours. OFF by default: it
  // opens the microphone, and it needs a speech model the player has to fetch first (until it is
  // here the row is a download button instead — ui/voiceOptions.ts). Live through
  // `applyVoiceOptions`.
  { key: "voiceControl", frame: "VoiceControlCheckBox", kind: "bool", panel: "gameplay", def: false },

  // --- Video (applied through render/videoQuality.ts, which documents what each rung does) ---
  // Gamma opens at 46 — the developer's pick, read off a screenshot of this panel: the thumb a
  // little to the RIGHT of the FDF's own "1.0" notch (`GammaNotch`, 0.077 into the 0.260 slider,
  // i.e. ~30). On OUR curve (render/videoQuality.ts `applyGamma`, 50 = untouched) that is an
  // exponent of ~1.06. A store from before this default is moved onto it once (`gamma46` in
  // `loadOptions`).
  { key: "gamma", frame: "GammaSlider", kind: "range", panel: "video", def: 46 },
  // "Renderer:" — not a WC3 row (1.30.4 draws with Direct3D and either starts or does not), so it
  // is ours, on a frame of ours directly ABOVE "Resolution:" (src/overrides/ui/OptionsMenu.fdf).
  // It means something only in the DESKTOP app, where each rung is a Chromium launch switch the
  // shell keeps in its own settings.json (electron/main.mjs RENDERER, which says what each does):
  // ui/fdfOptions.ts reads the shell's saved rung over this one, hands a change to it on OK and
  // offers to relaunch, and greys the row in a browser tab, whose GPU is the browser's. Never in
  // `LOWEST_VIDEO`: a preset may not take a machine off its GPU.
  { key: "renderer", frame: "RendererMenu", kind: "choice", panel: "video", def: "webgl", choices: RENDERERS },
  // "Graphics Card:" under it, ours as well and the shell's in the same way: which of a laptop's
  // two cards draws the game. Greyed on a machine with one, and in a browser tab.
  { key: "graphicsCard", frame: "GraphicsCardMenu", kind: "choice", panel: "video", def: "auto", choices: GRAPHICS_CARDS },
  // The buffer the world is drawn into (see RESOLUTIONS). 1920x1080 is the default and is what
  // OpenWar3 has always rendered at, so a player who never opens this screen sees no change.
  { key: "resolution", frame: "ResolutionMenu", kind: "choice", panel: "video", def: "1920x1080", choices: RESOLUTIONS },
  // An MDX carries one mesh, so the lower rungs draw detail levels OF OUR OWN, simplified out of
  // that mesh as it loads (render/modelLod.ts) and picked by distance (videoQuality MODEL_LOD).
  { key: "modelDetail", frame: "ModelDetailMenu", kind: "choice", panel: "video", def: "high", choices: quality("MODELS") },
  { key: "animQuality", frame: "AnimQualityMenu", kind: "choice", panel: "video", def: "high", choices: quality("ANIM") },
  { key: "textureQuality", frame: "TextureQualityMenu", kind: "choice", panel: "video", def: "high", choices: quality("TEXTURES") },
  { key: "particles", frame: "ParticlesMenu", escFrame: "EscOptionsParticlesMenu", kind: "choice", panel: "video", def: "high", choices: quality("PARTICLES") },
  { key: "lights", frame: "LightsMenu", escFrame: "EscOptionsLightsMenu", kind: "choice", panel: "video", def: "high", choices: quality("LIGHTS") },
  // "Unit Shadows:" (COLON_SHADOWS) — the model shadow decals, not the baked terrain layer.
  { key: "shadows", frame: "ShadowsMenu", escFrame: "EscOptionsShadowsMenu", kind: "choice", panel: "video", def: "on", choices: ON_OFF },
  // Occlusion fades the trees and props that stand between the camera and a unit, to
  // UI\MiscData.txt [Occlusion]'s half alpha (render/occlusion.ts) — the same thing
  // `EnableOcclusion` turns off for a cinematic (jass/natives/cinematic.ts).
  { key: "occlusion", frame: "OcclusionMenu", escFrame: "EscOptionsOcclusionMenu", kind: "choice", panel: "video", def: "on", choices: ON_OFF },
  // …and no Spell Detail row: the shipped 1.30.4 OptionsMenu.fdf has the whole `SpellFilterMenu`
  // block commented out, so the panel it is bound to has never had one.
  // "Vertical Sync" — not a WC3 row (1.30.4's panel has no frame-rate or vsync control), so it is
  // ours, on a frame of ours at the bottom of the panel. It means something only in the DESKTOP
  // app, where it is a Chromium launch switch the shell keeps in its own settings file
  // (electron/main.mjs); ui/fdfOptions.ts reads the shell's saved choice over this one, hands a
  // change to it on OK and offers to relaunch the game to apply it, and greys the box out in a
  // browser tab, whose vsync is the browser's.
  // ON by default: tear-free is what a new player should meet, and vsync off is an opt-in.
  { key: "vsync", frame: "VsyncCheckBox", kind: "bool", panel: "video", def: true },
  // "4:3 Menus" — the glue screens in a 4:3 box with black bars at the sides, the way 1.30.4
  // draws them on a wide screen. Ours (no 1.30.4 row does this), on a frame of ours sharing the
  // Vertical Sync row. OFF by default, so nobody's menus change shape under them; live through
  // `applyVideoOptions` → `setFixedMenuAspect` (ui/widescreen.ts), which re-lays the screen the
  // player is looking at, so ticking it previews itself like Gamma does.
  { key: "menus43", frame: "Menus43CheckBox", kind: "bool", panel: "video", def: false },
  // "Antialiasing" — multisampling on the match's world canvas. Ours: 1.30.4's panel has no such
  // row (its antialiasing was whatever the graphics driver forced), and WebGL turns it ON unless
  // a page asks otherwise, which is what OpenWar3 always drew with — so ON by default and nobody's
  // picture changes. It is a WebGL CONTEXT attribute, fixed when the context is made, so it takes
  // effect from the next match (every match gets a fresh canvas — main.ts `freshMapCanvas`), and
  // the menus' own 3D backdrop is not under it. Off in `LOWEST_VIDEO`: on Intel HD Graphics the
  // multisampled buffer is a large share of what a frame costs. A frame of ours on the
  // "Vertical Sync" row, after "4:3 Menus".
  { key: "antialias", frame: "AntialiasCheckBox", kind: "bool", panel: "video", def: true },

  // --- Sound (all live-applied through applyAudioOptions) ---
  { key: "soundEnabled", frame: "SoundCheckBox", kind: "bool", panel: "sound", def: true },
  { key: "soundVolume", frame: "SoundVolumeSlider", kind: "range", panel: "sound", def: 50 },
  { key: "musicEnabled", frame: "MusicCheckBox", kind: "bool", panel: "sound", def: true },
  { key: "musicVolume", frame: "MusicVolumeSlider", kind: "range", panel: "sound", def: 50 },
  { key: "ambientSounds", frame: "AmbientCheckBox", kind: "bool", panel: "sound", def: true },
  { key: "movementSounds", frame: "MovementCheckBox", kind: "bool", panel: "sound", def: true },
  // Read by the campaign MOVIES (ui/moviePlayer.ts: their `Movies\Captions\*.srt`); a match's
  // cinematic panel always shows its words, which is what ForceCinematicSubtitles asks anyway.
  { key: "subtitles", frame: "SubtitlesCheckBox", kind: "bool", panel: "sound", def: true },
  { key: "environmentalEffects", frame: "EnviroCheckBox", kind: "bool", panel: "sound", def: true, applied: false },
  { key: "positionalAudio", frame: "PositionalCheckBox", kind: "bool", panel: "sound", def: true, applied: false },
  // How often your units answer you (see UNIT_RESPONSES). It replaces the game's "Unit
  // Responses" checkbox (`unitSounds`, whose stored value `loadOptions` carries over), on a frame
  // of ours under "3D Positional Audio". "On" by default, and live through `applyAudioOptions`.
  { key: "unitResponses", frame: "UnitResponsesMenu", escFrame: "EscUnitResponsesMenu", kind: "choice", panel: "sound", def: "on", choices: UNIT_RESPONSES },
];

export type OptionValue = boolean | number | string;
export type Options = Record<string, OptionValue>;

/** Where the Android app's defaults differ from the table's (docs/android.md). OURS, the
 *  developer's: a phone has no keyboard, so a command button's key printed in its corner is
 *  only clutter on a button a finger presses; and a phone's GPU is a mobile one, whose
 *  multisampled world buffer is a cost a ~426-line stage at phone density has little to show
 *  for. A stored value still wins, as everywhere. */
const ANDROID_DEFAULTS: Options = { showHotkeys: false, antialias: false };

/** The store marker each Android default arrived with (see `loadOptions`): a store without a
 *  row's marker was written before that row had an Android default of its own, so its value is
 *  the desktop's, written by OK, and is dropped once. One marker per arrival, so a row that came
 *  later does not wipe a choice made since on a row that came earlier. */
const ANDROID_MARKS: Record<string, string> = { showHotkeys: "androidDefaults", antialias: "androidAntialiasOff" };

/** Running in the Android app? Asked of the bridge (platform/android.ts installs it at import,
 *  before anything loads options) rather than of Capacitor, which a headless test has not got. */
const onAndroid = (): boolean =>
  (globalThis as { ow3native?: { platform?: string } }).ow3native?.platform === "android";

/** Every option at its default — the base a stored set is merged over, so a value added to the
 *  table later still has a sane default for a player whose localStorage predates it. */
export function defaultOptions(): Options {
  const o: Options = {};
  for (const d of OPTION_DEFS) o[d.key] = d.def;
  if (onAndroid()) Object.assign(o, ANDROID_DEFAULTS);
  return o;
}

const STORAGE_KEY = "openwar3.options";

/** The committed options, from localStorage merged over the defaults. Reads are best-effort:
 *  a disabled/quota-full/corrupt store just yields the defaults. */
export function loadOptions(): Options {
  const base = defaultOptions();
  const ls = typeof localStorage !== "undefined" ? localStorage : null;
  // Every way out of this function goes through `lowPerfFlag` — the launch flag has to reach a
  // player whose store is EMPTY or unreadable just as much as one whose store is fine, and those
  // are the two early returns below. (Missed once: a fresh profile has no stored options, so
  // `?lowperf` did nothing at all on the machine most likely to pass it.)
  if (!ls) return lowPerfFlag(base);
  try {
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return lowPerfFlag(base);
    const saved = JSON.parse(raw) as Partial<Options>;
    // A store written before issue #141 carries a `healthBars` NOBODY CHOSE. The checkbox was
    // remembered but unapplied (`applied: false`) and defaulted to the game's own `false`, so
    // pressing OK on this screen once was enough to write a `false` into the store — while the
    // bars went on being drawn regardless, because nothing read it. Honouring that value now
    // would turn the bars off for exactly the players who never touched the row. Such a store
    // is precisely the one with no `healthBarStyle` in it (the sibling row that arrived with
    // the backend), so there the stale value is dropped and the new default stands.
    if (saved.healthBarStyle === undefined) delete saved.healthBars;
    // Issue #401 turned that checkbox into the "Bars Visibility:" pulldown. A store from before
    // it says `healthBars` and no `barsVisibility`: a ticked box is "always" (the default, so
    // nothing to write) and an unticked one — a choice, now that the stale ones are gone — is
    // "off". The old key is dropped either way; nothing reads it any more.
    if (saved.barsVisibility === undefined && saved.healthBars === false) saved.barsVisibility = "off";
    delete saved.healthBars;
    // The same trap, one row down. "Use Computer+ as default AI" opened UNTICKED until it became
    // the default, and the OK button writes every row — so a stored `false` is what every store
    // from before then says whether or not its player ever looked at the row. Such a store is the
    // one without `computerPlusOn` (the marker this row's new default arrived with, written by
    // `saveOptions`), so there the stale value is dropped and the new default stands. A stored
    // `true` was a choice either way and is kept.
    // The Sound panel's "Unit Responses" checkbox became the "Unit Responses:" pulldown the same
    // way. Its stored `false` was always a choice (the box defaulted ticked and was applied), so
    // it becomes "off"; the old key is dropped.
    if (saved.unitResponses === undefined && saved.unitSounds === false) saved.unitResponses = "off";
    delete saved.unitSounds;
    if (saved.computerPlusOn === undefined && saved.computerPlusDefault === false) delete saved.computerPlusDefault;
    // Gamma's default moved off the middle (46, see OPTION_DEFS), and the developer asked for it
    // to be FORCED: OK writes every row, so a stored 50 is what nearly every store says whether or
    // not its player touched the slider. A store without `gamma46` (the marker the new default
    // arrived with, written by `saveOptions`) has its gamma dropped once, so the new default
    // stands; from then on the slider is the player's again.
    if (saved.gamma46 === undefined) delete saved.gamma;
    // Occlusion is the same story a third time, and the developer asked for it to be FORCED on as
    // well: the row had no backend until it began fading the trees (render/occlusion.ts), so a
    // stored "off" was written by OK, by the weak-GPU prompt or by the old Low Performance Mode
    // (all of which listed it while it cost nothing) — never by a player who could see what it
    // did. A store without `occlusionOn` (the marker written by `saveOptions` since) has it
    // dropped once, so the default "on" stands; from then on the row is the player's again.
    if (saved.occlusionOn === undefined) delete saved.occlusion;
    // The Android defaults (ANDROID_DEFAULTS) are the same story on a phone: OK writes every row,
    // so the first APKs, built before those defaults, stored the DESKTOP's answer for rows the
    // player never looked at. A store without a row's marker (ANDROID_MARKS, written by
    // `saveOptions` on Android since that row's default arrived) has that row dropped once; from
    // then on it is the player's again.
    if (onAndroid()) for (const [k, mark] of Object.entries(ANDROID_MARKS)) if (saved[mark] === undefined) delete saved[k];
    for (const d of OPTION_DEFS) {
      const v = saved[d.key];
      // Only accept a stored value of the shape this option expects — a hand-edited or
      // stale store can't push a string into a boolean and corrupt the screen.
      if (v !== undefined && typeof v === typeof d.def) base[d.key] = v;
    }
    // "Low Performance Mode" was a checkbox that FORCED the rows below it at apply time and left
    // the stored ones alone. It is gone (every thing it did is a row of its own now — see
    // LOWEST_VIDEO), so a player who had it ticked gets what it was drawing: the rows written
    // down at their lowest, once, and the dead key dropped. Resolution stays theirs, as the
    // mode always left it.
    if ((saved as { lowPerf?: unknown }).lowPerf === true) {
      Object.assign(base, LOWEST_VIDEO);
      saveOptions(base);
    }
  } catch {
    /* unreadable store — the defaults stand */
  }
  return lowPerfFlag(base);
}

/**
 * Every Video row that costs something, at its cheapest — what the weak-graphics prompt
 * (ui/weakGpu.ts), the `?lowperf` launch flag and a store from the old "Low Performance Mode"
 * all write. Not a mode: these are ordinary values in the store, each row shows its own and
 * each can be raised again one at a time.
 *
 * Four rows are deliberately NOT here. **Resolution** is the one rung that changes how many
 * pixels are drawn, so it is lowered separately and only where the caller says so
 * (`withLowestVideo`); **Gamma** is the brightness of the picture, not a cheaper drawing of it;
 * and **Vertical Sync**, **4:3 Menus** and **Occlusion** cost nothing worth trading (the occluder
 * test measured ~0.04 ms at 20 Hz with 30 units on screen — and the developer wants it ON for
 * everyone).
 */
export const LOWEST_VIDEO: Readonly<Options> = {
  modelDetail: "low",
  animQuality: "low", // 30 Hz poses, 15 Hz away from the camera, a widget scan every 4th frame (render/videoQuality.ts)
  textureQuality: "low",
  particles: "low",
  lights: "low",
  shadows: "off",
  antialias: false,
};

/** The resolution `withLowestVideo` lowers to — 2.25× fewer pixels than the default 1080p. */
export const LOW_RESOLUTION = "1280x720";

/** `o` with every row of `LOWEST_VIDEO`, and its Resolution LOWERED to `LOW_RESOLUTION` —
 *  never raised: a player who already picked a smaller rung keeps theirs. A new object. */
export function withLowestVideo(o: Options): Options {
  const next: Options = { ...o, ...LOWEST_VIDEO };
  const height = (v: unknown): number => Number(/x(\d+)$/.exec(String(v))?.[1] ?? 1080);
  if (height(next.resolution) > height(LOW_RESOLUTION)) next.resolution = LOW_RESOLUTION;
  return next;
}

/**
 * The `?lowperf` LAUNCH FLAG (issue #161: "selectable in options and via launch flag"). It used to
 * tick Low Performance Mode; it now starts the session on `withLowestVideo` — the same thing the
 * weak-graphics prompt's Yes writes — over whatever is stored.
 *
 * Applied here rather than at boot so that every reader agrees: the applier main.ts calls before
 * the first texture is uploaded, the glue Options screen, and the F10 panel all go through
 * `loadOptions`. The rows then SHOW those values, which is true, and pressing OK persists them
 * like any other choice.
 *
 * Not DEV-gated, unlike `?dev` — this one is for the machine that needs it. `location` is guarded
 * because this module is required from Node by `tools/tests/sim-options-test.cjs`.
 */
declare const __OW3_PERF_LOWPERF__: boolean | undefined;

function lowPerfFlag(o: Options): Options {
  if (typeof __OW3_PERF_LOWPERF__ !== "undefined" && __OW3_PERF_LOWPERF__) return withLowestVideo(o);
  try {
    if (typeof location !== "undefined" && new URLSearchParams(location.search).has("lowperf")) return withLowestVideo(o);
  } catch {
    /* no URL to read — the stored value stands */
  }
  return o;
}

/** Commit the options to localStorage (the OK button). Best-effort: a full/disabled store
 *  simply doesn't persist, and the in-memory values still take effect for the session. */
export function saveOptions(opts: Options): void {
  const ls = typeof localStorage !== "undefined" ? localStorage : null;
  if (!ls) return;
  try {
    // `computerPlusOn` marks a store written since Computer+ became the default, `gamma46` one
    // written since Gamma's did, `occlusionOn` one written since Occlusion got a backend — see
    // `loadOptions`; on Android, ANDROID_MARKS' one per row that has an Android default of its own.
    const android = onAndroid() ? Object.fromEntries(Object.values(ANDROID_MARKS).map((m) => [m, true])) : {};
    const marks = { computerPlusOn: true, gamma46: true, occlusionOn: true, ...android };
    ls.setItem(STORAGE_KEY, JSON.stringify({ ...opts, ...marks }));
  } catch {
    /* quota exceeded / storage disabled — settings are best-effort */
  }
}

const num = (v: OptionValue, fallback: number): number => (typeof v === "number" ? v : fallback);
const bool = (v: OptionValue): boolean => v === true;

/**
 * Push the Sound-panel options onto a live SoundBoard. This is the one panel with a real
 * backend, so it is the one that actually does something the moment you touch it.
 *
 * Music and SFX are kept independent, the way the two sliders imply: the music track has its
 * own gain (`setMusicVolume`), and the effect groups are scaled by `VolumeGroupSetVolume` —
 * so the "Sound Effects Volume" slider never touches the music, and vice-versa. Each SFX group's
 * final scale is the PRODUCT of the master sound switch, the effects slider, and any per-category
 * row that also governs it (Unit Responses → UNITSOUNDS, Ambient Sounds → AMBIENTSOUNDS):
 *
 *     UNITSOUNDS = soundOn · soundVol · (unitResponses ≠ off)   (a unit's voice / death cry)
 *     COMBAT / SPELLS / UI = soundOn · soundVol         (clangs, spells, the menu click itself)
 *     AMBIENT = soundOn · soundVol · ambientSounds      (dawn cries, the menu wind bed)
 *     UNITMOVEMENT = soundOn · soundVol · movementSounds (footsteps — no pool yet, set for when there is)
 *     MUSIC = musicOn · musicVol
 *     SCRIPT SOUNDS (campaign dialogue, every CreateSound) = soundOn · soundVol
 *
 * These are the PLAYER's volumes and go to `setUserVolumes`, never to the script's own
 * `setVolumeGroup`/`setMusicVolume`: a cinematic's VolumeGroupReset would otherwise hand the
 * player full volume back. Each slider goes through `sliderGain`'s taper first.
 *
 * Turning "Sound" off zeroes every effect group (including the UI click — WC3 does the same).
 */
/** Should a new Custom Game open with Computer+ switched on? Options → Gameplay → "Use
 *  Computer+ as default AI", read straight from the committed store because the Custom Game
 *  screen is mounted long after the Options screen has been closed. */
export function computerPlusDefault(): boolean {
  return plusAllowed() && loadOptions().computerPlusDefault === true;
}

/** The decibels the volume sliders span, top to bottom (ours — no file states the game's
 *  taper). Loudness is heard on a LOG scale, so a slider that scaled the amplitude in a
 *  straight line put almost all of its audible range in its bottom third: 30% was nearly as
 *  loud as 100% and 10% nearly silent. An audio taper instead lowers the level by the same
 *  number of dB per notch: 36 dB over the travel puts the 50% default at −18 dB (×0.13),
 *  75% at −9 dB and 25% at −27 dB, each step sounding about as big as the last. */
const SLIDER_DB_RANGE = 36;
/** Below this the taper fades linearly to true silence, so 1% is a whisper and 0% is off
 *  rather than the bottom of the dB range. */
const SLIDER_FADE_BELOW = 0.1;

/** A volume slider's 0–100 position → a gain (0–1) on an audio taper. */
export function sliderGain(percent: number): number {
  const x = Math.max(0, Math.min(1, percent / 100));
  if (x <= 0) return 0;
  const g = Math.pow(10, (-SLIDER_DB_RANGE * (1 - x)) / 20);
  return x < SLIDER_FADE_BELOW ? g * (x / SLIDER_FADE_BELOW) : g;
}

export function applyAudioOptions(sounds: SoundBoard, opts: Options): void {
  const soundOn = bool(opts.soundEnabled);
  const sfx = soundOn ? sliderGain(num(opts.soundVolume, 50)) : 0;
  const music = bool(opts.musicEnabled) ? sliderGain(num(opts.musicVolume, 50)) : 0;

  sounds.setUserVolumes(
    {
      [SOUND_GROUP.UNITSOUNDS]: sfx * (opts.unitResponses === "off" ? 0 : 1),
      [SOUND_GROUP.COMBAT]: sfx,
      [SOUND_GROUP.SPELLS]: sfx,
      [SOUND_GROUP.UI]: sfx,
      [SOUND_GROUP.AMBIENT]: sfx * (bool(opts.ambientSounds) ? 1 : 0),
      [SOUND_GROUP.UNITMOVEMENT]: sfx * (bool(opts.movementSounds) ? 1 : 0),
      [SOUND_GROUP.FIRE]: sfx,
    },
    music,
    sfx,
  );
  // "Less frequent" is not a volume: it spaces the lines out (audio/responsePacing.ts).
  sounds.responsePacing.setEnabled(opts.unitResponses === "less");
}

/** Options → Gameplay → "Automatically Save Replays" (issue #158): keep every match's replay,
 *  not just the last one. */
export function autosaveReplay(): boolean {
  return loadOptions().autosaveReplay !== false;
}

/**
 * The player's options, as a REPLAY WINDOW is handed them (issue #158, src/replayBoot.ts,
 * electron/replayPreload.cjs): another version's page, in a throwaway session, told how THIS
 * player has the game set — the video rungs, the volumes, the hotkey scheme — by the storage keys
 * it would have read them from itself. A key that version does not know it ignores; one it has
 * that we do not, it defaults. Voice Control is handed over OFF: a replay bundle is built without
 * the recogniser (tools/replay-bundle.mjs), and a watcher has nothing to say to it.
 */
export function replayWindowOptions(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    out[STORAGE_KEY] = JSON.stringify({ ...loadOptions(), voiceControl: false });
    const edition = localStorage.getItem("openwar3.edition");
    if (edition) out["openwar3.edition"] = edition;
  } catch {
    /* no storage: the window runs on that version's defaults */
  }
  return out;
}
