// What the tool window's preload (../shell/labPreload.cjs) hands the page, and what comes back.
// The shapes are the shell's (../shell/tool.mjs) and the runner's (../runner/runner.mjs).

export type Ai = "easy" | "normal" | "insane" | "plus-easy" | "plus-normal" | "plus-insane";
export type Race = "human" | "orc" | "undead" | "nightelf" | "random";
/** One round's seeds: a fresh random seed per match, or one entry per match — a typed seed, or
 *  null for a random one. */
export type RoundSeeds = "random" | Array<number | null>;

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
  job: { map: string; edition?: "roc" | "tft"; speed: number; gameMinutes: number; slots: BatchSlot[] };
  /** How many matches play at once: one round. */
  matches: number;
  /** How many more rounds after the first. */
  repeat: number;
  /** One entry per round, the first and every repeat. */
  seeds: RoundSeeds[];
  wallMinutes: number;
  outputs: { replay: boolean; matchLog: boolean; combatLog: boolean; script: boolean };
  /** Not part of a batch file: where its folder goes (the CLI's `--out`). Kept in the last setup only. */
  outDir?: string;
}

export interface RunView {
  index: number;
  round: number;
  seed: number;
  state: "queued" | "loading" | "running" | "finished" | "failed" | "crashed" | "hung" | "timeout" | "stopped";
  phase: string | null;
  gameSeconds: number;
  rate: number;
  reason: string | null;
  end: "decided" | "script-ended" | "time-limit" | null;
  winner: string | null;
  files: { replay?: string; log?: string; combat?: string; script?: string };
}

export interface Summary {
  folder: string;
  map: string;
  total: number;
  ended: number;
  rounds: number;
  round: number;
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
