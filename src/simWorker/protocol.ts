// What the page and the match's worker say to each other (docs/sim-worker.md).
//
// Two pipes. The worker's own `postMessage` carries the boot and the worker's life (ready, a
// fault, a file it was not handed); the MessagePort handed over at boot is the match's WIRE,
// the same `MatchChannel` traffic a LAN host and its client exchange (game/matchLink.ts), plus
// the few kinds only a page and its own host need (`SimWorkerWire`).

import type { LoadableSave } from "../game/save/saveFile";
import type { MeleeConfig } from "../ui/lobby";
import type { UiState } from "./uiLane";

/** The interpreter's entry points for what the player does (jass/interpreter.ts). */
export const INPUT_FNS = ["fireDialogClick", "fireFrameEvent", "firePlayerKey", "fireTrackable", "firePlayerEvent", "firePlayerChat"] as const;
export type InputFn = (typeof INPUT_FNS)[number];

/** Page → worker, as the page starts laying the match out: everything the worker can lay the MAP
 *  out with while the page loads its art (`prepareSimWorker`). */
export interface SimWorkerPrepare {
  k: "prepare";
  /** The install's files a host reads (memoryVfs.ts `isWorkerFile`). */
  files: Array<[string, Uint8Array]>;
  exists: string[];
  absent: string[];
  /** The page's localStorage (options, profiles, game caches), read as the page reads it. */
  storage: Array<[string, string]>;
  mapBytes: Uint8Array;
  mobilePerf: boolean;
  /** The page's experiment switches (render/mobilePerf.ts `perfFlag`). */
  flags: Record<string, boolean>;
  /** The data set and balance patch the page reads its tables with (data/edition.ts, patches/). */
  dataSet: { kind: "melee" | "custom"; stated: { set: "melee" | "custom" | null; version: 0 | 1 | null } };
  edition: string;
  patch: string;
}

/** Page → worker, once the page's match is laid out: the match itself (`offloadSim`). */
export interface SimWorkerBoot {
  k: "boot";
  isMelee: boolean;
  config: MeleeConfig;
  save: LoadableSave;
  localPlayer: number;
  /** The match's wire (`portChannel`). */
  port: MessagePort;
}

/** Worker → page, on the worker's own pipe. */
export type SimWorkerEvent =
  | { k: "laid"; ms: number }
  | { k: "ready"; ms: number }
  | { k: "failed"; error: string }
  | { k: "fault"; error: string }
  | { k: "missing"; path: string }
  | { k: "log"; level: "info" | "warn" | "error"; text: string };

/** Page ↔ worker on the wire, beside the MatchLink traffic. */
export type SimWorkerWire =
  /** The loading screen came down: the world may move. */
  | { k: "sw-go" }
  /** The page's pause: a panel, the player's own Pause, or none. */
  | { k: "sw-pause"; on: boolean }
  /** Page → worker: the local selection changed (RtsController.selectionForWorker). */
  | { k: "sw-sel"; ids: number[]; re: number[] }
  /** Worker → page, right after each snapshot: the rest of its units' records (fieldLane.ts) and
   *  the map script's presentation since the last one (forward.ts) — both for once the page has
   *  drawn the snapshot stamped `after`. */
  | { k: "sw-after"; after: number; fields: unknown[][]; calls: Array<[string, unknown[]]>; food: { used: number; made: number; ceiling: number }; ui: UiState | null }
  /** Page → worker: where the player's camera is (what the script reads back, GetCameraField…):
   *  target x/y/z, zOffset, distance, yaw, pitch, fov, roll, farZ. */
  | { k: "sw-cam"; c: number[] }
  /** Page → worker: the player did something the script listens for (a dialog button, a key, a
   *  chat line, a frame, a trackable, Esc over a cinematic) — the interpreter's own entry point
   *  and its arguments. */
  | { k: "sw-input"; fn: InputFn; args: unknown[] }
  /** DEV: run `code` in the worker (as an async function body) and answer with `sw-evaled`. */
  | { k: "sw-eval"; id: number; code: string }
  | { k: "sw-evaled"; id: number; result: string }
  /** Page → worker: a cheat typed or pressed (RtsController.cheat / cheatSelected), the Game
   *  Speed, the dev tools' sim speed. */
  | { k: "sw-cheat"; kind: string; player: number }
  | { k: "sw-cheatsel"; kind: string; ids: number[] }
  | { k: "sw-speed"; speed: unknown }
  | { k: "sw-boost"; factor: number }
  /** Page → worker: the player pressed a scoreboard's corner button (mapViewer.ts `foldBoard`). */
  | { k: "sw-fold"; id: number }
  /** Page → worker: a summon's Birth clip is `secs` long (mapViewer.ts `takeBirthLock`). */
  | { k: "sw-lock"; id: number; secs: number; ago: number }
  /** Page → worker: write the match down (a saved game); answered with `sw-saved`. */
  | { k: "sw-save"; id: number }
  | { k: "sw-saved"; id: number; cap?: unknown; error?: string }
  /** Profiling: how fast this thread computes (a fixed loop's iterations in 200 ms), asked of the
   *  worker and answered with `sw-benched`. */
  | { k: "sw-bench" }
  | { k: "sw-benched"; n: number }
  /** Worker → page: the step clock, for the page's interpolation (game seconds, steps). */
  | { k: "sw-clock"; t: number; tick: number };

export function isSimWorkerWire(d: unknown): d is SimWorkerWire {
  const k = (d as { k?: unknown } | null)?.k;
  return typeof k === "string" && k.startsWith("sw-");
}

/** The wire's two ends: the worker is peer 0 (the host), the page peer 1. */
export const WORKER_PEER = 0;
export const PAGE_PEER = 1;

/** Profiling: iterations of a fixed floating-point loop in `ms` milliseconds on this thread. */
export function cpuBench(ms = 200): number {
  const end = performance.now() + ms;
  let n = 0;
  let x = 1.0001;
  while (performance.now() < end) {
    for (let i = 0; i < 10000; i++) x = Math.sqrt(x * 1.0001 + i) % 1000;
    n++;
  }
  return x > -1 ? n : 0;
}
