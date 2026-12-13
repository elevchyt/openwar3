// WHOSE SCREEN is a Lua map drawing on? (docs/multiplayer.md "The map's screen")
//
// Every machine in a WC3 game runs the script, so `if GetLocalPlayer() == p then Show(panel) end`
// shows p's panel on p's machine. Here the host runs it once, as itself, and the JASS side's answer
// to that (run the block again for each other player, Interpreter.exec) has no twin: a Lua state
// cannot be run twice over. What can be had is WHICH calls depend on who the local player is, so
// that none of those is passed on to anybody else. Wrong in the one direction, a shared panel is
// missing from a joined player's screen; wrong in the other, they are shown the host's own.
//
// `GetLocalPlayer() == p` compares two light userdata, which Lua does without asking anybody, so
// the question is answered from the CODE: the registers an answer reaches (through a call, a
// comparison, a table lookup), and the stretches of a function only run because of one. The rest
// of the way an answer can travel is a cache — `self.localPlayer`, an upvalue, a global — and those
// are followed by name and by cell. What is NOT followed: a value put into a table under a computed
// key, and one a decided block assigned to an upvalue (`if mine then enabled = read() end`, which
// is W3Champions' clock, drawn for everybody).

/** One instruction as fengari decodes it. */
interface Ins { opcode: number; A: number; B: number; C: number; Bx: number; sBx: number }
export interface Proto {
  k: { value: unknown }[];
  p: Proto[];
  code: Ins[];
  upvalues: { instack: boolean; idx: number }[];
  maxstacksize: number;
  source: unknown;
  linedefined: number;
}
/** A Lua closure: its function and the cells of its upvalues. */
export interface Closure { p: Proto; upvals: unknown[] }

// Lua 5.3's own opcode numbers (lopcodes.h).
const MOVE = 0, LOADK = 1, LOADBOOL = 3, LOADNIL = 4, GETUPVAL = 5, GETTABUP = 6, GETTABLE = 7, SETTABUP = 8,
  SETUPVAL = 9, SETTABLE = 10, NEWTABLE = 11, SELF = 12, ADD = 13, SHR = 24, UNM = 25, LEN = 28, CONCAT = 29,
  JMP = 30, EQ = 31, TEST = 34, TESTSET = 35, CALL = 36, TAILCALL = 37, RETURN = 38,
  FORLOOP = 39, FORPREP = 40, TFORCALL = 41, TFORLOOP = 42, CLOSURE = 44, VARARG = 45;
const CONST = 256; // ISK: an operand this high is a constant, not a register

interface Flow {
  /** The seeds it was worked out from. */
  version: number;
  asked: number;
  /** pc → the registers that hold an answer, as a bit set; pc → is it only reached because of one. */
  regs: Uint32Array[];
  decided: Uint8Array;
  returns: boolean;
  guarded?: Guarded[];
}
const has = (s: Uint32Array, r: number): boolean => (s[r >> 5] & (1 << (r & 31))) !== 0;

/** A frame a script may show or hide, as the code names it: evaluated against the running call. */
export type Where =
  | { k: "reg"; r: number }
  | { k: "up"; i: number }
  | { k: "field"; of: Where; key: string };

/** A call made, or not, because of who is watching: what it is made on, and whether it may say "off". */
interface Guarded { pc: number; on: Where; off: boolean }

export class LocalFlow {
  /** The calls that came back with the answer, per function. */
  private readonly askedAt = new Map<Proto, Set<number>>();
  /** Table fields and globals, by name, and upvalue cells one was kept in. */
  private readonly fields = new Set<string>();
  private readonly cells = new WeakSet<object>();
  private readonly ups = new Map<Proto, Set<number>>();
  private version = 0;
  private readonly flows = new Map<Proto, Flow>();

  constructor(private readonly text: (constant: unknown) => string | null) {}

  private keyOf(p: Proto, rk: number): string | null {
    return rk >= CONST ? this.text(p.k[rk - CONST].value) : null;
  }

  private markUp(p: Proto, i: number): void {
    let mine = this.ups.get(p);
    if (!mine) this.ups.set(p, (mine = new Set()));
    if (mine.has(i)) return;
    mine.add(i);
    this.version++;
    for (const child of p.p) child.upvalues.forEach((u, j) => { if (!u.instack && u.idx === i) this.markUp(child, j); });
  }

  /** The call at `pc` of `fn` answered with who is watching. True when that answer, or something
   *  worked out from it, is what `fn` gives back in turn. */
  ask(fn: Closure, pc: number): boolean {
    let at = this.askedAt.get(fn.p);
    if (!at) this.askedAt.set(fn.p, (at = new Set()));
    at.add(pc);
    return this.flow(fn).returns;
  }

  /** Is the call at `pc` made because of who is watching, or told something that depends on it? */
  depends(fn: Closure, pc: number): boolean {
    if (!this.version && !this.askedAt.size) return false;
    const f = this.flow(fn);
    if (f.decided[pc]) return true;
    const ins = fn.p.code[pc];
    if (!ins || (ins.opcode !== CALL && ins.opcode !== TAILCALL)) return false;
    const end = ins.B ? ins.A + ins.B : fn.p.maxstacksize;
    for (let r = ins.A + 1; r < end; r++) if (has(f.regs[pc], r)) return true;
    return false;
  }

  /** The calls of the global `name` after `pc` that are made, or not, because of the answer — with
   *  the thing each is made on and what it is told, where the code says so plainly. */
  guarded(fn: Closure, name: string, pc: number): Guarded[] {
    const f = this.flow(fn);
    if (!f.guarded) {
      f.guarded = [];
      for (let i = 0; i < fn.p.code.length; i++) {
        const ins = fn.p.code[i];
        if (!f.decided[i] || ins.opcode !== CALL || ins.B !== 3) continue;
        const callee = this.whereOf(fn.p, ins.A, i);
        if (callee?.k !== "field" || callee.key !== name) continue;
        const on = this.whereOf(fn.p, ins.A + 1, i);
        const told = this.writer(fn.p, ins.A + 2, i);
        if (on) f.guarded.push({ pc: i, on, off: !(told?.opcode === LOADBOOL && told.B !== 0) });
      }
    }
    return f.guarded.length ? f.guarded.filter((g) => g.pc > pc) : f.guarded;
  }

  /** The instruction that last filled register `r` before `pc`, when nothing can have jumped over it. */
  private writer(p: Proto, r: number, pc: number): (Ins & { at: number }) | null {
    for (let i = pc - 1; i >= 0; i--) {
      const ins = p.code[i];
      const { opcode: op, A } = ins;
      if (op === JMP || op === TESTSET || (op >= FORLOOP && op <= TFORLOOP)) return null;
      const writes = op === CALL ? r >= A
        : op === LOADNIL ? r >= A && r <= A + ins.B
        : op === SELF ? r === A || r === A + 1
        : op <= CONCAT && op !== SETTABUP && op !== SETUPVAL && op !== SETTABLE ? r === A
        : op === CLOSURE || op === VARARG ? r === A : false;
      if (writes) return { ...ins, at: i };
    }
    return null;
  }

  private whereOf(p: Proto, r: number, pc: number, depth = 0): Where | null {
    const w = this.writer(p, r, pc);
    if (!w || depth > 6) return null;
    if (w.opcode === MOVE) return { k: "reg", r: w.B };
    if (w.opcode === GETUPVAL) return { k: "up", i: w.B };
    const key = w.opcode === GETTABUP || w.opcode === GETTABLE ? this.keyOf(p, w.C) : null;
    if (key === null) return null;
    if (w.opcode === GETTABUP) return { k: "field", of: { k: "up", i: w.B }, key };
    return { k: "field", of: this.whereOf(p, w.B, w.at, depth + 1) ?? { k: "reg", r: w.B }, key };
  }

  private flow(fn: Closure): Flow {
    const { p } = fn;
    const asked = this.askedAt.get(p);
    for (;;) {
      const known = this.flows.get(p);
      if (known && known.version === this.version && known.asked === (asked?.size ?? 0)) return known;
      const version = this.version;
      const made = this.work(fn, asked);
      made.version = version; // what it found kept somewhere is news to everybody, itself included
      this.flows.set(p, made);
    }
  }

  private work(fn: Closure, asked: Set<number> | undefined): Flow {
    const { p } = fn;
    const { code } = p;
    const words = (p.maxstacksize >> 5) + 1;
    const regs = code.map(() => new Uint32Array(words));
    const decided = new Uint8Array(code.length);
    const ups = this.ups.get(p);
    const upHeld = (i: number): boolean => {
      if (ups?.has(i)) return true;
      const cell = fn.upvals[i];
      if (typeof cell !== "object" || cell === null || !this.cells.has(cell)) return false;
      this.markUp(p, i);
      return true;
    };
    const reached = new Uint8Array(code.length);

    const spread = (): void => {
      const todo = [0];
      reached.fill(0);
      reached[0] = 1;
      while (todo.length) {
        const pc = todo.pop()!;
        const ins = code[pc];
        const { opcode: op, A, B, C } = ins;
        const s = regs[pc].slice();
        const is = (r: number): boolean => r < CONST && has(regs[pc], r);
        const put = (r: number, held: boolean): void => {
          if (held || decided[pc]) s[r >> 5] |= 1 << (r & 31);
          else s[r >> 5] &= ~(1 << (r & 31));
        };
        const field = (rk: number): boolean => { const k = this.keyOf(p, rk); return k !== null && this.fields.has(k); };
        let next = [pc + 1];
        if (op === MOVE) put(A, is(B));
        else if (op === LOADK || op === LOADK + 1 || op === NEWTABLE || op === CLOSURE) put(A, false);
        else if (op === LOADBOOL) { put(A, false); if (C) next = [pc + 2]; }
        else if (op === LOADNIL) for (let r = A; r <= A + B; r++) put(r, false);
        else if (op === GETUPVAL) put(A, upHeld(B));
        else if (op === GETTABUP) put(A, is(C) || field(C));
        else if (op === GETTABLE) put(A, is(B) || is(C) || field(C));
        else if (op === SELF) { const held = is(B); put(A + 1, held); put(A, held || is(C) || field(C)); }
        else if (op >= ADD && op <= SHR) put(A, is(B) || is(C));
        else if (op >= UNM && op <= LEN) put(A, is(B));
        else if (op === CONCAT) { let held = false; for (let r = B; r <= C; r++) held ||= is(r); put(A, held); }
        else if (op === JMP) next = [pc + 1 + ins.sBx];
        else if (op >= EQ && op <= TEST) next = [pc + 1, pc + 2];
        else if (op === TESTSET) { put(A, is(B) || is(A)); next = [pc + 1, pc + 2]; }
        else if (op === CALL || op === TAILCALL) {
          let held = !!asked?.has(pc) || is(A);
          const end = B ? A + B : p.maxstacksize;
          for (let r = A + 1; r < end; r++) held ||= is(r);
          const last = op === CALL && C ? A + C - 2 : p.maxstacksize - 1;
          for (let r = A; r < p.maxstacksize; r++) {
            if (r <= last) put(r, held);
            else s[r >> 5] &= ~(1 << (r & 31)); // what a call used and did not give back is spent
          }
        } else if (op === RETURN) next = [];
        else if (op === FORLOOP) next = [pc + 1, pc + 1 + ins.sBx];
        else if (op === FORPREP) next = [pc + 1 + ins.sBx];
        else if (op === TFORCALL) { const held = is(A) || is(A + 1) || is(A + 2); for (let r = A + 3; r <= A + 2 + C; r++) put(r, held); }
        else if (op === TFORLOOP) next = [pc + 1, pc + 1 + ins.sBx];
        else if (op === VARARG) for (let r = A; r < (B ? A + B - 1 : p.maxstacksize); r++) put(r, false);
        if (op === FORLOOP || op === FORPREP) put(A + 3, is(A) || is(A + 1) || is(A + 2));
        for (const n of next) {
          if (n < 0 || n >= code.length) continue;
          let grew = !reached[n];
          reached[n] = 1;
          for (let w = 0; w < words; w++) {
            const was = regs[n][w];
            regs[n][w] |= s[w];
            grew ||= regs[n][w] !== was;
          }
          if (grew) todo.push(n);
        }
      }
    };

    /** The stretches run only one way of a test on the answer: its `then`, its `else`, and all that
     *  is left of the function where one of them sends it home. */
    const judge = (): boolean => {
      let more = false;
      const mark = (from: number, to: number): void => {
        for (let i = Math.max(0, from); i < to && i < code.length; i++) if (!decided[i]) { decided[i] = 1; more = true; }
      };
      for (let i = 1; i < code.length; i++) {
        const t = code[i - 1];
        if (code[i].opcode !== JMP || t.opcode < EQ || t.opcode > TESTSET) continue;
        const held = (r: number): boolean => r < CONST && has(regs[i - 1], r);
        if (!(t.opcode === TEST ? held(t.A) : t.opcode === TESTSET ? held(t.B) : held(t.B) || held(t.C))) continue;
        const end = i + 1 + code[i].sBx;
        const otherwise = code[end - 1]?.opcode === JMP ? end + code[end - 1].sBx : end; // past an `else`
        const past = Math.max(end, otherwise);
        mark(i + 1, past);
        for (let j = i + 1; j < past && j < code.length; j++) if (code[j].opcode === RETURN) { mark(past, code.length); break; }
      }
      return more;
    };
    do spread(); while (judge());

    // …and where it is kept for later. By DATA alone: see the header on what a decided block stores.
    let returns = false;
    code.forEach((ins, pc) => {
      const is = (r: number): boolean => r < CONST && has(regs[pc], r);
      if (ins.opcode === RETURN) {
        const end = ins.B ? ins.A + ins.B - 1 : p.maxstacksize;
        for (let r = ins.A; r < end; r++) returns ||= is(r);
        returns ||= decided[pc] !== 0 && ins.B !== 1;
      } else if ((ins.opcode === SETTABLE || ins.opcode === SETTABUP) && is(ins.C) && !decided[pc]) {
        const key = this.keyOf(p, ins.B);
        if (key !== null && !this.fields.has(key)) { this.fields.add(key); this.version++; }
      } else if (ins.opcode === SETUPVAL && is(ins.A) && !decided[pc]) {
        const cell = fn.upvals[ins.B];
        if (typeof cell === "object" && cell !== null && !this.cells.has(cell)) { this.cells.add(cell); this.version++; }
        this.markUp(p, ins.B);
      } else if (ins.opcode === CLOSURE) {
        const child = p.p[ins.Bx];
        child.upvalues.forEach((u, j) => { if (u.instack && u.idx !== ins.A && is(u.idx) && !decided[pc]) this.markUp(child, j); });
      }
    });
    return { version: 0, asked: asked?.size ?? 0, regs, decided, returns };
  }
}
