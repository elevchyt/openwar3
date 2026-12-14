// The map list's search box, on the Custom Game and LAN create screens.
//
// It replaced the type-ahead (issue #137: type a map's name at the list and it goes there),
// because the type-ahead had to own every letter on those two screens, and so their buttons
// lost their one-letter accelerators (Skirmish.fdf's `KEY_START_GAME_SHORTCUT` "S" and the
// rest). The ranking is unchanged — ui/mapSearch.ts — and the search still reaches every
// folder rather than only the open one. What moved is WHERE typing is a search: only inside this
// box, which is always on show across the top of the list and takes the keyboard on Ctrl+F or a
// click. Until it has the keyboard, every letter is the screen's again.
//
// Typing NARROWS the list to the maps that match, from every folder, best first, and picks the
// first; the arrows walk the matches and Enter picks one and hands the keyboard back. Escape
// empties the box (and, empty, hands the keyboard back), and the × empties it too. Nothing in
// 1.30.4 has a map search, so none of this is the game's — it was the first of three shapes
// built for the developer to choose from (a docked filter, a floating palette, a find bar).
//
// The DOM lives BESIDE the list, inside the list's own panel, so it hides, leaves — and fades
// IN — with that panel: hung on the screen's root instead, it was on show the instant the
// screen was, while the list it sits on waited for the chrome to land (ui/fdf/anim.ts, a LATE
// panel). The screen is EMPTIED on every relayout (ui/fdf/render.ts), which picking a map
// causes, so the browser hands the box back through `place` from its `fill` and it keeps its
// text and focus.

import { setGameTip } from "./gameTip";
import { ninePatch } from "./ninePatch";

/**
 * The box's dress — a Warcraft III edit box, read out of the install (the field has no FrameDef of
 * its own, so its FRAME is borrowed from one the 2003 UI already has): StandardTemplates.fdf
 * `StandardEditBoxBackdropTemplate` (Battle.net's `BattleNetEditBoxBackdropTemplate` is the same
 * art), the riveted iron frame over its dark fill — the profile name field and the Download Maps
 * dialog's own search field. The developer's pick out of four (this, the Esc menu's gold-edged
 * Save Game field, and each of the two laid flush over the list's own top border).
 *
 * The edge is the engine's 8-tile BackdropEdgeFile re-cut into a CSS nine-patch, trimmed to the
 * texels it draws (`EDGE_KEEP`, ui/ninePatch.ts — the iron is opaque to texel 21 of 64).
 */
const EDGE = "UI\\Widgets\\BattleNet\\bnet-inputbox-border.blp";
const FILL = "UI\\Widgets\\BattleNet\\bnet-inputbox-back.blp";
const EDGE_KEEP = 24;

/** The CSS variables the dressed box reads (style.css `.ow3-find-dressed`), off a BLP reader;
 *  empty when the art is not there, and the box keeps its plain look. */
export function findSkinVars(blp: (path: string) => HTMLCanvasElement | null): Record<string, string> {
  const edge = ninePatch(blp(EDGE), EDGE_KEEP);
  const fill = blp(FILL);
  if (!edge || !fill) return {};
  return {
    "--ow3-find-edge": `url(${edge.url})`,
    "--ow3-find-slice": String(edge.tile),
    "--ow3-find-fill": `url(${fill.toDataURL()})`,
  };
}

/** What the box needs from the map browser it searches. */
export interface FindHost {
  /** Every playable map `query` fits, best first, by path. */
  results(query: string): string[];
  /** Go to a map: walk into its folder and pick it, as a click on its row does. Resolves once
   *  the map is in the summary pane, preview and all. */
  pick(path: string): Promise<void>;
  /** Show only these maps in the list, in this order — or the open folder again (null). */
  setFilter(paths: string[] | null): void;
  /** Read the folders nobody has opened, so their maps answer by their own names. Resolves once
   *  every map has been read; asking again joins a read already under way. */
  warm(): Promise<void>;
  /** A search is under way (true) or done (false): the list is empty under its working ring
   *  meanwhile, and its answer goes up all at once. */
  busy(on: boolean): void;
}

/** What the empty box says. Ours: the 2003 UI has no search to borrow it from. */
const PLACEHOLDER = "Search maps (Ctrl+F)";

/**
 * How long the box waits after a keystroke before it searches. Ours. A search is not free — it
 * narrows the list (a rebuild of the whole screen), then READS the best match, its w3i and its
 * preview markers, which for a big custom map is a long stall — and run on every keystroke the
 * game froze for the length of the word. Typed in a burst, the word is now searched once, and
 * the list wears its working ring from the first key until the answer is in.
 */
const SEARCH_DELAY_MS = 200;

export class MapFind {
  private readonly root: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly clear: HTMLButtonElement;
  /** The box's row — the Download Maps glyph sits at its right end (ui/mapSitesPanel.ts). */
  readonly row: HTMLDivElement;
  private results: string[] = [];
  private at = 0; // the match the arrows stand on
  /** The box should have the keyboard — kept across a relayout, which takes the focus away. */
  private wantFocus = false;
  private screen: HTMLElement | null = null;
  private list: HTMLElement | null = null;
  /** The search a keystroke has queued (0: none). */
  private timer = 0;
  /** Bumped by every keystroke, so a search the player has already typed past ends quietly. */
  private run = 0;

  constructor(private readonly host: FindHost) {
    const root = document.createElement("div");
    root.className = "ow3-find";
    // Clicks inside stay inside: the screen under it must not take them as clicks on itself.
    root.addEventListener("pointerdown", (e) => e.stopPropagation());

    const box = document.createElement("div");
    box.className = "ow3-find-box";
    const glass = document.createElement("span");
    glass.className = "ow3-find-glass";
    glass.setAttribute("aria-hidden", "true");
    const input = document.createElement("input");
    input.className = "ow3-find-input";
    input.type = "text";
    input.placeholder = PLACEHOLDER;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("aria-label", PLACEHOLDER);
    input.addEventListener("input", () => this.queue());
    input.addEventListener("keydown", (e) => this.onKey(e));
    input.addEventListener("focus", () => { this.wantFocus = true; void this.host.warm(); });
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "ow3-find-close";
    clear.textContent = "×";
    clear.setAttribute("aria-label", "Clear");
    // An in-game hint, not the browser's `title` bubble, and never both (ui/gameTip.ts).
    setGameTip(clear, "Clear (Esc)");
    clear.addEventListener("click", () => { this.empty(); input.focus(); });
    box.append(glass, input, clear);
    root.append(box);
    this.row = box;

    this.root = root;
    this.input = input;
    this.clear = clear;
    document.addEventListener("pointerdown", this.onPointerDown, true);
    this.paint();
  }

  /** Dress the box in the install's edit-box art (`findSkinVars`). */
  skin(vars: Record<string, string>): void {
    for (const [k, v] of Object.entries(vars)) this.root.style.setProperty(k, v);
    this.root.classList.toggle("ow3-find-dressed", Object.keys(vars).length > 0);
  }

  /** What the box holds, trimmed. */
  get query(): string { return this.input.value.trim(); }

  /** Ctrl+F: give the box the keyboard, its text selected so typing replaces it. */
  focus(): void {
    this.wantFocus = true;
    this.input.focus();
    this.input.select();
  }

  /** The screen was (re)built: put the box back across the top of `list` (MapListBox). */
  place(screen: HTMLElement, list: HTMLElement | null): void {
    this.screen = screen;
    this.list = list;
    this.mount();
  }

  dispose(): void {
    window.clearTimeout(this.timer);
    this.run++;
    document.removeEventListener("pointerdown", this.onPointerDown, true);
    this.root.remove();
    this.screen = this.list = null;
  }

  /**
   * A press anywhere but the box gives the keyboard back to the screen — the one thing that
   * should, because a relayout takes the focus too and the box must win it back from that.
   * Not the input's `blur`: Chromium fires that on an input that is being REMOVED while it is
   * still connected, which is exactly what a relayout does to it, so the two look the same.
   */
  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.root.contains(e.target as Node)) this.wantFocus = false;
  };

  /** Lay the box over the list as it is now laid out. */
  private mount(): void {
    const { root, screen, list } = this;
    const host = list?.parentElement;
    if (!screen || !list || !host) { root.remove(); return; }
    // The list's PARENT, not the list: setItems repaints the list's own children.
    if (root.parentElement !== host) host.appendChild(root);
    // Every length off the list's own type and border, so the box is the list's size at any
    // window — inside its border, with the rows (and the scrollbar beside them) moved down to
    // make room rather than sitting under it with the first row hidden.
    const rows = list.querySelector<HTMLElement>(".fdf-list-rows");
    if (rows) root.style.fontSize = getComputedStyle(rows).fontSize;
    const inset = rows ? rows.offsetLeft : 0;
    // Layout offsets, which are the host's own coordinates (an FDF frame is absolutely placed in
    // its parent) and are not scaled by anything in flight the way a client rect would be.
    root.style.left = `${list.offsetLeft + inset}px`;
    root.style.top = `${list.offsetTop + inset}px`;
    root.style.width = `${list.offsetWidth - 2 * inset}px`;
    list.style.setProperty("--ow3-find-h", `${root.offsetHeight + inset}px`);
    list.classList.add("ow3-find-docked");

    if (this.wantFocus && document.activeElement !== this.input) {
      const at = this.input.selectionStart;
      this.input.focus();
      if (at !== null) this.input.setSelectionRange(at, at);
    }
  }

  /** A keystroke: put the ring up NOW, and search once the player pauses (SEARCH_DELAY_MS). */
  private queue(): void {
    window.clearTimeout(this.timer);
    const run = ++this.run;
    this.results = []; // the last word's matches: Enter and the arrows must not pick from them now
    this.host.busy(true);
    this.clear.hidden = !this.input.value;
    this.timer = window.setTimeout(() => void this.search(run), SEARCH_DELAY_MS);
  }

  /** Run the queued search now, if one is waiting — the keys that act on its answer need it. */
  private async flush(): Promise<void> {
    if (!this.timer) return;
    window.clearTimeout(this.timer);
    await this.search(this.run);
  }

  private async search(run = ++this.run): Promise<void> {
    this.timer = 0;
    const q = this.input.value.trim();
    // A map's name, colours, player count and kind are all INSIDE its file, so nothing is answered
    // until every map has been read (the ring is up meanwhile): a row from a folder nobody had
    // opened was otherwise its bare file name, and a map whose file is named something else was
    // not found at all. Only the first search of a screen ever waits.
    if (q) {
      await this.host.warm();
      if (run !== this.run) return; // typed past, emptied, or the screen is gone
    }
    this.results = q ? this.host.results(q) : [];
    this.at = 0;
    this.host.setFilter(q ? this.results : null);
    this.paint();
    try {
      if (this.results[0]) await this.host.pick(this.results[0]); // go to the best, as typed
    } finally {
      if (run === this.run) this.host.busy(false); // a later keystroke owns the ring now
    }
  }

  /** Pick the match the arrows stand on. No ring: the answer is already on show, and the arrows
   *  walking it must not empty the list under them at every step. */
  private pickAt(): void {
    const path = this.results[this.at];
    if (path) void this.host.pick(path);
  }

  /** Empty the box: the list shows its folder again, with whatever was picked still picked. */
  private empty(): void {
    if (!this.input.value) return;
    this.input.value = "";
    window.clearTimeout(this.timer);
    void this.search();
  }

  /** Hand the keyboard back to the screen, whose accelerators are live again. */
  private release(): void {
    this.wantFocus = false;
    this.input.blur();
  }

  private paint(): void {
    const q = this.input.value.trim();
    this.root.classList.toggle("ow3-find-miss", !!q && !this.results.length);
    this.clear.hidden = !this.input.value;
  }

  private onKey(e: KeyboardEvent): void {
    // The box's own keys never reach the screen: its accelerators, the list's arrows, the lot.
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      if (this.input.value) this.empty();
      else this.release();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); this.input.select(); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      // Still waiting out its delay: the search runs now and lands on its best match, which
      // is where the arrows start from anyway.
      if (this.timer) { void this.flush(); return; }
      const n = this.results.length;
      if (!n) return;
      this.at = (this.at + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      this.pickAt();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      // A search still waiting out its delay is the one the player means: run it first. Its own
      // pick is the best match, which is what Enter would have picked anyway.
      if (this.timer) void this.flush();
      else this.pickAt();
      this.release(); // the list stays narrowed; the box keeps its text until it is emptied
    }
  }
}
