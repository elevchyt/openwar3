// The CORRECTIONS a translated Warcraft III replay may make (game/replayFix.ts applies them).
// A type of its own, importing nothing, so the replay converter's Node build (src/w3g/steer.ts,
// tools/tsconfig.w3g.json) can name it without compiling the game.

export type Fix =
  /** The seat's bank, set to the original's. */
  | { f: "bank"; gold: number; lumber: number }
  /** A hero's level, experience, life and mana, set to the original's. A level only ever rises
   *  (the sim takes no level away); hp and mana are clamped to the pool. */
  | { f: "hero"; unit: number; level: number; xp: number; hp: number; mana: number }
  /** A building the original had upgraded and ours had not (or not yet): finished in place,
   *  rather than destroyed as a building the original no longer had. */
  | { f: "morph"; unit: number; type: string }
  /** A unit the original lost and ours did not: killed (the sim's own death, corpse and all). */
  | { f: "kill"; unit: number }
  /** A unit the original had and ours had lost: made where `x,y` is (the seat's own army of that
   *  kind, else its hall), as a script's CreateUnit makes one. */
  | { f: "spawn"; type: string; x: number; y: number }
  /** A dead hero the original had standing: back on its feet where `x,y` is. */
  | { f: "revive"; unit: number; x: number; y: number }
  /** One belt slot set to the original's: `item` null empties it. */
  | { f: "slot"; unit: number; slot: number; item: string | null; charges: number }
  /** A research level the original had reached and ours had not. */
  | { f: "research"; tech: string; level: number };
