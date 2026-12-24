// A WebGL state cache: the match's context answers a call that would set state to what it
// already is by doing nothing.
//
// Measured on a 4-player melee start (Twisted Meadows, ~240 draws a frame): ~7,900 GL calls a
// frame, and of those 98% of uniform1f, ~100% of uniform1i/uniform2f/texParameteri, 93% of
// enable, 96% of depthMask and 86% of uniform4fv set what was already set — the viewer re-binds
// every material in full for every batch. It was written for the Android app: in a WebView every
// call is serialised into the command buffer and decoded again on the GPU thread, which was 57%
// busy at 36 fps and would have been the wall at 60. A desktop gains far less (about 1 fps in 76, in a 300-body fight
// on a GTX 1650), but the calls are as redundant there and the picture is the same, so every
// platform has it.
//
// Only calls whose effect is fully known are filtered, and every one is still made when its
// value differs:
//   uniforms ............ per WebGLUniformLocation (a location belongs to one program); a link
//                         or delete of any program forgets them all — rare, and always safe
//   activeTexture, bindTexture (per unit and target), texParameteri (per texture object)
//   enable/disable, depthMask, blendFunc (blendFuncSeparate forgets it)
// Buffers, vertex attributes, programs and framebuffers pass straight through.

type Gl = WebGLRenderingContext & Record<string, unknown>;

/** Never the same twice, across contexts and re-installs: a location remembers which one its
 *  value was written under. */
let generation = 0;

/** Install the cache on `gl`. Idempotent. Must run AFTER anything else that replaces the
 *  context's methods (render/webgl2Compat.ts), so it filters the calls as the page makes them. */
export function installGlStateCache(gl: WebGLRenderingContext): void {
  const g = gl as Gl;
  if (g.__ow3StateCache) return;
  g.__ow3StateCache = true;
  // The context's own methods, kept so a profiling build can take the cache off again for an
  // A/B measurement (`ow3GlCache(false)`): the methods it replaced put back.
  const installed: Array<[string, unknown]> = [];
  const own = (name: string): void => void installed.push([name, g[name]]);
  (globalThis as { ow3GlCache?: (on: boolean) => void }).ow3GlCache = (on: boolean): void => {
    if (on) return installGlStateCache(gl);
    for (const [name, prev] of installed) g[name] = prev;
    g.__ow3StateCache = false;
  };

  // --- uniforms -------------------------------------------------------------------------------
  // The last value is kept ON the location object (a page-side wrapper we may add properties
  // to): a property read is far cheaper than a Map lookup, and nothing is allocated per call.
  // `gen` is bumped by a link or delete (below), which forgets them all at once.
  type Loc = WebGLUniformLocation & { _g?: number; _a?: number; _b?: number; _c?: number; _d?: number; _v?: Float32Array | Int32Array };
  let gen = ++generation;
  const s1 = (name: string): void => {
    const real = (g[name] as (l: unknown, a: number) => void).bind(gl);
    own(name);
    g[name] = (loc: Loc | null, a: number): void => {
      if (loc) {
        if (loc._g === gen && loc._a === a) return;
        loc._g = gen;
        loc._a = a;
      }
      real(loc, a);
    };
  };
  const s2 = (name: string): void => {
    const real = (g[name] as (l: unknown, a: number, b: number) => void).bind(gl);
    own(name);
    g[name] = (loc: Loc | null, a: number, b: number): void => {
      if (loc) {
        if (loc._g === gen && loc._a === a && loc._b === b) return;
        loc._g = gen;
        loc._a = a;
        loc._b = b;
      }
      real(loc, a, b);
    };
  };
  const s3 = (name: string): void => {
    const real = (g[name] as (l: unknown, a: number, b: number, c: number) => void).bind(gl);
    own(name);
    g[name] = (loc: Loc | null, a: number, b: number, c: number): void => {
      if (loc) {
        if (loc._g === gen && loc._a === a && loc._b === b && loc._c === c) return;
        loc._g = gen;
        loc._a = a;
        loc._b = b;
        loc._c = c;
      }
      real(loc, a, b, c);
    };
  };
  const s4 = (name: string): void => {
    const real = (g[name] as (l: unknown, a: number, b: number, c: number, d: number) => void).bind(gl);
    own(name);
    g[name] = (loc: Loc | null, a: number, b: number, c: number, d: number): void => {
      if (loc) {
        if (loc._g === gen && loc._a === a && loc._b === b && loc._c === c && loc._d === d) return;
        loc._g = gen;
        loc._a = a;
        loc._b = b;
        loc._c = c;
        loc._d = d;
      }
      real(loc, a, b, c, d);
    };
  };
  s1("uniform1f");
  s1("uniform1i");
  s2("uniform2f");
  s2("uniform2i");
  s3("uniform3f");
  s3("uniform3i");
  s4("uniform4f");
  s4("uniform4i");
  // Vectors and matrices: the last array, copied, compared element by element.
  const vec = (name: string, ints: boolean, matrix: boolean): void => {
    const real = (g[name] as (...a: unknown[]) => void).bind(gl);
    own(name);
    const check = (loc: Loc, v: ArrayLike<number>): boolean => {
      const prev = loc._v;
      if (loc._g === gen && prev && prev.length === v.length) {
        let i = 0;
        while (i < v.length && prev[i] === v[i]) i++;
        if (i === v.length) return true;
        prev.set(v);
        return false;
      }
      loc._g = gen;
      loc._v = ints ? Int32Array.from(v) : Float32Array.from(v);
      return false;
    };
    g[name] = matrix
      ? (loc: Loc | null, transpose: boolean, v: ArrayLike<number>, ...rest: unknown[]): void => {
          if (loc && !transpose && rest.length === 0) {
            if (check(loc, v)) return;
          } else if (loc) loc._g = 0;
          real(loc, transpose, v, ...rest);
        }
      : (loc: Loc | null, v: ArrayLike<number>, ...rest: unknown[]): void => {
          // A sub-range (WebGL 2's srcOffset/srcLength) passes through and forgets the location.
          if (loc && rest.length === 0) {
            if (check(loc, v)) return;
          } else if (loc) loc._g = 0;
          real(loc, v, ...rest);
        };
  };
  for (const name of ["uniform1fv", "uniform2fv", "uniform3fv", "uniform4fv"]) vec(name, false, false);
  for (const name of ["uniform1iv", "uniform2iv", "uniform3iv", "uniform4iv"]) vec(name, true, false);
  for (const name of ["uniformMatrix2fv", "uniformMatrix3fv", "uniformMatrix4fv"]) vec(name, false, true);
  // A (re)link resets a program's uniforms to zero, and a deleted program's locations die with
  // it: forget everything (a link is a load-time event, never a per-frame one).
  for (const name of ["linkProgram", "deleteProgram"]) {
    const real = (g[name] as (...a: unknown[]) => void).bind(gl);
    own(name);
    g[name] = (...a: unknown[]): void => {
      gen = ++generation;
      real(...a);
    };
  }

  // --- textures -------------------------------------------------------------------------------
  let unit = gl.getParameter(gl.ACTIVE_TEXTURE) as number; // the viewer has loaded textures by now
  const bound = new Map<number, WebGLTexture | null>(); // (unit << 16 | target) → texture
  const params = new WeakMap<WebGLTexture, Map<number, number>>();
  const key = (target: number): number => ((unit - gl.TEXTURE0) << 16) | (target & 0xffff);
  const realActive = gl.activeTexture.bind(gl);
  own("activeTexture");
  g.activeTexture = (u: number): void => {
    if (u === unit) return;
    unit = u;
    realActive(u);
  };
  const realBind = gl.bindTexture.bind(gl);
  own("bindTexture");
  g.bindTexture = (target: number, t: WebGLTexture | null): void => {
    const k = key(target);
    if (bound.has(k) && bound.get(k) === t) return;
    bound.set(k, t);
    realBind(target, t);
  };
  const realDelete = gl.deleteTexture.bind(gl);
  own("deleteTexture");
  g.deleteTexture = (t: WebGLTexture | null): void => {
    // GL unbinds a deleted texture from every unit it was bound to.
    if (t) for (const [k, v] of bound) if (v === t) bound.delete(k);
    realDelete(t);
  };
  const realParam = gl.texParameteri.bind(gl);
  own("texParameteri");
  g.texParameteri = (target: number, pname: number, value: number): void => {
    const t = bound.get(key(target));
    if (t) {
      let m = params.get(t);
      if (!m) params.set(t, (m = new Map()));
      if (m.get(pname) === value) return;
      m.set(pname, value);
    }
    realParam(target, pname, value);
  };

  // --- capabilities and blend/depth state -----------------------------------------------------
  const caps = new Map<number, boolean>();
  const realEnable = gl.enable.bind(gl);
  const realDisable = gl.disable.bind(gl);
  own("enable");
  g.enable = (cap: number): void => {
    if (caps.get(cap) === true) return;
    caps.set(cap, true);
    realEnable(cap);
  };
  own("disable");
  g.disable = (cap: number): void => {
    if (caps.get(cap) === false) return;
    caps.set(cap, false);
    realDisable(cap);
  };
  let depthMask: boolean | undefined;
  const realDepthMask = gl.depthMask.bind(gl);
  own("depthMask");
  g.depthMask = (flag: boolean): void => {
    if (flag === depthMask) return;
    depthMask = flag;
    realDepthMask(flag);
  };
  let blendS = -1, blendD = -1;
  const realBlend = gl.blendFunc.bind(gl);
  own("blendFunc");
  g.blendFunc = (s: number, d: number): void => {
    if (s === blendS && d === blendD) return;
    blendS = s;
    blendD = d;
    realBlend(s, d);
  };
  const realBlendSep = gl.blendFuncSeparate.bind(gl);
  own("blendFuncSeparate");
  g.blendFuncSeparate = (...a: [number, number, number, number]): void => {
    blendS = blendD = -1;
    realBlendSep(...a);
  };

  // --- vertex attributes ------------------------------------------------------------------------
  // The viewer switches every attribute array off and on again at each program change and sets
  // every pointer for every batch: ~650 calls a frame in a Mini RPG fight, most of them setting
  // what is set. Which arrays are on and what each pointer reads belong to the VERTEX ARRAY
  // OBJECT bound (the default one included), so they are kept per VAO; the ARRAY_BUFFER binding a
  // pointer captures is global. A VAO made before the cache was installed starts out unknown.
  interface Ptr { buf: WebGLBuffer | null; size: number; type: number; norm: boolean; stride: number; offset: number }
  interface VaoState { on: Int8Array; ptr: Array<Ptr | undefined> } // on: 1 on, 0 off, -1 unknown
  const fresh = (known: boolean): VaoState => ({ on: new Int8Array(32).fill(known ? 0 : -1), ptr: [] });
  const vaos = new WeakMap<object, VaoState>();
  const unknownVao = new WeakMap<object, VaoState>(); // a VAO made before the cache: learnt as used
  let cur = fresh(false); // the default VAO, as it was before the cache
  const defaultVao = cur;
  let arrayBuffer: WebGLBuffer | null | undefined = undefined; // undefined: not known yet
  const realBindBuffer = gl.bindBuffer.bind(gl);
  own("bindBuffer");
  g.bindBuffer = (target: number, b: WebGLBuffer | null): void => {
    if (target === gl.ARRAY_BUFFER) arrayBuffer = b;
    realBindBuffer(target, b);
  };
  const realDeleteBuffer = gl.deleteBuffer.bind(gl);
  own("deleteBuffer");
  g.deleteBuffer = (b: WebGLBuffer | null): void => {
    if (b && arrayBuffer === b) arrayBuffer = null; // GL unbinds it
    realDeleteBuffer(b);
  };
  const realEnableAttrib = gl.enableVertexAttribArray.bind(gl);
  own("enableVertexAttribArray");
  g.enableVertexAttribArray = (i: number): void => {
    if (i < 32 && cur.on[i] === 1) return;
    if (i < 32) cur.on[i] = 1;
    realEnableAttrib(i);
  };
  const realDisableAttrib = gl.disableVertexAttribArray.bind(gl);
  own("disableVertexAttribArray");
  g.disableVertexAttribArray = (i: number): void => {
    if (i < 32 && cur.on[i] === 0) return;
    if (i < 32) cur.on[i] = 0;
    realDisableAttrib(i);
  };
  const realPointer = gl.vertexAttribPointer.bind(gl);
  own("vertexAttribPointer");
  g.vertexAttribPointer = (i: number, size: number, type: number, norm: boolean, stride: number, offset: number): void => {
    const p = cur.ptr[i];
    if (p && arrayBuffer !== undefined && p.buf === arrayBuffer && p.size === size && p.type === type && p.norm === norm && p.stride === stride && p.offset === offset) return;
    if (arrayBuffer !== undefined) cur.ptr[i] = { buf: arrayBuffer, size, type, norm, stride, offset };
    realPointer(i, size, type, norm, stride, offset);
  };
  const stateOf = (v: object | null): VaoState => {
    if (!v) return defaultVao;
    let st = vaos.get(v) ?? unknownVao.get(v);
    if (!st) unknownVao.set(v, (st = fresh(false)));
    return st;
  };
  // WebGL 2's own VAO calls (render/scene.ts), and the extension's (the viewer's terrain): the
  // extension object is the same one every getExtension hands out — webgl2Compat's shim included,
  // whose methods are bound to the context's ORIGINAL ones, so they are replaced here too.
  const gl2 = gl as unknown as Partial<WebGL2RenderingContext> & Record<string, unknown>;
  if (typeof gl2.bindVertexArray === "function") {
    const realBindVao = gl2.bindVertexArray.bind(gl);
    const realCreateVao = gl2.createVertexArray!.bind(gl);
    own("bindVertexArray");
    own("createVertexArray");
    gl2.bindVertexArray = (v: WebGLVertexArrayObject | null): void => {
      cur = stateOf(v);
      realBindVao(v);
    };
    gl2.createVertexArray = ((): WebGLVertexArrayObject | null => {
      const v = realCreateVao();
      if (v) vaos.set(v, fresh(true));
      return v;
    }) as WebGL2RenderingContext["createVertexArray"];
  }
  const ext = gl.getExtension("OES_vertex_array_object") as (OES_vertex_array_object & Record<string, unknown>) | null;
  if (ext) {
    const realBindVaoOes = ext.bindVertexArrayOES.bind(ext);
    const realCreateVaoOes = ext.createVertexArrayOES.bind(ext);
    ext.bindVertexArrayOES = (v: WebGLVertexArrayObjectOES | null): void => {
      cur = stateOf(v);
      realBindVaoOes(v);
    };
    ext.createVertexArrayOES = (): WebGLVertexArrayObjectOES => {
      const v = realCreateVaoOes();
      if (v) vaos.set(v, fresh(true));
      return v;
    };
  }
}
