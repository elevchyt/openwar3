import { runsMeleeInit } from "./mapKind";
import type { MapInfo } from "./mapInfo";

/** What a player thrown out of a game on any other map is told (the developer's wording). */
export const RECONNECT_UNSUPPORTED = "Reconnect is only supported for Melee games.";

/**
 * May a player who was thrown out of a game on this map come back to it from the main menu
 * (docs/multiplayer.md "A player who drops")? The developer's rule:
 *
 * - a MELEE map, the altered ones included — the all-random "ATR" maps and the ladder's, whose
 *   w3i flag is clear and whose script runs the whole melee init (`runsMeleeInit`);
 * - a map BLIZZARD SHIPPED (WarChasers, Extreme Candy War, the tower defenses…), known by the
 *   signature the file carries (world/mapSignature.ts) and never by its name: an edited copy
 *   drops the signature, and is somebody else's map.
 *
 * Nobody else's custom map. It says nothing about a 1v1, which is decided the moment its
 * countdown runs out whatever the map (`MapViewerScene.tickSuspend`).
 *
 * Both ends ask it of their own copy of the same file: the HOST, to hold the seat or let it go,
 * and the returning player's menu.
 */
export function supportsReconnect(info: Pick<MapInfo, "isMelee" | "maker" | "classification">): boolean {
  return info.isMelee || info.maker !== "player" || runsMeleeInit(info.classification.script);
}
