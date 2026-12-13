// The "Computer+ Compatible" sash on a map's details (the developer's pick of five): this CUSTOM map
// is one our own computer player can play (ai/plus/customMaps.ts says which), so a seat set to
// Computer+ on it does something. A melee map never wears it, a ladder map that is melee by its script
// alone (W3Champions') included: Computer+ plays all of them.
//
// OURS — 1.30.4 has no second computer player to advertise. It is laid over the pane's minimap
// picture rather than given a row of its own, so every screen that shows the pane (Custom Game, the
// LAN list, Create Game, a lobby) carries it without giving up a line of the map's description, and
// a map that is not supported looks exactly as it did. It covers a corner of that picture, so it
// fades out under the pointer (style.css).

import { customMapForPlus } from "../ai/plus/customMaps";
import type { MapInfo } from "../world/mapInfo";
import { setGameTip } from "./gameTip";

const CLASS = "ow3-plus-badge";

/** Take the mark off a minimap frame — nothing is picked. */
export function clearPlusBadge(minimap: HTMLElement): void {
  minimap.querySelector(`:scope > .${CLASS}`)?.remove();
}

/** Put the mark on the minimap frame of a custom map Computer+ plays, and off any other. */
export function markPlusMap(minimap: HTMLElement, info: MapInfo): void {
  clearPlusBadge(minimap);
  if (!customMapForPlus(info.classification)) return;
  const layer = document.createElement("div");
  layer.className = CLASS;
  const tag = document.createElement("span");
  tag.className = "ow3-plus-tag";
  tag.innerHTML = `<b>Computer+</b><i>Compatible</i>`;
  setGameTip(tag, "Computer+ can play this map. Pick it for a computer's seat under Advanced Options.");
  layer.append(tag);
  minimap.append(layer);
}
