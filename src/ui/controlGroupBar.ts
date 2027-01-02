import { GROUP_KEYS, type ControlGroupEntry } from "../game/groupSummary";
import { chordLabel, generalBindings } from "../data/generalBinds";

/**
 * Options → Gameplay → "Control Groups on HUD" (off by default): a row of ten slots along the
 * console's top edge, one per control group, each with the group's key, the picture of its first
 * unit and, for two or more, how many are in it. Ours: the original has nothing like it. The frame is the game's own
 * `CargoBackdrop` slot (ui/hud.ts CONSOLE_ART.cargoSlot), the same gilded pocket its training queue
 * is made of, and the layout is the developer's pick out of ten drawn for them.
 *
 * A group with nobody in it draws NOTHING, and its place in the row stays empty: group 3 stands
 * where the 3 is whether or not there is a 2.
 */

/** The row's box, in the console's own 0.8 × 0.6 space (ui/hud.ts CONSOLE_ZONES): between the
 *  minimap's button column and the command card, resting on the console's middle slice. It lives
 *  INSIDE the console, so it is held at 4:3 and shrinks with "HUD Scale" like everything there. */
export const CONTROL_GROUP_ZONE = { x: 0.2125, y: 0.1385, w: 0.386, h: 0.033 } as const;

export interface ControlGroupBarHost {
  /** An icon's picture as the console should draw it now (greyed while the world is stopped). */
  art(icon: string): string | null;
  /** A click on a slot: what that group's key does. */
  recall(key: string): void;
  /** How a button of the console takes a press (ui/hud.ts onPress). */
  onPress(el: HTMLElement, fn: () => void): void;
}

interface Slot {
  key: string;
  btn: HTMLButtonElement;
  icon: HTMLElement;
  cap: HTMLElement;
  count: HTMLElement;
  art: string | null;
}

export class ControlGroupBar {
  readonly root = document.createElement("div");
  private readonly slots: Slot[] = [];

  constructor(private readonly host: ControlGroupBarHost) {
    this.root.className = "hud-groups";
    for (const key of GROUP_KEYS) {
      const btn = document.createElement("button");
      btn.className = "hud-group";
      btn.hidden = true;
      const icon = document.createElement("span");
      icon.className = "hud-group-icon";
      const cap = document.createElement("span");
      cap.className = "hud-group-key";
      const count = document.createElement("span");
      count.className = "hud-group-count";
      const digits = document.createElement("span");
      count.append(digits);
      icon.append(cap, count);
      btn.append(icon);
      btn.oncontextmenu = (e) => e.preventDefault();
      host.onPress(btn, () => host.recall(key));
      // A cell of its own round the button: a hidden button must still hold its column.
      const cell = document.createElement("div");
      cell.className = "hud-group-cell";
      cell.append(btn);
      this.root.append(cell);
      this.slots.push({ key, btn, icon, cap, count: digits, art: null });
    }
  }

  /** Draw the groups as they stand. Only what changed is written: this runs all match long. */
  update(entries: readonly ControlGroupEntry[]): void {
    for (const s of this.slots) {
      const e = entries.find((x) => x.key === s.key);
      if (s.btn.hidden !== !e) s.btn.hidden = !e;
      if (!e) continue;
      const art = e.icon ? this.host.art(e.icon) : null;
      if (art !== s.art) {
        s.art = art;
        s.icon.style.backgroundImage = art ? `url(${art})` : "";
      }
      // The player may have given the group another key (data/generalBinds.ts, the Custom rung).
      const bound = generalBindings()?.get(`group${s.key}`);
      write(s.cap, bound ? chordLabel(bound) : s.key);
      s.cap.classList.toggle("long", s.cap.textContent!.length > 1);
      // One unit, or one building, needs no count: the number and its dark bar are for a group of
      // two or more (the developer's rule).
      const strip = s.count.parentElement!;
      if (strip.hidden !== e.count < 2) strip.hidden = e.count < 2;
      write(s.count, String(e.count));
      s.btn.classList.toggle("selected", e.selected);
    }
  }
}

function write(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}
