// Reading a Warcraft III replay (.w3g) — the first piece of the translation layer (issue #459).
// README.md is the contract for this directory.
import { readContainer, type Inflate, type W3gHeader } from "./container";
import { ByteReader } from "./reader";
import { readSetup, type W3gSetup } from "./setup";
import { readStream, type W3gStream } from "./stream";

export type { Inflate, W3gHeader } from "./container";
export type { ObjId, W3gAction, W3gOrder } from "./actions";
export { ABILITY_FLAGS, isNoObject } from "./actions";
export { W3gError, isOrderId, rawcode } from "./reader";
export type { W3gPlayer, W3gPlayerMeta, W3gSettings, W3gSetup, W3gSlot } from "./setup";
export type { W3gChat, W3gCommandBlock, W3gLeave, W3gStream } from "./stream";

export interface W3gReplay {
  header: W3gHeader;
  setup: W3gSetup;
  stream: W3gStream;
}

/**
 * A whole replay: header, setup, and every action with the game time it was given at.
 * Throws `W3gError` when the file is not a replay or its setup cannot be read; from the first
 * time slot on it does not throw — what it could not read is in `stream.stoppedAt` and in the
 * `unknown` actions, which is what the coverage report counts.
 */
export function parseW3g(bytes: Uint8Array, inflate: Inflate): W3gReplay {
  const { header, data } = readContainer(bytes, inflate);
  const r = new ByteReader(data);
  const setup = readSetup(r);
  const stream = readStream(r, header.version % 10000);
  return { header, setup, stream };
}
