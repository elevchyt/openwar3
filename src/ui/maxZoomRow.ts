import type { FdfScreen } from "./fdf/render";
import { clampMaxZoom } from "../render/zoomRange";

/**
 * "Maximum Zoom:" (render/zoomRange.ts) is ONE value on two controls: the slider, which the
 * screen's generic `OPTION_DEFS` binding has already wired to its working copy, and the edit box
 * beside it. Both Options screens carry the row under the same frame names — the glue one
 * (src/overrides/ui/OptionsMenu.fdf) and F10 → Options (src/overrides/ui/EscMenuOptionsPanel.fdf)
 * — so both bind it here.
 *
 * Dragging writes the number into the box. A typed number goes in on Enter or when the box loses
 * focus — not per keystroke, or the "3" of "3000" would clamp to the floor under the player's
 * fingers — snapped to the row's step, clamped to its range, and put back on the slider.
 */
export function bindMaxZoomRow(screen: FdfScreen, value: { get(): number; set(v: number): void }): void {
  const slider = screen.slider("MaxZoomSlider");
  const box = screen.editBox("MaxZoomEditBox");
  if (!slider || !box) return;
  const show = (v: number): void => { box.value = String(v); };
  show(clampMaxZoom(value.get()));
  const fromSlider = slider.onChange;
  slider.onChange = (v) => { fromSlider?.(v); show(v); };
  const take = (text: string): void => {
    const typed = Number.parseInt(text.trim(), 10);
    const v = clampMaxZoom(Number.isFinite(typed) ? typed : value.get());
    show(v);
    slider.value = v;
    if (v !== value.get()) value.set(v);
  };
  box.onSubmit = take;
  screen.frame("MaxZoomEditBox")?.querySelector("input")?.addEventListener("change", (e) => take((e.target as HTMLInputElement).value));
}
