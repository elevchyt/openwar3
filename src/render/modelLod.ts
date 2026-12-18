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
// TWO THINGS the error bound cannot see, both found on a custom campaign's Khadgar (Warcraft: the
// Beginning) whose cape went hollow and whose feet came and went as he walked:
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
 *  body's — the glow planes left out), `groups`/`skin` each vertex's binding. */
function buildLevels(
  faces: Uint16Array,
  positions: Float32Array,
  size: number,
  groups?: Uint8Array,
  skin?: Uint8Array,
): Uint16Array[] | null {
  const tris = Math.floor(faces.length / 3);
  if (tris < MIN_TRIANGLES || !(size > 0) || faces.length % 3 || positions.length % 3) return null;
  // The hook runs INSIDE the viewer's model load: a throw here is a model that fails to load at
  // all (three human buildings did, before the clamp below), so a level that cannot be made is a
  // model drawn as authored instead — never a missing one.
  try {
    const locks = bindingSeams(faces, positions.length / 3, groups, skin);
    const none = new Float32Array(0);
    const out: Uint16Array[] = [];
    let useful = false;
    let prev: Uint32Array = new Uint32Array(faces);
    for (const { ratio, error } of LEVELS) {
      // Each level is simplified FROM the one before, so level 2 can never keep a triangle level
      // 1 dropped — a farther unit is never drawn with MORE of its shape than a nearer one. Its
      // target is clamped to what level 1 left: `Prune` can take a level below the next one's
      // aim, and the simplifier asserts on a target longer than its input.
      const target = Math.min(prev.length, Math.floor(tris * ratio) * 3);
      const flags: ("ErrorAbsolute" | "Prune")[] = ["ErrorAbsolute", "Prune"];
      const [lod] = locks
        ? MeshoptSimplifier.simplifyWithAttributes(prev, positions, 3, none, 0, [], locks, target, error * size, flags)
        : MeshoptSimplifier.simplify(prev, positions, 3, target, error * size, flags);
      if (lod.length <= faces.length * (1 - MIN_SAVING)) useful = true;
      out.push(Uint16Array.from(lod));
      prev = lod;
    }
    return useful ? out : null;
  } catch (e) {
    console.warn("[modelLod] drawn as authored:", e);
    return null;
  }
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
