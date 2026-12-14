// WHERE A SHOP'S WARES SIT on the 4×3 command card (slot = column + row × 4).
//
// A ware's `Buttonpos` (Units\ItemFunc.txt) is a preference and not an address: two buttons asking
// for one cell is ordinary, and the one that was there FIRST keeps it. Read off the real client
// (the developer's screenshot of Test of Balance v1.30, 2026-12-14), whose script stocks its Sacred
// Pillar one `AddItemToStock` at a time (`Trig_waves_Actions`):
//
//  - the shop's OWN ABILITY was there before any of it: Essence of Blight (a Replenish, `[Arpl]
//    Buttonpos=0,2`) keeps the bottom-left corner, and the Tome that asks for 0,2 (`[tint]` and its
//    two sisters, in the map's data) sits beside it at 1,2;
//  - a Vampiric Potion, which names no cell, is stocked before an Acorn, which names 0,0 — and the
//    potion is at 0,0 and the Acorn at 1,0. A newcomer does not evict what is already seated, not
//    even from the cell the newcomer names and the other never asked for;
//  - four wares that all ask for 0,1 fill the second row in the order they came.
//
// The shop TYPE's own list (`Sellitems`) is the exception that is not one: those are all put out
// together, so nobody was first, and there the wares that name a cell are seated before those that
// name none. Three of the Goblin Merchant's eleven (Boots of Speed, Scroll of Protection, Potion of
// Invisibility) declare no `Buttonpos` and fill the holes the other eight leave; seated in list
// order the Boots would take the Circlet's 0,0.
//
// Whoever loses takes the first free cell; a ware with none left is off the card.

const SLOTS = 12;

export interface ShopShelf {
  /** The wares in the order they were put out, each with its own cell or -1 for none. */
  readonly wares: ReadonlyArray<{ readonly id: string; readonly want: number }>;
  /** How many of them, from the front, are the shop type's own list. */
  readonly listed: number;
  /** The cells no ware may take: the shop's abilities, and Cancel while it has a queue. */
  readonly held: Iterable<number>;
  /** Where each ware was the last time this shelf was drawn: one that has not left stays where it is
   *  when another sells out and goes. Ours — nothing measured says what the game does there. */
  readonly was?: ReadonlyMap<string, number>;
}

/** Each ware's slot. One the card has no room for is not in the answer. */
export function shopWareSlots({ wares, listed, held, was }: ShopShelf): Map<string, number> {
  const taken = new Set<number>(held);
  const out = new Map<string, number>();
  const named = (w: number): boolean => w >= 0 && w < SLOTS;
  const seat = ({ id, want }: { id: string; want: number }): void => {
    if (out.has(id)) return;
    let s = want;
    if (!named(s) || taken.has(s)) {
      s = 0;
      while (s < SLOTS && taken.has(s)) s++;
    }
    if (s >= SLOTS) return;
    taken.add(s);
    out.set(id, s);
  };
  for (const { id } of wares) {
    const s = was?.get(id);
    if (s !== undefined && !taken.has(s)) {
      taken.add(s);
      out.set(id, s);
    }
  }
  const own = wares.slice(0, listed);
  own.filter((w) => named(w.want)).forEach(seat);
  own.forEach(seat);
  wares.slice(listed).forEach(seat);
  return out;
}
