// The HEADLESS INSTANCE's bridge (docs/headless-tests.md, tools/headless-test-tool/).
//
// A headless instance is a hidden window of the real game: the desktop shell opens it with
// `tools/headless-test-tool/shell/headlessPreload.cjs`, which puts `ow3headless` where a normal
// launch finds `ow3native`, and the page (src/headlessBoot.ts) plays exactly one match off the
// JOB it is handed — no load gate, no menus, nothing drawn — and hands back its replay, its score
// table and why it ended. The same shape as the replay window's `ow3replay` (src/replayBoot.ts),
// and kept as small, for the same reason: everything a page can ask of the shell is listed here.
//
//   contract   the version of this shape the SHELL speaks (`HEADLESS_CONTRACT`)
//   version    OpenWar3's version, which the results file records
//   job()      the one match to play (`HeadlessJob`)
//   mapBytes() the map, when it is a file OUTSIDE the install (a map maker's work in progress)
//   progress() about once a wall second, while the match runs
//   matchLog   the match log's sink (src/game/matchLog.ts): the shell writes it beside the replay
//   finish()   the result and the replay's bytes; the shell closes the window
//   fail()     the match could not be played at all, and why
//
// The JOB is the tool's whole contract with a match, and it is plain JSON on purpose: the batch
// file a map maker saves (`batch.json`) is a job template, and the command line takes the same
// file. tools/headless-test-tool/runner/batch.mjs validates it; this side trusts the shell.

import type { MatchLogSink } from "../game/matchLog";
import type { ScoreTable } from "../game/scoreTable";

/** The bridge shape this page needs. Bump it when the page comes to need more of the shell. */
export const HEADLESS_CONTRACT = 1;

/** Who sits in a seat. `idle` is a PERSON who never acts — a `user` slot nobody drives, for the
 *  custom maps that only start, or only count, the seats their script sees as people. */
export type HeadlessController = "computer" | "idle" | "closed";

/** The melee AIs, as the lobby offers them: Blizzard's own three rungs and Computer+'s. */
export type HeadlessAi = "easy" | "normal" | "insane" | "plus-easy" | "plus-normal" | "plus-insane";

export interface HeadlessSlot {
  /** The map's player number (the w3i's, as `MapInfo.slots[].id`). */
  id: number;
  controller: HeadlessController;
  ai?: HeadlessAi;
  /** human | orc | undead | nightelf | random — the map's default when left out. */
  race?: string;
  /** 0-based team; the map's own when left out. */
  team?: number;
}

export interface HeadlessJob {
  /** The map: its path in the install (`Maps\FrozenThrone\(4)LostTemple.w3x`), or an absolute
   *  path outside it, whose bytes come through `mapBytes()`. */
  map: string;
  /** Which game: "tft" or "roc". Left out, a `.w3m` is Reign of Chaos and anything else TFT. */
  edition?: "roc" | "tft";
  seed: number;
  /** Sim Speed, in per cent of Normal (100…10000). The match is the same at any speed. */
  speed: number;
  /** One entry per seat the job fills; a seat the map offers that is left out is CLOSED. */
  slots: HeadlessSlot[];
  fog: "explored" | "unexplored" | "revealall";
  randomHero?: boolean;
  /** Stop after this many GAME minutes when nothing has decided the match first. */
  gameMinutes: number;
  /** Play the written replay back in the same window and compare every state check. */
  verifyPlayback?: boolean;
  /** Write a line per blow (the match log's `HIT` lines), filed apart as `.combat.log`. */
  combatLog?: boolean;
}

export interface HeadlessProgress {
  /** Game seconds the match has run. */
  gameSeconds: number;
  /** Game seconds per wall second, over the last report (the achieved speed, ×). */
  rate: number;
  /** "loading" until the world steps, then "running"; "verifying" while the replay plays back. */
  phase: "loading" | "running" | "verifying";
}

/** Why a match stopped. */
export type HeadlessEnd =
  /** Blizzard.j (or the map) declared a winner, a tie or a neutral end. */
  | "decided"
  /** The map's script left the match (EndGame) before anything was declared. */
  | "script-ended"
  /** The job's game-time limit came first. */
  | "time-limit";

/** The map script's trouble, each distinct line once with how many times it was said. */
export interface ScriptLine {
  level: "info" | "warn" | "error";
  text: string;
  count: number;
}

export interface HeadlessPlayback {
  /** State checks compared, and how many the replay carries. */
  passed: number;
  checks: number;
  /** The game second the playback parted from the recording, or null. */
  partedAt: number | null;
}

export interface HeadlessResult {
  end: HeadlessEnd;
  gameSeconds: number;
  /** Wall seconds from the first step to the end. */
  wallSeconds: number;
  scores: ScoreTable | null;
  /** The recording's state hashes, one per ten game seconds: two runs of one seed are the same
   *  match exactly when these agree (the tool's determinism check). */
  checks: Array<{ t: number; h: string }>;
  simHz: number;
  script: ScriptLine[];
  playback: HeadlessPlayback | null;
}

export interface HeadlessBridge {
  contract: number;
  version: string;
  job(): Promise<HeadlessJob>;
  mapBytes(): Promise<Uint8Array | null>;
  progress(p: HeadlessProgress): void;
  matchLog: MatchLogSink;
  finish(result: HeadlessResult, replay: Uint8Array | null): void;
  fail(message: string): void;
}

/** The bridge, in a headless instance; null everywhere else. */
export function headlessBridge(): HeadlessBridge | null {
  return typeof window === "undefined" ? null : ((window as unknown as { ow3headless?: HeadlessBridge }).ow3headless ?? null);
}
