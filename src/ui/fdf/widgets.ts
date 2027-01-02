import type { FdfFrame } from "./parser";
import { firstProp, hasFlag, strProp } from "./library";
import { wc3ToHtml } from "../wc3Text";
import { setGameTip } from "../gameTip";
import { gameFontsReady, onGameFontsReady } from "../gameFont";

// The interactive FDF widgets beyond the button family (issue #61): EDITBOX (text
// input), POPUPMENU (the race / team / colour / handicap dropdowns) and the LISTBOX-
// style CONTROL frames (the skirmish map list, the profile list). Plus the two the
// IN-GAME dialogs live on and the glue screens never used: GLUECHECKBOX (the Allies
// dialog's ally/vision/units grid, the Chat dialog's send-to radio buttons) and
// TEXTAREA (the message log, the chat history, a quest's description).
//
// WC3's own FDF only declares each widget's CHROME — its backdrops, its title frame,
// its arrow, its scrollbar. The engine supplies the behaviour and the contents at
// runtime (that is why TeamSetup.fdf is an empty frame and PlayerSlot's RaceMenu holds
// nothing but `MenuItem "HUMAN"` lines). So we do the same: the renderer draws the
// frame's own chrome, and these controllers add the behaviour on top and hand the
// screen a small typed handle to drive it with.

export interface Option {
  value: string;
  label: string;
}

export interface ListItem {
  value: string;
  label: string;
  /** Printed after the label and never cut: what a long label gives way to (a game's "(1/2)"
   *  behind a name somebody typed). Markup, like the label. */
  tail?: string;
  /** A label too long for the row WRAPS onto further lines instead of being cut short with an
   *  ellipsis — for a list whose rows are named by the player (the replay list). A coloured run
   *  inside it (a version note) stays in one piece. */
  wrap?: boolean;
  /** Optional leading icon (a decoded BLP canvas), e.g. the folder / player-count badge. */
  icon?: HTMLCanvasElement | null;
  /**
   * A control at the END of the row — OpenWar3's own, not the engine's: no 2003 list has one.
   * It exists for a list whose rows are things the player MANAGES rather than picks from (the
   * relay addresses of ui/joinAddressDialog.ts), where "select the row, then press the button
   * under the list" is a step more than the row itself needs. Clicking it does NOT select the
   * row — the click stops there, or removing the third row would first make it the highlighted
   * one and then delete it.
   */
  action?: {
    label: string;
    title?: string;
    /** An ICON in place of the label text: our own trusted SVG markup (the replay list's trash
     *  can), never anything read from a file. The label is then the button's accessible name. */
    svg?: string;
    onClick: () => void;
  };
  /**
   * A row that is THERE and cannot be picked — greyed, and taking neither click. WC3's own
   * lists have no such row, but WC3's own list also has nothing to say about a map it cannot
   * open: it simply leaves it out, and the player is left wondering where their download went.
   * A greyed row with `title` on it says which map and why (see MapBrowser / compat).
   */
  disabled?: boolean;
  /** The hover slab's text — a disabled row's REASON, in the game's own tooltip art. */
  title?: string;
}

interface Control {
  setEnabled(on: boolean): void;
}

export interface EditBoxControl extends Control {
  get value(): string;
  set value(v: string);
  focus(): void;
  onChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
}

/** Every live dropdown's options and current value, by its element — what Voice Control reads to
 *  hear "change my race to orc" as a pick from THIS menu (src/voice/menu.ts). A WeakMap, so a
 *  screen rebuilt or disposed takes its entries with it. */
const popupState = new WeakMap<HTMLElement, () => { options: readonly Option[]; value: string }>();
export function popupOptions(el: HTMLElement): { options: readonly Option[]; value: string } | null {
  return popupState.get(el)?.() ?? null;
}

export interface PopupControl extends Control {
  setOptions(options: Option[]): void;
  get value(): string;
  set value(v: string);
  /** A pick was made. Answer `false` to REFUSE it — the menu goes back to the value it showed
   *  before, as if nothing had been clicked (the colour menu: a colour another seated row
   *  wears is not taken, and the button keeps the colour it had). */
  onChange?: (value: string) => void | boolean;
}

export interface ListControl extends Control {
  setItems(items: ListItem[]): void;
  get value(): string | null;
  select(value: string): void;
  /** Scroll a row into view — what SELECTING without clicking needs (the map list's
   *  type-ahead search lands on a row nobody's cursor is anywhere near). `select` deliberately
   *  does not scroll; this is the other half of it. */
  reveal(value: string): void;
  /** How far the list is scrolled. A screen that rebuilds itself (the Custom Game screen
   *  does, on every map picked) reads this before and writes it after, so the list stays
   *  exactly where the player left it. */
  get scrollTop(): number;
  set scrollTop(v: number);
  onChange?: (value: string) => void;
  /** Double-click / Enter on a row — the map list's "just start it" shortcut. */
  onActivate?: (value: string) => void;
  /** Right click on a row, at (x, y) in client pixels — where a screen raises its context menu
   *  (ui/contextMenu.ts). A greyed row answers too: it cannot be picked, but it can be deleted. */
  onContext?: (value: string, x: number, y: number) => void;
}

export interface CheckBoxControl extends Control {
  get checked(): boolean;
  set checked(v: boolean);
  onChange?: (checked: boolean) => void;
}

export interface SliderControl extends Control {
  /** The value on the slider's own scale (SliderMinValue…SliderMaxValue). */
  get value(): number;
  set value(v: number);
  /** Re-range the slider — for a control whose FDF range is the 2003 game's and not ours (Game
   *  Speed: the file's three steps, our four). The value is re-snapped into the new range. */
  setRange(min: number, max: number): void;
  onChange?: (value: number) => void;
}

export interface TextAreaControl extends Control {
  /** Replace the whole contents. Each line is WC3 markup, not plain text. */
  setLines(lines: string[]): void;
  /** Append one line, trimming to the frame's own `TextAreaMaxLines`. */
  addLine(line: string): void;
  clear(): void;
  /** Stick to the newest line — what a log does as it fills. */
  scrollToBottom(): void;
}

/** Font size (world units) declared on a frame, defaulting to the FDF's own 0.011. */
function fontSize(f: FdfFrame, scale: number, fallback = 0.011): string {
  const size = firstProp(f, "FrameFont")?.args[1]?.n ?? fallback;
  return `${Math.max(8, size * scale)}px`;
}

// --- EDITBOX ----------------------------------------------------------------------

/** An <input> laid into the edit box's chrome. `EditBorderSize` is its text inset. */
export function buildEditBox(el: HTMLElement, f: FdfFrame, scale: number): EditBoxControl {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "fdf-editbox-input";
  const border = (firstProp(f, "EditBorderSize")?.args[0]?.n ?? 0.009) * scale;
  input.style.padding = `0 ${border}px`;
  // The text frame the FDF names via EditTextFrame carries the font; fall back to the
  // box's own. Either way the input is transparent — the chrome behind it is the FDF's.
  input.style.fontSize = fontSize(f, scale, 0.015);
  el.appendChild(input);

  const control: EditBoxControl = {
    get value(): string { return input.value; },
    set value(v: string) { input.value = v; },
    focus: () => input.focus(),
    setEnabled(on: boolean): void {
      input.disabled = !on;
      el.classList.toggle("fdf-disabled", !on);
    },
  };
  input.addEventListener("input", () => control.onChange?.(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") control.onSubmit?.(input.value);
  });
  return control;
}

// --- GLUECHECKBOX (check box / radio button) ---------------------------------------

/**
 * A check box. The FDF gives it the same state backdrops a button has, plus one more the
 * button family has no use for: `CheckBoxCheckHighlight` names a HIGHLIGHT frame whose
 * `HighlightAlphaFile` is the TICK — drawn over the box only while it is checked. The
 * renderer composites that face and leaves it to CSS; all this holds is the state.
 *
 * A RADIO button is the same widget with different art (`EscMenuRadioButtonTemplate` — a
 * round box and a dot for the tick). The engine gives it no grouping of its own either, so
 * the screen that owns a set is what clears the siblings.
 */
export function buildCheckBox(el: HTMLElement): CheckBoxControl {
  el.classList.add("fdf-checkbox");
  let checked = false;
  let enabled = true;

  const control: CheckBoxControl = {
    get checked(): boolean { return checked; },
    set checked(v: boolean) {
      checked = v;
      el.classList.toggle("fdf-checked", v);
    },
    setEnabled(on: boolean): void {
      enabled = on;
      el.classList.toggle("fdf-disabled", !on);
    },
  };

  el.addEventListener("click", () => {
    if (!enabled) return;
    control.checked = !checked;
    control.onChange?.(checked);
  });
  return control;
}

// --- SLIDER ------------------------------------------------------------------------

/**
 * A horizontal slider (the Options screen's volume / gamma / scroll-speed bars). The FDF
 * gives it a track (`ControlBackdrop`, already drawn by the renderer) and a knob
 * (`SliderThumbButtonFrame`, passed in as `thumb`), plus its range on the frame itself —
 * `SliderMinValue` / `SliderMaxValue` / `SliderStepSize` / `SliderInitialValue`.
 *
 * The engine parks the un-anchored knob and slides it along the track; we do the same, taking
 * over the thumb's horizontal position entirely (position:absolute, left = value·track). Drag,
 * a track click, and the arrow keys all move it, snapping to the step. Only the horizontal
 * layout is handled — every SLIDER on the Options screen is `SliderLayoutHorizontal`, and the
 * vertical ones are SCROLLBARs, which the list/textarea widgets scroll natively instead.
 */
export function buildSlider(el: HTMLElement, f: FdfFrame, thumb: HTMLElement | null): SliderControl {
  el.classList.add("fdf-slider");
  let min = firstProp(f, "SliderMinValue")?.args[0]?.n ?? 0;
  let max = firstProp(f, "SliderMaxValue")?.args[0]?.n ?? 100;
  const step = firstProp(f, "SliderStepSize")?.args[0]?.n ?? 1;
  const initial = firstProp(f, "SliderInitialValue")?.args[0]?.n ?? min;
  let span = max - min || 1;

  let value = initial;
  let enabled = true;

  // The knob is positioned by fraction of the track, centred on its own width — so at 0 it
  // sits flush-left and at max flush-right rather than overhanging either end.
  if (thumb) {
    thumb.classList.add("fdf-slider-thumb");
    thumb.style.left = "0"; // overrides the layout's default corner placement
    thumb.style.top = "50%";
  }
  const place = (): void => {
    if (!thumb) return;
    const frac = (value - min) / span;
    thumb.style.left = `${frac * 100}%`;
  };

  const snap = (v: number): number => {
    const clamped = Math.max(min, Math.min(max, v));
    const stepped = step > 0 ? Math.round((clamped - min) / step) * step + min : clamped;
    return Math.max(min, Math.min(max, stepped));
  };

  const set = (v: number, fire: boolean): void => {
    const next = snap(v);
    if (next === value) { place(); return; }
    value = next;
    place();
    if (fire) control.onChange?.(value);
  };

  const control: SliderControl = {
    get value(): number { return value; },
    set value(v: number) { set(v, false); },
    setRange(lo: number, hi: number): void {
      min = lo;
      max = hi;
      span = max - min || 1;
      value = snap(value);
      place();
    },
    setEnabled(on: boolean): void {
      enabled = on;
      el.classList.toggle("fdf-disabled", !on);
    },
  };

  // A pointer anywhere on the track sets the value to that x; dragging keeps setting it.
  const fromPointer = (clientX: number): void => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    set(min + frac * span, true);
  };
  let dragging = false;
  const onMove = (e: PointerEvent): void => { if (dragging) fromPointer(e.clientX); };
  const onUp = (): void => {
    dragging = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
  };
  el.addEventListener("pointerdown", (e) => {
    if (!enabled || e.button !== 0) return; // a slider is dragged by the left button alone
    dragging = true;
    fromPointer(e.clientX);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    e.preventDefault(); // don't start a text selection / native drag
  });
  el.tabIndex = 0;
  el.addEventListener("keydown", (e) => {
    if (!enabled) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") { set(value - (step || 1), true); e.preventDefault(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") { set(value + (step || 1), true); e.preventDefault(); }
  });

  place();
  return control;
}

// --- POPUPMENU (dropdown) ----------------------------------------------------------

/**
 * The open menu's own look, read off the FDF `MENU` frame the POPUPMENU names in
 * `PopupMenuFrame` (StandardPopupMenuMenuTemplate: a bordered backdrop, `MenuItemHeight`,
 * `MenuBorder`, a font and a highlight colour). WC3 draws the dropped-open list from that
 * frame; without it we were drawing a menu of our own invention over the game's chrome.
 */
export interface PopupMenuStyle {
  /** The MENU frame's ControlBackdrop, composited at a pixel size. */
  backdrop(w: number, h: number): HTMLCanvasElement | null;
  itemHeight: number; // px — MenuItemHeight
  border: number; // px — MenuBorder (the backdrop's inset)
  fontSize: number; // px — the MENU's FrameFont
  highlight: string; // MenuTextHighlightColor — the row under the mouse
  /** The bar a list too long for the screen scrolls with. Asked only when one is. */
  bar(): ScrollBarStyle | null;
}

export interface PopupOptions {
  /** The frame whose text shows the current selection (PopupTitleFrame / *Title). */
  titleEl: HTMLElement | null;
  /** Optional swatch element painted with the value instead of text (the colour menu). */
  swatchEl?: HTMLElement | null;
  /** Paint a value into the swatch (colour menu: fill it with the player colour). */
  paintSwatch?: (el: HTMLElement, value: string) => void;
  /** The open list's chrome, from the FDF's own MENU frame. */
  menu?: PopupMenuStyle | null;
}

/**
 * Shrink a label until it fits the box the FDF gave it. WC3's own font sets narrower than
 * any we can ship, so a label the game fits at its declared size ("Night Elf" in a
 * 0.08-wide race menu, "Computer (Normal)" in a name menu) would otherwise run out of the
 * widget. The type gets smaller; nothing ever spills. Below MIN_LABEL_PX it stops shrinking
 * and the ellipsis (style.css / `fitLine`) takes over instead.
 *
 * Exported for the panels that stamp one-line rows out of templates (the quest log's
 * titles): same policy, same floor — shrink first, ellipsis last, never wrap.
 */
export function fitLabel(span: HTMLElement, minScale = 0): void {
  const box = span.parentElement;
  if (!box) return;
  // The frame's declared size, kept aside: every call starts from it, or a long label would
  // ratchet the font down and the short one after it would stay tiny.
  const declared = parseFloat(box.dataset.fdfFont ?? getComputedStyle(box).fontSize);
  box.dataset.fdfFont = String(declared);
  box.style.fontSize = `${declared}px`;
  const style = getComputedStyle(box);
  const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  if (room <= 0) return;
  const floor = Math.max(MIN_LABEL_PX, declared * minScale);
  for (let size = declared; span.scrollWidth > room && size > floor; size -= 0.5) {
    box.style.fontSize = `${size - 0.5}px`;
  }
}

/** The floor `fitLabel` will not shrink past — below this the label stops being readable,
 *  and the ellipsis (style.css) takes over instead. */
const MIN_LABEL_PX = 8;

/**
 * Pin a TEXT frame's element to ONE line: no wrapping ever — shrink to fit down to the
 * floor, ellipsis beyond it. The renderer's default TEXT is `pre-wrap` (a description
 * wants its line breaks), so a row label that must never wrap opts in here.
 * `minScale` raises the floor to that share of the frame's own type, for a line whose
 * neighbours keep theirs: a name somebody typed is cut before it is set half their size.
 */
export function fitLine(el: HTMLElement, minScale = 0): void {
  const span = el.querySelector("span");
  if (!span) return;
  el.style.whiteSpace = "nowrap"; // inline, because paintText set pre-wrap inline
  span.style.display = "block";
  span.style.overflow = "hidden";
  span.style.textOverflow = "ellipsis";
  span.style.maxWidth = "100%";
  fitLabel(span, minScale);
}

/** Undo `fitLine`, for a frame whose next words may wrap. */
export function unfitLine(el: HTMLElement): void {
  const span = el.querySelector("span");
  el.style.whiteSpace = "pre-wrap";
  if (el.dataset.fdfFont) el.style.fontSize = `${el.dataset.fdfFont}px`;
  if (span) Object.assign(span.style, { display: "", overflow: "", textOverflow: "", maxWidth: "" });
}

/** The least of its own type size a typed name is set at before the ellipsis takes over. */
export const NAME_MIN_SCALE = 0.8;

/**
 * Keep a value off the label it shares a line with.
 *
 * The files lay both over ONE box, the label justified left and the value right ("Game Name:"
 * and the name), so a value longer than what the label leaves ran under it, and on past that
 * wrapped up out of the panel. The value's box is cut to start where the label's words end, and
 * the words fitted into it. Call it after every `setText`.
 */
export function fitBeside(label: HTMLElement | null, value: HTMLElement | null): void {
  const words = label?.querySelector("span");
  if (!label || !value || !words) return;
  const left = parseFloat(value.dataset.baseLeft ?? (value.dataset.baseLeft = value.style.left));
  const width = parseFloat(value.dataset.baseW ?? (value.dataset.baseW = value.style.width));
  if (!Number.isFinite(left) || !Number.isFinite(width)) return;
  const taken = words.offsetWidth + 0.6 * parseFloat(getComputedStyle(label).fontSize);
  if (!words.offsetWidth || taken >= width) return;
  value.style.left = `${left + taken}px`;
  value.style.width = `${width - taken}px`;
  fitLine(value, NAME_MIN_SCALE);
  // Measured in the fallback face, both are the wrong width once the game's lands (issue #82).
  if (!gameFontsReady() && !value.dataset.refit) {
    value.dataset.refit = "1";
    onGameFontsReady(() => { if (value.isConnected) fitBeside(label, value); });
  }
}

/** The dropdown that is currently open, if any. Only ever one, as in the game: opening a
 *  second closes the first. A per-popup `document` click listener can't do that on its own
 *  — a popup stops its own click from propagating (or the same click that opened it would
 *  immediately dismiss it), which also stops every OTHER popup's listener from ever seeing
 *  it, so two menus could sit open at once. */
let openPopup: (() => void) | null = null;

/** A dropdown: the frame itself is the closed button; the open list is a popup layer.
 *  The FDF declares the menu's own backdrop/font (StandardPopupMenuMenuTemplate) but
 *  the engine positions and fills it — so the list is ours, styled to match. */
export function buildPopup(
  el: HTMLElement,
  f: FdfFrame,
  scale: number,
  overlay: HTMLElement,
  opts: PopupOptions,
  disposers: Array<() => void>,
): PopupControl {
  el.classList.add("fdf-popup");

  const style = opts.menu ?? null;
  const menu = document.createElement("div");
  menu.className = "fdf-popup-menu";
  menu.style.fontSize = `${style?.fontSize ?? parseFloat(fontSize(f, scale))}px`;
  if (style) {
    menu.classList.add("fdf-popup-menu-chromed"); // the FDF's own backdrop draws; CSS stands down
    menu.style.padding = `${style.border}px`;
    menu.style.setProperty("--fdf-menu-highlight", style.highlight);
  }
  menu.hidden = true;
  // The menu lives on the overlay, not inside the (clipped, low) popup frame — an open
  // race menu overhangs the player rows below it.
  overlay.appendChild(menu);
  /** The MENU frame's backdrop, drawn behind the items at whatever size the list came out. */
  const chrome = document.createElement("canvas");
  chrome.className = "fdf-popup-menu-chrome";

  // The pulldown arrow the FDF hangs off the widget (PlayerSlotPopupMenuArrow1,
  // TeamButtonArrow1…) — the one piece of its chrome that a disabled dropdown drops.
  const arrow = el.querySelector<HTMLElement>(':scope > [data-frame*="Arrow"]');

  let options: Option[] = [];
  let value = "";
  let enabled = true;
  /** The press now under way began ON the list — its bar, or the knob being dragged — so the
   *  click it ends in is not a click elsewhere, wherever the pointer had got to by then. */
  let pressed = false;
  const press = (e: PointerEvent): void => { pressed = menu.contains(e.target as Node); };

  const paint = (): void => {
    const label = options.find((o) => o.value === value)?.label ?? "";
    if (opts.swatchEl && opts.paintSwatch) opts.paintSwatch(opts.swatchEl, value);
    else if (opts.titleEl) {
      opts.titleEl.textContent = label;
      fitLabel(opts.titleEl);
    }
  };

  const close = (): void => {
    menu.hidden = true;
    pressed = false;
    document.removeEventListener("pointerdown", press, true);
    el.classList.remove("fdf-popup-open");
    if (openPopup === close) openPopup = null;
  };

  const open = (): void => {
    if (!enabled || !options.length) return;
    openPopup?.(); // only one dropdown is ever open
    openPopup = close;
    menu.textContent = "";
    if (style) menu.appendChild(chrome);
    const rows = document.createElement("div");
    rows.className = "fdf-popup-rows";
    menu.appendChild(rows);
    let current: HTMLElement | null = null;
    for (const o of options) {
      const item = document.createElement("div");
      item.className = "fdf-popup-item";
      if (o.value === value) {
        item.classList.add("selected");
        current = item;
      }
      if (style) item.style.height = `${style.itemHeight}px`;
      if (opts.swatchEl && opts.paintSwatch) {
        // A menu whose closed face is a swatch drops a column of swatches: the game's own
        // colour list (PlayerSlot.fdf's TeamColorMenu) is a bordered box of colour chips and
        // prints no text at all. Each chip is a BAR — the closed face's height, stretched
        // across the column (style.css) — painted the same way as the closed face.
        item.classList.add("fdf-popup-item-swatch");
        const chip = document.createElement("div");
        chip.className = "fdf-popup-swatch";
        chip.style.height = `${opts.swatchEl.offsetHeight || (style ? style.itemHeight * 0.85 : 12)}px`;
        opts.paintSwatch(chip, o.value);
        item.appendChild(chip);
      } else {
        item.textContent = o.label;
      }
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        close();
        if (o.value === value) return;
        const prev = value;
        value = o.value;
        paint();
        // The owner may refuse the pick (see PopupControl.onChange): then the face goes back
        // to what it showed, rather than wearing a value the model never took.
        if (control.onChange?.(value) === false) {
          value = prev;
          paint();
        }
      });
      rows.appendChild(item);
    }
    // Drop the list directly under the closed button, matched to its width.
    const box = el.getBoundingClientRect();
    const host = overlay.getBoundingClientRect();
    menu.hidden = false;
    menu.style.left = `${box.left - host.left}px`;
    menu.style.top = `${box.bottom - host.top}px`;
    menu.style.minWidth = `${box.width}px`;
    // A list longer than its ceiling (24 teams, 24 colours) scrolls, beside the game's own bar:
    // PlayerSlot.fdf hangs a StandardScrollBarTemplate off its TeamColorMenu. The column keeps
    // its width and the list grows by the bar.
    const bar = rows.scrollHeight > rows.clientHeight + 1 ? style?.bar() ?? null : null;
    if (bar) {
      rows.classList.add("fdf-popup-rows-barred"); // the browser's own bar stands down
      rows.style.marginRight = `${bar.width}px`;
      menu.style.minWidth = `${box.width + bar.width}px`;
    }
    // …or above it, where the list would run off the bottom of the screen: the last player rows
    // of a long lobby sit against the panel's lower edge.
    const below = host.bottom - box.bottom, above = box.top - host.top;
    if (menu.offsetHeight > below && above > below) {
      menu.style.top = `${Math.max(0, above - menu.offsetHeight)}px`;
    }
    // The backdrop is composited to the list's own size, so its border sits on the edge —
    // which means the list must have a size first, hence after it is in the document.
    if (style) {
      const w = Math.round(menu.clientWidth), h = Math.round(menu.clientHeight);
      const painted = style.backdrop(w, h);
      const g = chrome.getContext("2d");
      chrome.width = w; chrome.height = h;
      if (painted && g) g.drawImage(painted, 0, 0);
    }
    if (bar) buildScrollBar(menu, rows, bar, style?.border ?? 0);
    // A long list opens on the choice it is showing, not on its first page.
    const at = current as HTMLElement | null;
    if (at) rows.scrollTop = at.offsetTop - rows.offsetTop - (rows.clientHeight - at.offsetHeight) / 2;
    document.addEventListener("pointerdown", press, true);
    el.classList.add("fdf-popup-open");
  };

  el.addEventListener("click", (e) => {
    e.stopPropagation();
    if (menu.hidden) open();
    else close();
  });
  popupState.set(el, () => ({ options, value }));
  // Any click elsewhere dismisses it, as it does in the game.
  const elsewhere = (): void => {
    if (pressed) pressed = false;
    else close();
  };
  document.addEventListener("click", elsewhere);
  disposers.push(() => {
    document.removeEventListener("click", elsewhere);
    document.removeEventListener("pointerdown", press, true);
  });

  const control: PopupControl = {
    setOptions(next: Option[]): void {
      options = next;
      if (!options.some((o) => o.value === value)) value = options[0]?.value ?? "";
      paint();
    },
    get value(): string { return value; },
    set value(v: string) {
      if (!options.some((o) => o.value === v)) return;
      value = v;
      paint();
    },
    setEnabled(on: boolean): void {
      enabled = on;
      if (!on) close();
      el.classList.toggle("fdf-disabled", !on);
      // A dead dropdown offers nothing to pull down, so the game takes its arrow away too:
      // WarChasers' greyed rows are bare boxes in the real client, arrowless.
      if (arrow) arrow.hidden = !on;
    },
  };
  return control;
}

// --- LISTBOX -----------------------------------------------------------------------

/**
 * The list's scrollbar, from the FDF's own SCROLLBAR frame (StandardScrollBarTemplate: a
 * tiled track, an up and a down arrow button, and a knob). The engine drives it; we draw
 * its four pieces and do the same, rather than leaving the browser's own bar in the middle
 * of the game's chrome.
 */
export interface ScrollBarStyle {
  width: number; // px — the SCROLLBAR frame's Width
  /** px — the inc/dec buttons (square). ZERO when the bar has none; see `up`/`down`. */
  arrow: number;
  knob: number; // px — the thumb's height
  track(w: number, h: number): HTMLCanvasElement | null;
  /** The stepper buttons — ABSENT on a bar that has none. `EscMenuScrollBarTemplate` is
   *  exactly that: its `ScrollBarIncButtonFrame`/`DecButtonFrame` blocks are commented out
   *  in the shipped .fdf, so every in-game bar (the message log, the chat history, a quest's
   *  description) is a bare track and knob. Falling back to the bar's own ControlBackdrop
   *  for a missing arrow — which is what a non-optional accessor forces — stamps the TRACK's
   *  art into both ends and gives it two stepper buttons the game never draws. */
  up?(w: number, h: number): HTMLCanvasElement | null;
  down?(w: number, h: number): HTMLCanvasElement | null;
  thumb(w: number, h: number): HTMLCanvasElement | null;
}


/**
 * A row icon's image, encoded ONCE per canvas. A list's rows share a handful of icons (the map
 * list's folder, its melee and custom badges per player count — ui/mapBrowser.ts caches each),
 * and re-encoding a PNG for every row on every fill was the whole of what the Custom Game
 * screen's list cost: two seconds of one search's stall on a software-rendered frame, for
 * pictures that had not changed.
 */
const iconUrls = new WeakMap<HTMLCanvasElement, string>();
function iconUrl(canvas: HTMLCanvasElement): string {
  let url = iconUrls.get(canvas);
  if (url === undefined) iconUrls.set(canvas, (url = canvas.toDataURL()));
  return url;
}

/** A scrolling, selectable list inside a CONTROL/LISTBOX frame's chrome. `ListBoxBorder`
 *  (or the edit box's border) insets the rows from the backdrop, as in the FDF. */
export function buildList(el: HTMLElement, f: FdfFrame, scale: number, bar?: ScrollBarStyle | null): ListControl {
  el.classList.add("fdf-list");

  const rows = document.createElement("div");
  rows.className = "fdf-list-rows";
  // The fallback is the game's OWN number, not a guess: both LISTBOX templates it ships —
  // StandardTemplates.fdf's StandardListBoxTemplate and BattleNetTemplates.fdf's
  // BattleNetListBoxTemplate — declare `ListBoxBorder 0.01`, and a CONTROL pressed into service
  // as a list (ListBoxWar3) declares none, so that is what the engine gives it. At 0.008 the
  // selected row's blue band ran flush into the box's border art instead of sitting inside it.
  const border = (firstProp(f, "ListBoxBorder")?.args[0]?.n ?? 0.01) * scale;
  rows.style.inset = `${border}px`;
  rows.style.fontSize = fontSize(f, scale, 0.012);
  // The rows stop where the scrollbar starts — it is beside them, not over them. `sync` moves
  // this back to the border when there is nothing to scroll and the bar goes away with it.
  if (bar) rows.style.right = `${border + bar.width}px`;
  el.appendChild(rows);
  const scrollbar = bar ? buildScrollBar(el, rows, bar, border) : null;

  let items: ListItem[] = [];
  let value: string | null = null;
  let enabled = true;

  const paint = (): void => {
    rows.textContent = "";
    for (const it of items) {
      const row = document.createElement("div");
      row.className = "fdf-list-row";
      if (it.value === value) row.classList.add("selected");
      if (it.disabled) row.classList.add("disabled");
      if (it.wrap) row.classList.add("wrap");
      if (it.title) setGameTip(row, it.title);
      if (it.icon) {
        const icon = document.createElement("img");
        icon.className = "fdf-list-icon";
        icon.src = iconUrl(it.icon);
        row.appendChild(icon);
      }
      const label = document.createElement("span");
      // A map's name is WC3 markup, not plain text — a custom map's author colours it
      // ("|cffffaa00Extreme Candy War 2004|r") and the game paints those colours rather than
      // spelling the codes out.
      label.className = "fdf-list-label";
      label.innerHTML = wc3ToHtml(it.label);
      row.appendChild(label);
      if (it.tail) {
        const tail = document.createElement("span");
        tail.className = "fdf-list-tail";
        tail.innerHTML = wc3ToHtml(it.tail);
        row.appendChild(tail);
      }
      if (it.action) {
        const action = document.createElement("button");
        action.type = "button";
        action.className = "fdf-list-action";
        if (it.action.svg) {
          action.innerHTML = it.action.svg;
          action.setAttribute("aria-label", it.action.label);
        } else action.textContent = it.action.label;
        if (it.action.title) setGameTip(action, it.action.title);
        action.addEventListener("click", (e) => {
          e.stopPropagation(); // the row is not being PICKED, its control is being pressed
          if (enabled) it.action?.onClick();
        });
        row.appendChild(action);
      }
      row.addEventListener("click", () => {
        if (!enabled || it.disabled || value === it.value) return;
        value = it.value;
        paint();
        control.onChange?.(it.value);
      });
      row.addEventListener("dblclick", () => { if (enabled && !it.disabled) control.onActivate?.(it.value); });
      row.addEventListener("contextmenu", (e) => { if (enabled) control.onContext?.(it.value, e.clientX, e.clientY); });
      rows.appendChild(row);
    }
    scrollbar?.sync();
  };

  const control: ListControl = {
    setItems(next: ListItem[]): void {
      items = next;
      if (!items.some((i) => i.value === value)) value = null;
      paint();
    },
    get value(): string | null { return value; },
    /** Set the selection WITHOUT firing onChange — this is a screen restoring its own state
     *  after a rebuild, not the user picking something. Firing here would re-enter the
     *  handler that caused the rebuild in the first place. And it does NOT scroll: the row
     *  the player just clicked is, by definition, already under their cursor — moving the
     *  list out from under it is the last thing they asked for. */
    select(v: string): void {
      if (!items.some((i) => i.value === v)) return;
      value = v;
      const at = rows.scrollTop;
      paint(); // rebuilds the rows, which resets scrollTop — put it back
      rows.scrollTop = at;
      scrollbar?.sync();
    },
    reveal(v: string): void {
      const at = items.findIndex((i) => i.value === v);
      const row = rows.children[at] as HTMLElement | undefined;
      if (!row) return;
      // Only when it is actually out of the box — a row already on screen must not be
      // yanked to an edge, which is what scrollIntoView does to one that is merely close.
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      if (top < rows.scrollTop) rows.scrollTop = top;
      else if (bottom > rows.scrollTop + rows.clientHeight) rows.scrollTop = bottom - rows.clientHeight;
      scrollbar?.sync();
    },
    get scrollTop(): number { return rows.scrollTop; },
    set scrollTop(v: number) {
      rows.scrollTop = v;
      scrollbar?.sync();
    },
    setEnabled(on: boolean): void {
      enabled = on;
      el.classList.toggle("fdf-disabled", !on);
    },
  };
  return control;
}

// --- TEXTAREA ----------------------------------------------------------------------

/**
 * A scrolling block of lines — WC3's message log, the chat history, a quest's description,
 * the Help and Tips pages. Everything about its metrics is the FDF's: `TextAreaLineHeight`
 * is the pitch of one line, `TextAreaLineGap` the space between two, `TextAreaInset` the
 * margin off the frame's edge, `TextAreaMaxLines` how many it keeps.
 *
 * The lines are WC3 markup (a player's chat is prefixed with their colour), so they go
 * through `wc3ToHtml` exactly as a list row's label does — not as textContent.
 *
 * Note the FONT: a TEXTAREA's own `FrameFont` is what draws its lines, and it is not the
 * frame's height — `EscMenuTextAreaTemplate` declares no font at all (both its FrameFont
 * lines are commented out in the shipped file) and leaves it to whoever inherits, which is
 * why the fallback here is the 0.011 every in-game text area that DOES declare one uses.
 */
export function buildTextArea(el: HTMLElement, f: FdfFrame, scale: number, bar?: ScrollBarStyle | null): TextAreaControl {
  el.classList.add("fdf-textarea");

  const inset = (firstProp(f, "TextAreaInset")?.args[0]?.n ?? 0.005) * scale;
  const lineH = (firstProp(f, "TextAreaLineHeight")?.args[0]?.n ?? 0.011) * scale;
  const gap = (firstProp(f, "TextAreaLineGap")?.args[0]?.n ?? 0) * scale;
  // `TextAreaMaxLines` is a ROLLING cap, and only the areas that stream declare one:
  // LogArea and ChatHistoryDisplay say 128 because lines arrive forever, while HelpTextArea
  // and TipsTextArea say nothing because they are handed a finished document. So an absent
  // cap means NO cap — inventing a default here trimmed the first ten lines off the Help
  // page (a 136-line file against a fabricated 128) and opened it mid-sentence.
  const maxLines = firstProp(f, "TextAreaMaxLines")?.args[0]?.n ?? Infinity;

  const rows = document.createElement("div");
  rows.className = "fdf-textarea-lines";
  rows.style.inset = `${inset}px`;
  rows.style.fontSize = fontSize(f, scale);
  rows.style.gap = `${gap}px`;
  // The rows stop where the scrollbar starts — it sits beside them, as in the game.
  if (bar) rows.style.right = `${inset + bar.width}px`;
  el.appendChild(rows);
  const scrollbar = bar ? buildScrollBar(el, rows, bar, inset) : null;

  let lines: string[] = [];

  const paint = (): void => {
    rows.textContent = "";
    for (const text of lines) {
      const line = document.createElement("div");
      line.className = "fdf-textarea-line";
      // A line box at least as tall as the FDF's pitch, but free to GROW: a long chat message
      // wraps, and pinning the height would slice the wrapped half off.
      line.style.minHeight = `${lineH}px`;
      line.innerHTML = wc3ToHtml(text);
      rows.appendChild(line);
    }
    scrollbar?.sync();
  };

  const control: TextAreaControl = {
    // A wholesale replacement is a DOCUMENT, not a stream: it is not trimmed. Only the
    // append path below rolls, which is what the cap is for.
    setLines(next: string[]): void {
      lines = next.slice();
      paint();
      rows.scrollTop = 0;
      scrollbar?.sync();
    },
    addLine(line: string): void {
      lines.push(line);
      if (lines.length > maxLines) lines = lines.slice(-maxLines);
      paint();
    },
    clear(): void {
      lines = [];
      paint();
    },
    scrollToBottom(): void {
      const stick = (): void => {
        rows.scrollTop = rows.scrollHeight;
        scrollbar?.sync();
      };
      stick();
      // …AND AGAIN ON THE NEXT FRAME. A box that has no layout yet — built detached, or
      // mounted into a screen that is still being assembled — has nothing for the write to
      // land in, and the browser silently clamps `scrollTop` to 0: the log then opens at its
      // OLDEST line, which is the one thing a log must never do (issue #146; ui/chatDialog.ts
      // met the same clamp and worked around it at its own call site).
      requestAnimationFrame(stick);
    },
    setEnabled(on: boolean): void {
      el.classList.toggle("fdf-disabled", !on);
    },
  };
  return control;
}

// --- a scrolling FRAME -------------------------------------------------------------

/**
 * A plain FRAME that SCROLLS: its children ride in a viewport clipped to the frame's own box,
 * with the FDF's scrollbar down its right — the game lobby's TeamSetupContainer, whose rows
 * (one PlayerSlot per seat, a heading per force, an Observers bench under its own) can run
 * past the 0.39 GameChatroom.fdf gives it.
 *
 * The bar is the game's (TeamSetup.fdf's own `TeamSetupScrollBar`, ui/playerSlots.ts
 * `adoptSlotRows`), but a FRAME is a bare container in every file, so scrolling one is OURS:
 * the renderer treats a FRAME that carries a SCROLLBAR child as one of these (ui/fdf/render.ts
 * `renderScrollFrame`). The bar is drawn from its own art exactly as a list's is; and as
 * everywhere else it goes away when there is nothing to scroll (`buildScrollBar.sync`), so a
 * lobby that fits is laid out exactly as it was before there was a bar at all.
 *
 * `view` is where the frame's children go. Every one of them is `position:absolute` inside
 * it, so the viewport's scroll height is the bottom of the lowest row and nothing more.
 */
export function buildScrollFrame(el: HTMLElement, bar: ScrollBarStyle | null): { view: HTMLElement; sync(): void } {
  const view = document.createElement("div");
  view.className = "fdf-scroll-view";
  // The children stop where the bar starts — it sits beside them, as a list's does. `sync`
  // gives the strip back while the bar is hidden.
  if (bar) view.style.right = `${bar.width}px`;
  el.appendChild(view);
  // A dropdown's list hangs off the overlay, not off its row: scrolled away, it would be left
  // standing over somebody else's.
  view.addEventListener("scroll", () => openPopup?.());
  const scrollbar = bar ? buildScrollBar(el, view, bar, 0) : null;
  return { view, sync: () => scrollbar?.sync() };
}

/** Draw the FDF's scrollbar down the right of `rows` and drive it: the arrows step, the
 *  knob drags, and scrolling the rows any other way (wheel, keyboard) moves the knob back. */
export function buildScrollBar(
  el: HTMLElement,
  rows: HTMLElement,
  bar: ScrollBarStyle,
  border: number,
): { sync(): void } {
  const track = document.createElement("div");
  track.className = "fdf-scrollbar";
  track.style.top = `${border}px`;
  track.style.bottom = `${border}px`;
  track.style.right = `${border}px`;
  track.style.width = `${bar.width}px`;
  el.appendChild(track);

  /** One of the bar's pieces: a canvas of the FDF's art at the SIZE THE FDF GIVES IT — the
   *  arrows and the knob are square there, and stretching them to the bar's width flattens
   *  them — centred across the bar. */
  const piece = (draw: (w: number, h: number) => HTMLCanvasElement | null, cls: string, w: number, h: number): HTMLElement => {
    const box = document.createElement("div");
    box.className = cls;
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
    box.style.left = `${(bar.width - w) / 2}px`;
    const art = draw(w, h);
    if (art) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(w);
      canvas.height = Math.round(h);
      canvas.getContext("2d")?.drawImage(art, 0, 0);
      box.appendChild(canvas);
    }
    track.appendChild(box);
    return box;
  };

  const height = el.clientHeight - 2 * border;
  const back = piece(bar.track, "fdf-scrollbar-track", bar.width, height);
  back.style.top = "0";
  // Steppers only if the FDF declares them — the in-game bars don't (ScrollBarStyle.up).
  const up = bar.up ? piece(bar.up, "fdf-scrollbar-arrow", bar.arrow, bar.arrow) : null;
  if (up) up.style.top = "0";
  const down = bar.down ? piece(bar.down, "fdf-scrollbar-arrow", bar.arrow, bar.arrow) : null;
  if (down) down.style.bottom = "0";
  const knob = piece(bar.thumb, "fdf-scrollbar-knob", bar.knob, bar.knob);

  /** The stretch of track the knob may travel: between the two arrows (the whole
   *  track when there are none). */
  const span = (): number => track.clientHeight - 2 * bar.arrow - bar.knob;

  const sync = (): void => {
    const over = rows.scrollHeight - rows.clientHeight;
    // Nothing to scroll: the WHOLE bar goes, not just the knob — the reference's Profile List
    // with two names in it draws no track and no arrows at all, and its selection band runs to
    // the box's own inner edge (issue #80). The rows get that strip of width back with it.
    track.hidden = over <= 1;
    rows.style.right = `${border + (track.hidden ? 0 : bar.width)}px`;
    if (over <= 1) return;
    knob.style.top = `${bar.arrow + (rows.scrollTop / over) * Math.max(0, span())}px`;
  };

  const step = (): number => (rows.firstElementChild as HTMLElement | null)?.offsetHeight ?? 16;
  up?.addEventListener("click", () => { rows.scrollTop -= step(); });
  down?.addEventListener("click", () => { rows.scrollTop += step(); });
  rows.addEventListener("scroll", sync);

  knob.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return; // …and so is a scrollbar's knob
    e.preventDefault();
    const from = e.clientY;
    const at = rows.scrollTop;
    const over = rows.scrollHeight - rows.clientHeight;
    const travel = span();
    const move = (m: PointerEvent): void => {
      if (travel > 0) rows.scrollTop = at + ((m.clientY - from) / travel) * over;
    };
    const drop = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
  });

  sync();
  return { sync };
}

/** True when a frame type is one of the widgets above (drawn as chrome + a controller). */
export function widgetKind(f: FdfFrame): WidgetKind | null {
  // A SLASHCHATBOX is an EDITBOX that also reads "/" commands — the chat line on the game
  // lobby (GameChatroom.fdf) and in the Battle.net chat rooms. We have no slash commands to
  // read, so what is left of it is exactly an edit box.
  // A GLUEEDITBOX is the glue screens' spelling of the same widget — the 2003 Options screen's
  // "Game Port:" box was one (OptionsMenu.fdf `GamePortEditBox`) — as GLUECHECKBOX is a CHECKBOX.
  if (f.type === "EDITBOX" || f.type === "SLASHCHATBOX" || f.type === "GLUEEDITBOX") return "edit";
  if (f.type === "POPUPMENU" || f.type === "GLUEPOPUPMENU") return "popup";
  // Check boxes and radio buttons are the SAME frame type — a GLUECHECKBOX — differing only
  // in the art their template hands them (EscMenuCheckBoxTemplate vs EscMenuRadioButtonTemplate).
  if (f.type === "GLUECHECKBOX" || f.type === "CHECKBOX" || f.type === "SIMPLECHECKBOX") return "check";
  // A horizontal SLIDER is a value control; a vertical one is a SCROLLBAR, which the list/
  // textarea widgets scroll natively — so only the horizontal form becomes a widget here.
  if (f.type === "SLIDER" && !hasFlag(f, "SliderLayoutVertical")) return "slider";
  if (f.type === "TEXTAREA") return "textarea";
  // The map/profile lists are CONTROL frames carrying a backdrop and a scrollbar
  // (MapListBox.fdf, ListBoxWar3.fdf); LISTBOX is the older, self-contained form.
  if (f.type === "LISTBOX") return "list";
  if (f.type === "CONTROL" && strProp(f, "ControlBackdrop")) return "list";
  return null;
}

export type WidgetKind = "edit" | "popup" | "list" | "check" | "textarea" | "slider";
