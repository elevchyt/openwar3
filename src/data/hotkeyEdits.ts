import { keyName } from "./commandStrings";
import { OVERRIDABLE } from "./customKeys";
import { joinList, retip, splitList, type CustomKeysDoc } from "./customKeysDoc";
import { hotkeyField, posField, tipField, type CatalogButton, type HotkeyCatalog, type KeyVariant } from "./hotkeyCatalog";
import { gridCommandKey } from "./hotkeys";
import { freeSlotFrom } from "./shopSlots";

// What the hotkey editor DOES to a CustomKeys.txt (docs/hotkeys.md "The editor"): one key, one
// reset, everything back to the game's own, and everything onto the GRID. The document
// (customKeysDoc.ts) knows what the file says and the catalog what the install says; a rule that
// needs both is here, away from the screen, so it can be tested without one.

/**
 * The engine's four Cancel buttons. They are one button to a player, in one cell and with one
 * word on it, and the editor shows one of them; `Units\CommandStrings.txt` has a section for
 * each of the cards it appears on (an armed order, a half-built structure, a training queue, a
 * reviving hero). Edited apart, Cancel would be Esc while aiming and still V over a queue.
 */
const CANCEL_SECTIONS = ["CmdCancel", "CmdCancelBuild", "CmdCancelTrain", "CmdCancelRevive"] as const;
const isCancelSection = (section: string): boolean => CANCEL_SECTIONS.some((s) => s.toLowerCase() === section.toLowerCase());

/** The key every Cancel has in the game's own data: `Hotkey=27`, or 512 in the custom-map
 *  tables, which names no key we know and leaves the button its Esc (mapViewer `cmdSection`). */
const CANCEL_KEY = "Escape";

/** The shops' old "Select Hero"/"Select Unit" rows. They have a key and a cell and are never
 *  drawn: the button wears `[Anei]` instead (mapViewer `pushSelectUserButton`), so theirs is
 *  no claim on the 0,0 they name. */
const NEVER_DRAWN = new Set(["aneu", "ane2", "aall"]);

/** On a building's card only while it WALKS (mapViewer `UPROOTED_ONLY`), when nothing it trains
 *  or researches is there to share a cell with. */
const UPROOTED_ONLY = new Set(["aeat", "aent"]);

/** Seated after everything the shop sells (mapViewer `pushNeutralCastButton`). */
const SEATED_LAST = new Set(["andt"]);

/** The tips an object's OWN key is gilded in besides `Tip`: a hero's at the altar and tavern. */
const REVIVE_TIPS = ["revivetip", "awakentip"] as const;

/** A button that borrows another row's key and words: `[Aave]` has a cell and neither of its own,
 *  and "Morph into Des|cffffcc00t|rroyer" with its T is the Destroyer's (mapViewer `formWords`). */
const WORDS_FROM: Record<string, string> = { aave: "ubsp" };

/** A key marked in a tooltip, the game's way (`|cffffcc00D|refend`) or a generator's (`(D)`). */
const KEY_IN_TIP = /\|c[0-9a-f]{8}[^|]\|r|\([A-Z0-9]\)/i;

const VARIANTS: readonly KeyVariant[] = ["", "un", "research"];

type Cell = [number, number];
const slotOf = ([x, y]: Cell): number => y * 4 + x;

export class HotkeyEdits {
  constructor(readonly doc: CustomKeysDoc, readonly catalog: HotkeyCatalog) {}

  /** The document's value for a field, falling back to the install's. */
  value(section: string, field: string): string {
    return this.doc.get(section, field) ?? this.catalog.default(section, field) ?? "";
  }

  /** Whether a button has an ACTIVE state of its own (Stop Defend). */
  hasUn(b: CatalogButton): boolean {
    return b.variant === "" && (this.catalog.default(b.section, "unhotkey") !== undefined || this.catalog.default(b.section, "untip") !== undefined);
  }

  isCancel(b: CatalogButton): boolean {
    return isCancelSection(b.section);
  }

  key(section: string, v: KeyVariant): string {
    const own = keyName(splitList(this.value(section, hotkeyField(v)))[0] ?? "");
    if (own) return own;
    const from = v === "" ? WORDS_FROM[section.toLowerCase()] : undefined;
    return from ? this.key(from, v) : isCancelSection(section) ? CANCEL_KEY : "";
  }

  pos(section: string, v: KeyVariant): Cell | null {
    const [x, y] = this.value(section, posField(v)).split(",").map((n) => (n.trim() ? Number(n) : NaN));
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x <= 3 && y >= 0 && y <= 2 ? [x, y] : null;
  }

  /** Write a field, or take it out of the file when it is back to the install's own value —
   *  compared as the LIST it is, since the install quotes some values that need no quotes. */
  private put(section: string, field: string, v: string): void {
    const own = this.catalog.default(section, field) ?? "";
    this.doc.set(section, field, v === own || v === joinList(splitList(own)) ? null : v);
  }

  /** Bind one state of a section, on every level it has, and move its tooltips' gilding along. */
  setKey(section: string, v: KeyVariant, key: string): void {
    if (isCancelSection(section)) {
      for (const s of CANCEL_SECTIONS) {
        if (key === CANCEL_KEY) this.clear(s, [hotkeyField(v), tipField(v)]);
        else this.bind(s, v, key);
      }
    } else this.bind(section, v, key);
  }

  private bind(section: string, v: KeyVariant, key: string): void {
    const from = v === "" ? WORDS_FROM[section.toLowerCase()] : undefined;
    if (from) this.bind(from, v, key);
    this.put(section, hotkeyField(v), joinList(Array(this.catalog.levels(section, v)).fill(key)));
    for (const field of v === "" ? [tipField(v), ...REVIVE_TIPS] : [tipField(v)]) {
      const tips = splitList(this.value(section, field));
      // An autocast's Untip is a hint and names no key ("Right-click to activate auto-casting.").
      const names = (t: string): boolean => !!t && (v !== "un" || KEY_IN_TIP.test(t));
      if (tips.some(names)) this.put(section, field, joinList(tips.map((t) => (names(t) ? retip(t, key) : t))));
    }
  }

  /** One state's key and tooltips back to the game's own; its place stays. */
  resetKey(section: string, v: KeyVariant): void {
    const fields = [hotkeyField(v), tipField(v), ...(v === "" ? REVIVE_TIPS : [])];
    const from = v === "" ? WORDS_FROM[section.toLowerCase()] : undefined;
    for (const s of isCancelSection(section) ? CANCEL_SECTIONS : from ? [section, from] : [section]) this.clear(s, fields);
  }

  /** A button, both its states, back to the game's own key, place and words. */
  resetButton(b: CatalogButton): void {
    for (const v of this.hasUn(b) ? (["", "un"] as const) : [b.variant]) {
      this.resetKey(b.section, v);
      this.clear(b.section, [posField(v)]);
    }
  }

  /** Every section the install has, and not only the ones on a card here: `setAllToGrid` writes
   *  those too, and this is the way back from it. */
  resetAll(): void {
    for (const { name } of this.catalog.defaults.values()) this.clear(name, OVERRIDABLE);
  }

  private clear(section: string, fields: readonly string[]): void {
    for (const f of fields) if (this.doc.get(section, f) !== undefined) this.doc.set(section, f, null);
  }

  /** Put a state in a cell. A toggle's active state goes with it when the two shared one. */
  place(b: CatalogButton, [x, y]: Cell): void {
    const old = this.pos(b.section, b.variant);
    this.put(b.section, posField(b.variant), `${x},${y}`);
    const un = this.hasUn(b) ? this.pos(b.section, "un") : null;
    if (un && old && slotOf(un) === slotOf(old)) this.put(b.section, "unbuttonpos", `${x},${y}`);
  }

  /**
   * Every key to the letter of the cell its button is in — what the Grid rung of "Hotkeys:"
   * presses it with (hotkeys.ts), written down as letters so that single ones can then be
   * changed. A button the player has MOVED keeps its place and takes that place's letter.
   *
   * It reaches every section that names a key and a cell, melee or not, so a campaign's or a
   * custom map's borrowed units answer the same way. One that names no cell and is on no card
   * here keeps its key: nothing says where it will be drawn.
   */
  setAllToGrid(): void {
    this.seatSharedCells();
    for (const { name } of this.catalog.defaults.values()) {
      if (NEVER_DRAWN.has(name.toLowerCase())) continue;
      for (const v of VARIANTS) {
        const from = v === "" ? WORDS_FROM[name.toLowerCase()] : undefined;
        if (!(this.catalog.default(from ?? name, hotkeyField(v)) ?? "").trim()) continue;
        const at = this.pos(name, v) ?? (v === "un" ? this.pos(name, "") : null);
        if (at) this.setKey(name, v, gridCommandKey(at[1], at[0]));
      }
    }
  }

  /**
   * Give a cell of its own to every button that has to share one.
   *
   * The stock data asks for one cell twice on a few cards (Grunt and Demolisher both name 0,0)
   * and leaves some wares with none (Boots of Speed); the game moves the later one along as it
   * draws the card. A LETTER cannot follow it there, so the place it ends up in is written down
   * too, and the button is then always where its key says. Two rows with one key in the game's
   * own data are one button in two forms (Head Hunter and Berserker) and go on sharing.
   */
  private seatSharedCells(): void {
    for (const unit of this.catalog.units) {
      for (const card of unit.cards) {
        const drawn = card.buttons.filter((b) => !NEVER_DRAWN.has(b.section.toLowerCase()));
        const movable = drawn.filter((b) => {
          const s = b.section.toLowerCase();
          return !s.startsWith("cmd") && !UPROOTED_ONLY.has(s) && !!this.key(b.section, b.variant);
        });
        const rank = (b: CatalogButton): number =>
          SEATED_LAST.has(b.section.toLowerCase()) ? 2 : this.pos(b.section, b.variant) ? 0 : 1;
        const seated = new Map<number, string>();
        for (const b of movable.sort((p, q) => rank(p) - rank(q))) {
          const own = this.stockKey(b);
          const at = this.pos(b.section, b.variant);
          const holder = at ? seated.get(slotOf(at)) : undefined;
          let slot = at ? slotOf(at) : 0;
          if (!at || (holder !== undefined && holder !== own)) {
            slot = freeSlotFrom(slot, this.takenAround(b));
            if (slot < 0) continue; // a full card: the two go on sharing
            this.place(b, [slot % 4, Math.floor(slot / 4)]);
          }
          seated.set(slot, own);
        }
      }
    }
  }

  private stockKey(b: CatalogButton): string {
    return keyName(splitList(this.catalog.default(b.section, hotkeyField(b.variant)) ?? "")[0] ?? "");
  }

  /** The cells in use on every card `b` is on: a row has one place, whichever shop sells it. */
  private takenAround(b: CatalogButton): Set<number> {
    const taken = new Set<number>();
    const same = (o: CatalogButton): boolean => o.section === b.section && o.variant === b.variant;
    for (const unit of this.catalog.usedBy(b.section)) {
      for (const card of unit.cards) {
        if (!card.buttons.some(same)) continue;
        for (const o of card.buttons) {
          const at = same(o) || NEVER_DRAWN.has(o.section.toLowerCase()) ? null : this.pos(o.section, o.variant);
          if (at) taken.add(slotOf(at));
        }
      }
    }
    return taken;
  }
}
