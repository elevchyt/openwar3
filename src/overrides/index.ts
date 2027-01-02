import type { FdfFrame } from "../ui/fdf/parser";
import type { FdfLibrary } from "../ui/fdf/library";
import { widescreen } from "../ui/widescreen";
import advancedOptionsFdf from "./ui/AdvancedOptionsPane.fdf?raw";
import advancedOptionsDisplayFdf from "./ui/AdvancedOptionsDisplay.fdf?raw";
import globalStringsFdf from "./ui/GlobalStrings.fdf?raw";
import gameChatroomFdf from "./ui/GameChatroom.fdf?raw";
import joinAddressDialogFdf from "./ui/JoinAddressDialog.fdf?raw";
import mapSitesDialogFdf from "./ui/MapSitesDialog.fdf?raw";
import replayBrowserDialogFdf from "./ui/ReplayBrowserDialog.fdf?raw";
import hotkeyEditorFdf from "./ui/HotkeyEditor.fdf?raw";
import changelogFdf from "./ui/Changelog.fdf?raw";
import loadingFdf from "./ui/Loading.fdf?raw";
import localMultiplayerCreateFdf from "./ui/LocalMultiplayerCreate.fdf?raw";
import localMultiplayerJoinFdf from "./ui/LocalMultiplayerJoin.fdf?raw";
import modsPanelFdf from "./ui/ModsPanel.fdf?raw";
import optionsMenuFdf from "./ui/OptionsMenu.fdf?raw";
import chatDialogFdf from "./ui/ChatDialog.fdf?raw";
import escMenuOptionsPanelFdf from "./ui/EscMenuOptionsPanel.fdf?raw";
import escMenuTemplatesFdf from "./ui/EscMenuTemplates.fdf?raw";
import viewReplayScreenFdf from "./ui/ViewReplayScreen.fdf?raw";

// OpenWar3's own layer on top of the game's UI files (issue #124). Read `README.md` first.
//
// The rule this exists to keep: **`UI\FrameDef\` is the player's install and we never write to
// it.** A control OpenWar3 needs that the 2003 UI has no frame for is declared HERE, in a small
// file in the game's own FrameDef language, and laid over the screen at mount time. Nothing in
// this repository is a copy of a Blizzard file, and no Blizzard file is edited.
//
// A layer is two things, because an FDF screen is built in two stages:
//   · `layer` runs ONCE, at mount, and puts the override's frames and strings into the screen's
//     `FdfLibrary` — where they win over the install's if a name collides;
//   · `applyOverride` runs on EVERY build (a screen rebuilds its whole tree on resize) and
//     edits the resolved tree: it drops the frames the override retires and adopts the ones it
//     adds into a named container.
// Both are wired into `mountFdfScreen`'s `overrides` option, so a screen opts in with one line.

export interface FdfOverride {
  /** A stable id — the library layers each override at most once. */
  readonly id: string;
  /** The override's own FDF source: new frames, new strings. */
  readonly source: string;
  /** Frames this override RETIRES, with everything under them. FDF is a declaration language
   *  and has no syntax for deleting, so the list lives here rather than in the file — the file
   *  says why each one goes. */
  readonly remove?: readonly string[];
  /** New frames to hang inside an existing container, IN ORDER — a row's label anchors to its
   *  checkbox, so the checkbox has to be adopted first. */
  readonly add?: ReadonlyArray<{ frame: string; into: string }>;
  /**
   * SetPoint targets to REDIRECT, before anything is removed.
   *
   * A retired row is rarely the last one on a panel, and an FDF panel is a CHAIN: every row
   * anchors to the row above it by name. Drop the Observers row and `MapVisibilityLabel` is
   * left anchored to a frame that no longer exists — which the layout solver reads as
   * "anchored to my parent" and lands at the top of the pane, taking every row below it along.
   *
   * So a replacement row hands its anchors on: each entry rewrites every `SetPoint …, "from",
   * …` in the tree to name `to` instead, and `dx`/`dy` are ADDED to that point's own offsets
   * for what the swap changed about the anchor's box (a dropdown's right edge does not sit
   * where a checkbox's does).
   *
   * `only` narrows that to the named frames. A retired row is anchored to by exactly the row
   * under it, so the sweeping rewrite is right for it; a row SPLICED INTO the chain is not —
   * its anchor frame stays put and keeps its own label hanging off it, and only the row it
   * pushed down is to follow the new one.
   *
   * `widescreen` says `dx` is a correction tuned against the 16:9 chrome, so it is blended back
   * to nothing on a 4:3 screen, whose chrome is drawn at the aspect the file was written for
   * (ui/widescreen.ts, issue #151).
   */
  readonly repoint?: ReadonlyArray<{ from: string; to: string; dx?: number; dy?: number; only?: readonly string[]; widescreen?: boolean }>;
  /**
   * Change the size of a frame the INSTALL declares — the one thing a name collision cannot do.
   *
   * `layer` wins a collision for frames the library RESOLVES BY NAME, which is how a template
   * or a root is replaced. A frame declared inline inside its parent is not looked up at all:
   * the tree already carries it, so a same-named declaration of ours is simply never consulted.
   * Discovered by restating `GameListContainer` twice and measuring no change either time.
   *
   * So a screen that has to give one of its own frames some room says so here, and the edit is
   * made on the resolved tree like `repoint`'s. Sizes only: an anchor is `repoint`'s business,
   * and a frame that needs to MOVE is usually a frame that should be re-anchored instead.
   */
  readonly resize?: ReadonlyArray<{ frame: string; width?: number; height?: number }>;
  /**
   * Give a frame the INSTALL declares a box of our own: its `SetPoint`s, `SetAllPoints`, `Width`
   * and `Height` are replaced by those of `like`, a frame in the override's own FDF that exists
   * only to carry them. For a frame that had no box to re-anchor — the Options screen's panels
   * are bare FRAMEs filling the screen, their rows anchored to `OptionsMenu` — so `repoint`,
   * which redirects an anchor that is THERE, has nothing to work on. The numbers stay in FDF,
   * beside the reason for them.
   *
   * `at43` names a second such frame carrying the WIDTH the box has on a 4:3 screen, for a box
   * that sits inside chrome drawn wider on a wide one: `like`'s Width is then the 16:9 value and
   * the two are blended at the screen's aspect (ui/widescreen.ts).
   */
  readonly place?: ReadonlyArray<{ frame: string; like: string; at43?: string }>;
}

/**
 * The menus' message box (`UI\FrameDef\Glue\DialogWar3.fdf`, ui/glueDialog.ts): the message,
 * CENTRED in the box.
 *
 * The file puts `DialogText` (0.24 wide) 0.08125 in from the left of a 0.35 box, because it
 * leaves room for `DialogIcon` — a 0.05 square hung off the text's LEFT edge — which leaves
 * 0.029 on the right. We hide that icon in every dialog (it draws a blank plate with nothing in
 * it), and with it gone the message sat visibly right of centre: 0.081 of margin on one side and
 * 0.029 on the other. Centred is (0.35 − 0.24) / 2 = 0.055 in, so the anchor moves 0.02625 left.
 * A pure offset off the same corner (`from` = `to`), like the LAN list's; no frames of our own.
 */
export const GLUE_DIALOG_OVERRIDE: FdfOverride = {
  id: "ow3-glue-dialog",
  source: "",
  repoint: [{ from: "DialogWar3", to: "DialogWar3", dx: -0.02625, only: ["DialogText"] }],
};

/** Strings the game has no key for. Layered by both screens below — a screen's own override
 *  carries frames, and the labels those frames name live in one place. */
export const OW3_STRINGS: FdfOverride = { id: "ow3-strings", source: globalStringsFdf };

/** The loading screen's "Created by: <author>" line. Only the frame: ui/loadingScreen.ts adopts it
 *  itself, because whether there is one, and what it hangs under, is the map's. */
export const LOADING_OVERRIDE: FdfOverride = { id: "ow3-loading", source: loadingFdf };

/**
 * Options → Gameplay: out with the Game Port and the Chat Support gateway, in with the
 * Computer+ default (issue #124), the "Bars Visibility:" (issue #401) and "Healthbars:" (issue
 * #141) pulldowns and the "Hotkeys:"
 * one (issue #142) — which also retires four of the game's own checkbox rows and re-orders
 * what is left — and, on the Video panel, the "Vertical Sync", "4:3 Menus" and "Antialiasing"
 * checkboxes. See `ui/OptionsMenu.fdf` for the panel this adds up to, and
 * src/data/options.ts for why each retired row goes.
 */
/** The Video panel's pulldown rows under "Resolution:", top to bottom — the game's own frames
 *  (`<name>Label` / `<name>Backdrop`), which the Renderer row's `repoint`s close up. */
const VIDEO_PULLDOWNS = ["ModelDetail", "AnimQuality", "TextureQuality", "Particles", "Lights", "Shadows", "Occlusion"];

export const OPTIONS_MENU_OVERRIDE: FdfOverride = {
  id: "ow3-options-menu",
  source: optionsMenuFdf,
  remove: [
    // Two settings this engine has no meaning for (issue #124), label and control each.
    "GamePortLabel", "GamePortEditBox", "ChatSupportLabel", "ChatSupportBackdrop",
    // …and four whose only honest value is ON, or which the "Hotkeys:" pulldown now answers
    // (issue #142). Each is a checkbox with its label hanging off it, so both go.
    "TooltipsCheckBox", "TooltipsLabel",
    "SubgroupCheckBox", "SubgroupLabel",
    "FormationToggleCheckBox", "FormationToggleLabel",
    "CustomKeysCheckBox", "CustomKeysLabel",
    // …and "Always show Health Bars", which the "Bars Visibility:" pulldown replaces (issue
    // #401) — its two states are two of that row's three.
    "HealthBarsCheckBox", "HealthBarsLabel",
    // Options → Sound: "Sound Provider:" and its pulldown. It picked the DirectSound/Miles/EAX
    // device the 2003 engine mixed through; a browser has exactly one (Web Audio), so the row
    // could only ever stand empty and greyed. See `ui/OptionsMenu.fdf`.
    "ProviderLabel", "ProviderBackdrop",
    // …and the "Unit Responses" checkbox beside "Ambient Sounds", which the "Unit Responses:"
    // pulldown under "3D Positional Audio" replaces — its two states are two of that row's three.
    "UnitCheckBox", "UnitLabel",
    // Options → Video: "Spell Detail:" and its pulldown. 1.30.4's file (and every build from
    // 1.28.5 on) has the whole block commented out, but an OLDER install's is live — 1.21a's and
    // 1.27b's both anchor it under "Occlusion:", exactly where our Vertical Sync / 4:3 Menus /
    // Antialiasing row sits, so it drew underneath that row (a player's report). The game we
    // match has no such control (docs/video-options.md); a name the tree lacks is a no-op here.
    "SpellFilterLabel", "SpellFilterBackdrop",
    // …and 1.28.5's "Fixed Aspect Ratio" row between "Resolution:" and "Model Detail:", which
    // 1.29.2 and 1.30.4 comment out in turn — the stage takes the window's aspect (ui/stage.ts).
    "FixedAspectRatioCheckboxLabel", "FixedAspectRatioCheckBox",
  ],
  // The panel is a CHAIN, and issue #142 cuts four links out of the middle of it and swaps the
  // order of two more. Both moved rows are the game's own frames, so they move by re-anchoring
  // rather than by being restated in our FDF; both are narrowed with `only`, because the frame
  // each of them is being pointed AT is still standing and still has its own label hanging off
  // it (the sweeping rewrite is for a row that is going away, not for one being spliced past).
  repoint: [
    // "Automatically Save Replays" takes the retired Enhanced Tooltips row's place at the top of
    // the block, directly under the Keyboard Scroll slider's label. -0.005 (the gap it carried
    // under Always show Health Bars) + -0.025 = the -0.03 that row used under `KeyScrollLabel`,
    // which is wider than a checkbox-to-checkbox gap because it clears the slider. (A repoint
    // runs before a removal, so this still finds the retired box's anchor to rewrite.) The
    // "Bars Visibility:" row that replaced "Always show Health Bars" hangs off the Computer+
    // box in our own FDF.
    { from: "HealthBarsCheckBox", to: "KeyScrollLabel", dy: -0.025, only: ["AutosaveReplayCheckBox"] },
    // The SOUND panel's: "Environmental Effects" hung off the retired "Sound Provider:" label,
    // so it takes that label's own anchor — the Subtitles box — and closes up to the -0.005
    // every other checkbox on the panel sits under the one above it (-0.03 + 0.025): with the
    // pulldown gone there is no second group for a wider gap to set apart. "3D Positional
    // Audio" follows it, as it always did.
    { from: "ProviderLabel", to: "SubtitlesCheckBox", dy: 0.025, only: ["EnviroCheckBox"] },
    // The VIDEO panel's: "Renderer:" is spliced in above "Resolution:" (see ui/OptionsMenu.fdf
    // for where the height comes from). Resolution follows it at the tighter pulldown pitch
    // (-0.04 under Gamma + 0.01625 = -0.02375), Model Detail is PLACED at that same pitch under
    // it (`place`, below — the slack each build leaves there differs), and every step under it
    // is 0.0025 tighter — label and box alike, so each row's box stays on its label.
    // "Graphics Card:" stands between the two since (the panel scrolls for it, `place` below).
    { from: "GammaLabel", to: "GraphicsCardLabel", dy: 0.01625, only: ["ResolutionLabel"] },
    ...VIDEO_PULLDOWNS.slice(1).flatMap((row, i) => {
      const above = VIDEO_PULLDOWNS[i];
      return [
        { from: `${above}Label`, to: `${above}Label`, dy: 0.0025, only: [`${row}Label`] },
        { from: `${above}Backdrop`, to: `${above}Backdrop`, dy: 0.0025, only: [`${row}Backdrop`] },
      ];
    }),
  ],
  // The Gameplay panel gets a box of its own, so the scrollbar it is handed below can scroll it:
  // "Maximum Zoom:" pushed its last rows past the frame's bottom rail (ui/OptionsMenu.fdf).
  place: [
    { frame: "GameplayPanel", like: "GameplayPanelBox", at43: "GameplayPanelBox43" },
    { frame: "VideoPanel", like: "GameplayPanelBox", at43: "GameplayPanelBox43" }, // one row too many since "Graphics Card:"
    // "Model Detail:" under "Resolution:", STATED rather than nudged, because what sits between
    // them differs by build: 1.21a and 1.27b chain it straight on (-0.02625 / +0.01375), 1.28.5
    // puts a Fixed Aspect Ratio row between (retired above), and 1.29.2 and 1.30.4 keep that
    // row's slack after commenting it out (-0.042 / -0.002). The `dy` once added to those
    // offsets was right for that last pair alone — on 1.27b it pulled the row up into
    // Resolution's (a player's report). The numbers are in ui/OptionsMenu.fdf.
    { frame: "ModelDetailLabel", like: "ModelDetailLabelBox" },
    { frame: "ModelDetailBackdrop", like: "ModelDetailBackdropBox" },
  ],
  add: [
    { frame: "ComputerPlusDefaultCheckBox", into: "GameplayPanel" },
    { frame: "ComputerPlusDefaultLabel", into: "GameplayPanel" },
    { frame: "HeroStatusBarsCheckBox", into: "GameplayPanel" },
    { frame: "HeroStatusBarsLabel", into: "GameplayPanel" },
    { frame: "BarsVisibilityLabel", into: "GameplayPanel" },
    { frame: "BarsVisibilityBackdrop", into: "GameplayPanel" },
    { frame: "HealthBarStyleLabel", into: "GameplayPanel" },
    { frame: "HealthBarStyleBackdrop", into: "GameplayPanel" },
    { frame: "HotkeysLabel", into: "GameplayPanel" },
    { frame: "HotkeysBackdrop", into: "GameplayPanel" },
    { frame: "HotkeyEditorBackdrop", into: "GameplayPanel" },
    { frame: "ShowHotkeysCheckBox", into: "GameplayPanel" },
    { frame: "ShowHotkeysLabel", into: "GameplayPanel" },
    { frame: "RangeIndicatorsCheckBox", into: "GameplayPanel" }, // under it (game/rangeIndicator.ts)
    { frame: "RangeIndicatorsLabel", into: "GameplayPanel" },
    { frame: "ControlGroupsHudCheckBox", into: "GameplayPanel" }, // under it (ui/controlGroupBar.ts)
    { frame: "ControlGroupsHudLabel", into: "GameplayPanel" },
    // "Maximum Zoom:" (render/zoomRange.ts): caption, slider, and the edit box beside it — each
    // after its anchor.
    { frame: "MaxZoomLabel", into: "GameplayPanel" },
    { frame: "MaxZoomSlider", into: "GameplayPanel" },
    { frame: "MaxZoomEditBox", into: "GameplayPanel" },
    { frame: "HudSidepanelsCheckBox", into: "GameplayPanel" }, // the bottom console's two (ui/hudLayout.ts)
    { frame: "HudSidepanelsLabel", into: "GameplayPanel" },
    { frame: "HudScaleLabel", into: "GameplayPanel" },
    { frame: "HudScaleSlider", into: "GameplayPanel" },
    { frame: "HudScaleValue", into: "GameplayPanel" },
    // Voice Control (src/voice/): the row's band first — both faces and "Detect Gamepad" hang
    // off it — then the labelled download button, then the checkbox it becomes.
    { frame: "VoiceControlBand", into: "GameplayPanel" },
    { frame: "VoiceControlRowLabel", into: "GameplayPanel" },
    { frame: "VoiceDownloadButton", into: "GameplayPanel" },
    { frame: "VoiceControlCheckBox", into: "GameplayPanel" },
    { frame: "VoiceControlLabel", into: "GameplayPanel" },
    { frame: "GamepadButton", into: "GameplayPanel" }, // Detect / Unpair Gamepad, issue #162
    // …and the bar that SCROLLS the panel now that it runs past its frame (see `place` above).
    { frame: "GameplayPanelScrollBar", into: "GameplayPanel" },
    // Options → Video: "Vertical Sync" under the game's last row (Occlusion). Box before label in
    // each pair — a label anchors to the box beside it.
    { frame: "RendererLabel", into: "VideoPanel" }, // "Renderer:", above Resolution
    { frame: "RendererBackdrop", into: "VideoPanel" },
    { frame: "GraphicsCardLabel", into: "VideoPanel" }, // "Graphics Card:", under it
    { frame: "GraphicsCardBackdrop", into: "VideoPanel" },
    { frame: "VsyncCheckBox", into: "VideoPanel" },
    { frame: "VsyncLabel", into: "VideoPanel" },
    // …and "4:3 Menus" on the Vertical Sync row, in the pulldown column.
    { frame: "Menus43CheckBox", into: "VideoPanel" },
    { frame: "Menus43Label", into: "VideoPanel" },
    // …and "Antialiasing" after it, on the same row.
    { frame: "AntialiasCheckBox", into: "VideoPanel" },
    { frame: "AntialiasLabel", into: "VideoPanel" },
    { frame: "VideoPanelScrollBar", into: "VideoPanel" }, // …and its bar, as the Gameplay panel's
    // Options → Sound: "Unit Responses:" under "3D Positional Audio", for the retired checkbox.
    { frame: "UnitResponsesLabel", into: "SoundPanel" },
    { frame: "UnitResponsesBackdrop", into: "SoundPanel" },
  ],
};

/**
 * The in-game menus' shared templates: an open dropdown lights its row GOLD, as the glue
 * menus' does, rather than the install's red. Layered by every in-game screen that drops one
 * open (the F10 menu, the F12 chat dialog). See `ui/EscMenuTemplates.fdf`.
 */
export const ESC_TEMPLATES_OVERRIDE: FdfOverride = {
  id: "ow3-esc-menu-templates",
  source: escMenuTemplatesFdf,
};

/** The F12 panel outside a campaign: "Messaging" becomes "Chat & Log" — the recipient rows and
 *  the /squelch line out, the Message Log in over the chat history (ui/chatDialog.ts). See
 *  `ui/ChatDialog.fdf` for the layout. */
export const CHAT_LOG_OVERRIDE: FdfOverride = {
  id: "ow3-chat-log",
  source: chatDialogFdf,
  remove: [
    "ChatTitle",
    "ChatPlayerRadioButton", "ChatPlayerLabel", "ChatPlayerMenu",
    "ChatAlliesRadioButton", "ChatAlliesLabel",
    "ChatObserversRadioButton", "ChatObserversLabel",
    "ChatEveryoneRadioButton", "ChatEveryoneLabel",
    "ChatInfoText",
  ],
  // 0.04875 over the OK button (room for the /squelch line) − 0.0375 = LogDialog's own 0.01125.
  repoint: [{ from: "ChatAcceptButton", to: "ChatAcceptButton", dy: -0.0375, only: ["ChatHistoryDisplayBackdrop"] }],
  resize: [
    { frame: "ChatHistoryDisplayBackdrop", height: 0.1235 },
    { frame: "ChatHistoryDisplay", height: 0.1085 },
  ],
  add: [
    { frame: "ChatLogTitle", into: "ChatDialog" },
    { frame: "LogAreaBackdrop", into: "ChatDialog" },
    { frame: "LogAreaLabel", into: "ChatDialog" },
  ],
};

/**
 * F10 → Options: the same three edits this file makes to the glue Options screen, made to the
 * game's IN-GAME panel (`UI\FrameDef\UI\EscMenuOptionsPanel.fdf`) — the rows whose only honest
 * value is ON go, "Custom Keyboard Shortcuts:" becomes the "Hotkeys:" pulldown, the Network
 * panel goes with the latency knob we have nothing to set, the campaign "Difficulty:" readout
 * goes with them, and the two rows of ours that the glue panel grew come in. See `ui/EscMenuOptionsPanel.fdf` for what each one is and
 * src/ui/escOptions.ts for the screen that layers it.
 */
export const ESC_OPTIONS_OVERRIDE: FdfOverride = {
  id: "ow3-esc-options-panel",
  source: escMenuOptionsPanelFdf,
  // The Gameplay panel has more rows than fit over OK and Cancel, so it scrolls in a box of its own.
  place: [{ frame: "GameplayPanel", like: "GameplayPanelBox" }],
  repoint: [
    // "Environmental Effects" takes the retired "Sound Provider:" row's anchor, under Subtitles,
    // flush as this panel's checkboxes stack (-0.005 + 0.005 = the 0.0 Positional uses).
    { from: "ProviderLabel", to: "SubtitlesCheckBox", dy: 0.005, only: ["EnviroCheckBox"] },
    // "Subtitles" hung off the retired "Unit Responses" box, flush; it closes up under
    // "Movement Sounds", the row that box hung off.
    { from: "UnitCheckBox", to: "MovementCheckBox", only: ["SubtitlesCheckBox"] },
  ],
  remove: [
    // Three rows whose only honest value is ON (issue #142's reasons, panel for panel), each a
    // checkbox with its label hanging off it.
    "TooltipsCheckBox", "TooltipsLabel",
    "SubgroupCheckBox", "SubgroupLabel",
    "FormationToggleCheckBox", "FormationToggleLabel",
    // …and "Always show Health Bars", which the "Bars Visibility:" pulldown replaces (issue
    // #401). Its row is taken by that pulldown, anchored where the box used to be — directly
    // under the Keyboard Scroll slider's label, in the retired Enhanced Tooltips row's place
    // (see EscMenuOptionsPanel.fdf).
    "HealthBarsCheckBox", "HealthBarsLabel",
    // …and the read-only "Custom Keyboard Shortcuts:" row the "Hotkeys:" pulldown answers,
    // and the "Difficulty:" one under it — a readout of the campaign screen's own dropdown,
    // printing back at the player the one thing about the chapter they chose themselves.
    "CustomKeysLabel", "CustomKeysValue",
    "DifficultyLabel", "DifficultyValue",
    // …and the Network category, whose panel sets a turn latency an OpenWar3 LAN match has not
    // got. The button is the only thing that reaches its panel, so the panel needs no entry.
    "NetworkButton",
    // …and the Sound panel's "Sound Provider:" readout, for the glue panel's reason
    // (OPTIONS_MENU_OVERRIDE): a browser has one audio device and nothing to choose.
    "ProviderLabel", "ProviderValue",
    // …and the "Unit Responses" checkbox, which the "Unit Responses:" pulldown under "3D
    // Positional Audio" replaces, as on the glue panel.
    "UnitCheckBox", "UnitLabel",
  ],
  add: [
    { frame: "BarsVisibilityLabel", into: "GameplayPanel" },
    { frame: "EscBarsVisibilityMenu", into: "GameplayPanel" },
    { frame: "HealthBarStyleLabel", into: "GameplayPanel" },
    { frame: "EscHealthBarStyleMenu", into: "GameplayPanel" },
    { frame: "HotkeysLabel", into: "GameplayPanel" },
    { frame: "EscHotkeysMenu", into: "GameplayPanel" },
    { frame: "HotkeyEditorButton", into: "GameplayPanel" },
    { frame: "ShowHotkeysCheckBox", into: "GameplayPanel" },
    { frame: "ShowHotkeysLabel", into: "GameplayPanel" },
    { frame: "RangeIndicatorsCheckBox", into: "GameplayPanel" }, // under it (game/rangeIndicator.ts)
    { frame: "RangeIndicatorsLabel", into: "GameplayPanel" },
    { frame: "ControlGroupsHudCheckBox", into: "GameplayPanel" }, // under it (ui/controlGroupBar.ts)
    { frame: "ControlGroupsHudLabel", into: "GameplayPanel" },
    { frame: "HeroStatusBarsCheckBox", into: "GameplayPanel" }, // under it (PR #488)
    { frame: "HeroStatusBarsLabel", into: "GameplayPanel" },
    // "Maximum Zoom:" (render/zoomRange.ts): caption, slider, and the edit box beside it — each
    // after its anchor.
    { frame: "MaxZoomLabel", into: "GameplayPanel" },
    { frame: "MaxZoomSlider", into: "GameplayPanel" },
    { frame: "MaxZoomEditBox", into: "GameplayPanel" },
    { frame: "HudSidepanelsCheckBox", into: "GameplayPanel" }, // the bottom console's two (ui/hudLayout.ts)
    { frame: "HudSidepanelsLabel", into: "GameplayPanel" },
    { frame: "HudScaleLabel", into: "GameplayPanel" },
    { frame: "HudScaleSlider", into: "GameplayPanel" },
    { frame: "HudScaleValue", into: "GameplayPanel" },
    // Voice Control's CHECKBOX face only: its download button and "Detect Gamepad" are main-menu
    // Options only (ui/EscMenuOptionsPanel.fdf).
    { frame: "VoiceControlCheckBox", into: "GameplayPanel" }, // Voice Control (src/voice/)
    { frame: "VoiceControlLabel", into: "GameplayPanel" },
    { frame: "GameplayPanelScrollBar", into: "GameplayPanel" }, // it scrolls (see `place`)
    { frame: "UnitResponsesLabel", into: "SoundPanel" }, // for the retired "Unit Responses" box
    { frame: "EscUnitResponsesMenu", into: "SoundPanel" },
  ],
};

/**
 * Custom Game → Advanced Options: two rows of ours.
 *
 * "Computer+ (Improved AI)" is added at the bottom of the pane, where issue #124 asks for it.
 * "Observer Mode" REPLACES the game's "Observers:" dropdown in place — that row picks how
 * other PEOPLE may watch a hosted game and has nothing to say on a single-player screen, where
 * it stood greyed at "No Observers"; ours is the one form of watching this screen can offer.
 * See `ui/AdvancedOptionsPane.fdf` for the reasons and src/ui/fdfSkirmish.ts for the switch.
 *
 * The dropdown was the anchor of the visibility row under it, so its anchors are handed to the
 * checkbox that takes its place — with the 0.005 the FDF insets a POPUPMENU's right edge by
 * and a checkbox's not, or the visibility menu (and the Computer+ box hanging off it) would
 * step 0.005 out of the column.
 */
export const ADVANCED_OPTIONS_OVERRIDE: FdfOverride = {
  id: "ow3-advanced-options",
  source: advancedOptionsFdf,
  repoint: [
    { from: "ObserversLabel", to: "ObserverModeLabel" },
    { from: "ObserversMenu", to: "ObserverModeCheckBox", dx: 0.005 },
  ],
  remove: ["ObserversLabel", "ObserversMenu"],
  add: [
    { frame: "ObserverModeLabel", into: "AdvancedOptionsPane" },
    { frame: "ObserverModeCheckBox", into: "AdvancedOptionsPane" },
    { frame: "ComputerPlusLabel", into: "AdvancedOptionsPane" },
    { frame: "ComputerPlusCheckBox", into: "AdvancedOptionsPane" },
  ],
};

/**
 * LAN → Create Game → Advanced Options: ONE row of ours, and the game's "Observers:" row kept.
 *
 * The same pane as the Custom Game screen's, out of the same override file, with the one
 * difference that decides which of the two manifests a screen layers: on a HOSTED game the
 * Observers dropdown is exactly what it says — how other people may watch — so it stays, and
 * only "Computer+ (Improved AI)" is added under the visibility row (issue #124). Nothing is
 * retired, so nothing has to be re-anchored.
 */
export const LAN_ADVANCED_OPTIONS_OVERRIDE: FdfOverride = {
  id: "ow3-lan-advanced-options",
  source: advancedOptionsFdf,
  add: [
    { frame: "ComputerPlusLabel", into: "AdvancedOptionsPane" },
    { frame: "ComputerPlusCheckBox", into: "AdvancedOptionsPane" },
    { frame: "AllTalkLabel", into: "AdvancedOptionsPane" },
    { frame: "AllTalkCheckBox", into: "AdvancedOptionsPane" },
  ],
};

/**
 * The LAN game list: one line saying whether other machines can reach this one, the Servers
 * List button that opens the set of machines we are watching, and the refresh button that rolls
 * another random player name beside the name box.
 *
 * Nothing is retired and nothing moves — the frames go into empty space the screen already has
 * (the name box only gives up the refresh button's width on its right),
 * so no anchor chain is touched and there is no `repoint`. See `ui/LocalMultiplayerJoin.fdf` for
 * why the status line cannot simply be more text on the line above it.
 */
export const LAN_JOIN_OVERRIDE: FdfOverride = {
  id: "ow3-lan-join",
  source: localMultiplayerJoinFdf,
  // The list gives up 0.055 of its height so the button has a band to sit in under it. See the
  // FDF for the places it does not fit, and `resize` for why this is not a collision.
  // The name box gives up 0.036 on its right (0.37 → 0.334) for the refresh button beside it.
  resize: [{ frame: "GameListContainer", height: 0.22 }, { frame: "PlayerNameEditBox", width: 0.334 }],
  // Both buttons move right in the panel. Only CREATE GAME is named: it is the install's own
  // frame, anchored to the screen's bottom-left corner, and Servers List hangs off it — so one
  // dx carries the pair and they cannot come apart. `from` and `to` are the same frame, which
  // makes this a pure offset rather than a re-anchoring; `only` keeps it off everything else
  // that measures from that corner (the panel's title, its info line, our status text).
  // The 0.045 is the room the 16:9 panel has past the file's anchor; a 4:3 panel has none, and
  // the pair's ornate ends hung over its border until it was blended (`widescreen`).
  repoint: [{ from: "LocalMultiplayerJoin", to: "LocalMultiplayerJoin", dx: 0.045, only: ["CreateBackdrop"], widescreen: true }],
  add: [
    { frame: "NetworkStatusText", into: "LocalMultiplayerJoin" },
    { frame: "ServersListBackdrop", into: "GameListPanel" },
    { frame: "PlayerNameRefreshBackdrop", into: "GameListPanel" },
  ],
};

/**
 * LAN → Create Game: the Server row — which relay the game is announced on (this computer, the
 * OpenWar3 server, or another server the Servers List watches).
 *
 * Nothing is retired and nothing is re-anchored: both frames hang under the map list, in the
 * settings panel that already holds it. See `ui/LocalMultiplayerCreate.fdf`.
 */
export const LAN_CREATE_OVERRIDE: FdfOverride = {
  id: "ow3-lan-create",
  source: localMultiplayerCreateFdf,
  // The list gives up 0.03 of its 0.29 so the row lands INSIDE the panel: measured in the
  // running screen, the unshortened list put the dropdown straight across the panel's bottom
  // border. Two rows of a list that holds a folder's worth of maps; the same trade, and the same
  // `resize` rather than a collision, as the LAN game list's (LAN_JOIN_OVERRIDE).
  resize: [{ frame: "MapListContainer", height: 0.26 }],
  add: [
    { frame: "HostServerLabel", into: "GameSettingsPanel" },
    { frame: "HostServerMenu", into: "GameSettingsPanel" },
  ],
};

/**
 * OpenWar3's own dialog: the relay addresses this machine watches for games.
 *
 * Not a layer over anything — the install has no FrameDef for it, so the whole frame is ours
 * (`ui/JoinAddressDialog.fdf`, built from the game's templates and art) and it is mounted as a
 * root in its own right rather than adopted into somebody else's screen. It is layered onto
 * `DialogWar3.fdf` purely to be in a library that has the glue templates loaded.
 */
export const JOIN_ADDRESS_DIALOG_OVERRIDE: FdfOverride = {
  id: "ow3-join-address-dialog",
  source: joinAddressDialogFdf,
};

/**
 * The map list's Download Maps dialog (ui/mapSitesPanel.ts) — the Join Server dialog's chrome around a
 * body the panel draws itself. A root of its own, layered onto `DialogWar3.fdf` like that one.
 */
export const MAP_SITES_DIALOG_OVERRIDE: FdfOverride = {
  id: "ow3-map-sites-dialog",
  source: mapSitesDialogFdf,
};

/**
 * Options → Mods (ui/modsPanel.ts): the category button under "Sound", and the frames of the
 * panel itself, which the screen stamps into its own tree because its rows are a list.
 */
export const MODS_OVERRIDE: FdfOverride = {
  id: "ow3-mods",
  source: modsPanelFdf,
  add: [{ frame: "ModsBackdrop", into: "OptionsControlLayer" }],
  // The frame the column hangs in is 3D chrome drawn for THREE buttons, and a fourth at the file's
  // 0.059 pitch stands below its bottom rail. Its inside is 0.195 tall, so four stand at 0.0487:
  // the first 0.0147 up and each link 0.0103 tighter (the Mods button carries its own in the FDF).
  repoint: [
    { from: "OptionsMenu", to: "OptionsMenu", dy: 0.0147, only: ["GameplayBackdrop"] },
    { from: "GameplayBackdrop", to: "GameplayBackdrop", dy: 0.0103, only: ["VideoBackdrop"] },
    { from: "VideoBackdrop", to: "VideoBackdrop", dy: 0.0103, only: ["SoundBackdrop"] },
  ],
};

/** The same frames for a dialog of their own, which has no button column to add to. */
export const MODS_DIALOG_OVERRIDE: FdfOverride = { id: "ow3-mods", source: modsPanelFdf };

/**
 * The View Replay screen's Download Replays dialog (ui/replayBrowser.ts) — the Download Maps
 * dialog's chrome around the replay collection's list. A root of its own, like that one.
 */
export const REPLAY_BROWSER_DIALOG_OVERRIDE: FdfOverride = {
  id: "ow3-replay-browser-dialog",
  source: replayBrowserDialogFdf,
};

/**
 * The hotkey editor (issue #156) — like the Join Server dialog, a root of its own layered onto
 * `DialogWar3.fdf` only to share a library with the glue templates. See `ui/HotkeyEditor.fdf`.
 */
export const HOTKEY_EDITOR_OVERRIDE: FdfOverride = {
  id: "ow3-hotkey-editor",
  source: hotkeyEditorFdf,
};

/** The changelog (`ui/changelogDialog.ts`): a glue dialog of ours. See
 *  `ui/Changelog.fdf`. */
export const CHANGELOG_OVERRIDE: FdfOverride = {
  id: "ow3-changelog",
  source: changelogFdf,
};

/**
 * View Replay: the players of the highlighted replay, under "Number of Players:" — an empty box
 * `ui/fdfViewReplay.ts` fills from the replay's header (see `ui/ViewReplayScreen.fdf` for why).
 * Adopted into the screen's root, beside the row it hangs off.
 */
export const VIEW_REPLAY_OVERRIDE: FdfOverride = {
  id: "ow3-view-replay",
  source: viewReplayScreenFdf,
  add: [
    { frame: "ReplayPlayersBox", into: "ViewReplayScreen" },
    // The replay collection's door, beside the title it hangs off (and in its panel, so it
    // arrives and leaves with the list).
    { frame: "ReplayOnlineBackdrop", into: "GameSettingsPanel" },
  ],
};

/**
 * The game lobby: the address other players type to reach this game.
 *
 * The other half of the LAN screen's join field — see `ui/GameChatroom.fdf` for why a game
 * needs to be able to state its own address at all, and why the row copies itself rather than
 * growing a button. The row lives in the empty band BETWEEN the two panels at the bottom of
 * the screen.
 *
 * It used to lift the chat entry box clear of the panel's bottom border too (a `repoint` of
 * the anchor it hangs off). That is the CHAT LOG's height now — the box hangs off the log's
 * bottom edge, so lifting the box alone left the log's newest line drawn behind it, and the
 * two are one number in `fdfLanLobby.ts` (`CHAT_FLOOR`, issue #146).
 */
export const LAN_LOBBY_ADDRESS_OVERRIDE: FdfOverride = {
  id: "ow3-lan-lobby-address",
  source: gameChatroomFdf,
  add: [
    // Into the ROOT, because the band it sits in belongs to neither panel — see the FDF.
    { frame: "JoinAddressLobbyLabel", into: "GameChatroom" },
    { frame: "JoinAddressLobbyValue", into: "GameChatroom" },
  ],
};

/**
 * The game lobby's Advanced Options SUMMARY (`AdvancedOptionsDisplay.fdf`, under the map on
 * GameChatroom): the Computer+ row, so a joiner reads which AI the match uses alongside the
 * seven rows the game prints. See `ui/AdvancedOptionsDisplay.fdf`.
 */
export const ADVANCED_OPTIONS_DISPLAY_OVERRIDE: FdfOverride = {
  id: "ow3-advanced-options-display",
  source: advancedOptionsDisplayFdf,
  add: [
    { frame: "ComputerPlusDisplayLabel", into: "AdvancedOptionsDisplay" },
    { frame: "AllTalkDisplayLabel", into: "AdvancedOptionsDisplay" },
  ],
};

/**
 * Put an override's frames and strings into the library, over the install's.
 *
 * Idempotent by `id`, because `mountFdfScreen` may be handed the same override twice (both
 * screens layer `OW3_STRINGS`) and a screen's library outlives its builds.
 */
export function layer(lib: FdfLibrary, override: FdfOverride): void {
  lib.loadOverride(override.id, override.source);
}

/**
 * Edit one built frame tree: drop what the override retires, adopt what it adds.
 *
 * Silently does nothing for a frame that is not in this tree, which is the right no-op in two
 * real cases: the Custom Game screen builds its Advanced Options pane only while that face of
 * the column is up, and a screen may be mounted against an install whose FDF differs.
 */
export function applyOverride(lib: FdfLibrary, root: FdfFrame, override: FdfOverride): void {
  // Before the removals, or the anchors we are redirecting would already be dangling.
  for (const r of override.repoint ?? []) repoint(root, r);
  for (const r of override.resize ?? []) {
    const f = findFrame(root, r.frame);
    if (!f) continue;
    if (r.width !== undefined) setSize(f, "Width", r.width);
    if (r.height !== undefined) setSize(f, "Height", r.height);
  }
  for (const { frame, like, at43 } of override.place ?? []) {
    const f = findFrame(root, frame);
    const box = lib.resolveRoot(like);
    if (!f || !box) continue;
    const BOX_KEYS = new Set(["SetPoint", "SetAllPoints", "Width", "Height"]);
    const kept = f.props.filter((p) => !BOX_KEYS.has(p.key));
    f.props.splice(0, f.props.length, ...kept, ...box.props.filter((p) => BOX_KEYS.has(p.key)));
    // A NEW Width prop, never `setSize`'s in-place edit: the copied one may be the library's own.
    const narrow = at43 ? lib.resolveRoot(at43)?.props.find((p) => p.key === "Width")?.args[0]?.n : undefined;
    const i = f.props.findIndex((p) => p.key === "Width");
    const wide = i >= 0 ? f.props[i].args[0]?.n : undefined;
    if (narrow != null && wide != null) f.props[i] = { key: "Width", args: [numArg(widescreen(wide, narrow))] };
  }
  for (const name of override.remove ?? []) dropFrame(root, name);
  for (const { frame, into } of override.add ?? []) {
    const target = findFrame(root, into);
    if (!target) continue;
    if (findFrame(root, frame)) continue; // already adopted (a re-applied override)
    const built = lib.resolveRoot(frame);
    if (built) target.children.push(built);
  }
}

/**
 * Point every `SetPoint` that names `from` at `to` instead, shifting its offsets by dx/dy.
 *
 * The statement is `SetPoint <myPoint>, "<relFrame>", <relPoint>, <dx>, <dy>` with the last
 * three parts optional, so the offsets are found the way ui/fdf/layout.ts's `readPoints` finds
 * them: step past the relative frame's name and its point, and what is left is the pair. A
 * point that stated no offsets grows them, since it is being moved off a different box.
 */
function repoint(root: FdfFrame, r: { from: string; to: string; dx?: number; dy?: number; only?: readonly string[]; widescreen?: boolean }): void {
  const dx = r.widescreen ? widescreen(r.dx ?? 0) : r.dx ?? 0;
  const dy = r.dy ?? 0;
  (function walk(f: FdfFrame): void {
    if (r.only && !r.only.includes(f.name)) { f.children.forEach(walk); return; }
    for (const p of f.props) {
      if (p.key !== "SetPoint") continue;
      const at = p.args.findIndex((a) => a.str && a.s === r.from);
      if (at < 0) continue;
      p.args[at] = { s: r.to, n: null, str: true };
      if (!dx && !dy) continue;
      // The relative POINT is optional (it defaults to my own), so the offsets start at
      // whichever of the next two slots is not one.
      let i = at + 1;
      if (p.args[i] && p.args[i].n === null && !p.args[i].str) i++;
      p.args[i] = numArg((p.args[i]?.n ?? 0) + dx);
      p.args[i + 1] = numArg((p.args[i + 1]?.n ?? 0) + dy);
    }
    f.children.forEach(walk);
  })(root);
}

/** Write a Width/Height onto a resolved frame, replacing whatever it declared. */
function setSize(f: FdfFrame, key: "Width" | "Height", value: number): void {
  const prop = f.props.find((p) => p.key === key);
  // `args` is readonly on the prop, so the ARRAY is rewritten in place — the same way `repoint`
  // edits an existing point rather than replacing the property.
  if (prop) (prop.args as Array<{ s: string; n: number | null; str: boolean }>).splice(0, prop.args.length, numArg(value));
  else f.props.push({ key, args: [numArg(value)] });
}

/** A numeric FDF argument, as the parser would have produced it. */
function numArg(v: number): { s: string; n: number; str: boolean } {
  return { s: String(v), n: v, str: false };
}

/** Remove a named frame from wherever it sits in the tree, subtree and all. */
function dropFrame(root: FdfFrame, name: string): void {
  (function walk(f: FdfFrame): void {
    const at = f.children.findIndex((c) => c.name === name);
    if (at >= 0) f.children.splice(at, 1);
    f.children.forEach(walk);
  })(root);
}

/** The first frame in `f`'s subtree with this name. (A local copy of ui/mapBrowser.ts's, so
 *  the overrides layer does not depend on a screen module.) */
function findFrame(f: FdfFrame, name: string): FdfFrame | undefined {
  if (f.name === name) return f;
  for (const c of f.children) {
    const hit = findFrame(c, name);
    if (hit) return hit;
  }
  return undefined;
}
