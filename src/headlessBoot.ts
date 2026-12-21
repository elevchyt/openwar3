// A HEADLESS INSTANCE's boot (docs/headless-tests.md, src/headless/bridge.ts).
//
// The page found `ow3headless` where a normal launch finds `ow3native`: it is one hidden window
// of the headless test tool (tools/headless-test-tool/), and it does exactly one thing — plays the
// match its JOB describes, as fast as the job allows, with nothing drawn, and hands back the
// replay, the score table and why the match ended. It is the REAL match, byte for byte the one a
// player gets (abilities, items, the map's script, both AIs, the recorder): the only differences
// are what is not done — no loading screen, no picture, no sound, no textures decoded
// (render/assetSolver.ts `useHeadlessImages`) — and none of those is an input to the sim.
//
// The seats: every seat the job fills is a computer (Blizzard's AI or Computer+) or an IDLE
// person, and this machine WATCHES (`MeleeConfig.observer`), so no seat is ours to drive. A seat
// the map itself types as a computer stays the map's, as the lobby keeps it.
//
// The order of the ending matters: the replay and the score table are read BEFORE the scene is
// stopped, because stopping it is what closes the recorder (MapViewerScene.closeReplay).

import { loadNativeInstall } from "./assets/nativeInstall";
import { setEdition } from "./data/edition";
import { RACES, type Race } from "./data/races";
import { MELEE_INSANE, MELEE_NEWBIE, MELEE_NORMAL } from "./ai/ids";
import { decodeReplay } from "./game/replay";
import type {
  HeadlessBridge, HeadlessEnd, HeadlessJob, HeadlessPlayback, HeadlessResult, ScriptLine,
} from "./headless/bridge";
import { mapFlagsOf } from "./net/advancedOptions";
import type { MapViewerScene } from "./render/mapViewer";
import { useHeadlessImages } from "./render/assetSolver";
import { observerBase, type MeleeConfig, type SlotConfig } from "./ui/lobby";
import { loadProfile, type LoadResult } from "./vfs/loader";
import { DEFAULT_PROFILE } from "./vfs/profiles";
import { parseMapInfo, type MapInfo } from "./world/mapInfo";

export interface HeadlessBootHooks {
  mountInstall(load: LoadResult): void;
  /** main.ts's `startGame`, resolved once the world is standing and the start gate is down. */
  startGame(map: Uint8Array, info: MapInfo, config: MeleeConfig, mapPath: string): Promise<void>;
  scene(): MapViewerScene | null;
  /** Called when the match LEAVES by itself (the map's EndGame, a quit button). */
  onExit(fn: () => void): void;
}

/** How often the instance looks at its match, in wall milliseconds: its progress report and its
 *  end checks. The time limit itself is exact (`MapViewerScene.setHeadlessLimit`). Ours. */
const WATCH_MS = 250;
/** …and how often it tells the shell, which is all the tool's rows need. Ours. */
const REPORT_MS = 1000;

/** The lobby's AI rungs (src/ai/ids.ts): Blizzard's three, and Computer+ on the same three. */
const AI_RUNGS: Record<string, { difficulty: number; plus: boolean }> = {
  easy: { difficulty: MELEE_NEWBIE, plus: false },
  normal: { difficulty: MELEE_NORMAL, plus: false },
  insane: { difficulty: MELEE_INSANE, plus: false },
  "plus-easy": { difficulty: MELEE_NEWBIE, plus: true },
  "plus-normal": { difficulty: MELEE_NORMAL, plus: true },
  "plus-insane": { difficulty: MELEE_INSANE, plus: true },
};

/** The seats, as the job fills them. Exported for the tool's own test of it. */
export function headlessConfig(info: MapInfo, job: HeadlessJob): MeleeConfig {
  const bySeat = new Map(job.slots.map((s) => [s.id, s]));
  const raceOf = (want: string | undefined, fallback: Race): Race =>
    !info.fixedPlayerSettings && want && (RACES as string[]).includes(want) ? (want as Race) : fallback;
  const slots: SlotConfig[] = [];
  for (const s of info.slots) {
    const base = { id: s.id, startX: s.startX, startY: s.startY, name: s.name, mapController: s.controller };
    // The MAP's computer is the map's: the lobby shows it greyed at Computer (Normal) and never
    // re-seats it (PlayerSlot.controller), so a job cannot either.
    if (s.controller === "computer") {
      slots.push({ ...base, controller: "computer", race: s.defaultRace, team: s.team });
      continue;
    }
    const j = bySeat.get(s.id);
    if (!j || j.controller === "closed") continue; // an empty seat is not in the config at all
    const rung = j.controller === "computer" ? AI_RUNGS[j.ai ?? "plus-normal"] ?? AI_RUNGS["plus-normal"] : null;
    slots.push({
      ...base,
      controller: rung ? "computer" : "user",
      ...(rung ? { aiDifficulty: rung.difficulty, aiPlus: rung.plus } : {}),
      race: raceOf(j.race, s.defaultRace),
      team: !info.fixedPlayerSettings && typeof j.team === "number" ? j.team : s.team,
    });
  }
  // …plus the map's neutral and rescuable players, which no seating ever covers (MapInfo).
  for (const n of info.neutralPlayers) {
    slots.push({ id: n.id, controller: n.controller, race: n.defaultRace, team: n.team, startX: n.startX, startY: n.startY, name: n.name });
  }
  return {
    slots,
    fog: job.fog,
    seed: job.seed,
    // Nobody here plays: the instance WATCHES, from the observer seat (ui/lobby.ts).
    localPlayer: observerBase(slots),
    observer: true,
    forces: info.forces.map((f) => ({ allied: f.allied, sharedVision: f.sharedVision })),
    mapFlags: mapFlagsOf({ randomHero: !!job.randomHero }, job.fog),
  };
}

/** The map script's trouble, gathered off the console as the interpreter already says it — each
 *  distinct line once, with a count (the report a map maker opens first). */
function captureScript(): () => ScriptLine[] {
  const lines = new Map<string, ScriptLine>();
  // The map script's lines, and the replay's own verdict when a verifying playback parts (with the
  // dev build's first differences): both are what the report is for.
  const SCRIPT = /^\[(jass|lua|script|map|replay)/i;
  const note = (level: ScriptLine["level"], args: unknown[]): void => {
    const first = args[0];
    if (typeof first !== "string" || !SCRIPT.test(first)) return;
    const text = args.map((a) => (a instanceof Error ? a.message : typeof a === "string" ? a : String(a))).join(" ").slice(0, 4000);
    const key = `${level}:${text}`;
    const had = lines.get(key);
    if (had) had.count++;
    else lines.set(key, { level, text, count: 1 });
  };
  for (const level of ["info", "warn", "error"] as const) {
    const real = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      note(level, args);
      real(...args);
    };
  }
  // A thread that THROWS out of the page is the worst line of all, whatever it says.
  window.addEventListener("error", (e) => note("error", [`[script] uncaught: ${e.message}`]));
  window.addEventListener("unhandledrejection", (e) => note("error", [`[script] unhandled: ${String((e.reason as Error)?.message ?? e.reason)}`]));
  return () => [...lines.values()];
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function headlessBoot(bridge: HeadlessBridge, hooks: HeadlessBootHooks): Promise<void> {
  const script = captureScript();
  try {
    const job = await bridge.job();
    useHeadlessImages();
    bridge.progress({ gameSeconds: 0, rate: 0, phase: "loading" });

    // WHICH GAME, before a table is parsed (docs/editions.md) — as the dev boot sets it.
    const edition = job.edition ?? (/\.w3m$/i.test(job.map) ? "roc" : "tft");
    setEdition(edition);

    const picked = await loadNativeInstall();
    const load = await loadProfile(picked, DEFAULT_PROFILE, () => {});
    hooks.mountInstall(load);

    // The map: out of the install by its path, or handed over by the shell (a file elsewhere).
    const want = job.map.replace(/\//g, "\\").toLowerCase();
    const inInstall = [...load.maps.keys()].find((p) => p.toLowerCase() === want);
    const mapBytes = inInstall
      ? new Uint8Array(await load.maps.get(inInstall)!.arrayBuffer())
      : await bridge.mapBytes();
    if (!mapBytes) throw new Error(`The map "${job.map}" is not in the install and could not be read.`);
    const mapPath = inInstall ?? job.map;
    const info = parseMapInfo(mapBytes, mapPath.split(/[\\/]/).pop() ?? mapPath);

    let exited = false;
    hooks.onExit(() => (exited = true));
    await hooks.startGame(mapBytes, info, headlessConfig(info, job), mapPath);
    const scene = hooks.scene();
    if (!scene) throw new Error("The match did not start.");
    scene.setHeadlessLimit(job.gameMinutes * 60);
    scene.setSpeedBoost(Math.max(100, Math.min(10000, job.speed)) / 100);

    // THE MATCH, watched until something ends it.
    const began = performance.now();
    let end: HeadlessEnd | null = null;
    let lastReport = 0;
    let lastSeconds = 0;
    for (;;) {
      await sleep(WATCH_MS);
      const st = scene.headlessState();
      if (st.decided) end = "decided";
      else if (exited) end = "script-ended";
      else if (st.tick >= Math.round(job.gameMinutes * 60 * st.hz)) end = "time-limit"; // the step the world stopped on
      const now = performance.now();
      if (end || now - lastReport >= REPORT_MS) {
        const wall = lastReport ? (now - lastReport) / 1000 : (now - began) / 1000;
        bridge.progress({ gameSeconds: st.seconds, rate: wall > 0 ? (st.seconds - lastSeconds) / wall : 0, phase: "running" });
        lastReport = now;
        lastSeconds = st.seconds;
      }
      if (end) break;
    }
    const wallSeconds = (performance.now() - began) / 1000;
    const gameSeconds = scene.headlessState().seconds;
    // Read before `stop`, which closes the recorder (see the header).
    const replay = await scene.replayBytesSoFar();
    const scores = scene.headlessScores();
    const checks = scene.headlessChecks();
    const simHz = scene.headlessState().hz;
    scene.stop(); // …and closes the match log, with the score lines at its foot

    let playback: HeadlessPlayback | null = null;
    if (job.verifyPlayback && replay) playback = await verify(bridge, hooks, replay, info, mapBytes, mapPath);

    const result: HeadlessResult = { end: end!, gameSeconds, wallSeconds, scores, checks, simHz, script: script(), playback };
    bridge.finish(result, replay);
  } catch (err) {
    console.error("[headless]", err);
    bridge.fail(String((err as Error)?.message ?? err));
  }
}

/** Play the replay just recorded, from its start, in this same window — and compare every state
 *  check it carries with the match the playback makes (docs/replays.md). A replay that parts from
 *  its own recording is a determinism bug, and the game second it parted at is where to look. */
async function verify(
  bridge: HeadlessBridge, hooks: HeadlessBootHooks, bytes: Uint8Array, info: MapInfo, mapBytes: Uint8Array, mapPath: string,
): Promise<HeadlessPlayback> {
  const replay = await decodeReplay(bytes);
  bridge.progress({ gameSeconds: 0, rate: 0, phase: "verifying" });
  await hooks.startGame(mapBytes, info, { ...replay.header.config, observer: true, replay }, mapPath);
  const scene = hooks.scene()!;
  scene.setSpeedBoost(100); // as fast as the machine goes: a playback is the same match at any pace
  let p = scene.headlessPlayback();
  let lastReport = 0;
  for (;;) {
    await sleep(WATCH_MS);
    p = scene.headlessPlayback();
    if (!p) break;
    // Every check compared, or it parted — or it is past its last input, and no more come.
    if (p.partedAt !== null || p.passed >= p.checks) break;
    if (p.tick >= p.lastTick + 30 * scene.headlessState().hz) break;
    const now = performance.now();
    if (now - lastReport >= REPORT_MS) {
      bridge.progress({ gameSeconds: scene.headlessState().seconds, rate: 0, phase: "verifying" });
      lastReport = now;
    }
  }
  const hz = scene.headlessState().hz;
  scene.stop();
  // `passed` counts the checks COMPARED, the one that parted among them.
  const compared = p?.passed ?? 0;
  const parted = p?.partedAt != null;
  return { passed: parted ? Math.max(0, compared - 1) : compared, checks: p?.checks ?? replay.checks.length, partedAt: parted ? p!.partedAt! / hz : null };
}
