/**
 * A Computer+ seat plays under a made name — "AI_WarmTheory" — rather than "Computer+ (Normal)"
 * (the developer's request). The name is the word filter's own `makeName`, the generator that
 * names a LAN player who has not typed one, with `AI_` in front so nobody takes it for a person.
 *
 * It is set ONCE, where a match's config is built (the Custom Game screen, the LAN host's
 * `start`, the dev boot), and rides on the slot as its `playerName`: so the loading screen's
 * roster, the owner line, chat and `GetPlayerName` all read the same name (`playerLabels`), and a
 * LAN host's roll is the one every machine is told. A classic computer keeps its lobby label.
 */
import { makeName } from "../net/wordFilter";

export const AI_NAME_PREFIX = "AI_";

interface AiSeat {
  controller: string;
  aiPlus?: boolean;
  playerName?: string;
}

/** The slots with every Computer+ seat named, no two alike. A seat that already has a name
 *  (a replay's or a saved game's config, read back) keeps it. */
export function nameComputerPlus<T extends AiSeat>(slots: readonly T[], random: () => number = Math.random): T[] {
  const taken = new Set(slots.map((s) => s.playerName).filter((n): n is string => !!n));
  return slots.map((s) => {
    if (s.controller !== "computer" || !s.aiPlus || s.playerName) return s;
    let name = AI_NAME_PREFIX + makeName(random);
    for (let i = 0; taken.has(name) && i < 20; i++) name = AI_NAME_PREFIX + makeName(random);
    taken.add(name);
    return { ...s, playerName: name };
  });
}
