// What the re-enactment needs to SEE of a running match (README.md "The contract").
//
// Everything here is a narrow, structural picture of the sim: the game's own `SimWorld` and
// `SimUnit` satisfy it as they stand, so the live seam (live.ts) hands the real objects over
// without copying, and a headless test can hand over a dozen plain objects instead. Nothing
// in this file imports a value from the game — only the `Command` type, which is the one
// thing the driver produces and the game's own wire vocabulary (src/game/commands.ts).
import type { Command } from "../game/commands";

export type { Command };

/** A unit as the driver reads it — a subset of the sim's `SimUnit`. */
export interface WUnit {
  readonly id: number;
  readonly owner: number;
  /** What the sim's `hostile` judges by, beside the owner. */
  readonly team: number;
  readonly neutralPassive: boolean;
  readonly neutralSlot: number;
  readonly typeId: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
  /** `minesInRing`: kneels in a Haunted Gold Mine's ring rather than walking gold home (the Acolyte). */
  readonly worker: { readonly gold: boolean; readonly lumber: boolean; readonly carryGold: number; readonly carryLumber: number; readonly minesInRing: boolean } | null;
  readonly building: { readonly constructionLeft: number; readonly queue: readonly unknown[] } | null;
  readonly mechanical: boolean;
  readonly uprooted: boolean;
  readonly abilities: ReadonlyArray<{ readonly id: string; readonly code: string; readonly level: number; readonly autocastOn: boolean }>;
  readonly garrisonCap: number;
  readonly garrison: readonly number[];
  readonly depotGold: boolean;
  readonly depotLumber: boolean;
  /** Set on the stand-in unit of a DESTRUCTIBLE (a gate, a crate): a right-click attacks it. */
  readonly targetKey: string;
  readonly isIllusion: boolean;
  /** Inside a cargo hold — a burrow, a transport, an Entangled Gold Mine's crew. */
  readonly inBurrow: boolean;
  /** Inside a gold mine on its trip (SimUnit.inMine): off the field for about a second. */
  readonly inMine: boolean;
  /** The worker's harvest job as the sim keeps it (SimUnit): its order, and the node it last
   *  worked — what a `resumeharvesting` sends it back to. */
  readonly order: string;
  readonly resKind: "gold" | "lumber" | null;
  readonly resId: number;
  /** Walking to raise a building it was told to (SimUnit.buildPending), the foundation not
   *  down yet. */
  readonly buildPending: object | null;
  /** The unit's race (SimUnit.race): a human builder works from OUTSIDE its building. */
  readonly race: string;
}

export interface WMine {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly entangledBy: number;
}

export interface WTree {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface WItem {
  readonly id: number;
  readonly itemId: string;
  readonly x: number;
  readonly y: number;
}

/** The sim, as far as the driver asks it anything. */
export interface WSim {
  readonly units: ReadonlyMap<number, WUnit>;
  readonly mines: ReadonlyMap<number, WMine>;
  nearestTree(x: number, y: number, maxDist: number): WTree | null;
  nearestMine(x: number, y: number, maxDist: number): WMine | null;
  hostile(a: WUnit, b: WUnit): boolean;
  acceptsRally(id: number): boolean;
  isTransport(u: WUnit): boolean;
  groundItems(): readonly WItem[];
  /** A player's bank — read for the trail, never written. */
  stashOf(player: number): { readonly gold: number; readonly lumber: number };
  /** The seat's heroes that are dead and may be revived at an altar. */
  fallenHeroesOf(player: number): ReadonlyArray<{ readonly id: number; readonly typeId: string }>;
}

/** The object tables, as far as telling one rawcode from another goes. */
export interface WTables {
  /** A unit or building type. */
  unit(code: string): { readonly isHero: boolean; readonly isBuilding: boolean } | undefined;
  isUpgrade(code: string): boolean;
  isItem(code: string): boolean;
  /** An ability row by its id (alias), with the order strings a .w3g names it by. */
  ability(id: string): { readonly code: string; readonly order?: string; readonly orderOn?: string; readonly orderOff?: string; readonly unOrder?: string } | undefined;
}

/** Everything the driver is handed when it is attached to a match (live.ts). */
export interface DriverHost {
  readonly sim: WSim;
  readonly tables: WTables;
  /** The one recorded door — `RtsController.execute`. */
  execute(player: number, cmd: Command): boolean;
  /** Seconds of match played. */
  seconds(): number;
  /** A formation's ground slots for a group move (src/game/formations.ts `groupTargets`). */
  groupTargets(ids: number[], x: number, y: number): Map<number, [number, number]>;
  /** The seat LEAVES the game, as a player who quits does (`EVENT_PLAYER_LEAVE`). */
  leave(seat: number): void;
  /** KILL a unit as a CORRECTION (driver.ts `forceDeaths`): the sim's own death, recorded in
   *  the .o3r as an input marked as imposed rather than fought — the cheats' path
   *  (`RtsController.cheatSelected` "kill" with a `fix`), never a command around the recorded
   *  door. True if the unit died. */
  kill(unitId: number, why: string): boolean;
  /** What the purchase `cmd` costs `seat` right now (`Authority.priceOf`), or null for a command
   *  with no price. */
  priceOf(seat: number, cmd: Command): { gold: number; lumber: number } | null;
  /** GRANT gold and lumber as a CORRECTION (driver.ts `grant`): `RtsController.grantResources`,
   *  recorded in the .o3r as a `grant` input ahead of the purchase it pays for. */
  grant(seat: number, gold: number, lumber: number, why: string): void;
}
