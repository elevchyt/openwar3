// The whole-GAME mods that are switched on in Options → Mods (Empire of the Tides, say), and which
// of them is being played. Such a mod replaces the game's own tables, scripts and races, so it is
// not laid over the others: the player picks ONE on the main menu, beside Reign of Chaos and The
// Frozen Throne (ui/fdfMainMenu.ts), and its files are read through vfs/gameMod.ts.

import { chosenGame, isRoc } from "../data/edition";
import type { ModFiles } from "./files";

let games: readonly ModFiles[] = [];
/** Said once, as the install is mounted (vfs/loader.ts). */
export const setGameMods = (mods: readonly ModFiles[]): void => { games = mods; };
export const gameMods = (): readonly ModFiles[] => games;

/** The one being played; null on the game's own two editions, and when the one chosen is gone. */
export function playedGame(): ModFiles | null {
  const id = games.length ? chosenGame() : null;
  return id ? games.find((g) => g.id === id) ?? null : null;
}

/** Computer+ (ai/plus/) knows the units and buildings of the game's own two editions. In a mod's
 *  game the mod's own computers play, so the switch is off and dead there. */
export const plusAllowed = (): boolean => !playedGame();

/** What a replay or a saved game writes down, and what says it cannot be played: a match runs on
 *  the tables of the game it was started in. */
export const gameHeader = (): { edition: "roc" | "tft"; gameMod?: string } => {
  const mod = playedGame();
  return { edition: isRoc() ? "roc" : "tft", ...(mod ? { gameMod: mod.title } : {}) };
};
export const sameGame = (h: { edition: string; gameMod?: string }): boolean => {
  const now = gameHeader();
  return h.edition === now.edition && h.gameMod === now.gameMod;
};
export const gameOf = (h: { edition: string; gameMod?: string }): string =>
  h.gameMod ?? (h.edition === "roc" ? "Reign of Chaos" : "The Frozen Throne");

/** What the player is playing, by name. */
export const gameName = (): string => playedGame()?.title ?? (isRoc() ? "Reign of Chaos" : "The Frozen Throne");
