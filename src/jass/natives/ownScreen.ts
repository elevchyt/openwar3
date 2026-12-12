import type { NativeCtx } from "../runtime";
import { JNULL, type JassValue } from "../values";

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;

/**
 * A native that changes what is on THIS machine's screen: the scoreboards and countdown windows.
 *
 * The runtime keeps one of each board, and it is the one drawn here. A block a map guards with
 * `if GetLocalPlayer() == p` is run once per player (interpreter `exec`, Runtime.presentationOnly),
 * and in the passes made for somebody else a setter is addressed to a screen that is not here, as
 * it would have run on that player's machine alone. Let through, they all landed: W3Champions'
 * Survival Chaos makes a scoreboard per player and shows each its own, and all four were up at
 * once, so the Rogue read the Void Elf's numbers. The same rule as a script's frames
 * (compat/frames.ts `elsewhere`). Creating and reading are not guarded: a handle must exist, and a
 * question must be answered, whoever is asking.
 */
export const ownScreen = (fn: NativeFn): NativeFn =>
  (c, a) => (c.rt.presentationOnly ? JNULL : fn(c, a));
