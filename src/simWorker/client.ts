// The page's half of a match whose world runs in a worker (docs/sim-worker.md).
//
// The page lays the match out as it always has — the map, the script's init, every model — and
// then hands the match itself to a worker: its state written down the way a saved game is
// (game/save/), and the install files it was built from. From then on the page is that worker's
// LAN client: its world is a record store the worker's snapshots write (RtsController.
// frozenClient), every order goes over the wire, and the page only draws.

import { registerSaveClasses } from "../game/save/classes";
import { registerGameSaveClasses } from "../game/save/gameClasses";
import { mapDataSetState, edition } from "../data/edition";
import { patchLevel } from "../patches";
import { mobilePerf, perfFlag } from "../render/mobilePerf";
import type { MapViewerScene } from "../render/mapViewer";
import type { MatchLinkSetup } from "../game/matchLink";
import type { LoadableSave } from "../game/save/saveFile";
import type { MeleeConfig } from "../ui/lobby";
import type { DataSource } from "../vfs/types";
import { PortChannel } from "./portChannel";
import { FieldMirror } from "./fieldLane";
import { applyUi } from "./uiLane";
import { UnitRestore } from "./unitDedupe";
import type { Runtime } from "../jass/runtime";
import { RecordingDataSource, vfsKey } from "./memoryVfs";
import { INPUT_FNS, cpuBench, PAGE_PEER, WORKER_PEER, isSimWorkerWire, type SimWorkerBoot, type SimWorkerEvent, type SimWorkerPrepare, type SimWorkerWire } from "./protocol";

/** Is the match's world to run in a worker? `?simworker` / `?simworker=0` in the address; else on
 *  a phone (render/mobilePerf.ts), where the page's thread is the one that runs out, unless a
 *  profiling build's switch says `nosimworker`. */
export function simWorkerWanted(): boolean {
  if (typeof location !== "undefined") {
    const q = new URLSearchParams(location.search);
    if (q.has("simworker")) return q.get("simworker") !== "0";
  }
  return mobilePerf() && !perfFlag("nosimworker");
}

/** The install as the scene reads it, noting what a worker will need (memoryVfs.ts). */
let recorder: RecordingDataSource | null = null;
export function recordInstall(vfs: DataSource): DataSource {
  if (recorder?.inner === vfs) return recorder;
  recorder = new RecordingDataSource(vfs);
  return recorder;
}

/** The scene's insides this file reaches. */
interface SceneInside {
  rts: import("../game/rts").RtsController | null;
  localPlayer: number;
  replayPlayback: unknown;
  mapScript: { lua?: unknown; interp: { unsaveable(): string | null } } | null;
  resolvedConfig: MeleeConfig | null;
  encodeMatch(): { state: unknown };
  captureScene(): unknown;
  attachSimWorkerClient(setup: MatchLinkSetup): void;
  holdAtStart(on: boolean): void;
  textHooks(): unknown;
  stop(): void;
  simWorkerRole: "host" | "client" | null;
  panelPaused: boolean;
  playerPaused: boolean;
  replayPaused: boolean;
  showMatchOver?(): void;
  frameHook: (() => void) | null;
}

/** Why this match cannot leave the page, or null. */
function refusal(s: SceneInside): string | null {
  if (!s.rts) return "no match";
  if (s.rts.networked) return "a LAN match";
  if (s.replayPlayback) return "a replay";
  if (s.mapScript?.lua) return "a Lua map";
  return s.mapScript?.interp.unsaveable() ?? null;
}

let live: Worker | null = null;
/** DEV: the names of the hooks the page ran for the worker, in order (openwar3.simCalls). */
const devCalls: string[] = [];


/** The install's text tables, scripts and pathing textures, read now rather than asked for later:
 *  a worker cannot open the install itself, and the page only read what laying the match out
 *  needed — a building's footprint the match has not seen yet, the strings a hook asks for. */
const EAGER = /\.(slk|txt|j|ai|fdf)$|^pathtextures\\/i;
let eagerDone = false;
const EAGER_NAMED = [
  "Units\\AbilityBuffMetaData.slk", "Units\\AbilityMetaData.slk", "Units\\UpgradeMetaData.slk", "Units\\UnitMetaData.slk",
  "Units\\DestructableMetaData.slk", "Doodads\\DoodadMetaData.slk", "Units\\MiscData.txt", "Units\\MiscGame.txt",
  "UI\\MiscData.txt", "Scripts\\common.j", "Scripts\\Blizzard.j", "Scripts\\common.ai",
];
function eagerFiles(rec: RecordingDataSource): void {
  if (eagerDone) return;
  eagerDone = true;
  const t0 = performance.now();
  let n = 0;
  for (const path of rec.inner.list()) {
    if (!EAGER.test(path.replace(/\//g, "\\")) || rec.reads.has(vfsKey(path))) continue;
    rec.rawBytes(path);
    n++;
  }
  warming = null;
  // …and the tables a listfile may not name (a patch lays them over the archives).
  for (const path of EAGER_NAMED) {
    if (!rec.reads.has(vfsKey(path)) && rec.rawBytes(path)) n++;
  }
  console.info(`[sim-worker] read ${n} more install file(s) for the worker in ${Math.round(performance.now() - t0)} ms`);
}

/** The same files, read a few at a time while the player is still in the menus (`warmSimWorkerFiles`),
 *  so the start of the first match has only what is left: read all at once they held the loading
 *  screen still for 2.5 s on a phone (Galaxy A51). */
let warming: { rec: RecordingDataSource; paths: string[]; at: number } | null = null;
export function warmSimWorkerFiles(vfs: DataSource): void {
  if (eagerDone || warming || !simWorkerWanted()) return;
  const rec = recordInstall(vfs) as RecordingDataSource;
  warming = { rec, paths: rec.inner.list().filter((p) => EAGER.test(p.replace(/\//g, "\\"))), at: 0 };
  const step = (): void => {
    const w = warming;
    if (!w || eagerDone || recorder !== w.rec) return;
    const until = performance.now() + 6; // a slice of a menu frame, never a frame's worth
    while (w.at < w.paths.length && performance.now() < until) {
      const path = w.paths[w.at++];
      if (!w.rec.reads.has(vfsKey(path))) w.rec.rawBytes(path);
    }
    if (w.at < w.paths.length) setTimeout(step, 30);
  };
  setTimeout(step, 3000); // after the menu has settled
}

/** The worker of the match being loaded: started as the load starts (`prepareSimWorker`), so it
 *  lays the map out while the page loads its art. */
let preparing: { worker: Worker; laid: Promise<boolean>; mapBytes: Uint8Array; t0: number } | null = null;

/** Start the match's worker as the page starts laying the match out: it reads the tables and lays
 *  the map out at the same time as the page loads the art, and the hand-over at the end then only
 *  writes the page's match over it. Nothing when the match will not be handed over. */
export function prepareSimWorker(mapBytes: Uint8Array): void {
  preparing?.worker.terminate();
  preparing = null;
  if (!recorder) return;
  const t0 = performance.now();
  eagerFiles(recorder);
  const files = [...recorder.reads];
  const storage: Array<[string, string]> = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k !== null) storage.push([k, localStorage.getItem(k) ?? ""]);
  }
  const prep: SimWorkerPrepare = {
    k: "prepare", files, exists: [...recorder.found], absent: [...recorder.notFound], storage, mapBytes,
    mobilePerf: mobilePerf(), flags: { ...((globalThis as { ow3Flags?: Record<string, boolean> }).ow3Flags ?? {}) },
    dataSet: mapDataSetState(), edition: edition(), patch: patchLevel(),
  };
  live?.terminate();
  const worker = (live = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }));
  worker.onerror = (e) => console.warn("[sim-worker] error:", e.message);
  const laid = new Promise<boolean>((resolve) => {
    worker.onmessage = (e: MessageEvent<SimWorkerEvent>) => {
      const m = e.data;
      if (m.k === "laid") {
        console.info(`[sim-worker] map laid out in ${m.ms} ms (${files.length} files)`);
        resolve(true);
      } else if (m.k === "failed") {
        console.warn("[sim-worker] could not lay the map out — the world stays on the page:", m.error);
        resolve(false);
      } else onEvent(m);
    };
  });
  worker.postMessage(prep);
  preparing = { worker, laid, mapBytes, t0 };
  // The files are the worker's now; the next match reads its own again (eagerFiles).
  recorder.reads.clear();
  eagerDone = false;
}

/** Hand the match laid out in `scene` to a worker. False (and the page keeps the world) when it
 *  cannot be, or the worker does not come up. */
export async function offloadSim(scene: MapViewerScene, mapBytes: Uint8Array, isMelee: boolean): Promise<boolean> {
  const s = scene as unknown as SceneInside;
  // DEV: try the hand-over again on the match in front of us (a boot that failed left it whole).
  if (import.meta.env.DEV) ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {}).simOffload = () => offloadSim(scene, mapBytes, isMelee);
  if (preparing?.mapBytes !== mapBytes) prepareSimWorker(mapBytes);
  const prep = preparing;
  preparing = null;
  const why = refusal(s);
  const config = s.resolvedConfig;
  if (why || !config || !prep) {
    console.info(`[sim-worker] the world stays on the page: ${why ?? (prep ? "no config" : "no install recording")}`);
    prep?.worker.terminate();
    if (live === prep?.worker) live = null;
    return false;
  }
  const worker = prep.worker;
  const t0 = performance.now();
  registerSaveClasses();
  registerGameSaveClasses();
  s.rts!.simWorld.settleForSave();
  let save: LoadableSave | null = { state: s.encodeMatch().state as LoadableSave["state"], scene: s.captureScene() as LoadableSave["scene"] };
  const tCapture = performance.now();
  const pipe = new MessageChannel();
  const boot: SimWorkerBoot = { k: "boot", isMelee, config, save, localPlayer: s.localPlayer, port: pipe.port2 };
  const ready = (await prep.laid) && await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      console.warn("[sim-worker] no answer in 60 s — the world stays on the page");
      resolve(false);
    }, 60_000);
    worker.onmessage = (e: MessageEvent<SimWorkerEvent>) => {
      const m = e.data;
      if (m.k === "ready") {
        clearTimeout(timer);
        console.info(`[sim-worker] up: capture ${Math.round(tCapture - t0)} ms, the match written over the map ${m.ms} ms (${Math.round(performance.now() - prep.t0)} ms since the load began)`);
        resolve(true);
      } else if (m.k === "failed") {
        clearTimeout(timer);
        console.warn("[sim-worker] boot failed — the world stays on the page:", m.error);
        resolve(false);
      } else onEvent(m);
    };
    worker.postMessage(boot, [pipe.port2]);
  });
  // The boot is the worker's now; nothing here may keep it (closures below share this scope).
  (boot as Partial<SimWorkerBoot>).save = undefined;
  save = null;
  if (!ready) {
    worker.terminate();
    live = null;
    return false;
  }
  worker.onmessage = (e: MessageEvent<SimWorkerEvent>) => onEvent(e.data);
  const channel = new PortChannel(pipe.port1, WORKER_PEER);
  s.attachSimWorkerClient({ channel, localPlayer: s.localPlayer, seats: [{ id: s.localPlayer, peer: PAGE_PEER }], isHost: false, hostPeer: WORKER_PEER });
  // The units a payload names as unchanged come back from the last copy before the match sees it.
  const restore = new UnitRestore();
  const take = channel.onPeerData;
  channel.onPeerData = (from, d) => {
    if ((d as { k?: unknown } | null)?.k === "snap") restore.apply((d as { snap: import("../game/snapshot").WorldSnapshot }).snap);
    take(from, d);
  };
  // A saved game is the worker's match written down there.
  const saves = new Map<number, { resolve: (cap: unknown) => void; reject: (e: Error) => void }>();
  let saveSeq = 0;
  (scene as unknown as { captureSaveRemote: unknown }).captureSaveRemote = () =>
    new Promise((resolve, reject) => {
      const id = ++saveSeq;
      saves.set(id, { resolve, reject });
      channel.send({ k: "sw-save", id });
    });
  // DEV: `await openwar3.simEval("return scene.rts.sim.units.size")` — a line run in the worker.
  const evals = new Map<number, (r: string) => void>();
  let evalSeq = 0;
  if (import.meta.env.DEV) {
    ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {}).simCalls = devCalls;
    ((window as unknown as { openwar3: Record<string, unknown> }).openwar3 ??= {}).simEval = (code: string) =>
      new Promise<string>((resolve) => {
        const id = ++evalSeq;
        evals.set(id, resolve);
        channel.send({ k: "sw-eval", id, code });
      });
  }
  // What only the page knows, sent as it changes: the player's selection.
  const batches: Array<Extract<SimWorkerWire, { k: "sw-after" }>> = [];
  const table = s.textHooks() as unknown as Record<string, (...a: unknown[]) => unknown>;
  channel.onOwn = (d) => {
    if (!isSimWorkerWire(d)) return false;
    if (d.k === "sw-after") batches.push(d);
    else if (d.k === "sw-evaled") evals.get(d.id)?.(d.result);
    else if (d.k === "sw-saved") {
      const wait = saves.get(d.id);
      saves.delete(d.id);
      if (d.error !== undefined) wait?.reject(new Error(d.error));
      else wait?.resolve(d.cap);
    } else if (d.k === "sw-benched") console.info(`[sim-worker] cpu bench: page ${cpuBench()}, worker ${d.n}`);
    return true;
  };
  if (s.rts) {
    const rts = s.rts;
    let camAt = 0;
    let camSent = "";
    let applyLate = (): void => {};
    let benched = false;
    let pausedSent = false;
    let heardAt = performance.now();
    let heard = 0;
    let saidStuck = false;
    s.frameHook = () => {
      applyLate();
      // The page's own pauses stop the worker's world: a panel open over the match, the player's
      // Pause. (The script's PauseGame is the worker's; the page only shows it.)
      const paused = s.panelPaused || s.playerPaused;
      if (paused !== pausedSent) {
        pausedSent = paused;
        channel.send({ k: "sw-pause", on: paused });
      }
      // A worker that has stopped answering is a match that has stopped: say so once.
      const got = rts.matchLinkHandle?.received ?? 0;
      const now = performance.now();
      if (got !== heard || paused || got === 0) {
        heard = got;
        heardAt = now;
      } else if (!saidStuck && now - heardAt > 10_000) {
        saidStuck = true;
        onEvent({ k: "fault", error: `the sim worker has sent nothing for 10 s (${got} snapshots so far)` });
      }
      // A profiling build's switch: how fast the page's thread and the worker's compute, side by side.
      if (perfFlag("simbench") !== benched) {
        benched = !benched;
        if (benched) channel.send({ k: "sw-bench" });
      }
      const sel = rts.selectionForWorker();
      if (sel) channel.send({ k: "sw-sel", ids: sel.ids, re: sel.re });
      // …and where the camera is, ten times a second while it moves.
      if (now - camAt >= 100) {
        camAt = now;
        const v = s as unknown as Record<string, number> & { target: Float32Array };
        const c = [v.target[0], v.target[1], v.target[2], v.zOffset, v.distance, v.yaw, v.pitch, v.fov, v.roll, v.farZ];
        const key = c.join(",");
        if (key !== camSent) {
          camSent = key;
          channel.send({ k: "sw-cam", c });
        }
      }
    };
    // …and the rest of the records and what the script put on the screen, once the world they
    // belong to is drawn.
    const fields = new FieldMirror();
    const pageRt = (s.mapScript as unknown as { interp: { rt: Runtime } } | null)?.interp.rt ?? null;
    // What the player does that the script listens for goes to the worker's interpreter; the page's
    // own is a copy of the hand-over, and answers nothing.
    const interp = s.mapScript?.interp as unknown as Record<string, unknown> | undefined;
    if (interp) {
      for (const fn of INPUT_FNS) interp[fn] = (...args: unknown[]) => channel.send({ k: "sw-input", fn, args });
      interp.playerEventAnswered = () => true;
      interp.watchesKeys = () => true;
    }
    // Run from the frozen step (right after a payload is drawn from) AND from every frame: a world
    // the script has paused (a Victory! dialog) steps nothing, and what put it up must still land.
    const applyBatches = (time: number): void => {
      fields.refresh(rts.simWorld.units);
      while (batches.length && batches[0].after <= time) {
        const b = batches.shift()!;
        rts.workerFood.set(s.localPlayer, b.food);
        if (b.ui && pageRt) applyUi(pageRt, b.ui);
        fields.take(b.fields, rts.simWorld.units);
        if (import.meta.env.DEV) for (const [name] of b.calls) devCalls.push(name);
        for (const [name, args] of b.calls) {
          try {
            table[name]?.(...args);
          } catch (err) {
            console.warn(`[sim-worker] ${name} on the page:`, err);
          }
        }
      }
    };
    rts.onFrozenApplied = applyBatches;
    applyLate = () => {
      const t = rts.lastAppliedTime();
      if (t !== null) applyBatches(t);
    };
  }
  // Cheats, the Game Speed and the dev tools' sim speed are the worker's world's. The page keeps
  // its own answer for what a toggle is now (the HUD marks it), but never runs one that ends the
  // game: that is the worker's script.
  if (s.rts) {
    const rts = s.rts;
    const cheat = rts.cheat.bind(rts);
    rts.cheat = (kind, player = s.localPlayer) => {
      channel.send({ k: "sw-cheat", kind, player });
      return kind === "victory" || kind === "defeat" ? false : cheat(kind, player);
    };
    rts.cheatSelected = (kind, ids) => channel.send({ k: "sw-cheatsel", kind, ids: ids ? [...ids] : [] });
  }
  const sp = scene as unknown as { setGameSpeed(v: unknown): void; setSpeedBoost(f: number): number };
  const setSpeed = sp.setGameSpeed.bind(scene);
  sp.setGameSpeed = (v) => {
    setSpeed(v);
    channel.send({ k: "sw-speed", speed: v });
  };
  const setBoost = sp.setSpeedBoost.bind(scene);
  sp.setSpeedBoost = (f) => {
    channel.send({ k: "sw-boost", factor: f });
    return setBoost(f);
  };
  // A hidden page is a paused game, as it always was in single player (rAF stops; the worker
  // would not).
  const onVisibility = (): void => channel.send({ k: "sw-pause", on: document.hidden || s.panelPaused || s.playerPaused });
  document.addEventListener("visibilitychange", onVisibility);
  // A scoreboard's fold is the script's board's, in the worker: the page's copy is replaced by the
  // worker's next one.
  (scene as unknown as { foldBoard: unknown }).foldBoard = (mb: { handleId: number }) => channel.send({ k: "sw-fold", id: mb.handleId });
  // A summon's Birth clip, measured off the model only the page has.
  (scene as unknown as { onBirthLock: unknown }).onBirthLock = (id: number, secs: number, ago: number) => channel.send({ k: "sw-lock", id, secs, ago });
  // The match ending (the scene stopping) ends the worker.
  const stop = s.stop.bind(s);
  s.stop = () => {
    stop();
    s.simWorkerRole = null;
    s.frameHook = null;
    document.removeEventListener("visibilitychange", onVisibility);
    (scene as unknown as { captureSaveRemote: unknown }).captureSaveRemote = null;
    if (live === worker) endSimWorker();
  };
  // The loading screen lifting lets the worker's world move too.
  const hold = s.holdAtStart.bind(s);
  s.holdAtStart = (on: boolean) => {
    hold(on);
    if (!on) channel.send({ k: "sw-go" });
  };
  return true;
}

/** A fault in the worker is the page's fault: said where the page's own are (platform/android.ts,
 *  electron/faultReport.mjs read uncaught errors), the first few kinds only. */
const faultsSaid = new Set<string>();
function onEvent(m: SimWorkerEvent): void {
  if (m.k === "fault") {
    const key = m.error.split("\n")[0];
    if (faultsSaid.has(key) || faultsSaid.size >= 5) return;
    faultsSaid.add(key);
    console.error(`Uncaught (in the sim worker) ${m.error}`);
    const error = new Error(`sim worker: ${key}`);
    error.stack = m.error;
    window.dispatchEvent(new ErrorEvent("error", { error, message: error.message }));
  }
  // A file the install does not have is absent for the worker too — only one it has is a miss.
  else if (m.k === "missing" && recorder?.inner.exists(m.path)) console.warn(`[sim-worker] the worker asked for a file it was not handed: ${m.path}`);
  else if (m.k === "log") console[m.level](`[sim-worker] ${m.text}`);
}

/** The match is over: the worker goes with it. */
export function endSimWorker(): void {
  live?.terminate();
  live = null;
}
