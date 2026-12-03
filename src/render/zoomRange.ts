// The player's zoom range — how close the wheel comes in and how far it goes out — as a module
// singleton the camera reads, the way render/scrollOptions.ts is the one the pan speed reads.
// Kept apart from MapViewerScene (and with no imports) so the options model can name the
// default without pulling the renderer in behind it.
//
// The CLOSE end is fixed. The FAR end is Options → Gameplay → "Maximum Zoom:" — OURS: the
// 1.30.4 client has no wheel at all past its scripted cameras, so nothing in the install says
// how far a player may pull back, and both ends of the ladder were already our numbers
// (docs/camera.md). The default is the far end the engine has always had, so a player who
// never touches the row is exactly where they were.

/** The closest the wheel comes in, in world units of camera distance. */
export const ZOOM_MIN_DISTANCE = 1250;
/** The far end of the wheel out of the box — "Maximum Zoom:"'s default. */
export const ZOOM_MAX_DEFAULT = 2400;
/** The lowest "Maximum Zoom:" goes. Ours, just past bj_CAMERA_DEFAULT_DISTANCE (1650,
 *  Scripts\Blizzard.j — the distance the real client opens on): below that the wheel would stop
 *  short of the original's own view. Rounded UP to the row's 100-unit step, since 1650 itself
 *  would put every value off the hundreds and the 2400 default off the slider. */
export const ZOOM_MAX_FLOOR = 1700;
/** The highest "Maximum Zoom:" goes. Ours, and the developer's call that 5000 was too far: 4000
 *  is two thirds again past the default. The far plane and the distance fog both scale with the
 *  distance (scriptCamera.ts `farPlane`, fog.ts `fogForZoom`), so nothing past the default is
 *  drawn wrong — only more of it is drawn. */
export const ZOOM_MAX_CEILING = 4000;
/** The row's step, on the slider and for a typed value alike (the developer's: hundreds). */
export const ZOOM_MAX_STEP = 100;

/** The rungs the DEFAULT range is cut into. Seven geometric rungs across 2400 → 1250 put the
 *  real client's 1650 almost exactly on rung 4 (see MapViewerScene's zoom notes). */
const DEFAULT_STEPS = 7;

let maxDistance = ZOOM_MAX_DEFAULT;

/** Snap a "Maximum Zoom:" value to the step and clamp it — the slider's, the edit box's, or a stored one. */
export function clampMaxZoom(v: number): number {
  if (!Number.isFinite(v)) return ZOOM_MAX_DEFAULT;
  const stepped = Math.round(v / ZOOM_MAX_STEP) * ZOOM_MAX_STEP;
  return Math.max(ZOOM_MAX_FLOOR, Math.min(ZOOM_MAX_CEILING, stepped));
}

/** Set the far end of the wheel. Called with the committed options at boot and by the Options
 *  screen as the row changes; a match reads it when it opens and at every notch. */
export function setMaxZoom(v: number): void {
  maxDistance = clampMaxZoom(v);
}

/** The far end of the wheel: zoom stop 0. */
export function zoomMax(): number {
  return maxDistance;
}

/**
 * How many rungs the ladder has at the current far end. Every NOTCH keeps the ratio the
 * default ladder has (2400/1250 over seven rungs, ~9.8% a notch), so a longer range is more
 * notches rather than bigger jumps — the wheel feels the same, it just goes further.
 */
export function zoomSteps(): number {
  const notch = Math.log(ZOOM_MAX_DEFAULT / ZOOM_MIN_DISTANCE) / DEFAULT_STEPS;
  return Math.max(1, Math.round(Math.log(maxDistance / ZOOM_MIN_DISTANCE) / notch));
}
