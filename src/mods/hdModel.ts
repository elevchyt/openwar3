// A model made for Reforged's HD graphics, turned into one the classic game has.
//
// Such a model is a later file (versions 1000 to 1800; 1.30.4 writes 800) with three things in it no
// classic model has, and each has a classic way to say it:
//
//   • SKINNING BY WEIGHT. Up to four bones a vertex, each with a share out of 255. A classic vertex
//     names a GROUP of bones and moves by their plain average, but a group may name a bone twice: a
//     vertex three parts arm and one part shoulder is the group arm, arm, arm, shoulder.
//   • SIX TEXTURES A LAYER: diffuse, normal, ORM (occlusion, roughness, metalness and, in its alpha,
//     where the team's colour goes), emissive, team colour, environment. A classic skin is one picture
//     whose alpha is where the team's colour shows THROUGH. That picture is made of the first and the
//     third (`skinTexture`, hdSkin.ts); the emissive is a layer added on top; the others have no
//     classic counterpart.
//   • SEVERAL DETAIL LEVELS in one file. The first is kept; ours are made as a model loads.
//
// Turned, it is lit, tinted, faded, fogged and drawn in crowds like every other body. The layouts were
// read off the files themselves: every chunk of the 1,397 models of Vision Mod is consumed to its end
// (tools/tests/mod-hd-model-test.cjs has one of each in small). What moved after version 1200: a SKIN's
// bones and weights are two bytes each, from 1400, a light is longer and a camera's size has a flag in it.

/** What the converter asks about a model's textures. */
export interface HdLook {
  /** A texture as the player's files have it, or null when nobody has one by that name. */
  find(path: string): string | null;
  /** The pixels that matter of a layer's textures, or null when they cannot be read. */
  skin(diffuse: string, orm: string | null, emissive: string | null): HdSkin | null;
}

export interface HdSkin {
  /** How much of the picture is there at (u, v), 0 to 1. */
  alpha(u: number, v: number): number;
  /** How much of the team's colour, 0 to 1. */
  team(u: number, v: number): number;
  /** How brightly it glows, 0 to 1. */
  glow(u: number, v: number): number;
}

/** The name the skin of a diffuse and an ORM is asked for by. */
export const SKIN_FOLDER = "_hdskin\\";

const F32 = 4;
const tagAt = (b: Uint8Array, at: number): string => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/** A file being written: little-endian, grown as it goes. */
class Writer {
  bytes = new Uint8Array(1 << 16);
  view = new DataView(this.bytes.buffer);
  at = 0;
  room(n: number): number {
    if (this.at + n > this.bytes.length) {
      const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n));
      grown.set(this.bytes);
      this.bytes = grown;
      this.view = new DataView(grown.buffer);
    }
    const at = this.at;
    this.at += n;
    return at;
  }
  u32(v: number): void { const at = this.room(4); this.view.setUint32(at, v, true); }
  i32(v: number): void { const at = this.room(4); this.view.setInt32(at, v, true); }
  f32(v: number): void { const at = this.room(4); this.view.setFloat32(at, v, true); }
  raw(b: Uint8Array): void { const at = this.room(b.length); this.bytes.set(b, at); }
  tag(t: string): void { this.raw(Uint8Array.from(t, (c) => c.charCodeAt(0))); }
  text(s: string, n: number): void { const at = this.room(n); for (let i = 0; i < Math.min(s.length, n - 1); i++) this.bytes[at + i] = s.charCodeAt(i) & 255; }
  /** A block that begins with its own size, that size counted in (`inclusive`) or not. */
  sized(inclusive: boolean, body: () => void): void {
    const at = this.room(4);
    body();
    this.view.setUint32(at, this.at - at - (inclusive ? 0 : 4), true);
  }
  chunk(tag: string, body: () => void): void { this.tag(tag); this.sized(false, body); }
}

/** The pictures a texture's number stands for when it is a tree's (the viewer's replaceableids.js). */
const TREES: Record<number, string> = {
  31: "LordaeronTree\\LordaeronSummerTree", 32: "AshenvaleTree\\AshenTree", 33: "BarrensTree\\BarrensTree", 34: "NorthrendTree\\NorthTree",
  35: "Mushroom\\MushroomTree", 36: "RuinsTree\\RuinsTree", 37: "OutlandMushroomTree\\MushroomTree",
};

interface Layer { hd: boolean; filter: number; flags: number; texAnim: number; coord: number; alpha: number; slots: Map<number, number>; tracks: Uint8Array[] }
interface Material { priority: number; flags: number; layers: Layer[] }
interface Texture { replaceable: number; path: string; wrap: number }
interface Mesh {
  material: number; group: number; flags: number; extents: Uint8Array;
  positions: Uint8Array; normals: Uint8Array; faces: Uint16Array; uvs: Uint8Array[];
  /** Weighted skinning, four bones then four weights a vertex; null for a mesh with classic groups. */
  skin: Uint16Array | null;
  /** …which are carried over as they are: GNDX, MTGC and MATS. */
  groups: Uint8Array | null;
}

const VECTOR: Record<string, number> = { KMTF: 1, KMTA: 1, KMTE: 1, KFC3: 3, KFCA: 1, KFTC: 1 };

class Reader {
  readonly view: DataView;
  constructor(readonly b: Uint8Array) { this.view = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  u32(at: number): number { return this.view.getUint32(at, true); }
  i32(at: number): number { return this.view.getInt32(at, true); }
  f32(at: number): number { return this.view.getFloat32(at, true); }
  text(at: number, n: number): string {
    let s = "";
    for (let i = at; i < at + n && this.b[i]; i++) s += String.fromCharCode(this.b[i]);
    return s;
  }
  /** A track's length in bytes: its tag, how many keys, how they are joined, whose clock, the keys. */
  track(at: number): number {
    const width = VECTOR[tagAt(this.b, at)];
    if (!width) throw new Error(`no such track: ${tagAt(this.b, at)}`);
    return 16 + this.u32(at + 4) * (4 + F32 * width * (this.u32(at + 8) > 1 ? 3 : 1));
  }
}

function readMaterials(r: Reader, at: number, size: number, version: number): Material[] {
  const out: Material[] = [];
  const end = at + size;
  while (at < end) {
    const next = at + r.u32(at);
    const material: Material = { priority: r.i32(at + 4), flags: r.u32(at + 8), layers: [] };
    let q = at + 12;
    let shader = "";
    if (version > 800 && version < 1100) { shader = r.text(q, 80); q += 80; }
    q += 4; // LAYS
    const layers: Layer[] = [];
    const count = r.u32(q);
    q += 4;
    for (let i = 0; i < count; i++) {
      const stop = q + r.u32(q);
      const layer: Layer = { hd: false, filter: r.u32(q + 4), flags: r.u32(q + 8), texAnim: r.i32(q + 16), coord: r.u32(q + 20), alpha: r.f32(q + 24), slots: new Map([[0, r.i32(q + 12)]]), tracks: [] };
      let p = q + 28;
      const track = (own: boolean): void => {
        const n = r.track(p);
        const tag = tagAt(r.b, p);
        // The layer's own transparency and its flip-book of textures; the rest animates what is not drawn.
        if (own && (tag === "KMTA" || tag === "KMTF")) layer.tracks.push(r.b.subarray(p, p + n));
        p += n;
      };
      if (version > 800) p += 24; // emissive gain, fresnel colour, opacity and team colour
      if (version >= 1100) {
        layer.hd = r.u32(p) === 1;
        const textures = r.u32(p + 4);
        p += 8;
        for (let k = 0; k < textures; k++) {
          const slot = r.u32(p + 4);
          layer.slots.set(slot, r.i32(p));
          p += 8;
          while (p + 4 <= stop && tagAt(r.b, p) === "KMTF") track(slot === 0);
        }
      }
      while (p < stop) track(true);
      layers.push(layer);
      q = stop;
    }
    if (shader === "Shader_HD_DefaultUnit" && layers.length) {
      // Versions 900 and 1000 spell the six out as six layers.
      const [first] = layers;
      first.hd = true;
      first.slots = new Map(layers.map((l, i) => [i, l.slots.get(0) ?? -1]));
      layers.length = 1;
    }
    material.layers = layers;
    out.push(material);
    at = next;
  }
  return out;
}

const GEOSET_ITEM: Record<string, number> = { VRTX: 12, NRMS: 12, PTYP: 4, PCNT: 4, PVTX: 2, GNDX: 1, MTGC: 4, MATS: 4 };

function readMeshes(r: Reader, at: number, size: number, version: number): (Mesh | null)[] {
  const out: (Mesh | null)[] = [];
  const end = at + size;
  while (at < end) {
    const next = at + r.u32(at);
    const parts = new Map<string, Uint8Array>();
    let q = at + 4;
    let groupsAt = 0;
    for (let t = tagAt(r.b, q); GEOSET_ITEM[t]; t = tagAt(r.b, q)) {
      if (t === "GNDX") groupsAt = q;
      const n = r.u32(q + 4) * GEOSET_ITEM[t];
      parts.set(t, r.b.subarray(q + 8, q + 8 + n));
      q += 8 + n;
    }
    const groupsEnd = q;
    const material = r.u32(q), group = r.u32(q + 4), flags = r.u32(q + 8);
    q += 12;
    let lod = 0;
    if (version > 800) { lod = r.i32(q); q += 84; } // …and the level's name
    const extents = r.b.subarray(q, q + 32 + 28 * r.u32(q + 28));
    q += extents.length;
    let skin: Uint16Array | null = null;
    const uvs: Uint8Array[] = [];
    while (q < next) {
      const t = tagAt(r.b, q), n = r.u32(q + 4);
      q += 8;
      if (t === "TANG") q += n * 16;
      else if (t === "SKIN") {
        const wide = version >= 1400;
        skin = new Uint16Array(n);
        for (let i = 0; i < n; i++) skin[i] = wide ? r.view.getUint16(q + i * 2, true) : r.b[q + i];
        q += n * (wide ? 2 : 1);
      } else if (t === "UVBS") { uvs.push(r.b.subarray(q, q + n * 8)); q += n * 8; }
      else if (t !== "UVAS") throw new Error(`no such part of a mesh: ${t}`);
    }
    const index = parts.get("PVTX")!;
    const faces = new Uint16Array(index.length >> 1);
    for (let i = 0; i < faces.length; i++) faces[i] = index[i * 2] | (index[i * 2 + 1] << 8);
    const plain = !skin || !skin.length;
    // A level of detail below the first, and the few meshes that are not triangles, are left out.
    out.push(lod > 0 || (parts.get("PTYP")!.length !== 4 || parts.get("PTYP")![0] !== 4) && !plain ? null : {
      material, group, flags, extents, faces, uvs,
      positions: parts.get("VRTX")!, normals: parts.get("NRMS")!,
      skin: plain ? null : skin, groups: plain ? r.b.slice(groupsAt, groupsEnd) : null,
    });
    at = next;
  }
  return out;
}

/** Is this a model only Reforged can draw as it is: a later file than our reader knows, or HD skins? */
export function isHdModel(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || tagAt(bytes, 0) !== "MDLX") return false;
  const r = new Reader(bytes);
  const version = tagAt(bytes, 4) === "VERS" ? r.u32(12) : 800;
  if (version > 1200) return true;
  if (version <= 800) return false;
  try {
    for (let at = 4; at + 8 <= bytes.length; at += 8 + r.u32(at + 4)) {
      if (tagAt(bytes, at) === "MTLS") return readMaterials(r, at + 8, r.u32(at + 4), version).some((m) => m.layers.some((l) => l.hd));
    }
  } catch { /* a broken file: the model reader's to refuse, as it always has */ }
  return false;
}

/** How finely weights are kept: a vertex's shares in quarters, which is four bones a group. */
const SHARES = 4;

/** Each vertex's group: the bones its weights come to, in `SHARES` parts, as one number to a group. */
function groupVertices(skin: Uint16Array): { of: Uint32Array; groups: number[][] } {
  const count = skin.length / 8;
  const of = new Uint32Array(count);
  const groups: number[][] = [];
  const known = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const bones: number[] = [], weights: number[] = [];
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      const w = skin[i * 8 + 4 + j];
      if (!w) continue;
      bones.push(skin[i * 8 + j]);
      weights.push(w);
      sum += w;
    }
    const group: number[] = [];
    if (!bones.length) group.push(skin[i * 8]);
    else {
      // Whole shares first, then the largest remainders.
      const want = weights.map((w) => (w / sum) * SHARES);
      const have = want.map(Math.floor);
      for (let left = SHARES - have.reduce((a, b) => a + b, 0); left > 0; left--) {
        let best = 0;
        for (let j = 1; j < want.length; j++) if (want[j] - have[j] > want[best] - have[best]) best = j;
        have[best]++;
      }
      have.forEach((n, j) => { for (let k = 0; k < n; k++) group.push(bones[j]); });
      group.sort((a, b) => a - b);
      if (group[0] === group[SHARES - 1]) group.length = 1;
    }
    const key = group.join();
    let id = known.get(key);
    if (id === undefined) {
      id = groups.length;
      known.set(key, id);
      groups.push(group);
    }
    of[i] = id;
  }
  return { of, groups };
}

/** A vertex names its group in one byte. */
const MAX_GROUPS = 256;

/** Where on a triangle the textures are looked at: its corners, its middle and half way to each corner. */
const LOOKS = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]];
/** Below this much of the picture there is a hole in it (an SD layer cuts at three quarters, sd.frag). */
const HOLE = 0.5;
const TEAM = 0.1;
const GLOW = 0.12;

/** A mesh as it is written: some of a mesh's triangles, under one material. */
interface Piece { mesh: Mesh; from: number; material: number; faces: Uint16Array }

/** Whether a camera's own tracks carry it anywhere: it is aimed by what they say, and left as it is. */
function flown(r: Reader, at: number, end: number): boolean {
  while (at < end) {
    const size = r.b[at + 1] === 0x43 && r.b[at + 2] === 0x52 ? 4 : 12; // KCRL turns, KCTR and KTTR move
    const keys = r.u32(at + 4), row = 4 + size * (r.u32(at + 8) > 1 ? 3 : 1);
    if (size === 12) for (let k = 0; k < keys; k++) for (let i = 0; i < 3; i++) if (Math.abs(r.f32(at + 20 + k * row + i * 4)) > 1) return true;
    at += 16 + keys * row;
  }
  return false;
}

/** How far down the frame Reforged's portraits stand, against the classic ones: the top of the head
 *  is typically at 0.35 of the way from the middle up, a classic one's at 0.6 (ours, read off the
 *  portraits of Vision Mod beside 1.30.4's). */
const PORTRAIT_DROP = 0.25;

/**
 * A camera (its position at `at`) that looks where a classic one does. An HD model's target is only a
 * DIRECTION, ten units from the eye whatever the size of the body, while a classic one's is the face,
 * and it stands its bust lower in the frame (`PORTRAIT_DROP`), which takes the real distance to undo.
 */
function aimCamera(v: DataView, at: number, bodies: Uint8Array[]): void {
  const get = (o: number): number => v.getFloat32(at + o, true);
  const eye = [get(0), get(4), get(8)], toward = [get(24) - eye[0], get(28) - eye[1], get(32) - eye[2]];
  const long = Math.hypot(...toward), flat = Math.hypot(toward[0], toward[1]);
  if (!long || !flat) return;
  const [x, y, z] = toward.map((d) => d / long);
  const depths: number[] = [];
  for (const p of bodies) {
    const points = new DataView(p.buffer, p.byteOffset, p.byteLength);
    for (let i = 0; i + 12 <= p.byteLength; i += 12) {
      const deep = (points.getFloat32(i, true) - eye[0]) * x + (points.getFloat32(i + 4, true) - eye[1]) * y + (points.getFloat32(i + 8, true) - eye[2]) * z;
      if (deep > 5) depths.push(deep);
    }
  }
  if (!depths.length) return;
  const far = depths.sort((a, b) => a - b)[depths.length >> 1];
  const down = PORTRAIT_DROP * Math.tan(get(12) / 2) * far, side = long / flat;
  const drop = [x * z * side * down, y * z * side * down, -down / side]; // straight down the picture
  for (let i = 0; i < 3; i++) {
    v.setFloat32(at + i * 4, eye[i] + drop[i], true);
    v.setFloat32(at + 24 + i * 4, eye[i] + drop[i] + [x, y, z][i] * far, true);
  }
}

/**
 * The model as a version 800 file, or null when it cannot be: not a model, or one whose skins the
 * player has not got. (A mod may bring a model and leave its textures to the Reforged it was made for.)
 */
export function classicModel(bytes: Uint8Array, look: HdLook): Uint8Array | null {
  const r = new Reader(bytes);
  if (tagAt(bytes, 0) !== "MDLX") return null;
  const chunks = new Map<string, [number, number]>();
  for (let at = 4; at + 8 <= bytes.length; at += 8 + r.u32(at + 4)) chunks.set(tagAt(bytes, at), [at + 8, r.u32(at + 4)]);
  // A sun and no body: the day of an HD tileset, five times as bright as a classic one's.
  if (chunks.has("LITE") && !chunks.has("GEOS")) return null;
  const version = r.u32(chunks.get("VERS")![0]);
  const textures: Texture[] = [];
  const [texAt, texSize] = chunks.get("TEXS") ?? [0, 0];
  for (let at = texAt; at < texAt + texSize; at += 268) textures.push({ replaceable: r.u32(at), path: r.text(at + 4, 260), wrap: r.u32(at + 264) });
  const materials = chunks.has("MTLS") ? readMaterials(r, ...chunks.get("MTLS")!, version) : [];
  const meshes = chunks.has("GEOS") ? readMeshes(r, ...chunks.get("GEOS")!, version) : [];

  // --- the textures, under names the player's files answer to
  const outTextures: Texture[] = [];
  const texture = (t: Texture): number => {
    const had = outTextures.findIndex((o) => o.replaceable === t.replaceable && o.path === t.path && o.wrap === t.wrap);
    return had >= 0 ? had : outTextures.push(t) - 1;
  };
  const found = (t: Texture | undefined): Texture | null => {
    if (!t) return null;
    if (t.replaceable || !t.path) return t;
    const path = look.find(t.path);
    return path === null ? null : { ...t, path };
  };

  // --- the materials: each becomes up to two, for the triangles with holes in them and for the rest
  interface OutLayer { filter: number; flags: number; texture: number; texAnim: number; coord: number; alpha: number; tracks: Uint8Array[] }
  const outMaterials: { priority: number; flags: number; layers: OutLayer[] }[] = [];
  const pieces: Piece[] = [];
  const classic = new Map<number, number>();
  /** A number a file gives a texture, as ours. */
  const renumber = (index: number): number => {
    const t = textures[index];
    return t ? texture(found(t) ?? t) : index;
  };
  /** A material drawn as it is written, or null when a texture of it is not there. */
  const classicMaterial = (index: number): number | null => {
    const had = classic.get(index);
    if (had !== undefined) return had;
    const layers: OutLayer[] = [];
    for (const l of materials[index].layers) {
      const t = found(textures[l.slots.get(0) ?? -1]);
      if (!t) return null;
      const tracks = l.tracks.map((k) => {
        if (tagAt(k, 0) !== "KMTF") return k;
        const own = k.slice(); // a flip-book, whose values are textures by number
        const v = new DataView(own.buffer);
        const step = v.getUint32(8, true) > 1 ? 16 : 8;
        for (let at = 20; at < own.length; at += step) v.setInt32(at, renumber(v.getInt32(at, true)), true);
        return own;
      });
      layers.push({ filter: l.filter, flags: l.flags, texture: texture(t), texAnim: l.texAnim, coord: l.coord, alpha: l.alpha, tracks });
    }
    const id = outMaterials.push({ priority: materials[index].priority, flags: materials[index].flags, layers }) - 1;
    classic.set(index, id);
    return id;
  };
  for (const [from, mesh] of meshes.entries()) {
    if (!mesh) continue;
    const material = materials[mesh.material];
    const base = material?.layers[0];
    if (!base) return null;
    if (!base.hd) {
      const id = classicMaterial(mesh.material);
      if (id === null) return null;
      pieces.push({ mesh, from, material: id, faces: mesh.faces });
      continue;
    }
    const diffuse = found(textures[base.slots.get(0) ?? -1]);
    // A tree's leaves are whichever the map says, and an HD tree wants HD ones.
    const leaves = diffuse && TREES[diffuse.replaceable] ? look.find(`ReplaceableTextures\\${TREES[diffuse.replaceable]}_diffuse`) : "";
    if (!diffuse || leaves === null) {
      // Reforged keeps the flesh of its corpses in textures of their own; without one the body still lies there.
      if (/_corpse_/i.test(textures[base.slots.get(0) ?? -1]?.path ?? "")) continue;
      return null;
    }
    const orm = found(textures[base.slots.get(2) ?? -1]);
    const emissive = found(textures[base.slots.get(3) ?? -1]);
    const picture = leaves || diffuse.path;
    const skin = picture ? look.skin(picture, leaves ? null : orm?.path || null, emissive?.path || null) : null;
    const uv = mesh.uvs[base.coord] ?? mesh.uvs[0];
    const layer = (t: Texture, filter: number, flags = base.flags): OutLayer => ({ filter, flags, texture: texture(t), texAnim: base.texAnim, coord: 0, alpha: base.alpha, tracks: base.tracks.filter((k) => tagAt(k, 0) === "KMTA") });
    const cut: number[] = [], whole: number[] = [];
    let team = false, glows = false;
    if (skin && uv) {
      const at = new DataView(uv.buffer, uv.byteOffset, uv.byteLength);
      for (let f = 0; f + 2 < mesh.faces.length; f += 3) {
        const [a, b, c] = [mesh.faces[f] * 8, mesh.faces[f + 1] * 8, mesh.faces[f + 2] * 8];
        let hole = false;
        for (const [x, y, z] of LOOKS) {
          const u = at.getFloat32(a, true) * x + at.getFloat32(b, true) * y + at.getFloat32(c, true) * z;
          const v = at.getFloat32(a + 4, true) * x + at.getFloat32(b + 4, true) * y + at.getFloat32(c + 4, true) * z;
          hole ||= base.filter === 1 && skin.alpha(u, v) < HOLE;
          team ||= skin.team(u, v) > TEAM;
          glows ||= skin.glow(u, v) > GLOW;
        }
        (hole ? cut : whole).push(mesh.faces[f], mesh.faces[f + 1], mesh.faces[f + 2]);
      }
    } else whole.push(...mesh.faces);
    const add = (faces: number[], layers: OutLayer[]): void => {
      if (!faces.length) return;
      if (glows && emissive) layers.push(layer(emissive, 3, base.flags | 1));
      const id = outMaterials.push({ priority: material.priority, flags: material.flags, layers }) - 1;
      pieces.push({ mesh: { ...mesh, uvs: uv ? [uv] : [] }, from, material: id, faces: Uint16Array.from(faces) });
    };
    if (base.filter > 1) add([...whole, ...cut], [layer(diffuse, base.filter)]);
    else {
      add(whole, team && orm
        ? [layer({ replaceable: 1, path: "", wrap: 0 }, 0), layer({ ...diffuse, path: `${SKIN_FOLDER}${diffuse.path}|${orm.path}` }, 2)]
        : [layer(diffuse, 0)]);
      add(cut, [layer(diffuse, 1)]);
    }
  }

  // --- the meshes, each with its triangles' vertices and no more groups than a byte can name
  const from: number[] = [];
  const geosets = new Writer();
  for (const piece of pieces) {
    const { mesh } = piece;
    const write = (vertices: Uint32Array | null, faces: Uint16Array, groups: () => void): void => {
      from.push(piece.from);
      const n = vertices ? vertices.length : mesh.positions.length / 12;
      const pick = (src: Uint8Array, stride: number): void => {
        if (!vertices) return geosets.raw(src);
        const at = geosets.room(n * stride);
        for (let i = 0; i < n; i++) geosets.bytes.set(src.subarray(vertices[i] * stride, (vertices[i] + 1) * stride), at + i * stride);
      };
      geosets.sized(true, () => {
        geosets.tag("VRTX"); geosets.u32(n); pick(mesh.positions, 12);
        geosets.tag("NRMS"); geosets.u32(n); pick(mesh.normals, 12);
        geosets.tag("PTYP"); geosets.u32(1); geosets.u32(4);
        geosets.tag("PCNT"); geosets.u32(1); geosets.u32(faces.length);
        geosets.tag("PVTX"); geosets.u32(faces.length);
        const at = geosets.room(faces.length * 2);
        for (let i = 0; i < faces.length; i++) geosets.view.setUint16(at + i * 2, faces[i], true);
        groups();
        geosets.u32(piece.material); geosets.u32(mesh.group); geosets.u32(mesh.flags);
        geosets.raw(mesh.extents);
        geosets.tag("UVAS"); geosets.u32(mesh.uvs.length);
        for (const uv of mesh.uvs) { geosets.tag("UVBS"); geosets.u32(n); pick(uv, 8); }
      });
    };
    if (!mesh.skin) {
      write(null, piece.faces, () => geosets.raw(mesh.groups!));
      continue;
    }
    const { of, groups } = groupVertices(mesh.skin);
    let start = 0;
    while (start < piece.faces.length) {
      const place = new Map<number, number>();
      const local = new Map<number, number>();
      const faces: number[] = [];
      let at = start;
      for (; at < piece.faces.length; at += 3) {
        const face = piece.faces.subarray(at, at + 3);
        const fresh = new Set<number>();
        for (const v of face) if (!local.has(of[v])) fresh.add(of[v]);
        if (local.size + fresh.size > MAX_GROUPS) break;
        for (const g of fresh) local.set(g, local.size);
        for (const v of face) {
          let p = place.get(v);
          if (p === undefined) place.set(v, (p = place.size));
          faces.push(p);
        }
      }
      start = at;
      const vertices = Uint32Array.from(place.keys());
      const used = [...local.keys()].map((g) => groups[g]);
      write(vertices, Uint16Array.from(faces), () => {
        geosets.tag("GNDX"); geosets.u32(vertices.length); geosets.raw(Uint8Array.from(vertices, (v) => local.get(of[v])!));
        geosets.tag("MTGC"); geosets.u32(used.length); for (const g of used) geosets.u32(g.length);
        const all = used.flat();
        geosets.tag("MATS"); geosets.u32(all.length); for (const b of all) geosets.u32(b);
      });
    }
  }

  // --- its particles and ribbons, which name a texture and a material by number
  const effects = new Writer();
  for (const tag of ["PRE2", "RIBB"]) {
    const c = chunks.get(tag);
    if (!c) continue;
    const body = bytes.slice(c[0], c[0] + c[1]);
    const v = new DataView(body.buffer);
    for (let at = 0; at < body.length; at += v.getUint32(at, true)) {
      const own = at + 4 + v.getUint32(at + 4, true); // past the node: its name, its place, its tracks
      if (tag === "PRE2") v.setInt32(own + 155, renumber(v.getInt32(own + 155, true)), true);
      else {
        const id = classicMaterial(v.getInt32(own + 44, true));
        if (id === null) return null;
        v.setInt32(own + 44, id, true);
      }
    }
    effects.chunk(tag, () => effects.raw(body));
  }

  // --- the file: ours for what changed, the rest as it is
  const out = new Writer();
  out.tag("MDLX");
  out.chunk("VERS", () => out.u32(800));
  const copy = (tag: string): void => {
    const c = chunks.get(tag);
    if (c) out.chunk(tag, () => out.raw(bytes.subarray(c[0], c[0] + c[1])));
  };
  copy("MODL"); copy("SEQS"); copy("GLBS");
  if (outMaterials.length) out.chunk("MTLS", () => {
    for (const m of outMaterials) out.sized(true, () => {
      out.i32(m.priority); out.u32(m.flags);
      out.tag("LAYS"); out.u32(m.layers.length);
      for (const l of m.layers) out.sized(true, () => {
        out.u32(l.filter); out.u32(l.flags); out.i32(l.texture); out.i32(l.texAnim); out.u32(l.coord); out.f32(l.alpha);
        for (const t of l.tracks) out.raw(t);
      });
    });
  });
  if (outTextures.length) out.chunk("TEXS", () => {
    for (const t of outTextures) { out.u32(t.replaceable); out.text(t.path, 260); out.u32(t.wrap); }
  });
  copy("TXAN");
  if (from.length) out.chunk("GEOS", () => out.raw(geosets.bytes.subarray(0, geosets.at)));
  // A mesh that became several is animated by several, and a bone names the first.
  const firstAnim = new Map<number, number>();
  const anims = chunks.get("GEOA");
  if (anims) out.chunk("GEOA", () => {
    let n = 0;
    for (let at = anims[0], i = 0; at < anims[0] + anims[1]; at += r.u32(at), i++) {
      const mesh = r.i32(at + 24);
      for (const [to, was] of from.entries()) {
        if (was !== mesh) continue;
        if (!firstAnim.has(i)) firstAnim.set(i, n);
        const p = out.room(r.u32(at));
        out.bytes.set(bytes.subarray(at, at + r.u32(at)), p);
        out.view.setInt32(p + 24, to, true);
        n++;
      }
    }
  });
  const bones = chunks.get("BONE");
  if (bones) out.chunk("BONE", () => {
    for (let at = bones[0]; at < bones[0] + bones[1]; ) {
      const n = r.u32(at) + 8;
      const p = out.room(n);
      out.bytes.set(bytes.subarray(at, at + n), p);
      out.view.setInt32(p + n - 8, from.indexOf(r.i32(at + n - 8)), true);
      out.view.setInt32(p + n - 4, firstAnim.get(r.i32(at + n - 4)) ?? -1, true);
      at += n;
    }
  });
  const lights = chunks.get("LITE");
  if (lights) out.chunk("LITE", () => {
    for (let at = lights[0]; at < lights[0] + lights[1]; at += r.u32(at)) {
      const stop = at + r.u32(at);
      const fields = at + 4 + r.u32(at + 4) + 44;
      let tracks = fields; // seven more numbers before a light's tracks, in the latest version
      while (tracks < stop && !/^KL[AB]/.test(tagAt(bytes, tracks))) tracks += 4;
      out.sized(true, () => { out.raw(bytes.subarray(at + 4, fields)); out.raw(bytes.subarray(tracks, stop)); });
    }
  });
  for (const tag of ["HELP", "ATCH", "PIVT", "PREM"]) copy(tag);
  out.raw(effects.bytes.subarray(0, effects.at));
  const cameras = chunks.get("CAMS");
  if (cameras) out.chunk("CAMS", () => {
    for (let at = cameras[0]; at < cameras[0] + cameras[1]; ) {
      const n = r.u32(at) & 0xffffff; // …whose cameras say something else in their size's top byte
      out.u32(n);
      const to = out.at;
      out.raw(bytes.subarray(at + 4, at + n));
      if (!flown(r, at + 120, at + n)) aimCamera(out.view, to + 80, meshes.flatMap((m) => m?.skin ? [m.positions] : []));
      at += n;
    }
  });
  copy("EVTS"); copy("CLID");
  return out.bytes.slice(0, out.at);
}
