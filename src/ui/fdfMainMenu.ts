import type { DataSource } from "../vfs/types";
import type { FdfFrame } from "./fdf/parser";
import type { FdfLibrary } from "./fdf/library";
import { showChangelog } from "./changelogDialog";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { arg, findFrame, num, setProp, str } from "./mapBrowser";
import { isRoc } from "../data/edition";
import { gameMods, playedGame } from "../mods/games";
import { dressGameSwitch, openGameSwitch, type PickGame } from "./gameSwitch";
import { setGameTip } from "./gameTip";
import editionButtonFdf from "../overrides/ui/EditionButton.fdf?raw";
import { exitApp } from "../assets/nativeInstall";

// The main menu, constructed from the game's own UI\FrameDef\Glue\MainMenu.fdf
// (issue #54) rather than hand-authored DOM. This is the payoff of the FDF engine:
// the layout, button set, ornate chrome, hotkeys and strings all come straight from
// the mounted install, matching the original.

/**
 * THE VERSION LINE, bottom-right under the button chain — the corner where the reference
 * prints its build ("Version 1.30.4.10141") on the FIRST menu screen, the one that wears the
 * logo. It is the one thing on that screen MainMenu.fdf does not declare: the file has no
 * frame for it anywhere (its only *NetVersion frames belong to the replay-confirm dialog),
 * because the engine's own CGameUI stamps the build number in. So we compose it here out of
 * the game's own `StandardSmallTitleTextTemplate` — the WHITE twin of the small glue label
 * (StandardTemplates.fdf gives the pair identical metrics, `MasterFont` at 0.011, and differs
 * only in FontColor: 1 1 1 against the gold 0.99 0.827 0.0705). White is the colour the
 * reference prints its build in, so it is the one this line takes.
 *
 * Ours names the project instead of a patch number, and — unlike the reference's, which is
 * inert text — it OPENS THE CHANGELOG (see `linkChangelog`, ui/changelogDialog.ts).
 */
const VERSION_FRAME = "OpenWar3VersionText";

/** The running version, stamped in from package.json at build time (vite.config.ts) — the same
 *  number electron-builder puts on the artifact and the updater compares against, so what is on
 *  screen is what the release page is being asked about. */
declare const __OW3_VERSION__: string;

/** The line the reference gives its build number to, carrying ours: where the project lives,
 *  and which version of it this is. Both, because a bug report needs the second and the first
 *  is where it goes. */
const REPO_TEXT = `github.com/elevchyt/openwar3 (${__OW3_VERSION__})`;

/**
 * Where the line sits: hard into the bottom-right corner, UNDER the panel rather than on it.
 *
 * x is a little further in than the button chain above it (MainMenu.fdf's backdrops all take
 * -0.015 off MainMenuFrame's right; this takes -0.025), which brings the line back inside the
 * right-hand chrome rather than running out past its edge — that chrome is a 3D model framing
 * a widescreen screen, so it does not end where this 4:3 file's own right inset does.
 * y is small on purpose — the reference's build line sits
 * below the button panel in the corner of the SCREEN, and our panel is a 3D model stretched to
 * a widescreen frame, so it reaches lower than the 4:3 one this file was authored for and the
 * band left beneath it is thin. Anything taller than this puts the line back on the panel's
 * rivet strip, which is exactly what it must not sit on.
 */
const VERSION_POINT = { x: -0.025, y: 0.003, w: 0.3, h: 0.016 };

/** The line's type size. `StandardSmallTitleTextTemplate` sets 0.011 — the size of a caption
 *  inside a panel, which is smaller than it needs to be out here in the open with nothing
 *  around it — so it takes the ordinary glue text size instead, 0.013, the one
 *  StandardTemplates.fdf gives StandardTextTemplate and StandardInfoTextTemplate. */
const VERSION_FONT = 0.013;

export interface MainMenuHandlers {
  onSinglePlayer: () => void;
  /** The square beside Single Player: Reign of Chaos ↔ The Frozen Throne, or one of the whole-game
   *  mods (ui/gameSwitch.ts). */
  onGame?: PickGame;
  onOnline?: () => void;
  onLan?: () => void;
  onOptions?: () => void;
  onCredits?: () => void;
  onQuit?: () => void;
}

export function mountFdfMainMenu(
  container: HTMLElement,
  vfs: DataSource,
  h: MainMenuHandlers,
): Promise<FdfScreen> {
  const log = (name: string) => () => console.log(`[OpenWar3] menu: ${name}`);
  const choose = h.onGame ?? log("Edition");
  let screen: FdfScreen | null = null;
  const pickGame = (): void => {
    const button = screen?.frame("EditionButton");
    if (gameMods().length && button) openGameSwitch(button, vfs, choose);
    else choose(isRoc() ? "tft" : "roc", null);
  };
  return mountFdfScreen({
    container,
    vfs,
    fdfPath: "UI\\FrameDef\\Glue\\MainMenu.fdf",
    rootFrame: "MainMenuFrame",
    buildRoot: (lib) => buildMainMenuRoot(lib),
    // The realm-select sub-panel is hidden until you enter Battle.net (as the engine's
    // glue script hides it), but the little search-region button (magnifying glass)
    // next to Online is kept — the developer wants it shown even without region logic.
    // Both it and Online itself are DISABLED for now (see OFFLINE_BUTTONS).
    hidden: ["RealmSelect"],
    // Wider buttons than the 4:3-authored FDF, to fill the widescreen chain panel
    // (text stays its FDF size — only the widget widens).
    buttonWidthScale: 1.35,
    // "Battle.net" is intentionally "Online": OpenWar3 multiplayer targets our own
    // server, not Blizzard's (matches the flat-menu note in mainMenu.ts / plan §10.1).
    //
    // Renaming a button renames its ACCELERATOR with it. The FDF's caption carries the
    // gilded letter inside the string ("|CffffffffB|Rattle.net") and `KEY_BATTLE_NET_SHORTCUT`
    // holds the same B beside it, so an override that drops the markup leaves this one button
    // with no white letter on a screen where every other button has one — and a B that answers
    // nothing the label shows. So the override carries its own markup, and the shortcut moves
    // to match it.
    //
    // The letter is N, not O: Options already owns O, and picking a LATER letter of the word is
    // the game's own answer to a collision rather than ours — the same table gilds "C|Cffffffffa|Rncel",
    // "E|Cffffffffx|Rit" and "Repla|Cffffffffy|R" for exactly this reason.
    textOverrides: { BattleNetButtonText: "O|Cffffffffn|Rline" },
    shortcutOverrides: { BattleNetButton: "N" },
    handlers: {
      SinglePlayerButton: h.onSinglePlayer,
      EditionButton: pickGame,
      BattleNetButton: h.onOnline ?? log("Online"),
      LocalAreaNetworkButton: h.onLan ?? log("Multiplayer"),
      OptionsButton: h.onOptions ?? log("Options"),
      CreditsButton: h.onCredits ?? log("Credits"),
      ExitButton: h.onQuit ?? exitApp,
    },
    // Re-run on every build: a resize throws the DOM away and rebuilds it, taking the
    // anchor AND the disabled state with it (ui/fdf/render.ts).
    onBuild: (s) => {
      screen = s;
      linkChangelog(s, () => void showChangelog({ container, vfs }));
      for (const name of OFFLINE_BUTTONS) s.setEnabled(name, false);
      // A whole-game mod is played alone for now: nothing in a room says who has it, and a player
      // without it would be looking at another game's units.
      if (playedGame()) s.setEnabled("LocalAreaNetworkButton", false);
      // The edition button is an emblem with no caption, so it names the game it goes TO in the
      // tooltip slab — the same edition its art wears (`wearOtherEdition`). The menu is rebuilt
      // after every switch (Glue.crossWorlds), so this is asked afresh each time. The names are
      // OURS: no string table in the install spells either edition out.
      const edition = s.frame("EditionButton");
      if (edition && gameMods().length) dressGameSwitch(edition, vfs);
      else if (edition) setGameTip(edition, editionTip());
    },
  });
}

/** What the edition button says when it is pointed at. It names the game it goes to, and that the
 *  player already HAS it: an install without The Frozen Throne is refused at the door, yet a player
 *  on the Reign of Chaos menu asked how to import the expansion. */
function editionTip(): string {
  const to = isRoc() ? "The Frozen Throne" : "Reign of Chaos";
  return `Switch to |cffffcc00${to}|r|nIts campaigns, units and maps are in your game files already.`;
}

/**
 * Online and the realm button beside it (MainMenu.fdf's `BattleNetButton` and its
 * `RealmButton`, the magnifying glass), greyed out: there is no online service behind them
 * yet. Disabled rather than hidden, so the chain keeps the reference's shape, and each wears
 * its own FDF `ControlDisabledBackdrop` — `setEnabled` also makes the click and the N
 * accelerator do nothing (ui/fdf/render.ts `wireButton`).
 */
const OFFLINE_BUTTONS = ["BattleNetButton", "RealmButton"];

/** MainMenuFrame with the version line added as a direct child — which also makes it one of
 *  the screen's PANELS, so it fades in and out with everything else on it. */
function buildMainMenuRoot(lib: FdfLibrary): FdfFrame {
  const root = lib.resolveRoot("MainMenuFrame");
  if (!root) throw new Error("MainMenu.fdf: no MainMenuFrame frame");

  addEditionButton(lib, root);
  wearOtherEdition(root);

  // "Local Area Network" is "Multiplayer": the relay-backed game list (docs/multiplayer.md)
  // reaches past the local network, so the 2003 name says the wrong thing. The caption and its
  // letter are the game's OWN — GlobalStrings.fdf ships `KEY_MULTIPLAYER`
  // ("|CffffffffM|Rultiplayer") with `KEY_MULTIPLAYER_SHORTCUT` "M" beside it — so the frame is
  // simply pointed at those keys, and the gilded letter and the accelerator move together.
  setProp(findFrame(root, "LocalAreaNetworkButtonText"), "Text", [str("KEY_MULTIPLAYER")]);
  setProp(findFrame(root, "LocalAreaNetworkButton"), "ControlShortcutKey", [str("KEY_MULTIPLAYER_SHORTCUT")]);

  const line = lib.resolveRoot("StandardSmallTitleTextTemplate");
  if (line) {
    line.name = VERSION_FRAME;
    setProp(line, "Width", [num(VERSION_POINT.w)]);
    setProp(line, "Height", [num(VERSION_POINT.h)]);
    setProp(line, "SetPoint", [
      arg("BOTTOMRIGHT"), str("MainMenuFrame"), arg("BOTTOMRIGHT"),
      num(VERSION_POINT.x), num(VERSION_POINT.y),
    ]);
    // The template justifies left; this line is hung off the RIGHT edge, so it reads from
    // there — the same edge every button above it is anchored to.
    setProp(line, "FontJustificationH", [arg("JUSTIFYRIGHT")]);
    setProp(line, "FrameFont", [str("MasterFont"), num(VERSION_FONT), str("")]);
    setProp(line, "Text", [str(REPO_TEXT)]);
    root.children.push(line);
  }
  return root;
}

/**
 * The edition switch, for an install whose MainMenu.fdf predates it (anything before 1.28 —
 * docs/versions.md). Our own declaration of the frame (src/overrides/ui/EditionButton.fdf) is
 * hung in the Single Player backdrop, and the Single Player button is narrowed and anchored to
 * its left: 1.28's own layout, `Width 0.149` and `SetPoint TOPRIGHT, "EditionButton", TOPLEFT,
 * 0.001, 0.0`. An install that declares the button keeps its own and this does nothing.
 */
function addEditionButton(lib: FdfLibrary, root: FdfFrame): void {
  if (findFrame(root, "EditionButton")) return;
  const backdrop = findFrame(root, "SinglePlayerBackdrop");
  const single = findFrame(root, "SinglePlayerButton");
  if (!backdrop || !single) return;
  lib.loadOverride("edition-button", editionButtonFdf);
  const button = lib.resolveRoot("EditionButton");
  if (!button) return;
  backdrop.children.unshift(button);
  setProp(single, "Width", [num(0.149)]);
  setProp(single, "SetPoint", [arg("TOPRIGHT"), str("EditionButton"), arg("TOPLEFT"), num(0.001), num(0)]);
}

/**
 * THE EDITION BUTTON shows the edition it takes you TO. MainMenu.fdf dresses `EditionButton` in
 * `UI\Widgets\Glues\GlueScreen-ROC-EditionButton-{up,down,disabled}.blp` — the Reign of Chaos
 * emblem, on the expansion's menu, because pressing it goes there — and the install ships the
 * `-TFT-` twin of all three for the other way round. The file is the expansion's, so on a Reign
 * of Chaos menu its three backdrops are pointed at the twin.
 */
function wearOtherEdition(frame: FdfFrame): void {
  if (isRoc() && frame.name.startsWith("EditionButton")) {
    frame.props = frame.props.map((p) => ({
      key: p.key,
      args: p.args.map((a) => (a.str ? { ...a, s: a.s.replace(/-ROC-EditionButton/i, "-TFT-EditionButton") } : a)),
    }));
  }
  for (const child of frame.children) wearOtherEdition(child);
}

/**
 * Make the version line open the changelog.
 *
 * A TEXT frame is a div with one span in it (ui/fdf/render.ts `paintText`), and every FDF
 * frame is `pointer-events: none` — so the span is wrapped in an anchor that takes the
 * pointer back.
 *
 * The COLOUR has to move with it, and it has to move as a CUSTOM PROPERTY. `paintText` writes
 * FontColor as an INLINE colour on the span, and an inline colour beats any stylesheet rule
 * trying to change it — including the `:hover`. Handed over as a variable the anchor's own
 * rules read, both states are stylesheet rules again and the hover wins on order.
 *
 * The hover goes to GOLD, which is the one place this line reads its own template backwards.
 * A colour change is how the glue says "this responds", and everywhere else that means gold
 * text going white — but this line starts white (the reference's build colour), and white has
 * nowhere brighter to go. So it lights to the gold of its sibling template instead.
 */
function linkChangelog(s: FdfScreen, open: () => void): void {
  const el = s.frame(VERSION_FRAME);
  const span = el?.querySelector("span");
  if (!span || span.parentElement?.tagName === "A") return;

  const a = document.createElement("a");
  a.className = "fdf-version-link";
  a.setAttribute("role", "button");
  a.addEventListener("click", open);
  a.style.setProperty("--fdf-link-color", span.style.color);
  span.style.color = ""; // inherited from the anchor now — see above
  span.replaceWith(a);
  a.appendChild(span);
}
