// Which CUSTOM maps can Computer+ play? — asked of a map that is only being LOOKED AT.
//
// The match door decides this for itself, with the map's script parsed and running (the seating
// blocks of mapViewer.ts `startCustom`, and `startMeleeAIFor` for everything else). The map list's
// details pane has to say it first, from the archive alone, so that nobody seats ten computers on a
// map they will then stand still on. Both ask the same questions with the same markers — the lists
// in each map's own `map.ts` — so a map added to one is added to the other here and nowhere else.
//
// Authority-side AI code must not be pulled into the menu for this: what is imported is the five
// `map.ts` files, which are constants and predicates.

import type { MapClassification } from "../../world/mapKind";
import { isBalanceScript } from "./balance/map";
import { isCandyWarScript } from "./candy/map";
import { isGrandPrixScript } from "./grandprix/map";
import { isMiniDotaScript } from "./minidota/map";
import { isWarChasersScript } from "./warchasers/map";

const answers = new WeakMap<MapClassification, boolean>();

/**
 * Is this a custom map Computer+ plays — one that has a Computer+ of its own? A MELEE map answers
 * no: it plays every one of them, so saying so there says nothing (the developer's call) — what a
 * player cannot tell is which of the custom ones it can.
 *
 * "Melee" is not the w3i flag alone. A ladder map has it CLEAR and is a melee map all the same: its
 * script runs the whole Melee Initialization (world/mapKind.ts `runsMeleeInit`), as 75 of the 91 maps
 * W3Champions hosts do, and the ATR ones. Computer+ is seated on those too, and they answer no here
 * for the same reason. Nothing needs to ask: no map with a Computer+ of its own runs it.
 *
 * The script is read as TEXT here: a marker is a global's or a function's name, and a name that
 * stands whole in the source is declared in it. Kept per map, since the pane is filled again on
 * every rebuild of its screen and a script runs to megabytes.
 */
export function customMapForPlus(map: MapClassification): boolean {
  const known = answers.get(map);
  if (known !== undefined) return known;
  const { source } = map.script;
  const names = { has: (name: string): boolean => source.includes(name) && new RegExp(`\\b${name}\\b`).test(source) };
  const answer = !map.isMelee
    && [isCandyWarScript, isWarChasersScript, isGrandPrixScript, isBalanceScript, isMiniDotaScript].some((is) => is(names));
  answers.set(map, answer);
  return answer;
}
