// WebGL 1, as the renderer asks for it, drawn by a WebGL 2 context — for a GPU whose WebGL 1
// lacks float textures while its WebGL 2 has them built in.
//
// Found on the first Android phone the app ran on (motorola edge 50 neo, Mali-G615 MC2, Android
// System WebView 158): its WebGL 1 lists OES_texture_float_linear but NOT OES_texture_float, so
// render/webglSupport.ts turned the game away, while its WebGL 2 — where float textures are core
// (RGBA32F) — is complete. mdx-m3-viewer is WebGL 1 throughout (viewer/gl/gl.js asks for
// `getContext('webgl')`), and a GLSL ES 1.00 shader compiles unchanged in WebGL 2, so rather than
// porting the viewer this hands it a WebGL 2 context that answers like the WebGL 1 one it wants:
//
//  - the WebGL 1 EXTENSIONS it asks for are answered, because their features are core in WebGL 2
//    and WebGL 2's `getExtension` returns null for them: ANGLE_instanced_arrays and
//    OES_vertex_array_object as objects whose methods are the core calls, OES_texture_float and
//    OES_element_index_uint as empty objects (they add no names, only permission);
//  - a FLOAT texture is given a SIZED internal format, which WebGL 2 requires and WebGL 1 has no
//    names for (unsized RGBA + FLOAT is INVALID_OPERATION there, checked on the phone). ALPHA and
//    LUMINANCE_ALPHA have no float format in WebGL 2 at all, and texture swizzles do not exist
//    in WebGL, so the viewer's two terrain height maps (w3x/map.js: an ALPHA and a LUMINANCE_ALPHA
//    float texture) are widened to RGBA as WebGL 1 SAMPLES them — (0, 0, 0, a) and (l, l, l, a)
//    — so every shader reads exactly what it read before.
//
// It is installed ONLY when WebGL 1 cannot run the game and WebGL 2 can (`webglSupport.ts`): every
// machine that already works keeps its real WebGL 1 context.

const CORE_EXTENSIONS = [
  "ANGLE_instanced_arrays",
  "OES_vertex_array_object",
  "OES_texture_float",
  "OES_element_index_uint",
] as const;

/** Make `gl` answer the renderer's WebGL 1 calls. Idempotent: getContext hands back the same
 *  object every time, and it is patched once. */
function adapt(gl: WebGL2RenderingContext): WebGL2RenderingContext {
  const marked = gl as WebGL2RenderingContext & { __ow3Webgl1?: true };
  if (marked.__ow3Webgl1) return gl;
  marked.__ow3Webgl1 = true;

  // NEAREST is what the viewer's data textures use; this only matters to a float texture a
  // caller samples with LINEAR, which WebGL 1 would also need its own extension for.
  gl.getExtension("OES_texture_float_linear");

  const instanced = {
    VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE: gl.VERTEX_ATTRIB_ARRAY_DIVISOR,
    drawArraysInstancedANGLE: gl.drawArraysInstanced.bind(gl),
    drawElementsInstancedANGLE: gl.drawElementsInstanced.bind(gl),
    vertexAttribDivisorANGLE: gl.vertexAttribDivisor.bind(gl),
  };
  const vao = {
    VERTEX_ARRAY_BINDING_OES: gl.VERTEX_ARRAY_BINDING,
    createVertexArrayOES: gl.createVertexArray.bind(gl),
    deleteVertexArrayOES: gl.deleteVertexArray.bind(gl),
    isVertexArrayOES: gl.isVertexArray.bind(gl),
    bindVertexArrayOES: gl.bindVertexArray.bind(gl),
  };
  const shims: Record<string, object> = {
    ANGLE_instanced_arrays: instanced,
    OES_vertex_array_object: vao,
    OES_texture_float: {},
    OES_element_index_uint: {},
  };
  const getExtension = gl.getExtension.bind(gl);
  (gl as { getExtension: (name: string) => unknown }).getExtension = (name: string) => shims[name] ?? getExtension(name);
  const getSupported = gl.getSupportedExtensions.bind(gl);
  gl.getSupportedExtensions = () => [...new Set([...(getSupported() ?? []), ...CORE_EXTENSIONS])];

  // texImage2D(target, level, internalformat, width, height, border, format, type, pixels) — the
  // nine-argument form is the only one the renderer uploads FLOAT data with.
  const texImage2D = gl.texImage2D.bind(gl) as (...a: unknown[]) => void;
  (gl as { texImage2D: (...a: unknown[]) => void }).texImage2D = (...a: unknown[]) => {
    if (a.length >= 9 && a[7] === gl.FLOAT) {
      const [target, level, , width, height, border, format, , pixels] = a as [number, number, number, number, number, number, number, number, ArrayBufferView | null];
      if (format === gl.RGBA) return texImage2D(target, level, gl.RGBA32F, width, height, border, gl.RGBA, gl.FLOAT, pixels);
      if (format === gl.RGB) return texImage2D(target, level, gl.RGB32F, width, height, border, gl.RGB, gl.FLOAT, pixels);
      if (format === gl.ALPHA || format === gl.LUMINANCE || format === gl.LUMINANCE_ALPHA) {
        return texImage2D(target, level, gl.RGBA32F, width, height, border, gl.RGBA, gl.FLOAT, widen(format, pixels, width * height));
      }
    }
    return texImage2D(...a);
  };
  const texSubImage2D = gl.texSubImage2D.bind(gl) as (...a: unknown[]) => void;
  (gl as { texSubImage2D: (...a: unknown[]) => void }).texSubImage2D = (...a: unknown[]) => {
    if (a.length >= 9 && a[7] === gl.FLOAT) {
      const format = a[6] as number;
      if (format === gl.ALPHA || format === gl.LUMINANCE || format === gl.LUMINANCE_ALPHA) {
        const [target, level, x, y, width, height, , , pixels] = a as [number, number, number, number, number, number, number, number, ArrayBufferView | null];
        return texSubImage2D(target, level, x, y, width, height, gl.RGBA, gl.FLOAT, widen(format, pixels, width * height));
      }
    }
    return texSubImage2D(...a);
  };
  return gl;
}

/** One- and two-channel float texels as RGBA, the way WebGL 1 samples them. */
function widen(format: number, pixels: ArrayBufferView | null, texels: number): Float32Array | null {
  if (!pixels) return null;
  const src = pixels instanceof Float32Array ? pixels : new Float32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength >> 2);
  const out = new Float32Array(texels * 4);
  const ALPHA = 0x1906, LUMINANCE = 0x1909;
  for (let i = 0; i < texels; i++) {
    const o = i * 4;
    if (format === ALPHA) {
      out[o + 3] = src[i];
    } else if (format === LUMINANCE) {
      out[o] = out[o + 1] = out[o + 2] = src[i];
      out[o + 3] = 1;
    } else {
      out[o] = out[o + 1] = out[o + 2] = src[i * 2];
      out[o + 3] = src[i * 2 + 1];
    }
  }
  return out;
}

let installed = false;

/** Is WebGL 2, as adapted, enough for the renderer? (Float textures and vertex texture fetch are
 *  core; instancing is core.) Asked of a throwaway canvas. */
export function webgl2CanRun(): boolean {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return false;
    const ok = (gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number) >= 1;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/** From now on, `getContext("webgl")` (and `"experimental-webgl"`) on any canvas answers with an
 *  adapted WebGL 2 context. The attributes (`alpha`, `antialias`…) are the same dictionary in both. */
export function installWebgl1OnWebgl2(): void {
  if (installed) return;
  installed = true;
  const getContext = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, id: string, opts?: unknown) => RenderingContext | null;
  (HTMLCanvasElement.prototype as { getContext: unknown }).getContext = function (this: HTMLCanvasElement, id: string, opts?: unknown) {
    if (id === "webgl" || id === "experimental-webgl") {
      const gl = getContext.call(this, "webgl2", opts) as WebGL2RenderingContext | null;
      return gl ? adapt(gl) : null;
    }
    return getContext.call(this, id, opts);
  };
  console.info("[OpenWar3] WebGL 1 lacks float textures here; drawing with WebGL 2 in its place");
}

/** Whether the adapter is in use (for the GPU report). */
export const usingWebgl2Compat = (): boolean => installed;
