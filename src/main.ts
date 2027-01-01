// First of all on Android: the native bridge (`window.ow3native`) every later module reads.
import "./platform/android";
import "./render/frameCap"; // first: the desktop app's 300 fps cap patches requestAnimationFrame
// …or, in a HEADLESS instance (a hidden window of the test tool), a timer replaces it outright.
import "./headless/pump";
// The shared UI kit (packages/ui) first, so the game's own sheet can lay its pieces out.
import "@openwar3/ui/fonts.css";
import "@openwar3/ui/ui.css";
import "./style.css";
// First, so its capture listener is the page's first: Alt+Enter must reach nothing else.
import "./ui/fullscreen";
// …then the touch layer, which must stop a finger's own pointer events before any other module's
// capture listener reads them as the mouse (ui/touchControls.ts).
import "./ui/touchControls";
// …and the player's own general keys, turned into the game's ahead of everything that reads one.
import "./ui/generalKeyInput";
// …and before any button exists: a press is the left button's (`ow3-alt-press`).
import "./ui/primaryPress";
// …and no picture, link or text can be dragged off the page.
import "./ui/noDrag";
import "./net/wordLists"; // what a multiplayer name and a chat line may say
import { AssetResolver } from "./assets/resolver";
import { decodeBlp } from "./assets/blp";
import { mountMainMenu } from "./ui/mainMenu";
import { mountFdfMainMenu } from "./ui/fdfMainMenu";
import { mountSinglePlayerMenu, singlePlayerSides } from "./ui/fdfSinglePlayerMenu";
import { mountSkirmish } from "./ui/fdfSkirmish";
import { mountCampaignScreen, type CampaignScreenState } from "./ui/fdfCampaign";
import { movieAvailable, playMovie } from "./ui/moviePlayer";
import { mountCustomCampaignScreen } from "./ui/fdfCustomCampaign";
import { mountViewReplayScreen, replayMapPath } from "./ui/fdfViewReplay";
import { replayBoot, replayBridge } from "./replayBoot";
import { headlessBoot } from "./headlessBoot";
import { headlessBridge } from "./headless/bridge";
import { patchLevel, setPatchLevel } from "./patches";
import { decodeReplay, fnv64, type Replay, type ReplayView } from "./game/replay";
import { replaySink } from "./game/replaySink";

/** OpenWar3's version, from package.json (vite.config.ts `define`). */
declare const __OW3_VERSION__: string;
declare const __OW3_COMMIT__: string;
declare const __OW3_SIM_FINGERPRINT__: string;
import { decodeSave, encodeSave, saveIncompatibility, SAVE_FORMAT, SAVE_GAME_VERSION, type LoadableSave, type SaveHeader } from "./game/save/saveFile";
import { ReplayKeyframes } from "./game/replayKeyframes";
import { saveSink } from "./game/save/saveSink";
import { mountLoadSavedGameScreen } from "./ui/fdfLoadSavedGame";
import { chapterFile } from "./data/cheats";
import { creditsMap, loadCampaigns, type Campaign, type CampaignEntry } from "./data/campaigns";
import {
  customCampaignKey, isCampaignFile, loadCampaignPresets, openCustomCampaign, setActiveCampaign,
  type CampaignPresets, type CustomCampaign,
} from "./data/customCampaigns";
import { edition, isRoc, setGame, setMapDataSet, type Edition } from "./data/edition";
import { gameHeader, gameOf, playedGame, sameGame } from "./mods/games";
import { modRaces } from "./mods/races";
import {
  isCampaignOpen, loadDifficulty, markMissionComplete, saveDifficulty, type Difficulty,
} from "./data/campaignProgress";
import { mountLanScreen, observerSeats, savedPlayerName, toConfig } from "./ui/fdfLan";
import { localMapPath } from "./assets/downloadedMaps";
import { mountLanCreateScreen } from "./ui/fdfLanCreate";
import { mountLanLobbyScreen } from "./ui/fdfLanLobby";
import { LanLobby } from "./net/lobby";
import { watchOnlineErrors } from "./net/onlineReports";
import { installId } from "./game/replayUpload";
import { OFFICIAL_SERVERS } from "./net/officialServer";
import { observerSlots } from "./net/lobbySetup";
import type { AdvancedOptions } from "./net/advancedOptions";
import { WebSocketTransport } from "./net/transport";
import { confirmNativeRenderer, exitApp, isAndroidApp, isDesktopApp, onServersFound, onShellClosing } from "./assets/nativeInstall";
import { watchForUpdates } from "./ui/updatePrompt";
import { gpuToJudge, maybeAskWeakGpu } from "./ui/weakGpu";
import { startGamepad } from "./ui/gamepad";
import { mountOptions } from "./ui/fdfOptions";
import { applyAudioOptions, loadOptions, sliderGain } from "./data/options";
import { activeProfile, profilePlayerName } from "./data/profiles";
import { applyVideoOptions } from "./render/videoQuality";
import { applyHealthBarOptions } from "./render/worldOverlays";
import { applyHotkeyOptions } from "./data/hotkeys";
import { applyRangeIndicatorOptions } from "./game/rangeIndicator";
import { applyScrollOptions } from "./render/scrollOptions";
import { applyHudOptions } from "./ui/hudLayout";
import { applyVoiceOptions, setMenuVoiceHost, voiceHear, voicePrerollState, voiceSay } from "./voice/control";
import { forgetOldVoiceModels } from "./voice/model";
import { makeMenuVoiceHost } from "./voice/menu";
import { GlueManager, WORLD_FADE_MS, type GlueScreenDef } from "./ui/glue";
import { mountLoadingScreen, type LoadingScreen } from "./ui/loadingScreen";
import { mountScoreScreen, scoreScreenMusic } from "./ui/scoreScreen";
import type { ScoreTable } from "./game/scoreTable";
import { mountLoadGate, type GateLoad } from "./ui/gate";
import { mountNoWebgl } from "./ui/noWebgl";
import { probeWebgl } from "./render/webglSupport";
import { setFdfClickSound, type FdfScreen } from "./ui/fdf/render";
import { GlueAudio } from "./ui/glueAudio";
import { SoundBoard } from "./audio/sounds";
import type { DataSource } from "./vfs/types";
import type { MeleeConfig, SlotConfig } from "./ui/lobby";
import { RulesThread } from "./rules/rulesThread";
import { mobilePerf } from "./render/mobilePerf";
import { resolveRace } from "./data/races";
import { mountedInstall } from "./vfs/loader";
import { readMapInfo, readMapPreviewBytes } from "./ui/mapBrowser";
import { showGlueDialog } from "./ui/glueDialog";
import { startsExplored } from "./world/mapKind";
import type { MapPreview } from "./world/mapPreview";
import { RECONNECT_UNSUPPORTED, supportsReconnect } from "./world/reconnect";
import { parseMapInfo, type MapInfo, type NeutralPlayer, type PlayerSlot } from "./world/mapInfo";
import { TerrainScene } from "./render/scene";
import { buildTerrainMesh } from "./render/terrainMesh";
import { makePlaceholderTerrain } from "./world/placeholderTerrain";
import { loadMapBytes } from "./world/map";
import { readMapBytes } from "./vfs/mapArchive";
import { LayeredDataSource } from "./vfs/layered";
import { MpqDataSource } from "./vfs/mpq";
import { RECOMMENDED_INSTALL } from "./vfs/version";
import { ModelViewerScene, type SequenceInfo } from "./render/modelViewer";
import { MapViewerScene, lastRecordedReplay, randomSeed } from "./render/mapViewer";
import { matchLinkFrom, type MatchLinkSetup } from "./game/matchLink";
import { LoadGate } from "./game/loadGate";
import { MenuScene } from "./render/menuScene";
import { applyMenuCursor } from "./ui/cursor";
import { applyGameFont } from "./ui/gameFont";
import { setGameTipSkin } from "./ui/gameTip";
import { setContextMenuSkin } from "./ui/contextMenu";
import { tooltipSkinVars } from "./ui/hud";
import { blpToCanvas } from "./render/blputil";

// Entry point (plan §6). WebGL scenes, one visible at a time:
//   #menubg — the animated main-menu glue scene (issue #54), behind the FDF menu
//   #bg     — Phase 2 placeholder terrain (WebGL2), the zero-asset fallback
//   #model  — Phase 3 single animated MDX unit (mdx-m3-viewer)
//   #map    — authentic full map + our sim (War3MapViewer)
// Boot shows nothing (an empty black background under the load gate) until the game
// files are imported — the menu's 3D scene is one of those files.
const bgCanvas = document.getElementById("bg") as HTMLCanvasElement;
const menuBgCanvas = document.getElementById("menubg") as HTMLCanvasElement;
const modelCanvas = document.getElementById("model") as HTMLCanvasElement;
// Not `const`: each match gets a canvas of its own, and leaving one replaces this
// (see `freshMapCanvas`).
let mapCanvas = document.getElementById("map") as HTMLCanvasElement;
// The loading screen (issue #78): its art canvas and the layer its DOM goes in. Not part of
// `show()`'s one-at-a-time set — it is up over the top of whichever of those is mid-swap,
// which is the whole point of it — and not inside `#ui`, which a match re-boxes to the
// game frame while this is still on screen (see index.html).
const loadingCanvas = document.getElementById("loading") as HTMLCanvasElement;
const loadingLayer = document.getElementById("loading-layer") as HTMLElement;
const ui = document.getElementById("ui") as HTMLElement;

// The Video panel, before anything can be drawn or loaded (render/videoQuality.ts). It goes
// HERE, at module scope, rather than beside the audio applier down in the gate: texture quality
// is read as a texture is uploaded, so a setting applied after the first viewer exists would
// miss everything that viewer had already loaded.
const bootOptions = loadOptions();
applyVideoOptions(bootOptions);
// …and the Gameplay panel's two health-bar rows (issue #141), which the world overlays read
// live. Here beside the video half so a match started straight off a deep link is already
// wearing the player's committed settings.
applyHealthBarOptions(bootOptions);
// …and the panel's "Hotkeys:" row (issue #142), which the HUD's key handler reads live.
applyHotkeyOptions(bootOptions);
// …and its "Show range indicators" box, which the match's ground overlay reads every frame.
applyRangeIndicatorOptions(bootOptions);
// …and its two scroll sliders, which the camera reads every frame (render/scrollOptions.ts).
applyScrollOptions(bootOptions);
// …and the bottom console's two rows, "HUD Sidepanels" and "HUD Scale".
applyHudOptions(bootOptions);
// …and "Voice Control", whose push-to-talk key is only read while it is ticked (src/voice/).
applyVoiceOptions(bootOptions);
// …and the menus' half of it: every glue screen and in-game panel, read off the page when "." is
// held (src/voice/menu.ts).
setMenuVoiceHost(makeMenuVoiceHost());
// The first Voice Control's Vosk model (~70 MB in IndexedDB) is replaced by Whisper's: freed.
forgetOldVoiceModels();

const resolver = new AssetResolver(null);

// Placeholder terrain is now only the zero-asset map fallback, not the menu background — the
// menu uses the real MainMenu3D glue scene once loaded. Built on FIRST USE, never at module load:
// its constructor throws without WebGL2, and a throw up here kills the whole module before the
// load gate mounts — a machine whose GPU is blocklisted (a VM, Xvfb, an old driver) then gets a
// blank window and no word of why, which is how the AppImage catalog's test saw the game
// (AppImage/appimage.github.io#10203).
let terrain: TerrainScene | null = null;
function placeholderTerrain(): TerrainScene {
  if (!terrain) {
    terrain = new TerrainScene(bgCanvas);
    terrain.setTerrain(buildTerrainMesh(makePlaceholderTerrain()));
    terrain.setDoodads([]);
  }
  return terrain;
}

let modelScene: ModelViewerScene | null = null;
let mapScene: MapViewerScene | null = null;
let menuScene: MenuScene | null = null;
let menuDebug: { dispose(): void } | null = null;
// The page's audio. Built once the archives are mounted (every sound is read out of them)
// and handed on to the match, so the menu and the game share one AudioContext.
let sounds: SoundBoard | null = null;
/** A HEADLESS instance (src/headlessBoot.ts): one match, nothing drawn, nothing heard, no menus. */
const HEADLESS = headlessBridge() !== null;
/** …and what it is told when its match leaves by itself (the map's EndGame). */
let headlessExit: (() => void) | null = null;
let glueAudio: GlueAudio | null = null;
let meleeConfig: MeleeConfig | null = null; // consumed by the melee initializer (next)
// The LIVE match's end of the wire, held here because the match outlives the screen that
// assembled it and something has to close it when the match ends (docs/multiplayer.md F4).
let matchLink: MatchLinkSetup | null = null;
let installMaps: Map<string, File> = new Map(); // the install's Maps\ folder (Custom Game)
let installCampaigns: Map<string, File> = new Map(); // …and its Campaigns\*.w3n (Custom Campaign)
let installFlavour = ""; // which game files are mounted (vfs/loader.ts `flavour`)

// The glue-screen stack (issue #61): main menu → Single Player → Custom Game, each
// leaving and arriving the way the reference does.
const glue = new GlueManager(null);

type Which = "none" | "menubg" | "bg" | "model" | "map";
function show(which: Which): void {
  menuBgCanvas.hidden = which !== "menubg";
  bgCanvas.hidden = which !== "bg";
  modelCanvas.hidden = which !== "model";
  mapCanvas.hidden = which !== "map";
  if (which !== "menubg") menuScene?.stop();
  if (which !== "bg") terrain?.stop();
  if (which !== "model") modelScene?.stop();
  if (which !== "map") mapScene?.stop();
}

/** Show the animated main-menu 3D scene behind the menu (built on first use). Falls
 *  back to an empty background if the glue model is missing/fails to load. */
async function showMenuBackground(vfs: DataSource | null): Promise<void> {
  if (!vfs) { show("none"); return; }
  try {
    if (!menuScene) {
      menuScene = new MenuScene(menuBgCanvas, vfs);
      // The panel chrome's slide carries its own whooshes as SND events keyed into the clip
      // (ui/glueAudio.ts) — play them as they come due.
      menuScene.onSound = (code) => glueAudio?.event(code);
      await menuScene.load();
    }
    show("menubg");
    menuScene.start();
    glueAudio?.start(); // the main-screen theme + the wind under it
    // Opt-in on-screen framing controls (?menudebug) — tune the camera/panel, then
    // "Log values" to print numbers to bake into MenuScene.tuning.
    if (menuScene && !menuDebug && new URLSearchParams(location.search).has("menudebug")) {
      const { mountMenuDebug } = await import("./ui/menuDebug");
      menuDebug = mountMenuDebug(ui, menuScene);
    }
  } catch (err) {
    console.warn("[OpenWar3] main-menu 3D scene unavailable:", err);
    show("none"); // empty background
  }
}

/** Load a map's bytes into the right scene (authentic with an install, else placeholder). */
async function enterMap(bytes: Uint8Array, name: string): Promise<string> {
  const vfs = resolver.installSource;
  document.body.classList.add("in-game"); // hide the main-menu panel over the map
  if (vfs) {
    show("map");
    if (!mapScene) mapScene = await MapViewerScene.create(mapCanvas, vfs, sounds);
    if (HEADLESS) mapScene.setHeadless(true); // before `start` (MapViewerScene.headless)
    // F10 → End Game, or a Quit button — with the score table when the game it leaves is OVER.
    // …except in a REPLAY WINDOW (src/replayBoot.ts), which has no menu to go back to: leaving
    // the replay closes the window.
    mapScene.onExit = (scores) => (HEADLESS ? headlessExit?.() : replayBridge() ? replayBridge()!.exit() : exitToMenu(scores));
    // A campaign chapter is completed when its script declares the local player the winner —
    // that, and only that, opens the next one.
    mapScene.onLocalVictory = () => {
      if (pendingCampaign) markMissionComplete(pendingCampaign.key, pendingCampaign.index);
    };
    // …and the chapter's own "and now play THIS": `ChangeLevel`, which the victory dialog's
    // Continue button reaches whenever the map named a next level (see changeLevel below).
    mapScene.onChangeLevel = (path) => void changeLevel(path);
    mapScene.chapterMap = async (race, level) => {
      if (!campaigns.length && resolver.installSource) campaigns = await loadCampaigns(resolver.installSource);
      return chapterFile(campaigns, race, level);
    };
    // …and `ForceCampaignSelectScreen`: this chapter ends on the list of campaigns (exitToMenu).
    mapScene.onCampaignSelect = () => { campaignSelectForced = true; };
    // …and the defeat dialog's Restart, which plays THIS map again.
    mapScene.onRestart = (difficulty) => void restartMatch(difficulty);
    // The F10 menu's Save Game / Load Game (issue #159). A replay window has neither.
    if (!replayBridge()) {
      mapScene.onSaveGame = async (name) => void (await saveCurrentGame(name));
      mapScene.onLoadGame = (name) => void loadOrExplain(name);
    }
    mapScene.loadMap(bytes);
    mapScene.start();
    return `${name} — authentic render (textures & models stream in)`;
  }
  show("bg");
  const { terrain: data, doodads } = loadMapBytes(bytes, name);
  const scene = placeholderTerrain();
  scene.setTerrain(buildTerrainMesh(data));
  scene.setDoodads(doodads);
  scene.start();
  return `${name}: placeholder terrain (import an install for authentic assets)`;
}

// --- the glue screens (issue #61) -------------------------------------------------
//
// Each is a GlueScreenDef: which chrome the panel model wears, and how to build the DOM.
// GlueManager runs the transition between them (every button goes disabled → contents fade
// out and the panel slides away → beat → the next panel drops in and its contents fade up),
// all of it timed off the chrome's own Birth/Death clips.

function mainMenuScreen(vfs: DataSource): { chrome: "MainMenu"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "MainMenu",
    mount: async () => {
      afterMatch = null;
      const screen = await mountFdfMainMenu(ui, vfs, {
        onSinglePlayer: () => void glue.goTo(singlePlayerScreen(vfs)),
        onGame: (edition, mod) => void switchGame(vfs, edition, mod),
        onLan: () => void glue.goTo(lanScreen(vfs)),
        onOptions: () => void glue.goTo(optionsScreen(vfs)),
        onCredits: () => void startCredits(vfs),
        onQuit: () => void quitGame(),
      });
      void offerReconnect(vfs);
      return screen;
    },
  };
}

/** A reconnect prompt is being asked (or the relay asked whether to put one up) — once at a time. */
let reconnectAsking = false;

/**
 * "Reconnect?" — asked on the MAIN MENU of a player who was thrown out of a LAN game that may
 * still be holding their seat (docs/multiplayer.md "A player who drops"): the game crashed, the
 * window was killed, or the wire would not come back inside the match's own countdown. In a TEAM
 * game the host holds such a seat for the relay's whole hold (server/rooms.mjs HOLD_MS), so there
 * is a game to go back to; the relay is asked first (`probeSeat`) and nothing is shown when it
 * says no — a 1v1 is decided the moment its countdown runs out.
 *
 * Yes loads the map as that client and walks back into the seat once it stands (`startGame`'s
 * `rejoin`). No is a LEAVE, said to the room now (`abandonSeat`) rather than left to the hold —
 * the player's team learns at once that nobody is coming. Asked in the game's own message box,
 * like the update prompt; the words are ours, since the game has no reconnect to word.
 *
 * Only a melee map or one of Blizzard's own can be come back to (world/reconnect.ts). Thrown out
 * of a game on any other, the player is told so instead of asked — for as long as that game is
 * still going, seat held or not, since its host lets the seat go at the end of the countdown.
 */
async function offerReconnect(vfs: DataSource): Promise<void> {
  if (reconnectAsking || matchLink) return;
  const lobby = new LanLobby(() => new WebSocketTransport());
  lobby.clientInfo = clientInfo();
  const session = lobby.pendingMatch();
  if (!session?.match) return;
  reconnectAsking = true;
  try {
    try {
      await lobby.connect(session.match.url);
    } catch {
      lobby.forgetMatch(); // its relay is gone, and the game with it
      return;
    }
    const leftMs = await lobby.probeSeat();
    const { start, peer, hostPeer } = session.match;
    // Where the map is HERE — the host's path, or the copy a download left in Maps\Download\.
    const path = localMapPath(installMaps, start.mapPath);
    const info = path ? await readMapInfo(editionMaps(), path) : null;
    if (info && !supportsReconnect(info) && (leftMs || lobby.matchStillOpen())) {
      lobby.abandonSeat(); // still inside the countdown: the room need not wait it out
      setTimeout(() => lobby.close(), 150); // …once the frame has left (as the No below)
      await new Promise<void>((resolve) => {
        void showGlueDialog({
          container: ui, vfs, buttons: "ok", dimmed: true, text: RECONNECT_UNSUPPORTED,
          onConfirm: resolve, onCancel: resolve,
        });
      });
      return;
    }
    if (!leftMs) {
      lobby.forgetMatch();
      lobby.close();
      return;
    }
    // The time the relay will still hold the seat, counted down in the prompt itself — the same
    // clock the players still in the match are reading "Time to reconnect" off. At zero the seat
    // is gone, and so is the question.
    const deadline = performance.now() + leftMs;
    const secondsLeft = (): number => Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    const timeLine = (n: number): string => `Time to reconnect ${n}s...`;
    let ticker: ReturnType<typeof setInterval> | null = null;
    const yes = await new Promise<boolean | null>((resolve) => {
      void showGlueDialog({
        container: ui, vfs, buttons: "yesno", dimmed: true,
        text: `Disconnected from |cffffcc00${start.mapName ?? "a LAN game"}|r|n|n${timeLine(secondsLeft())}|n|nReconnect?`,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      }).then((dialog) => {
        // The FDF painted the message once; the number in it is rewritten where it stands.
        const text = dialog.frame("DialogText");
        ticker = setInterval(() => {
          const n = secondsLeft();
          if (text) {
            const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (node.textContent?.includes("Time to reconnect")) node.textContent = node.textContent.replace(/\d+s\.\.\./, `${n}s...`);
            }
          }
          if (n <= 0) {
            dialog.close();
            resolve(null);
          }
        }, 250);
      });
    });
    if (ticker !== null) clearInterval(ticker);
    if (yes === null) {
      lobby.forgetMatch(); // the relay has let the seat go
      lobby.close();
      return;
    }
    if (!yes) {
      lobby.abandonSeat();
      // A beat for the frame to leave before the socket does (as `onShellClosing`).
      setTimeout(() => lobby.close(), 150);
      return;
    }
    if (!info) {
      lobby.abandonSeat(); // the map is not in this install any more: there is no way back in
      lobby.close();
      return;
    }
    lobby.handOff();
    const link = matchLinkFrom(lobby, false, start.slots, peer, hostPeer, observerSeats(start));
    void startGame(mapFileFor(path!), info, toConfig(start, peer, startsExplored(info.classification.flags)), link, lobby, path!);
  } finally {
    reconnectAsking = false;
  }
}

/**
 * The main menu's edition button: Reign of Chaos ↔ The Frozen Throne (docs/editions.md), or a
 * whole-game mod in its place (ui/gameSwitch.ts).
 *
 * The whole menu fades to black as it stands; under the black the edition flips — which re-points
 * every object table (src/vfs/edition.ts) and every versioned war3skins key — the 3D scene, both
 * panel models and the logo are reloaded as the other edition's, the glue theme and wind swap, and
 * everything this module remembered about the other edition's campaigns is dropped. The new main
 * menu then arrives on its own chrome Birth as the black lifts.
 */
async function switchGame(vfs: DataSource, to: Edition, mod: string | null): Promise<void> {
  if (to === edition() && mod === (playedGame()?.id ?? null)) return;
  await glue.crossWorlds(async () => {
    setGame(to, mod);
    dressPage(vfs); // a mod may bring its own hand and panels
    campaigns = [];
    campaignState = null;
    await menuScene?.reloadEdition();
    glueAudio?.swapEdition();
  }, mainMenuScreen(vfs));
}

/** How long a browser gets to act on `window.close()` before the menu is given back. */
const QUIT_REFUSED_MS = 500;

/**
 * The main menu's Quit: picture and sound fade out together, at the edition switch's pace, and
 * only then does the program close. (The in-game "Exit Program" closes at once and does not come
 * through here.)
 *
 * It leaves through the shell's own exit (`exitApp`): a WebView ignores `window.close()`, so on
 * Android the button did nothing until it asked the bridge (`App.exitApp`). A browser may refuse
 * too — a page can only close a tab a script opened — and there the menu comes back, rather than
 * leaving the player on a black, silent page.
 */
async function quitGame(): Promise<void> {
  if (!(await glue.fadeAway(() => sounds?.fadeOutput(WORLD_FADE_MS)))) return;
  exitApp();
  if (isDesktopApp()) return; // the shell is closing; stay black until the window goes
  await new Promise((r) => setTimeout(r, QUIT_REFUSED_MS));
  sounds?.restoreOutput();
  await glue.fadeBack();
}

/** The install's maps the current edition can open. A Reign of Chaos client never could read a
 *  `.w3x` — that extension IS the expansion's map format — so its lists offer the `.w3m`s only. */
function editionMaps(): Map<string, File> {
  if (!isRoc()) return installMaps;
  return new Map([...installMaps].filter(([path]) => !/\.w3x$/i.test(path)));
}

/** The Options screen (issue #81), built from the game's own OptionsMenu.fdf. Its chrome is
 *  the panel model's own "Options" sequence triple. OK/Cancel both return to the main menu;
 *  the live SoundBoard is handed in so the Sound panel is audible as it's dragged. */
function optionsScreen(vfs: DataSource): { chrome: "Options"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "Options",
    mount: () => mountOptions(ui, vfs, {
      sounds,
      onClose: () => void glue.goTo(mainMenuScreen(vfs)),
      // Picking a category swings the left-hand settings frame away and back — its Death and
      // its Birth, the same two clips a screen change plays (ui/fdfOptions.ts).
      swapPanel: () => menuScene?.replayPanel("left") ?? { death: 0, birth: 0 },
    }),
  };
}

// --- the LAN screens (issue #77) ---------------------------------------------------
//
// Three screens over ONE relay connection: the game list (LocalMultiplayerJoin.fdf), the
// create screen that picks a map (LocalMultiplayerCreate.fdf), and the game LOBBY every
// player ends up in (GameChatroom.fdf). The connection is held HERE rather than by any of
// them, because it has to survive the transitions between them — and because at Start it is
// handed to the match, which outlives all three (LanLobby.handOff).

/** The live relay connection, and the promise that says whether it came up. Null while we
 *  are nowhere near the LAN screens. */
let lan: { lobby: LanLobby; connected: Promise<void>; stopListening: () => void } | null = null;

// The desktop window closing (Alt+F4, the X, Exit Program) is a CHOSEN departure: say `leave`
// on the way out, or the room hears a dropped connection and stops behind "Waiting for
// players..." for a player who is not coming back (docs/multiplayer.md "A player who drops").
// The match's wire if there is one, else the LAN screens'; then a beat for the frame to leave
// before the shell is told it may close the window.
//
// In a match, Alt+F4 or the X only ASKS: the game's Exit Program box comes up over it and the window
// stays (MapViewerScene.askExitProgram). Its Exit Program button is a close that is sure of itself.
onShellClosing(async (ask) => {
  if (ask && mapScene?.askExitProgram()) return false;
  // The match's replay first — it is written to disk, and a LAN host's peers are handed it over
  // the wire this then closes (MapViewerScene.closeForShutdown).
  await mapScene?.closeForShutdown().catch((err) => console.warn("[replay] not saved on exit:", err));
  const wire = matchLink?.channel ?? lan?.lobby;
  if (!wire) return;
  // WAITED for: with a direct link up, the goodbye follows the replay down the wire. Closing on a
  // fixed beat instead lost it, and a LAN host takes the relay with it: the player who stayed read
  // "Waiting for host..." and "You were disconnected." where they had won.
  await wire.close?.(CLOSING_DRAIN_MS);
  await new Promise((resolve) => setTimeout(resolve, 150));
});
/** How long a closing window waits for the replay to reach the other players (ours): well inside the
 *  shell's own patience (electron/main.mjs `CLOSE_GRACE_MS`), so the `leave` after it always goes. */
const CLOSING_DRAIN_MS = 2500;

/** This client as the server's event log knows it: the version and the anonymous install id the
 *  replay collection files by (game/replayUpload.ts) — never a name or an address. */
function clientInfo(): { version: string; install: string; platform: string } {
  return { version: __OW3_VERSION__, install: installId(), platform: navigator.userAgent.includes("Electron") ? "desktop" : "web" };
}

/** The lobby a networked match or the LAN screens are on, for the event log — the match's own
 *  wire when it has one (a reconnect from the menu is not `lan`), else the LAN session's. */
function onlineLobby(): LanLobby | null {
  const channel = matchLink?.channel;
  if (channel instanceof LanLobby) return channel;
  return lan?.lobby ?? null;
}
/** When the networked match on screen started, for its `match-end` report. */
let matchBegan: number | null = null;
watchOnlineErrors(onlineLobby);

function lanSession(): { lobby: LanLobby; connected: Promise<void> } {
  if (!lan) {
    const lobby = new LanLobby(() => new WebSocketTransport());
    // Who we are, for the OpenWar3 server's event log (LanLobby.report, server/eventLog.mjs).
    lobby.clientInfo = clientInfo();
    // A joiner without our map is sent it (net/mapTransfer.ts) — out of the install's own list,
    // asked at the moment of the request, so it is whatever the room is hosting right then.
    lobby.mapSource = (path) => installMaps.get(path) ?? null;
    // Swallowed here so an unhandled rejection is never logged twice; each screen attaches
    // its own `catch` to put the reason on screen.
    const connected = lobby.connect();
    connected.catch(() => {});
    // What the desktop app can HEAR on the subnet (electron/beacon.mjs) goes straight into the
    // same set of watched machines an address typed by hand goes into — discovery adds an
    // ADDRESS and nothing else, which is what keeps it a small feature rather than a second way
    // to learn about games. A no-op in a browser, which cannot hear anything.
    const stopListening = onServersFound((urls) => lobby.setDiscovered(urls));
    // The OpenWar3 servers (src/net/officialServer.ts): on every Servers List out of the box, and
    // removable from none. Watched like any other address, so their games merge into the one
    // list — EU first, which is what makes it the Create Game screen's default.
    for (const official of officialServerAddresses()) {
      try { lobby.addRelay(official, "official"); } catch { /* a malformed override: no official row */ }
    }
    // Reachable for the same reason `openwar3.vfs` and `openwar3.mapScene` are: the LAN screens
    // are driven headlessly, and "what does the lobby actually think" is the question every
    // harness ends up asking.
    ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {}).lan = lobby;
    lan = { lobby, connected, stopListening };
  }
  return lan;
}

/** The official servers' addresses for THIS build: `VITE_OFFICIAL_SERVER` when the build sets it
 *  — to other servers (comma-separated), or empty to watch none — and the shipped ones otherwise. */
function officialServerAddresses(): string[] {
  const configured = (import.meta.env as Record<string, string | undefined>).VITE_OFFICIAL_SERVER;
  if (configured === undefined) return OFFICIAL_SERVERS.map((s) => s.address);
  return configured.split(",").map((a) => a.trim()).filter((a) => a !== "");
}

/** Leaving the LAN flow entirely (Cancel back to the main menu). A hand-off to a match has
 *  already made `dispose` a no-op, which is the point — see LanLobby.handedToMatch. */
function endLanSession(): void {
  lan?.stopListening();
  lan?.lobby.dispose();
  lan = null;
}

/** Multiplayer (the game's Local Area Network): the relay-backed game list (src/net/, docs/multiplayer.md).
 *
 *  Chrome `BattlenetCustom` — read out of the panel model's own sequence table. The game
 *  has no LAN-specific chrome: LocalMultiplayerJoin.fdf is the transport-swapped twin of
 *  BattleNetCustomJoinPanel.fdf and they share this triple (see menuScene.ts). */
function lanScreen(vfs: DataSource): { chrome: "BattlenetCustom"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "BattlenetCustom",
    mount: () => {
      const { lobby, connected } = lanSession();
      return mountLanScreen(ui, vfs, editionMaps(), lobby, connected, {
        onCancel: () => { endLanSession(); void glue.goTo(mainMenuScreen(vfs)); },
        onCreateGame: () => void glue.goTo(lanCreateScreen(vfs)),
        // The relay confirmed a join: everyone in a room sits in the lobby, host or not.
        onJoined: (path, info) => void glue.goTo(lanLobbyScreen(vfs, { path, info })),
        // A map the host handed us is a map of the install from now on — the Custom Game list
        // has it, and the next game on it needs no download (assets/downloadedMaps.ts).
        onMapDownloaded: (path, file) => { installMaps.set(path, file); },
      });
    },
  };
}

/** "Create Game" on the LAN screen: pick the map to host, then announce the room and drop
 *  into the lobby — which is where the real client puts the host too. */
function lanCreateScreen(vfs: DataSource): { chrome: "BattlenetCustom"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "BattlenetCustom",
    mount: () => mountLanCreateScreen(ui, vfs, editionMaps(), lanSession().lobby, {
      onCreate: (path, info, gameName, advanced, server) => {
        const { lobby, connected } = lanSession();
        // The room is as big as the lobby: the map's slots, plus the Observers bench when the
        // host opened one — the relay caps joins at this, so it has to count the bench.
        const seats = info.slots.length + observerSlots(info.slots.length, advanced);
        const announce = (): void => {
          lobby.host(gameName, savedPlayerName(), info.name, path, seats, advanced.observers === "FULL_OBSERVERS", server, advanced.gameSpeed);
        };
        if (server) {
          // A watched SERVER is answering already — the Server menu offers no other kind — so the
          // room goes up on it at once. It throws only if that server dropped in the instant since
          // the menu was painted, and then there is no lobby to go to.
          try { announce(); } catch { return; }
        } else {
          // This machine's own relay may still be connecting: WAIT for the socket, since a
          // `LanLobby` with no transport yet drops a send on the floor without a word.
          // One that answers NOW is not waited for: it may have come up after that first dial failed.
          void (lobby.primary ? Promise.resolve() : connected).then(announce).catch(() => {}); // the failure is already on screen, on the list we came from
        }
        void glue.goTo(lanLobbyScreen(vfs, { path, info }, advanced));
      },
      onCancel: () => void glue.goTo(lanScreen(vfs)),
    }),
  };
}

/** The game lobby — UI\FrameDef\Glue\GameChatroom.fdf, one row per player slot, with the
 *  chat area under it. Its chrome is the panel model's own "MultiplayerPreGameChat" triple. */
function lanLobbyScreen(
  vfs: DataSource,
  map: { path: string; info: MapInfo },
  /** The HOST's Advanced Options, straight off the create screen. A joiner passes none — it
   *  renders whatever the host broadcasts. */
  advanced?: AdvancedOptions,
): { chrome: "MultiplayerPreGameChat"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "MultiplayerPreGameChat",
    mount: () => mountLanLobbyScreen(ui, vfs, editionMaps(), lanSession().lobby, map, {
      onCancel: () => void glue.goTo(lanScreen(vfs)),
      onStart: (path, info, config, link) => {
        afterMatch = lanScreen;
        void startGame(mapFileFor(path), info, config, link, undefined, path);
      },
      onCountdownTick: () => glueAudio?.countdownTick(),
    }, advanced),
  };
}

/** The install's own file for a map path — every client opens the map out of its own
 *  install, so a LAN start carries the path and each side resolves it here. */
function mapFileFor(path: string): File {
  const file = installMaps.get(path);
  if (!file) throw new Error(`No such map in this install: ${path}`);
  return file;
}

function singlePlayerScreen(vfs: DataSource): GlueScreenDef {
  return {
    chrome: "SinglePlayer",
    // Its two halves ride separate clips, and which ones depends on whether the player has a
    // profile yet (issue #80 — ui/fdfSinglePlayerMenu.ts).
    sides: singlePlayerSides,
    // The default hand comes back HERE rather than when Back was clicked — under the black, with
    // the campaign screen already gone (GlueScreenDef.onArrived).
    onArrived: () => { afterMatch = null; applyMenuCursor(vfs); },
    mount: () => mountSinglePlayerMenu(ui, vfs, {
      onCampaign: () => void openCampaignScreen(vfs),
      onCustomCampaign: () => void glue.goTo(customCampaignScreen(vfs)),
      onViewReplay: () => void glue.goTo(viewReplayScreen(vfs)),
      onLoadSaved: () => void glue.goTo(loadSavedScreen(vfs)),
      onCustomGame: () => void glue.goTo(skirmishScreen(vfs)),
      onCancel: () => void glue.goTo(mainMenuScreen(vfs)),
      movePanel: (side, play, wearing) => menuScene?.sidePanel(side, play, wearing) ?? 0,
    }),
  };
}

/** The Custom Campaign and View Replay screens — the two file-list screens hanging off Single
 *  Player. Both wear the "BattlenetCustomCreate" chrome: the panel models carry no triple of
 *  their own, and that is the set whose single tall left-hand frame is the shape these two
 *  files are authored for (see ui/fdfCustomCampaign.ts for the full reasoning). */
function customCampaignScreen(vfs: DataSource): GlueScreenDef {
  return {
    chrome: "BattlenetCustomCreate",
    mount: () => mountCustomCampaignScreen(ui, vfs, {
      campaigns: [...installCampaigns.keys()],
      open: (path) => openInstallCampaign(vfs, path),
      selected: customOpen?.path,
      onPlay: (c) => {
        customOpen = c;
        campaignState = { campaign: c.campaign, chapters: true, difficulty: loadDifficulty() };
        void glue.goTo(campaignScreen(vfs));
      },
      onCancel: () => void glue.goTo(singlePlayerScreen(vfs)),
    }),
  };
}

// --- custom campaigns (data/customCampaigns.ts) ----------------------------------------------

/** The custom campaign last opened from the Custom Campaign screen — whose chapter list the
 *  Campaign screen is showing, or whose chapter is being played. */
let customOpen: CustomCampaign | null = null;
let campaignPresets: CampaignPresets | null = null;

/** Open `Campaigns\X.w3n` out of the install's list. Null (and a warning) for a file that is
 *  not one — a `.w3n` with no `war3campaign.w3f` — so the screen can grey it out. */
async function openInstallCampaign(vfs: DataSource, path: string): Promise<CustomCampaign | null> {
  if (customOpen?.path === path) return customOpen;
  const file = installCampaigns.get(path);
  if (!file) return null;
  try {
    campaignPresets ??= await loadCampaignPresets(vfs);
    return openCustomCampaign(path, new Uint8Array(await file.arrayBuffer()), campaignPresets);
  } catch (err) {
    console.warn(`[OpenWar3] ${path} is not a campaign this engine can read:`, err);
    return null;
  }
}

/** A custom campaign's archive for the Campaign screen's backdrop (MenuScene.showBackdrop). */
function campaignArchive(key: string): { source: DataSource; key: string } | undefined {
  const c = customFor(key);
  return c ? { source: c.archive, key } : undefined;
}

/** The open custom campaign, if `key` is it. */
const customFor = (key: string | undefined): CustomCampaign | null =>
  key && customOpen?.campaign.key === key ? customOpen : null;

/** A chapter's map bytes: out of its custom campaign's archive, else out of the install. */
async function chapterBytes(vfs: DataSource, key: string | undefined, path: string): Promise<Uint8Array | null> {
  const custom = customFor(key);
  if (custom) {
    const bytes = custom.archive.rawBytes(path);
    if (bytes) return bytes;
  }
  return readMapBytes(vfs, path);
}

/** Single Player → Load Saved Game (issue #159). The same chrome as View Replay — the two FDFs
 *  are the same shape (ui/fdfLoadSavedGame.ts). */
function loadSavedScreen(vfs: DataSource): GlueScreenDef {
  return {
    chrome: "BattlenetCustomCreate",
    mount: () => mountLoadSavedGameScreen(ui, vfs, installMaps, saveSink(), {
      onCancel: () => void glue.goTo(singlePlayerScreen(vfs)),
      onLoad: (name) => void loadOrExplain(name),
      refusal: saveLoadRefusal,
    }),
  };
}

function viewReplayScreen(vfs: DataSource): GlueScreenDef {
  return {
    chrome: "BattlenetCustomCreate",
    mount: () => mountViewReplayScreen(ui, vfs, installMaps, replaySink(), {
      onCancel: () => void glue.goTo(singlePlayerScreen(vfs)),
      onView: (name) => void watchReplayFile(name),
    }),
  };
}

// --- the Campaign screens (issue #101) ---------------------------------------------
//
// One screen in two modes — pick a campaign, then pick a chapter of it — over a full-screen
// 3D backdrop instead of the panel chrome every other glue screen wears (ui/fdfCampaign.ts,
// and MenuScene.showBackdrop for the scene half). The campaign index is read once and kept:
// it is one small text file, and both modes and every backdrop swap are views of it.

let campaigns: Campaign[] = [];
/** Which campaign the Campaign screen is on, and which of its two modes. Survives the trips
 *  into a mission and back, so returning lands on the chapter list you left. */
let campaignState: CampaignScreenState | null = null;

/** Open the Campaign screen — on the chapter list of the campaign the player last touched,
 *  else on the campaign list. */
async function openCampaignScreen(vfs: DataSource): Promise<void> {
  if (!campaigns.length) campaigns = await loadCampaigns(vfs);
  if (!campaigns.length) {
    // An install that ships neither edition's index (data/campaigns.ts `loadCampaigns`).
    console.warn("[OpenWar3] no campaign index for this edition in this install — Campaign unavailable");
    return;
  }
  campaignState ??= { campaign: campaigns[0], chapters: false, difficulty: loadDifficulty() };
  // The screen remembers the campaign across a trip into a mission, but the PROFILE it was
  // remembered under can have changed underneath it (ui/fdfSinglePlayerMenu.ts) — and a
  // campaign the profile in play has not opened is one it may not even see
  // (data/campaignProgress.ts). Fall back to the first, which is always open.
  const at = campaigns.indexOf(campaignState.campaign);
  if (at < 0 || !isCampaignOpen(campaigns, at)) {
    campaignState = { campaign: campaigns[0], chapters: false, difficulty: loadDifficulty() };
  }
  playableMovies ??= await findPlayableMovies(vfs, campaigns);
  await glue.goTo(campaignScreen(vfs));
}

/** The campaign movies this install and browser can play (ui/moviePlayer.ts), asked once — the
 *  answer is about the install's files and the browser's decoder, neither of which changes
 *  while the menu is up. */
let playableMovies: Set<string> | null = null;
async function findPlayableMovies(vfs: DataSource, list: Campaign[]): Promise<Set<string>> {
  const names = new Set<string>();
  for (const c of list) for (const e of [c.intro, c.open, c.end]) if (e) names.add(e.file);
  const out = new Set<string>();
  for (const name of names) if (await movieAvailable(vfs, name)) out.add(name);
  return out;
}

/** A cinematic row: the film plays over the campaign screen, with the menu's own bed (the theme
 *  and the campaign's ambience) stopped under it and given back after — a film carries its whole
 *  soundtrack (docs/campaigns.md "Cinematics"). Its volume is the SOUND slider's, ours: a film is
 *  dialogue and effects as much as score, and the script's own sounds (a chapter's cinematics)
 *  are on that slider too. */
async function playCinematic(vfs: DataSource, c: Campaign, entry: CampaignEntry): Promise<void> {
  const opts = loadOptions();
  const volume = opts.soundEnabled === false ? 0 : sliderGain(Number(opts.soundVolume ?? 50));
  glueAudio?.stop();
  if (campaignAmbience) sounds?.setAmbienceLoop(campaignAmbience, false);
  try {
    await playMovie({ vfs, name: entry.file, volume, subtitles: opts.subtitles !== false });
  } finally {
    glueAudio?.start();
    campaignAmbience = null;
    setCampaignAmbience(c);
  }
}

function campaignScreen(vfs: DataSource): GlueScreenDef {
  const state = campaignState!;
  return {
    // No chrome: the panel models carry no Campaign sequence triple, because the reference
    // hides the screen edges here entirely. `chrome` is unread while `backdrop` is set.
    chrome: "SinglePlayer",
    backdrop: state.campaign.background
      ? { path: state.campaign.background, fog: state.campaign.fog, archive: campaignArchive(state.campaign.key) }
      : undefined,
    // The campaign's own racial cursor, put on under the black once the backdrop is up — not
    // while the player is still looking at the screen they are leaving (see onArrived).
    onArrived: () => applyMenuCursor(vfs, state.campaign.cursor),
    mount: () => {
      setCampaignAmbience(state.campaign);
      return mountCampaignScreen(ui, vfs, campaigns, state, {
        onSelectCampaign: (c) => {
          state.campaign = c;
          state.chapters = true;
          void glue.goTo(campaignScreen(vfs)); // the backdrop changes with the campaign
        },
        onPlayMission: (c, index) => void startCampaignMission(vfs, c, index, state.difficulty),
        onPlayCinematic: (c, entry) => void playCinematic(vfs, c, entry),
        moviePlayable: (file) => playableMovies?.has(file) === true,
        onBack: () => {
          // A custom campaign's chapter list came off the Custom Campaign screen, and goes back there.
          if (state.campaign.custom) { leaveCampaignScreen(); void glue.goTo(customCampaignScreen(vfs)); return; }
          if (state.chapters) { state.chapters = false; void glue.goTo(campaignScreen(vfs)); return; }
          leaveCampaignScreen();
          void glue.goTo(singlePlayerScreen(vfs));
        },
        onDifficulty: (d) => saveDifficulty(d),
      });
    },
  };
}

/** The loop under the campaign screen: the campaign's own `AmbientSound` row, in place of the
 *  main menu's wind. Both are AmbienceSounds.slk keys, so this is a swap, not a new channel. */
function setCampaignAmbience(c: Campaign): void {
  if (campaignAmbience && campaignAmbience !== c.ambientSound) sounds?.setAmbienceLoop(campaignAmbience, false);
  if (c.ambientSound) {
    glueAudio?.stopAmbience(); // the main screen's wind gives way to the campaign's
    sounds?.setAmbienceLoop(c.ambientSound, true);
  }
  campaignAmbience = c.ambientSound;
}
let campaignAmbience: string | null = null;

/** Leaving the Campaign screen: the main menu's wind comes back. The CURSOR is not restored
 *  here — a glue screen puts its own on when it arrives (GlueScreenDef.onArrived), so doing it
 *  at the click would change the pointer while the campaign screen is still on display. The one
 *  path with no glue screen to arrive at is a chapter start, which resets it itself. */
function leaveCampaignScreen(): void {
  if (campaignAmbience) sounds?.setAmbienceLoop(campaignAmbience, false);
  campaignAmbience = null;
  glueAudio?.startAmbience();
}

/** Play a chapter. Campaign maps live INSIDE the mounted install (Maps\FrozenThrone\Campaign\*.w3x
 *  in War3x/War3xLocal on an MPQ install, exploded into the content store on 1.30 — see vfs/mapArchive.ts),
 *  not in the install's `Maps\` folder the Custom Game screen browses, so the bytes come from the
 *  VFS. Everything after that is the ordinary custom-map path: the map is not melee-flagged, so
 *  its own triggers set the mission up — which is the point of the campaign as a test bed, since
 *  these maps are where WC3's cinematics actually live. */
async function startCampaignMission(vfs: DataSource, c: Campaign, index: number, difficulty: Difficulty): Promise<void> {
  const mission = c.missions[index];
  const bytes = mission ? await chapterBytes(vfs, c.key, mission.file) : null;
  if (!bytes) {
    console.warn(`[OpenWar3] campaign map missing from this install: ${mission?.file}`);
    return;
  }
  leaveCampaignScreen();
  applyMenuCursor(vfs); // no glue screen arrives after this one — see leaveCampaignScreen
  const info = parseMapInfo(bytes, mission.name);
  // The mission is finished the moment its own script declares victory — that is what opens
  // the next chapter (data/campaignProgress.ts).
  pendingCampaign = { key: c.key, index };
  campaignSelectForced = false;
  await startGame(bytes, info, campaignConfig(info, difficulty, mission.name), undefined, undefined, mission.file);
}

/**
 * `ChangeLevel("Maps\Campaign\Human02.w3m")` — the chapter that just ended asked for the next
 * one, which is what the victory dialog's **Continue** button does in a campaign (see
 * `Runtime.changeLevel` for the Blizzard.j branch it comes out of).
 *
 * The match is taken down exactly as End Game takes it down, and the named map is then started
 * on the campaign's own config — the same path `startCampaignMission` takes, because a chapter
 * reached this way is a chapter reached any other way.
 *
 * The path is looked up in the CAMPAIGN INDEX first, and that lookup is worth more than it
 * looks: it is what gives the loading screen its "Chapter Two / Blackrock & Roll" (a campaign
 * map's own w3i name is the file's), what keeps the chapter list behind the player in step, and
 * what credits the NEXT chapter's victory to the next chapter rather than to this one. A map
 * the index does not name — a custom campaign, a chapter chain we have no row for — still
 * plays: it simply arrives with the map's own name and finishes nothing.
 *
 * A path the install has no map for ends the campaign the only way left: back to the menus,
 * with the chapter that was just won already recorded.
 */
async function changeLevel(mapPath: string): Promise<void> {
  const vfs = resolver.installSource;
  if (!vfs) return exitToMenu();
  // A custom campaign's `SetNextLevelBJ("Demo04.w3m")` names a chapter INSIDE its archive.
  const bytes = await chapterBytes(vfs, pendingCampaign?.key, mapPath);
  if (!bytes) {
    console.warn(`[OpenWar3] next chapter missing from this install: ${mapPath}`);
    return exitToMenu();
  }
  const found = findChapter(mapPath, pendingCampaign?.key);
  const difficulty = campaignState?.difficulty ?? loadDifficulty();
  endMatch();
  campaignSelectForced = false; // the next chapter says for itself where it ends
  if (found) {
    // The campaign screen follows the player: quitting out of chapter two must land on
    // chapter two's list, not on the one the session happened to start from.
    campaignState = { campaign: found.campaign, chapters: true, difficulty };
    pendingCampaign = { key: found.campaign.key, index: found.index };
  } else if (!pendingCampaign || !customFor(pendingCampaign.key)?.archive.exists(mapPath)) {
    pendingCampaign = null;
  }
  // …and a map the CAMPAIGN holds but does not list as a chapter stays inside it: a SUB-MAP. The
  // w3f keeps two lists, the chapters the screen shows and every map the campaign carries, and a
  // side map a chapter walks into (`SaveAndChangeLevelBJ("Ch3Main.w3z", "Ch3Sub1.w3x")` in
  // "TROLL CAMPAIGN", whose Chapter 3 is three maps) is only in the second. Dropping the campaign
  // there took its object data and its imports with it — the heroes restored into the side map
  // are the campaign's own units. It stays the chapter that led there, so a victory declared in it
  // credits that chapter.
  const title = found?.entry.name ?? mapPath.replace(/^.*[\\/]/, "").replace(/\.w3[mx]$/i, "");
  const info = parseMapInfo(bytes, title);
  await startGame(bytes, info, campaignConfig(info, difficulty, title), undefined, undefined, mapPath);
}

// --- saved games (issue #159, docs/save-games.md) -------------------------------------------------

/**
 * Save the match on screen as `name` (the F10 menu's Save Game, or a script's `SaveGame`).
 * Resolves to the file name it was written as; throws with the reason it could not be.
 *
 * The scene writes the match down (`MapViewerScene.captureSave`); this adds what only this module
 * knows — which map file it was, which campaign chapter, which profile — and the version check's
 * half of the header.
 */
async function saveCurrentGame(name: string): Promise<string> {
  const scene = mapScene;
  const m = lastMatch;
  const config = scene?.matchConfig();
  if (!scene || !m || !config) throw new Error("there is no match to save");
  const cap = await scene.captureMatch();
  const header: SaveHeader = {
    format: SAVE_FORMAT,
    version: __OW3_VERSION__,
    commit: __OW3_COMMIT__,
    fingerprint: __OW3_SIM_FINGERPRINT__,
    gameVersion: SAVE_GAME_VERSION,
    install: installFlavour,
    savedAt: new Date().toISOString(),
    gameTime: cap.gameTime,
    name,
    map: { path: m.mapFile ?? m.path ?? m.info.name, name: m.info.name, hash: fnv64(m.bytes), size: m.bytes.length, melee: m.info.isMelee },
    config,
    campaign: pendingCampaign ? { ...pendingCampaign, difficulty: campaignState?.difficulty ?? loadDifficulty() } : undefined,
    profile: activeProfile() ?? undefined,
    ...gameHeader(),
    patch: patchLevel(),
    localPlayer: cap.localPlayer,
  };
  const bytes = await encodeSave({ header, state: cap.state, scene: cap.scene });
  const written = await saveSink().write(name, bytes);
  if (!written) throw new Error("the file could not be written");
  console.info(`[save] ${written}: ${(bytes.length / 1024).toFixed(0)} KB, ${cap.state.nodes.length.toLocaleString()} objects, at ${cap.gameTime.toFixed(1)} s`);
  return written;
}

/** Why a save cannot be loaded HERE — in words for the Load screen — or null when it can. */
function saveLoadRefusal(h: SaveHeader): string | null {
  // Another OpenWar3 build's save loads as it is — only the game files are checked.
  if (saveIncompatibility(h) === "game") return `This game was saved on Warcraft III ${h.gameVersion}; OpenWar3 plays ${SAVE_GAME_VERSION}.`;
  if (!sameGame(h)) return `This game was saved in ${gameOf(h)}.`;
  return null;
}

/** Load a saved game a player picked, and TELL them when it cannot be: in the message area of the
 *  match they are still in, or in a box over the menu. It used to reach only the console, and the
 *  button looked dead. */
async function loadOrExplain(name: string): Promise<void> {
  const scene = mapScene;
  let left = false; // the menu, or the match, has been left for the saved one
  try {
    await loadSavedGame(name, () => { left = true; });
  } catch (err) {
    console.warn("[save] could not load:", err);
    const why = err instanceof Error ? err.message : String(err);
    const vfs = resolver.installSource;
    if (left) exitToMenu(); // half a match is standing: nothing of it can be played
    if (scene && !left) scene.sayNotLoaded(why);
    else if (vfs) void showGlueDialog({ container: ui, vfs, buttons: "ok", dimmed: true, text: why });
  }
}

/**
 * LOAD a saved game: put its map on the screen as its own start would — the same file, the same
 * resolved config, the same campaign chapter and balance patch — and hand the scene the save to
 * write over it (`startGame`'s `restore`). Throws with the reason it could not be loaded.
 */
async function loadSavedGame(name: string, onLeave?: () => void): Promise<void> {
  const raw = await saveSink().read(name);
  if (!raw) throw new Error(`there is no saved game named ${name}`);
  const save = await decodeSave(raw);
  const h = save.header;
  const refusal = saveLoadRefusal(h);
  if (refusal) throw new Error(refusal);
  // The map: an install map off a list, else (a campaign chapter, the credits) out of the archives.
  const vfs = resolver.installSource;
  // A custom campaign's chapter is inside its `.w3n`, which is reopened by the key it was saved under.
  if (h.campaign?.key.startsWith("w3n:") && vfs && !customFor(h.campaign.key)) {
    const path = [...installCampaigns.keys()].find((p) => customCampaignKey(p) === h.campaign!.key);
    const opened = path ? await openInstallCampaign(vfs, path) : null;
    if (opened) customOpen = opened;
  }
  const listed = replayMapPath(installMaps, h.map.path);
  const file = listed ? installMaps.get(listed) : undefined;
  const bytes = file ? new Uint8Array(await file.arrayBuffer()) : vfs ? await chapterBytes(vfs, h.campaign?.key, h.map.path) : null;
  if (!bytes) throw new Error(`The map "${h.map.name}" is not in this install.`);
  const hash = fnv64(bytes);
  if (hash !== h.map.hash) console.warn(`[save] ${h.map.path} is not the map this game was saved on (hash ${hash}, saved ${h.map.hash})`);
  const info = parseMapInfo(bytes, h.map.name);
  // The balance patch it was played on, for as long as it is played: `exitToMenu` puts the
  // player's own back, as it does after a replay.
  if (h.patch && h.patch !== patchLevel()) {
    const was = patchLevel();
    try {
      setPatchLevel(h.patch);
      patchWas ??= was;
    } catch (err) {
      console.warn(`[save] saved on patch ${h.patch}, which this build does not have:`, err);
    }
  }
  // A chapter is still the chapter: its victory is credited to it, and Continue leads on.
  if (h.campaign) {
    if (!campaigns.length && vfs) campaigns = await loadCampaigns(vfs);
    const c = customFor(h.campaign.key)?.campaign ?? campaigns.find((x) => x.key === h.campaign!.key);
    pendingCampaign = { key: h.campaign.key, index: h.campaign.index };
    if (c) campaignState = { campaign: c, chapters: true, difficulty: h.campaign.difficulty as Difficulty };
  } else {
    pendingCampaign = null;
  }
  onLeave?.();
  if (mapScene) endMatch();
  await startGame(bytes, info, h.config, undefined, undefined, h.map.path, save);
}

/**
 * `RestartGame` — the defeat dialog's **Restart**, and its **Reduce Difficulty**.
 *
 * Blizzard.j makes them one thing: `CustomDefeatRestartBJ` is `PauseGame(false)` +
 * `RestartGame(true)`, and `CustomDefeatReduceDifficultyBJ` is the same pair with one
 * `SetGameDifficulty` a rung lower in front of it. So the only thing that travels from the old
 * match to the new one is the DIFFICULTY the script left it on — everything else about the
 * lobby is what it was, because it is the same mission being played again.
 *
 * `pendingCampaign` is deliberately untouched: this is the same chapter, so a player who then
 * quits still lands on its own chapter list, and a victory still credits the right row. The
 * chapter's own progress is not disturbed either — losing a mission never cost you the one
 * before it.
 *
 * The SEED is fresh, because this is a new game of the map rather than a rewind: WC3's Restart
 * re-rolls its creep drops and its item stock the same way starting the chapter again does.
 *
 * Refused outright with a wire attached. Blizzard gates the Restart button itself on
 * `bj_isSinglePlayer` and never offers it in a multiplayer game; a map that calls the native
 * anyway cannot be allowed to restart a match other machines are in, so it leaves instead.
 */
async function restartMatch(difficulty: number): Promise<void> {
  campaignSelectForced = false; // the chapter starts over, and says so again if it means it
  const m = lastMatch;
  if (!m || matchLink) return exitToMenu();
  endMatch();
  // The LIVE difficulty is whatever the script left it on; the DEFAULT is the campaign
  // screen's and does not move — "bump the difficulty back up to the default" only means
  // anything if a concession cannot become the default (MeleeConfig.defaultDifficulty).
  await startGame(m.bytes, m.info, {
    ...m.config,
    difficulty,
    defaultDifficulty: m.config.defaultDifficulty ?? m.config.difficulty,
    seed: 1 + Math.floor(Math.random() * 2147483645),
  }, undefined, undefined, m.path);
}

/**
 * Go BACK in a replay (issue #158), with what the watcher had set carried over
 * (MapViewerScene.onReplayRewind). A match only runs forward, so the way back is to lay it out
 * again and race to step `at`: from the nearest KEYFRAME the replay took of itself on the way
 * (issue #454, game/replayKeyframes.ts) — loaded as a saved game is, and raced from there — or,
 * with none before `at` (the first thirty seconds, a Lua map), from the match's own start.
 */
async function rewindReplay(at: number, view: ReplayView): Promise<void> {
  const m = lastMatch;
  if (!m?.config.replay) return;
  const key = replayKeys?.replay === m.config.replay ? replayKeys.nearest(at) : null;
  const restore = key ? (JSON.parse(key.json) as LoadableSave) : undefined;
  endMatch();
  await startGame(m.bytes, m.info, { ...m.config, replayResume: { at, from: key?.t, ...view } }, undefined, undefined, m.path, restore);
}

/** The save points of the replay being watched (issue #454) — here rather than on the scene,
 *  because a rewind rebuilds the scene and they must survive it. */
let replayKeys: ReplayKeyframes | null = null;

/** The match on screen, kept so `RestartGame` can play it again. */
let lastMatch: { bytes: Uint8Array; info: MapInfo; config: MeleeConfig; path?: string; mapFile?: string } | null = null;

/** Which campaign row a `Maps\…\Foo.w3x` path is, if the index names it. Compared on the
 *  path the index itself carries — case- and separator-insensitively, because a script types
 *  the path by hand (`SetNextLevelBJ`) and nothing makes it match the file's own spelling. */
function findChapter(mapPath: string, campaignKey?: string): { campaign: Campaign; index: number; entry: CampaignEntry } | null {
  const key = (p: string): string => p.toLowerCase().replace(/\//g, "\\");
  const want = key(mapPath);
  // The custom campaign being played is asked first: its chapter paths are bare file names
  // ("Demo04.w3m"), which only mean anything inside it.
  const custom = customFor(campaignKey)?.campaign;
  for (const c of custom ? [custom, ...campaigns] : campaigns) {
    const index = c.missions.findIndex((m) => key(m.file) === want);
    if (index >= 0) return { campaign: c, index, entry: c.missions[index] };
  }
  return null;
}

/**
 * The main menu's Credits button (`creditsMap`, data/campaigns.ts).
 *
 * WC3's credits are a MAP and nothing else — there is no credits screen to build — so this is
 * the chapter path with the campaign taken out of it: the edition's credits map out of the
 * archives, on `campaignConfig`, and the match's own script rolls the names. Everything that
 * makes a CHAPTER a chapter is deliberately absent: `pendingCampaign` is cleared, because
 * watching the credits finishes nothing and a victory the map's own script declares must not
 * be credited to whatever chapter was last played.
 *
 * Difficulty is Normal, and it is not a choice withheld: no screen offers one here, and the
 * map asks nothing of `GetGameDifficulty`.
 */
async function startCredits(vfs: DataSource): Promise<void> {
  const path = creditsMap();
  const bytes = await readMapBytes(vfs, path);
  if (!bytes) {
    console.warn(`[OpenWar3] credits map missing from this install: ${path}`);
    return;
  }
  applyMenuCursor(vfs); // no glue screen arrives after this one — the match does
  const info = parseMapInfo(bytes, "Credits");
  pendingCampaign = null;
  await startGame(bytes, info, campaignConfig(info, "normal", info.name || "Credits"), undefined, undefined, path);
}

/** The chapter the player is IN, so a victory can be credited to it. */
let pendingCampaign: { key: string; index: number } | null = null;
/** The chapter in play called `ForceCampaignSelectScreen` (jass/natives/dialogs.ts): when it is
 *  left, the menu opens on the CAMPAIGN list. Cleared wherever a chapter starts. */
let campaignSelectForced = false;

/** The `?dev&chapter=` boot (src/dev/devBoot.ts): start the campaign chapter whose map path
 *  contains `name`, straight out of the mounted archives and on the campaign's own config.
 *  The chapters are where the cinematics and the scripted set-pieces are, and there is no
 *  other way for automation to reach one — the campaign screen needs a human. */
async function startChapter(name: string, difficulty: string): Promise<void> {
  const vfs = resolver.installSource;
  if (!vfs) throw new Error("no install mounted");
  // Into the MODULE's list, not a local one: a chapter that ends with `ChangeLevel` looks the
  // next map up in exactly this index (`findChapter`), so a dev boot that kept the campaigns
  // to itself would play chapter one and then hand chapter two over as a nameless map.
  if (!campaigns.length) campaigns = await loadCampaigns(vfs);
  for (const c of campaigns) {
    const index = c.missions.findIndex((m) => m.playable && m.file.toLowerCase().includes(name.toLowerCase()));
    if (index < 0) continue;
    campaignState ??= { campaign: c, chapters: true, difficulty: difficulty as Difficulty };
    await startCampaignMission(vfs, c, index, difficulty as Difficulty);
    return;
  }
  // …then the install's CUSTOM campaigns (`Campaigns\*.w3n`), matched on the chapter's file
  // inside its archive, so a reported custom-campaign chapter can be booted the same way.
  for (const path of installCampaigns.keys()) {
    const custom = await openInstallCampaign(vfs, path);
    if (!custom) continue;
    const c = custom.campaign;
    const index = c.missions.findIndex((m) => m.playable && m.file.toLowerCase().includes(name.toLowerCase()));
    if (index < 0) continue;
    customOpen = custom;
    campaignState ??= { campaign: c, chapters: true, difficulty: difficulty as Difficulty };
    await startCampaignMission(vfs, c, index, difficulty as Difficulty);
    return;
  }
  throw new Error(`no campaign chapter matching "${name}"`);
}

/** A campaign map's lobby config. A campaign is single-player: the local player takes the
 *  first slot the map declares a human, and every other slot stays what the MAP made it —
 *  these maps seat their own AI (and their own neutral-hostile), and the start locations are
 *  the map's. Nothing here is a choice the player was offered EXCEPT the difficulty, because
 *  that is the only one the reference's campaign screen offers — and the map reads it:
 *  Terror of the Tides gates waves on `GetGameDifficulty()`. */
function campaignConfig(info: MapInfo, difficulty: Difficulty, title: string): MeleeConfig {
  const local = Math.max(0, info.slots.findIndex((s) => s.controller === "user"));
  const seat = (s: PlayerSlot | NeutralPlayer, i: number): SlotConfig => ({
    id: s.id,
    controller: i === local ? "user" : s.controller === "user" ? "computer" : s.controller,
    race: s.defaultRace,
    team: s.team,
    startX: s.startX,
    startY: s.startY,
    name: s.name, // the map's own name for the side ("Illidan's Naga"), for the hover tooltip
    // …and, in the seat the player is actually in, who they are: the profile the chapter is
    // being played on (data/profiles.ts `profilePlayerName`), not the LAN screen's typed name.
    ...(i === local ? { playerName: profilePlayerName() } : {}),
  });
  // The map's neutral/rescuable players ride along at the end, keeping the controller the map
  // gave them — they are nobody's AI and nobody's seat, but they own units and the mission
  // names them ("Prisoners", "Night Elf Villagers"). See MapInfo.neutralPlayers.
  // A SECOND user slot is nobody's: a chapter is played alone, so the seat no person took is
  // EMPTY (`GetPlayerSlotState` ≠ PLAYING) — never a computer. None of Blizzard's 37 chapters
  // declares one, but a co-op campaign does, and reads the answer: DwarfCampaign-v7's Chapter 3
  // hands player 1's units and gold to player 0 when slot 1 is not PLAYING, and otherwise adds
  // it to the force whose every member must vote on the difficulty — a vote no computer casts,
  // which left the chapter on a black screen for ever. Its preplaced units still exist (every
  // owner's are adopted, seated or not), exactly as the map's else-branch expects.
  const slots: SlotConfig[] = [
    ...info.slots.map(seat).filter((_, i) => i === local || info.slots[i].controller !== "user"),
    ...info.neutralPlayers.map((s) => seat(s, -1)),
  ];
  return {
    slots,
    // A campaign chapter starts BLACK. "explored" is the Custom Game screen's convenience
    // default and was inherited here by accident; no campaign map has ever begun with its
    // terrain handed to you. It matters beyond looks — a chapter's own script is what parts
    // the mask (`CreateFogModifierRect`, `FogMaskEnable`, the cinematic reveals), and Rise of
    // the Naga's intro even wipes the map back to MASKED when the cinematic is skipped, which
    // only makes sense against a map that was never explored to begin with.
    fog: "unexplored",
    // What each force grants — and chapter one's grant "allied, no shared vision" is the whole
    // reason this travels: without it the Watchers, the Villagers and the Prisoners lit their
    // half of the map from the first frame (see MapInfo.ForceGrants).
    forces: info.forces.map((f) => ({ allied: f.allied, sharedVision: f.sharedVision })),
    // The chapter's title, because the map's own w3i name is the file's ("NightElfX01").
    mapName: title,
    seed: 1 + Math.floor(Math.random() * 2147483645),
    difficulty: DIFFICULTY_INDEX[difficulty],
    // A mission, not a game off a list — which is what makes the console's Allies and Chat
    // buttons dead: there is nobody to ally with and nobody to talk to.
    campaign: true,
  };
}

/** The campaign screen's choice as common.j's `gamedifficulty` index — MAP_DIFFICULTY_EASY 0 /
 *  NORMAL 1 / HARD 2 (INSANE 3 exists in common.j but no screen offers it). */
const DIFFICULTY_INDEX: Record<Difficulty, number> = { easy: 0, normal: 1, hard: 2 };

function skirmishScreen(vfs: DataSource): { chrome: "SinglePlayerSkirmish"; mount: () => Promise<FdfScreen> } {
  return {
    chrome: "SinglePlayerSkirmish",
    mount: () => mountSkirmish(ui, vfs, editionMaps(), {
      onCancel: () => void glue.goTo(singlePlayerScreen(vfs)),
      onStart: (file, info, config, path) => {
        afterMatch = skirmishScreen;
        void startGame(file, info, config, undefined, undefined, path);
      },
    }),
  };
}

/**
 * WATCH a replay (issue #158, game/replay.ts): the match it recorded, on the same map out of
 * this install, played by its file. The map is found by the install path it was recorded on and,
 * failing that (an install laid out differently), by its file name; its bytes' hash says whether
 * it is the SAME map, and a different one is played anyway with a warning — the state checks will
 * say how far it got.
 */
/** View Replay's button: read the file, then watch it (ui/fdfViewReplay.ts). A replay from
 *  another OpenWar3 asks first, with the game's own "Incompatible Replay!" question. */
async function watchReplayFile(name: string): Promise<void> {
  const bytes = await replaySink()?.read(name);
  if (!bytes) return;
  const replay = await decodeReplay(bytes);
  await watchReplay(replay);
}

async function watchReplay(replay: Replay): Promise<void> {
  const h = replay.header;
  const path = replayMapPath(installMaps, h.map.path);
  const file = path ? installMaps.get(path) : undefined;
  if (!path || !file) throw new Error(`The map "${h.map.name}" is not in this install.`);
  const info = await readMapInfo(installMaps, path);
  if (!info) throw new Error(`The map "${h.map.name}" could not be read.`);
  const hash = fnv64(new Uint8Array(await file.arrayBuffer()));
  if (hash !== h.map.hash) console.warn(`[replay] ${path} is not the map this replay was recorded on (hash ${hash}, recorded ${h.map.hash})`);
  if (h.version !== __OW3_VERSION__) console.warn(`[replay] recorded on OpenWar3 ${h.version}; this is ${__OW3_VERSION__}`);
  // The BALANCE PATCH the match was played on (src/patches/): a replay is a match on those
  // tables. Put back when the replay is left (`exitToMenu`), never remembered.
  if (h.patch && h.patch !== patchLevel()) {
    patchWas ??= patchLevel();
    try {
      setPatchLevel(h.patch);
    } catch (err) {
      console.warn(`[replay] recorded on patch ${h.patch}, which this build does not have:`, err);
    }
  }
  await startGame(file, info, { ...h.config, observer: true, replay }, undefined, undefined, path);
}

/** Leave the menus and play: load the map, then melee or custom setup as the map asks.
 *
 *  The map arrives either as a FILE the player browsed to (the install's `Maps\` folder, which
 *  is what the Custom Game and LAN screens pick from) or as BYTES already read out of the
 *  archives — a campaign chapter lives inside War3x/War3xLocal and never touches the disk. */
async function startGame(
  map: File | Uint8Array,
  info: MapInfo,
  config: MeleeConfig,
  link?: MatchLinkSetup,
  /** Coming BACK into a match already under way, from the main menu's "Reconnect?" — the lobby
   *  whose seat is reclaimed once the map is loaded (`reconnectFromMenu`). */
  rejoin?: LanLobby,
  /** Where the map is — its path in the install (or the store, for a campaign chapter). What a
   *  REPLAY of the match names it by, so View Replay can find it again; a display name there is
   *  a replay nobody can open. */
  mapPath?: string,
  /** A SAVED GAME to load into this match instead of starting it (issue #159, `loadSavedGame`) —
   *  or a replay's own KEYFRAME (issue #454, `rewindReplay`). */
  restore?: LoadableSave,
): Promise<void> {
  // The custom campaign this match is a chapter of, if any — the second file layer under its map
  // (data/customCampaigns.ts). Every other start clears it.
  setActiveCampaign(pendingCampaign ? customFor(pendingCampaign.key) : null);
  meleeConfig = config;
  matchLink = link ?? null;
  matchBegan = null;
  if (matchLink) {
    matchBegan = Date.now();
    onlineLobby()?.report("match-start", {
      map: info.name,
      mapPath: mapPath ?? null,
      players: config.slots.filter((s) => s.controller === "user").length,
      computers: config.slots.filter((s) => s.controller === "computer").length,
      rejoin: !!rejoin,
      loadSave: !!restore,
    });
  }
  // WHICH OBJECT TABLES THIS MATCH PLAYS ON, before a byte of the map is read and before any
  // table is parsed. The install keeps four complete sets and the map's own w3i melee flag
  // picks between two of them (src/data/edition.ts, src/vfs/edition.ts): a melee map plays on
  // the latest balance, everything else — a campaign chapter, a scenario, a custom map — on the
  // set frozen where the game shipped. It is what gives a Reign of Chaos campaign Grunt its 680
  // hit points instead of a melee game's 700. A map saved by a later editor may STATE its set
  // and its version instead (MapFormatProfile.dataSet — Hive "Facts Megathread" fact 67): an
  // all-random-hero melee map, which is a custom map by its flag, asks for "Melee (Latest
  // Patch)", and a map that states nothing keeps the 2×2.
  setMapDataSet(info.isMelee ? "melee" : "custom", info.format?.dataSet);
  // The menus LEAVE the way they always leave (issue #78): the panel's contents fade out and
  // the chrome slides up on its own "<Screen> Death" clip, whooshes and all, and only then
  // does the loading screen appear. Awaited, so the two never overlap — and awaited BEFORE the
  // music is cut, or the departure plays silent. The match owns the screen from here, wire
  // included; the LAN screen handed that over before calling us (LanLobby.handOff).
  await glue.leave();
  // A match played alone may have its rules on a thread of its own (docs/rules-thread.md), started
  // now so that it loads beside the page rather than after it.
  const alone = !link && !restore && !config.replay && !HEADLESS;
  glueAudio?.stop(); // …and the music channel: the map's own script cues its music from here

  // The readiness gate goes up FIRST, before a byte is read (src/game/loadGate.ts). A peer on a
  // faster disk finishes while we are still inside `loadMap` — one long synchronous call — and
  // its message lands on whatever `onPeerData` is installed at that moment, which is nothing
  // until the link is attached further down. Installed here, it catches them all.
  // Not for a player coming back: everybody else loaded long ago and is not going to say so again.
  const gate = link && !rejoin ? new LoadGate(link.channel, remotePeers(link)) : null;

  // The LOADING SCREEN (issue #78) goes up before a byte of the map is read and comes down
  // when the match is standing. Every step below is a `step()`, and `step` yields to the
  // browser before running its body — which is not politeness but the whole reason the screen
  // is visible at all: `loadMap` is one long SYNCHRONOUS call, so without a paint between the
  // steps the bar would go up and come down inside a single frame nobody ever saw.
  // The map's bytes, read ONCE: the loading screen reads its art out of them first (a map may
  // import its own), and a `File` a browser handed us may not be readable a second time.
  const mapBytes = map instanceof Uint8Array ? map : new Uint8Array(await map.arrayBuffer());
  // A HEADLESS instance shows no screen and so waits on none (src/headlessBoot.ts).
  const loading = HEADLESS ? null : await showLoadingScreen(info, config, mapBytes);
  let rules: RulesThread | null = null;
  const onPage = alone ? rulesStayBecause(config) : "not a match played alone";
  if (onPage) {
    console.info(`[rules] on the page: ${onPage}`);
    if (playedGame()) config = { ...config, slots: config.slots.map(settledRace) };
  } else {
    const path = mapPath ?? (map instanceof File ? [...installMaps].find(([, f]) => f === map)?.[0] : undefined) ?? config.mapName ?? info.name;
    config = settled(config);
    rules = RulesThread.start(mountedInstall()!, mapBytes, path, config, { map: { path, name: info.name, hash: fnv64(mapBytes), size: mapBytes.length }, install: installFlavour }, mapCanvas.clientHeight);
  }
  if (gate && loading) {
    gate.onReady = (peer) => loading.setPeerReady(peer);
    // …including anyone who reported while the screen was still being built.
    for (const peer of gate.readyPeers) loading.setPeerReady(peer);
  }
  // NOTHING BEHIND THE SCREEN MAY BE HEARD. The map's script cues its soundtrack from
  // `main()` and every unit it spawns lands with a sound, so the match used to be plainly
  // audible under a picture that still said "L O A D I N G". Held here, released with the
  // screen — the world is held with it (`holdAtStart`, below), so what the player hears and
  // what the player sees begin on the same frame (src/audio/sounds.ts setLoadingGate).
  sounds?.setLoadingGate(true);
  // …and nothing behind it may be OPENED: F11 at the loading screen started the match with
  // the Allies dialog up (MapViewerScene.togglePanel).
  mapScene?.setLoadingScreen(true);
  try {
    const step = async <T>(at: number, body: () => T | Promise<T>): Promise<T> => {
      loading?.setProgress(at);
      await nextFrame();
      return body();
    };

    const bytes = await step(0.05, () => mapBytes);
    // …kept, so the match can be PLAYED AGAIN without going back to the menu: `RestartGame`,
    // the defeat dialog's first button (see restartMatch). The bytes rather than the `File`,
    // because a file handle a browser handed us once may not be readable a second time.
    lastMatch = { bytes, info, config, path: mapPath };
    // The minimap's markers are read out of the map itself (its terrain header and its placed
    // units), so they can only be stamped once its bytes are in hand — which is why the loading
    // screen takes them afterwards rather than at mount. Never at the cost of the match: a map
    // whose unit list we cannot read still starts, with a bare picture.
    loading?.setMinimapPreview(previewOf(bytes));
    await step(0.15, () => enterMap(bytes, info.name));
    mapScene?.setLoadingScreen(true); // the first match's scene exists only from here
    mapScene?.setPendingSave(restore ?? null);
    // A replay's save points outlive the scene: a rewind lays the match out again and must still
    // find the ones taken before it (game/replayKeyframes.ts). A different replay starts afresh.
    if (!config.replay) replayKeys = null;
    else if (replayKeys?.replay !== config.replay) replayKeys = new ReplayKeyframes(config.replay);
    mapScene?.setReplayKeyframes(replayKeys);
    // What a REPLAY of this match names its map by (issue #158): the install's own path for it
    // when it came off a list, the bytes' hash so the same name is not taken for the same map.
    // …and a SAVED GAME names it the same way (issue #159), so Load finds the same file again.
    const resolvedPath = mapPath ?? (map instanceof File ? [...installMaps].find(([, f]) => f === map)?.[0] : undefined);
    if (lastMatch && resolvedPath) lastMatch.mapFile = resolvedPath;
    mapScene?.setReplayMap({
      path: resolvedPath ?? config.mapName ?? info.name,
      name: info.name,
      hash: fnv64(bytes),
      size: bytes.length,
    }, installFlavour);
    // Melee maps get the standard setup (town hall + workers, melee rules);
    // custom/scenario maps run their own triggers instead (see mapKind.ts).
    //
    // Setup is where the bar spends most of its life and it used to spend it PARKED: the long
    // wait inside it is the map's own art streaming in (MapViewerScene.startMelee), and that
    // is exactly the stretch the browser is free to paint through, so a bar with nothing to
    // say sat still for it. It now creeps on the loader's own drain — 0.6 → 0.9 here, the last
    // tenth to the preload, in the ratio the two were measured at on `(2)EchoIsles.w3x`
    // (~1.0 s of streaming against ~0.3 s of preload).
    const setupProgress = (p: number): void => loading?.setProgress(0.6 + 0.3 * p);
    mapScene?.hostFor(link);
    // The thread is laying the same map out. One that cannot leaves the rules on the page, where
    // they always were.
    await step(0.6, () => (info.isMelee
      ? mapScene?.startMelee(config, setupProgress)
      : mapScene?.startCustom(config, setupProgress)));
    // …and there the world STOPS, built but not begun, until the screen comes down
    // (MapViewerScene.holdAtStart). Every game, not only a campaign chapter: setup returns
    // seconds before the player is looking at the map, and the creeps, the melee clock and the
    // music used to spend those seconds running behind the loading screen.
    mapScene?.holdAtStart(true);
    // A replay goes back in time by being played again (`rewindReplay`).
    if (config.replay && mapScene) mapScene.onReplayRewind = (at, view) => void rewindReplay(at, view);
    // A LAN match hands over the match's end of the wire (docs/multiplayer.md item 10b-note); a
    // skirmish passes none, and the controller runs exactly as it always has. Attach it AFTER
    // setup so the world it snapshots exists.
    if (link) {
      if (mapScene) mapScene.reconnectable = supportsReconnect(info);
      mapScene?.attachMatchLink(link);
      // v1 has no host migration, so the room closing IS the end of the match — and this message
      // is the only evidence a client gets (docs/multiplayer.md Phase F item 6). Without it the
      // wire simply goes quiet and the client keeps simulating a world nobody owns any more.
      link.channel.onRoomClosed = () => mapScene?.showMatchOver();
      // …and a CLIENT leaving is the departure nothing else reports: the relay's `peer-leave`
      // is the only word of it, and the host is the one machine that must act on it.
      link.channel.onPeerLeave = (peer) => mapScene?.peerLeft(peer);
      // …and a connection that DROPPED rather than left: the match stops behind "Waiting for
      // players..." while the host counts down (docs/multiplayer.md "A player who drops"). The
      // rejoin is chained onto MatchLink's own handler, which owes the returner a catch-up.
      link.channel.onPeerDrop = (peer, holdMs) => mapScene?.peerDropped(peer, holdMs);
      const rejoined = link.channel.onPeerRejoin;
      link.channel.onPeerRejoin = (peer) => {
        rejoined(peer);
        mapScene?.peerRejoined(peer);
      };
      // Our OWN connection, from this end: stop while it re-dials, carry on if it gets back in,
      // and "You were disconnected." if it does not.
      link.channel.onLinkLost = () => mapScene?.linkLost();
      link.channel.onRejoined = () => mapScene?.linkRestored();
      link.channel.onDisconnected = () => mapScene?.showDisconnected();
    }
    // The last stretch of the bar is a REAL load rather than a number climbing on its own: the
    // models and icons the opening minutes will ask for, fetched now instead of hitching the
    // frame each is first wanted on (MapViewerScene.preloadForStart — the job WC3's own
    // `Preload` natives do for a map). It is also what the hold below is spent on.
    const tailStart = performance.now();
    await mapScene?.preloadForStart((p) => loading?.setProgress(0.9 + 0.1 * p));
    if (rules && (await rules.ready) && mapScene) {
      mapScene.attachMatchLink(rules.link(config));
      rulesThread = rules;
      const scene = mapScene;
      rules.onLost = (why) => scene.rulesLost(why);
    } else rules?.stop(), (rules = null);
    // Our bar is full. Tell the room (a LAN match), and hold while any other machine is still
    // loading — their seats light as their messages arrive and the bar's caption becomes the
    // game's own "WAITING FOR OTHER PLAYERS". `waitForAll` gives up after a minute rather than
    // stranding a player whose opponent closed the tab (LOAD_GATE_TIMEOUT_MS).
    loading?.finish();
    if (gate) {
      gate.announce();
      await gate.waitForAll();
    }
    // Back into the seat only NOW, with the world standing: the host answers a returning player
    // with a full snapshot at once (MatchLink `owed`), and a world still loading would drop it.
    // Until it lands the match waits on the host behind "Waiting for host..." (`linkLost`).
    if (rejoin) {
      mapScene?.linkLost();
      rejoin.reclaimSeat();
    }
    // A SINGLE-PLAYER game does not begin on its own. The reference holds the finished screen
    // on `LOADING_PRESS_A_KEY` ("PRESS ANY KEY TO CONTINUE") and starts the match on the
    // player's key — a campaign chapter, whose title and blurb are on that screen to be read,
    // and a Custom Game off the Single Player menu alike. How long that takes is the player's
    // business, and nobody else is waiting on them.
    //
    // `link` is the whole test, and it is the right one: a match with a wire has other machines
    // on the far end of it, and none of them can be held on one player's keyboard. Multiplayer
    // keeps the gate above and the timed beat below.
    // …except a REPLAY, which is watched rather than played, and is played again from its start
    // every time the watcher goes back in time.
    if (HEADLESS) {
      // Nobody is looking: the match begins the moment it is standing.
    } else {
      if (!link && loading && !config.replay) await loading.waitForKey();
      else await wait(Math.max(MIN_FULL_BAR_MS, START_HOLD_MS - (performance.now() - tailStart)));
      // Taken away only once the match has actually DRAWN a frame behind it, so the first thing the
      // player sees is the map and never the black canvas it was on a moment ago.
      await nextFrame();
      await nextFrame();
    }
  } finally {
    // The screen goes, and the match begins in the same breath — whatever happened. A load
    // that THREW must not leave a frozen, silent world behind a dead loading screen.
    loading?.dispose();
    loadingCanvas.hidden = true;
    // …and its drawing buffer goes with it (the next loading screen sizes it again).
    loadingCanvas.width = 1;
    loadingCanvas.height = 1;
    mapScene?.holdAtStart(false);
    rules?.go();
    mapScene?.setLoadingScreen(false);
    sounds?.setLoadingGate(false);
  }
}

/**
 * How long the tail of a MULTIPLAYER load lasts — the preload, and then a beat on the full bar.
 *
 * OURS, not the game's: the developer asked for it, because a load that ends the instant the
 * bar fills never shows the player the screen they were waiting on. Measured from the START of
 * the preload rather than added after it, so the three seconds are spent LOADING on a cold
 * machine and idling on a warm one — either way the screen is up for the same three seconds
 * and the match begins when it comes down.
 *
 * A single-player load does not use it at all: that screen waits for a key instead, which is
 * the reference's own answer to the same problem and needs no number.
 */
const START_HOLD_MS = 3000;

/** …and the floor under that, so a preload that ate the whole beat still lets the filled bar
 *  be seen rather than flashing full for one frame. */
const MIN_FULL_BAR_MS = 500;

/** A map's gold mines, shops and start locations for the loading screen's minimap. */
function previewOf(bytes: Uint8Array): MapPreview | null {
  const vfs = resolver.installSource;
  if (!vfs) return null;
  try {
    return readMapPreviewBytes(vfs, bytes);
  } catch (err) {
    console.warn("[OpenWar3] couldn't read the map's minimap markers:", err);
    return null;
  }
}

/** The thread the match on screen has its rules on, if it has one. */
let rulesThread: RulesThread | null = null;

/**
 * Do this match's rules go on a thread of their own? One person, alone or with
 * computers, on any map but a campaign's, on a machine with the cores and the memory for a second copy of the
 * world. `?rules=thread` and `?rules=page` say so outright, and a `?dev` boot stays on the page:
 * its tools reach straight into the world. Null when they do, else why they stay on the page.
 */
function rulesStayBecause(config: MeleeConfig): string | null {
  const flags = new URLSearchParams(location.search);
  const said = flags.get("rules");
  if (said === "page") return "asked for";
  if (!mountedInstall() || typeof OffscreenCanvas === "undefined") return "nothing to start a thread with";
  if (config.campaign) return "a campaign chapter";
  if (config.observer || !config.slots.some((s) => s.controller === "user")) return "nobody plays";
  if (said !== "thread") {
    const { hardwareConcurrency, deviceMemory } = navigator as Navigator & { deviceMemory?: number };
    // A 32-bit build is told by its heap (electron/main.mjs HEAP_MIB): it has no room for two.
    const heap = (performance as Performance & { memory?: { jsHeapSizeLimit: number } }).memory?.jsHeapSizeLimit ?? 0;
    if (flags.has("dev")) return "a dev boot";
    if (mobilePerf() || hardwareConcurrency < 4 || (deviceMemory ?? 0) < 8 || heap < 2e9) {
      return `the machine (${hardwareConcurrency} cores, ${deviceMemory ?? "?"} GB, heap ${Math.round(heap / 1048576)} MB)`;
    }
  }
  return null;
}

function settledRace(s: SlotConfig): SlotConfig {
  const vfs = resolver.installSource;
  const own = vfs ? modRaces(vfs) : [];
  if (own.length && (s.controller === "user" || s.controller === "computer")) {
    // A seat that never saw the pulldown keeps the race of the four it has.
    const kept = s.modRace ?? (s.race === "random" ? 0 : own.find((r) => r.base === s.race)?.index ?? 0);
    const race = own.find((r) => r.index === kept) ?? own[Math.floor(Math.random() * own.length)];
    return { ...s, race: race.base, modRace: race.index, ...(kept ? {} : { random: true }) };
  }
  return s.race === "random" ? { ...s, race: resolveRace(s.race), random: true } : s;
}

/** The config with every roll in it made, so that two copies of the match make the same ones. */
function settled(config: MeleeConfig): MeleeConfig {
  const seat = config.slots.find((s) => s.id === config.localPlayer) ?? config.slots.find((s) => s.controller === "user");
  return {
    ...config,
    localPlayer: seat?.id,
    seed: config.seed ?? randomSeed(),
    slots: config.slots.map(settledRace),
  };
}

/** The relay peers of the OTHER machines in this match — everyone the gate waits for. A seat
 *  with no peer is an AI or an empty chair; ours is the seat `localPlayer` names. */
function remotePeers(link: MatchLinkSetup): number[] {
  return link.seats
    .filter((s) => s.peer !== undefined && s.id !== link.localPlayer)
    .map((s) => s.peer as number);
}

/**
 * Put the loading screen up over everything, on its own canvas (ui/loadingScreen.ts).
 *
 * A campaign chapter hands it the campaign INDEX's title lines rather than the map's, for the
 * same reason the quest log's header takes them: `NightElfX01`'s w3i calls itself "NightElfX01"
 * and the screen the player came from calls it "Chapter One — Rise of the Naga".
 */
async function showLoadingScreen(info: MapInfo, config: MeleeConfig, map: Uint8Array): Promise<LoadingScreen | null> {
  const install = resolver.installSource;
  if (!install) return null; // the zero-asset fallback has no art to put up
  // The screen reads the MAP's archive before the install's, as every other asset of the match
  // does (render/assetSolver.ts). It is where a map's own loading model lives (the w3i's
  // `loadingScreenModel` — which, read off the install alone, could never be found), and where
  // a map that names no model puts the art it means instead: it imports textures OVER the stock
  // screen's. Bleach vs One Piece ships `UI\Glues\Loading\Multiplayer\Loading-TopLeft.blp` and
  // the rest of the Human race screen's quarters, and the real 1.30.4 client shows its own
  // picture there; read from the install alone, we showed Blizzard's.
  let vfs: DataSource = install;
  try {
    // …and a custom campaign's chapter reads its campaign's archive next: the Demo chapters'
    // loading screens are `war3campImported\DemoLoad03.mdx`, imported once for all three.
    const custom = pendingCampaign ? customFor(pendingCampaign.key) : null;
    vfs = new LayeredDataSource([new MpqDataSource("map", map), ...(custom ? [custom.archive] : []), install]);
  } catch (err) {
    console.warn("[OpenWar3] loading screen: map archive unreadable, using the install's art:", err);
  }
  const chapter = pendingCampaign
    ? (customFor(pendingCampaign.key)?.campaign ?? campaigns.find((c) => c.key === pendingCampaign?.key))?.missions[pendingCampaign.index]
    : undefined;
  try {
    // Built while still HIDDEN, and revealed only once it resolves — `mountLoadingScreen`
    // decodes its art before it returns, so the menu's last frame gives way to a finished
    // picture instead of to a black canvas that fills in a beat later. The menu's own 3D scene
    // stops in the same breath: it is about to be thrown away, and the load is the one moment
    // the machine has something better to do than draw an invisible seascape.
    const screen = await mountLoadingScreen({
      container: loadingLayer, canvas: loadingCanvas, vfs, info, config,
      title: chapter?.header, subtitle: chapter?.name,
    });
    show("none");
    loadingCanvas.hidden = false;
    return screen;
  } catch (err) {
    console.warn("[OpenWar3] loading screen unavailable:", err);
    loadingCanvas.hidden = true;
    return null;
  }
}

/**
 * Let the browser paint. Every load step is fenced by one of these — see `startGame`.
 *
 * A HIDDEN tab is served no animation frames at all, so a player who alt-tabs while a map is
 * loading would stall the load itself at the next fence and not get it back until they looked
 * again. There is nothing to wait for there — what the fence buys is a chance to PAINT the
 * loading bar, and a hidden tab is painting nothing — so hand the step straight on instead,
 * both when we already know the tab is hidden and if it goes hidden while we are waiting.
 */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (document.hidden) return void setTimeout(resolve, 0);
    const onHide = (): void => { if (document.hidden) finish(); };
    let done = false;
    const finish = (): void => {
      if (done) return;
      done = true;
      document.removeEventListener("visibilitychange", onHide);
      resolve();
    };
    document.addEventListener("visibilitychange", onHide);
    requestAnimationFrame(finish);
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Enumerable unit models from the mounted install (portraits excluded). */
function listModels(): string[] {
  const vfs = resolver.installSource;
  if (!vfs) return [];
  return vfs
    .list()
    .filter((p) => /^units\\.*\.mdx$/i.test(p) && !/portrait/i.test(p))
    .sort();
}

async function viewModel(path: string): Promise<SequenceInfo[]> {
  const vfs = resolver.installSource;
  if (!vfs) throw new Error("Import a Warcraft III install first (click the menu status text).");
  show("model");
  if (!modelScene) modelScene = new ModelViewerScene(modelCanvas, vfs);
  const sequences = await modelScene.load(path);
  modelScene.start();
  return sequences;
}

function showTerrain(): void {
  show("bg");
  placeholderTerrain().start();
}

/** Throw away the map canvas and put a fresh one in its place — the last and biggest thing a
 *  match leaves behind, and the two ways it shows.
 *
 *  **The picture.** A canvas holds the last frame drawn into it, and `enterMap` reveals this
 *  one (`show("map")`) BEFORE the next match's viewer exists, let alone its map — seconds, on
 *  a map that isn't cached. So the first thing the second game shows is the last thing the
 *  first game showed, frozen at the moment you quit. Whether a `preserveDrawingBuffer: false`
 *  buffer survives that is up to the driver, which is exactly why it must not be left to it: a
 *  canvas that has never been drawn to cannot show anything but the `#map { background: #000 }`
 *  underneath it, on any machine.
 *
 *  **The memory.** A WebGL context belongs to its CANVAS, and `getContext()` hands back the one
 *  already there — so building the next match's viewer on this element puts it on the DEAD
 *  match's context, alongside every texture, buffer and shader the last map uploaded.
 *  mdx-m3-viewer never deletes a GL object and offers no teardown, so replacing the element is
 *  the only release there is. `loseContext` makes it immediate rather than whenever the old
 *  canvas is collected, and it is why the two halves live in one function: a lost context
 *  cannot be got back, so nothing may ever ask THIS canvas for one again.
 *
 *  Everything about `#map` is styled by that id (style.css), so the replacement inherits the
 *  whole look. */
function freshMapCanvas(): void {
  const gl = mapCanvas.getContext("webgl2") ?? mapCanvas.getContext("webgl");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  const next = document.createElement("canvas");
  next.id = "map";
  next.hidden = mapCanvas.hidden;
  mapCanvas.replaceWith(next);
  mapCanvas = next;
}

/**
 * Take the current match down — the half of leaving that is the same whatever comes next.
 *
 * Shared by `exitToMenu` (which then shows a glue screen) and by `changeLevel` (which then
 * starts the next chapter). It deliberately does NOT touch `pendingCampaign`: who the match
 * belonged to is the caller's business, and a chapter hand-off keeps the campaign.
 */
function endMatch(): void {
  const played = !!mapScene;
  mapScene?.dispose(); // …which silences the match's audio and flushes what it put on the page
  mapScene = null;
  // …and the canvas the match rendered into, WITH its WebGL context — but only if there was
  // one, since asking an untouched canvas for a context just to lose it would leave the next
  // match nothing to draw on.
  if (played) freshMapCanvas();
  meleeConfig = null;
  // The player's own Sound levels, stated again now that the map's mix is off them
  // (SoundBoard.endMatch).
  if (sounds) applyAudioOptions(sounds, loadOptions());
  // The match owned the relay connection from the moment the LAN screen handed it over, so
  // leaving the match is what closes it. Skipping this would leave the room listed and the
  // socket open behind a player who is back at the main menu.
  if (matchLink && matchBegan !== null) onlineLobby()?.report("match-end", { secs: Math.round((Date.now() - matchBegan) / 1000) });
  matchBegan = null;
  rulesThread?.stop();
  rulesThread = null;
  void matchLink?.channel.close?.();
  matchLink = null;
  lan = null; // the wire the match owned is closed; a fresh LAN session opens a fresh one
  // …and the map's bytes go with it. `restartMatch` reads them BEFORE calling this, so the
  // one caller that still wants them has them; everyone else is leaving for good.
  lastMatch = null;
}

/** Leave the current match (F10 → End Game): tear down the map scene and return to
 *  the menu it was started from (`afterMatch`) over its animated 3D scene. A fresh scene is built next game.
 *
 *  `scores` puts the SCORE SCREEN between the two (issue #199) — handed over by every quit that
 *  asks for one (MapViewerScene.leave), and dismissed by its OK. */
/** The patch level a replay or a saved game changed, to put back when it is left. */
let patchWas: string | null = null;

/** The screen the running match was SET UP on, which is where leaving it goes back to: the Custom
 *  Game screen, still on the map just played and with its player rows back at their defaults, as
 *  the original does it, or the list of LAN games. Null is the main menu, for a match that no such
 *  screen started (a replay, a saved game, a seat walked back into). A chapter has its own list. */
let afterMatch: ((vfs: DataSource) => GlueScreenDef) | null = null;

function exitToMenu(scores: ScoreTable | null = null): void {
  endMatch();
  replayKeys = null; // a watched replay's save points go with it (they can be hundreds of MB)
  if (patchWas !== null) {
    setPatchLevel(patchWas);
    patchWas = null;
  }
  // …and back onto the MELEE tables. The menus read object data too — the Custom Game screen's
  // map previews, the hotkey editor's cards, every tooltip — and the set a chapter left behind
  // is not the one the shell should be describing. The next match sets it again from its own
  // map (startGame).
  setMapDataSet("melee");
  document.body.classList.remove("in-game"); // reveal the main-menu panel again
  const vfs = resolver.installSource;
  // A campaign chapter returns to the chapter LIST it was started from — the reference drops
  // you back on the campaign screen, with the chapter you just finished now behind you.
  const campaign = pendingCampaign;
  pendingCampaign = null;
  // …unless the chapter asked for the list of CAMPAIGNS (`ForceCampaignSelectScreen`, which
  // `SetCampaignAvailableBJ` ends on): the last chapter of the Prologue hands the player The
  // Scourge of Lordaeron, not its own two chapters again. The campaign it lands ON is the one
  // after the campaign just played, when finishing this chapter has opened it — the script's
  // own `SetCampaignMenuRace` picks by race, and four of the five races name two campaigns.
  // A custom campaign has no list of campaigns to land on but the Custom Campaign screen's.
  const custom = campaign ? customFor(campaign.key) : null;
  if (custom && campaignSelectForced) {
    campaignSelectForced = false;
    const toCustom = (): void => void showMenuBackground(vfs).then(() => { if (vfs) void glue.show(customCampaignScreen(vfs)); });
    lastScores = scores ?? lastScores;
    if (scores && vfs) void showScoreScreen(vfs, scores).then(toCustom);
    else toCustom();
    return;
  }
  if (campaign && campaignState && campaignSelectForced) {
    const next = campaigns.findIndex((c) => c.key === campaign.key) + 1;
    campaignState.chapters = false;
    if (next > 0 && next < campaigns.length && isCampaignOpen(campaigns, next)) campaignState.campaign = campaigns[next];
  }
  campaignSelectForced = false;
  // Thrown out of a LAN game that may still hold the seat: the main menu is where "Reconnect?" is
  // asked (offerReconnect), so that is where it goes.
  const lost = afterMatch === lanScreen && !!new LanLobby(() => new WebSocketTransport()).pendingMatch()?.match;
  const behind = lost ? null : afterMatch;
  afterMatch = null;
  const toMenu = (): void => void showMenuBackground(vfs).then(() => {
    if (!vfs) return;
    // glue.show() plays the chrome's Birth itself, so the DOM and the panel arrive together.
    if (campaign && campaignState) void glue.show(campaignScreen(vfs));
    else void glue.show((behind ?? mainMenuScreen)(vfs));
  });
  lastScores = scores ?? lastScores;
  if (scores && vfs) void showScoreScreen(vfs, scores).then(toMenu);
  else toMenu();
}

/**
 * The score screen (ui/scoreScreen.ts), up on the loading screen's layer and canvas — the other
 * full-window picture that stands between the menus and a match, and idle whenever this one is.
 * Resolves on OK. A screen that cannot be built (the install lacks its art) is skipped rather
 * than leaving the player on a black window.
 */
/** The last score table shown — kept for the `window.openwar3.scoreScreen()` probe, which puts the
 *  screen back up without playing a match to its end again. */
let lastScores: ScoreTable | null = null;

async function showScoreScreen(vfs: DataSource, table: ScoreTable): Promise<void> {
  show("none");
  try {
    let done: () => void = () => {};
    const ok = new Promise<void>((resolve) => { done = resolve; });
    // The match just played, when it was recorded: Save Replay keeps it under a name. The name
    // offered is the map's and when it was played (render/mapViewer.ts `suggestedName`).
    const rec = lastRecordedReplay();
    const screen = await mountScoreScreen({
      container: loadingLayer, canvas: loadingCanvas, vfs, table,
      localPlayer: table.viewer, onOk: () => done(),
      replay: rec ? { sink: rec.sink, written: rec.written, suggested: rec.suggested } : undefined,
    });
    loadingCanvas.hidden = false;
    // The featured race's VictoryMusic / DefeatMusic (war3skins) under it, as the reference plays.
    const music = scoreScreenMusic(vfs, table, table.viewer);
    if (music) sounds?.playMusic(music);
    await ok;
    glueAudio?.click();
    // Leave through BLACK: the screen fades out where it stands, and the menu's own cover takes
    // over at full black before the screen comes down — the score screen lives on the loading
    // screen's layer, above the menus' fade, so the menu is built under black and the black
    // lifts as its panels arrive (Glue.show). The duration is the edition switch's: this too is
    // the whole picture changing under the player, not a cut between two screens of one menu.
    await fadeOutLayer(loadingLayer, WORLD_FADE_MS);
    await glue.cover();
    screen.dispose();
  } catch (err) {
    console.warn("[OpenWar3] score screen unavailable:", err);
  }
  loadingCanvas.hidden = true;
  loadingLayer.querySelector(".score-fade")?.remove();
}

/** Bring a black veil up over everything on `layer` (the loading layer's canvas sits under it
 *  too) and resolve once it is opaque. The caller removes it. */
async function fadeOutLayer(layer: HTMLElement, ms: number): Promise<void> {
  const veil = document.createElement("div");
  veil.className = "glue-fade score-fade";
  veil.style.transitionDuration = `${ms}ms`;
  veil.style.zIndex = "1000"; // over the score screen's own frames, which stack inside this layer
  layer.appendChild(veil);
  void veil.offsetWidth; // commit the transparent start, or the fade is a cut
  veil.classList.add("glue-fade-on");
  await new Promise((r) => setTimeout(r, ms));
}

// Boot flow (issue #54): the WC3 menus are constructed from the install's own
// UI\FrameDef\*.fdf files, so we gate on loading the game files first — a single
// button over the flying terrain — then build the FDF main menu and continue.
let gate: { dispose(): void } | null = null;

/** Build the authentic FDF-driven main menu; fall back to the flat skin if the install
 *  lacks the glue files or the FDF fails to construct. Every screen the game can reach is
 *  now built from the FrameDef — the Custom Game screen included — so the flat menu is a
 *  diagnostic, not a second way to play: it can only tell the player what's missing. */
async function showMainMenu(vfs: DataSource): Promise<void> {
  try {
    await glue.show(mainMenuScreen(vfs));
  } catch (err) {
    console.warn("[OpenWar3] FDF main menu unavailable, using flat menu:", err);
    mountMainMenu(ui, resolver, {
      onSinglePlayer: () => window.alert(
        "This install is missing the UI\\FrameDef\\Glue files the menus are built from, " +
        `so the game can't be set up. Re-import a complete Warcraft III folder. We recommend ${RECOMMENDED_INSTALL}.`,
      ),
    });
  }
}

/** What the page itself wears of the game's art: the pointer, and the panels every hover hint and
 *  right-click menu is drawn in. */
function dressPage(vfs: DataSource): void {
  applyMenuCursor(vfs); // WC3 human hand cursor in the menus
  // Every `setGameTip` hover hint from here on wears the game's tooltip art (the command card's border strip
  // and fill), menus included — the update prompt's release link is up before any screen that
  // could otherwise have dressed it (src/ui/updatePrompt.ts).
  const blp = (path: string): HTMLCanvasElement | null => {
    const bytes = vfs.rawBytes(path);
    return bytes ? blpToCanvas(bytes) : null;
  };
  setGameTipSkin(tooltipSkinVars(blp));
  setContextMenuSkin(blp); // …and so does every right-click menu (src/ui/contextMenu.ts)
}

/** Everything mounting an install sets up EXCEPT showing the menu: the resolver, the map list,
 *  the cursor and the audio. Split out from onFilesLoaded because a scripted boot that goes
 *  straight into a match (src/dev/devBoot.ts) needs all of this and none of the menu. */
function mountInstall(load: GateLoad): void {
  resolver.setInstall(load.vfs);
  // The install doors carry `Campaigns\*.w3n` in the same list (assets/opfs.ts `installMaps`);
  // they are the Custom Campaign screen's, never a map to start.
  installMaps = new Map([...load.maps].filter(([path]) => !isCampaignFile(path))); // the Custom Game screen's map list
  installCampaigns = new Map([...load.maps].filter(([path]) => isCampaignFile(path)));
  customOpen = null;
  installFlavour = load.flavour; // …and which game files a replay says it was played on
  ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {}).vfs = load.vfs;
  gate?.dispose();
  gate = null;
  dressPage(load.vfs);
  applyGameFont(load.vfs); // Friz Quadrata TT, out of the install's own Fonts\ (issue #72)
  // Audio: every sound comes out of the archives, so this is the first moment it can exist.
  // The gate button the player just pressed is also the gesture that opens the browser's
  // autoplay gate, so the theme can start with the menu.
  // …except in a HEADLESS instance, which is heard by nobody: no board, so no sound is decoded.
  if (HEADLESS) return;
  sounds = new SoundBoard(load.vfs);
  // Honour the volumes/toggles the player saved last time (issue #81) from the very first
  // sound — before the menu theme starts below, so it comes up at the chosen music volume.
  applyAudioOptions(sounds, loadOptions());
  glueAudio = new GlueAudio(sounds, load.vfs);
  setFdfClickSound(() => glueAudio?.click()); // every FDF button, menu and in-game alike
  // Open the audio context NOW, on the gesture that got us here, and not at the first sound.
  // Resuming it is asynchronous, and the first sound the menu makes is the whoosh on the very
  // first frame of the main menu's Birth — ask for the context only then and that whoosh is
  // played into a context that is still suspended, i.e. dropped. The model load below buys the
  // resume all the time it needs.
  sounds.unlock();
}

/** Bring up the main menu over its animated 3D scene. The scene has to exist before the menus
 *  do: it owns the panel chrome whose Birth/Death clips time their transitions (ui/glue.ts). */
function showMenu(load: GateLoad): void {
  void showMenuBackground(load.vfs).then(() => {
    glue.setScene(menuScene);
    // …and once it is up, the one-time "your graphics may struggle" question for a machine on
    // integrated or software graphics (src/ui/weakGpu.ts).
    void showMainMenu(load.vfs).then(() => {
      // The menu is up and its world is drawing, so this launch's renderer WORKS — which is what
      // keeps an Experimental one chosen for the next launch (electron/main.mjs RENDERER).
      confirmNativeRenderer();
      // Never on Android: EVERY phone is a mobile GPU, so the question would be asked of all of
      // them, and its answer — 1280x720 and every row at its lowest — is a desktop laptop's.
      if (isAndroidApp()) return;
      return maybeAskWeakGpu(ui, load.vfs, gpuToJudge(webgl.renderer));
    });
    // The desktop app asked GitHub for a newer version seconds after launch; this is the first
    // moment there is a screen worth interrupting, and the game's own message box to do it in
    // (src/ui/updatePrompt.ts). A no-op in a browser, which updates by being reloaded.
    watchForUpdates(ui, load.vfs);
  });
}

/** Hand off from the load gate to the main menu once the archives are mounted. */
function onFilesLoaded(load: GateLoad): void {
  mountInstall(load);
  showMenu(load);
}

// The right mouse button belongs to the GAME (it is the move/attack order), and a game has no
// browser context menu — anywhere, on any surface: the 3D canvas, the HUD, the menus. The
// individual canvases already swallowed it; this closes the rest of the page.
window.addEventListener("contextmenu", (e) => e.preventDefault());

// A gamepad (issue #162) may be paired from any screen — the menus as much as a match — so its
// poll runs for the life of the page. See ui/gamepad.ts.
startGamepad();

// Boot. Normally the load gate: a human picks their Warcraft III folder, because that gesture
// is also what opens the browser's autoplay gate. Under `?dev` on a DEV SERVER ONLY, a scripted
// boot fetches the install over HTTP instead, so the game can be driven — and driven twice at
// once, from two player slots — by automation. `import.meta.env.DEV` is a compile-time constant
// that Vite folds to `false` for `pnpm build`, so this branch and the dynamic import inside it
// are dropped from the bundle entirely; there is no path from a shipped artifact to an asset
// route. See src/dev/devBoot.ts and tools/vite-plugin-dev-install.ts.
// …but first, whether there is anything to draw WITH (render/webglSupport.ts). A machine whose
// driver gives the page no usable WebGL gets a screen that says so, in place of every boot below
// — dev boot included, so the screen can be checked with `--disable-3d-apis`.
const webgl = probeWebgl();
if (!webgl.ok) {
  mountNoWebgl(ui, webgl);
} else if (headlessBridge()) {
  // A HEADLESS INSTANCE: one match off the test tool's job, nothing drawn (src/headlessBoot.ts).
  void headlessBoot(headlessBridge()!, {
    mountInstall,
    startGame: (map, info, config, mapPath) => startGame(map, info, config, undefined, undefined, mapPath),
    scene: () => mapScene,
    onExit: (fn) => (headlessExit = fn),
  });
} else if (replayBridge()) {
  // A REPLAY WINDOW: another version's replay, opened by a later desktop app in this version's
  // own page (src/replayBoot.ts). It watches the one replay it is handed and nothing else.
  void replayBoot(ui, replayBridge()!, { mountInstall, watchReplay });
} else if (import.meta.env.DEV && new URLSearchParams(location.search).has("dev")) {
  void import("./dev/devBoot")
    .then((m) =>
      m.devBoot({
        mountInstall,
        showMenu,
        startGame,
        watchReplay,
        startChapter,
        startCredits: () => startCredits(resolver.installSource!),
        loadSavedGame,
      }),
    )
    .catch((err) => {
      console.error("[dev-boot] failed:", err);
      gate = mountLoadGate(ui, onFilesLoaded); // fall back to the human path
    });
} else {
  gate = mountLoadGate(ui, onFilesLoaded);
}

// Console hooks for the phase exit criteria (see README "Testing manually").
(window as unknown as { openwar3: Record<string, unknown> }).openwar3 = {
  resolver,
  decodeBlp,
  listModels,
  viewModel,
  setSequence: (index: number) => modelScene?.setSequence(index),
  showTerrain,
  loadMap: async (file: File) => enterMap(new Uint8Array(await file.arrayBuffer()), file.name),
  meleeConfig: () => meleeConfig,
  mainMenu: () => glue.screen,
  menuScene: () => menuScene,
  mapScene: () => mapScene, // the live match, for the two-client LAN harness's eval probes
  matchLink: () => matchLink, // …and its wire: `.channel.isDirect(peer)` / `.counts` (net/directLink.ts)
  // The score screen again, over whatever is up, on the last table (or one handed in) — a probe
  // for laying it out without finishing a match each time. Resolves on its OK.
  scoreScreen: (table?: ScoreTable) => {
    const vfs = resolver.installSource;
    const t = table ?? lastScores;
    // Over a menu that is already up there is no `show` to lift the black it leaves through.
    return vfs && t ? showScoreScreen(vfs, t).then(() => glue.uncover()) : Promise.resolve();
  },
  lastScores: () => lastScores,
  // SAVED GAMES (issue #159): save the match on screen under a name, and load one by its name.
  saveGame: (name: string) => saveCurrentGame(name),
  loadGame: (name: string) => loadOrExplain(name),
  loadSavedGame: (name: string) => loadSavedGame(name),
  // Watch a replay out of the replay folder by its file name (issue #158).
  watchReplay: async (name = "LastReplay.o3r") => {
    const bytes = await replaySink()?.read(name);
    if (!bytes) throw new Error(`no replay named ${name}`);
    await watchReplay(await decodeReplay(bytes));
  },
  // Voice Control's mapping without a microphone (src/voice/control.ts).
  voiceSay,
  voicePreroll: voicePrerollState,
  voiceHear,
};
