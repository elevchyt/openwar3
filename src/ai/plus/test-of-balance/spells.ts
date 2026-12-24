import type { SimUnit } from "../../../sim/world";

// Computer+ on Test of Balance — WHO A SPELL IS FOR. The shared caster's read of a fight is a melee
// game's (plus/targeting.ts): a nuke goes on whatever it can finish, because a body removed is a body
// removed. Against a wave that is a Finger of Death on something the next arrow would have killed. The
// developer's rule for this map (2026-12-24): nothing on an enemy under a tenth of its life, nothing
// on one that is weak beside the rest of them, and the strong ones and the spellcasters that still
// have mana first. Every number but the developer's two (10 %, 30 %) is OURS.

type Body = Pick<SimUnit, "hp" | "maxHp" | "mana" | "maxMana">;

/** Under this share of its life a target is left to the weapons. */
export const NEARLY_DEAD = 0.1;
/** A SPELLCASTER is one with more than this share of its mana left. */
export const LIVE_MANA = 0.3;
/** Weak: less than this share of the strongest one's life. */
const WEAK = 0.4;
/** What a spell takes, for one whose damage cannot be read. */
const USUAL_BLOW = 400;

export const liveCaster = (t: Body): boolean => t.maxMana > 0 && t.mana / t.maxMana > LIVE_MANA;

const strongest = (foes: readonly Body[]): number => foes.reduce((m, f) => Math.max(m, f.maxHp), 1);

/** Is it as good as dead? Not a BOSS at a tenth, whose tenth is more than the spell takes and more
 *  than anything else about has. */
export function nearlyDead(t: Body, foes: readonly Body[], blow = 0): boolean {
  if (t.hp / Math.max(1, t.maxHp) >= NEARLY_DEAD) return false;
  return t.hp < (blow || USUAL_BLOW) || foes.some((f) => f !== t && f.hp > t.hp);
}

/** Would a single-target spell be WASTED on `t`? `foes`: who else the caster could turn it on. */
export function wastedOn(t: Body, foes: readonly Body[], blow = 0): boolean {
  if (nearlyDead(t, foes, blow)) return true;
  return !liveCaster(t) && t.maxHp < strongest(foes) * WEAK;
}

/** How much a spell wants `t`: the strongest of them, a caster with mana almost twice over, and one
 *  already half dead less than a fresh one. */
export function spellWorth(t: Body, foes: readonly Body[]): number {
  const left = t.hp / Math.max(1, t.maxHp);
  return (0.3 + t.maxHp / Math.max(strongest(foes), t.maxHp)) * (liveCaster(t) ? 1.8 : 1) * (0.5 + Math.min(0.5, left));
}
