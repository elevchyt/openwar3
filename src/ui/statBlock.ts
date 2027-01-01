// One Damage / Armor block of the info panel — the type's own infocard art with the upgrade level
// in its corner box, "Label:" and the value — shared by the player's console (ui/hud.ts) and the
// observer's selection panel (ui/observerHud.ts), so the two can never word or draw one differently.

import { ArmorType, AttackType } from "../data/enums";
import type { HudSelection } from "./hud";
import { wc3ToHtml } from "./wc3Text";

export interface StatBlock { row: HTMLDivElement; icon: HTMLDivElement; level: HTMLDivElement; label: HTMLDivElement; value: HTMLDivElement; }

/** A stat block: [icon] then "Label:" over the value line (WC3 info panel). The label is
 *  worded by the HUD's refreshPanelLabels, off the game's own string table. */
export function makeStatBlock(): StatBlock {
  const row = document.createElement("div");
  row.className = "hud-stat-block";
  const icon = document.createElement("div");
  icon.className = "hud-stat-icon";
  // The upgrade level, printed INSIDE the icon's own bottom-right box — the art carries an
  // empty recess there and the game fills it with a number (`IconValue1..4`, anchored CENTER
  // on the icon's BOTTOMRIGHT in `InfoPanelUnitDetail.fdf`, white and centred per
  // InfoPanelAttributeTextTemplate). It is a child of the icon so it rides any resize of it.
  const level = document.createElement("div");
  level.className = "hud-stat-level";
  icon.appendChild(level);
  const text = document.createElement("div");
  text.className = "hud-stat-text";
  const lab = document.createElement("div");
  lab.className = "hud-stat-label";
  const value = document.createElement("div");
  value.className = "hud-stat-value";
  text.append(lab, value);
  row.append(icon, text);
  return { row, icon, level, label: lab, value };
}

// A bonus span from buffs/auras/items: green "+N" when positive, red "-N" when
// negative (WC3 shows debuffed stats in red), empty when there's none.
export function bonusHtml(bonus: number): string {
  if (bonus > 0) return ` <span class="stat-bonus">+${bonus}</span>`;
  if (bonus < 0) return ` <span class="stat-penalty">${bonus}</span>`; // `bonus` already carries the minus
  return "";
}

// WC3 infocard type icons (real BLPs under UI\Widgets\Console\Human\). Attack/
// armor types map onto the melee/piercing/… and small/medium/… icon set.
// Info-card art suffixes for each attack/armor type. WC3 ships one icon fewer than
// there are types on each side (UI\Widgets\Console\Human): the Spells attack reuses
// the Magic art, and Normal armour has no icon at all — no stock unit carries it. A
// weaponless unit, or one with no defType, falls back to melee / unarmored.
const ATTACK_ICON: Partial<Record<AttackType, string>> = {
  [AttackType.Normal]: "melee",
  [AttackType.Pierce]: "piercing",
  [AttackType.Siege]: "siege",
  [AttackType.Magic]: "magic",
  [AttackType.Chaos]: "chaos",
  [AttackType.Hero]: "hero",
  [AttackType.Spells]: "magic",
};
const ARMOR_ICON: Partial<Record<ArmorType, string>> = {
  [ArmorType.Small]: "small",
  [ArmorType.Medium]: "medium",
  [ArmorType.Large]: "large",
  [ArmorType.Fort]: "fortified",
  [ArmorType.Hero]: "hero",
  [ArmorType.Divine]: "divine",
  [ArmorType.None]: "unarmored",
};
/** The armour icons that have no `neutral-` twin in the archive.
 *
 *  `hero` needs none: it is the ONE armour icon Blizzard drew without a corner box in the
 *  first place, which is the art itself saying that a hero's armour has no upgrade level to
 *  print — a hero is touched by no `class = armor` research. That absence is the reason the
 *  boxless-twin argument holds; every other armour icon carries the box AND ships a twin.
 *  `divine` carries a box and has no twin, so it falls back to its own art rather than to a
 *  file that is not in the archive. */
const NO_BOXLESS_ARMOR_TWIN = new Set(["hero", "divine"]);

/** An info-card icon path.
 *
 *  `boxless` picks the art with no corner recess — the parallel `infocard-neutral-*` set,
 *  which is pixel-for-pixel the same icon minus the box the upgrade level is printed in. WC3
 *  ships it for the case where there is no level to report, exactly as it ships a `DIS*` twin
 *  rather than desaturating a live icon. Ask for it whenever nothing will be written in the
 *  box, or the panel shows an empty recess where a number ought to be. */
export function infocard(kind: "attack", type: AttackType, boxless?: boolean): string;
export function infocard(kind: "armor", type: ArmorType, boxless?: boolean): string;
export function infocard(kind: "attack" | "armor", type: AttackType | ArmorType, boxless = false): string {
  const suffix =
    kind === "attack"
      ? (ATTACK_ICON[type as AttackType] ?? "melee")
      : (ARMOR_ICON[type as ArmorType] ?? "unarmored");
  const twin = boxless && !(kind === "armor" && NO_BOXLESS_ARMOR_TWIN.has(suffix));
  return `UI\\Widgets\\Console\\Human\\infocard-${twin ? "neutral-" : ""}${kind}-${suffix}.blp`;
}
export function attrIcon(kind: "str" | "agi" | "int"): string {
  return `UI\\Widgets\\Console\\Human\\infocard-heroattributes-${kind}.blp`;
}

/** The Armor block's value. Invulnerable REPLACES the armour value rather than sitting under
 *  it (issue #26 got this half right). The game keeps it in the same string table as the
 *  panel's other values — `UI\FrameDef\InfoPanelStrings.fdf` INVULNERABLE,
 *  "|Cffff0000Invulnerable|R" — a value-shaped string carrying its own colour, which is what a
 *  field gets substituted with. A number is also the wrong thing to print: an immune unit's
 *  armour does not reduce anything, because nothing is being reduced. */
export function armorValueHtml(sel: HudSelection, uiString: (key: string, fallback: string) => string): string {
  return sel.invulnerable
    ? `<span class="hud-stat-invuln">${wc3ToHtml(uiString("INVULNERABLE", "|Cffff0000Invulnerable|R"))}</span>`
    : `${sel.armor}${bonusHtml(sel.armorBonus)}`;
}
