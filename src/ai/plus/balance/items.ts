import type { ItemDef } from "../../../data/items";
import { plain } from "./map";
import type { Build } from "./rewards";

// Computer+ on Test of Balance — WHAT TO BUY at the pillar, and what a carried item is.
//
// Between two days the pillar is a shop (`Trig_waves_Actions`, "Round Ends"): three cheap stackable
// items out of `udg_Draft_item_options1`, one from each of the four dearer pools, sometimes a tome,
// "Repair Pillar" and "Reroll Items" — all put on its shelves with `AddItemToStockBJ` and taken off
// again when the next day starts. Which ones is a roll, and the pools are rewritten every release
// (v1.30 dropped eleven of v1.24's items and added as many), so an item is valued by what its own
// NAME and TOOLTIP say it does — the same words a person reads on the shelf.
//
// Every weight is OURS; the two facts under them are the map's:
//  - A stackable joins the one already carried (`Item_Stack`: thirteen item types whose bonus is
//    `n × charges`), so a second Shimmerglaze Roast costs no slot and heals 100 more.
//  - A hero starts with a Shimmerglaze Roast and a Vial of Mana (`Nick_Monitor_Heroes`), neither of
//    which is used up by being used — the roast puts its charge back (`Item_Used`), the vial is an
//    Artifact — so they are never sold and never the slot a new item is traded for.

/** What an item is FOR, read off the ability code it carries (docs/items.md: an item's behaviour is
 *  its ability's base `code`, never the item). */
export type Consumable = "heal" | "mana";

/** Shimmerglaze Roast is `A0OB` on `AIhx`, whose code is `AIhe`; the Vial of Mana is `AIm1` and the
 *  Acorn `A0OJ` on `AIm2`, both code `AIma` (Units\AbilityData.slk). */
const HEAL_CODES: ReadonlySet<string> = new Set(["AIhe"]);
const MANA_CODES: ReadonlySet<string> = new Set(["AIma"]);

export function consumableOf(def: ItemDef, codeOf: (abilityId: string) => string | undefined): Consumable | null {
  for (const id of def.abilities) {
    const code = codeOf(id);
    if (code && HEAL_CODES.has(code)) return "heal";
    if (code && MANA_CODES.has(code)) return "mana";
  }
  return null;
}

/** The pillar's two SERVICES, which are bought and never carried — by name, since both are custom
 *  items (`I04B` "Repair Pillar", `I040` "Reroll Items") whose ids a later version need not keep. */
export const isRepair = (def: ItemDef): boolean => /repair pillar/i.test(plain(def.name));
export const isReroll = (def: ItemDef): boolean => /reroll/i.test(plain(def.name));

const TASTE: ReadonlyArray<{ re: RegExp; w: Record<Build, number> }> = [
  { re: /all (attributes|stats)/i, w: { bruiser: 1.1, striker: 1.1, caster: 1.1, summoner: 1.1 } },
  { re: /strength/i, w: { bruiser: 1.3, striker: 0.5, caster: 0.25, summoner: 0.3 } },
  { re: /agility/i, w: { bruiser: 0.45, striker: 1.3, caster: 0.2, summoner: 0.2 } },
  { re: /intelligence/i, w: { bruiser: 0.2, striker: 0.2, caster: 1.3, summoner: 1.1 } },
  { re: /armor|damage (taken|reduc)|block/i, w: { bruiser: 1.2, striker: 0.7, caster: 0.6, summoner: 0.6 } },
  { re: /hit points|health|\bhp\b|life regen/i, w: { bruiser: 1.2, striker: 0.75, caster: 0.7, summoner: 0.7 } },
  { re: /life ?steal|vampiric/i, w: { bruiser: 0.9, striker: 1.2, caster: 0.1, summoner: 0.1 } },
  { re: /attack speed|attack rate|attack cooldown/i, w: { bruiser: 0.7, striker: 1.3, caster: 0.1, summoner: 0.1 } },
  { re: /attack damage|bonus damage|base damage|\bdamage\b|critical|cleav/i, w: { bruiser: 0.7, striker: 1.2, caster: 0.2, summoner: 0.2 } },
  { re: /spell damage|spell power|ability damage/i, w: { bruiser: 0.1, striker: 0.1, caster: 1.4, summoner: 0.5 } },
  { re: /cooldown/i, w: { bruiser: 0.3, striker: 0.3, caster: 1.1, summoner: 0.8 } },
  { re: /mana/i, w: { bruiser: 0.15, striker: 0.15, caster: 1.0, summoner: 0.9 } },
  { re: /summon|minion/i, w: { bruiser: 0.1, striker: 0.1, caster: 0.3, summoner: 1.5 } },
  { re: /movement speed|move speed/i, w: { bruiser: 0.4, striker: 0.5, caster: 0.5, summoner: 0.5 } },
];

/**
 * How well an item suits a build — 0 (says nothing this build wants) up to about 2. The best single
 * match counts whole and every other match a third, so an item that does two things a build wants
 * beats one that does one, without a long tooltip winning on its length.
 */
export function itemTaste(def: ItemDef, build: Build): number {
  const text = `${plain(def.name)} ${plain(def.description)}`;
  // An item that works through the hero's SUMMONS is a summoner's alone (the developer, 2026-12-16:
  // the Battle Standard's +24 Agility and "attack cooldown" read as a striker's item otherwise).
  if (build !== "summoner" && summonSupport(def)) return 0;
  const hits: number[] = [];
  for (const t of TASTE) if (t.re.test(text)) hits.push(t.w[build]);
  if (!hits.length) return 0.35; // unreadable: worth a little, as an unreadable reward is
  hits.sort((x, y) => y - x);
  return hits[0] + hits.slice(1).reduce((s, h) => s + h / 3, 0);
}

/**
 * Does the item make the hero's OWN summons better — "attack cooldown of summoned units" (Battle
 * Standard), "Summons Damage: +10" (Dog Food), "Your Summoned units deal…" (Blue Flag)? Read off the
 * tooltip (1.57's words). NOT an item that summons something itself ("Summons a Doom Guard") nor one
 * that hurts an enemy's ("500 bonus damage to summoned units"): anybody may want those.
 */
export function summonSupport(def: ItemDef): boolean {
  const text = `${plain(def.description)} ${plain(def.tip ?? "")}`;
  return /\b(of|gives|your|friendly)\s+summon|\bsummons?\s+damage|summoned units? you control/i.test(text);
}

/** What an item is worth to a build: its taste, scaled by what the map charges for it — the price is
 *  the one statement of an item's size that every version of the map makes. */
export const itemWorth = (def: ItemDef, build: Build): number => itemTaste(def, build) * Math.pow(Math.max(def.gold, 50), 0.8);

/** The least taste a build buys at all. Below it the gold is better kept for the next shelf. */
export const BUY_TASTE = 0.9;

/**
 * How many charges of the roast a hero wants by a given day. One heals 100 (`A0OB`: `Ihpg` =
 * 100 × level, the level being the stack — `Item_Stack`), and a hero's life grows with every day,
 * so the stack grows with it: one more every third day, to ten. OURS.
 */
export const roastGoal = (wave: number): number => Math.min(10, 2 + Math.floor(Math.max(0, wave) / 3));
/**
 * …and of the mana stackable (the Acorn — 100 mana a charge in 1.57, `Change_Item_Description`) for
 * a build that spends mana. A CASTER leans on it hardest (the developer, 2026-12-16: "prefer buying
 * acorns and stacking them"): two from the start and one more every second day, to twelve; a
 * summoner the old, slower curve. OURS.
 */
export const manaGoal = (wave: number, build: Build): number => {
  const w = Math.max(0, wave);
  if (build === "caster") return Math.min(12, 2 + Math.floor(w / 2));
  return build === "summoner" ? Math.min(6, 1 + Math.floor(w / 5)) : 0;
};

/** Does a charge of this item join the one already carried — by its data, or by its tooltip's own
 *  "Stackable." (1.57's Shadow Orb Fragment stacks through the map's own code, not `Item_Stack`). */
export const stacks = (def: ItemDef): boolean => def.stackMax > 1 || /\bstackable\b/i.test(plain(def.description));

/**
 * The SPELL-DAMAGE stackable — the Shadow Orb Fragment, +5 % spell damage a charge (1.57 STRING 943;
 * `udg_spelldamage += 0.05 × charges`). Read by what it DOES, as every item here is: a stack whose
 * words are about spell damage.
 */
export const isSpellStack = (def: ItemDef): boolean =>
  stacks(def) && /spell damage|spell power|ability damage/i.test(`${plain(def.name)} ${plain(def.description)}`);

/** How many fragments a build wants by a given day: a caster keeps buying them (the developer's ask
 *  beside the Acorn's), a summoner a few. OURS. */
export const spellStackGoal = (wave: number, build: Build): number => {
  const w = Math.max(0, wave);
  if (build === "caster") return Math.min(20, 2 + w);
  return build === "summoner" ? Math.min(6, 1 + Math.floor(w / 3)) : 0;
};
