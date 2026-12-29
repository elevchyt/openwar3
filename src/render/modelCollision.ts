// Selection hit-testing volumes, read out of a model's OWN collision shapes.
//
// Warcraft III does not click-test the visual mesh and does not click-test a capsule it
// invents: every unit model carries invisible primitive volumes — `COLLISIONSHAPE` nodes,
// spheres and boxes sitting in the model's node hierarchy — and the click ray is cast
// against THOSE. It is why the standard advice to a modeller whose custom unit cannot be
// selected in-game is "you forgot the collision shape"
// (hiveworkshop 156930, "Collision Shapes: how to make your model selectable").
//
// This is a different system from the one the units bump into each other with: pathing uses
// the flat 2D `collisionSize` radius off UnitData against the pathing grid and ignores the
// model entirely (hiveworkshop 309631, "Collision Size"). Nothing here touches movement.
//
// Verified against the real install rather than taken on trust — of the 530 models named by
// `Units\UnitUI.slk`, 440 carry collision shapes (551 spheres and 204 boxes; no cylinders,
// and exactly ONE shape in the whole corpus is parented to a bone rather than to the model
// root). The 89 without are almost all BUILDINGS — the Orc Barracks, Great Hall, Spirit
// Lodge, Voodoo Lounge and Troll Burrow among them — which is why the caller needs a
// fallback for a model that hands us nothing; see `RtsController.pickVolumes`.
//
// Everything below works in WORLD space: a shape's vertices are model-space, and the node's
// `worldMatrix` (which already carries the instance's position, facing and scale, and any
// animation on a bone-parented shape) is what puts them where the model is DRAWN.

/** The `Shape` enum of an MDX `COLLISIONSHAPE` chunk, in the file's own order. */
const SHAPE_BOX = 0;
const SHAPE_PLANE = 1;
const SHAPE_SPHERE = 2;
const SHAPE_CYLINDER = 3;

/** One collision shape as the MDX parser hands it over. */
export interface CollisionShapeNode {
  /** `Shape`: 0 box, 1 plane, 2 sphere, 3 cylinder. */
  type: number;
  /** Model-space geometry: a box's min+max corner, a sphere's centre, a cylinder's two ends. */
  vertices: ArrayLike<number>[];
  /** A sphere's (and a cylinder's) radius. Zero on a box. */
  boundsRadius: number;
  /** Index into the instance's `nodes` — this shape's own skeletal node. */
  index: number;
}

/** The bits of an mdx-m3-viewer instance a hit test needs. Kept structural so nothing here
 *  has to import the viewer (the RTS controller never does either). */
export interface CollisionHost {
  nodes?: ArrayLike<{ worldMatrix: ArrayLike<number> }>;
  model: { collisionShapes?: ArrayLike<CollisionShapeNode> };
  /**
   * Animation Quality: Low's shared skeleton (issue #161, docs/video-options.md). While it is on,
   * an instance may be wearing a pose a whole bucket of its own kind shares — so the matrices in
   * `nodes` above are NOT this body's, and the ones that are live in `ow3SharedBones`, in the
   * INSTANCE's own space. A click has to compose the same thing the vertex shader does
   * (`u_instance` × the local matrix) or it tests a shape standing at the world origin.
   */
  ow3LocalPose?: boolean;
  ow3SharedBones?: ArrayLike<number> | null;
  /** …and since a clip may live on the graphics card alone (the patch's mdx/ow3clips.js), the way
   *  to ask for one node's matrix: an array with it at `i * 16`, good until the next is asked. */
  ow3BonesAt?(i: number): ArrayLike<number> | null;
  worldMatrix?: ArrayLike<number>;
}

/** A world-space volume the click ray is tested against. */
export type PickVolume =
  | { kind: "sphere"; x: number; y: number; z: number; r: number }
  /** Oriented box: centre, three UNIT axes, and the half-extent along each. */
  | { kind: "box"; x: number; y: number; z: number; ax: number[]; ay: number[]; az: number[]; hx: number; hy: number; hz: number }
  /** Sphere-swept segment (a cylinder's rounded stand-in — the corpus has none). */
  | { kind: "capsule"; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; r: number };

/** Transform a model-space point by a column-major mat4. */
function xform(m: ArrayLike<number>, x: number, y: number, z: number, out: number[]): number[] {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  return out;
}

/** Length of one of the matrix's basis columns — the scale it applies along that axis. */
function axisLen(m: ArrayLike<number>, c: number): number {
  return Math.hypot(m[c * 4], m[c * 4 + 1], m[c * 4 + 2]);
}

const P0: number[] = [0, 0, 0];
const P1: number[] = [0, 0, 0];
/** Scratch for `compose` — one product at a time, as `xform` uses P0/P1. */
const M: number[] = new Array<number>(16).fill(0);

/** `instance × local[index]`, column-major, into the module's scratch. */
function compose(a: ArrayLike<number>, bones: ArrayLike<number>, index: number): number[] {
  const o = index * 16;
  for (let c = 0; c < 4; c++) {
    const b0 = bones[o + c * 4], b1 = bones[o + c * 4 + 1], b2 = bones[o + c * 4 + 2], b3 = bones[o + c * 4 + 3];
    M[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    M[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    M[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    M[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return M;
}

/**
 * The world-space selection volumes of one drawn instance, appended to `out`. Returns the
 * number pushed — **zero means the model carries no collision shapes at all**, and the
 * caller must decide what such a model is clickable by.
 */
export function modelPickVolumes(inst: CollisionHost, out: PickVolume[]): number {
  const shapes = inst.model.collisionShapes;
  const nodes = inst.nodes;
  if (!shapes || !nodes) return 0;
  // Animation Quality: Low's shared skeleton (see `CollisionHost`): the shape's matrix is the
  // bucket's pose, and this body's own matrix has to be multiplied back in — the same product
  // the vertex shader forms, done here for two shapes rather than for every vertex.
  const local = inst.ow3LocalPose === true;
  const instWorld = inst.worldMatrix;
  let n = 0;
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const node = nodes[s.index];
    if (!node) continue;
    const shared = !local ? null : inst.ow3BonesAt ? inst.ow3BonesAt(s.index) : inst.ow3SharedBones;
    const m = shared && instWorld ? compose(instWorld, shared, s.index) : node.worldMatrix;
    const v0 = s.vertices[0];
    if (s.type === SHAPE_SPHERE) {
      xform(m, v0[0], v0[1], v0[2], P0);
      // A sphere has ONE radius, so it can only follow one axis of a non-uniform scale.
      // Every unit in the game is scaled uniformly (UnitUI `modelScale`), so the largest
      // axis is the same number as the others in practice and the widest is the safe read.
      const r = s.boundsRadius * Math.max(axisLen(m, 0), axisLen(m, 1), axisLen(m, 2));
      out.push({ kind: "sphere", x: P0[0], y: P0[1], z: P0[2], r });
      n++;
    } else if (s.type === SHAPE_BOX) {
      const v1 = s.vertices[1];
      xform(m, (v0[0] + v1[0]) / 2, (v0[1] + v1[1]) / 2, (v0[2] + v1[2]) / 2, P0);
      const lx = axisLen(m, 0), ly = axisLen(m, 1), lz = axisLen(m, 2);
      if (lx < 1e-6 || ly < 1e-6 || lz < 1e-6) continue;
      out.push({
        kind: "box",
        x: P0[0], y: P0[1], z: P0[2],
        ax: [m[0] / lx, m[1] / lx, m[2] / lx],
        ay: [m[4] / ly, m[5] / ly, m[6] / ly],
        az: [m[8] / lz, m[9] / lz, m[10] / lz],
        hx: (Math.abs(v1[0] - v0[0]) / 2) * lx,
        hy: (Math.abs(v1[1] - v0[1]) / 2) * ly,
        hz: (Math.abs(v1[2] - v0[2]) / 2) * lz,
      });
      n++;
    } else if (s.type === SHAPE_CYLINDER) {
      const v1 = s.vertices[1];
      xform(m, v0[0], v0[1], v0[2], P0);
      xform(m, v1[0], v1[1], v1[2], P1);
      const r = s.boundsRadius * Math.max(axisLen(m, 0), axisLen(m, 1), axisLen(m, 2));
      out.push({ kind: "capsule", x0: P0[0], y0: P0[1], z0: P0[2], x1: P1[0], y1: P1[1], z1: P1[2], r });
      n++;
    }
    // SHAPE_PLANE is skipped: an infinite half-space is not a body to click, and no model in
    // the install's unit corpus uses one.
    void SHAPE_PLANE;
  }
  return n;
}

/** Rotate (x,y,z) by the unit quaternion q, into `out`. */
function qRotate(q: ArrayLike<number>, x: number, y: number, z: number, out: number[]): number[] {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  // t = 2·(q.xyz × v); v' = v + w·t + q.xyz × t
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

/**
 * Carry the volumes `out[from..]` rigidly from one pose of their body to another: every point
 * `p` goes to `toLoc + toRot · fromRot⁻¹ · (p − fromLoc)`, every axis is turned the same way,
 * and no size changes. How a body riding a carrier (a cycloned unit, drawn at the top of the
 * funnel) is clicked where it STANDS: its shapes are read off the model where it is drawn and
 * put back on the ground under it, still in whatever pose its animation holds.
 */
export function rebaseVolumes(
  out: PickVolume[],
  from: number,
  fromLoc: ArrayLike<number>,
  fromRot: ArrayLike<number>,
  toLoc: ArrayLike<number>,
  toRot: ArrayLike<number>,
): void {
  // rel = toRot · conj(fromRot)
  const ax = toRot[0], ay = toRot[1], az = toRot[2], aw = toRot[3];
  const bx = -fromRot[0], by = -fromRot[1], bz = -fromRot[2], bw = fromRot[3];
  const rel = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
  const point = (x: number, y: number, z: number): number[] => {
    qRotate(rel, x - fromLoc[0], y - fromLoc[1], z - fromLoc[2], P0);
    P0[0] += toLoc[0];
    P0[1] += toLoc[1];
    P0[2] += toLoc[2];
    return P0;
  };
  for (let i = from; i < out.length; i++) {
    const v = out[i];
    if (v.kind === "capsule") {
      const a = point(v.x0, v.y0, v.z0);
      [v.x0, v.y0, v.z0] = a;
      const b = point(v.x1, v.y1, v.z1);
      [v.x1, v.y1, v.z1] = b;
      continue;
    }
    [v.x, v.y, v.z] = point(v.x, v.y, v.z);
    if (v.kind === "box") {
      v.ax = [...qRotate(rel, v.ax[0], v.ax[1], v.ax[2], P1)];
      v.ay = [...qRotate(rel, v.ay[0], v.ay[1], v.ay[2], P1)];
      v.az = [...qRotate(rel, v.az[0], v.az[1], v.az[2], P1)];
    }
  }
}

/**
 * Where the ray `o + t·d` first enters `v`, or -1 for a miss. `t` is in the ray's own
 * parameter (the caller hands in near→far, so t runs 0..1 across the frustum) and a ray that
 * STARTS inside the volume reports 0 — the camera sitting in a body still counts as a hit.
 *
 * `pad` grows the volume by a fixed world distance, which is how the caller turns "the mouse
 * is within a couple of pixels" into slack the ray can use.
 */
export function rayVolume(
  v: PickVolume,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  pad: number,
): number {
  if (v.kind === "sphere") return raySphere(ox - v.x, oy - v.y, oz - v.z, dx, dy, dz, v.r + pad);
  if (v.kind === "box") return rayBox(v, ox, oy, oz, dx, dy, dz, pad);
  return rayCapsule(v, ox, oy, oz, dx, dy, dz, pad);
}

/** Ray vs a sphere at the origin, with the ray already translated into its frame. */
function raySphere(mx: number, my: number, mz: number, dx: number, dy: number, dz: number, r: number): number {
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-12) return -1;
  const b = 2 * (mx * dx + my * dy + mz * dz);
  const c = mx * mx + my * my + mz * mz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  const t0 = (-b - sq) / (2 * a);
  if (t0 >= 0) return t0;
  const t1 = (-b + sq) / (2 * a);
  return t1 >= 0 ? 0 : -1; // origin inside the sphere
}

/** Ray vs an oriented box: rotate the ray into the box's own frame, then a slab test. */
function rayBox(
  v: Extract<PickVolume, { kind: "box" }>,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  pad: number,
): number {
  const rx = ox - v.x, ry = oy - v.y, rz = oz - v.z;
  const h = [v.hx + pad, v.hy + pad, v.hz + pad];
  const axes = [v.ax, v.ay, v.az];
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let i = 0; i < 3; i++) {
    const a = axes[i];
    const o = rx * a[0] + ry * a[1] + rz * a[2];
    const d = dx * a[0] + dy * a[1] + dz * a[2];
    if (Math.abs(d) < 1e-9) {
      if (o < -h[i] || o > h[i]) return -1; // parallel and outside this slab
      continue;
    }
    let t0 = (-h[i] - o) / d;
    let t1 = (h[i] - o) / d;
    if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
    if (t0 > tMin) tMin = t0;
    if (t1 < tMax) tMax = t1;
    if (tMin > tMax) return -1;
  }
  if (tMax < 0) return -1;
  return tMin >= 0 ? tMin : 0; // origin inside the box
}

/** Ray vs a sphere-swept segment. Infinite-cylinder solve, clamped to the segment, with the
 *  two end caps tested separately so a hit on a rounded end is not missed. */
function rayCapsule(
  v: Extract<PickVolume, { kind: "capsule" }>,
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  pad: number,
): number {
  const r = v.r + pad;
  const ax = v.x1 - v.x0, ay = v.y1 - v.y0, az = v.z1 - v.z0;
  const aa = ax * ax + ay * ay + az * az;
  const capA = raySphere(ox - v.x0, oy - v.y0, oz - v.z0, dx, dy, dz, r);
  const capB = raySphere(ox - v.x1, oy - v.y1, oz - v.z1, dx, dy, dz, r);
  let best = capA >= 0 && capB >= 0 ? Math.min(capA, capB) : Math.max(capA, capB);
  if (aa < 1e-9) return best; // degenerate segment: it IS a sphere
  const mx = ox - v.x0, my = oy - v.y0, mz = oz - v.z0;
  const md = mx * ax + my * ay + mz * az;
  const dd = dx * ax + dy * ay + dz * az;
  const A = (dx * dx + dy * dy + dz * dz) - (dd * dd) / aa;
  const B = 2 * ((mx * dx + my * dy + mz * dz) - (md * dd) / aa);
  const C = (mx * mx + my * my + mz * mz) - (md * md) / aa - r * r;
  if (Math.abs(A) > 1e-12) {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
        if (t < 0) continue;
        const s = (md + t * dd) / aa; // where along the segment the hit lands
        if (s < 0 || s > 1) continue;
        if (best < 0 || t < best) best = t;
        break;
      }
    }
  } else if (C <= 0 && best < 0) {
    best = 0; // ray runs down the axis from inside
  }
  return best;
}

/**
 * Which of several bodies under ONE cursor the pick answers: the LOWEST tier, and the nearest
 * along the ray within a tier. Three questions, each outranking the ones after it:
 *
 *  1. may the click be aimed at it at all (`refused`: the armed order's own test);
 *  2. a unit before a building, whose footprint slab reaches out past its walls;
 *  3. an ENEMY before ours and our allies', where the caller asks for it (`passedOver`: not an
 *     enemy). In a melee the bodies overlap, and a right-click on the heap means the attack and
 *     never a walk after whichever friend happens to be drawn in front.
 */
export function pickTier(refused: boolean, building: boolean, passedOver: boolean): number {
  return (refused ? 4 : 0) + (building ? 2 : 0) + (passedOver ? 1 : 0);
}
