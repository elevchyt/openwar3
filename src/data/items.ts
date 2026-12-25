import { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";
import { SKIN_FILES, backfillStrings, loadProfile } from "./reforgedProfiles";
import { layCustomKeys } from "./customKeys";
import { rowInEdition } from "./edition";
import type { DataSource } from "../vfs/types";
import { decodeGameText } from "../vfs/gameText";

// Item data registry (issue #22). Merges WC3's ItemData.slk (numbers/flags),
// ItemFunc.txt (icon + ground model) and ItemStrings.txt (name/tooltip) into one
// lookup keyed by item id (rawcode, e.g. "ratf" = Claws of Attack +15).
//
// An item's *behaviour* — the stat bonus it grants, the potion it drinks, the
// tome it consumes — lives in the ABILITIES it carries (`abillist`), dispatched
// off the base ability `code` in the sim (world.ts `itemBonuses`/`useItem`/
// `applyPowerup`), exactly like unit spells dispatch off `code`. So this module
// stays pure data; the item ability rows are already loaded by the AbilityRegistry
// (flagged `isItem`). Verified 2026-07 against the real game data (ItemData.slk).

export interface ItemDef {
  id: string; // item rawcode
  name: string;
  description: string; // Ubertip, WC3 markup intact — the long body a shop button or an inventory slot raises
  /** ItemStrings "Description" — the ONE-LINER the info panel prints under the name when the
   *  item is selected ("Increases attack speed."), which is a different string from the Ubertip
   *  ("Increases the attack speed of the Hero by 15% when worn."). SimpleInfoPanel.fdf's
   *  `SimpleItemDescriptionValue` is the frame that shows it. */
  summary: string;
  icon: string; // command-button BLP path (ItemFunc "Art")
  tip: string; // shop-button tooltip TITLE, hotkey already gilded (ItemStrings "Tip")
  hotkey: string; // ItemStrings "Hotkey"
  /** Shop command-card slot (ItemFunc "Buttonpos"), column 0-3 / row 0-2 — or **-1** when the
   *  item names no slot, in which case it takes the first FREE one on the card (see buttonPos). */
  buttonX: number;
  buttonY: number;
  model: string; // ground model (.mdx) shown where the item lies (ItemData "file")
  scale: number; // ground-model scale
  gold: number; // gold cost (buy) / sell base
  lumber: number;
  level: number; // item level (drives random drop tables + camp difficulty)
  classType: string; // Permanent/Charged/Purchasable/Artifact/PowerUp/Miscellaneous/Campaign
  abilities: string[]; // ability ids this item grants (first is the primary)
  charges: number; // `uses` — starting charges (0 = passive/unlimited)
  /** `cooldownid` — the COOLDOWN GROUP. Every item naming the same group shares one clock on
   *  the hero carrying them: use any of them and all of them go on cooldown, which is what
   *  stops a hero with three different healing potions drinking all three at once
   *  (hiveworkshop 323800: "all items in Cooldown Group X will go on cooldown when you use
   *  ANY item from that group"). The field's editor type is `abilCode` and the ids look like
   *  ability codes, but it is only a NAME: four of the groups the stock items use — `AIhe`
   *  (the healing potions), `AIma` (the mana ones), `AIrg` (the regeneration family) and
   *  `Aami` — name no ability in AbilityData.slk at all. So the group says WHO shares the
   *  clock and never how long it runs: the duration is the cooldown of the ability that was
   *  actually pressed (hiveworkshop 323800, and 201233: "the cooldown is getting from the
   *  spell's cooldown"). Every USABLE item in the game names a group; the 39 that leave it
   *  blank are campaign props and the flags, none of which can be pressed. */
  cooldownGroup: string;
  /** `ignoreCD` — "Even though the ability has a cooldown, it will be set to 0 when this is
   *  True. Almost 100% of the time, it's False" (hiveworkshop 98895, All About Items). Exactly
   *  ONE stock item sets it — the Wand of Negation — and its ability `[AIdi]` has `Cool1` = 0
   *  anyway, so nothing in the melee game turns on it; it is honoured for the maps that use it. */
  ignoreCooldown: boolean;
  usable: boolean; // has an active, player-triggered effect (potions, scrolls, wands)
  perishable: boolean; // destroyed when its charges hit 0
  powerup: boolean; // consumed instantly on pickup (tomes, runes, gold) — never stored
  droppable: boolean; // can be dropped / dropped by a creep
  /** `drop` — "Dropped When Carrier Dies" (`idrp` in the object editor). A HERO keeps its
   *  whole inventory through death and revival EXCEPT these: in the stock tables exactly five
   *  items set it — the four capture-the-flag flags (`flag`/`nflg`/`oflg`/`uflg`) and `btst`.
   *  A non-hero carrier scatters everything anyway (SimWorld.dropInventory). */
  dropOnDeath: boolean;
  sellable: boolean; // a shop may sell it (JASS IsItemSellable) — distinct from pawnable
  pawnable: boolean; // sellable back to a shop
  pickRandom: boolean; // eligible to fill a "random item of level N" drop slot
  maxHp: number; // item HP (destructible on the ground; 75 default in WC3)
  // Shop stock (issue #57). WC3 restocks per ITEM, not per shop, and the schedule runs on the
  // GAME clock, not on when the shop was built — so an Arcane Vault raised at minute 10
  // already carries the items whose delay has lapsed. `stockStart` is that delay: 0 for the
  // basics (Scroll of Regeneration), 440 for the Potion of Healing / Town Portal, which is
  // why you cannot rush-buy a TP. `stockRegen` is the seconds to put one more on the shelf,
  // up to `stockMax`.
  stockMax: number;
  stockRegen: number;
  stockStart: number;
  /** `ItemData.slk` `stackMax` — "Stats - Max Stacks" (`ista`), a column 1.31 ADDED: how many
   *  charges one slot of this item may hold. Above zero, an item a unit ACQUIRES pours its charges
   *  into one of the same type it already carries instead of taking a slot (SimWorld.stackOnto).
   *  1.30.4's table has no such column and every stock row in 2.0.4's is 0, so only a map's own
   *  object data ever turns it on — Test of Balance sets it on 68 items. */
  stackMax: number;
}

export class ItemRegistry {
  /** Items eligible for random-drop tables, indexed by level then class. */
  private byLevel = new Map<number, ItemDef[]>();
  // Per-map custom overlay from war3map.w3t (see src/data/objectData.ts), mirroring
  // UnitRegistry: get() checks it first; cleared on map change.
  constructor(private defs: Map<string, ItemDef>, private custom = new Map<string, ItemDef>()) {
    this.rebuildByLevel();
  }
  private rebuildByLevel(): void {
    this.byLevel.clear();
    for (const d of new Map([...this.defs, ...this.custom]).values()) {
      if (!d.droppable || !d.pickRandom) continue;
      const list = this.byLevel.get(d.level) ?? [];
      list.push(d);
      this.byLevel.set(d.level, list);
    }
  }
  get(id: string): ItemDef | undefined {
    return this.custom.get(id) ?? this.defs.get(id);
  }
  has(id: string): boolean {
    return this.custom.has(id) || this.defs.has(id);
  }
  get size(): number {
    return new Set([...this.defs.keys(), ...this.custom.keys()]).size;
  }
  all(): ItemDef[] {
    return [...new Map([...this.defs, ...this.custom]).values()];
  }
  /** The base (install) def for `id`, ignoring the custom overlay. */
  base(id: string): ItemDef | undefined {
    return this.defs.get(id);
  }
  setCustom(id: string, def: ItemDef): void {
    this.custom.set(id, def);
    this.rebuildByLevel(); // a custom droppable/random item joins the drop tables
  }
  clearCustom(): void {
    this.custom.clear();
    this.rebuildByLevel();
  }

  /** ChooseRandomItem / ChooseRandomItemEx (JASS, 7.18) — a random item of a class and
   *  level, drawn from the same "eligible for a random drop" pool the creep drop tables
   *  use (`droppable` + `pickRandom`). `classType` null = any class (ITEM_TYPE_ANY);
   *  `level` < 0 = any level (common.j's documented "-1 for any level"). Null when the
   *  pool is empty — the native then returns 0, as the engine does. */
  chooseRandom(classType: string | null, level: number, rng: () => number): ItemDef | null {
    const pool: ItemDef[] = [];
    for (const [lvl, defs] of this.byLevel) {
      if (level >= 0 && lvl !== level) continue;
      for (const d of defs) if (!classType || d.classType === classType) pool.push(d);
    }
    return pool.length ? pool[Math.floor(rng() * pool.length)] ?? null : null;
  }

  /** Resolve a dropped-item id from a creep's drop set to a concrete item. The id
   *  is either a real item rawcode ("ratf") or a "random item of level N" marker
   *  `Y<class><'I'><level>` (e.g. YkI1) that the World Editor writes for a random
   *  drop — verified against the bundled melee maps. `i`=Permanent, `j`=Charged,
   *  `k`=PowerUp (tomes), `l`=Artifact, `Y…`=any (see RANDOM_CLASS_BY_LETTER).
   *  Returns null (no drop)
   *  when the id is unknown/empty (e.g. the "gold" coins marker we don't drop). */
  resolveDrop(id: string, rng: () => number): ItemDef | null {
    if (!id) return null;
    const direct = this.defs.get(id);
    if (direct) return direct;
    const m = /^Y(.)I(\d)$/.exec(id);
    if (!m) return null;
    const classLetter = m[1];
    const level = parseInt(m[2], 10);
    const wantClass = RANDOM_CLASS_BY_LETTER[classLetter];
    const pool = this.byLevel.get(level);
    if (!pool || !pool.length) return null;
    const filtered = wantClass ? pool.filter((d) => d.classType === wantClass) : pool;
    const use = filtered.length ? filtered : pool; // class pool empty → any item at this level
    return use[Math.floor(rng() * use.length)] ?? null;
  }
}

// Random-drop class-filter letters (the 2nd char of a `Y?I?` marker). The letter is
// `'h' + WC3 item-class index` (Permanent=1, Charged=2, PowerUp=3, Artifact=4), with a
// literal `Y` meaning "any class". Verified by decoding the drop markers across all 161
// bundled maps AND cross-checking each letter's level band against the class inventory:
// `i` (Permanent) spans lv 1-6, `j` (Charged) lv 1-6, `k` (PowerUp = tomes/manuals) is
// overwhelmingly lv 1-2 (the tome band), `l` (Artifact) appears ONLY at lv 7-8. The
// earlier `k`=Purchasable guess was wrong: it silently sent every `YkI1`/`YkI2` slot —
// the single most common drop marker in the game — through the "no items of that class,
// fall back to any" path, diluting tomes out of existence. `k`=PowerUp fixes tome drops.
const RANDOM_CLASS_BY_LETTER: Record<string, string | undefined> = {
  i: "Permanent",
  j: "Charged",
  k: "PowerUp",
  l: "Artifact",
  Y: undefined, // "any class"
};

interface Row {
  string(key: string): string | undefined;
}

export function loadItemRegistry(vfs: DataSource): ItemRegistry {
  const defs = new Map<string, ItemDef>();
  const bytes = vfs.rawBytes("Units\\ItemData.slk");
  if (!bytes) return new ItemRegistry(defs);
  const data = new MappedData(decodeGameText(bytes));

  const func = new MappedData();
  const fb = vfs.rawBytes("Units\\ItemFunc.txt");
  if (fb) func.load(decodeGameText(fb));
  // Reforged's layout files an item's model (`file`) and icon (`Art`) in ItemSkin.txt
  // (data/reforgedProfiles.ts): the model is read off the data row, the icon off the Func row.
  for (const p of SKIN_FILES.item) {
    const b = vfs.rawBytes(p);
    if (!b) continue;
    const text = decodeGameText(b);
    loadProfile(data, text);
    loadProfile(func, text);
  }
  const strs = new MappedData();
  const sb = vfs.rawBytes("Units\\ItemStrings.txt");
  if (sb) strs.load(decodeGameText(sb));
  backfillStrings(strs, func);
  // The player's own file over both (data/customKeys.ts) — an item's row is a SHOP button, so
  // this is what moves "Purchase Potion of Healing" onto another key and another slot.
  layCustomKeys(strs, func);

  for (const id of Object.keys(data.map)) {
    const r = data.getRow(id) as Row | undefined;
    if (!r || !rowInEdition(num(r, "version", 0))) continue;
    // Skip SLK header/comment artefacts (no real class column).
    const classType = str(r, "class");
    if (!classType) continue;
    const f = func.getRow(id) as Row | undefined;
    const s = strs.getRow(id) as Row | undefined;
    const [bx, by] = buttonPos(f ? str(f, "Buttonpos") : "");
    const abilities = (str(r, "abilList") || "")
      .split(",")
      .map((a) => a.trim())
      .filter((a) => a && a !== "_" && a !== "-");
    defs.set(id, {
      id,
      name: (s && str(s, "Name")) || id,
      description: rawTip(s ? str(s, "Ubertip") : ""),
      summary: rawTip(s ? str(s, "Description") : ""),
      icon: f ? str(f, "Art") : "",
      tip: rawTip(s ? str(s, "Tip") : ""),
      hotkey: s ? str(s, "Hotkey") : "",
      buttonX: bx,
      buttonY: by,
      model: itemModel(str(r, "file")),
      scale: num(r, "scale", 1),
      gold: num(r, "goldcost", 0),
      lumber: num(r, "lumbercost", 0),
      level: num(r, "level", 0),
      classType,
      abilities,
      charges: num(r, "uses", 0),
      cooldownGroup: str(r, "cooldownid"),
      ignoreCooldown: num(r, "ignoreCD", 0) === 1,
      usable: num(r, "usable", 0) === 1,
      perishable: num(r, "perishable", 0) === 1,
      powerup: num(r, "powerup", 0) === 1,
      droppable: num(r, "droppable", 0) === 1,
      dropOnDeath: num(r, "drop", 0) === 1,
      sellable: num(r, "sellable", 0) === 1,
      pawnable: num(r, "pawnable", 0) === 1,
      pickRandom: num(r, "pickRandom", 0) === 1,
      maxHp: num(r, "hp", 75),
      stockMax: num(r, "stockMax", 0),
      stockRegen: num(r, "stockRegen", 0),
      stockStart: num(r, "stockStart", 0),
      stackMax: num(r, "stackMax", 0), // absent before 1.31 (see ItemDef.stackMax)
    });
  }
  return new ItemRegistry(defs);
}

/**
 * An item row this install does not HAVE — what a map's object data is laid over when it edits a
 * stock item from a later patch (Test of Balance edits `sxpl`, which 1.32 added, in its ORIGINAL
 * table). Every value is the loader's own reading of an empty row (the treasure-chest model,
 * 75 hit points, no charges, no abilities, nothing sellable), with one exception: it is
 * DROPPABLE, which every stock item but `soul` is and the one an empty column would get wrong.
 * The ICON the map does not restate is the one thing with a source: `LATER_ITEM_ART`.
 */
export function blankItemDef(id: string): ItemDef {
  return {
    id, name: id, description: "", summary: "", icon: LATER_ITEM_ART[id] ?? "", tip: "", hotkey: "", buttonX: 0, buttonY: 0,
    model: itemModel(""), scale: 1, gold: 0, lumber: 0, level: 0, classType: "Miscellaneous", abilities: [],
    charges: 0, cooldownGroup: "", ignoreCooldown: false, usable: false, perishable: false, powerup: false,
    droppable: true, dropOnDeath: false, sellable: false, pawnable: false, pickRandom: false, maxHp: 75,
    ...(LATER_ITEM_STOCK[id] ?? { stockMax: 0, stockRegen: 0, stockStart: 0 }), stackMax: 0,
  };
}

/**
 * The SHELF of every item 1.31–2.0.4 added — `Units\ItemData.slk` `stockMax` / `stockRegen` /
 * `stockStart` as 2.0.4's table files them (the community copy patch-checkpoints.mjs pins; 3.0.1's
 * agrees), the three numbers a map that stocks one almost never restates. The blank row read them
 * as 0, and a `stockRegen` of 0 is a ware that is back the instant it is taken (`ShopStock.
 * unlimited`): Test of Balance stocks its Acorn (`sxpl`, 1 of 1, 120 s like the Cheese) and it
 * sold for ever while the Cheese beside it went out of stock (the developer, 2026-12-16).
 */
export const LATER_ITEM_STOCK: Readonly<Record<string, { stockMax: number; stockRegen: number; stockStart: number }>> = {
  war2: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  fgbd: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  engr: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  iotw: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  pdi2: { stockMax: 1, stockRegen: 120, stockStart: 440 },
  scav: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  ritd: { stockMax: 1, stockRegen: 75, stockStart: 0 },
  sxpl: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  vpur: { stockMax: 1, stockRegen: 120, stockStart: 0 },
  ofr2: { stockMax: 1, stockRegen: 120, stockStart: 0 },
};

/**
 * The icon of every item 1.31–2.0.4 ADDED, by id — `Units\ItemFunc.txt` `Art` as the chain's
 * last build (2.0.4) files it, a path and nothing else. An editor from those builds lets a map
 * edit such an item in its ORIGINAL table, and its icon is the one field a map almost never
 * restates, so the blank row above drew an empty slot for it (Test of Balance's Acorn, `sxpl`).
 * Nine of the ten name art 1.30.4 ALREADY SHIPS — the later game reused its own icons — and the
 * tenth, the Ritual Dagger's, is our own drawn one (src/patches/art/), served on every map.
 * tools/tests/sim-map-tables-test.cjs holds every path to a file this install can open.
 */
export const LATER_ITEM_ART: Readonly<Record<string, string>> = {
  war2: "ReplaceableTextures\\CommandButtons\\BTNDrum.blp",
  fgbd: "ReplaceableTextures\\CommandButtons\\BTNAzureDragon.blp",
  engr: "ReplaceableTextures\\CommandButtons\\BTNpurpleDragonSpawn.blp",
  iotw: "ReplaceableTextures\\CommandButtons\\BTNFurbolgTracker.blp",
  pdi2: "ReplaceableTextures\\CommandButtons\\BTNPotionOfDivinity.blp",
  scav: "ReplaceableTextures\\CommandButtons\\BTNTransmute.blp",
  ritd: "ReplaceableTextures\\CommandButtons\\BTNSacrificialDagger.blp",
  sxpl: "ReplaceableTextures\\CommandButtons\\BTNAcorn.blp",
  vpur: "ReplaceableTextures\\CommandButtons\\BTNNatureTouchGrow.blp",
  ofr2: "ReplaceableTextures\\CommandButtons\\BTNOrbOfFire.blp",
};

// Ground-model paths in the data are ".mdl"; the MPQ ships compiled ".mdx".
// Fall back to the generic treasure chest (what the SLK uses for most items).
function itemModel(v: string): string {
  const pick = (v || "").split(",")[0]?.trim();
  const p = (pick || "Objects\\InventoryItems\\TreasureChest\\treasurechest.mdl").replace(/\//g, "\\").replace(/\.mdl$/i, "");
  return /\.mdx$/i.test(p) ? p : `${p}.mdx`;
}

// Strip only the surrounding quotes the SLK reader leaves on. The WC3 markup
// (`|cAARRGGBB`, `|r`, `|n`) is the tooltip's own formatting and is kept for the
// HUD to render (src/ui/wc3Text.ts); so are the `<ABIL,Field>` value placeholders,
// which the sim resolves against the ability data (e.g. a potion's heal amount).
function rawTip(v: string): string {
  return v.replace(/^"|"$/g, "").trim();
}

/** An item's shop slot, or -1/-1 when it DECLARES NONE. The distinction is load-bearing: three
 *  of the Goblin Merchant's eleven wares (Boots of Speed, Scroll of Protection, Potion of
 *  Invisibility) carry no `Buttonpos` at all, and defaulting them to 0,0 stacked them on top
 *  of the Circlet — which really is at 0,0 — so they vanished from the card. WC3 pins the
 *  items that name a slot and lets the rest fill the gaps (see pushShopButtons). */
function buttonPos(v: string): [number, number] {
  const p = (v ?? "").split(",");
  const x = parseInt(p[0] ?? "", 10);
  const y = parseInt(p[1] ?? "", 10);
  return Number.isNaN(x) || Number.isNaN(y) ? [-1, -1] : [x, y];
}

function str(row: Row, key: string): string {
  const v = row.string(key);
  return v === undefined || v === "-" ? "" : v;
}
function num(row: Row, key: string, fallback: number): number {
  const v = row.string(key);
  if (v === undefined || v === "-" || v === "") return fallback;
  const n = parseFloat(v);
  return Number.isNaN(n) ? fallback : n;
}
