import { armorDamageReduction, damageMultiplier } from "../../../data/gameplayConstants";
import { ArmorType, AttackType } from "../../../data/enums";

// Computer+ on Legion TD — what a lane of fighters is worth against a wave (docs/legion-td-ai.md).
//
// A wave in this version of the map is a CROWD: a hundred Crabs of 100 hit points at level 1, a
// hundred Murlocs of 170 at level 2, a hundred Scorpions of 250 at level 3. Against a crowd, a
// LANE has a worth that its fighters do not have one by one, and the first observed matches
// showed how much it matters: two Steamrollers (650 gold of the toughest siege in the hand) died
// with 61 Crabs still standing, while four Wandigoos and three Protons (660 gold) killed all
// hundred. Pricing each fighter alone (damage × life, what an army is priced by elsewhere in
// Computer+) bought the Steamrollers.
//
// The lane is priced by Lanchester's square law instead, the classic aggregate model of two
// groups that fight at once: a side's strength is its rate of killing times its life, both SUMMED
// over the group — (Σ creeps killed a second) × (Σ effective hit points). It is superadditive, so a
// fifth body is worth more than the first, and it is balanced, so a lane with life to spare values
// killing and a lane that kills fast values life. Against sixteen observed level-1 lanes it ranks
// what leaked and what held with a Spearman correlation of 0.69; a step-by-step simulation of the
// fight (room round each body, the front before the ranged line) managed 0.06 and was taken out.
//
// The two sums are read through the wave: a kill is hits-to-a-kill rounded UP (a 140 blow on a
// 100-hp creep kills one, as a 120 one does) times the cooldown, through the map's own damage
// table against the wave's armour; life is hit points through the fighter's armour against the
// wave's kind of blow. Spells and auras are not priced: nothing in the data says what one is worth.

/** A wave, as the script announces it ("100 Murlocs (170 hp, 10.0-14.0 Normal attack [0.90 as], 3
 *  Unarmored armor …)"). */
export interface WaveModel {
  count: number;
  hp: number;
  /** One creep's damage a second, before anybody's armour. */
  dps: number;
  attack: AttackType | null;
  armor: ArmorType | null;
  armorValue: number;
}

/** A fighter's numbers, off its unit row. */
export interface FighterModel {
  hp: number;
  armor: number;
  armorType: ArmorType;
  attackType: AttackType;
  /** Average damage of one blow, and seconds between blows. */
  damage: number;
  cooldown: number;
  ranged: boolean;
}

/** A lane's two sums. */
export interface LaneSums {
  /** Creeps of this wave killed a second. */
  kills: number;
  /** Effective hit points against this wave's blow. */
  life: number;
}

/** The wave a level is priced against before the script has described it — level 1, whose
 *  description comes with the level rather than before it. Ours: level 1 of 11.5 as it printed
 *  ("100 Crabs (100 hp, 7.0-9.0 Piercing attack [0.90 as], 3 Unarmored armor"), each level after it
 *  ~35 % harder. */
export function defaultWave(level: number): WaveModel {
  const k = Math.pow(1.35, Math.max(0, level - 1));
  return { count: 100, hp: 100 * k, dps: (8 / 0.9) * k, attack: AttackType.Pierce, armor: ArmorType.None, armorValue: 3 };
}

/** Seconds a fighter takes to kill one creep: hits to a kill rounded UP (overkill is wasted) times
 *  its cooldown. */
export function killEvery(f: FighterModel, wave: WaveModel): number {
  const blow = f.damage * (wave.armor !== null ? damageMultiplier(f.attackType, wave.armor) : 1) * (1 - armorDamageReduction(wave.armorValue));
  return blow > 0 && f.cooldown > 0 ? Math.ceil(wave.hp / blow - 1e-6) * f.cooldown : Infinity;
}

/** A fighter's life through its own armour against the wave's kind of blow. */
export function effectiveLife(f: FighterModel, wave: WaveModel): number {
  const taken = (wave.attack !== null ? damageMultiplier(wave.attack, f.armorType) : 1) * Math.max(0.05, 1 - armorDamageReduction(f.armor));
  return f.hp / Math.max(0.01, taken);
}

/** One fighter's share of the two sums. */
export function fighterSums(f: FighterModel, wave: WaveModel): LaneSums {
  return { kills: 1 / killEvery(f, wave), life: effectiveLife(f, wave) };
}

/** A lane's two sums. */
export function laneSums(fighters: readonly FighterModel[], wave: WaveModel): LaneSums {
  let kills = 0;
  let life = 0;
  for (const f of fighters) {
    const s = fighterSums(f, wave);
    kills += s.kills;
    life += s.life;
  }
  return { kills, life };
}

/** The lane's strength against the wave: (Σ kills a second) × (Σ effective life). */
export function laneStrength(s: LaneSums): number {
  return s.kills * s.life;
}

/** What adding `add` and taking away `drop` (an upgrade swaps one fighter for another) does to a
 *  lane's strength. */
export function strengthGain(lane: LaneSums, add: LaneSums, drop: LaneSums | null = null): number {
  const kills = lane.kills + add.kills - (drop?.kills ?? 0);
  const life = lane.life + add.life - (drop?.life ?? 0);
  return kills * life - laneStrength(lane);
}
