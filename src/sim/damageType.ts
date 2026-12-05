// The damage TYPE of a blow — common.j's `damagetype`, by the index its own constant converts
// (`DAMAGE_TYPE_FIRE = ConvertDamageType(8)`), which is what a script's `UnitDamageTarget`
// passes and what `BlzGetEventDamageType` / `BlzSetEventDamageType` read and write.
//
// It is NOT the attack type. The attack type (`AttackType`, the damage table's row) grades a
// blow against the target's armour CLASS; the damage type decides which of the target's
// defences apply to it at all — its armour VALUE, its spell immunity, a Banish. The rules are
// measured, not documented anywhere in the install: each one cites the Hive "Game & Editor —
// Facts Megathread" fact it comes from, probed on Reforged 3.0.x (the behaviour we lift every
// version to).

/** common.j's `damagetype` indices (Scripts\common.j, `ConvertDamageType(n)`). */
export enum DamageType {
  Unknown = 0,
  Normal = 4,
  Enhanced = 5,
  Fire = 8,
  Cold = 9,
  Lightning = 10,
  Poison = 11,
  Disease = 12,
  Divine = 13,
  Magic = 14,
  Sonic = 15,
  Acid = 16,
  Force = 17,
  Death = 18,
  Mind = 19,
  Plant = 20,
  Defensive = 21,
  Demolition = 22,
  SlowPoison = 23,
  SpiritLink = 24,
  ShadowStrike = 25,
  Universal = 26,
}

/** Does the target's armour VALUE reduce a script blow of this type? Only DAMAGE_TYPE_NORMAL:
 *  "from UnitDamageTarget, armour reduces only DAMAGE_TYPE_NORMAL; every other damage type
 *  ignores armour" (fact 35). The armour CLASS (the damage table) is the attack type's, and
 *  applies whatever the damage type. */
export function armourReduces(damageType: number): boolean {
  return damageType === DamageType.Normal;
}
