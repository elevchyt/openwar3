import { CHAT_PLAYER_DOT, stripMarkup } from "../game/chat";
import { blpToCanvas, tgaToCanvas } from "../render/blputil";
import { LoadingScene } from "../render/loadingScene";
import { teamColorHex } from "../render/teamColor";
import {
  GENERIC_LOADING_SCREEN, loadLoadingScreens, multiplayerLoadingScreen,
  type LoadingScreenDef,
} from "../data/loadingScreens";
import { RACE_LABEL, type Race } from "../data/races";
import { WAR3SKINS, parseWar3Skins, skinValue } from "../data/war3skins";
import { modRace } from "../mods/races";
import { decodeGameText } from "../vfs/gameText";
import { layer, LOADING_OVERRIDE, OW3_STRINGS } from "../overrides";
import type { DataSource } from "../vfs/types";
import type { MapInfo } from "../world/mapInfo";
import { cloneNamespaced, FdfLibrary } from "./fdf/library";
import { stretchBox, UI_HEIGHT } from "./fdf/layout";
import type { FdfFrame } from "./fdf/parser";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import type { MapPreview } from "../world/mapPreview";
import type { MeleeConfig, SlotConfig } from "./lobby";
import { playerLabels } from "./playerSlots";
import {
  adopt, arg, drawPreviewMarkers, findFrame, loadMinimapIcons, num, setProp, str,
  type MinimapIcons,
} from "./mapBrowser";

// The LOADING SCREEN (issue #78) — what stands between the menus and the match, built from
// the game's own `UI\FrameDef\Glue\Loading.fdf`.
//
// That file declares the screen and fills almost none of it, the same way Skirmish.fdf and
// GameChatroom.fdf do:
//
//     Frame "SPRITE" "LoadingBackground"       ← the picture (render/loadingScene.ts)
//     Frame "SPRITE" "LoadingBar"              ← …and the load bar over it, with its caption
//     Frame "FRAME"  "LoadingCustomPanel"      ← title / subtitle / blurb, from the MAP's w3i
//     Frame "FRAME"  "LoadingMeleePanel"       ← minimap, map name, game type, the roster
//     Frame "FRAME"  "LoadingPlayerSlot"       ← one stamped per player, at top level
//
// The two panels are alternatives, not layers: a MELEE game gets the roster (the reference
// screenshot — a minimap on the left, the players grouped under "Team 1"/"Team 2"), and
// everything else — a scenario, and every campaign chapter — gets the custom panel's three
// lines of text on the right of the art. WC3 hides whichever it isn't showing; so do we.
//
// **The screen is a PICTURE with things printed on it**, which is why it is the one screen
// mounted with `stretchRoot` (see fdf/layout.ts `stretchBox`): its background sprite is
// `SetAllPoints`, so on a wide screen the art widens, and the minimap and the roster and the
// bar have to widen with it or they stop sitting where the art says they sit. Checked against
// the reference shot at 16:10 — the minimap frame, a square 0.16 × 0.16 in the file, is drawn
// there 1.2× wider than tall, which is exactly that stretch and nothing else.

const LOADING_FDF = "UI\\FrameDef\\Glue\\Loading.fdf";

/** On `<body>` for as long as the screen is up: the reference shows NO cursor while a map is
 *  loading — there is nothing on that screen to point at (style.css). */
const LOADING_CURSOR_CLASS = "loading-screen";

/** The pitch of the roster: one player row, and one team heading over a run of them. The row
 *  itself is the FDF's own 0.0217 tall; the rest is the gap the reference leaves between the
 *  name plates, and a heading is a line of `StandardLabelTextTemplate` (0.013) plus its lead. */
const ROW_PITCH = 0.03;
const HEADING_PITCH = 0.0175;

/**
 * How far the bar's caption drops from the point `Loading.fdf` anchors it at, in world units.
 *
 * OUR correction, not the file's: WC3 centres the glyph RUN in the bar, and CSS centres the
 * LINE BOX. A line box carries descent space under the baseline that an all-caps string
 * ("L  O  A  D  I  N  G", "WAITING FOR OTHER PLAYERS") never occupies, so centring the box
 * leaves the caps sitting high in it — measured at 720p, the caps spanned y 636…646 against a
 * bar whose fill quad centres on 643. A fifth of the type size puts them back on it, and being
 * a fraction of the FONT rather than a pixel count it holds at every resolution.
 */
const BAR_TEXT_NUDGE = 0.2 * 0.013; // 0.013 is StandardLabelTextTemplate's own FrameFont size

/**
 * The blurb's type size — `StandardValueTextTemplate`'s own `FrameFont`, which is the only one
 * `LoadingText` ever gets (Loading.fdf declares none of its own). `fitBlurb` starts here every
 * build and only ever goes DOWN from it, so a chapter whose text fits is set at the file's size
 * exactly as it always was.
 */
const BLURB_FONT = 0.013;
/** …and how far down it may be taken to fit. Two thirds of the file's size is still readable
 *  type; below that the screen would be lying about what a loading screen looks like, and no
 *  shipped chapter comes close to needing it. */
const BLURB_FONT_MIN = 0.0087;

/**
 * The top edge of the load bar, in world units up from the bottom of the screen — the line the
 * blurb may not cross.
 *
 * MEASURED, because no frame carries it: the bar is ART (`LoadBar.mdx`, drawn into the canvas
 * by render/loadingScene.ts), and `Loading.fdf`'s `LoadingBar` sprite declares neither Width
 * nor Height. Off the running screen at 1600×813, the bar's metal frame begins at y ≈ 705
 * against a 1355 px/unit scale: (813 − 705) / 1355 = 0.0797, rounded up a hair.
 */
const BAR_TOP = 0.08;
/** The gap the blurb keeps above that edge — text that stops flush on the bar reads as though
 *  it ran out of room, which is precisely what `fitBlurb` exists to avoid the look of. */
const BLURB_CLEARANCE = 0.012;

/** The gold the map's own name wears (`LoadingMeleeMapName`'s FontColor, 0.99 0.827 0.0705). */
const AUTHOR_GOLD = "fffcd312";

export interface LoadingScreenOptions {
  container: HTMLElement;
  /** The canvas the background art and the load bar are drawn into. */
  canvas: HTMLCanvasElement;
  vfs: DataSource;
  /** The map about to be played — its minimap, its name, and what it says its screen is. */
  info: MapInfo;
  /** The seating, for the roster and for whose race the melee screen wears. */
  config: MeleeConfig;
  /**
   * The CAMPAIGN's own title lines, when there are any. A chapter's w3i carries them too, but
   * the campaign index is the better source for the same reason it is for the quest log's
   * header: the map calls itself "NightElfX01" and the index calls it "Rise of the Naga".
   */
  title?: string;
  subtitle?: string;
}

export interface LoadingScreen {
  /** Move the bar. `0` is empty, `1` full. */
  setProgress(p: number): void;
  /**
   * OUR load is done: the bar fills, and the caption becomes "WAITING FOR OTHER PLAYERS" if any
   * seat is still dark — which is exactly what the reference says while it holds for the last
   * machine to arrive (`LOADING_WAITING_FOR_PLAYERS`).
   */
  finish(): void;
  /**
   * Hold the finished screen until the player says go, and say so: the bar's caption becomes
   * the game's own `LOADING_PRESS_A_KEY` ("PRESS ANY KEY TO CONTINUE",
   * `UI\FrameDef\GlobalStrings.fdf`).
   *
   * This is how EVERY SINGLE-PLAYER load ends in the reference — a campaign chapter, whose
   * title and blurb are on screen to be read, and a Custom Game off the Single Player menu
   * alike. Only a MULTIPLAYER match drops straight into the map: it has other machines waiting
   * on the far end of a wire, and none of them can be held on one player's keyboard, so it
   * takes the load gate and a timed beat instead (see `startGame`).
   */
  waitForKey(): Promise<void>;
  /** A remote machine reported in (src/game/loadGate.ts): light the seat its peer sits in, and
   *  drop the waiting caption once nobody is left to wait for. */
  setPeerReady(peer: number): void;
  /** The map's own gold mines, shops and start locations, once its bytes have been read —
   *  stamped onto the minimap picture exactly as the lobby's preview stamps them. */
  setMinimapPreview(preview: MapPreview | null): void;
  dispose(): void;
}

/** Put the loading screen up. Resolves once its art is decoded, so the caller reveals a
 *  finished picture rather than a black frame that fills in a beat later. */
export async function mountLoadingScreen(opts: LoadingScreenOptions): Promise<LoadingScreen> {
  const { vfs, info, config } = opts;

  const scene = new LoadingScene(opts.canvas, vfs);
  await scene.load(await chooseBackground(vfs, info, config));
  scene.start();

  const rows = rosterRows(config);
  // Which of the FDF's two panels goes up: the PLAYER panel (map name, minimap, who is playing)
  // or the CUSTOM one (the w3i's title, subtitle and blurb). It follows the SCREEN, not the
  // melee flag: a map that keeps the default screen gets the player panel, scenario or not.
  // Bleach vs One Piece is a custom map on the default screen whose w3i still carries a title
  // ("Credit : Kurogane.") — and the real 1.30.4 client shows its name, its preview and the
  // seated players, and never that title. The World Editor only offers the title, subtitle and
  // text beside a campaign screen or an imported one, which is the case the custom panel is for.
  const melee = info.isMelee || (info.loading.screen < 0 && !info.loading.model);
  // GlobalStrings.fdf, read up front — for the handful of captions the ENGINE fills in rather
  // than the FDF ("Team %d", the game types), and BEFORE the screen is mounted
  // because those captions have to be in hand as `textOverrides` (see `captions`).
  const lib = new FdfLibrary(vfs);
  await lib.load(LOADING_FDF);
  layer(lib, OW3_STRINGS);

  /**
   * Which seats wear the green band — `LoadingPlayerSlotReadyHighlight`, the reference's
   * "this one is in" marker.
   *
   * Lit from the first frame for every seat THIS MACHINE can vouch for: a COMPUTER (there is
   * nobody to wait for and nothing for it to load), our own (we are plainly here), and any
   * human seat with no relay peer behind it — a single-player game's rows are ours as much as
   * the computers' are. What is left is exactly the OTHER machines in a LAN game, and each of
   * those lights when its own `ready` reaches us (src/game/loadGate.ts).
   *
   * A `Set` of row indices rather than a class left on the DOM, because the screen rebuilds
   * itself on every resize and the bands have to come back with it — which is also why this
   * is declared BEFORE the mount: `onBuild` fires from inside it.
   */
  const ready = new Set<number>();
  const local = localSlot(config)?.id;
  rows.forEach((row, i) => {
    const remote = row.slot.peer !== undefined && row.slot.id !== local;
    if (!remote || row.slot.controller === "computer") ready.add(i);
  });

  /** Mutable on purpose: `mountFdfScreen` re-reads this on every build, which is how the load
   *  bar's caption can change and be re-measured for its new string (see `setCaption`). */
  const overrides = captions(opts, rows, melee, (k, f) => string(lib, k, f));

  // The minimap's markers arrive a beat after the screen does — they are read out of the map
  // file, which is the first thing the load does — so they live here and are re-stamped by
  // every build (a resize rebuilds the DOM and would otherwise drop them).
  // …on EVERY map, as the reference does: a custom map's markers are its own war3map.mmp
  // (world/mapPreview.ts), and a map that wants a picture there ships war3mapPreview.tga,
  // which `paintMinimap` puts up unmarked.
  const icons = loadMinimapIcons(vfs);
  let preview: MapPreview | null = null;

  const screen = await mountFdfScreen({
    container: opts.container,
    vfs,
    fdfPath: LOADING_FDF,
    rootFrame: "Loading",
    // The picture's own coordinate space, stretched to the screen — see the file header.
    stretchRoot: true,
    // …and it must survive `body.in-game`, which the match sets on its way in while this is
    // still the only thing on screen (style.css hides the GLUE screens on that class).
    overlayClass: "fdf-loading",
    overrides: [OW3_STRINGS, LOADING_OVERRIDE],
    buildRoot: (built) => buildLoadingRoot(built, rows, melee, info.isMelee, !!overrides.LoadingMapAuthor),
    hidden: melee
      ? // …and a CUSTOM map on the player panel has no "Game Type:" line: the reference shot of
        // Bleach vs One Piece shows the name, the picture and the players and nothing between.
        ["LoadingCustomPanel", ...(info.isMelee ? [] : ["LoadingMeleeGameTypeLabel", "LoadingMeleeGameTypeValue"])]
      : ["LoadingMeleePanel"],
    /**
     * Every caption goes in as an OVERRIDE rather than being written in afterwards, because
     * these frames declare no size and the layout is what gives them one: a TEXT frame with a
     * Width and no Height wraps to that width and is as tall as the wrap makes it. Set the
     * text after the layout has run and the box was measured against an EMPTY string — which
     * is one line tall, and a campaign chapter's blurb is five, so four of them are clipped
     * away and the one that survives sits half out of the box.
     */
    textOverrides: overrides,
    onBuild: (s) => {
      stretchIndent(s, overrides.LoadingText ?? ""); // before the fit: the indent moves the wrap
      fitBlurb(s); // custom panel only — it finds no blurb frame on a melee screen
      if (!melee) return;
      paintMinimap(s, info, preview, icons);
      paintReady(s, ready);
    },
  });

  /** Our own load is over — which is what turns "L O A D I N G" into the waiting caption. */
  let loaded = false;

  /**
   * The bar's caption: the file's own while we are loading, and the game's own waiting line
   * once WE are done and somebody else is not (both are GlobalStrings keys `Loading.fdf`
   * already names).
   *
   * Swapped through the overrides and a RELAYOUT rather than through `setText`, because
   * `LoadingBarText` declares no Width: the engine auto-sizes a TEXT frame to its string and so
   * do we, at layout time. Write the longer caption straight into the box measured for
   * "L O A D I N G" and it is clipped to about "WAITING FOR OTH".
   */
  const setCaption = (key: string, fallback: string): void => {
    const next = string(lib, key, fallback);
    if (overrides.LoadingBarText === next) return;
    overrides.LoadingBarText = next;
    screen.relayout();
  };
  /** We are asking for the key, and nothing may write over that caption any more. */
  let awaitingKey = false;
  /** Taken off on the key, and on `dispose` — a screen torn down some other way (the load
   *  failed, the developer's `?dev=` boot moved on) must not leave a listener on the window. */
  let stopWaiting: (() => void) | null = null;

  const refreshCaption = (): void => {
    // Only ever forwards. The last player arriving does NOT put "L O A D I N G" back up: our
    // load finished a moment ago, so that would be a lie, and the screen is on its way out
    // anyway — a caption that flips back for the beat before the match appears is just flicker.
    if (awaitingKey) return;
    if (loaded && ready.size < rows.length) setCaption("LOADING_WAITING_FOR_PLAYERS", "WAITING FOR OTHER PLAYERS");
    else if (!loaded) setCaption("LOADING_LOADING", "L  O  A  D  I  N  G");
  };

  // The pointer goes away with the menus, and comes back with the match (style.css
  // `body.loading-screen`). Set here rather than at the top of this function so a mount that
  // THROWS — the load failed, the art is missing — leaves the cursor alone rather than taking
  // it away for good; by this line the screen is built and its `dispose` will run.
  document.body.classList.add(LOADING_CURSOR_CLASS);

  return {
    setProgress: (p) => scene.setProgress(p),
    finish(): void {
      loaded = true;
      scene.setProgress(1);
      refreshCaption();
    },
    waitForKey(): Promise<void> {
      awaitingKey = true;
      setCaption("LOADING_PRESS_A_KEY", "PRESS ANY KEY TO CONTINUE");
      return new Promise<void>((resolve) => {
        const go = (e: Event): void => {
          // CAPTURE, and swallowed: the match is already standing behind this screen, with its
          // own window-level key handlers live (the HUD's hotkeys, the camera's arrows, F10).
          // The key that dismisses the loading screen is not also a key the game was given.
          e.preventDefault();
          e.stopPropagation();
          stopWaiting?.();
          resolve();
        };
        // "Any key" is what the caption says and what the reference means. The mouse rides
        // along because a browser only sends us keys while the page HAS focus, and a click is
        // both the ordinary way to give it back and what the player will try first.
        window.addEventListener("keydown", go, true);
        window.addEventListener("mousedown", go, true);
        stopWaiting = () => {
          window.removeEventListener("keydown", go, true);
          window.removeEventListener("mousedown", go, true);
          stopWaiting = null;
          awaitingKey = false;
        };
      });
    },
    setPeerReady(peer): void {
      rows.forEach((row, i) => { if (row.slot.peer === peer) ready.add(i); });
      paintReady(screen, ready);
      refreshCaption();
    },
    setMinimapPreview(next): void {
      preview = next;
      if (melee) paintMinimap(screen, info, preview, icons);
    },
    dispose(): void {
      document.body.classList.remove(LOADING_CURSOR_CLASS);
      stopWaiting?.();
      scene.dispose();
      screen.dispose();
    },
  };
}

/**
 * Stretch the blurb's INDENT with the screen.
 *
 * A map author lays the blurb out with leading spaces — the Frozen Throne credits centre their
 * one word under the subtitle with 44 of them — and on this screen that is a POSITION, not type:
 * the box is drawn `xScale` wider than the file says (see the header), while the spaces are set
 * at `scale` like every glyph. So on a wide window the word kept its 4:3 offset inside a box
 * that had grown, and sat well left of the centre it was placed on. The missing width goes in
 * as a first-line `text-indent`, in `em` so `fitBlurb`'s smaller type takes it down with it.
 */
function stretchIndent(s: FdfScreen, text: string): void {
  const el = s.frame("LoadingText");
  const lead = /^[ \t]*/.exec(text)?.[0] ?? "";
  if (!el || !lead) return;
  const box = stretchBox(s.element.clientWidth, s.element.clientHeight);
  const cs = getComputedStyle(el);
  const ctx = document.createElement("canvas").getContext("2d");
  const px = parseFloat(cs.fontSize);
  if (!ctx || !px) return;
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  el.style.textIndent = `${(ctx.measureText(lead).width / px) * (box.xScale - 1)}em`;
}

/**
 * Set the chapter's blurb small enough to clear the load bar — and no smaller.
 *
 * `LoadingText` is the one frame on this screen with a Width and no Height: it wraps to 0.36
 * and is as tall as the wrap makes it, growing DOWN from the subtitle. So its length is the
 * map's business, not the file's, and a wordy chapter runs off the bottom of the picture and
 * through the bar. (`Rise of the Naga`'s five lines are comfortable; there is nothing in the
 * frame definition that says the next one has to be.)
 *
 * The type is stepped down rather than the box clipped, so that "never overlap the bar" and
 * "never lose a word" both hold — and stepped in SMALL increments rather than scaled in one
 * proportional jump, because wrapped text is a staircase in the type size and not a line through
 * the origin: one guess overshoots in whichever direction the last line happens to break. Only
 * past `BLURB_FONT_MIN`, where no size left is worth reading, does the second promise give.
 *
 * It starts from the file's own size on every build, so this only ever costs a chapter that
 * needs it — and a resize re-decides from scratch rather than compounding the last decision.
 */
function fitBlurb(s: FdfScreen): void {
  const el = s.frame("LoadingText");
  if (!el) return;
  const scale = s.element.clientHeight / UI_HEIGHT;

  // The blurb is the LAST thing on the panel — nothing is anchored beneath it — so its box may
  // hug its own type instead of keeping the height the layout measured at the file's size.
  // Both lines matter: without the auto height a smaller font is CENTRED in the old, too-tall
  // box (StandardValueTextTemplate's JUSTIFYMIDDLE) and drifts away from the subtitle above it.
  el.style.height = "auto";
  el.style.alignItems = "flex-start";

  const top = el.getBoundingClientRect().top;
  const room = s.element.clientHeight - (BAR_TOP + BLURB_CLEARANCE) * scale - top;
  if (room <= 0) return; // no room to fit into; leave the file's own size alone

  let size = BLURB_FONT;
  el.style.fontSize = `${size * scale}px`;
  while (el.getBoundingClientRect().height > room && size > BLURB_FONT_MIN) {
    size = Math.max(BLURB_FONT_MIN, size - BLURB_FONT_STEP);
    el.style.fontSize = `${size * scale}px`;
  }
  // Past the floor the box is CLIPPED to the room instead — of the two promises, "the bar is
  // never written over" is the one that has to hold unconditionally, and illegible type would
  // have kept neither. No shipped chapter's blurb gets here (Rise of the Naga's, the longest of
  // them, still fits at the file's own size); a custom campaign's could.
  if (el.getBoundingClientRect().height > room) el.style.height = `${room}px`;
}

/** One notch of `fitBlurb`'s search — small enough that the fitted size is never much under
 *  the largest one that would have fitted, big enough to bottom out in a handful of reflows. */
const BLURB_FONT_STEP = 0.00025;

/** Put the green band on the seats in `ready` and take it off the rest. */
function paintReady(s: FdfScreen, ready: ReadonlySet<number>): void {
  for (let i = 0; ; i++) {
    const band = s.frame(`LoadingPlayerSlotReadyHighlight${i}`);
    if (!band) return;
    band.classList.toggle("fdf-highlight-on", ready.has(i));
  }
}

/**
 * Which picture goes up, in the order the engine settles it:
 *
 *   1. the map's OWN imported model, if it shipped one — a map that imported art means it;
 *   2. the `[LoadingScreens]` row it named (`MapLoadingScreen.screen`) — every campaign
 *      chapter, and any scenario that picked one in the editor;
 *   3. on a map that names neither, the LOCAL player's race — `Load-Multiplayer-Orc` and
 *      friends, `-Random` included, because that screen is about who you are. Not only on a
 *      MELEE map: Bleach vs One Piece is a custom map that names no screen, and the real
 *      1.30.4 client shows it the Human race screen — wearing the map's own picture, because
 *      the map imports its art OVER that screen's four quarter textures
 *      (`UI\Glues\Loading\Multiplayer\Loading-TopLeft.blp`, `…-Human-TopRight.blp`, …). That
 *      is a common way to give a map a loading screen, and it only works if this is the screen
 *      a custom map gets;
 *   4. and failing all of it, the generic screen.
 *
 *  `vfs` has the map's archive layered over the install (main.ts `showLoadingScreen`), so both
 *  the map's own model and its texture overrides are found.
 */
async function chooseBackground(
  vfs: DataSource, info: MapInfo, config: MeleeConfig,
): Promise<{ path: string; sequence: number }> {
  if (info.loading.model && vfs.exists(info.loading.model)) {
    return { path: info.loading.model, sequence: 0 };
  }
  if (info.loading.screen >= 0) {
    const table: LoadingScreenDef[] = await loadLoadingScreens(vfs);
    const def = table[info.loading.screen];
    // The sequence is half the row: one campaign background serves a whole campaign and the
    // clip is what lights up THIS chapter's location on the map (data/loadingScreens.ts).
    if (def && vfs.exists(def.model)) return { path: def.model, sequence: def.sequence };
  }
  const own = modRace(vfs, localSlot(config)?.modRace);
  const skins = own && vfs.rawBytes(WAR3SKINS);
  const art = own && skins && skinValue(parseWar3Skins(decodeGameText(skins)), own.skin, "LoadingMeleeBackground")?.replace(/\.mdl$/i, ".mdx");
  if (art && vfs.exists(art)) return { path: art, sequence: 0 };
  const path = multiplayerLoadingScreen(localRace(config));
  if (vfs.exists(path)) return { path, sequence: 0 };
  return { path: GENERIC_LOADING_SCREEN, sequence: 0 };
}

/** THIS MACHINE's seat. `localPlayer` states it in a LAN match, where every human slot says
 *  `user` and only that field tells two clients apart; single player has one and needs none. */
function localSlot(config: MeleeConfig): SlotConfig | undefined {
  return config.localPlayer !== undefined
    ? config.slots.find((s) => s.id === config.localPlayer)
    : config.slots.find((s) => s.controller === "user");
}

/** The race the melee screen wears: this machine's own. `random` is a screen of its own —
 *  the art is a question mark, not a rolled race, because the roll is the match's secret. */
function localRace(config: MeleeConfig): Race {
  return localSlot(config)?.race ?? "random";
}

/** One line of the roster: a player, or the heading over a team's run of them. */
interface RosterRow {
  slot: SlotConfig;
  /** The team this row opens, when it is the first of that team — else null. */
  heading: number | null;
}

/**
 * The roster, grouped by TEAM in team order — which is how the reference lists it, under
 * "Team 1" / "Team 2" headings.
 *
 * Only SEATED players are on it: a map's neutral and rescuable players ride in the config
 * (see MapInfo.neutralPlayers) and are nobody's seat, so the reference shows no row for them
 * any more than the lobby does.
 */
function rosterRows(config: MeleeConfig): RosterRow[] {
  const seated = config.slots.filter((s) => s.controller === "user" || s.controller === "computer");
  const teams = [...new Set(seated.map((s) => s.team))].sort((a, b) => a - b);
  const out: RosterRow[] = [];
  for (const team of teams) {
    let first = true;
    for (const slot of seated.filter((s) => s.team === team)) {
      out.push({ slot, heading: first ? team : null });
      first = false;
    }
  }
  // A one-team map is not a team game, and the reference prints no heading over a roster that
  // has nothing to divide (a melee map's forces are one nameless force — MapInfo.forces).
  return teams.length > 1 ? out : out.map((r) => ({ ...r, heading: null }));
}

/** Loading.fdf plus a stamped `LoadingPlayerSlot` per player in the melee panel's container. */
function buildLoadingRoot(lib: FdfLibrary, rows: RosterRow[], melee: boolean, gameType: boolean, author: boolean): FdfFrame {
  const root = lib.resolveRoot("Loading");
  if (!root) throw new Error("Loading.fdf: no Loading frame");
  if (melee) adopt(root, "LoadingMeleePlayerContainer", buildRoster(lib, rows));
  // "Created by: …" (src/overrides/ui/Loading.fdf). Under the picture — or, on a melee map, under
  // the "Game Type:" rows that stand there, and flush left as they are.
  const by = melee && author ? lib.resolveRoot("LoadingMapAuthor") : null;
  if (by) {
    if (gameType) {
      setProp(by, "SetPoint", [arg("TOP"), str("LoadingMeleeGameTypeValue"), arg("BOTTOM"), num(0), num(-0.008)]);
      setProp(by, "FontJustificationH", [arg("JUSTIFYLEFT")]);
    }
    adopt(root, "LoadingMeleePanel", [by]);
  }
  // The file's own `SetPoint BOTTOM, "Loading", BOTTOM, 0.0, 0.057`, dropped by the caps
  // correction — see BAR_TEXT_NUDGE.
  setProp(findFrame(root, "LoadingBarText"), "SetPoint", [
    arg("BOTTOM"), str("Loading"), arg("BOTTOM"), num(0), num(0.057 - BAR_TEXT_NUDGE),
  ]);
  return root;
}

/**
 * The player rows, stacked and CENTRED on the container's anchor.
 *
 * `LoadingMeleePlayerContainer` declares a Width and no Height and anchors its own LEFT point
 * — a zero-height line the engine hangs the roster off — so the block is centred on it rather
 * than hung from a top edge. That is what keeps a two-player game and an eight-player one both
 * sitting in the middle of the panel the background art paints.
 */
function buildRoster(lib: FdfLibrary, rows: RosterRow[]): FdfFrame[] {
  const slot = lib.resolveRoot("LoadingPlayerSlot");
  if (!slot) return [];
  const height = rows.reduce((h, r) => h + ROW_PITCH + (r.heading === null ? 0 : HEADING_PITCH), 0);

  const built: FdfFrame[] = [];
  let y = 0;
  rows.forEach((row, i) => {
    if (row.heading !== null) {
      const label = lib.resolveRoot("StandardLabelTextTemplate");
      if (label) {
        label.name = `LoadingTeamLabel${i}`;
        setProp(label, "Width", [num(0.2)]);
        setProp(label, "Height", [num(HEADING_PITCH)]);
        place(label, height / 2 - y);
        built.push(label);
        y += HEADING_PITCH;
      }
    }
    // Every child of the row anchors to the row BY NAME, so each copy has to carry its own
    // names or all eight rows chain off the last one's widgets (see cloneNamespaced).
    const clone = cloneNamespaced(slot, String(i));
    place(clone, height / 2 - y);
    built.push(clone);
    y += ROW_PITCH;
  });
  return built;

  function place(f: FdfFrame, dy: number): void {
    setProp(f, "SetPoint", [
      arg("TOPLEFT"), str("LoadingMeleePlayerContainer"), arg("LEFT"), num(0), num(dy),
    ]);
  }
}

/** Everything this screen prints, by frame name — see the `textOverrides` note at the mount. */
function captions(
  opts: LoadingScreenOptions, rows: RosterRow[], melee: boolean, text: Strings,
): Record<string, string> {
  const { info, config } = opts;
  // The bar's caption is the FDF's own `Text "LOADING_LOADING"` — stated here anyway so that
  // the one caption that CHANGES is owned by the overrides from the first build (`setCaption`).
  const bar = { LoadingBarText: text("LOADING_LOADING", "L  O  A  D  I  N  G") };
  if (!melee) {
    // The custom panel: the three lines the MAP carries, with the campaign index's title
    // winning where it has one, and the map's own name standing in for a scenario that
    // filled none of them. ONLY none of them: the Frozen Throne credits fill the subtitle and
    // the blurb and leave the title empty, and the real client shows it empty — its map name
    // ("The Frozen Throne Credits") stood in over "The Frozen Throne" as a line it never has.
    const subtitle = opts.subtitle || info.loading.subtitle;
    const untitled = subtitle || info.loading.text.trim() ? "" : info.name;
    return {
      ...bar,
      LoadingTitleText: opts.title || info.loading.title || untitled,
      LoadingSubtitleText: subtitle,
      LoadingText: info.loading.text,
    };
  }
  const out: Record<string, string> = {
    ...bar,
    LoadingMeleeMapName: config.mapName ?? info.name,
    LoadingMeleeGameTypeValue: gameType(rows, text),
  };
  // The author's own colour codes go: the name is gold and nothing else. No author, no line.
  const author = stripMarkup(info.author).replace(/\s+/g, " ").trim();
  if (author) out.LoadingMapAuthor = text("CREATED_BY", "Created by: %s").replace("%s", () => `|c${AUTHOR_GOLD}${author}|r`);
  // The names the MATCH will use, letter for letter — a computer as its lobby row read
  // ("Computer+ (Insane)", never a bare "Computer"), and twin names numbered exactly as the
  // owner line and chat number them. The bench goes in too, though it is never listed here,
  // because it takes part in that numbering (see `playerLabels`).
  const names = playerLabels(config.slots, info.isMelee, config.observers);
  // The player-colour dot the in-game chat puts in front of a name (game/chat.ts
  // `CHAT_PLAYER_DOT`), under the same rule: only with more than two players, since with one
  // opponent there is nobody to tell apart. The roster lists seated players only, so no
  // observer or referee ever wears one.
  const dotted = rows.length > 2;
  rows.forEach((row, i) => {
    if (row.heading !== null) {
      out[`LoadingTeamLabel${i}`] = text("TEAM_FORMAT", "Team %d").replace("%d", String(row.heading + 1));
    }
    const name = names.get(row.slot.id) ?? `${text("PLAYER", "Player")} ${row.slot.id + 1}`;
    // The lobby's colour, which is the one `SetPlayerColor` gives the seat at match start —
    // absent reads as the slot's own index (SlotConfig.color).
    const dot = dotted ? teamColorHex(opts.vfs, row.slot.color ?? row.slot.id) : null;
    out[`LoadingPlayerSlotName${i}`] = dot ? `|c${dot}${CHAT_PLAYER_DOT}|r ${name}` : name;
    out[`LoadingPlayerSlotRace${i}`] = modRace(opts.vfs, row.slot.modRace)?.label ?? RACE_LABEL[row.slot.race];
    // LoadingPlayerSlotLevel is the ladder level Battle.net puts beside a name. A local game
    // has no ladder, so it stays empty — as it does in the real client's local games.
  });
  return out;
}

/**
 * The map's own minimap image (war3mapMap.blp) with the lobby's own glyphs stamped on it — a
 * ball on every gold mine, a house on every neutral building the unit table marks as worth
 * visiting, and each start location as a cross in that player's colour (world/mapPreview.ts).
 * The reference's loading screen carries the same three, and it is the same drawing code the
 * Custom Game screen's preview uses, because it is the same picture.
 *
 * Painted onto the frame rather than declared as a sprite: the picture is bytes out of the MAP
 * archive, not a path in the install, so it cannot ride in on `mountFdfScreen`'s `sprites`.
 */
function paintMinimap(
  s: FdfScreen, info: MapInfo, preview: MapPreview | null, icons: MinimapIcons | null,
): void {
  // The map's own PREVIEW picture wins over its minimap when it ships one (MapInfo.previewImage):
  // a poster, so no markers go on it.
  const poster = info.previewImage ? tgaToCanvas(info.previewImage) : null;
  const art = poster ?? (info.minimap ? blpToCanvas(info.minimap) : null);
  const box = s.frame("MinimapImage");
  if (!art || !box) return;
  if (!poster && preview && icons) drawPreviewMarkers(art, info, preview, icons);
  // On BLACK, as the game draws it: a map that is not square leaves the rest of its minimap
  // transparent, and the loading art showed through the bars.
  box.style.background = `url(${art.toDataURL()}) 0 0/100% 100% no-repeat #000`;
}

/** A GlobalStrings lookup with a literal to fall back on. */
type Strings = (key: string, fallback: string) => string;

/** `FdfLibrary.string` answers with the KEY itself when it has no such entry; this answers
 *  with something printable instead. */
function string(lib: FdfLibrary, key: string, fallback: string): string {
  const value = lib.string(key);
  return value === key ? fallback : value;
}

/**
 * What the "Game Type:" line reads.
 *
 * The field exists for Battle.net, where it names the ladder type, and the three names it can
 * take are all in the game's own GlobalStrings — `ONE_ON_ONE`, `FREE_FOR_ALL`, `MELEE`. A local
 * game has no ladder to ask, so the SEATING answers instead: two players on two sides is a
 * one-on-one, three or more each on their own side is a free-for-all, and anything with a team
 * in it is melee. (Only a melee map ever shows this line at all — a scenario gets the custom
 * panel, which has no such row.)
 */
function gameType(rows: RosterRow[], text: Strings): string {
  const teams = new Set(rows.map((r) => r.slot.team)).size;
  if (rows.length === 2 && teams === 2) return text("ONE_ON_ONE", "One on One");
  if (teams === rows.length && rows.length > 2) return text("FREE_FOR_ALL", "Free For All");
  return text("MELEE", "Melee");
}
