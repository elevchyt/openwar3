// The two-finger camera's arithmetic (docs/android.md, MapViewerScene.touchGrab/touchDrag): the
// camera that puts two held points of the ground back under two fingers. Pure, so
// tools/touch-camera-test.cjs can drive it without a page. Ours: WC3 has no touch input.
//
// The ground is the plane through the camera's focus. Measured from the focus, a screen ray's hit
// on it is the camera DISTANCE times a vector that depends only on the lens, the angles and the
// screen point (`touchRay`), which is what makes a first answer direct: the fingers' spread gives
// the distance and their midpoint the focus.

/** The view the fingers are on: the frame in client pixels, the angles and the lens. */
export interface TouchLens {
  left: number;
  top: number;
  width: number;
  height: number;
  pitch: number;
  yaw: number;
  fov: number;
  aspect: number;
  /** Where the lens draws the focus, in clip space (0 = the middle; MapViewerScene.lensCentreY). */
  centreY?: number;
}
export type Point = readonly [number, number];

/** The ground hit under a client point, as an offset from the focus per unit of camera
 *  distance. Null above the horizon. */
export function touchRay(l: TouchLens, clientX: number, clientY: number): [number, number] | null {
  if (l.width <= 0 || l.height <= 0) return null;
  const nx = ((clientX - l.left) / l.width) * 2 - 1;
  const ny = 1 - ((clientY - l.top) / l.height) * 2 - (l.centreY ?? 0);
  const cp = Math.cos(l.pitch), sp = Math.sin(l.pitch);
  const cy = Math.cos(l.yaw), sy = Math.sin(l.yaw);
  const ty = Math.tan(l.fov / 2), tx = ty * l.aspect;
  // The eye's forward, right and up (no roll), as MapViewerScene.viewRect has them.
  const dx = cy * cp + ny * ty * cy * sp + nx * tx * sy;
  const dy = sy * cp + ny * ty * sy * sp - nx * tx * cy;
  const dz = -sp + ny * ty * cp;
  if (dz > -1e-3) return null;
  const s = -sp / dz;
  return [-cy * cp + dx * s, -sy * cp + dy * s];
}

/** touchRay's inverse: where a point of the focus plane is drawn, in client pixels, for a camera
 *  focused on (`fx`, `fy`) at `distance`. Null behind the eye. */
export function touchProject(l: TouchLens, wx: number, wy: number, fx: number, fy: number, distance: number): [number, number] | null {
  const cp = Math.cos(l.pitch), sp = Math.sin(l.pitch);
  const cy = Math.cos(l.yaw), sy = Math.sin(l.yaw);
  const ty = Math.tan(l.fov / 2), tx = ty * l.aspect;
  const vx = wx - (fx - cy * cp * distance), vy = wy - (fy - sy * cp * distance), vz = -sp * distance;
  const zf = vx * cy * cp + vy * sy * cp - vz * sp;
  if (zf <= 1e-3) return null;
  const nx = (vx * sy - vy * cy) / zf / tx;
  const ny = (vx * cy * sp + vy * sy * sp + vz * cp) / zf / ty + (l.centreY ?? 0);
  return [l.left + ((nx + 1) / 2) * l.width, l.top + ((1 - ny) / 2) * l.height];
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * The focus and distance that put the two `anchors` (world x/y) under the two `points` (client
 * pixels), the distance kept within [`min`, `max`]. Null when there is no such view.
 *
 * The ground answer is off by the perspective — two fingers slid straight up the screen read, on
 * the tilted ground, as a pair that turned — so it is refined ON THE SCREEN by least squares
 * (Gauss-Newton). A twist cannot be followed, the camera does not turn, and the fit splits the
 * difference. At a zoom limit the distance is spent and the focus alone is fitted, which is
 * the least the two fingers can slip there.
 */
export function solveTouchCamera(l: TouchLens, anchors: readonly [Point, Point], points: readonly [Point, Point], min: number, max: number): { x: number; y: number; distance: number } | null {
  const r1 = touchRay(l, points[0][0], points[0][1]);
  const r2 = touchRay(l, points[1][0], points[1][1]);
  if (!r1 || !r2) return null;
  const [a, b] = anchors;
  const spread = Math.hypot(r1[0] - r2[0], r1[1] - r2[1]);
  if (spread < 1e-6) return null;
  let d = clamp(Math.hypot(a[0] - b[0], a[1] - b[1]) / spread, min, max);
  const mid = (dist: number): [number, number] => [
    (a[0] + b[0]) / 2 - ((r1[0] + r2[0]) / 2) * dist,
    (a[1] + b[1]) / 2 - ((r1[1] + r2[1]) / 2) * dist,
  ];
  let [x, y] = mid(d);

  const residual = (fx: number, fy: number, dist: number): number[] | null => {
    const p = touchProject(l, a[0], a[1], fx, fy, dist);
    const q = touchProject(l, b[0], b[1], fx, fy, dist);
    return p && q ? [p[0] - points[0][0], p[1] - points[0][1], q[0] - points[1][0], q[1] - points[1][1]] : null;
  };
  /** Fit the focus, and the distance (by its logarithm) too when `free` is 3. */
  const fit = (free: 2 | 3): boolean => {
    for (let iter = 0; iter < 6; iter++) {
      const r0 = residual(x, y, d);
      const cols = [residual(x + 1, y, d), residual(x, y + 1, d)];
      const eps = 1e-3;
      if (free === 3) cols.push(residual(x, y, d * Math.exp(eps)));
      if (!r0 || cols.some((c) => !c)) return false;
      const J = cols.map((c, k) => c!.map((v, i) => (v - r0[i]) / (k === 2 ? eps : 1)));
      const step = solveNormal(J, r0);
      if (!step) return true; // nothing left to gain
      x += step[0];
      y += step[1];
      if (free === 3) {
        const want = d * Math.exp(clamp(step[2], -1, 1));
        d = clamp(want, min, max);
        if (d !== want) return true; // the limit: the caller fits the focus alone
      }
      if (Math.abs(step[0]) + Math.abs(step[1]) < 0.01 && Math.abs(step[2] ?? 0) < 1e-6) return true;
    }
    return true;
  };
  if (d > min && d < max && !fit(3)) return null;
  if (d <= min || d >= max) {
    [x, y] = mid(d);
    if (!fit(2)) return null;
  }
  return Number.isFinite(x + y + d) ? { x, y, distance: d } : null;
}

/** (JᵀJ) δ = −Jᵀr by elimination, `J` a column per unknown. Null when it is singular. */
function solveNormal(J: number[][], r: number[]): number[] | null {
  const n = J.length;
  const dot = (p: number[], q: number[]): number => p.reduce((acc, v, i) => acc + v * q[i], 0);
  const m = J.map((row) => [...J.map((col) => dot(row, col)), -dot(row, r)]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i][c]) > Math.abs(m[p][c])) p = i;
    if (!(Math.abs(m[p][c]) > 1e-12)) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const k = m[i][c] / m[c][c];
      for (let j = c; j <= n; j++) m[i][j] -= k * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}
