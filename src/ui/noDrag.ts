// Nothing in the game comes away under the mouse.
//
// A browser lets any <img>, link or selected text be dragged off the page, and the icons are
// images: the observer bar's gold, lumber and food came loose as ghosts under the cursor, and the
// press that did it was taken from the game as well (a native drag ends the pointer stream with a
// `pointercancel`). One rule at the door of the page, not `draggable = false` on every image we
// ever make, because the next one would forget it.
//
// What may be dragged says so itself, with `draggable="true"`: a pocket holding an item (hud.ts),
// though the HUD's `refuseFocus` ends that press before a drag can start, so an item is handed over
// by clicking. An element that says "false" keeps whatever picture is in it too. Files dragged IN from the desktop never raise a `dragstart`.
//
// Imported for its side effect from main.ts and the headless test tool's page.

window.addEventListener("dragstart", (e) => {
  const node = e.target as Node | null; // selected text is dragged by its TEXT node
  const el = node instanceof Element ? node : node?.parentElement;
  if (!el?.closest("[draggable]")?.matches('[draggable="true"]')) e.preventDefault();
}, { capture: true });
