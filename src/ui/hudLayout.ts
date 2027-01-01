import type { Options } from "../data/options";

// Options → Gameplay → "HUD Sidepanels" and "HUD Scale": how the bottom console is laid out, as a
// module singleton its two halves read — the chrome (ui/consoleUi.ts) and the widgets in its
// sockets (ui/hud.ts) — the way render/scrollOptions.ts is the one the camera reads.
//
// Both rows are REFORGED's, and its strings name them (`HUD_SIDEPANELS`, `HUD_SCALE`); 1.30.4 has
// neither. They are about the BOTTOM console alone: the strip along the top keeps its size and its
// side panels, as it does there. The scale is a percentage of the size the game draws the console
// at, which is the largest it goes: at 100 its band is as tall as `ConsoleUI.fdf` says. The FLOOR
// is ours. Reforged's own menu is not in any file we can read, and under half size the command
// card's letters are no longer letters.
//
// "Control Groups on HUD" is here too: a row of slots on the same console (ui/controlGroupBar.ts),
// and ours, in neither game. Nothing is rebuilt for it, so it is READ and not announced.

export const HUD_SCALE_MIN = 50;
export const HUD_SCALE_MAX = 100;

let scale = 1;
let sidePanels = true;
let controlGroups = false;
const listeners = new Set<(panelsChanged: boolean) => void>();

/** A stored or dragged "HUD Scale" as a whole percentage inside the row's range. */
export function clampHudScale(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return HUD_SCALE_MAX;
  return Math.max(HUD_SCALE_MIN, Math.min(HUD_SCALE_MAX, Math.round(v)));
}

/** Push the rows onto the console. Called at boot with the committed options and by either
 *  Options screen on every change, so the console follows the slider as it is dragged. */
export function applyHudOptions(opts: Options): void {
  controlGroups = opts.controlGroupsHud === true;
  const nextScale = clampHudScale(opts.hudScale) / 100;
  const nextPanels = opts.hudSidepanels !== false;
  const panelsChanged = nextPanels !== sidePanels;
  if (nextScale === scale && !panelsChanged) return;
  scale = nextScale;
  sidePanels = nextPanels;
  for (const fn of listeners) fn(panelsChanged);
}

/** The bottom console's size, as a fraction of the size the game draws it at. */
export function hudScale(): number {
  return scale;
}

/** Whether the panels either side of the bottom console are drawn. */
export function hudSidePanels(): boolean {
  return sidePanels;
}

/** Whether the control groups are drawn along the console's top edge. */
export function controlGroupsOnHud(): boolean {
  return controlGroups;
}

/** Hear about a change; the answer takes it back. `panelsChanged` is false for a move of the
 *  slider alone, which needs no rebuild. */
export function onHudLayoutChange(fn: (panelsChanged: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
