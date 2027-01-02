/**
 * How long a player's name may be, everywhere one is typed, made or received: the multiplayer
 * name, a single-player profile, a Computer+ seat and the relay (`NAME_MAX` in server/rooms.mjs,
 * which cannot import this).
 *
 * 15 is the longest account name classic Battle.net took, and about what a player row has room
 * for. No file in the install states it: the two edit boxes give only a size.
 */
export const MAX_PLAYER_NAME = 15;

/** `name` as it may stand: trimmed, and cut to `max` without leaving half of a surrogate pair (an
 *  emoji) or a space at the end. A name already short enough comes back as it was, trimmed. */
export function clipPlayerName(name: string, max = MAX_PLAYER_NAME): string {
  const trimmed = name.trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}
