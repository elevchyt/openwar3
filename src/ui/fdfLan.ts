import type { DataSource } from "../vfs/types";
import { edition } from "../data/edition";
import { gameSpeedLabel, toGameSpeed } from "../data/gameSpeed";
import type { MapInfo } from "../world/mapInfo";
import type { MapPreview } from "../world/mapPreview";
import type { FdfFrame } from "./fdf/parser";
import type { FdfLibrary } from "./fdf/library";
import { mountFdfScreen, type FdfScreen } from "./fdf/render";
import { fitBeside, fitLine, NAME_MIN_SCALE, unfitLine, type ListItem } from "./fdf/widgets";
import { reachabilityLine, type LanLobby, type LobbyState } from "../net/lobby";
import { clipPlayerName, MAX_PLAYER_NAME } from "../data/playerName";
import { cleanName, makeName } from "../net/wordFilter";
import { RefreshCw, createElement as lucideIcon } from "lucide";
import { setGameTip } from "./gameTip";
import { LABEL_GOLD } from "./glueColors";
import type { StartMatch } from "../net/protocol";
import { advancedOf, mapFlagsOf, visibilityFog } from "../net/advancedOptions";
import { LAN_JOIN_OVERRIDE, OW3_STRINGS } from "../overrides";
import { showJoinAddressDialog, type JoinAddressDialog } from "./joinAddressDialog";
import { observerBase, type MeleeConfig, type SlotConfig } from "./lobby";
import type { Race } from "../data/races";
import {
  INFO_ROWS, adopt, baseName, clearMapInfo, fillMapInfo, findFrame, layoutInfoPane,
  loadMinimapIcons, nudgeX, paneRowsToHide, readMapInfo, readMapPreviewFor, setProp,
} from "./mapBrowser";
import { widescreen } from "./widescreen";
import { localMapPath, requestMapWriteAccess } from "../assets/downloadedMaps";
import { showMapDownload } from "./mapDownload";

// The Multiplayer screen (the game's "Local Area Network"), built from the game's own
// UI\FrameDef\Glue\LocalMultiplayerJoin.fdf.
//
// WC3's LAN screen lists GAMES on the network, not room codes — and that maps exactly onto
// what our relay serves (src/net/protocol.ts `RoomInfo`), so the original layout needs no
// reinterpretation: the relay IS the discovery mechanism the screen was designed around.
//
// Like Skirmish.fdf, this file declares GameListContainer as an EMPTY frame that the engine
// fills at runtime, so we compose MapListBox.fdf into it through `buildRoot` — the same hook
// and the same reason as ui/fdfSkirmish.ts. Its GameSummaryPanel takes MapInfoPane.fdf, the
// same pane the Custom Game screen carries, showing the MAP of whichever game is highlighted.
//
// This screen is the BROWSER and nothing more (issue #77). Creating a game goes to the create
// screen to pick a map (ui/fdfLanCreate.ts) and joining one goes to the game LOBBY
// (ui/fdfLanLobby.ts, UI\FrameDef\Glue\GameChatroom.fdf) — which is what the real client does,
// and it is why the room's roster is no longer squeezed into this screen's game list: it has a
// screen of its own, with a row per slot.
//
// A room advertises its map's PATH, and every client opens that path in its own install — see
// src/net/protocol.ts `RoomInfo.mapPath`. A player who does not have the map is told so, and
// joining FETCHES it from the host before the lobby opens, as Warcraft III's own lobby sent a
// custom map to whoever lacked it (ui/mapDownload.ts) — kept in `Maps\Download\` from then on.

const MAP_LIST_FDF = "UI\\FrameDef\\Glue\\MapListBox.fdf";
const MAP_INFO_FDF = "UI\\FrameDef\\Glue\\MapInfoPane.fdf";

/** The stat rows this screen's SHORT summary pane carries: everything but the description,
 *  which needs more height than GameSummaryPanel has (see buildLanRoot). */
const SUMMARY_ROWS = INFO_ROWS.slice(0, 3);

export interface LanHandlers {
  onCancel: () => void;
  /** Go pick a map to host (ui/fdfLanCreate.ts). The room is announced from there, and the
   *  host lands straight in the lobby — it never comes back through this screen. */
  onCreateGame: () => void;
  /** We are in a room: show the game lobby. Fired the moment the relay confirms the join. */
  onJoined: (mapPath: string, info: MapInfo) => void;
  /** The host handed us its map (ui/mapDownload.ts): `path` is its key in the install's list
   *  from now on, and `file` its bytes. */
  onMapDownloaded: (path: string, file: File) => void;
}

export async function mountLanScreen(
  container: HTMLElement,
  vfs: DataSource,
  maps: Map<string, File>,
  lobby: LanLobby,
  /** Resolves when the relay connection is up (or rejects with why it is not). Owned by
   *  main.ts along with the lobby, because both outlive this screen. */
  connected: Promise<void>,
  h: LanHandlers,
): Promise<FdfScreen> {
  const minimapIcons = loadMinimapIcons(vfs);
  let screen: FdfScreen;
  /** The screen's own strings — GAMELIST_OBSERVERS, the Game Speed words — captured on build. */
  let strings: FdfLibrary | null = null;
  /** The lobby OUTLIVES this screen (main.ts owns it), and the screen it hands over to
   *  installs its own `onChange` while this one is still mounted — GlueManager builds the
   *  next screen before tearing down the last. So the handler below stays installed and goes
   *  quiet instead, rather than being cleared on a dispose that runs too late to matter. */
  let alive = true;

  // The map of the game highlighted in the list. Null while we have no map for it (`missing`).
  let shown: MapInfo | null = null;
  /** …and its markers — start locations, gold mines, the neutral buildings — read out of the
   *  map file a beat after the summary, exactly as the host's own map picker shows them. */
  let preview: MapPreview | null = null;
  /** The highlighted game's map is not in THIS install: its name, for the message. */
  let missing: string | null = null;
  /** Which game in the list is highlighted. */
  let picked: string | null = null;
  /** The Servers List box while it is up. Held so the lobby's own changes reach it: a relay
   *  that starts answering does so on a timer, with nobody having clicked anything. */
  let serversDialog: JoinAddressDialog | null = null;

  // The name you appear as. WC3 remembers this between sessions; so do we.
  const savedName = savedPlayerName();
  const playerName = (): string => screen.editBox("PlayerNameEditBox")?.value?.trim() || savedName;

  /** Read the map a room is advertising, out of OUR install. */
  const showMapOf = async (room: { mapPath: string; mapName: string } | null): Promise<void> => {
    shown = null;
    preview = null;
    missing = null;
    if (!room?.mapPath) { render(screen, lobby.snapshot); return; }
    // The host's path, or a copy an earlier game left in Maps\Download\.
    const path = localMapPath(maps, room.mapPath);
    const info = path ? await readMapInfo(maps, path) : null;
    if (info) shown = info;
    else missing = room.mapName || baseName(room.mapPath);
    render(screen, lobby.snapshot);
    if (!info || !path) return;
    // The markers need the map's terrain header and unit list unpacked — a second read, and
    // only for the one game highlighted. Ignored if the highlight has moved on meanwhile.
    const markers = await readMapPreviewFor(vfs, maps, path);
    if (!alive || shown !== info) return;
    preview = markers;
    render(screen, lobby.snapshot);
  };

  screen = await mountFdfScreen({
    container,
    vfs,
    fdfPath: "UI\\FrameDef\\Glue\\LocalMultiplayerJoin.fdf",
    includeFdf: [MAP_LIST_FDF, MAP_INFO_FDF],
    rootFrame: "LocalMultiplayerJoin",
    buildRoot: (lib) => { strings = lib; return buildLanRoot(lib); },
    buttonWidthScale: 1.35,
    // Our own line under the info text: whether other machines can reach this one, and where.
    // The 2003 screen has no frame for it because the 2003 game broadcast — see the override.
    overrides: [OW3_STRINGS, LAN_JOIN_OVERRIDE],
    // The engine's own strings assume Blizzard's LAN browser; ours says what it does.
    textOverrides: {
      CustomCreateTitle: "Multiplayer",
      CustomCreateInfo: "Games on your network appear below.",
      GameListTitle: "Network Games",
      CreateButtonText: "Create Game",
      ServersListButtonText: "Servers List",
      JoinButtonText: "Join Game",
    },
    // Load a saved game over the network — not in scope, and greying it out is more honest
    // than a button that does nothing.
    hidden: ["LoadBackdrop", ...paneRowsToHide(SUMMARY_ROWS)],
    handlers: {
      CreateButton: () => {
        remember();
        h.onCreateGame(); // pick a map first — the room is announced on the way into the lobby
      },
      JoinButton: () => join(),
      // The machines we watch for games — OpenWar3's own dialog, because the game we are
      // copying broadcast and never needed one (src/ui/joinAddressDialog.ts).
      ServersListButton: () => {
        void showJoinAddressDialog({
          container,
          vfs,
          lobby,
          onChange: () => { if (alive) render(screen, lobby.snapshot); },
          onClosed: () => { serversDialog = null; },
        }).then((d) => { serversDialog = d; });
      },
      CancelButton: () => h.onCancel(),
      // Another made name, kept at once, as a typed one is when the box is left.
      PlayerNameRefreshButton: () => {
        const box = screen.editBox("PlayerNameEditBox");
        const name = freshPlayerName(box?.value?.trim() || savedName);
        if (box) box.value = name;
        writePlayerName(name);
      },
    },
    onBuild: (s) => {
      const refresh = s.frame("PlayerNameRefreshButton");
      if (refresh) dressNameRefreshButton(refresh);
      const typed = s.frame("PlayerNameEditBox")?.querySelector("input");
      if (typed) typed.maxLength = MAX_PLAYER_NAME;
      // A name is judged when the player has done typing it, not letter by letter.
      s.frame("PlayerNameEditBox")?.addEventListener("focusout", () => { if (alive) remember(); });
      render(s, lobby.snapshot);
    },
  });

  /** Settle the name in the box: cleaned of anything the word filter refuses, shown as what it
   *  became, and remembered. Answers with it. */
  const remember = (): string => {
    const name = cleanName(playerName(), Math.random);
    const box = screen.editBox("PlayerNameEditBox");
    if (box && box.value.trim() && box.value.trim() !== name) box.value = name;
    writePlayerName(name);
    return name;
  };

  /** Join the highlighted game. A map we lack is about to be downloaded and kept, and the
   *  browser grants the right to write it only out of a click — this one (assets/downloadedMaps.ts). */
  function join(): void {
    if (!picked) return;
    const name = remember();
    if (missing) void requestMapWriteAccess();
    lobby.join(picked, name);
  }
  const nameBox = screen.editBox("PlayerNameEditBox");
  if (nameBox) nameBox.value = savedName;

  const onLobby = (s: LobbyState): void => {
    if (!alive) return;
    serversDialog?.refresh();
    // The relay confirmed a join: the room has a screen of its own now (issue #77).
    if (s.phase === "joined" && s.room) {
      const room = s.room;
      alive = false;
      const path = localMapPath(maps, room.mapPath);
      if (path) {
        void readMapInfo(maps, path).then((info) => {
          if (info) h.onJoined(path, info);
        });
        return;
      }
      void download(room);
      return;
    }
    render(screen, s);
  };
  lobby.onChange = onLobby;

  /** We are in a room whose map this install lacks: fetch it from the host, then go on to the
   *  lobby with it. Cancelled, failed or overtaken by the match, the room has been left and this
   *  screen takes the lobby back. */
  async function download(room: { mapPath: string; mapName: string; hostName: string; version?: string }): Promise<void> {
    const got = await showMapDownload({
      container,
      vfs,
      lobby,
      mapPath: room.mapPath,
      mapName: room.mapName || baseName(room.mapPath),
      hostName: room.hostName,
      hostVersion: room.version,
      // Tried on a copy of the list with the map in it, so a map that will not open is said in
      // the box — and never joins the list.
      readable: async (key, file) => (await readMapInfo(new Map([...maps, [key, file]]), key).catch(() => null)) !== null,
      // The table answers a key it does not hold with the key itself — NetworkStrings.fdf is not
      // mounted on this screen — and that is "no string", not a line to print.
      string: (key) => {
        const text = strings?.string(key);
        return text && text !== key ? text : null;
      },
    }).catch((err: unknown) => {
      console.warn("[OpenWar3] map download dialog failed:", err);
      lobby.leave();
      return null;
    });
    if (got) maps.set(got.key, got.file);
    const info = got ? await readMapInfo(maps, got.key).catch(() => null) : null;
    if (got && info) {
      h.onMapDownloaded(got.key, got.file);
      h.onJoined(got.key, info);
      return;
    }
    if (got) {
      maps.delete(got.key); // arrived, but not a map this game can read
      lobby.leave();
    }
    alive = true;
    lobby.onChange = onLobby;
    void showMapOf(lobby.snapshot.rooms.find((r) => r.key === picked) ?? null);
  }
  render(screen, lobby.snapshot);

  const dispose = screen.dispose.bind(screen);
  screen.dispose = (): void => { alive = false; dispose(); };

  // Connecting can fail for exactly one interesting reason — no relay is running — and the
  // fix is a command, so say it on screen rather than only in the console.
  connected.catch((err: Error) => {
    screen.setText("CustomCreateInfo", `|cffff8080${err.message}|r`);
    // …but a server that IS answering is still a list to play from — the official one, on a page
    // served with no relay of its own — and `render` gives the buttons back as the lobby says so.
    if (lobby.snapshot.phase === "browsing") return;
    screen.setEnabled("CreateButton", false);
    screen.setEnabled("JoinButton", false);
  });

  return screen;

  /** Paint the current lobby state onto the screen. */
  function render(s: FdfScreen, st: LobbyState): void {
    const list = s.list("MapListBox");
    // Only games on THIS client's edition: a Reign of Chaos match and an expansion one read
    // different object tables and cannot be joined across (src/net/protocol.ts RoomInfo.edition).
    st = { ...st, rooms: st.rooms.filter((r) => (r.edition ?? "tft") === edition()) };
    // A row is the game's name and its seats, "(1/2)", in the same face as the name and in the
    // LABEL gold the screen's own captions wear (StandardLabelTextTemplate's 0.99 0.827 0.0705)
    // — and, for a game that takes observers, the game's own GAMELIST_OBSERVERS " (observers)".
    const observersTag = strings?.string("GAMELIST_OBSERVERS") ?? " (observers)";
    list?.setItems(
      st.rooms.map((r): ListItem => ({
        // The KEY, not the relay's room id: with more than one machine's games in the list
        // those ids collide (src/net/lobby.ts `ListedRoom`).
        value: r.key,
        label: r.name,
        // A long name is cut; who is in the game never is.
        tail: `${r.observers ? `${observersTag.trim()} ` : ""}|cff${LABEL_GOLD}(${r.players}/${r.maxPlayers})|r`,
      })),
    );
    list?.setEnabled(true);
    // Highlighting a game shows ITS map in the summary pane — which is the whole point of
    // the pane on this screen: you look at the map before you decide to join.
    if (list) {
      list.onChange = (value) => {
        picked = value;
        const room = lobby.snapshot.rooms.find((r) => r.key === value);
        void showMapOf(room ?? null);
      };
      list.onActivate = () => join();
      if (picked) list.select(picked);
    }
    s.setText("GameListTitle", "Network Games");
    // The two rows under the summary: who made the game, and the speed the host set it to on
    // the create screen's slider (src/data/gameSpeed.ts) — Fast when the room does not say.
    const room = picked ? st.rooms.find((r) => r.key === picked) : null;
    s.setText("GameCreatorValue", room?.hostName ?? "");
    fitBeside(s.frame("GameCreatorLabel"), s.frame("GameCreatorValue"));
    s.setText("GameSpeedValue", room ? gameSpeedLabel(toGameSpeed(room.speed), strings ?? null) : "");
    const speedValue = s.frame("GameSpeedValue");
    if (speedValue) speedValue.style.whiteSpace = "nowrap"; // "Fast (Default)" on one line
    if (!st.error) {
      s.setText(
        "CustomCreateInfo",
        missing
              // One line where it can be — the panel has room for one above our reachability line.
              ? `Joining will download ${missing}.`
          : st.rooms.length
            ? "Select a game and choose Join."
            : "No games found. Create one.",
      );
    }

    // The line naming a map to download is held to ONE: a long name wrapped it up over the
    // panel's title and down over our reachability line. Everything else there may wrap.
    const info = s.frame("CustomCreateInfo");
    if (info && missing && !st.error) fitLine(info, NAME_MIN_SCALE);
    else if (info) unfitLine(info);

    // What the relay told us about this machine (`HostInfo`) — ours, not WC3's, in a frame of
    // our own under the screen's own sentence. Only the WARNING half: this screen says when
    // nobody can see your games, because nothing else ever will, but it does not print the
    // address. That belongs where it is USED — on the game lobby, beside a game there is
    // something to join, and in the Join Server dialog where the addresses live.
    const reach = reachabilityLine(st.host);
    s.setText("NetworkStatusText", reach?.warn ? `|cffff8080${reach.text}|r` : "");

    // The map summary: the highlighted game's map, with its markers once they have been read.
    if (shown) fillMapInfo(s, shown, preview, minimapIcons);
    else clearMapInfo(s);

    if (st.error) s.setText("CustomCreateInfo", `|cffff8080${st.error}|r`);

    s.setEnabled("CreateButton", st.phase === "browsing");
    s.setEnabled("JoinButton", st.phase === "browsing" && !!picked);
  }
}

/** Where the name is kept. Storage can throw (a private window, site data blocked), and the LAN
 *  screen must still open then — it just forgets the name, as every other store here does. */
const PLAYER_NAME_KEY = "openwar3.playerName";

/** Set once the stock "Player" a store may still hold has been traded for a made name. A player
 *  who TYPES "Player" after that keeps it; the migration runs once per machine, not per read. */
const PLAYER_NAME_MIGRATED_KEY = "openwar3.playerName.madeV1";

/** The name every machine used to start out with, which put a whole room under one name. */
const STOCK_NAME = "Player";

/**
 * The name this machine plays under, cleaned (one remembered from before the word filter, or from
 * before names were held to `MAX_PLAYER_NAME`, may need it, and what it becomes is then the one
 * remembered) — what the create screen announces
 * its room as, and what a joiner appears as in the lobby's rows. Kept in localStorage, as WC3
 * keeps it between sessions, so every LAN screen reads the same answer without threading it
 * between them.
 *
 * A machine with NO name yet gets a made one ("WarmTheory", `makeName` — the word filter's own
 * replacement for a bad name) and keeps it until the player changes it; so does a store still
 * holding the old stock "Player", once. Neither is written while the word lists are missing
 * (`makeName` answers "Player" then), so a later read still gets to make one.
 */
export function savedPlayerName(): string {
  let saved: string | null = null;
  let migrated = false;
  try {
    saved = localStorage.getItem(PLAYER_NAME_KEY);
    migrated = localStorage.getItem(PLAYER_NAME_MIGRATED_KEY) !== null;
  } catch { /* no storage */ }
  if (!saved || !clipPlayerName(saved) || (saved === STOCK_NAME && !migrated)) {
    const made = makeName(Math.random);
    if (made === STOCK_NAME) return STOCK_NAME;
    writePlayerName(made);
    try { localStorage.setItem(PLAYER_NAME_MIGRATED_KEY, "1"); } catch { /* no storage */ }
    return made;
  }
  const name = cleanName(saved, Math.random);
  if (name !== saved) writePlayerName(name);
  return name;
}

/** Dress the name box's refresh button (ui/LocalMultiplayerJoin.fdf): Lucide's `refresh-cw`
 *  (lucide.dev, ISC) over the plain glue face, as the View Replay screen's globe is dressed. */
function dressNameRefreshButton(btn: HTMLElement): void {
  setGameTip(btn, "Random Name");
  if (btn.querySelector(".ow3-hk-cog")) return;
  const svg = lucideIcon(RefreshCw, { "stroke-width": 2.25, "aria-hidden": "true" });
  svg.classList.add("ow3-hk-cog");
  btn.append(svg);
}

/** A fresh made name for the name box's refresh button — never the one it already shows. */
function freshPlayerName(current: string): string {
  for (let i = 0; i < 8; i++) {
    const made = makeName(Math.random);
    if (made !== current) return made;
  }
  return current;
}

function writePlayerName(name: string): void {
  try { localStorage.setItem(PLAYER_NAME_KEY, name); } catch { /* no storage: no memory */ }
}

/**
 * The Observers bench as the match numbers it: the first watcher is `observerBase`, the
 * next one past it, and so on — outside the alliance matrix and the sim's player range, for
 * the reasons OBSERVER_PLAYER gives. Every machine numbers them the same way off the same
 * `start`, which is what lets the host address one by number and the watcher answer to it.
 */
export function observerSeats(msg: StartMatch): Array<{ id: number; peer: number; name: string }> {
  const base = observerBase(msg.slots);
  return (msg.observers ?? []).map((o, i) => ({ id: base + i, peer: o.peer, name: cleanName(o.name) }));
}

/** A start message as THIS machine's `MeleeConfig` — the same match, seen from our seat.
 *  Exported for the game lobby (which sends it) and for the dev-LAN boot, which overrides
 *  only `fog`. `mapExplored` is the MAP's (`startsExplored` of its w3i flags) — every machine
 *  resolves the map itself, and Default visibility is whatever the map says (`visibilityFog`). */
export function toConfig(msg: StartMatch, me: number | undefined, mapExplored: boolean): MeleeConfig {
  const slots: SlotConfig[] = msg.slots.map((s) => ({
    id: s.id,
    controller: s.controller,
    race: s.race as Race,
    ...(s.random ? { random: true } : {}),
    team: s.team,
    startX: s.startX,
    startY: s.startY,
    ...(s.placed ? { placed: true } : {}),
    ...(s.color === undefined ? {} : { color: s.color }),
    ...(s.handicap === undefined ? {} : { handicap: s.handicap }),
    ...(s.peer === undefined ? {} : { peer: s.peer }),
    ...(s.aiDifficulty === undefined ? {} : { aiDifficulty: s.aiDifficulty }),
    ...(s.aiPlus === undefined ? {} : { aiPlus: s.aiPlus }),
    ...(s.name === undefined ? {} : { playerName: cleanName(s.name) }),
  }));
  const advanced = advancedOf(msg.advanced);
  const observers = observerSeats(msg);
  // Our seat — or our place on the bench. Every human slot says "user", so the peer is the
  // only thing that tells two clients apart (see MeleeConfig.localPlayer); a watcher's peer
  // is on the bench instead, and that machine plays nobody (MeleeConfig.observer).
  const seat = slots.find((s) => s.peer === me)?.id;
  const watching = seat === undefined ? observers.find((o) => o.peer === me) : undefined;
  const fog = visibilityFog(advanced.visibility, mapExplored);
  return {
    slots,
    // Advanced Options → Visibility. An older host's `start` carries none and reads as the
    // pane's own default, the map's own visibility.
    fog,
    // …and the whole pane as the flags the map's script asks about (Random Hero, issue #296).
    mapFlags: mapFlagsOf(advanced, fog),
    seed: msg.seed,
    localPlayer: watching ? watching.id : seat,
    ...(watching ? { observer: true } : {}),
    ...(observers.length ? { observers } : {}),
    lockTeams: advanced.lockTeams,
    sharedControl: advanced.sharedControl,
    allTalk: advanced.allTalk,
    // The create screen's Game Speed slider — every machine runs the host's clock.
    gameSpeed: advanced.gameSpeed,
  };
}

/** Compose the screen the way the engine does: MapListBox.fdf into the empty game-list
 *  container, MapInfoPane.fdf into the summary panel beside it. */
function buildLanRoot(lib: FdfLibrary): FdfFrame {
  const root = lib.resolveRoot("LocalMultiplayerJoin");
  if (!root) throw new Error("LocalMultiplayerJoin.fdf: no LocalMultiplayerJoin frame");

  // NOTE: this screen chains its anchors down a ladder of unsized TEXT frames
  // (title → label → editbox → list, each SetPoint TOPLEFT … BOTTOMLEFT). Those get their
  // one-line height from the layout solver itself (ui/fdf/layout.ts `textBoxHeight`) — it
  // used to inherit the parent's height and push the list clean off the screen.
  const listBox = lib.resolveRoot("MapListBox");
  if (listBox) {
    setProp(listBox, "SetAllPoints", []); // fill the container the FDF already sized
    adopt(root, "GameListContainer", [listBox]);
  }

  // This screen's summary pane is the SHORT one — 0.223125 against Skirmish's 0.2875, because
  // the Game Creator / Game Speed rows sit underneath it. There is no room in it for a map's
  // description, so it carries the three stat rows and stops: a compact summary of the game
  // you are about to join, which is what the panel is called.
  const pane = lib.resolveRoot("MapInfoPane");
  if (pane) {
    adopt(root, "MapInfoPaneContainer", [
      layoutInfoPane(pane, { w: PANE_W, h: PANE_H, rows: SUMMARY_ROWS }),
    ]);
  }

  // …and the summary panel moves left to sit inside the 3D chrome that frames it, exactly as
  // the Custom Game screen's does (see nudgeX). The Game Creator / Game Speed rows are
  // anchored to the pane's own BOTTOM, so they travel with it.
  nudgeX(findFrame(root, "MapInfoPaneContainer"), -widescreen(MAP_INFO_NUDGE));
  return root;
}

/** How far left the summary panel's contents move to sit inside the 3D chrome. */
const MAP_INFO_NUDGE = 0.052;

/** LocalMultiplayerJoin.fdf's own MapInfoPaneContainer box. */
const PANE_W = 0.271875;
const PANE_H = 0.223125;

/**
 * Put a string on the clipboard, by whichever route this page is allowed.
 *
 * `navigator.clipboard` is gated on a SECURE CONTEXT, and the two ways OpenWar3 is served fall
 * on opposite sides of that line: the desktop app's window is `http://127.0.0.1`, which browsers
 * treat as trustworthy, while a second machine reaching the dev server at `http://192.168.x.x`
 * is not — and that is exactly the player who most needs to copy an address. So the old
 * selection trick stays as the fallback rather than the feature quietly doing nothing on half
 * the machines that run it.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Denied or unavailable — fall through rather than fail.
  }
  try {
    const box = document.createElement("textarea");
    box.value = text;
    // Off-screen but focusable: `execCommand` copies the SELECTION, so the text has to be in a
    // real, selectable element in the document.
    box.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    return ok;
  } catch {
    return false;
  }
}
