// The worker's half of a match (docs/sim-worker.md): the page's scene, built headless, laid out
// as a saved game is loaded, and attached to the page as the LAN host of its one player.

import { MapViewerScene } from "../render/mapViewer";
import { MapTableSource } from "../vfs/mapTables";
import { loadUnitRegistry } from "../data/units";
import { loadAbilityRegistry } from "../data/abilities";
import { loadItemRegistry } from "../data/items";
import { loadTechRegistry } from "../data/techtree";
import { loadUpgradeRegistry } from "../data/upgrades";
import { setMapMiscOverlay } from "../data/gameplayConstants";
import { setEdition, setMapDataSet, type Edition } from "../data/edition";
import { setPatchLevel } from "../patches";
import type { MatchLinkSetup } from "../game/matchLink";
import { HeadlessViewer, orNothing } from "./headlessViewer";
import { PortChannel } from "./portChannel";
import { PAGE_PEER, WORKER_PEER, isSimWorkerWire, cpuBench, type InputFn, type SimWorkerBoot, type SimWorkerPrepare, type SimWorkerWire } from "./protocol";
import type { MemoryDataSource } from "./memoryVfs";
import { NOTHING, SILENT } from "./shims";
import { forwardingHooks, type HookCall } from "./forward";
import { FieldLane } from "./fieldLane";
import { UiLane } from "./uiLane";
import { UnitDedupe } from "./unitDedupe";

/** The scene's insides this file reaches (all of them the scene's own, unchanged). */
interface SceneInside {
  rts: import("../game/rts").RtsController | null;
  simHz: number;
  simDt: number;
  attachSimWorkerHost(setup: MatchLinkSetup): void;
  holdAtStart(on: boolean): void;
  setPendingSave(save: unknown): void;
  loadMap(bytes: Uint8Array): void;
  start(): void;
  startMelee(config: unknown): Promise<void>;
  startCustom(config: unknown): Promise<void>;
  playerPaused: boolean;
  pageHeld: boolean;
  mapScript: { interp: { rt: { hooks: import("../jass/runtime").EngineHooks | null } } } | null;
}

/** The map laid out, waiting for the page's match to be written over it. */
export interface LaidMatch {
  scene: MapViewerScene;
}

/** Phase one, while the page loads its art: the tables, the scene, the map. */
export async function layMatch(p: SimWorkerPrepare, vfs: MemoryDataSource, nothing: typeof NOTHING): Promise<LaidMatch> {
  const t0 = performance.now();
  setEdition(p.edition as Edition);
  setMapDataSet(p.dataSet.kind, p.dataSet.stated);
  try {
    setPatchLevel(p.patch);
  } catch (err) {
    console.warn("[sim-worker] patch level:", err);
  }
  setMapMiscOverlay(null);
  const tables = new MapTableSource(vfs);
  const viewer = orNothing(new HeadlessViewer(vfs));
  const Scene = MapViewerScene as unknown as new (...args: unknown[]) => MapViewerScene;
  const scene = new Scene(
    nothing, viewer, [], vfs, tables,
    loadUnitRegistry(tables), loadAbilityRegistry(tables), loadItemRegistry(tables), loadTechRegistry(tables), loadUpgradeRegistry(tables),
    nothing, { archive: null, epoch: 0 }, SILENT,
  );
  const t1 = performance.now();
  const s = scene as unknown as SceneInside;
  (globalThis as { openwar3?: unknown }).openwar3 = { mapScene: () => scene }; // dev: the worker's own console
  s.loadMap(p.mapBytes);
  s.start();
  console.info(`[sim-worker] laid out: tables ${Math.round(t1 - t0)} ms, map ${Math.round(performance.now() - t1)} ms`);
  return { scene };
}

/** Phase two: the page's match written over the map, and the wire to the page. */
export async function hostMatch(m: LaidMatch, b: SimWorkerBoot): Promise<void> {
  const t0 = performance.now();
  const scene = m.scene;
  const s = scene as unknown as SceneInside;
  s.setPendingSave(b.save);
  if (b.isMelee) await s.startMelee(b.config);
  else await s.startCustom(b.config);
  s.holdAtStart(true);
  console.info(`[sim-worker] the page's match written over it in ${Math.round(performance.now() - t0)} ms`);
  // What the boot carried and nothing after it needs (the files, the save, the map) goes now: the
  // closures below would otherwise keep the whole message alive for the match.
  const local = b.localPlayer;
  const port = b.port;
  (b as Partial<SimWorkerBoot>).save = undefined;
  const channel = new PortChannel(port, PAGE_PEER);
  channel.onOwn = (d) => {
    if (!isSimWorkerWire(d)) return false;
    const m = d as SimWorkerWire;
    if (m.k === "sw-go") s.holdAtStart(false);
    else if (m.k === "sw-pause") s.pageHeld = m.on;
    else if (m.k === "sw-save") {
      try {
        channel.send({ k: "sw-saved", id: m.id, cap: (scene as unknown as { captureSave(): unknown }).captureSave() });
      } catch (err) {
        channel.send({ k: "sw-saved", id: m.id, error: String((err as Error)?.message ?? err) });
      }
    } else if (m.k === "sw-bench") channel.send({ k: "sw-benched", n: cpuBench() });
    else if (m.k === "sw-cheat") s.rts?.cheat(m.kind as never, m.player);
    else if (m.k === "sw-cheatsel") s.rts?.cheatSelected(m.kind as never, m.ids.length ? m.ids : undefined);
    else if (m.k === "sw-speed") (scene as unknown as { setGameSpeed(v: unknown): void }).setGameSpeed(m.speed);
    else if (m.k === "sw-boost") (scene as unknown as { setSpeedBoost(f: number): number }).setSpeedBoost(m.factor);
    else if (m.k === "sw-lock") (scene as unknown as { takeBirthLock(id: number, secs: number, ago: number): void }).takeBirthLock(m.id, m.secs, m.ago);
    else if (m.k === "sw-sel") s.rts?.takePageSelection(m.ids, m.re);
    else if (m.k === "sw-fold") {
      const mb = (rt as unknown as { multiboards: Array<{ handleId: number }> } | undefined)?.multiboards.find((b) => b.handleId === m.id);
      if (mb) (scene as unknown as { foldBoard(mb: unknown): void }).foldBoard(mb);
    }
    else if (m.k === "sw-input") takeInput(s, local, m.fn, m.args);
    else if (m.k === "sw-cam") {
      const v = s as unknown as Record<string, unknown> & { target: Float32Array };
      [v.target[0], v.target[1], v.target[2]] = m.c;
      [v.zOffset, v.distance, v.yaw, v.pitch, v.fov, v.roll, v.farZ] = m.c.slice(3);
    }
    else if (m.k === "sw-eval" && import.meta.env.DEV) {
      const run = new Function("scene", `return (async () => { ${m.code} })()`) as (scene: unknown) => Promise<unknown>;
      run(scene).then(
        (r) => channel.send({ k: "sw-evaled", id: m.id, result: typeof r === "string" ? r : JSON.stringify(r) }),
        (e) => channel.send({ k: "sw-evaled", id: m.id, result: `ERR ${(e as Error)?.stack ?? e}` }),
      );
    }
    return true;
  };
  const seats = [{ id: local, peer: PAGE_PEER }];
  s.attachSimWorkerHost({ channel, localPlayer: local, seats, isHost: true, hostPeer: WORKER_PEER });
  // Beside each snapshot: the rest of the records (fieldLane.ts), and the script's presentation,
  // run here and on the page (forward.ts).
  const rt = s.mapScript?.interp.rt;
  const calls: HookCall[] = [];
  if (rt?.hooks) rt.hooks = forwardingHooks(rt.hooks, calls, (id) => (scene as unknown as { destBodyOf(id: number): number }).destBodyOf(id));
  const lane = new FieldLane();
  const ui = rt ? new UiLane(rt as unknown as import("../jass/runtime").Runtime, local) : null;
  let fields: unknown[][] = [];
  const link = s.rts?.matchLinkHandle;
  if (link && s.rts) {
    const world = s.rts.simWorld;
    const dedupe = new UnitDedupe();
    link.onSnapshotBuilt = (_player, snap) => {
      fields = lane.rows(snap, world.units);
      dedupe.apply(snap);
    };
    let lastTime = 0;
    let lastAt = 0;
    const flush = (time: number): void => {
      lastTime = time;
      lastAt = performance.now();
      try {
        const rts = s.rts!;
        const food = { ...rts.foodFor(local), ceiling: rts.foodCeilingOf(local) };
        channel.send({ k: "sw-after", after: time, fields, calls: calls.splice(0), food, ui: ui?.next() ?? null } satisfies SimWorkerWire);
      } catch (err) {
        console.warn("[sim-worker] the page's batch could not be sent:", err);
        calls.length = 0;
      }
      fields = [];
    };
    s.rts.onLinkSent = flush;
    // A world that is not stepping (the script's PauseGame — a Victory! dialog pauses single
    // player — or the page's pause) sends no snapshots, but what its script puts up still has to
    // reach the page: the batch goes on its own, against the last snapshot sent.
    setInterval(() => {
      if (performance.now() - lastAt >= 100 && lastTime > 0) flush(lastTime);
    }, 100);
  }
}

/** The player's input, raised in the worker's interpreter as the page would have raised it. */
function takeInput(s: SceneInside, local: number, fn: InputFn, args: unknown[]): void {
  const interp = s.mapScript?.interp as unknown as Record<InputFn, (...a: unknown[]) => void> & {
    rt: { dialogs: Array<{ handleId: number; visibleFor: Set<number>; revision: number }> };
    playerEventAnswered(p: number, ev: number): boolean;
    watchesKeys(): boolean;
  } | undefined;
  if (!interp) return;
  try {
    if (fn === "fireDialogClick") {
      // The page closed it for its player; the dialog is this runtime's (mapViewer.ts onClick).
      const d = interp.rt.dialogs.find((x) => x.handleId === args[1]);
      if (d) {
        d.visibleFor.delete(local);
        d.revision++;
      }
    } else if (fn === "firePlayerEvent" && !interp.playerEventAnswered(args[0] as number, args[1] as number)) return;
    else if (fn === "firePlayerKey" && !interp.watchesKeys()) return;
    interp[fn](...args);
  } catch (err) {
    console.warn(`[sim-worker] ${fn} from the page failed:`, err);
  }
}
