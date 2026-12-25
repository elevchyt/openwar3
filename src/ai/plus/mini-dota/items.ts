import type { AbilityDef } from "../../../data/abilities";
import { PrimaryAttribute } from "../../../data/enums";
import type { ItemDef } from "../../../data/items";

// Computer+ on Mini Dota — WHAT SUITS A HERO on the shelves, and what a carried item is for.
//
// The six copies sell six different catalogues, in three languages (0.49's tooltips are Russian,
// 5.33's partly Spanish), so an item is never known by its id and never by its words. It is known by
// what it DOES: the abilities it carries, by their base `code` and the number in their own columns —
// the same reading the sim applies them by (`SimWorld.itemBonuses`). Belt of Giant Strength is an
// `AIab` with six in the strength column in every copy of the map, whatever it is called.
//
// The brief: items that FIT the hero — strength, agility, intelligence. So everything below is one
// question, "what is this point worth to THAT hero", asked of each of its abilities. The exchange
// rates are ours; the shape under them is the game's: an attribute point is worth far more to the
// hero whose primary it is (it is also his damage), armour and life to the one who stands in front,
// attack speed to the one who lives off his attack, mana to the one who lives off his spells.

/** What a hero is, as far as a shelf is concerned. */
export interface Fit {
  readonly primary: PrimaryAttribute;
  readonly ranged: boolean;
}

type Weights = readonly [str: number, agi: number, int: number];
const pick = (w: Weights, p: PrimaryAttribute): number =>
  p === PrimaryAttribute.Intelligence ? w[2] : p === PrimaryAttribute.Agility ? w[1] : w[0];

const num = (def: AbilityDef, i: number): number => {
  const v = def.levelData[0]?.data[i];
  return v === undefined || Number.isNaN(v) ? 0 : v;
};

/** What one POINT of a measured bonus is worth to a strength / agility / intelligence hero. */
const PER_POINT: Readonly<Record<string, { of(d: AbilityDef): number; w: Weights }>> = {
  AIat: { of: (d) => num(d, 0), w: [1.0, 1.5, 0.45] }, // attack damage
  AIas: { of: (d) => num(d, 0) * 100, w: [0.55, 1.1, 0.2] }, // attack speed, per cent
  AIde: { of: (d) => num(d, 0), w: [3.2, 2.2, 1.8] }, // armour
  AIml: { of: (d) => num(d, 0), w: [0.1, 0.06, 0.07] }, // life
  AImm: { of: (d) => num(d, 0), w: [0.015, 0.01, 0.06] }, // mana
  Arel: { of: (d) => num(d, 0), w: [2.6, 1.8, 1.5] }, // life a second
  AIrm: { of: (d) => num(d, 0) * 100, w: [0.05, 0.04, 0.22] }, // mana regeneration, per cent
  AIms: { of: (d) => num(d, 0), w: [0.3, 0.3, 0.3] }, // movement speed
};

/** The attribute item, `AIab` (or `Aamk`, the same row): agility, intelligence, strength in columns A, B, C. */
const ATTRIBUTE: Readonly<Record<"str" | "agi" | "int", Weights>> = {
  str: [3.4, 1.4, 1.3], agi: [1.3, 3.4, 0.8], int: [0.6, 0.6, 3.4],
};

/** What having one of these AT ALL is worth — the passives whose worth is not a sum of points, and
 *  the buttons. Only the first of a kind counts: none of them stacks with itself. */
const FLAT: Readonly<Record<string, Weights>> = {
  // For a hero that fights with its weapon.
  AIva: [14, 24, 1], AUav: [12, 18, 4], AIpv: [12, 18, 1], AOcr: [14, 26, 1], AHbh: [20, 20, 1],
  AIsb: [12, 16, 4], AIfb: [10, 16, 4], AIob: [12, 18, 5], AIcb: [12, 20, 4], AIpb: [8, 14, 4], Aven: [6, 12, 2],
  AIcf: [18, 5, 1],
  // For one that is hit.
  AEev: [16, 16, 8], AIsr: [12, 9, 11], ANss: [16, 14, 18], AHad: [12, 8, 7],
  // For one that casts.
  AHab: [4, 4, 16], AOhx: [12, 10, 28], Aply: [12, 10, 26], ANfd: [8, 8, 26], AOcl: [10, 10, 26], AEbl: [16, 18, 20],
  AIbk: [16, 18, 20],
  // For the side.
  AOae: [7, 8, 6], AUau: [6, 5, 6], AEar: [3, 8, 2], AOac: [7, 8, 1], AEah: [5, 2, 1], Aakb: [7, 8, 1],
};

/** Passives whose worth comes off a weapon's swing: worth nothing much to a ranged hero, because the
 *  game gives them to melee attackers only (`AUav`'s own "melee" and Cleave's) or at his feet. */
const MELEE_ONLY: ReadonlySet<string> = new Set(["AUav", "AIcf", "AHbh"]);

/** An item that is spent or pressed and never worn: summons, wards, couriers, scouts, mines, the
 *  traps of a shelf. Nothing here is bought by its worth — the two healings are (`sipOf`), the rest
 *  a lane hero does without. */
const NOT_GEAR: ReadonlySet<string> = new Set(["AIfs", "Aeye", "AItb", "Amec", "Aret", "AIpm", "AIgo", "ANtm", "AIil", "AIsh", "AIrd", "AIrs", "AUin", "AIvi", "AIsa", "AIfa"]);

/** The tomes: eaten on the spot (`powerup`), and worth the attribute they give for good. */
const TOME: Readonly<Record<string, Weights>> = { AIsm: ATTRIBUTE.str, AIam: ATTRIBUTE.agi, AIim: ATTRIBUTE.int, AIxm: [5.3, 5.4, 5.5], AIlm: [20, 20, 20] };

/** A Tome of Experience (`AIem`), a point of fit for this many of its points: five of 1.4.3's are
 *  about the Tome of Power's one level (`AIlm`) in the middle of a game. */
const XP_PER_POINT = 20;

/** Does it teach — is it nothing to a hero at the level cap? */
export const teaches = (def: ItemDef, code: CodeOf): boolean => def.abilities.some((id) => { const c = code(id)?.code; return c === "AIlm" || c === "AIem"; });

/** Lumber off a shelf — the second currency, which the big items cost one to four of. */
export const isLumber = (def: ItemDef, code: CodeOf): boolean => def.powerup && def.abilities.some((id) => code(id)?.code === "AIlu");

export type CodeOf = (abilityId: string) => AbilityDef | undefined;

/** Which of the kinds that count once does this item hold? (`held` below is the union over a bag.) */
export function kindsOf(def: ItemDef, code: CodeOf): string[] {
  const out: string[] = [];
  for (const id of def.abilities) {
    const d = code(id);
    if (!d) continue;
    if (FLAT[d.code] || d.code === "AIms") out.push(d.code);
  }
  return out;
}

/**
 * WHAT AN ITEM IS WORTH TO THIS HERO, in points of fit — 0 when it is nothing to him.
 *
 * `held` is every once-only kind the hero already wears: a second pair of boots moves nobody faster
 * (`MoveSpeedBonusesStack` is 0) and a second crit or orb adds nothing, so they count once.
 */
export function worth(def: ItemDef, fit: Fit, code: CodeOf, held: ReadonlySet<string>): number {
  let v = 0;
  const seen = new Set(held);
  for (const id of def.abilities) {
    const d = code(id);
    if (!d) continue;
    if (NOT_GEAR.has(d.code)) return 0;
    const c = d.code;
    if (c === "AIab" || c === "Aamk") {
      v += num(d, 2) * pick(ATTRIBUTE.str, fit.primary) + num(d, 0) * pick(ATTRIBUTE.agi, fit.primary) + num(d, 1) * pick(ATTRIBUTE.int, fit.primary);
      continue;
    }
    if (def.powerup && c === "AIem") { v += num(d, 0) / XP_PER_POINT; continue; }
    if (def.powerup && TOME[c]) { v += Math.max(1, num(d, 0), num(d, 1), num(d, 2)) * pick(TOME[c], fit.primary); continue; }
    const p = PER_POINT[c];
    if (p) {
      if (c === "AIms") {
        if (seen.has(c)) continue;
        seen.add(c);
      }
      v += p.of(d) * pick(p.w, fit.primary);
      continue;
    }
    const f = FLAT[c];
    if (!f || seen.has(c)) continue;
    seen.add(c);
    v += pick(f, fit.primary) * (fit.ranged && MELEE_ONLY.has(c) ? 0.25 : 1);
  }
  return v;
}

/**
 * The share of an item's worth that comes from its hero's OWN attribute rather than another's — what
 * keeps "fits the hero" a rule and not a tendency. An item that is nothing but attributes must give
 * the hero his primary (a Robe of the Magi is refused to a Blademaster however cheap it is); one
 * that gives no attribute at all is judged by its worth alone.
 */
export function suits(def: ItemDef, fit: Fit, code: CodeOf): boolean {
  let own = 0;
  let other = 0;
  for (const id of def.abilities) {
    const d = code(id);
    if (!d) continue;
    const tome = def.powerup ? d.code : "";
    const [agi, int, str] = d.code === "AIab" || d.code === "Aamk" ? [num(d, 0), num(d, 1), num(d, 2)]
      : tome === "AIxm" ? [1, 1, 1] : tome === "AIam" ? [1, 0, 0] : tome === "AIim" ? [0, 1, 0] : tome === "AIsm" ? [0, 0, 1] : [0, 0, 0];
    own += pick([str, agi, int], fit.primary);
    other += str + agi + int - pick([str, agi, int], fit.primary);
  }
  return own > 0 || other <= 0;
}

// --- the two healings ---------------------------------------------------------------------------

/** A drink: `slow` is the salve and the clarity (`AIrg`), which pour over half a minute and STOP the
 *  moment the drinker is hit; the rest (`AIhe`, `AIma`, `AIre`) are paid at the press. */
export interface Drink { readonly hp: number; readonly mana: number; readonly slow: boolean; readonly seconds: number }

/**
 * Is this something to drink, and what does it give? By ability, as everywhere; a charge is required,
 * because the same `AIrg` row sits on 1.4.3's Boots of Strength as the dummy behind "switch active
 * bonus" and no boot was ever drunk.
 */
export function drinkOf(def: ItemDef, code: CodeOf): Drink | null {
  if (def.charges <= 0 || def.powerup) return null;
  for (const id of def.abilities) {
    const d = code(id);
    if (!d) continue;
    const a = num(d, 0);
    const b = num(d, 1);
    switch (d.code) {
      case "AIrg": return a > 0 || b > 0 ? { hp: a, mana: b, slow: true, seconds: d.levelData[0]?.duration ?? 0 } : null;
      case "AIhe": return { hp: a, mana: 0, slow: false, seconds: 0 };
      case "AIma": return { hp: 0, mana: a, slow: false, seconds: 0 };
      case "AIre": return { hp: a, mana: b, slow: false, seconds: 0 };
    }
  }
  return null;
}

/** A salve or a clarity off a shelf: the cheap slow drinks, told apart by what they pour. */
export const isSalve = (def: ItemDef, code: CodeOf): boolean => { const d = drinkOf(def, code); return !!d && d.slow && d.hp > 0; };
export const isClarity = (def: ItemDef, code: CodeOf): boolean => { const d = drinkOf(def, code); return !!d && d.slow && d.hp <= 0 && d.mana > 0; };

// --- the rest of the buttons --------------------------------------------------------------------

/** What pressing a carried item is for. */
export type Press = "blink" | "enemy" | "around" | "save" | "boost" | "summon";

const PRESS: Readonly<Record<string, Press>> = {
  AEbl: "blink", AIbk: "blink",
  AOhx: "enemy", Aply: "enemy", ANfd: "enemy", AOcl: "enemy", Acyc: "enemy", AHtb: "enemy", Aprg: "enemy", Aens: "enemy",
  AHtc: "around", AOws: "around", AUhp: "around",
  AIvu: "save", AHds: "save", Aams: "save",
  AIda: "boost", AIsa: "boost", AIsp: "boost", Aroa: "boost", AIxs: "boost", Absk: "boost", Ablo: "boost",
  AIfs: "summon",
};

export function pressOf(def: ItemDef, code: CodeOf): { use: Press; ability: AbilityDef } | null {
  for (const id of def.abilities) {
    const d = code(id);
    const use = d ? PRESS[d.code] : undefined;
    if (d && use) return { use, ability: d };
  }
  return null;
}
