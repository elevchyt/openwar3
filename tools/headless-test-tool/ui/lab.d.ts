// What the tool window's preload (../shell/labPreload.cjs) hands the page, and what comes back.
// The shapes are the shell's (../shell/tool.mjs) and the runner's (../runner/runner.mjs).

export type Ai = "easy" | "normal" | "insane" | "plus-easy" | "plus-normal" | "plus-insane";
export type Race = "human" | "orc" | "undead" | "nightelf" | "random";
export type Fog = "explored" | "unexplored" | "revealall";
export type SeedRule = "count" | "same" | "list" | "random";

export interface BatchSlot {
  id: number;
  controller: "computer" | "idle" | "closed";
  ai?: Ai;
  race?: Race;
  team?: number;
}

/** The batch file (../runner/batch.mjs), plus the one thing the page keeps beside it. */
export interface Batch {
  version: number;
  job: { map: string; edition?: "roc" | "tft"; speed: number; fog: Fog; randomHero: boolean; gameMinutes: number; slots: BatchSlot[] };
  runs: number;
  concurrency: number;
  seeds: { rule: SeedRule; base: number; list?: number[] };
  wallMinutes: number;
  outputs: { replay: boolean; matchLog: boolean; combatLog: boolean; script: boolean; verifyPlayback: boolean };
  /** Not part of a batch file: where its folder goes (the CLI's `--out`). Kept in the last setup only. */
  outDir?: string;
}

export interface RunView {
  index: number;
  seed: number;
  state: "queued" | "loading" | "running" | "verifying" | "finished" | "failed" | "crashed" | "hung" | "timeout" | "stopped";
  phase: string | null;
  gameSeconds: number;
  rate: number;
  reason: string | null;
  end: "decided" | "script-ended" | "time-limit" | null;
  winner: string | null;
  playback: { passed: number; checks: number; partedAt: number | null } | null;
  files: { replay?: string; log?: string; combat?: string; script?: string };
}

export interface Summary {
  folder: string;
  map: string;
  total: number;
  ended: number;
  running: number;
  wins: Record<string, number>;
  problems: Record<string, number>;
  determinismText: string;
  ok: boolean;
  wallSeconds: number;
}

export type LabEvent = { type: "run"; run: RunView } | { type: "batch"; summary: Summary } | { type: "done"; summary: Summary };

export interface LabInfo {
  version: string;
  batchVersion: number;
  cores: number;
  freeMem: number;
  totalMem: number;
  instanceBytes: number;
  install: { path: string | null; valid: boolean; present: boolean; version: string | null };
  defaultOut: string;
  outDir: string;
  lastSetup: Batch | null;
  recentMaps: string[];
  defaults: Batch;
  running: boolean;
}

export interface Ow3Lab {
  info(): Promise<LabInfo>;
  remember(setup: Batch): Promise<void>;
  pickMap(): Promise<string | null>;
  readMap(path: string): Promise<Uint8Array | null>;
  pickFolder(current: string): Promise<string | null>;
  checkFolder(dir: string): Promise<{ ok: boolean; reason?: string }>;
  savePreset(batch: Batch): Promise<string | null>;
  loadPreset(): Promise<{ path: string; batch: Batch } | null>;
  start(batch: Batch, outDir: string): Promise<{ folder: string; runs: RunView[]; summary: Summary }>;
  stop(index?: number): Promise<void>;
  state(): Promise<{ folder: string; runs: RunView[]; summary: Summary; finished: boolean } | null>;
  openFolder(): Promise<string>;
  openFile(name: string): Promise<string>;
  watchReplay(name: string): Promise<void>;
  onEvent(fn: (e: LabEvent) => void): () => void;
}

declare global {
  interface Window {
    ow3lab?: Ow3Lab;
  }
}
