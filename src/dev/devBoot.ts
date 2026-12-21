import { saveSink } from "../game/save/saveSink";
import { readSaveHeader } from "../game/save/saveFile";
import { loadProfile } from "../vfs/loader";
import { decodeReplay, type Replay } from "../game/replay";
import { replaySink } from "../game/replaySink";
import { toGameSpeed } from "../data/gameSpeed";
import { DEFAULT_PROFILE } from "../vfs/profiles";
import { isMpqEraInstall, MPQ_ERA_ORDER } from "../vfs/mpqEra";
import type { InstallFiles } from "../assets/opfs";
import {
  fetchCasc, fetchInstallGameText, fetchInstallFile, type FileUrl, type InstallManifest,
} from "../assets/remoteInstall";
import type { GateLoad } from "../ui/gate";
import { observerBase, type FogMode, type MeleeConfig, type SlotConfig } from "../ui/lobby";
import { parseMapInfo, type MapInfo } from "../world/mapInfo";
import { startsExplored } from "../world/mapKind";
import { RACES, type Race } from "../data/races";
import { LanLobby, type LobbyState } from "../net/lobby";
import { WebSocketTransport } from "../net/transport";
import type { StartMatch as StartMatchMsg } from "../net/protocol";
import { observerSeats, toConfig } from "../ui/fdfLan";
import { buildStart, newSetup, seatPeers } from "../net/lobbySetup";
import { mapFlagsOf } from "../net/advancedOptions";
import { matchLinkFrom, type MatchLinkSetup } from "../game/matchLink";
import { MELEE_INSANE, MELEE_NEWBIE, MELEE_NORMAL } from "../ai/ids";
import { edition, setEdition, type Edition } from "../data/edition";
import { patchLevel, setPatchLevel } from "../patches";
import { isCampaignFile } from "../data/customCampaigns";
import { DirectLinks } from "../net/directLink";
import { nameComputerPlus } from "../ui/aiNames";

/**
 * Scripted boot for automated testing — the load gate without the human
 * (docs/multiplayer.md Phase D item 1).
 *
 * **This file only ever runs in a dev server.** `main.ts` imports it dynamically behind
 * `import.meta.env.DEV`, which Vite folds to `false` in a build, so the whole branch and this
 * module with it are dropped from the bundle. It talks to `tools/vite-plugin-dev-install.ts`,
 * which carries `apply: "serve"` and likewise cannot exist in a build. Two independent gates,
 * both structural: OpenWar3 ships zero Blizzard bytes (AGENTS.md).
 *
 * Fog is invisible to every headless test — `sim:test` cannot tell a correct vision refactor
 * from one that shows an enemy base through the fog. So Phase D is verified by driving the
 * real game, and this is what lets that be driven twice at once.
 *
 * URL:
 *   ?dev                                    boot to the main menu, install mounted
 *   ?dev&map=EchoIsles                      …and start the first map whose path contains that
 *   ?dev&map=EchoIsles&player=1&seed=7      …as slot 1, on a seed shared with the other client
 *   ?dev&map=EchoIsles&fog=unexplored       …with normal WC3 fog rather than start-explored
 *   ?dev&map=EchoIsles&race=nightelf        …with the local player seated as that race
 *   ?dev&map=EchoIsles&ai=insane            …with every OTHER seat a computer at that difficulty
 *   ?dev&map=EchoIsles&ai=plus-easy         …played by Computer+ instead (src/ai/plus/)
 *   ?dev&map=EchoIsles&airace=orc           …with every OTHER seat seated as that race
 *   ?dev&map=EchoIsles&observe              …WATCHED: every seat a computer (at &ai=, Normal
 *                                            by default) and this machine an observer
 *   ?dev&chapter=NightElfX01                start a CAMPAIGN chapter (&difficulty=easy|normal|hard)
 *   ?dev&credits                            play the edition's CREDITS map, as the main menu's button does
 *   ?dev&edition=roc                        boot the Reign of Chaos client (`tft` for the expansion)
 *   ?dev&patch=1.32.10                      play on an EARLIER balance patch (`1.30.4` = the install
 *                                            untouched) — the developer's rollback, docs/patches.md
 *   ?dev&map=EchoIsles&lan=host&direct=0    a two-client LAN match kept on the RELAY alone, with no
 *                                            direct WebRTC link — src/net/directLink.ts
 *   ?dev&map=EchoIsles&lan=host&relay=ws://localhost:8799   …through a relay somewhere else (a
 *                                            stand-in for a distant one), not the dev server's own
 *
 * `player` and `seed` are what make two-client testing possible: point two browser contexts at
 * the same map and seed with different slots and they are in the same world looking at it from
 * different eyes, which is the only way to see that a viewpoint is actually per-player.
 *
 * `chapter` is the campaign's twin of `map`, and it needs its own switch because a chapter is
 * not reachable through `map` at all: campaign maps live INSIDE War3xLocal.mpq, not in the
 * install's Maps\ folder that the manifest lists, and they start on the campaign's config
 * rather than a lobby's. The chapters are where the cinematics, the transports and the
 * neutral/rescuable players are, so they are exactly what needs driving.
 */

export interface DevBootHooks {
  /** Everything the gate does on a successful load EXCEPT showing the menu. */
  mountInstall(load: GateLoad): void;
  /** Show the main menu over its 3D scene — skipped when a map was asked for. */
  showMenu(load: GateLoad): void;
  startGame(file: File, info: MapInfo, config: MeleeConfig, link?: MatchLinkSetup): Promise<void>;
  /** Watch a replay (`?replay=`, issue #158). */
  watchReplay(replay: Replay): Promise<void>;
  /** Start a CAMPAIGN chapter by the name in its map path (`?chapter=`, see devBoot).
   *  Separate from `startGame` because a chapter is a different start: its map comes out of
   *  the ARCHIVES rather than the install's Maps\ folder, and it runs on the campaign's own
   *  config (single player in the map's own first human slot, unexplored fog, a difficulty). */
  startChapter(name: string, difficulty: string): Promise<void>;
  /** Play the main menu's Credits (`?credits`) — a map out of the archives, like a chapter. */
  startCredits(): Promise<void>;
  /** Load a saved game out of the saves folder by its file name (`?loadsave=`, issue #159). */
  loadSavedGame(name: string): Promise<void>;
}

const log = (msg: string): void => console.info(`[dev-boot] ${msg}`);

const fileUrl: FileUrl = (path) => `/wc3/file?path=${encodeURIComponent(path)}`;

const fetchFile = (path: string): Promise<File> => fetchInstallFile(fileUrl, path);

/**
 * Seat every slot the map declares, with `player` at the wheel. Deliberately NOT the skirmish
 * screen's `toConfig`: that one rolls a fresh seed per match, and two clients that rolled
 * their own seeds are not in the same match. Here the seed is an input.
 */
function meleeConfigFor(
  info: MapInfo,
  player: number,
  seed: number,
  fog: FogMode,
  race: Race | null,
  aiRace: Race | null,
  ai: number | null,
  aiPlus: boolean,
): MeleeConfig {
  // …plus the map's neutral/rescuable players, which no seating ever covers (MapInfo.neutralPlayers).
  const slots: SlotConfig[] = [...info.slots, ...info.neutralPlayers].map((s) => ({
    id: s.id,
    // Every seat a human could take is filled by one, so a second client can walk into any of
    // them. Slots the MAP owns as computers stay computers — that is the map's call, not the
    // lobby's (see PlayerSlot.controller).
    //
    // `?ai=` is the exception, and it exists because the melee AI is otherwise unreachable
    // from this boot: a melee map declares every slot a USER slot, so seating them all as
    // humans leaves nobody for src/ai/ to drive. It seats every seat but yours as a computer
    // at the named difficulty — the Custom Game screen's choice, without the screen.
    controller: ai !== null && s.controller === "user" && s.id !== player ? "computer" : s.controller,
    ...(ai !== null && s.controller === "user" && s.id !== player ? { aiDifficulty: ai, aiPlus } : {}),
    // `?race=` forces the PLAYABLE seats to one race. A melee map hands every slot
    // "random", so without this there is no way to boot straight into the race you are
    // working on — you reload until the dice agree. Neutral/rescuable seats keep theirs.
    //
    // `?airace=` is the same switch for the OTHER side, and it exists for the same reason
    // one boot further on: `resolveRace` rolls a lobby "random" off `Math.random()`, so
    // which race a computer plays is not even reproducible from `?seed=`. Testing one
    // race's AI meant rebooting until the dice agreed — four boots on a two-slot map for
    // every look at the orc.
    race: race && s.id === player ? race : aiRace && s.controller === "user" && s.id !== player ? aiRace : s.defaultRace,
    team: s.team,
    startX: s.startX,
    startY: s.startY,
    name: s.name,
    // …and what the map types the seat as, as the Custom Game screen says it (slotLabel).
    ...(s.controller === "user" || s.controller === "computer" ? { mapController: s.controller } : {}),
  }));
  return { slots, fog, seed, localPlayer: player, forces: info.forces.map((f) => ({ allied: f.allied, sharedVision: f.sharedVision })) };
}

/**
 * `&observe` — the Custom Game screen's OBSERVER MODE without the screen: this machine gets up
 * from its seat and watches (MeleeConfig.observer, `localPlayer` = observerBase), and every
 * seat a person could have taken is a computer, so there is a match to watch. The only way to
 * reach anything an observer alone has — the Auto Camera (issue #167) first — in one URL.
 */
function observeConfig(cfg: MeleeConfig, ai: number | null, aiPlus: boolean): MeleeConfig {
  return {
    ...cfg,
    slots: cfg.slots.map((s) => (s.controller === "user" ? { ...s, controller: "computer", aiDifficulty: ai ?? MELEE_NORMAL, aiPlus } : s)),
    localPlayer: observerBase(cfg.slots),
    observer: true,
  };
}

/** Ceiling on `?maps=`. Each map is a fetch and a mount; twenty is plenty to fill a list and
 *  still boots in seconds, where the install's full Maps\ folder would take minutes. Applies to
 *  the named form too — twenty deliberate choices is already more than a test needs. */
const MAX_DEV_MAPS = 20;

export async function devBoot(hooks: DevBootHooks): Promise<void> {
  const params = new URLSearchParams(location.search);

  // `?edition=roc|tft` — which GAME this client is (docs/editions.md), before anything reads a
  // versioned key. The edition is otherwise the player's own choice, remembered in localStorage
  // and flipped by the main menu's `EditionButton`; a scripted boot has no menu to click, and
  // the switch re-points every object table at the install door below, so it has to be set here
  // rather than after the mount. Left out, the stored choice stands — this OVERRIDES it (and,
  // like the button, remembers it), so a harness URL says which edition it tested.
  const wantEdition = params.get("edition");
  if (wantEdition === "roc" || wantEdition === "tft") setEdition(wantEdition as Edition);
  log(`edition: ${edition()}`);
  // The game is always on the latest patch (src/patches/); rolling it back is a developer's tool
  // and this is its only door — before the mount, so no table is parsed at the wrong level.
  const wantPatch = params.get("patch");
  if (wantPatch) setPatchLevel(wantPatch);
  log(`patch: ${patchLevel()}`);

  // `?w3g=<name>` — RE-ENACT a Warcraft III replay (src/w3g/, issue #459): its map, its
  // players' seats and races and its seed, with every order the file holds handed to the match
  // as it falls due. The replay names the map, so it is read before anything is fetched.
  const w3gName = params.get("w3g");
  const w3g = w3gName ? await import("../w3g/dev") : null;
  const w3gMatch = w3g && w3gName ? await w3g.fetchW3g(w3gName) : null;
  if (w3gMatch) log(`w3g: ${w3gName} on ${w3gMatch.mapLeaf}, players ${w3gMatch.players.join(", ")}${w3gMatch.w3ga ? ", steered by its .w3ga" : ""}`);
  const want = w3gMatch?.mapLeaf ?? params.get("map") ?? params.get("dev");
  const wantMap = want && want !== "" && want !== "1" ? want : null;
  const wantChapter = params.get("chapter");
  const player = Number(params.get("player") ?? 0);
  const seed = Number(params.get("seed") ?? 1);
  // The lobby's three fog modes, because Phase D is ABOUT fog and a boot path that
  // could only ever start "explored" could not show the difference between them.
  const fog = (params.get("fog") ?? "explored") as FogMode;
  // `?race=nightelf` — seat the local player as that race instead of the map's default.
  const wantRace = params.get("race");
  const race: Race | null = wantRace && (RACES as string[]).includes(wantRace) ? (wantRace as Race) : null;
  // `?airace=orc` — the same, for every seat we are NOT sitting in (see `meleeConfigFor`).
  const wantAiRace = params.get("airace");
  const aiRace: Race | null = wantAiRace && (RACES as string[]).includes(wantAiRace) ? (wantAiRace as Race) : null;
  // `?ai=easy|normal|insane` — seat every OTHER slot as a computer at that `MeleeDifficulty()`
  // (src/ai/ids.ts), which is the only way to reach the melee AI without the lobby screen.
  const AI_DIFFICULTIES: Record<string, number> = {
    easy: MELEE_NEWBIE, normal: MELEE_NORMAL, insane: MELEE_INSANE,
  };
  // `?ai=plus-easy` (etc.) — the same seats, played by COMPUTER+ instead (issue #124,
  // src/ai/plus/). The prefix rather than a second parameter, because the two are alternatives:
  // a seat is played by exactly one of the AIs, which is what the lobby's checkbox says too.
  const aiParam = params.get("ai") ?? "";
  const aiPlus = aiParam.startsWith("plus-") || aiParam === "plus";
  const ai = AI_DIFFICULTIES[aiPlus ? aiParam.slice(5) || "normal" : aiParam] ?? null;
  const observe = params.has("observe"); // see observeConfig
  // `?teams=0,0,1,1` — the lobby's Team column, seat by seat, so a TEAM game can be booted
  // without the lobby (a 2v2 on Lost Temple: whether the match is decided when one side is
  // gone). Seats past the list keep the map's own team.
  const teams = (params.get("teams") ?? "").split(",").filter((t) => t.trim() !== "").map(Number);
  // `?close=1,2` — the lobby's Closed, seat by seat. A scenario map does something of its own
  // with an EMPTY seat ((4)Monolith puts a Tavern on its mine), and a boot that could only fill
  // every seat could not reach any of it.
  const closed = new Set((params.get("close") ?? "").split(",").filter((t) => t.trim() !== "").map(Number));
  // `?randomhero` — Advanced Options → Random Hero, as the lobby states it to the map script
  // (`MeleeConfig.mapFlags`, issue #296): every seat starts with a rolled hero beside its hall.
  const randomHero = params.has("randomhero");
  const devConfig = (info: MapInfo): MeleeConfig => {
    const seated = meleeConfigFor(info, player, seed, fog, race, aiRace, ai, aiPlus);
    const base: MeleeConfig = { ...seated, mapFlags: mapFlagsOf({ randomHero }, fog) };
    const cfg = observe ? observeConfig(base, ai, aiPlus) : base;
    // An empty seat is simply not in the config — what the lobby's own `toConfig` does.
    if (closed.size) cfg.slots = cfg.slots.filter((sl) => !closed.has(sl.id));
    // Seeded, so a dev boot's `&seed=` gives the same names every time.
    let n = seed >>> 0;
    cfg.slots = nameComputerPlus(cfg.slots, () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296));
    if (!teams.length) return cfg;
    return { ...cfg, slots: cfg.slots.map((s, i) => (i < teams.length && Number.isFinite(teams[i]) ? { ...s, team: teams[i] } : s)) };
  };

  log("fetching manifest…");
  const res = await fetch("/wc3/manifest.json");
  if (!res.ok) throw new Error("no dev install served — is OPENWAR3_INSTALL set?");
  const manifest = (await res.json()) as InstallManifest;

  // Only the archives the profile actually mounts, plus the one map we intend to play. The
  // install's Maps\ folder holds hundreds and fetching them all would add minutes to a boot
  // that already costs 2–4 under swiftshader. A 1.30.4 install has no archives at all — its
  // content store is mounted instead, and the maps beside it are still ordinary files.
  // An MPQ-era folder is told by its archives and NOT by the absence of a store: the Legacy
  // install Battle.net ships has both (src/vfs/mpqEra.ts).
  const mpqEra = isMpqEraInstall(manifest.archives);
  if (mpqEra) manifest.casc = null;
  const wanted: readonly string[] = MPQ_ERA_ORDER;
  const archives = mpqEra ? manifest.archives.filter((a) => wanted.includes(a.toLowerCase())) : [];
  let mapPath = wantMap
    ? manifest.maps.find((m) => m.toLowerCase().includes(wantMap.toLowerCase()))
    : undefined;
  // A 1.31 store keeps its maps INSIDE it (vfs/casc.ts `storeMaps`), so a folder that is only
  // the store has none on disk: those are looked for once it is mounted, below.
  if (wantMap && !mapPath && !manifest.casc) throw new Error(`no map matching "${wantMap}" in the install`);

  // `?maps=N` — mount a HANDFUL of maps so the lobby has a list to choose FROM.
  //
  // Without this the dev boot could only ever mount a map you had already named, which meant
  // the one screen it could never exercise was the screen where you pick one: Create Game's
  // map list came up empty and its button stayed greyed, and there was no way to tell that
  // apart from the feature being broken. That is not a hypothetical — it is exactly how this
  // was found, while checking whether a LAN game could be created at all.
  //
  // A COUNT rather than "all" on purpose: the install holds hundreds of maps and fetching them
  // is minutes, which would make the boot useless for the thing it exists for. The default is
  // still zero, so every committed harness URL boots exactly as fast as it did.
  //
  // `?maps=` takes EITHER a count or a comma-separated list of names, and the second form is
  // there for the same reason the first one is. A count can only ever reach the first N maps of
  // an install that holds hundreds — so "test it on Lost Temple" was unreachable, and a harness
  // that cannot reach the map it was asked for reports the wrong thing about it. `?maps=8` is a
  // sample of the list; `?maps=LostTemple,EchoIsles` is a choice from it. Names match the same
  // way `?map=` does (case-insensitive substring), Frozen Throne first where both editions ship
  // one, and the count is still capped because fetching is the slow part either way.
  const mapsArg = (params.get("maps") ?? "").trim();
  const asCount = Number(mapsArg);
  // Frozen Throne first — they are what a LAN game is played on, and they are the ones whose
  // player counts and previews the lobby actually renders.
  const pool = manifest.maps
    .filter((m) => m !== mapPath && !isCampaignFile(m))
    .sort((a, b) => Number(b.includes("FrozenThrone")) - Number(a.includes("FrozenThrone")));
  const listed = mapsArg && Number.isNaN(asCount)
    ? mapsArg
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => {
          const hit = pool.find((m) => m.toLowerCase().includes(name.toLowerCase()));
          if (!hit) throw new Error(`no map matching "${name}" in the install`);
          return hit;
        })
        .slice(0, MAX_DEV_MAPS)
    : pool.slice(0, Math.max(0, Math.min(MAX_DEV_MAPS, asCount || 0)));

  // `?replay=LastReplay.o3r` (or `?replay` for the last one) — WATCH a replay out of the replay
  // folder (issue #158). Read BEFORE the mount, because the map it was recorded on has to be one
  // of the maps mounted, and the dev boot mounts only the maps it is asked for.
  const wantReplay = params.get("replay");
  const replayName = wantReplay === null ? null : wantReplay === "" || wantReplay === "1" ? "LastReplay.o3r" : wantReplay;
  let replay: Replay | null = null;
  if (replayName) {
    const bytes = await replaySink()?.read(replayName);
    if (!bytes) throw new Error(`no replay named ${replayName} in .replays/`);
    replay = await decodeReplay(bytes);
    const leaf = (p: string): string => p.split(/[\\/]/).pop()!.toLowerCase();
    const want = replay.header.map.path;
    const hit = manifest.maps.find((m) => m === want) ?? manifest.maps.find((m) => leaf(m) === leaf(want));
    if (hit && hit !== mapPath && !listed.includes(hit)) listed.push(hit);
  }

  // `?loadsave=<name>` — LOAD a saved game out of the saves folder (issue #159). Its map is
  // mounted with the rest when it is an install map; a campaign chapter's comes out of the archives.
  const loadSave = params.get("loadsave");
  if (loadSave) {
    const bytes = await saveSink().read(loadSave);
    if (!bytes) throw new Error(`no saved game named ${loadSave} in .saves/`);
    const want = (await readSaveHeader(bytes)).map.path;
    const leaf = (p: string): string => p.split(/[\\/]/).pop()!.toLowerCase();
    const hit = manifest.maps.find((m) => m === want) ?? manifest.maps.find((m) => leaf(m) === leaf(want));
    if (hit && hit !== mapPath && !listed.includes(hit)) listed.push(hit);
  }

  const extra = listed.length ? ` + ${listed.length} map(s) for the lobby list` : "";
  const store = manifest.casc ? "the CASC content store" : `${archives.length} archives`;
  log(`fetching ${store}${mapPath ? ` + ${mapPath}` : ""}${extra}…`);
  const files: InstallFiles = new Map();
  for (const name of archives) files.set(name.toLowerCase(), await fetchFile(name));
  if (mapPath) files.set(mapPath, await fetchFile(mapPath));
  for (const name of listed) files.set(name, await fetchFile(name));
  // The install's custom campaigns, always — there are a handful at most, and the Custom Campaign
  // screen has nothing else to list (data/customCampaigns.ts).
  for (const name of manifest.maps.filter(isCampaignFile)) files.set(name, await fetchFile(name));
  const casc = manifest.casc ? await fetchCasc(fileUrl, manifest.casc) : null;
  // The developer's own CustomKeys.txt, when the served install has one (issue #142) — so the
  // Custom rung of Options → Gameplay → "Hotkeys:" can be exercised from a scripted boot.
  const customKeys = manifest.customKeys ? await fetchInstallGameText(fileUrl, manifest.customKeys) : null;

  // …and the hotkey editor's Save writes it back through the same dev server (issue #156).
  const saveCustomKeys = async (bytes: Uint8Array): Promise<void> => {
    const res = await fetch("/wc3/customkeys", { method: "POST", body: bytes.slice() });
    if (!res.ok) throw new Error(`CustomKeys.txt could not be written (${res.status}).`);
  };
  // …and a map a LAN game hands us lands in the served install's Maps\Download\ the same way.
  const saveMap = async (name: string, bytes: Uint8Array): Promise<void> => {
    const res = await fetch(`/wc3/map?name=${encodeURIComponent(name)}`, { method: "POST", body: bytes.slice() });
    if (!res.ok) throw new Error(`The map could not be written (${res.status}).`);
  };
  // …and the map list's right-click menu reaches the served install's files (src/assets/mapFiles.ts).
  const mapFile = (what: string) => async (path: string): Promise<void> => {
    const res = await fetch(`/wc3/map-${what}?path=${encodeURIComponent(path)}`, { method: "POST" });
    if (!res.ok) throw new Error((await res.text()) || `The dev server refused (${res.status}).`);
  };
  const mapFiles = { reveal: mapFile("reveal"), remove: mapFile("delete") };
  const load = await loadProfile({ files, casc, customKeys, saveCustomKeys, saveMap, mapFiles }, DEFAULT_PROFILE, (msg) => log(msg));
  log(`mounted ${load.mounted.join(", ")} — ${load.fileCount.toLocaleString()} files`);
  if (wantMap && !mapPath) {
    mapPath = [...load.maps.keys()]
      .sort((a, b) => Number(b.includes("FrozenThrone")) - Number(a.includes("FrozenThrone")))
      .find((m) => m.toLowerCase().includes(wantMap.toLowerCase()));
    if (!mapPath) throw new Error(`no map matching "${wantMap}" in the install`);
  }
  hooks.mountInstall(load);

  // Re-entry, for automation. `?dev` starts ONE match, and a match is otherwise only
  // reachable through a menu a human clicks — so a harness that wants to check what LEAVING
  // one does (MapViewerScene.dispose: nothing a match puts on the page may outlive it) could
  // never play the second game that would show it. Reloading is no substitute: it resets the
  // very page state the check is about. So publish the starts the boot itself uses.
  // `devStartMap` takes any map mounted by `?map=`/`?maps=`, because the thing worth watching
  // is the change of map: a second game on the SAME one cannot show the first one's terrain
  // still on screen. Dev-server-only with the rest of this module — see the header.
  const api = ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {});
  api.devStartChapter = (name: string, difficulty = "normal"): Promise<void> =>
    hooks.startChapter(name, difficulty);
  api.devStartMap = async (name: string): Promise<void> => {
    const path = [...load.maps.keys()].find((m) => m.toLowerCase().includes(name.toLowerCase()));
    const mapFile = path ? load.maps.get(path) : undefined;
    if (!mapFile) throw new Error(`no mounted map matching "${name}" — mount it with ?maps=`);
    const info = parseMapInfo(new Uint8Array(await mapFile.arrayBuffer()), path!);
    await hooks.startGame(mapFile, info, devConfig(info));
  };

  if (loadSave) {
    log(`loading saved game ${loadSave}`);
    await hooks.loadSavedGame(loadSave);
    return;
  }

  if (replay) {
    log(`watching replay ${replayName}`);
    await hooks.watchReplay(replay);
    return;
  }

  // A campaign chapter comes out of the archives we just mounted, so it needs no map file and
  // no manifest entry — only the name of one.
  if (wantChapter) {
    log(`starting chapter ${wantChapter}`);
    await hooks.startChapter(wantChapter, params.get("difficulty") ?? "normal");
    return;
  }
  if (params.has("credits")) {
    log("starting the credits");
    await hooks.startCredits();
    return;
  }

  if (!mapPath) {
    hooks.showMenu(load);
    return;
  }

  const file = load.maps.get(mapPath);
  if (!file) throw new Error(`${mapPath} did not survive the mount`);
  const info = parseMapInfo(new Uint8Array(await file.arrayBuffer()), mapPath);

  // Two-client LAN mode (docs/multiplayer.md Phase E item 10b-harness): the ONLY committed
  // path that carries a match through a real relay and a real `MatchLink`, so the snapshot
  // stream can be driven and watched between two browser contexts. `?dev` alone bypasses the
  // lobby — which is exactly why it builds no link — so this is a separate branch.
  const lan = params.get("lan"); // "host" | "join"
  if (lan === "host" || lan === "join") {
    if (params.get("direct") === "0") DirectLinks.enabled = false;
    await devLanBoot(hooks, lan, mapPath, info, file, seed, fog);
    return;
  }

  if (w3g && w3gMatch) {
    const { config, seats } = w3g.w3gConfig(w3gMatch, info);
    config.mapFlags = mapFlagsOf({ randomHero: false }, config.fog);
    log(`re-enacting ${w3gName}: seats ${[...seats].map(([p, s]) => `${p}→${s}`).join(", ")}, seed ${config.seed}`);
    // Attached as soon as the match's controller stands — NOT after `startGame` resolves, which
    // waits on the loading screen's key press. The driver gives nothing until the world steps.
    type Scene = { devSeatDriver: Parameters<typeof w3g.attachW3g>[2] };
    const started = hooks.startGame(file, info, config);
    const attach = (): void => {
      const scene = (window as unknown as { openwar3: { mapScene?: () => Scene | null } }).openwar3.mapScene?.();
      try {
        if (scene) {
          api.w3gDriver = w3g.attachW3g(w3gMatch, seats, (make) => scene.devSeatDriver(make));
          log("w3g: driver attached");
          return;
        }
      } catch {
        // "no match to drive" — the scene is up, its controller not yet.
      }
      setTimeout(attach, 100);
    };
    attach();
    await started;
    return;
  }

  log(`starting ${info.name} as player ${player}, seed ${seed}`);
  await hooks.startGame(file, info, devConfig(info));
}

/** Resolve once the lobby's state satisfies `ready`, or reject after `timeoutMs`. */
function waitForLobby(lobby: LanLobby, ready: (s: LobbyState) => boolean, timeoutMs = 15000): Promise<LobbyState> {
  return new Promise((resolve, reject) => {
    const check = (s: LobbyState): boolean => (ready(s) ? (resolve(s), true) : false);
    if (check(lobby.snapshot)) return;
    const prev = lobby.onChange;
    const timer = setTimeout(() => reject(new Error("dev-LAN: timed out waiting for the lobby")), timeoutMs);
    lobby.onChange = (s) => {
      prev(s);
      if (check(s)) {
        clearTimeout(timer);
        lobby.onChange = prev;
      }
    };
  });
}

/**
 * Drive one side of a two-client LAN match over the real relay.
 *
 * The host creates the room, waits for the joiner, pins the match on the seed both were given,
 * and starts. The joiner finds the room, joins, and waits for the start message. BOTH then
 * assemble their `MatchLink` through `matchLinkFrom` — the same call `fdfLan` makes — so what
 * this proves is the production wiring, not a stand-in. Needs a relay: `node server/relay.mjs`.
 */
async function devLanBoot(
  hooks: DevBootHooks,
  side: "host" | "join",
  mapPath: string,
  info: MapInfo,
  file: File,
  seed: number,
  fog: FogMode,
): Promise<void> {
  const lobby = new LanLobby(() => new WebSocketTransport());
  const relay = new URLSearchParams(location.search).get("relay") ?? undefined;
  log(`LAN ${side}: connecting to the relay…`);
  await lobby.connect(relay); // by default ws://<page origin>/relay — served by the dev server itself

  let start: StartMatchMsg;
  if (side === "host") {
    lobby.host("dev-lan", "Host", info.name, mapPath, info.slots.length);
    await waitForLobby(lobby, (s) => s.phase === "hosting" && s.you !== null);
    log("LAN host: waiting for a joiner…");
    // Generous on purpose: the joiner may be a second browser cold-booting the whole
    // install fetch, which takes well past the default 15 s on the harness machine.
    // `&peers=N` — how many people to wait for, the host included (2 by default): a full house
    // of a 24-player map is this and N − 2 node peers on the relay.
    const people = Math.max(2, Number(new URLSearchParams(location.search).get("peers")) || 2);
    await waitForLobby(lobby, (s) => s.peers.length >= people, 180000);
    // The seating the GAME LOBBY would have produced, without the lobby screen: every peer
    // auto-seated in join order (src/net/lobbySetup.ts, the same call fdfLanLobby makes), and
    // every seat nobody took filled with a computer — the harness wants a full map, where a
    // human host would have picked Open or Computer per row.
    const seated = seatPeers(newSetup(mapPath, info.name, "dev-lan", info), lobby.snapshot.peers).setup;
    for (const slot of seated.slots) if (slot.kind === "open") slot.kind = "computer";
    // `&allies` — every PERSON on one team, against the computers: the team game a dropped
    // player is HELD in rather than let go (docs/multiplayer.md "A player who drops").
    if (new URLSearchParams(location.search).has("allies")) {
      for (const slot of seated.slots) if (slot.kind === "player") slot.team = 0;
      for (const slot of seated.slots) if (slot.kind === "computer") slot.team = 1;
    }
    // `&speed=0..3` — the create screen's Game Speed slider (src/data/gameSpeed.ts).
    const speed = new URLSearchParams(location.search).get("speed");
    if (speed !== null) seated.advanced = { ...seated.advanced, gameSpeed: toGameSpeed(speed) };
    start = buildStart(seated, seed);
    lobby.startMatch(start); // tell the joiner
    log(`LAN host: started, seed ${seed}`);
  } else {
    // Wait for a JOINABLE room, not merely a listed one: the relay holds a dropped match's
    // room open for reconnect (item 11a), so after a harness restart `rooms[0]` can be a
    // full zombie whose join is refused — which read as "the lobby is broken" three times
    // before the filter said otherwise.
    const joinable = (s: LobbyState) => s.rooms.find((r) => r.players < r.maxPlayers);
    await waitForLobby(lobby, (s) => joinable(s) !== undefined, 60000);
    // By KEY, not relay room id: `LanLobby.join` takes a `ListedRoom.key` since the list merges
    // other machines' games, and an id matched nothing — the joiner sent no join at all and this
    // harness timed out on both sides.
    lobby.join(joinable(lobby.snapshot)!.key, "Joiner");
    // 60 s, not the 15 s default: two game tabs booting at once saturate the harness
    // machine, and a timer that fires before the ack's onChange has run reads as a dead lobby.
    await waitForLobby(lobby, (s) => s.phase === "joined" && s.you !== null, 60000);
    log("LAN join: in the room, waiting for start…");
    start = await new Promise<StartMatchMsg>((resolve) => (lobby.onStart = resolve));
    log("LAN join: start received");
  }

  const me = lobby.snapshot.you?.id;
  const hostPeer = lobby.snapshot.peers.find((p) => p.host)?.id ?? 1;
  const link = matchLinkFrom(lobby, lobby.isHost, start.slots, me, hostPeer, observerSeats(start));
  if (!lobby.isHost) lobby.rememberMatch(start, hostPeer); // as fdfLanLobby does — the menu's Reconnect
  const config = { ...toConfig(start, me, startsExplored(info.classification.flags)), fog };
  await hooks.startGame(file, info, config, link);
}
