// THE PAGE A RULES THREAD DOES NOT HAVE (docs/rules-thread.md).
//
// The match scene (render/mapViewer.ts) is the rules AND the picture, and it is run whole on the
// rules thread, headless, so that there is one engine and not two. What it does to the document
// there is nobody to see: this module, imported before anything else in the worker, answers every
// such touch with an element that takes anything and shows nothing. A canvas is a real one
// (OffscreenCanvas) for its 2D text measuring, and its WebGL context is `nullGl`, which draws
// nothing and holds no memory on the card.

/** An element that is every element: any member may be read, called or set, and nothing happens.
 *  The members code LOOPS on or branches on answer as an empty, detached element's do. */
function nothing(over: Record<PropertyKey, unknown> = {}): unknown {
  const own: Record<PropertyKey, unknown> = {
    firstChild: null, lastChild: null, firstElementChild: null, lastElementChild: null, nextSibling: null, previousSibling: null,
    parentElement: null, parentNode: null, nextElementSibling: null, previousElementSibling: null, activeElement: null, fullscreenElement: null, onload: null,
    children: [], childNodes: [], childElementCount: 0, options: [], files: [],
    textContent: "", innerText: "", innerHTML: "", value: "", id: "", className: "", tagName: "DIV", nodeName: "DIV", title: "", src: "", cssText: "",
    hidden: false, isConnected: false, checked: false, disabled: false, scrollTop: 0, scrollLeft: 0, scrollHeight: 0, scrollWidth: 0,
    clientWidth: 0, clientHeight: 0, offsetWidth: 0, offsetHeight: 0, offsetTop: 0, offsetLeft: 0, naturalWidth: 0, naturalHeight: 0, width: 0, height: 0,
    selectionStart: 0, selectionEnd: 0, length: 0, then: undefined, toJSON: undefined,
    querySelector: () => null, closest: () => null, getElementById: () => null, elementFromPoint: () => null, getAttribute: () => null,
    querySelectorAll: () => [], getElementsByTagName: () => [], getElementsByClassName: () => [], elementsFromPoint: () => [], getClientRects: () => [],
    contains: () => false, matches: () => false, hasAttribute: () => false, hasFocus: () => true,
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    appendChild: (c: unknown) => c, insertBefore: (c: unknown) => c, removeChild: (c: unknown) => c, replaceChild: (c: unknown) => c,
    toString: () => "",
    ...over,
  };
  const self: unknown = new Proxy(function () {} as unknown as Record<PropertyKey, unknown>, {
    get(_t, key) {
      if (key in own) return own[key];
      if (key === Symbol.toPrimitive) return (hint: string) => (hint === "number" ? 0 : "");
      if (key === Symbol.iterator) return function* () {};
      if (typeof key === "symbol") return undefined;
      // Made once per member, so `el.style` is one object and what is written to it can be read.
      return (own[key] = key === "style" || key === "dataset" ? styleBag() : key === "classList" ? classes() : nothing());
    },
    set(_t, key, value) {
      own[key] = value;
      return true;
    },
    has: () => true,
    deleteProperty(_t, key) {
      delete own[key];
      return true;
    },
    apply: () => nothing(),
    construct: () => nothing() as object,
  });
  return self;
}

/** `el.style` / `el.dataset`: a bag of strings. */
function styleBag(): unknown {
  const bag: Record<string, unknown> = {
    setProperty: (k: string, v: string) => void (bag[k] = v),
    removeProperty: (k: string) => void delete bag[k],
    getPropertyValue: (k: string) => bag[k] ?? "",
  };
  return bag;
}

function classes(): unknown {
  const set = new Set<string>();
  return {
    add: (...c: string[]) => c.forEach((x) => set.add(x)),
    remove: (...c: string[]) => c.forEach((x) => set.delete(x)),
    contains: (c: string) => set.has(c),
    toggle: (c: string, on = !set.has(c)) => (on ? set.add(c) : set.delete(c), on),
  };
}

/** WebGL that draws nothing. The numbers are what the viewer sizes its buffers and programs by;
 *  everything else is accepted. Constants are answered with a number of their own each, so two
 *  that are compared never read alike. */
function nullGl(canvas: unknown): unknown {
  const consts = new Map<PropertyKey, number>();
  const made = new Map<PropertyKey, unknown>();
  const answers: Record<string, unknown> = {
    canvas,
    drawingBufferWidth: 4, drawingBufferHeight: 4,
    getExtension: (name: string) => (/s3tc|texture_float|instanced_arrays|vertex_array|element_index|float_blend/i.test(name) ? ext : null),
    getParameter: (p: number) => (p === answers.VERSION ? "WebGL 1.0 (rules thread)" : p === answers.SHADING_LANGUAGE_VERSION ? "" : 4096),
    getContextAttributes: () => ({ alpha: false, antialias: false }),
    getShaderParameter: () => true, getProgramParameter: (_p: unknown, what: number) => (what === answers.LINK_STATUS ? true : 0),
    getShaderInfoLog: () => "", getProgramInfoLog: () => "", getError: () => 0, isContextLost: () => false,
    checkFramebufferStatus: () => answers.FRAMEBUFFER_COMPLETE,
    getAttribLocation: () => -1, getActiveAttrib: () => null, getActiveUniform: () => null, getSupportedExtensions: () => [],
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    NO_ERROR: 0, TEXTURE0: 33984, FRAMEBUFFER_COMPLETE: 36053, LINK_STATUS: 35714, VERSION: 7938, SHADING_LANGUAGE_VERSION: 35724,
    UNSIGNED_BYTE: 5121, UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125, FLOAT: 5126,
  };
  const get = (table: Record<string, unknown> | null) => (_t: unknown, key: PropertyKey): unknown => {
    if (table && key in table) return table[key as string];
    if (typeof key !== "string") return undefined;
    if (/^[A-Z][A-Z0-9_]*$/.test(key)) {
      if (!consts.has(key)) consts.set(key, 60000 + consts.size);
      return consts.get(key);
    }
    let fn = made.get(key);
    if (!fn) made.set(key, (fn = /^(create|getUniformLocation)/.test(key) ? () => ({}) : () => undefined));
    return fn;
  };
  // The context keeps what is written over it (the state cache wraps its calls), as a real one does.
  const ext = new Proxy({}, { get: get(null), has: () => true });
  return new Proxy(answers, { get: get(answers), has: () => true, set: (t: Record<string, unknown>, k, v) => ((t[k as string] = v), true) });
}

function canvas(w = 4, h = 4): unknown {
  const c = new OffscreenCanvas(w, h);
  const el = nothing() as Record<PropertyKey, unknown>;
  let gl: unknown = null;
  return new Proxy(c, {
    get(t, key) {
      if (key === "getContext") return (kind: string, attrs?: unknown) => (/webgl/.test(kind) ? (gl ??= nullGl(t)) : t.getContext(kind as "2d", attrs as CanvasRenderingContext2DSettings));
      if (key === "toDataURL") return () => "data:,";
      if (key === "toBlob") return (fn: (b: Blob | null) => void) => fn(null);
      if (key === OFFSCREEN) return t;
      if (key in t) {
        const v = (t as unknown as Record<PropertyKey, unknown>)[key];
        return typeof v === "function" ? v.bind(t) : v;
      }
      return el[key];
    },
    set(t, key, v) {
      if (key === "width" || key === "height") t[key] = Math.max(1, Number(v) || 1);
      else el[key] = v;
      return true;
    },
  });
}
/** The real canvas behind a stand-in one: what a 2D context's `drawImage` needs. */
const OFFSCREEN = Symbol("offscreen");

/** The canvas the scene is given: the only one of ours that is asked for by type. */
export const worldCanvas = (): HTMLCanvasElement => canvas(1280, 720) as HTMLCanvasElement;

/** How often the thread looks whether a step is due, in ms: a step is due every 50. */
const FRAME_MS = 5;

/** Lay the missing page over the worker's global scope. `storage` is the page's localStorage as it
 *  stood when the match started: the options are read out of it, and what is written here goes
 *  nowhere, since the page keeps the real one. */
export function installNoPage(storage: Record<string, string>, size: [number, number, number], stored: (key: string, value: string) => void): void {
  const g = globalThis as unknown as Record<string, unknown>;
  const put = (k: string, v: unknown): void => void Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  const store = new Map(Object.entries(storage));
  put("localStorage", {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => (store.set(k, String(v)), stored(k, String(v))),
    removeItem: (k: string) => void store.delete(k), key: (i: number) => [...store.keys()][i] ?? null, clear: () => store.clear(),
    get length() { return store.size; },
  });
  put("sessionStorage", g.localStorage);
  put("document", nothing({
    hidden: false, visibilityState: "visible", readyState: "complete", cookie: "", fonts: g.fonts ?? nothing({ ready: Promise.resolve(), check: () => true, load: () => Promise.resolve([]) }),
    createElement: (tag: string) => (tag === "canvas" ? canvas() : nothing({ tagName: tag.toUpperCase() })),
    createElementNS: (_ns: string, tag: string) => nothing({ tagName: tag }),
  }));
  put("window", globalThis);
  // Frames come off a timer: there is no display here, and a worker's own frames stop with the page's.
  let nextFrame = 1;
  const frames = new Map<number, (t: number) => void>();
  let timer = 0;
  put("requestAnimationFrame", (fn: (t: number) => void) => {
    frames.set(nextFrame, fn);
    timer ||= setTimeout(() => {
      timer = 0;
      const due = [...frames.values()];
      frames.clear();
      for (const f of due) f(performance.now());
    }, FRAME_MS) as unknown as number;
    return nextFrame++;
  });
  put("cancelAnimationFrame", (id: number) => void frames.delete(id));
  put("screen", { width: 1280, height: 720, availWidth: 1280, availHeight: 720 });
  put("innerWidth", size[0]);
  put("innerHeight", size[1]);
  put("devicePixelRatio", 1);
  put("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  put("getComputedStyle", () => nothing());
  put("getSelection", () => null);
  put("alert", () => {});
  // An image "loads" at once and holds nothing: the viewer waits for its textures to arrive.
  put("Image", class {
    onload: (() => void) | null = null;
    width = 1;
    height = 1;
    private at = "";
    get src(): string { return this.at; }
    set src(v: string) { this.at = v; queueMicrotask(() => this.onload?.()); }
    decode(): Promise<void> { return Promise.resolve(); }
    addEventListener(what: string, fn: () => void): void { if (what === "load") queueMicrotask(fn); }
    static [Symbol.hasInstance](): boolean { return false; }
  });
  for (const k of ["Audio", "ResizeObserver", "IntersectionObserver", "MutationObserver", "HTMLElement", "HTMLCanvasElement", "HTMLImageElement", "HTMLVideoElement", "SVGElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "KeyboardEvent", "MouseEvent", "PointerEvent", "WheelEvent", "AudioContext"]) {
    // A class nothing is an instance of, whose objects take anything.
    if (!(k in g)) put(k, class { constructor() { return nothing() as object; } static [Symbol.hasInstance](): boolean { return false; } });
  }
  // A 2D context takes a stand-in canvas for the real one behind it, and draws no stand-in image.
  const p = OffscreenCanvasRenderingContext2D.prototype as unknown as { drawImage(...a: unknown[]): void };
  const draw = p.drawImage;
  p.drawImage = function (img: unknown, ...rest: unknown[]) {
    const real = (img as { [OFFSCREEN]?: OffscreenCanvas })?.[OFFSCREEN] ?? img;
    if (real instanceof OffscreenCanvas || real instanceof ImageBitmap) draw.call(this, real, ...rest);
  };
}
