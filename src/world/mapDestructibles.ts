import type { DoodadInstance } from "./doodads";

// The map's DESTRUCTIBLES — the subset of war3map.doo that has a row in
// `Units\DestructableData.slk`: trees, rocks, walls, bridges, and the gates a trigger opens.
// (The rest of the .doo is scenery from `Doodads\Doodads.slk`, which has no life and cannot
// be killed.) Kept as a flat list in .doo order, because that order IS a destructible's only
// stable identity — the same rule the pre-placed units follow (see RtsController.setPlacedOrder).
//
// **A gate opens by DYING.** WC3 has no separate "open" state: `blizzard.j`'s `ModifyGateBJ`
// spells it out — OPEN is `KillDestructable` + the "death alternate" clip, CLOSE is
// `DestructableRestoreLife` + "stand", DESTROY is the kill with the ordinary "death" clip. So
// the collider follows the life, and a dead destructible swaps to its `pathTexDeath`: a gate's
// `Gate1PathDeath.tga` blocks only the two posts and leaves the middle walkable, which is
// exactly what an open gate looks like to a unit walking through it.
//
// A record placed with `life` 0 in the editor starts dead — the stock maps do this — UNLESS
// its type says it cannot be placed dead (`canPlaceDead`, 0 on every gate in the game), which
// is the map contradicting the table and resolves in favour of the thing standing on the
// terrain. See the `life` field below.

export interface MapDestructible {
  /** 1-based index in war3map.doo — the map's own ordering, and the handle a script gets. */
  id: number;
  typeId: string;
  x: number;
  y: number;
  z: number;
  angle: number; // radians; the pathing footprint turns with it
  /** The .doo's own per-axis scale. Only the walkable-surface pass reads it — everything else
   *  about a destructible is sized by its table row — but a ray cast at a bridge's deck has to
   *  be cast at the bridge as DRAWN. */
  scale: [number, number, number];
  /** Max life from `DestructableData.HP`. The .doo carries a PERCENTAGE, which is why the
   *  record's own byte can't be used as a life value directly. */
  maxLife: number;
  life: number;
  pathTex: string;
  /** `pathTexDeath` — the footprint once it is killed. Empty when the type has none (a felled
   *  tree, a smashed crate: nothing is left to walk around). */
  pathTexDeath: string;
  /** `targType == "tree"` — harvestable, and felled by the SIM rather than by a script. */
  isTree: boolean;
  /**
   * `walkable` — **units stand ON this rather than on the ground under it.** The bridges, the
   * stone ramps and the invisible platforms a mapmaker builds a second storey out of; 106 of
   * the 247 stock types carry it, and nothing else in the table means anything like it.
   *
   * It is not a pathing flag (the `pathTex` already says where the deck is), it is a HEIGHT
   * one: the deck is a mesh, and a unit crossing it is drawn where a ray dropped onto that
   * mesh lands (src/render/walkableHeight.ts). Without it a unit walking a bridge is drawn at
   * the riverbed the bridge spans, i.e. underneath it.
   */
  walkable: boolean;
  /** `occH` — "Occlusion Height" (WESTRING_BEVAL_OCCH), the height the type starts with for
   *  `GetDestructableOccluderHeight`. 0 on an elevator: blizzard.j's GetElevatorHeight reads the
   *  lift's level back out of this number (`1 + occH / bj_CLIFFHEIGHT`), so it starts at level 1. */
  occH: number;
  /** `flyH` — "Fly-Over Height" (WESTRING_BEVAL_BFLH): how much higher a flyer rides over it. */
  flyH: number;
  /** The clip the destructible was last told to play (`SetDestructableAnimation`, a kill, a
   *  restore) — the pattern it was matched by, the SIM time it started at and whether it holds its
   *  last frame. Only an ELEVATOR reads it back: its deck rides a bone those clips carry, and a
   *  unit stands where the clip has put the deck (MapViewerScene.deckLift). Kept on the sim clock,
   *  never the model's frame, so the floor a script reads (`GetLocationZ`) is the same on every
   *  client and in a replay. */
  clip?: { re: string; at: number; hold: boolean };
  /** `targType` verbatim — the weapon-target class this destructible presents. The stock data
   *  uses five: `tree` (27 types), `debris` (77), `wall` (15), `bridge` (100), `decoration` (28).
   *  It is matched against a weapon's own Targets Allowed, and that list really does name them:
   *  every melee unit in the game carries `ground,structure,debris,item,ward`. So a gate
   *  (`debris`) is attackable by anyone and a bridge is not, straight out of the data. */
  targType: string;
  /** `selectable` — whether a click can pick it up at all. 1 for the gates, crates and barrels;
   *  0 for the invisible platforms a map lays down by the hundred. */
  selectable: boolean;
  /** `radius` — "Elevation Sample Radius" (WorldEditStrings WESTRING_BEVAL_BRAD), which is
   *  how far out the doodad samples the terrain to seat itself. A gate's is 50. It doubles
   *  as the stand-off a unit attacking one keeps, because it is the only per-type size in
   *  the table that is anywhere near a body — but it is NOT the selection circle, and using
   *  it as one is what made a 640-unit gate unclickable except dead centre. See selCircle. */
  radius: number;
  /** `selcircsize` — "Selection Size - Game" (WESTRING_BEVAL_BGSC): the DIAMETER, in world
   *  units, of the circle a click has to land inside. It is the field the game itself sizes
   *  a destructible's selection by, and it is sized like a body rather than like a sample
   *  point: 60 for a crate, 128 for a tree, **512 for every one of the game's 45 gates**.
   *  (`selSize` beside it is the WORLD EDITOR's circle — WESTRING_BEVAL_BSEL — and is 0 on
   *  nearly everything.) */
  selCircle: number;
  /** `armor` — the MATERIAL struck, not a damage-table armour class: the stock values are
   *  Wood / Stone / Flesh, which is the same thing a unit's UnitUI `armor` column carries
   *  (UnitDef.armorSound). It picks the impact sound; it multiplies nothing. */
  armorSound: string;
  /** `portraitmodel` — a dedicated bust (the gate has one), since the doodad's own model is
   *  a piece of terrain and makes a poor talking head. `.mdl` as the editor spells it. */
  portraitModel: string;
  /** `file` — the doodad's own model, already spelled `.mdx` as the archives ship it. The
   *  doodad pass draws it; we read it for the sound events it carries (see deathSound). */
  model: string;
  /** `deathSnd` — an `AnimSounds.slk` LABEL for the crash it makes when it is destroyed:
   *  `CrateDeath` (→ Sound\Destructibles\CrateDeath1.wav), `TreeWallDeath` (TreeFall1-3),
   *  `RockWallDeath`, `MagicalCellDeathSound`. Empty on 204 of the 247 types — **including
   *  every one of the 25 gates**, whose crash is an SND event on the MODEL instead
   *  (`SNDXDGAT` → AnimLookups `DGAT` → `GateDeath` → GateEpicDeath.wav). Two sources, one
   *  table: whoever plays this has to try the column and then the model. */
  deathSound: string;
  /** Set by the SCRIPT (`SetDestructableInvulnerable`) — nothing in the .doo or the SLK says it. */
  invulnerable?: boolean;
  /** `RemoveDestructable` took it off the map: no longer enumerated, found or brought back. */
  removed?: boolean;
  /** `ShowDestructable(d, false)`: not drawn, and still as solid as ever. */
  hidden?: boolean;
  /** The SLK's `Name` — usually a `WESTRING_*` key into `UI\WorldEditStrings.txt`, resolved
   *  by the caller (GetDestructableName is the only thing that reads it). */
  name: string;
}

/** Read one destructible's row. Returns undefined for a plain doodad (no DestructableData row). */
export type DestructableRow = (typeId: string) => { string(col: string): string | undefined } | undefined;

/**
 * The row a PLACED destructible reads: the install's, unless the map's own `war3map.w3b`
 * touched the type — or invented it.
 *
 * A map's destructible table is laid over the viewer's `doodadsData` at load (the same pass
 * that applies `.w3u` to the units), but the placed records were read off a fresh copy of the
 * install's `Units\DestructableData.slk`, so every edit a map made to a destructible it PLACED
 * was thrown away: a CUSTOM type had no row at all and was taken for scenery, and a stock type
 * kept its stock numbers. The Flight from Lordaeron (UndeadX02) is both at once — its city
 * exit is `B000`, a "Big Elf Gate" made from `ATg1` (1000 hit points, `Gate1Path`), whose
 * death is what clears the line-of-sight blockers barring the exit
 * (`LOS Clear ExitDoor`: `TriggerRegisterDestDeathInRegionEvent`), so with no body to break
 * the chapter could not be finished; and its gates `DTg5`/`LTe1` are written down to 150
 * hit points from the table's 500.
 *
 * `touched` says whether the map changed a type the install has (the caller compares the
 * live row against the snapshot it took before the map's edits — `rowTouched`). An untouched
 * type keeps reading `base`, which is the edition-aware table the rest of the loader uses.
 */
export function mapDestructableRows(base: DestructableRow, edited: DestructableRow, touched: (typeId: string) => boolean): DestructableRow {
  return (id) => (touched(id) ? (edited(id) ?? base(id)) : (base(id) ?? edited(id)));
}

/** Whether a map's object data changed a row: its fields now against the copy taken before
 *  the map's files were laid over the table. A row with no snapshot is one the map invented. */
export function rowTouched(before: Record<string, unknown> | undefined, now: Record<string, unknown> | undefined): boolean {
  if (!now) return false;
  if (!before) return true;
  const keys = new Set([...Object.keys(before), ...Object.keys(now)]);
  for (const k of keys) if (before[k] !== now[k]) return true;
  return false;
}

export function collectMapDestructibles(
  doodads: DoodadInstance[],
  rowOf: DestructableRow,
  /** The `selectable` answer for a type — a separate question because it is not always this
   *  row's to give: Reign of Chaos's tables hold 0 for every type (see the caller). */
  selectableOf: (typeId: string) => boolean,
): MapDestructible[] {
  const out: MapDestructible[] = [];
  for (let i = 0; i < doodads.length; i++) {
    const d = doodads[i];
    const row = rowOf(d.id);
    if (!row) continue; // scenery, not a destructible
    out.push(destructibleRecord(i + 1, d, row, selectableOf(d.id)));
  }
  return out;
}

/** One destructible's record, out of its placement and its `DestructableData` row — the .doo's
 *  own records (`collectMapDestructibles`) and the ones a script makes at run time
 *  (`CreateDestructable`, MapViewerScene.spawnDestructible) alike. `d.life` is a PERCENT of the
 *  type's HP, as the .doo writes it. */
export function destructibleRecord(
  id: number,
  d: Pick<DoodadInstance, "id" | "x" | "y" | "z" | "angle" | "scale" | "life">,
  row: NonNullable<ReturnType<DestructableRow>>,
  selectable: boolean,
): MapDestructible {
  const maxLife = Number(row.string("HP")) || 0;
  const canPlaceDead = row.string("canPlaceDead") === "1";
  const pathTex = tex(row.string("pathTex"));
  const pathTexDeath = tex(row.string("pathTexDeath"));
  const targType = row.string("targType") || "";
  return {
    id,
    typeId: d.id,
    x: d.x,
    y: d.y,
    z: d.z,
    angle: d.angle,
    scale: d.scale,
    maxLife,
    // The .doo's `life` byte is a PERCENT of the type's HP — 100 for everything the editor
    // places normally, 40/50 for the pre-damaged trees a few maps use, 0 for one placed dead.
    //
    // Except that some types CANNOT be placed dead, and the data says which: `canPlaceDead`
    // ("Editor - Can Place Dead") is 0 on every gate in the game. A 0 percent on one of those
    // is the map contradicting the table, and the thing standing on the terrain is what the
    // player sees — so it stands, at full life. Rise of the Naga writes exactly that for the
    // vertical Elven Gate at (384, -4352): read as dead it kept only the two posts its
    // `pathTexDeath` leaves, could not be attacked, and had no life to spend, while the
    // doodad pass went on drawing a closed gate across the path.
    life: d.life > 0 ? (maxLife * d.life) / 100 : canPlaceDead ? 0 : maxLife,
    pathTex,
    pathTexDeath,
    isTree: targType === "tree",
    walkable: row.string("walkable") === "1",
    occH: Number(row.string("occH")) || 0,
    flyH: Number(row.string("flyH")) || 0,
    targType,
    selectable,
    radius: Number(row.string("radius")) || 0,
    selCircle: Number(row.string("selcircsize")) || 0,
    armorSound: tex(row.string("armor")),
    portraitModel: tex(row.string("portraitmodel")),
    model: mdx(tex(row.string("file"))),
    deathSound: tex(row.string("deathSnd")),
    name: row.string("Name") || "",
  };
}

/** SLK's two spellings of "no texture" — a bare `_` and the literal `none`. */
function tex(v: string | undefined): string {
  return !v || v === "_" || v === "none" ? "" : v;
}

/** The data spells model paths the editor's way — extensionless, or `.mdl`. The archives
 *  ship `.mdx`. (`file` is "Doodads\LordaeronSummer\Terrain\ElfGate\ElfGate".) */
function mdx(v: string): string {
  return v ? `${v.replace(/\.mdl$/i, "")}.mdx` : "";
}

/** The destructible a script's `CreateDestructable`/`CreateDestructableZ` is re-making.
 *
 *  The World Editor writes a `CreateDestructable` call into war3map.j for every doodad a
 *  trigger names, and leaves the .doo record behind as a placeholder (see
 *  DoodadInstance.scriptCreated). We already drew and stamped that record, so the native must
 *  ADOPT it rather than add a second gate on top of the first. Matched on type and position —
 *  the editor writes the .doo's own coordinates back out, so the match is exact; the tolerance
 *  is only there for the float round-trip through the script's decimal literals. */
/** Where the ids of the records a SCRIPT makes start (`CreateDestructable` with nothing placed
 *  at its spot): well clear of any .doo index, so the two never meet. */
export const SCRIPT_DESTRUCTIBLE_BASE = 1 << 20;

export function findDestructibleAt(
  list: readonly MapDestructible[],
  typeId: string,
  x: number,
  y: number,
  tolerance = 8,
): MapDestructible | undefined {
  let best: MapDestructible | undefined;
  let bestD = tolerance;
  for (const d of list) {
    // Only the .doo's own records are placeholders to adopt; a script's earlier one at the same
    // spot is a second destructible, as it is in the game.
    if (d.typeId !== typeId || d.id >= SCRIPT_DESTRUCTIBLE_BASE || d.removed) continue;
    const dist = Math.hypot(d.x - x, d.y - y);
    if (dist <= bestD) {
      bestD = dist;
      best = d;
    }
  }
  return best;
}
