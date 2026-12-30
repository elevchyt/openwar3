import type { FdfScreen } from "./fdf/render";
import { clampHudScale } from "./hudLayout";

// Apart from ui/hudLayout.ts because that one is read by the options table (data/options.ts), which
// the headless tests build with no FrameDef in reach — as ui/maxZoomRow.ts is from render/zoomRange.ts.

/** "HUD Scale"'s number, right of its slider, kept in step with it on either Options screen (both
 *  carry the row under the same frame names). The slider itself is the screen's own binding. */
export function bindHudScaleRow(screen: FdfScreen, value: () => unknown): void {
  const slider = screen.slider("HudScaleSlider");
  if (!slider) return;
  const show = (v: unknown): void => screen.setText("HudScaleValue", String(clampHudScale(v)));
  show(value());
  const fromSlider = slider.onChange;
  slider.onChange = (v) => { fromSlider?.(v); show(v); };
}
