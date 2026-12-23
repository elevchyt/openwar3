import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { videoBridge } from "./videoQuality";

// Options → Video → Model Detail: OUR OWN levels of detail, because the game has none to give.
//
// WC3's rungs chose between authored models of different complexity, and an SD MDX carries one
// mesh — nothing in the install ships a low-detail twin (the `lod` field on a geoset is a
// Reforged addition, absent from every 800-version file). So the levels are MADE, once per model
// as it loads, out of the mesh itself: meshoptimizer's simplifier (MIT, Arseny Kapoulkine) collapses
// edges under a hard ERROR bound and hands back a shorter INDEX list into the same vertices. That
// last part is what keeps it cheap and safe here — the vertex buffer is never touched, so the
// skinning, the UVs, the team-colour layer and the shared-skeleton path are exactly the authored
// ones at every level; only which triangles are drawn changes (the viewer patch's
// setupgeosets.js appends the lists, geoset.js draws one, batchgroup.js picks which).
//
// FOUR THINGS the error bound cannot see. The first two were found on a custom campaign's Khadgar
// (Warcraft: the Beginning) whose cape went hollow and whose feet came and went as he walked:
//   - The simplifier measures its error in the BIND POSE, but a unit is drawn ANIMATED. An edge
//     whose two ends hang off different bones is short in the bind pose and anything at all once
//     the bones move apart, so collapsing it is a tear the bound never priced. So every vertex
//     whose triangles reach a different BINDING (matrix group, or an HD model's bones and weights)
//     is LOCKED (`bindingSeams`): what may still collapse lies inside one rigid piece, which moves
//     as one, so the bind-pose error is the error in every pose.
//   - The tolerance is a share of the model's SIZE, and a hero's team glow plane is several times
//     its body (311 units under Khadgar, against a 209-unit body; the stock heroes 1.5–2.2×), so
//     every hero was simplified two levels coarser than its rung meant. The viewer patch now
//     measures the size without the Unselectable geosets those planes are, and caps it by the
//     Stand clip's own extent: a building's construction scaffolding and Birth/Death-only meshes
//     widen the box as well (the Orc Watch Tower's 741 units against a 375-unit Stand), and at
//     that size the far level collapsed the tower's legs (the orc prologue).
// The other two on Founders of the North, whose haystacks tore open as the camera moved (a level
// changes at the focus, so a small pan is enough), measured by drawing every stock model at each
// level from the game's own angle and counting the pixels that went missing:
//   - The TEXTURE slides. A collapse that keeps the shape moves the picture on it, and where the
//     picture is CUT OUT by its alpha that is a hole: `Hay1` kept its outline and lost 36 % of
//     what it draws, the Archery Range's fence 91 %. So such a geoset hands over its texture
//     coordinates, and a slide is priced as the distance it covers on the model (`texelDensity`).
//     Not on an opaque geoset, where a slide only smears and pricing it leaves nothing to save
//     (96 % of all triangles kept at the far level, against 71 %).
//   - A THIN piece may collapse onto its own axis and stay inside the bound: the city buildings
//     lost their timbers. So a level must keep `MIN_SURFACE` of the geoset's area.
// Together: 53 stock models of 1,142 with a visible gap at the far level became 4, all of them
// rubble, for 88 % of the triangles kept instead of 71 %.
//
// WHAT IT IS WORTH — measured, and modest. Warcraft III's models are already low-poly (a Footman
// is 372 triangles, a summer tree 53, a Town Hall 3,220 over 36 geosets), so an error bound that
// does not visibly change a silhouette takes 10–40 % of the triangles away, and almost never a
// whole geoset — i.e. it saves VERTEX work on the GPU and no draw calls. docs/video-options.md
// "Model Detail" has the numbers; it is a rung for a weak GPU's vertex stage, not for the CPU.
//
// Every number below is OURS.

/**
 * The two levels: how far the simplifier may aim (a fraction of the geoset's indices) and how far
 * it may NOT stray, as a fraction of the whole MODEL's bind-pose diagonal — measured against the
 * model rather than the geoset, so a sword hilt is held to the Footman's tolerance and not to its
 * own (and `Prune` may drop a detail smaller than that tolerance outright).
 *
 *   level 1: 0.75 % — a Footman's ~200-unit diagonal moves no vertex more than ~1.5 units, which
 *            at the top half of the screen is well under a pixel. Drawn past the focus on Medium.
 *   level 2: 2 %    — visible up close as flattened curves, not at the back of the screen. Low.
 */
const LEVELS = [
  { ratio: 0.5, error: 0.0075 },
  { ratio: 0.25, error: 0.02 },
] as const;

/** A geoset under this many triangles is drawn as authored at every level: there is nothing in
 *  it to take, and the list would cost an upload for nothing. */
const MIN_TRIANGLES = 24;

/** A level that saves less than this share of its geoset's triangles is not worth a list. */
const MIN_SAVING = 0.05;

/** A level that draws less than this share of its geoset's SURFACE has collapsed something the
 *  error bound let through, and the level before it is drawn instead. */
const MIN_SURFACE = 0.9;

let installing: Promise<void> | null = null;

/**
 * Teach the world viewer to make detail levels — awaited by the match before its viewer loads a
 * model, so no model of the match is made without them. Idempotent; the simplifier is
 * WebAssembly, instantiated on the first call. Where it cannot run, models load without levels
 * and are drawn as authored on every rung.
 */
export function installModelLod(): Promise<void> {
  installing ??= MeshoptSimplifier.supported
    ? MeshoptSimplifier.ready.then(
        () => void (videoBridge().lodBuild = buildLevels),
        () => undefined,
      )
    : Promise.resolve();
  return installing;
}

/** setupgeosets.js's hook: one geoset's levels, or null to draw it as authored throughout.
 *  `faces` are triangle indices, `positions` xyz, `size` the model's bind-pose diagonal (its
 *  body's — the glow planes left out), `groups`/`skin` each vertex's binding, `uvs` its texture
 *  coordinates where the texture has cut-outs (undefined on an opaque geoset). */
function buildLevels(
  faces: Uint16Array,
  positions: Float32Array,
  size: number,
  groups?: Uint8Array,
  skin?: Uint8Array,
  uvs?: Float32Array,
): Uint16Array[] | null {
  const tris = Math.floor(faces.length / 3);
  if (tris < MIN_TRIANGLES || !(size > 0) || faces.length % 3 || positions.length % 3) return null;
  // The hook runs INSIDE the viewer's model load: a throw here is a model that fails to load at
  // all (three human buildings did, before the clamp below), so a level that cannot be made is a
  // model drawn as authored instead — never a missing one.
  try {
    const locks = bindingSeams(faces, positions.length / 3, groups, skin);
    const density = uvs && uvs.length * 3 === positions.length * 2 ? texelDensity(faces, positions, uvs) : 0;
    const attrs = density > 0 ? uvs! : new Float32Array(0);
    const weights = density > 0 ? [density, density] : [];
    const out: Uint16Array[] = [];
    let useful = false;
    let prev: Uint32Array = new Uint32Array(faces);
    const whole = surface(faces, positions);
    for (const { ratio, error } of LEVELS) {
      // Each level is simplified FROM the one before, so level 2 can never keep a triangle level
      // 1 dropped — a farther unit is never drawn with MORE of its shape than a nearer one. Its
      // target is clamped to what level 1 left: `Prune` can take a level below the next one's
      // aim, and the simplifier asserts on a target longer than its input.
      const target = Math.min(prev.length, Math.floor(tris * ratio) * 3);
      const flags: ("ErrorAbsolute" | "Prune")[] = ["ErrorAbsolute", "Prune"];
      const [lod] = MeshoptSimplifier.simplifyWithAttributes(
        prev, positions, 3, attrs, weights.length, weights, locks, target, error * size, flags,
      );
      // A thin piece collapsed onto its own axis draws nothing: keep the level before instead.
      if (surface(lod, positions) >= whole * MIN_SURFACE) prev = lod;
      if (prev.length <= faces.length * (1 - MIN_SAVING)) useful = true;
      out.push(Uint16Array.from(prev));
    }
    return useful ? out : null;
  } catch (e) {
    console.warn("[modelLod] drawn as authored:", e);
    return null;
  }
}

/** Twice the area of the triangles `faces` draws. */
function surface(faces: ArrayLike<number>, positions: Float32Array): number {
  let sum = 0;
  for (let t = 0; t + 2 < faces.length; t += 3) {
    const a = faces[t] * 3, b = faces[t + 1] * 3, c = faces[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    sum += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return sum;
}

/**
 * How many world units one unit of texture coordinate covers on this geoset: the square root of
 * its surface over its area in the texture. As the weight of the UV attributes it turns "the
 * texture slid by so much" into the distance it slid ON THE MODEL, so the level's one tolerance
 * holds the picture as it holds the shape. 0 for a geoset with no texture area to speak of.
 */
function texelDensity(faces: Uint16Array, positions: Float32Array, uvs: Float32Array): number {
  let world = 0, texture = 0;
  for (let t = 0; t + 2 < faces.length; t += 3) {
    const a = faces[t], b = faces[t + 1], c = faces[t + 2];
    const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
    const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
    world += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    texture += Math.abs(
      (uvs[b * 2] - uvs[a * 2]) * (uvs[c * 2 + 1] - uvs[a * 2 + 1]) - (uvs[b * 2 + 1] - uvs[a * 2 + 1]) * (uvs[c * 2] - uvs[a * 2]),
    );
  }
  return texture > 1e-9 ? Math.sqrt(world / texture) : 0;
}

/**
 * The vertices the simplifier may not move: every one with a triangle that also touches a vertex
 * of another BINDING — an SD vertex's matrix group (`groups`, one byte a vertex) or an HD vertex's
 * four bones and weights (`skin`, eight bytes). Null when the whole geoset is one binding (a
 * rigid piece, nothing to tear) or the binding is unknown.
 */
function bindingSeams(faces: Uint16Array, count: number, groups?: Uint8Array, skin?: Uint8Array): Uint8Array | null {
  const width = groups && groups.length === count ? 1 : skin && skin.length === count * 8 ? 8 : 0;
  if (!width) return null;
  const bind = width === 1 ? groups! : skin!;
  const same = (a: number, b: number): boolean => {
    for (let k = 0; k < width; k++) if (bind[a * width + k] !== bind[b * width + k]) return false;
    return true;
  };
  const locks = new Uint8Array(count);
  let any = false;
  for (let t = 0; t + 2 < faces.length; t += 3) {
    const a = faces[t], b = faces[t + 1], c = faces[t + 2];
    if (!same(a, b) || !same(b, c)) {
      locks[a] = locks[b] = locks[c] = 1;
      any = true;
    }
  }
  return any ? locks : null;
}
