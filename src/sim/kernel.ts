import { KERNEL_WASM_BASE64 } from "./kernelBytes.generated";
import type { PathDomain } from "./pathing";

// THE SIM KERNEL (issue #499): the pathfinder's inner loop, compiled from Rust to WebAssembly
// (crates/sim-kernel). Read docs/sim-kernel.md before touching this file, pathfind.ts's dispatch
// or the mirror writes in PathingGrid.
//
// It is a PORT of pathfind.ts and that file stays the reference: the two must answer every
// search with the same route, cell for cell, because a replay, a saved game and a LAN match need
// every machine to reach the same state whichever of them ran the search
// (tools/tests/sim-kernel-path-test.cjs compares them). So a machine that cannot run the kernel
// simply runs the TypeScript, and nothing else about the match differs.
//
// What it buys: the search no longer calls a closure per cell. `SimWorld.clearanceBlocker` and
// `approachRing` hand over DATA (`BlockSpec`, `RingSpec`) beside their closures, and the kernel
// reads the grid's layers out of its own memory, where `PathingGrid` MIRRORS every write.
//
// One WebAssembly instance per PathingGrid, made on the grid's first search and collected with
// it. No match state lives only in here: the layers are copies of PathingGrid's own arrays (a
// load marks them stale and they are copied again), and a search's working set was never state.

/** `enabled` off runs every search in TypeScript. `verify` compares the mirrors with the grid's
 *  own layers before each search and throws on a difference — for the tests. */
export const SimKernel = { enabled: true, verify: false };

// For running a whole Node test suite the other way round: OW3_KERNEL=off runs every search in
// TypeScript, OW3_KERNEL=verify checks the mirrors before each one. No page has a `process`.
{
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  if (env?.OW3_KERNEL === "off") SimKernel.enabled = false;
  if (env?.OW3_KERNEL === "verify") SimKernel.verify = true;
}

/** SimWorld.clearanceBlocker as data. `mode`: 1 terrain only (a ghosting body), 2 terrain and
 *  stopped bodies, 3 terrain and every body holding ground (`avoidMovers`). */
export interface BlockSpec {
  mode: 1 | 2 | 3;
  /** The mover's footprint, in cells. */
  n: number;
  /** Its own anchor cell: the cells of its own block are never in its way. */
  sx: number;
  sy: number;
  domain: PathDomain;
}

/** SimWorld.approachRing as data: the box being walked up to, and the mover's footprint. */
export interface RingSpec {
  tx: number;
  ty: number;
  hx: number;
  hy: number;
  n: number;
}

type Cell = [number, number];

/** PathDomain → the kernel's number for it (crates/sim-kernel/src/lib.rs). */
export const KERNEL_DOMAIN: Record<PathDomain, number> = { ground: 0, water: 1, amphibious: 2, air: 3, ghost: 4 };
/** …and from here up, the VIEWS: a clearance map per (player, domain) of the ground as that player
 *  knows it, which the page makes and hands over whole (groundView.ts). */
export const VIEW_DOMAINS = 5;

interface Exports {
  memory: WebAssembly.Memory;
  init(w: number, h: number, ox: number, oy: number): void;
  ptr_flags(): number;
  ptr_block(): number;
  ptr_res(): number;
  ptr_claims(): number;
  ptr_dirty(): number;
  ptr_view(domain: number): number;
  ptr_unseen(player: number): number;
  path_buf(cells: number): number;
  begin(
    ctx: number, fx: number, fy: number, tx: number, ty: number, budget: number, domain: number,
    mode: number, n: number, sx: number, sy: number, bdomain: number, seer: number,
    ringOn: number, rtx: number, rty: number, rhx: number, rhy: number, rn: number, floorOn: number,
  ): void;
  run(ctx: number, sliceMax: number): number;
  expansions(ctx: number): number;
  arrived(ctx: number): number;
  result(ctx: number): number;
  smooth(count: number, domain: number, mode: number, n: number, sx: number, sy: number, bdomain: number, seer: number): number;
}

/** The compiled module: undefined before the first try, null where this machine will not have it. */
let compiled: WebAssembly.Module | null | undefined;

function moduleNow(): WebAssembly.Module | null {
  if (compiled !== undefined) return compiled;
  try {
    const text = atob(KERNEL_WASM_BASE64);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    compiled = new WebAssembly.Module(bytes);
  } catch {
    // No WebAssembly, or a browser that will not compile it synchronously here: TypeScript it is.
    compiled = null;
  }
  return compiled;
}

/** One grid's kernel: its WebAssembly instance and the views PathingGrid mirrors its layers through. */
export class GridKernel {
  private readonly ex: Exports;
  private buf!: ArrayBuffer;
  /** Views of the instance's memory. Re-made whenever it grows (`settle`), so never keep one. */
  u8!: Uint8Array;
  u16!: Uint16Array;
  private i32!: Int32Array;
  private u32!: Uint32Array;
  /** Where each mirrored layer starts, as an INDEX into the view of its own width. */
  flagsOff = 0;
  blockOff = 0;
  resOff = 0;
  claimsOff = 0;
  private dirtyOff = 0;
  /** The mirrors are not the grid's layers any more (just made, or a save was loaded into the
   *  grid): PathingGrid copies everything across before the next search. */
  stale = true;
  /** Which sliced search owns context 1 — see KernelSearch. */
  jobToken = 0;

  constructor(module: WebAssembly.Module, w: number, h: number, originX: number, originY: number) {
    const instance = new WebAssembly.Instance(module, { env: { js_hypot: Math.hypot } });
    this.ex = instance.exports as unknown as Exports;
    this.ex.init(w, h, originX, originY);
    this.rebind();
  }

  private rebind(): void {
    this.buf = this.ex.memory.buffer;
    this.u8 = new Uint8Array(this.buf);
    this.u16 = new Uint16Array(this.buf);
    this.i32 = new Int32Array(this.buf);
    this.u32 = new Uint32Array(this.buf);
    this.flagsOff = this.ex.ptr_flags();
    this.blockOff = this.ex.ptr_block() >> 1;
    this.resOff = this.ex.ptr_res() >> 1;
    this.claimsOff = this.ex.ptr_claims() >> 1;
    this.dirtyOff = this.ex.ptr_dirty();
  }

  /** After any call that may have grown the memory: a grown memory is a NEW buffer, and every
   *  view of the old one is dead (length 0, writes dropped without a word). */
  private settle(): void {
    if (this.ex.memory.buffer !== this.buf) this.rebind();
  }

  /** A stamp or a terrain flag changed: the kernel's clearance maps are stale (regionsDirty's twin). */
  markDirty(): void {
    this.u8[this.dirtyOff] = 1;
  }

  /** A view's clearance map (`VIEW_DOMAINS`), copied in whole. */
  putView(domain: number, map: Uint8Array): void {
    const at = this.ex.ptr_view(domain);
    this.settle(); // a view's first map is a new allocation
    this.u8.set(map, at);
  }

  /** `SimKernel.verify`'s question of a view: is the copy still the map? */
  checkView(domain: number, map: Uint8Array): void {
    const at = this.ex.ptr_view(domain);
    for (let i = 0; i < map.length; i++) if (this.u8[at + i] !== map[i]) throw new Error(`sim kernel: view ${domain} differs at cell ${i}`);
  }

  /** A player's layer of unseen bodies, copied in whole… */
  putUnseen(player: number, layer: Uint32Array): void {
    const at = this.ex.ptr_unseen(player) >> 2;
    this.settle();
    this.u32.set(layer, at);
    this.unseenOff[player] = at;
  }

  /** …and one cell of it, as it changes. */
  setUnseen(player: number, cell: number, v: number): void {
    this.u32[this.unseenOff[player] + cell] = v;
  }
  /** Where each player's layer starts. An allocation never moves, however the memory grows. */
  private readonly unseenOff: number[] = [];

  /** `SimKernel.verify`'s question of it. */
  checkUnseen(player: number, layer: Uint32Array): void {
    const at = this.unseenOff[player];
    for (let i = 0; i < layer.length; i++) if (this.u32[at + i] !== layer[i]) throw new Error(`sim kernel: player ${player}'s unseen bodies differ at cell ${i}`);
  }

  /** `domain` and `blockDomain` are the kernel's own numbers (PathingGrid.kernelDomain), and `seer`
   *  the player whose unseen bodies do not count (PathingGrid.kernelSeer). */
  begin(
    ctx: number,
    from: Cell,
    to: Cell,
    budget: number,
    domain: number,
    block: BlockSpec | undefined,
    blockDomain: number,
    seer: number,
    ring: RingSpec | undefined,
    floorOn: boolean,
  ): void {
    this.ex.begin(
      ctx, from[0], from[1], to[0], to[1], budget, domain,
      block ? block.mode : 0, block ? block.n : 0, block ? block.sx : 0, block ? block.sy : 0, blockDomain, seer,
      ring ? 1 : 0, ring ? ring.tx : 0, ring ? ring.ty : 0, ring ? ring.hx : 0, ring ? ring.hy : 0, ring ? ring.n : 0,
      floorOn ? 1 : 0,
    );
    this.settle();
  }

  /** Expand up to `sliceMax` more cells; true when the search is over. */
  run(ctx: number, sliceMax: number): boolean {
    const done = this.ex.run(ctx, sliceMax >= 0x7fffffff ? 0x7fffffff : sliceMax | 0) !== 0;
    this.settle();
    return done;
  }

  expansions(ctx: number): number {
    return this.ex.expansions(ctx);
  }

  arrived(ctx: number): boolean {
    return this.ex.arrived(ctx) !== 0;
  }

  result(ctx: number): Cell[] {
    const n = this.ex.result(ctx);
    this.settle();
    const at = this.ex.path_buf(0) >> 2;
    const p = this.i32;
    const out: Cell[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = [p[at + i * 2], p[at + i * 2 + 1]];
    return out;
  }

  /** pathfind.ts smoothPath: the cells that are real corners. */
  smooth(cells: Cell[], domain: number, block: BlockSpec | undefined, blockDomain: number, seer: number): Cell[] {
    const count = cells.length;
    const at = this.ex.path_buf(count) >> 2;
    this.settle();
    const p = this.i32;
    for (let i = 0; i < count; i++) {
      p[at + i * 2] = cells[i][0];
      p[at + i * 2 + 1] = cells[i][1];
    }
    const kept = this.ex.smooth(
      count, domain,
      block ? block.mode : 0, block ? block.n : 0, block ? block.sx : 0, block ? block.sy : 0, blockDomain, seer,
    );
    this.settle();
    // The kernel compacts x,y pairs in place; hand back fresh cells for the ones it kept.
    const q = this.i32;
    const out: Cell[] = new Array(kept);
    for (let i = 0; i < kept; i++) out[i] = [q[at + i * 2], q[at + i * 2 + 1]];
    return out;
  }
}

/** A kernel for a grid of this size, or null where this machine cannot have one. */
export function makeGridKernel(w: number, h: number, originX: number, originY: number): GridKernel | null {
  const module = moduleNow();
  if (!module) return null;
  try {
    return new GridKernel(module, w, h, originX, originY);
  } catch {
    return null;
  }
}

/**
 * A sliced search running in the kernel: pathfind.ts PathSearch's public face. The kernel has ONE
 * context for sliced searches, as SimWorld has one job (`pathJob`) and one `jobScratch`; a second
 * search begun on it takes it over, and the first then reports itself finished with nothing.
 */
export class KernelSearch {
  private readonly token: number;
  /** `sync` brings the kernel's copies of what this search reads up to date: a sliced search reads
   *  the ground as it is at each SLICE, and a view of it is the page's to send. */
  constructor(private readonly k: GridKernel, private readonly sync: () => void) {
    this.token = ++k.jobToken;
  }
  private get live(): boolean {
    return this.k.jobToken === this.token;
  }
  get expansions(): number {
    return this.live ? this.k.expansions(1) : 0;
  }
  run(sliceMax: number): boolean {
    if (!this.live) return true;
    this.sync();
    return this.k.run(1, sliceMax);
  }
  arrived(): boolean {
    return this.live ? this.k.arrived(1) : false;
  }
  result(): Cell[] {
    return this.live ? this.k.result(1) : [];
  }
}
