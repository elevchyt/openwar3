// "Show range indicators" (Options → Gameplay, OFF by default): a discreet green circle on the
// ground round a unit or building, as far out as the ability or the item under the cursor reaches,
// for as long as its button is hovered or its aim is armed.
//
// Ours end to end: the 2003 client states a range only in its tables and draws none of them. What
// is NOT ours is the distance. It comes off the row the cast itself is judged by, and is drawn as
// the SIM measures it (SimWorld.castGap): from the caster's HULL, so a Storm Bolt's 600 is a circle
// of 600 plus the Mountain King's own radius, and a body the circle touches is a body in reach.
//
// An ability that reaches the whole map has no circle (`Rng1` = 99999: Far Sight, Mass Teleport,
// the reveals), and neither has one with no distance to state at all: a Summon, an Avatar, a Bash.
// The Scroll of Town Portal is the one global aim that still has something to show, the halls it
// may be read at, and those are ringed instead (RtsController.portalHalls).

import { isRepairCode, type AbilityDef } from "../data/abilities";
import type { Options } from "../data/options";
import { isHarvestCode } from "../data/races";
import { corpseReach, spawnsFromCorpse } from "../sim/corpses";
import { isArrowOrb } from "../sim/orbs";
import { AURA_BUFFS } from "../sim/spells";

let shown = false;

/** Push the checkbox onto the live setting, as `applyHotkeyOptions` (data/hotkeys.ts) does its own. */
export function applyRangeIndicatorOptions(opts: Options): void {
  shown = opts.rangeIndicators === true;
}

/** True while ranges are drawn round whoever would use the hovered or armed ability. */
export function rangeIndicatorsOn(): boolean {
  return shown;
}

/** The `Rng1` the table writes for "anywhere on the map" (Units\AbilityData.slk). */
const ANYWHERE = 99999;

/** The Scroll of Town Portal's base code: every copy of the scroll is this one ability. */
export const TOWN_PORTAL_CODE = "AItp";

/** BLINK (the Warden's `AEbl`; Kelen's Dagger `AIbk` has the same code). Its `Rng1` says anywhere,
 *  but the jump itself goes no further than `Ebl1` "Maximum Range" (DataA), which is measured from
 *  the caster's own centre: a longer click is cut short at it (sim/spells.ts `AEbl`). */
const BLINK_CODE = "AEbl";

/** REPLENISH, the Moon Well's (`Ambt`) and the statue's (`Amb2`). Its `Rng1` says anywhere too, and
 *  what bounds the drink is `Area1` (SimWorld, "Moon Well: Replenish Mana and Life"). */
const REPLENISH_CODE = "Ambt";

/** The passives that are a RING round their bearer without being an aura in AURA_BUFFS: the
 *  detectors, whose reach is their `Rng1` (True Sight, Detect, a shade's, the shop's). */
const DETECTORS: ReadonlySet<string> = new Set(["Atru", "Adts", "Agyv", "Adet", "Abdt"]);
/** …and Permanent Immolation, whose `Area1` burns as the Demon Hunter's own does. */
const PERMANENT_IMMOLATION: ReadonlySet<string> = new Set(["ANpi", "Apig"]);

/** Buttons that are ORDERS dressed as abilities: their row carries a distance, but it is how close
 *  the unit has to stand to the work, and the unit walks there. Load, the two Unload Alls, Root. */
const WORK_ORDERS: ReadonlySet<string> = new Set(["Aloa", "Adro", "Adri", "Aroo"]);

/** Who is holding the ability: what the reach is measured from. */
export interface RangeBearer {
  /** The hull (SimUnit.radius). */
  radius: number;
  /** The weapon's range: what an arrow (Searing, Cold, Black …) reaches, being an attack. */
  weaponRange: number;
}

/**
 * The radius to draw round `bearer` for this ability at this rank, in world units from its centre,
 * or 0 for an ability that has none to draw.
 *
 * `pressed`: this is the ability of an item that can be USED. Most of those are no spell of any
 * unit's, so KNOWN_ABILITIES does not list them and their rows load as "passive" (Scroll of
 * Regeneration `AIsl`, Scroll of Mana `AImr`); in a pocket they are pressed like any other.
 */
export function abilityReach(def: AbilityDef, rank: number, bearer: RangeBearer, pressed = false): number {
  const lvl = def.levelData[Math.min(Math.max(rank, 1), def.levelData.length) - 1];
  if (!lvl || isRepairCode(def.code) || isHarvestCode(def.code) || WORK_ORDERS.has(def.code)) return 0;
  const area = lvl.area < ANYWHERE ? lvl.area : 0;
  const from = (reach: number): number => (reach > 0 && reach < ANYWHERE ? reach + bearer.radius : 0);

  if (def.target === "passive") {
    if (AURA_BUFFS[def.code] || PERMANENT_IMMOLATION.has(def.code)) return area;
    if (DETECTORS.has(def.code)) return lvl.castRange < ANYWHERE ? lvl.castRange : 0;
    if (!pressed) return 0;
  }
  if (def.target === "unit" || def.target === "point") {
    if (def.code === BLINK_CODE) return Number.isFinite(lvl.data[0]) && lvl.data[0] > 0 ? lvl.data[0] : 1000;
    if (def.code === REPLENISH_CODE) return from(area);
    if (isArrowOrb(def.code)) return from(bearer.weaponRange);
    return from(lvl.castRange);
  }
  // Pressed rather than aimed: what it covers, round the caster. A corpse spell's sweep is its own
  // (sim/corpses.ts), and Cannibalize's is the body under his feet: nothing to draw. For the rest `Area1` is a reach only when the row also says whom it takes:
  // a Water Elemental's 200 and a Mirror Image's are where the bodies are SET DOWN, and those rows
  // name nobody in `targs1` (Lava Spawn's does, so it is named here).
  const reach = spawnsFromCorpse(def.code) ? corpseReach(def.code, lvl) : def.targetFlags.length && def.code !== "ANlm" ? area : 0;
  return reach > bearer.radius * 2 ? reach : 0;
}
