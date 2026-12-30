// What the page and its rules thread say to each other (docs/rules-thread.md). The MATCH itself
// speaks the LAN protocol (game/matchLink.ts) inside `wire`; the rest is what a match played alone
// has and a LAN one does not: its files, its pause, its cheats, its saved games.

import type { MeleeConfig } from "../ui/lobby";
import type { ModShare } from "../mods/files";
import type { Edition } from "../data/edition";
import type { MapDataFile } from "../game/mapDataSink";

/** The relay peers the two ends stand for in the match's own wire. */
export const RULES_PEER = 0;
export const PAGE_PEER = 1;

/** The player's install, as something another thread can open for itself. */
export interface InstallShare {
  /** The MPQ-era archives; the maps stay behind, since the one played travels as bytes. */
  files: Array<[string, File]>;
  casc: {
    buildInfo: string;
    config: Map<string, string>;
    idx: Map<string, Uint8Array>;
    data: Array<[number, { size: number; source: Blob | { url: string; byQuery: boolean } }]>;
  } | null;
  customKeys: string | null;
  mods?: ModShare[];
}

export interface RulesStart {
  k: "start";
  install: InstallShare;
  map: Uint8Array;
  mapPath: string;
  config: MeleeConfig;
  edition: Edition;
  /** The whole-game mod being played, by id (src/mods/games.ts). */
  game: string | null;
  patch: string;
  /** What a replay and the log name the match by (`MapViewerScene.setReplayMap`). */
  file: { map: { path: string; name: string; hash: string; size: number }; install: string };
  storage: Record<string, string>;
  /** The page's window, and the height of the map's picture in it: a script lays its frames out by them. */
  window: [width: number, height: number, canvas: number];
  /** The page's own query string: the developer's flags (`?dev&simhz=…`) reach both halves. */
  search: string;
}

export type RulesFiles = Extract<ToRules, { k: "files" }>;

export type ToRules =
  | RulesStart
  /** What takes a moment to read: the maps' preload files, and the names of the saved games. */
  | { k: "files"; preload: MapDataFile[]; saves: string[] }
  | { k: "wire"; data: unknown }
  /** The page is up: the match begins. */
  | { k: "go" }
  /** Ask the scene for something, answered by `answer` under the same id. */
  | { k: "ask"; id: number; what: string; args: unknown[] };

export type FromRules =
  | { k: "wire"; data: unknown }
  | { k: "progress"; at: number }
  | { k: "ready" }
  /** Something only the rules know, for the page (`MapViewerScene.rulesTold`). */
  | { k: "tell"; what: string; args: unknown[] }
  /** The match's log: the page has the door to the disk (game/matchLogSink.ts). */
  | { k: "log"; map: string } | { k: "log"; text: string } | { k: "log"; end: true }
  | { k: "failed"; why: string }
  | { k: "answer"; id: number; value?: unknown; error?: string };
