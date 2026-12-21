// The kit's FORM CONTROLS, vanilla DOM (styles in ../ui.css, "Form controls"): a text or number
// field with an optional stepper, a pulldown that drops the kit's menu, a checkbox, a slider and
// a list with groups and a selected row. Each builder returns its root and a small handle; none
// of them styles anything, and none sets a cursor (the host page decides that).

/** lucide's ChevronDown, as the glue button's menu toggle wears it in the React binding. */
function chevron(): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("ow3-select__chevron");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m6 9 6 6 6-6");
  svg.append(path);
  return svg;
}

// ─── Field ──────────────────────────────────────────────────────────────────────────────────

export interface FieldOptions {
  value?: string;
  placeholder?: string;
  /** A NUMBER field: whole numbers, clamped to [min, max] when it is left (not while typing). */
  number?: { min: number; max: number; step?: number };
  /** −/+ buttons either side (number fields only). */
  stepper?: boolean;
  /** Called on every keystroke (`input`). */
  onInput?: (value: string) => void;
  /** Called when the value is settled — the field left, Enter, or a stepper press. */
  onChange?: (value: string) => void;
  title?: string;
}

export interface Field {
  readonly root: HTMLElement;
  readonly input: HTMLInputElement;
  get value(): string;
  set value(v: string);
  setDisabled(disabled: boolean): void;
  setInvalid(invalid: boolean): void;
}

export function createField(opts: FieldOptions = {}): Field {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "ow3-field";
  input.spellcheck = false;
  if (opts.placeholder) input.placeholder = opts.placeholder;
  if (opts.title) input.title = opts.title;
  input.value = opts.value ?? "";
  const num = opts.number;
  if (num) {
    input.inputMode = "numeric";
    input.classList.add("ow3-field--number");
  }
  const clamp = (raw: string): string => {
    if (!num) return raw;
    const n = Number.parseInt(raw, 10);
    return String(Math.max(num.min, Math.min(num.max, Number.isFinite(n) ? n : num.min)));
  };
  const settle = (): void => {
    const v = clamp(input.value);
    if (v !== input.value) input.value = v;
    opts.onChange?.(v);
  };
  input.addEventListener("input", () => opts.onInput?.(input.value));
  input.addEventListener("change", settle);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
    if (num && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      step(e.key === "ArrowUp" ? 1 : -1);
    }
  });
  const step = (dir: number): void => {
    if (!num) return;
    const n = Number.parseInt(input.value, 10) || 0;
    input.value = clamp(String(n + dir * (num.step ?? 1)));
    opts.onInput?.(input.value);
    opts.onChange?.(input.value);
  };

  let root: HTMLElement = input;
  const buttons: HTMLButtonElement[] = [];
  if (num && opts.stepper) {
    root = document.createElement("span");
    root.className = "ow3-stepper";
    const mk = (text: string, dir: number, label: string): HTMLButtonElement => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ow3-field-btn";
      b.textContent = text;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", () => step(dir));
      buttons.push(b);
      return b;
    };
    root.append(mk("−", -1, "Less"), input, mk("+", 1, "More"));
  }
  return {
    root,
    input,
    get value() {
      return input.value;
    },
    set value(v: string) {
      input.value = v;
    },
    setDisabled(disabled) {
      input.disabled = disabled;
      for (const b of buttons) b.disabled = disabled;
    },
    setInvalid(invalid) {
      input.classList.toggle("is-invalid", invalid);
    },
  };
}

/** A square button for a field's side ("…" for a picker). */
export function createFieldButton(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ow3-field-btn";
  b.textContent = text;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", onClick);
  return b;
}

// ─── Select ─────────────────────────────────────────────────────────────────────────────────

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  /** A second, smaller line in the open menu. */
  sub?: string;
}

export interface SelectOptions<T extends string = string> {
  options: ReadonlyArray<SelectOption<T>>;
  value?: T;
  onChange?: (value: T) => void;
  title?: string;
}

export interface Select<T extends string = string> {
  readonly root: HTMLElement;
  get value(): T;
  set value(v: T);
  setOptions(options: ReadonlyArray<SelectOption<T>>, value?: T): void;
  setDisabled(disabled: boolean): void;
}

/** The one pulldown open at a time: opening another closes it, as a native one does. */
let openSelect: (() => void) | null = null;

export function createSelect<T extends string = string>(opts: SelectOptions<T>): Select<T> {
  const root = document.createElement("span");
  root.className = "ow3-select";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ow3-field ow3-select__button";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  if (opts.title) button.title = opts.title;
  const shown = document.createElement("span");
  shown.className = "ow3-select__value";
  button.append(shown, chevron());
  const menu = document.createElement("div");
  menu.className = "ow3-menu";
  menu.setAttribute("role", "listbox");
  menu.hidden = true;
  root.append(button, menu);

  let options = [...opts.options];
  let value: T = opts.value ?? options[0]?.value ?? ("" as T);
  const paint = (): void => {
    shown.textContent = options.find((o) => o.value === value)?.label ?? "—";
  };
  const close = (): void => {
    if (menu.hidden) return;
    menu.hidden = true;
    root.classList.remove("is-open");
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (openSelect === close) openSelect = null;
  };
  const outside = (e: Event): void => {
    if (!root.contains(e.target as Node)) close();
  };
  const choose = (v: T): void => {
    close();
    button.focus();
    if (v === value) return;
    value = v;
    paint();
    opts.onChange?.(v);
  };
  const open = (): void => {
    openSelect?.();
    menu.replaceChildren();
    for (const o of options) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "ow3-menu__item";
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(o.value === value));
      item.classList.toggle("is-selected", o.value === value);
      const label = document.createElement("span");
      label.className = "ow3-menu__label";
      label.textContent = o.label;
      item.append(label);
      if (o.sub) {
        const sub = document.createElement("span");
        sub.className = "ow3-menu__sub";
        sub.textContent = o.sub;
        item.append(sub);
      }
      item.addEventListener("click", () => choose(o.value));
      menu.append(item);
    }
    menu.hidden = false;
    root.classList.add("is-open");
    button.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", outside, true);
    openSelect = close;
    (menu.querySelector(".is-selected") as HTMLElement | null)?.focus();
  };
  button.addEventListener("click", () => (menu.hidden ? open() : close()));
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      e.stopPropagation();
      close();
      button.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    if (menu.hidden) {
      // Arrows on the closed field step through the choices, as a native select does.
      const i = options.findIndex((o) => o.value === value);
      const next = options[Math.max(0, Math.min(options.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next && next.value !== value) choose(next.value);
      return;
    }
    const items = [...menu.querySelectorAll<HTMLElement>(".ow3-menu__item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[Math.max(0, Math.min(items.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  });
  paint();
  return {
    root,
    get value() {
      return value;
    },
    set value(v: T) {
      value = v;
      paint();
    },
    setOptions(next, v) {
      options = [...next];
      if (v !== undefined) value = v;
      else if (!options.some((o) => o.value === value)) value = options[0]?.value ?? ("" as T);
      paint();
    },
    setDisabled(disabled) {
      close();
      button.disabled = disabled;
    },
  };
}

// ─── Checkbox ───────────────────────────────────────────────────────────────────────────────

export interface Check {
  readonly root: HTMLLabelElement;
  readonly input: HTMLInputElement;
  get checked(): boolean;
  set checked(v: boolean);
  setDisabled(disabled: boolean): void;
}

export function createCheck(label: string, opts: { checked?: boolean; onChange?: (checked: boolean) => void; title?: string } = {}): Check {
  const root = document.createElement("label");
  root.className = "ow3-check";
  if (opts.title) root.title = opts.title;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = opts.checked ?? false;
  const text = document.createElement("span");
  text.textContent = label;
  root.append(input, text);
  input.addEventListener("change", () => opts.onChange?.(input.checked));
  return {
    root,
    input,
    get checked() {
      return input.checked;
    },
    set checked(v: boolean) {
      input.checked = v;
    },
    setDisabled(disabled) {
      input.disabled = disabled;
    },
  };
}

// ─── Slider ─────────────────────────────────────────────────────────────────────────────────

export interface Slider {
  readonly root: HTMLInputElement;
  get value(): number;
  set value(v: number);
}

export function createSlider(opts: { min: number; max: number; step?: number; value?: number; onInput?: (v: number) => void; title?: string }): Slider {
  const root = document.createElement("input");
  root.type = "range";
  root.className = "ow3-slider";
  root.min = String(opts.min);
  root.max = String(opts.max);
  root.step = String(opts.step ?? 1);
  root.value = String(opts.value ?? opts.min);
  if (opts.title) root.title = opts.title;
  root.addEventListener("input", () => opts.onInput?.(Number(root.value)));
  return {
    root,
    get value() {
      return Number(root.value);
    },
    set value(v: number) {
      root.value = String(v);
    },
  };
}

// ─── List ───────────────────────────────────────────────────────────────────────────────────

export interface ListItem {
  /** What `onSelect` is handed back. */
  key: string;
  label: string;
  /** Small text at the row's right end. */
  note?: string;
  title?: string;
}

export interface ListGroup {
  /** The group's caption; empty for none. */
  title: string;
  items: ListItem[];
}

export interface List {
  readonly root: HTMLElement;
  /** Replace every row. The selection is kept when its key is still there. */
  set(groups: ListGroup[], empty?: string): void;
  get selected(): string | null;
  select(key: string | null, scroll?: boolean): void;
}

export function createList(opts: { onSelect?: (key: string) => void; onActivate?: (key: string) => void; label?: string } = {}): List {
  const root = document.createElement("div");
  root.className = "ow3-list";
  root.tabIndex = 0;
  root.setAttribute("role", "listbox");
  if (opts.label) root.setAttribute("aria-label", opts.label);
  let selected: string | null = null;
  const rows = new Map<string, HTMLElement>();
  const order: string[] = [];
  const mark = (scroll: boolean): void => {
    for (const [k, el] of rows) {
      const on = k === selected;
      el.classList.toggle("is-selected", on);
      el.setAttribute("aria-selected", String(on));
      if (on && scroll) el.scrollIntoView({ block: "nearest" });
    }
  };
  const pick = (key: string): void => {
    selected = key;
    mark(true);
    opts.onSelect?.(key);
  };
  root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && selected) {
      opts.onActivate?.(selected);
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const at = selected ? order.indexOf(selected) : -1;
    const next = order[Math.max(0, Math.min(order.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) pick(next);
  });
  return {
    root,
    set(groups, empty) {
      root.replaceChildren();
      rows.clear();
      order.length = 0;
      for (const g of groups) {
        if (!g.items.length) continue;
        if (g.title) {
          const h = document.createElement("div");
          h.className = "ow3-list__group";
          h.textContent = g.title;
          root.append(h);
        }
        for (const it of g.items) {
          const row = document.createElement("div");
          row.className = "ow3-list__row";
          row.setAttribute("role", "option");
          if (it.title) row.title = it.title;
          const label = document.createElement("span");
          label.className = "ow3-list__label";
          label.textContent = it.label;
          row.append(label);
          if (it.note) {
            const note = document.createElement("small");
            note.className = "ow3-list__note";
            note.textContent = it.note;
            row.append(note);
          }
          row.addEventListener("click", () => pick(it.key));
          row.addEventListener("dblclick", () => opts.onActivate?.(it.key));
          rows.set(it.key, row);
          order.push(it.key);
          root.append(row);
        }
      }
      if (!order.length && empty) {
        const e = document.createElement("div");
        e.className = "ow3-list__empty";
        e.textContent = empty;
        root.append(e);
      }
      if (selected && !rows.has(selected)) selected = null;
      mark(false);
    },
    get selected() {
      return selected;
    },
    select(key, scroll = true) {
      selected = key;
      mark(scroll);
    },
  };
}
