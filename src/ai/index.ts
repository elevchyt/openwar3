import type { PlayableRace } from "../data/races";

/** The `.ai` filenames Blizzard.j's MeleeStartingAI hands to `StartMeleeAI`, and the race each
 *  one plays. The files themselves are the install's (`Scripts\human.ai` …) and are RUN
 *  from there (scriptAi.ts, docs/melee-ai.md). Note the night elf's is `elf.ai`, not `nightelf.ai`. */
export const AI_SCRIPT_RACES: Record<string, PlayableRace> = {
  "human.ai": "human",
  "orc.ai": "orc",
  "undead.ai": "undead",
  "elf.ai": "nightelf",
};

/** The same table read the other way — which file MeleeStartingAI would name for a race. Only
 *  the no-script melee fallback needs it (MapViewerScene.startMeleeFallback stands in for the
 *  trigger that would have picked the file). */
export const AI_SCRIPT_FOR: Record<PlayableRace, string> = {
  human: "human.ai",
  orc: "orc.ai",
  undead: "undead.ai",
  nightelf: "elf.ai",
};

export type { AiHost } from "./aiPlayer";
