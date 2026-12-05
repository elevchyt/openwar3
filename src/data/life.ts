// WHEN A WIDGET IS DEAD — the death thresholds, shared by the sim and the script natives.
//
// A unit does not die at 0 life. It dies at about 0.405, and a destructable at 0.4 (Hive "Game
// & Editor — Facts Megathread", fact 45, measured with a probe map on Reforged 3.0.x). Nothing
// in the install states either number: they are the engine's own, which is why they live here
// and not in gameplayConstants.ts (that file mirrors MiscGame/MiscData/Blizzard.j).
//
// Reforged's own Blizzard.j shows why it matters: `IsUnitAliveBJ` is `BlzUnitIsAlive(u)` — the
// engine's answer, the threshold — while `IsUnitDeadBJ` is still `GetUnitState(u,
// UNIT_STATE_LIFE) <= 0`. The two only agree because the engine never leaves a unit standing
// below the threshold: whatever takes a unit under it kills it there and then. So the sim kills
// at `unitLifeDead`, `kill` puts what is left of the life to 0, and from then on "alive" is
// still `hp > 0` everywhere else in the code.

/** A unit is dead below this much life (fact 45). */
export const UNIT_DEATH_LIFE = 0.405;
/** A destructable is dead at this much life or less (fact 45: "a destructable dies at 0.4"). */
export const DESTRUCTABLE_DEATH_LIFE = 0.4;

const UNIT_DEATH_F32 = Math.fround(UNIT_DEATH_LIFE);

/**
 * Is a unit with `life` of `maxLife` dead?
 *
 * The probe's two measurements pin the expression down, and a plain `life < 0.405` matches
 * neither: `SetWidgetLife(u, 0.405)` KILLS a 420-hp Footman but NOT a 650-hp Paladin, while
 * 0.4049 kills both. The threshold therefore depends on the unit's MAXIMUM, and the simplest
 * model that reproduces both is the engine holding life in single precision at the scale of
 * that maximum — as `max − damage taken` — and comparing it against 0.405f:
 *
 *     420 − (420 − 0.405) in float32 = 0.40499878  <  0.405f  → dead
 *     650 − (650 − 0.405) in float32 = 0.40502930  ≥  0.405f  → alive
 *     … − (… − 0.4049)               = 0.40490723 / 0.40490723 → both dead
 *
 * It is OUR model, fitted to those two observations; what is certain is only that the line sits
 * at 0.405 and moves by a float32 step with the maximum. Deterministic (Math.fround), so a
 * replay, a save and every LAN peer agree on every death.
 */
export function unitLifeDead(life: number, maxLife: number): boolean {
  // The ordinary answer (and NaN): half a point of life is over the line for any maximum under
  // 2^22, where a float32 step is still a quarter of a point.
  if (!(life < 0.5)) return false;
  if (life <= 0) return true;
  const max = Math.fround(Math.max(maxLife, life));
  return Math.fround(max - Math.fround(max - Math.fround(life))) < UNIT_DEATH_F32;
}

/** Is a destructable with `life` dead (fact 45)? */
export function destructableLifeDead(life: number): boolean {
  return life <= DESTRUCTABLE_DEATH_LIFE;
}
