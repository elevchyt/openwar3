import type { MappedData } from "mdx-m3-viewer/dist/cjs/utils/mappeddata";

// The object tables in REFORGED's layout, read by the 1.30.4 loaders (docs/map-compatibility.md
// "A map that ships its own tables").
//
// Our install never carries these files. A MAP does: an optimised map (W3x2Lni's "slk" mode, the
// W3P protector) writes its whole object data out as the game's own tables, and one saved by a
// 1.33+ toolchain writes them in the layout that client reads. W3Champions' Castle Fight DE
// beta 10.12 is that shape. Two things changed, and either one alone left the map with no units:
//
//  - The ART moved out of the SLKs into `*Skin.txt` profiles keyed by object id. `UnitUI.slk`
//    lost `file` (the model), `unitSound`, `scale`, `walk`/`run`, `red`/`green`/`blue` and the
//    shadow columns; `ItemData.slk` lost `file`; an ability's `Art`, `Casterart`, `Missileart` and
//    the rest went from `*AbilityFunc.txt` to `AbilitySkin.txt`. Our unit loader skips a row with
//    no model, so every unit the map's script created was an id nothing knew.
//  - A skin field may be written once per FLAVOUR: `walk:sd=240`, `walk:hd=270`,
//    `modelScale:de=0.8`. We draw the SD art out of an SD install, so `:sd` is the plain field
//    and every other flavour is dropped.
//
// And the w3x2Lni convention: there are no `*Strings.txt` files at all — `Name`, `Tip`,
// `Ubertip` and `Hotkey` sit in the `*Func.txt` rows beside `Buttonpos`. The game reads every
// profile file into one database, so where a field is filed is the map's business;
// `backfillStrings` puts a Func/Skin field into the Strings row that lacks it. On the install
// the two sets never write the same field differently but twice (`[Amb2]`/`[Ambt]` `Order` —
// "replenish" in the Strings, "recharge" in the Func), and the Strings copy is kept, so the
// install reads exactly what it did.

/** The Reforged-layout files each loader reads after its own Func files (absent from 1.30.4). */
export const SKIN_FILES = {
  unit: ["Units\\UnitSkin.txt", "Units\\UnitWeaponsFunc.txt", "Units\\UnitWeaponsSkin.txt"],
  ability: ["Units\\AbilitySkin.txt"],
  item: ["Units\\ItemSkin.txt"],
  upgrade: ["Units\\UpgradeSkin.txt"],
} as const;

/** Load a profile's text into `into` and fold its flavoured fields: `key:sd` is `key`, every
 *  other `key:<flavour>` is dropped. */
export function loadProfile(into: MappedData, text: string): void {
  into.load(text);
  for (const row of Object.values(into.map)) {
    const fields = row.map as Record<string, string>;
    for (const key of Object.keys(fields)) {
      const colon = key.indexOf(":");
      if (colon < 0) continue;
      if (key.slice(colon + 1) === "sd") fields[key.slice(0, colon)] = fields[key];
      delete fields[key];
    }
  }
}

/** Give each Strings row every field it lacks from the matching Func/Skin row (and a row of its
 *  own for an id only the Func files name). A field the Strings row already has is kept.
 *
 *  The match ignores CASE, as the readers downstream do: the install files one row under two
 *  spellings (Command Aura's buff is `[BOac]` in NeutralAbilityFunc.txt and `[Boac]` in the
 *  strings, Spell Shield's `[BNss]`/`[Bnss]`), and a second Strings row minted under the Func
 *  spelling was found first and had no name. */
export function backfillStrings(strs: MappedData, funcs: MappedData): void {
  const byLower = new Map<string, string>();
  for (const id of Object.keys(strs.map)) if (!byLower.has(id.toLowerCase())) byLower.set(id.toLowerCase(), id);
  for (const [id, frow] of Object.entries(funcs.map)) {
    let srow = strs.map[id] ?? strs.map[byLower.get(id.toLowerCase()) ?? ""];
    if (!srow) {
      srow = new (frow.constructor as new () => typeof frow)();
      strs.map[id] = srow;
    }
    const to = srow.map as Record<string, string>;
    for (const [key, value] of Object.entries(frow.map as Record<string, string>)) {
      if (!(key in to)) to[key] = value;
    }
  }
}
