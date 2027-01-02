import type { SimAbility, SimUnit, SimMine, SimItem, ItemSnapshot } from "../sim/world";
import type { TechState } from "../sim/tech";

// A READ-ONLY window onto the world (docs/multiplayer.md Phase B item 7).
//
// `RtsController.simWorld` hands out the whole authoritative `SimWorld`, and the renderer
// holds it 127 times. Those uses are not one thing: roughly a third are plain lookups the
// renderer needs in order to DRAW (where is this unit, what is in this shop, is it night
// yet), and the rest are the JASS `EngineHooks`, which mutate the world and are
// authority-side work that merely happens to be wired up inside the renderer.
//
// This interface is the first half of separating those. Everything here is a read; the maps
// are `ReadonlyMap`, so a consumer that tries to insert or delete a unit stops compiling
// rather than quietly editing the authoritative world. `SimWorld` satisfies it structurally,
// so nothing had to change shape to serve it.
//
// Deliberately ABSENT: `stashOf`. It returns the live, mutable stash object, and the whole
// point of `stashFor()` returning a frozen copy is that a renderer cannot spend. A read of a
// player's gold goes through `RtsController.stashFor`, not through here.
//
// Under AoI (Phase E) this is also the natural place for the world to become a per-recipient
// snapshot view rather than the real thing — the consumers already only read.
export interface SimView {
  readonly units: ReadonlyMap<number, SimUnit>;
  readonly mines: ReadonlyMap<number, SimMine>;
  readonly items: ReadonlyMap<number, SimItem>;
  readonly tech: TechState | null;

  /** Game-clock hour, and whether the day/night cycle is advancing at all. */
  readonly timeOfDay: number;
  readonly dawnDusk: boolean;

  techMeets(player: number, id: string): boolean;
  /** `techMeets` for an ability ON a unit — a mercenary's are live whatever its buyer researched. */
  unitMeets(u: Pick<SimUnit, "owner" | "neutralPassive" | "neutralSlot" | "mercenary">, id: string): boolean;
  /** A script's per-unit `BlzUnitDisableAbility` / `BlzUnitHideAbility` on this entry. */
  scriptDisabled(ab: SimAbility): boolean;
  scriptHidden(ab: SimAbility): boolean;
  groundItems(): SimItem[];
  itemSnapshot(id: number): ItemSnapshot | null;

  getUnitX(id: number): number | undefined;
  getUnitY(id: number): number | undefined;
  getUnitFacing(id: number): number | undefined;
  getUnitFlyHeight(id: number): number | undefined;
  getUnitMoveSpeed(id: number): number | undefined;
  getUnitTurnSpeed(id: number): number | undefined;
  isUnitPaused(id: number): boolean;

  inventorySizeOf(unitId: number): number;
  itemInSlot(unitId: number, slot: number): number;
  abilityLevelOf(unitId: number, abilityId: string): number;
  shopStock(shopId: number, wareId: string): number;

  /** Why this Ancient may not change stance right now (a commandstrings [Errors] key), or
   *  null. A READ: the command card asks it to grey the Root/Uproot button, and the sim asks
   *  the same question before it acts, so the button and the rule can never disagree. */
  rootRefusal(u: SimUnit): string | null;

  /** Is this unit already hidden by the ability `code` — the Blademaster asked to Wind Walk
   *  while he is wind walking? A READ, and the same one the sim refuses the order on, so the
   *  greyed button and the rule cannot disagree. */
  alreadyHidden(u: SimUnit, code: string): boolean;
  /** A Devour button on a unit with a meal still inside (SimWorld.bellyFull) — off the card. */
  bellyFull(u: SimUnit, code: string): boolean;
  /** A War Club button on a Giant already swinging a tree (SimWorld.clubInHand) — off the card. */
  clubInHand(u: SimUnit, code: string): boolean;
  /** Call to Arms at a hall that is not its owner's oldest (SimWorld.isMusterHall) — off the card. */
  bellSilent(u: SimUnit, code: string): boolean;
  barredByDay(u: SimUnit, code: string): boolean;
  flareBarsShift(u: SimUnit, code: string): boolean;
  learnable(u: SimUnit, abilityId: string): boolean;
  /** Does this hero have any skill to learn at all — a learn page to open, points to show? */
  hasHeroSkills(u: SimUnit): boolean;

  /** The seats a cargo hold has left (its capacity less what its passengers TAKE — a
   *  Demolisher counts two). A READ the command card greys the Load button on, and the same
   *  one the sim refuses a boarding on (docs/transports.md). */
  holdRoom(host: SimUnit): number;
  /** A MOBILE cargo hold — the Zeppelin, the transport ships (`Acar`). */
  isTransport(u: SimUnit): boolean;

  waygateIsActive(id: number): boolean;
  waygateDestination(id: number): { x: number; y: number } | null;
}
