// The rules thread's half of a match (rules.worker.ts): mount the install, lay the map out with
// the real scene, headless, and HOST it for one player, the page. It is a LAN host nobody sits at:
// the thread's own seat is a watcher's, so the script's `GetLocalPlayer` and everything it puts on
// "a player's screen" goes the way it goes to a player on another machine (docs/multiplayer.md).

import { setGame, setMapDataSet } from "../data/edition";
import { setPatchLevel, patchLevel } from "../patches";
import { MapViewerScene } from "../render/mapViewer";
import { useHeadlessImages } from "../render/assetSolver";
import { observerBase } from "../ui/lobby";
import { loadProfile } from "../vfs/loader";
import { DEFAULT_PROFILE } from "../vfs/profiles";
import { fileReader } from "../vfs/casc";
import { urlReader } from "../assets/remoteInstall";
import { setMapDataSink } from "../game/mapDataSink";
import { setMatchLogSink } from "../game/matchLogSink";
import { applyGameFont } from "../ui/gameFont";
import { parseMapInfo } from "../world/mapInfo";
import type { MatchChannel, MatchLinkSetup } from "../game/matchLink";
import { PAGE_PEER, RULES_PEER, type FromRules, type InstallShare, type RulesFiles, type RulesStart, type ToRules } from "./messages";
import { worldCanvas } from "./noPage";

function openInstall(s: InstallShare): Parameters<typeof loadProfile>[0] {
  return {
    files: new Map(s.files),
    casc: s.casc && {
      ...s.casc,
      leaveOut: /\.blp$/,
      data: new Map(s.casc.data.map(([n, d]) => [n, d.source instanceof Blob ? fileReader(d.source) : urlReader(d.source.url, d.size, d.source.byQuery)])),
    },
    customKeys: s.customKeys,
    mods: s.mods,
  };
}

export async function hostMatch(m: RulesStart, post: (m: FromRules) => void, files: Promise<RulesFiles>): Promise<{ take(m: ToRules): void }> {
  const at = performance.now();
  const took = (what: string): void => console.info(`[rules] ${what} at ${(performance.now() - at).toFixed(0)} ms`);
  useHeadlessImages();
  setGame(m.edition, m.game);
  if (m.patch !== patchLevel()) setPatchLevel(m.patch);
  const load = await loadProfile(openInstall(m.install), DEFAULT_PROFILE, () => {});
  applyGameFont(load.vfs); // a map measures the words it frames
  took("install mounted");
  const info = parseMapInfo(m.map, m.mapPath);
  setMapDataSet(info.isMelee ? "melee" : "custom", info.format?.dataSet);

  const canvas = worldCanvas();
  (canvas as { clientHeight: number }).clientHeight = m.window[2];
  const scene = await MapViewerScene.create(canvas, load.vfs, null);
  scene.setHeadless(true);
  scene.loadMap(m.map);
  scene.start();
  took("map read");

  const channel: MatchChannel = {
    send: (data) => post({ k: "wire", data }),
    onPeerData: () => {}, onPeerRejoin: () => {}, onPeerLeave: () => {}, onRoomClosed: () => {},
  };
  const page = m.config.localPlayer ?? m.config.slots.find((s) => s.controller === "user")?.id ?? 0;
  const watcher = observerBase(m.config.slots);
  const setup: MatchLinkSetup = {
    channel, rules: { tell: (what, ...args) => post({ k: "tell", what, args }) }, isHost: true, hostPeer: RULES_PEER, localPlayer: watcher,
    seats: [...m.config.slots.map((s) => ({ id: s.id, peer: s.id === page ? PAGE_PEER : undefined })), { id: watcher, peer: RULES_PEER }],
  };
  setMatchLogSink({
    begin: async (map) => (post({ k: "log", map }), "page"),
    append: (_id, text) => post({ k: "log", text }),
    end: async () => post({ k: "log", end: true }),
  });
  const { preload, saves } = await files;
  setMapDataSink({ all: async () => preload, write: async (path, bytes) => (post({ k: "tell", what: "preload", args: [path, bytes] }), true) });
  scene.knownSaves = new Set(saves);
  scene.setReplayMap(m.file.map, m.file.install);
  scene.hostFor(setup);
  const config = { ...m.config, localPlayer: watcher, observer: true };
  await (info.isMelee ? scene.startMelee(config, (p) => post({ k: "progress", at: p })) : scene.startCustom(config));
  scene.holdAtStart(true);
  scene.attachMatchLink(setup);
  took("match laid out");
  (globalThis as { scene?: MapViewerScene }).scene = scene;

  return {
    take(msg) {
      if (msg.k === "wire") channel.onPeerData(PAGE_PEER, msg.data);
      else if (msg.k === "go") scene.holdAtStart(false);
      else if (msg.k === "ask") {
        void Promise.resolve()
          .then(() => scene.rulesAsked(msg.what, msg.args))
          .then((value) => post({ k: "answer", id: msg.id, value }), (err) => post({ k: "answer", id: msg.id, error: String((err as Error)?.message ?? err) }));
      }
    },
  };
}
