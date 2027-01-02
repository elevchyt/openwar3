/**
 * A Computer+ seat plays under a made name — "AI_WarmTheory" — rather than "Computer+ (Normal)"
 * (the developer's request). The name is the word filter's own `makeName`, the generator that
 * names a LAN player who has not typed one, with `AI_` in front so nobody takes it for a person.
 *
 * It is set ONCE, where a match's config is built (the Custom Game screen, the LAN host's
 * `start`, the dev boot), and rides on the slot as its `playerName`: so the loading screen's
 * roster, the owner line, chat and `GetPlayerName` all read the same name (`playerLabels`), and a
 * LAN host's roll is the one every machine is told. A classic computer keeps its lobby label.
 *
 * Only a seat the LOBBY put a computer in is named (the developer's request). One the MAP itself
 * types as a computer — the lobby's grey, locked row, such as Test of Balance's enemy side — is
 * not a stand-in for a person, and is called what it would be with Computer+ off.
 */
import { clipPlayerName, MAX_PLAYER_NAME } from "../data/playerName";
import { makeName } from "../net/wordFilter";

export const AI_NAME_PREFIX = "AI_";

/** A computer's name, prefix and all, is no longer than a person's may be. */
const rollName = (random: () => number): string =>
  AI_NAME_PREFIX + makeName(random, MAX_PLAYER_NAME - AI_NAME_PREFIX.length);

interface AiSeat {
  controller: string;
  aiPlus?: boolean;
  playerName?: string;
  /** What the MAP types the seat as (w3i player record) — "computer" is a locked row. */
  mapController?: "user" | "computer";
}

/** The slots with every Computer+ seat the lobby filled named, no two alike — and none the same as anybody
 *  else's in the match, a person's included (compared without case: "AI_Warmtheory" beside
 *  "AI_WarmTheory" reads as one name). A seat that already has a name (a replay's or a saved
 *  game's config, read back) keeps it. */
export function nameComputerPlus<T extends AiSeat>(slots: readonly T[], random: () => number = Math.random): T[] {
  const key = (n: string): string => n.trim().toLowerCase();
  const taken = new Set(slots.map((s) => s.playerName).filter((n): n is string => !!n).map(key));
  return slots.map((s) => {
    if (s.controller !== "computer" || !s.aiPlus || s.playerName || s.mapController === "computer") return s;
    let name = rollName(random);
    for (let i = 0; taken.has(key(name)) && i < 50; i++) name = rollName(random);
    // Re-rolling is only ever LIKELY to find a fresh pair (a word list that failed to load makes
    // every roll "Player"), so a name still taken is numbered until it is not.
    const base = name;
    for (let n = 2; taken.has(key(name)); n++) name = clipPlayerName(base, MAX_PLAYER_NAME - `${n}`.length) + n;
    taken.add(key(name));
    return { ...s, playerName: name };
  });
}
