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

import { AttackType } from "../data/enums";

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

/** The damage types a spell-immune unit takes nothing from (fact 49): "fire, cold, lightning,
 *  divine, magic, sonic, force, death, mind, plant, defensive; nor … Spirit Link and Shadow
 *  Strike". Everything else — NORMAL, ENHANCED, the poisons, ACID, DEMOLITION, UNIVERSAL —
 *  hits it, which is why it is a list and not "everything but NORMAL". */
const SPELL_IMMUNE_TYPES: ReadonlySet<number> = new Set([
  DamageType.Fire, DamageType.Cold, DamageType.Lightning, DamageType.Divine, DamageType.Magic,
  DamageType.Sonic, DamageType.Force, DamageType.Death, DamageType.Mind, DamageType.Plant,
  DamageType.Defensive, DamageType.SpiritLink, DamageType.ShadowStrike,
]);

/** Does a spell-immune target take NOTHING from a script blow of this damage and attack type?
 *  The damage types above, "nor anything of ATTACK_TYPE_MAGIC" whatever its damage type (fact
 *  49) — common.j's ATTACK_TYPE_MAGIC is our `AttackType.Magic` (data/unitFieldCodes.ts
 *  ATTACK_TYPES; the crossed pair is NORMAL/MELEE, not this one). */
export function spellImmunityBlocks(damageType: number, attackType: AttackType): boolean {
  return attackType === AttackType.Magic || SPELL_IMMUNE_TYPES.has(damageType);
}

/** Does a script blow of this attack and damage type touch a BANISHED (ethereal) unit at all
 *  (fact 38)? "ATTACK_TYPE_MAGIC hits with normal/fire/magic/universal damage types;
 *  ATTACK_TYPE_NORMAL (spells) hits with every type but DAMAGE_TYPE_NORMAL; no other attack type
 *  does damage." common.j's ATTACK_TYPE_NORMAL is the editor's SPELLS row — our
 *  `AttackType.Spells` (data/unitFieldCodes.ts ATTACK_TYPES). What does hit takes the ethereal
 *  multiplier on top (`etherealDamageMultiplier`, the file's ×1.66 for exactly these two). */
export function banishAdmits(attackType: AttackType, damageType: number): boolean {
  if (attackType === AttackType.Magic) {
    return damageType === DamageType.Normal || damageType === DamageType.Fire ||
      damageType === DamageType.Magic || damageType === DamageType.Universal;
  }
  if (attackType === AttackType.Spells) return damageType !== DamageType.Normal;
  return false;
}

/** Does the target's armour VALUE reduce a script blow of this type? Only DAMAGE_TYPE_NORMAL:
 *  "from UnitDamageTarget, armour reduces only DAMAGE_TYPE_NORMAL; every other damage type
 *  ignores armour" (fact 35). The armour CLASS (the damage table) is the attack type's, and
 *  applies whatever the damage type. */
export function armourReduces(damageType: number): boolean {
  return damageType === DamageType.Normal;
}
