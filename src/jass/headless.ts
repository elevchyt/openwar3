// Engine-free entry for headless tests + tooling (Phase 7 — issue #33).
//
// Builds a Runtime + Interpreter from raw JASS SOURCE STRINGS (common.j,
// blizzard.j, war3map.j) with no vfs/renderer dependency, so the corpus parse test
// and the config()/CreateAllUnits() oracles (tools/tests/jass-corpus-test.cjs) can run in
// plain Node. The app-facing loader that reads the MPQs lives in src/jass/index.ts.

import { Interpreter } from "./interpreter";
import { parseJass } from "./parser";
import { registerNatives } from "./natives/index";
import { Runtime, type EngineHooks } from "./runtime";
import type { PictureKind } from "./seatScreens";
import { parseWts } from "./wts";

export interface HeadlessOptions {
  /** common.j ConvertGameType index: 1 = melee, 4 = use-map-settings (default). */
  gameType?: number;
  hooks?: EngineHooks;
  /** Which of `hooks`' entries write the world — refused during a per-recipient re-run of a
   *  `GetLocalPlayer` block (item 7b). Empty by default: a headless run with no engine has no
   *  world to protect. */
  worldWritingHooks?: Iterable<string>;
  /** Which of `hooks`' entries write THIS MACHINE'S SCREEN — also refused during that re-run,
   *  because an extra pass is by definition not for the person sitting here (see
   *  `Runtime.localViewHooks`). Empty by default: a headless run has no screen either. */
  localViewHooks?: Iterable<string>;
  /** …and which draw in the world (`Runtime.pictureHooks`). */
  pictureHooks?: ReadonlyMap<string, PictureKind>;
  seed?: number;
  /** Raw war3map.wts text — the map's trigger-string table (resolves TRIGSTR_nnn). */
  wts?: string;
  /** The playercolor index of the four neutral players (see `Runtime.neutralPlayerColor`).
   *  Defaults to the 2003 table's slot 12, which is what a headless run has no art to
   *  disagree with. */
  neutralColor?: number;
  /** Runtime.blzIndexBase — 0 for a map saved by a 1.31+ editor, else 1 (the default). */
  blzIndexBase?: number;
  /** Runtime.beforeMain from the start, so the global initialisers print nothing either. The
   *  caller clears it when `main()` starts (loadMapScript). */
  holdTextUntilMain?: boolean;
}

/** Parse + load the given sources (in order), register natives, and initialise
 *  globals — ready to run config()/main()/any function. */
export function buildInterpreter(sources: string[], opts: HeadlessOptions = {}): Interpreter {
  const rt = new Runtime(opts.seed);
  rt.gameType = opts.gameType ?? 4;
  rt.hooks = opts.hooks ?? null;
  if (opts.neutralColor !== undefined) rt.neutralPlayerColor = opts.neutralColor;
  if (opts.blzIndexBase !== undefined) rt.blzIndexBase = opts.blzIndexBase;
  if (opts.worldWritingHooks) rt.worldWritingHooks = new Set(opts.worldWritingHooks);
  if (opts.localViewHooks) rt.localViewHooks = new Set(opts.localViewHooks);
  if (opts.pictureHooks) rt.pictureHooks = opts.pictureHooks;
  if (opts.wts) for (const [id, text] of parseWts(opts.wts)) rt.trigStrings.set(id, text);
  if (opts.holdTextUntilMain) rt.beforeMain = true;
  registerNatives(rt);
  const interp = new Interpreter(rt);
  for (const src of sources) interp.load(parseJass(src));
  interp.initGlobals();
  return interp;
}

export { parseJass } from "./parser";
export { Runtime } from "./runtime";
export type { LobbySlot, MapSetup } from "./runtime";
