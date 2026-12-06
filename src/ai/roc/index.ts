import type { PlayableRace } from "../../data/races";
import type { MeleeScript } from "../script";
import { ROC_HUMAN_AI } from "./human";
import { ROC_ORC_AI } from "./orc";
import { ROC_UNDEAD_AI } from "./undead";
import { ROC_ELF_AI } from "./elf";

/**
 * Reign of Chaos's own melee AI — `Melee_V0\Scripts\human.ai` / `orc.ai` / `undead.ai` /
 * `elf.ai`, the files the RoC edition reads in place of the expansion's (docs/melee-ai.md
 * "Reign of Chaos"). They run on the SAME common.ai as the expansion's — the install has no
 * `Melee_V0\Scripts\common.ai` — so they share the captain, the build loop and every library
 * call in `AiPlayer`, and differ only in strategy: food pools (`FoodPool`), a wave that waits
 * for its heroes and a front line (`AwaitMeleeHeroes` + a count), `SingleMeleeAttack`'s
 * `major_ok` in place of `force_level`'s creep window, and no newbie `Sleep(240)`.
 */
export const ROC_SCRIPTS: Record<PlayableRace, MeleeScript> = {
  human: ROC_HUMAN_AI,
  orc: ROC_ORC_AI,
  undead: ROC_UNDEAD_AI,
  nightelf: ROC_ELF_AI,
};
