import { MELEE_INSANE, MELEE_NEWBIE, MELEE_NORMAL } from "../ai/ids";
import type { FdfFrame } from "./fdf/parser";
import { numProp, type FdfLibrary } from "./fdf/library";
import type { FdfScreen } from "./fdf/render";
import type { Option } from "./fdf/widgets";
import { OBSERVER_NAME, type Controller } from "./lobby";
import { adopt, arg, findFrame, num, setProp, size, str } from "./mapBrowser";

// The player rows — one `UI\FrameDef\Glue\PlayerSlot.fdf` per slot, stacked under the map's
// own force headings — and everything about laying them out.
//
// This started inside ui/fdfSkirmish.ts and came out when the LAN game lobby (ui/fdfLanLobby.ts,
// UI\FrameDef\Glue\GameChatroom.fdf) turned out to be the same rows again: the engine drops
// PlayerSlot.fdf into a `TeamSetupContainer` on BOTH screens, from the same file, under the
// same force headings. Same reason ui/mapBrowser.ts exists — two screens the engine composes
// from one template get composed from one piece of code.
//
// What is NOT here is what each screen does with the rows: the Custom Game screen seats
// computers and the lobby seats people, and those rules belong to their own screens.

export const PLAYER_SLOT_FDF = "UI\\FrameDef\\Glue\\PlayerSlot.fdf";

/**
 * One entry of an empty slot's name menu.
 *
 * A computer appears once per `MeleeDifficulty()` (src/ai/ids.ts) — and, since issue #124,
 * once per AI as well: Blizzard's ported melee scripts and OpenWar3's own Computer+
 * (src/ai/plus/) are two different opponents at the same three difficulties.
 *
 * All of them share ONE controller. Neither the difficulty nor the AI is a different kind of
 * occupant — every check that asks "is somebody in this seat" (`seated`, the loading screen's
 * roster, the config's filter) means the same thing at all six — so both ride alongside as
 * plain fields rather than splitting `Controller` into six near-identical members.
 */
export interface SlotOption {
  /** The menu's value, and what a row stores. */
  value: string;
  label: string;
  controller: Controller;
  /** `MeleeDifficulty()` for a computer row; absent on Open/Closed. */
  ai?: number;
  /** This computer runs **Computer+**, OpenWar3's own improved melee AI (src/ai/plus/), rather
   *  than Blizzard's ported scripts. Six computer entries exist rather than three because the
   *  Advanced Options checkbox swaps which trio a row's menu offers — see `slotOptionsFor`. */
  plus?: boolean;
}

/**
 * Every slot option, both AIs' worth.
 *
 * A screen never shows all six: `slotOptionsFor` picks the trio the Custom Game screen's
 * "Computer+ (Improved AI)" checkbox has selected. They live in ONE table because everything
 * that reads a stored row back — `slotOption`, `labelOf`, the owner line under a hovered enemy
 * — has to resolve whichever value the row was saved with.
 *
 * The classic labels are the game's own (`UI\FrameDef\Glue\GlobalStrings.fdf` writes
 * COMPUTER_NEWBIE "Computer (Easy)", COMPUTER_NORMAL, COMPUTER_INSANE). The Computer+ ones are
 * OURS — no key in GlobalStrings names an AI Blizzard never shipped — and they are kept here
 * beside the labels they mirror rather than in the FDF overrides layer (src/overrides/),
 * because `labelOf` is asked for them by code that has no FDF library in scope: the owner line
 * of a hover tooltip is drawn mid-match.
 */
export const SLOT_OPTIONS: readonly SlotOption[] = [
  { value: "open", label: "Open", controller: "open" },
  { value: "closed", label: "Closed", controller: "closed" },
  { value: "computer-easy", label: "Computer (Easy)", controller: "computer", ai: MELEE_NEWBIE },
  { value: "computer", label: "Computer (Normal)", controller: "computer", ai: MELEE_NORMAL },
  { value: "computer-insane", label: "Computer (Insane)", controller: "computer", ai: MELEE_INSANE },
  { value: "computerplus-easy", label: "Computer+ (Easy)", controller: "computer", ai: MELEE_NEWBIE, plus: true },
  { value: "computerplus", label: "Computer+ (Normal)", controller: "computer", ai: MELEE_NORMAL, plus: true },
  { value: "computerplus-insane", label: "Computer+ (Insane)", controller: "computer", ai: MELEE_INSANE, plus: true },
];

/** What a slot's name menu offers when Computer+ is (or is not) switched on: the two empty
 *  states, then that AI's three difficulties and only those. Issue #124 — "replaces the
 *  Computer player options with Computer+ options as well when the checkbox is ticked". */
export function slotOptionsFor(plus: boolean): SlotOption[] {
  return SLOT_OPTIONS.filter((o) => o.controller !== "computer" || !!o.plus === plus);
}

/** The option a (controller, difficulty, AI) triple is showing — the row's menu value. Anything
 *  the menu does not offer (a human's own seat, a map's neutral player) falls through to the
 *  controller itself, which is what those rows print. */
export function slotOptionValue(controller: Controller, ai?: number, plus = false): string {
  if (controller !== "computer") return controller;
  const want = ai ?? MELEE_NORMAL;
  return SLOT_OPTIONS.find((o) => o.controller === "computer" && o.ai === want && !!o.plus === plus)?.value ?? "computer";
}

/** The option a menu value names. */
export function slotOption(value: string): SlotOption | undefined {
  return SLOT_OPTIONS.find((o) => o.value === value);
}

export { HANDICAPS } from "./lobby";

/** The menu label a slot-option value shows ("Computer (Normal)"). */
export function labelOf(value: string): string {
  return slotOption(value)?.label ?? value;
}

/**
 * What a player slot is CALLED once the match is running — the owner line of a hover tooltip,
 * the Allies rows, the name a chat line arrives under, and `GetPlayerName` (so the melee
 * dialog's "%s was victorious." too).
 *
 * **`melee` is the whole rule.** On a melee map every slot is the LOBBY's: it seated whoever is
 * in it, and the w3i player record the map fills is boilerplate — Echo Isles' two slots are
 * TRIGSTR_001/TRIGSTR_003, which its own war3map.wts resolves to "Player 1" and "Player 2", the
 * World Editor's placeholders. Letting those win put a bare "Player 2" over a computer's units
 * for a whole match when the lobby had seated a "Computer+ (Insane)" there.
 *
 * On a scenario or a campaign chapter the reverse holds, and it is why the field is read at all:
 * a mission NAMES the sides it fields — "Illidan's Naga", "Wild Mur'guls", "Night Elf Villagers"
 * — and that is what WC3 prints under a hovered enemy. Reading "Computer (Normal)" over one of
 * those is a melee lobby's answer given to a mission.
 *
 * A player the lobby never seated (neutral, rescuable) only ever takes the map's name at all:
 * nobody is playing them, so a computer's label would be a lie about them.
 */
export function slotLabel(slot: NamedSlot, melee: boolean): string {
  return slotNaming(slot, melee).label;
}

/** `slotLabel`'s answer, and whether it is a PERSON's own name — the only names
 *  `playerLabels` numbers apart. */
function slotNaming(slot: NamedSlot, melee: boolean): { label: string; numbered: boolean } {
  const seated = slot.controller === "user" || slot.controller === "computer";
  // The lobby's own answer: WHO is in the seat. An AI slot reads back the exact entry its name
  // menu showed, Computer+ included — one table answers both — so the in-game name is the lobby
  // label letter for letter, which is what issue #124 asks for.
  const lobby = slot.controller === "computer"
    ? labelOf(slotOptionValue("computer", slot.aiDifficulty, slot.aiPlus === true))
    : slot.playerName?.trim() || `Player ${slot.id + 1}`;
  const human = slot.controller === "user";
  // A Computer+ seat plays under the name it was given at launch ("AI_WarmTheory",
  // ui/aiNames.ts) on every kind of map, as a person does.
  if (slot.controller === "computer" && slot.aiPlus && slot.playerName?.trim()) return { label: slot.playerName.trim(), numbered: false };
  if (melee && seated) return { label: lobby, numbered: human };
  // A PERSON is called by their own name on every kind of map: the w3i's name for the seat is
  // the map's label for an empty chair, and WC3 prints the account that sat down in it. And a
  // computer the LOBBY put in a seat the map leaves to players (`mapController` "user") is the
  // lobby's too — it reads "Computer (Normal)" in the game, not the chair's name. Bleach vs One
  // Piece names its twelve player seats "Computer [1]"…"Computer [12]", so the person in seat 0
  // played a whole match as "Computer [1]" beside five Computer+ seats that said the same.
  // What keeps the map's name is a side the MAP fields — a slot it types as a computer, or a
  // campaign's (which says nothing here and so stays as it was).
  if (human && slot.playerName?.trim()) return { label: lobby, numbered: true };
  if (slot.controller === "computer" && slot.mapController === "user") return { label: lobby, numbered: false };
  const map = slot.name?.trim();
  if (map) return { label: map, numbered: false };
  return seated ? { label: lobby, numbered: human } : { label: `Player ${slot.id + 1}`, numbered: false };
}

/**
 * Every name a match plays under, by player id: `slotLabel` for each slot and the typed name for
 * each seat on a LAN bench — with HUMAN twins told apart. Two people who both kept the
 * profile's "Player" read "Player (1)" / "Player (2)", numbered in seat order.
 *
 * One function rather than a pass in each caller, because the in-game names (owner line, chat,
 * Allies rows, `GetPlayerName`) and the loading screen's roster have to number the SAME twins
 * the same way — so both hand it the whole config, bench included, even though the roster
 * never prints the bench: an observer who shares a player's name numbers that player on both.
 *
 * Only PEOPLE are numbered. Three "Computer (Normal)" seats stay three "Computer (Normal)" —
 * the label says what the seat is, not who, and the developer asked for computers to be left
 * alone. Nor is a mission's own side name: that is the map's text, read back by its triggers
 * through `GetPlayerName`, and two sides a map chose to call alike stay so.
 */
export function playerLabels(
  slots: readonly NamedSlot[],
  melee: boolean,
  observers: ReadonlyArray<{ id: number; name: string }> = [],
): Map<number, string> {
  const named = [
    ...[...slots].sort((a, b) => a.id - b.id).map((s) => ({ id: s.id, ...slotNaming(s, melee) })),
    ...observers.map((o) => ({ id: o.id, label: o.name.trim() || OBSERVER_NAME, numbered: true })),
  ];
  const total = new Map<string, number>();
  for (const n of named) if (n.numbered) total.set(n.label, (total.get(n.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  const out = new Map<number, string>();
  for (const n of named) {
    if (!n.numbered || (total.get(n.label) ?? 0) < 2) {
      out.set(n.id, n.label);
      continue;
    }
    const k = (seen.get(n.label) ?? 0) + 1;
    seen.set(n.label, k);
    out.set(n.id, `${n.label} (${k})`);
  }
  return out;
}

/** What `slotLabel` needs of a seat — the naming fields of `MeleeConfig`'s `SlotConfig`
 *  (ui/lobby.ts), spelled out here so this file stays a table and imports no match config. */
export interface NamedSlot {
  id: number;
  controller: Controller;
  /** The MAP's own name for the side (w3i player record). */
  name?: string;
  /** What the MAP types the slot as (w3i player record) — "user" is a seat it leaves to the
   *  lobby. Absent where nobody chose who sits there (a campaign chapter). */
  mapController?: "user" | "computer";
  /** The person in the seat, by the name they play under. */
  playerName?: string;
  /** `MeleeDifficulty()`, on a computer the lobby seated. */
  aiDifficulty?: number;
  /** …and whether that computer is a Computer+ (src/ai/plus/). */
  aiPlus?: boolean;
}

/** A run of player rows under one heading. A melee map has a single, unnamed group (its rows
 *  just stack from the top of the panel); a custom map has one per FORCE it declares, and the
 *  lobby prints the map's own name for it over that force's rows. */
export interface Group {
  name: string;
  /** Indices into the screen's slot array — which is also each row's widget suffix. */
  rows: number[];
}

/** What `forceGroups` needs of a map: the forces it declares, if any. */
export interface ForceMap {
  forces: ReadonlyArray<{ name: string; players: number[] }>;
}

/** Split the player rows into the map's forces, in the order the map declares them.
 *  `slotIds[i]` is the map player id of row `i`. */
export function forceGroups(map: ForceMap, slotIds: readonly number[]): Group[] {
  const groups: Group[] = [];
  for (const force of map.forces) {
    const rows = slotIds.map((id, i) => (force.players.includes(id) ? i : -1)).filter((i) => i >= 0);
    if (rows.length) groups.push({ name: force.name, rows });
  }
  // A map with no forces of its own (every melee map) — or one whose forces hold nobody we
  // can seat — is one plain run of rows.
  const seated = new Set(groups.flatMap((g) => g.rows));
  const rest = slotIds.map((_, i) => i).filter((i) => !seated.has(i));
  if (rest.length) groups.push({ name: "", rows: rest });
  return groups;
}

/** The most player rows a lobby can hold: 24 since 1.29, whatever the match's own table. */
const MAX_ROWS = 24;

/** Frame names of the dropdowns PlayerSlot declares as plain BUTTONs (TeamButton /
 *  ColorButton), for every row a map could have. Pass to `mountFdfScreen`'s `dropdownButtons`
 *  — it is read once at mount, before a map (and so a slot count) is known. Short of the rows a
 *  map has, the ones past the end are plain buttons nobody fills: a 23-player map's rows 13–23
 *  stood with empty Team and Colour boxes. */
export function dropdownButtonNames(rows: number = MAX_ROWS): string[] {
  const names: string[] = [];
  for (let i = 0; i < rows; i++) names.push(`TeamButton${i}`, `ColorButton${i}`);
  return names;
}

export function teamOptions(rows: number): Option[] {
  return Array.from({ length: Math.max(rows, 2) }, (_, i) => ({ value: String(i), label: `Team ${i + 1}` }));
}

/** The frame name of group `g`'s heading. */
export const forceLabelName = (g: number): string => `ForceLabel${g}`;

/** Put the map's own force names in the heading frames `buildSlotRows` made for them. */
export function fillForceLabels(s: FdfScreen, groups: Group[]): void {
  groups.forEach((g, i) => { if (g.name) s.setText(forceLabelName(i), g.name); });
}

/**
 * The rows (and their headings) for `groups`, anchored down the top of `container`.
 *
 * PlayerSlot declares its own Height (0.025) and chains its five widgets left-to-right off its
 * own LEFT edge, so only the y is ours. Hand the result to `adopt(root, container, …)`.
 */
export function buildSlotRows(lib: FdfLibrary, groups: Group[], container: string, online?: OnlineRows): FdfFrame[] {
  const slot = lib.resolveRoot("PlayerSlot");
  if (!slot) return [];
  if (online) fitOnlineRow(slot, online);
  setProp(findFrame(slot, "HandicapMenu"), "Width", [num(HANDICAP_WIDTH)]);
  const built: FdfFrame[] = [];
  let y = 0;
  groups.forEach((group, g) => {
    if (group.name) {
      const label = lib.resolveRoot("StandardLabelTextTemplate");
      if (label) {
        label.name = forceLabelName(g);
        size(label, 0.3, FORCE_PITCH);
        // A heading, not a title: it sits a size under the label type the template carries.
        setProp(label, "FrameFont", [str("MasterFont"), num(FORCE_FONT), str("")]);
        setProp(label, "SetPoint", [arg("TOPLEFT"), str(container), arg("TOPLEFT"), num(FORCE_INDENT), num(-y)]);
        built.push(label);
        y += FORCE_PITCH;
      }
    }
    const x = group.name ? ROW_INDENT : 0; // only a group under a heading is indented under it
    for (const i of group.rows) {
      const row = suffixed(slot, String(i));
      setProp(row, "SetPoint", [arg("TOPLEFT"), str(container), arg("TOPLEFT"), num(x), num(-y)]);
      built.push(row);
      y += ROW_PITCH;
    }
  });
  return built;
}

/**
 * Put `buildSlotRows`' rows in `container`, with the bar that SCROLLS them when a map has more
 * than fit — on both screens, which give the container the same 0.46375 × 0.39 (Skirmish.fdf,
 * GameChatroom.fdf): fifteen rows at the row pitch, against the 24 seats a map may have, a
 * heading per force and the lobby's Observers bench.
 *
 * The bar is the game's own: TeamSetup.fdf, the file the engine fills this container from, is
 * nothing BUT a `TeamSetupScrollBar` — a `StandardScrollBarTemplate` down the TOPRIGHT, the bar
 * the map list wears. Handing a FRAME a SCROLLBAR is what makes it a viewport
 * (ui/fdf/widgets.ts `buildScrollFrame`), and the bar is drawn only while the rows overrun the
 * box, so a lobby that fits has none.
 */
export function adoptSlotRows(root: FdfFrame, lib: FdfLibrary, groups: Group[], container: string, online?: OnlineRows): void {
  const rows = buildSlotRows(lib, groups, container, online);
  const bar = lib.resolveRoot("StandardScrollBarTemplate");
  if (bar) {
    bar.name = "TeamSetupScrollBar";
    rows.push(bar);
    // The bar stands down the container's RIGHT edge, and the file's width is the rows' own — a
    // PlayerSlot's Handicap box ends a hair inside it, and a row under a force heading is
    // indented ROW_INDENT further. So the box grows by the bar and that indent, or the widest
    // row's Handicap runs under the bar's strip and the viewport clips it. The rows anchor
    // TOPLEFT and do not move; the chrome's panel has the room.
    const box = findFrame(root, container);
    const barW = numProp(bar, "Width") ?? 0.0165;
    setProp(box, "Width", [num(((box && numProp(box, "Width")) ?? TEAM_SETUP_W) + barW + ROW_INDENT + (online?.widen ?? 0))]);
  }
  adopt(root, container, rows);
}

/** What the game lobby's rows need that the Custom Game screen's do not. */
export interface OnlineRows {
  /** How much wider than the file's the rows may be: the room this screen's panel has beside them. */
  widen: number;
}

/** PlayerSlot.fdf's own `DownloadValue` and `NameMenu` widths, and the gap between the two. */
const FILE_DOWNLOAD_W = 0.0225;
const FILE_DOWNLOAD_GAP = 0.0035;
const FILE_NAME_W = 0.178125;
/** The column as the lobby draws it. The file's holds "42%" in the engine's font and no more in
 *  ours: "100%" ran under the name box. So it is as wide as "100%" at the row's own type size
 *  (0.011, every box's), set against its right edge so that the figures line up, with the same
 *  clear space before the name box whatever they say. */
const DOWNLOAD_W = 0.031;
const DOWNLOAD_GAP = 0.0065;
const DOWNLOAD_FONT = 0.011;

/** Room for the map-download figure, and the rest of `widen` for the player's name. */
function fitOnlineRow(slot: FdfFrame, online: OnlineRows): void {
  const pct = findFrame(slot, "DownloadValue");
  setProp(pct, "Width", [num(DOWNLOAD_W)]);
  setProp(pct, "FrameFont", [str("MasterFont"), num(DOWNLOAD_FONT), str("")]);
  setProp(pct, "FontJustificationH", [arg("JUSTIFYRIGHT")]);
  const name = findFrame(slot, "NameMenu");
  const taken = DOWNLOAD_W + DOWNLOAD_GAP - FILE_DOWNLOAD_W - FILE_DOWNLOAD_GAP;
  setProp(name, "Width", [num(FILE_NAME_W + online.widen - taken)]);
  setProp(name, "SetPoint", [arg("LEFT"), str("DownloadValue"), arg("RIGHT"), num(DOWNLOAD_GAP), num(0)]);
}

/** TeamSetupContainer's width in both files — the rows' own. */
const TEAM_SETUP_W = 0.46375;

/**
 * The handicap dropdown, wider than the 0.05 PlayerSlot.fdf gives it.
 *
 * Every dropdown in the row declares the same type size (`FrameFont "MasterFont",0.011`
 * on PlayerSlotPopupMenu's title), and WC3's own font sets "100%" inside 0.05 at that
 * size. Ours does not — the same gap `POPUP_LABEL_SCALE` exists for — so `fitLabel` was
 * shrinking the handicap label alone, seven steps down to 9.6px against the 13.1px of the
 * Name/Race/Team boxes beside it, and past the floor the ellipsis cut it to "10…".
 *
 * The label's room is the widget less the title's `FontJustificationOffset` (0.01) on the
 * left and `PopupButtonInset` + the arrow (0.01 + 0.011) on the right, which leaves 0.019
 * of the 0.05 for text where "100%" wants ~0.025. This is that, with a little slack —
 * the value reads at the row's own size, and nothing is cut. Widening it moves only
 * PingValue, which chains off its right edge and is empty outside a network game.
 */
const HANDICAP_WIDTH = 0.06;

/** One line of the team-setup panel: a player row (PlayerSlot is 0.025 tall) or a force's
 *  heading. The rows sit shoulder to shoulder in the reference, so the pitch is barely more
 *  than the row itself. */
export const ROW_PITCH = 0.026;
/** The rows are indented under their heading, and the heading itself sits in a little from
 *  the panel's left edge. */
export const ROW_INDENT = 0.012;
const FORCE_INDENT = 0.006;

/** The force heading's type size (StandardLabelTextTemplate's own 0.013 sets too loud here). */
const FORCE_FONT = 0.0095;
/** The line a heading takes up: its own type and no more — it should crowd the rows it names,
 *  not float between them. */
const FORCE_PITCH = 0.0155;

/**
 * A copy of `frame` with EVERY name in its subtree suffixed — "RaceMenu" → "RaceMenu3" —
 * and every reference to those names rewritten to match. Ten PlayerSlot rows are ten
 * copies of one template, and the layout solver resolves a `SetPoint … "NameMenu"` by
 * NAME across the whole screen: without this, every row's widgets would chain off the
 * last row's, and the rows would collapse on top of each other.
 */
function suffixed(frame: FdfFrame, suffix: string): FdfFrame {
  const names = new Set<string>();
  (function collect(f: FdfFrame): void {
    if (f.name) names.add(f.name);
    f.children.forEach(collect);
  })(frame);

  return (function rewrite(f: FdfFrame): FdfFrame {
    return {
      type: f.type,
      name: f.name ? f.name + suffix : "",
      inherits: null, // `frame` is already resolved, so nothing is left to inherit
      withChildren: false,
      props: f.props.map((p) => ({
        key: p.key,
        args: p.args.map((a) => (a.str && names.has(a.s) ? str(a.s + suffix) : a)),
      })),
      children: f.children.map(rewrite),
    };
  })(frame);
}
