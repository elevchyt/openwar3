// The HEADLESS TEST TOOL's page (docs/headless-tests.md): Setup and Runs, built from the UI kit's
// DOM binding (@openwar3/ui/dom) and nothing else — no framework, no game screen. The layout is
// the developer's mockup (the plan's mockup-setup.png / mockup-runs.png).
//
// The page only DESCRIBES a batch; the shell (../shell/tool.mjs, through `window.ow3lab`) checks
// it, runs it, writes the files and decides which of them may be opened. The batch the page keeps
// is the same JSON object the command line takes (../runner/batch.mjs), so Save configuration writes
// exactly what `--headless-batch` reads, and the last setup is that object remembered.

import "@openwar3/ui/fonts.css";
import "@openwar3/ui/ui.css";
import "./style.css";
import "../../../src/ui/noDrag";
import { bindHotkeys, createGlueButton, createPanel, createProgressBar, type ProgressBar } from "@openwar3/ui/dom";
import {
  createCheck, createField, createFieldButton, createList, createSelect, createSlider,
  type ListGroup, type Select, type SelectOption,
} from "@openwar3/ui/dom/forms";
import { customMapForPlus } from "../../../src/ai/plus/customMaps";
import { parseMapInfo, type MapInfo } from "../../../src/world/mapInfo";
import { TILESET_NAMES } from "../../../src/world/tilesetNames";
import { FolderCog, Info, Save, createElement as lucideIcon, type IconNode } from "lucide";
import type { Ai, Batch, BatchSlot, LabInfo, Race, RunView, Summary } from "./lab";

const lab = window.ow3lab;
const root = document.getElementById("lab")!;

/** WC3's player colours by slot (src/ui/hud.ts PLAYER_COLORS — the same twelve; copied rather than
 *  imported, since that module is the match's HUD). */
const COLORS = ["#ff0303", "#0042ff", "#1ce6b9", "#540081", "#fffc01", "#fe8a0e", "#20c000", "#e55bb0", "#959697", "#7ebff1", "#106246", "#4e2a04"];
const MIN_SPEED = 100;
const MAX_SPEED = 10000;
/** The batch's ceilings (runner/batch.mjs MAX_RUNS / MAX_AT_ONCE). */
const MAX_RUNS = 256;
const MAX_AT_ONCE = 32;

/** A seat's menu: the AI's RUNG, an idle person or nobody. WHICH AI plays a computer seat is the
 *  Computer+ box under the seats, so one click moves every seat between the two AIs; the batch
 *  still names each seat's AI in full ("plus-normal"), as the command line takes it. */
type Rung = "easy" | "normal" | "insane";
type Seat = "closed" | "idle" | Rung;
const seatOptions = (plus: boolean): SelectOption<Seat>[] => [
  { value: "easy", label: `${plus ? "Computer+" : "Computer"} (Easy)` },
  { value: "normal", label: `${plus ? "Computer+" : "Computer"} (Normal)` },
  { value: "insane", label: `${plus ? "Computer+" : "Computer"} (Insane)` },
  { value: "idle", label: "Idle player", sub: "a person who never acts" },
  { value: "closed", label: "Closed" },
];
const rungOf = (ai: Ai | undefined): Rung => (ai ?? "plus-normal").replace(/^plus-/, "") as Rung;
const RACES: SelectOption<Race>[] = [
  { value: "random", label: "Random" },
  { value: "human", label: "Human" },
  { value: "orc", label: "Orc" },
  { value: "undead", label: "Undead" },
  { value: "nightelf", label: "Night Elf" },
];
const RACE_OF: Record<string, Race> = { human: "human", orc: "orc", undead: "undead", nightelf: "nightelf", random: "random" };

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p;
const isAbsolute = (p: string): boolean => /^([a-zA-Z]:[\\/]|\/|\\\\)/.test(p);

// ─── state ────────────────────────────────────────────────────────────────────────────────────

let info: LabInfo | null = null;
let batch!: Batch;
let outDir = "";
/** The install's maps, as its manifest lists them (`Maps\…`), and the user's recent files. */
let installMaps: string[] = [];
/** The map the setup names, read: null while none is chosen or it could not be read. */
let mapInfo: MapInfo | null = null;
let mapError = "";
let runs: RunView[] = [];
let summary: Summary | null = null;
let running = false;
/** The Computer+ box: every computer seat plays Computer+ when it is ticked (the developer's
 *  default — the tool exists to test it), Blizzard's AI when it is not. */
let usePlus = true;
const aiFor = (rung: Rung): Ai => (usePlus ? `plus-${rung}` : rung) as Ai;
/** What is typed in the Seeds window, [round][match], kept as typed: the batch holds the numbers
 *  it reads, a blank box being a random seed. */
let seedCells: string[][] = [];

// ─── layout ───────────────────────────────────────────────────────────────────────────────────

const top = el("div", "lab-top");
const heading = el("h1", "ow3-heading", "Headless Tests");
const tabs = el("div", "lab-tabs");
const setupTab = createGlueButton({ label: "Setup", hotkey: "S", onClick: () => show("setup") });
const runsTab = createGlueButton({ label: "Runs", hotkey: "R", onClick: () => show("runs") });
/** A square glue button (the Setup / Runs button's frame) with a lucide glyph for its caption and
 *  the kit's tooltip slab, which the kit's own wrapper raises on hover. */
function iconButton(icon: IconNode, title: string, body: string, onClick: () => void): HTMLElement {
  const b = createGlueButton({ label: "", onClick });
  b.root.classList.add("lab-iconbtn");
  b.button.setAttribute("aria-label", title);
  b.button.querySelector(".ow3-glue-btn__label")?.append(lucideIcon(icon));
  const slab = el("span", "ow3-tooltip");
  slab.append(el("span", "ow3-tooltip__title", title), el("span", "ow3-tooltip__body", body));
  b.root.append(slab);
  return b.root;
}
// Save / Load CONFIGURATION: the whole Setup screen — map, seats, run settings and the results
// folder — as one file (the batch file the command line reads, plus `outDir`). Setup only: the
// pair is hidden on the Runs screen.
const configButtons = el("div", "lab-config");
configButtons.append(
  iconButton(Save, "Save configuration as…", "Write this whole setup — map, players, run settings and results folder — to a new file. It always asks where and under what name.", () => void doSavePreset()),
  iconButton(FolderCog, "Load configuration", "Read a saved configuration back into the setup.", () => void doLoadPreset()),
);
tabs.append(configButtons, setupTab.root, runsTab.root);
top.append(heading, tabs);

const main = el("main", "lab-main");
const setupView = el("div", "lab-view lab-setup");
const runsView = el("div", "lab-view lab-runs");
main.append(setupView, runsView);

const footer = el("footer", "lab-footer");
const summaryLine = el("div", "lab-summary");
const startBtn = createGlueButton({ label: "Start Tests", hotkey: "T", bordered: true, size: "lg", sub: " ", onClick: () => void start() });
footer.append(summaryLine, startBtn.root);
root.append(top, main, footer);

function show(tab: "setup" | "runs"): void {
  setupView.classList.toggle("is-shown", tab === "setup");
  runsView.classList.toggle("is-shown", tab === "runs");
  setupTab.button.classList.toggle("is-current", tab === "setup");
  runsTab.button.classList.toggle("is-current", tab === "runs");
  configButtons.hidden = tab !== "setup";
}

// ── Map panel ──
const mapPanel = createPanel("section", "lab-panel");
const mapTitle = el("h2", "", "Map");
const search = createField({ placeholder: "Search maps…", onInput: () => paintMapList() });
const mapList = createList({ label: "Maps", onSelect: (key) => void chooseMap(key) });
const mapFacts = el("dl", "lab-mapinfo");
const browse = createGlueButton({
  label: "Browse…",
  hotkey: "B",
  onClick: async () => {
    const path = await lab?.pickMap();
    if (!path) return;
    if (info && !info.recentMaps.includes(path)) info.recentMaps = [path, ...info.recentMaps].slice(0, 8);
    paintMapList();
    await chooseMap(path);
  },
});
const mapButtons = el("div", "lab-row lab-row--end");
mapButtons.append(browse.root);
mapPanel.append(mapTitle, el("div", "lab-row"), mapList.root, mapFacts, mapButtons);
mapPanel.children[1].append(search.root);

// ── Players panel ──
const playersPanel = createPanel("section", "lab-panel");
const seatTable = el("table", "lab-seats");
/** The seat list scrolls inside the panel: a map with many seats (Legion TD's eight builders and
 *  eight Legion computers) must not run over the footer. */
const seatScroll = el("div", "lab-seats-scroll");
seatScroll.append(seatTable);
const seatNote = el("p", "lab-dim lab-note");
const plusCheck = createCheck("Computer+", {
  checked: true,
  onChange: (v) => {
    usePlus = v;
    batch.job.slots = batch.job.slots.map((s) => (s.controller === "computer" ? { ...s, ai: aiFor(rungOf(s.ai)) } : s));
    paintSeats();
    changed();
  },
});
const playersMisc = el("div", "lab-plus");
playersMisc.append(plusCheck.root, el("p", "lab-dim lab-note", "Every computer seat plays Computer+ instead of Blizzard's AI. On a custom map with no Computer+ of its own they play Blizzard's anyway."));
playersPanel.append(el("h2", "", "Players"), seatScroll, seatNote, playersMisc);

// ── Run panel ──
const runPanel = createPanel("section", "lab-panel");
const row = (label: string, ...kids: HTMLElement[]): HTMLElement => {
  const r = el("div", "lab-row");
  r.append(el("label", "lab-label", label), ...kids);
  return r;
};
const hint = (text: string): HTMLElement => el("p", "lab-dim lab-hint", text);

/** The most repeats a round of `matches` may have under the batch ceiling. */
const maxRepeat = (): number => Math.max(0, Math.floor(MAX_RUNS / batch.matches) - 1);
const matches = createField({
  number: { min: 1, max: MAX_AT_ONCE },
  stepper: true,
  onChange: (v) => {
    batch.matches = Math.max(1, Math.min(MAX_AT_ONCE, Number(v) || 1));
    matches.value = String(batch.matches);
    if (batch.repeat > maxRepeat()) repeat.value = String((batch.repeat = maxRepeat()));
    syncSeeds();
    changed();
  },
});
const matchesHint = hint("");
const repeat = createField({
  number: { min: 0, max: MAX_RUNS - 1 },
  stepper: true,
  onChange: (v) => {
    batch.repeat = Math.max(0, Math.min(maxRepeat(), Number(v) || 0));
    repeat.value = String(batch.repeat);
    syncSeeds();
    changed();
  },
});
/** A gold "i" that raises the kit's tooltip slab on hover or focus (lucide's Info glyph). */
function infoTip(title: string, body: string): HTMLElement {
  const tip = el("span", "lab-tip");
  tip.tabIndex = 0;
  tip.setAttribute("aria-label", `${title}: ${body}`);
  const slab = el("span", "ow3-tooltip");
  slab.append(el("span", "ow3-tooltip__title", title), el("span", "ow3-tooltip__body", body));
  tip.append(lucideIcon(Info), slab);
  return tip;
}
const repeatTip = infoTip(
  "Repeat",
  "When every match of a round has finished, play another round of the same number of matches — this many more times. 0 plays one round. Each round has its own seeds (Seeds…).",
);
/** The Seeds row: what the rounds' seeds are, in words, and the button that opens the window. */
const seedSummary = el("span", "lab-grow lab-seed-summary");
const seedsButton = createFieldButton("Edit…", "Set each match's seed, round by round", () => openSeeds());
seedsButton.classList.add("lab-seeds-edit");
const speedSlider = createSlider({
  min: MIN_SPEED,
  max: MAX_SPEED,
  step: 100,
  onInput: (v) => { batch.job.speed = v; speedNum.value = String(v); changed(false); },
});
speedSlider.root.addEventListener("change", () => changed());
speedSlider.root.classList.add("lab-grow");
// The slider and the field are ONE value: the slider snaps to 100s, the field takes any whole
// percent and is clamped when it is left (the plan's "Run" section).
const speedNum = createField({
  number: { min: MIN_SPEED, max: MAX_SPEED },
  onInput: (v) => {
    const n = Number.parseInt(v, 10);
    if (n >= MIN_SPEED && n <= MAX_SPEED) { batch.job.speed = n; speedSlider.value = n; changed(false); }
  },
  onChange: (v) => { batch.job.speed = Number(v); speedSlider.value = batch.job.speed; changed(); },
});
speedNum.root.classList.add("lab-num");
const minutes = createField({
  value: "40",
  onChange: (v) => {
    const n = Math.max(0.1, Math.min(24 * 60, Number.parseFloat(v) || 40));
    minutes.value = String(n);
    batch.job.gameMinutes = n;
    changed();
  },
});
minutes.root.classList.add("lab-num");
minutes.input.classList.add("ow3-field--number");
const folder = createField({
  onInput: (v) => { outDir = v.trim(); changed(false); },
  onChange: (v) => { outDir = v.trim(); changed(); void checkOutDir(); },
});
const folderPick = createFieldButton("…", "Choose folder…", async () => {
  const dir = await lab?.pickFolder(outDir);
  if (!dir) return;
  outDir = folder.value = dir;
  changed();
  void checkOutDir();
});
const folderWrap = el("div", "ow3-field-row lab-grow");
folderWrap.append(folder.root, folderPick);
const FOLDER_HINT = "A dated folder per batch: replays, logs, results.";
const folderHint = hint(FOLDER_HINT);
const outReplay = createCheck("Replay (.o3r) for every match", { onChange: (v) => { batch.outputs.replay = v; changed(); } });
const outLog = createCheck("Match log and score table", { onChange: (v) => { batch.outputs.matchLog = v; changed(); } });
const outCombat = createCheck("Combat log: every hit, its kind and damage", { onChange: (v) => { batch.outputs.combatLog = v; changed(); } });
const outScript = createCheck("Map script report (unknown natives, crashed threads)", { onChange: (v) => { batch.outputs.script = v; changed(); } });

const minutesRow = row("Stop after", minutes.root, el("span", "lab-dim", "game minutes"));
const speedRow = row("Game speed", speedSlider.root, speedNum.root, el("span", "lab-dim", "%"));
runPanel.append(
  el("h2", "", "Run"),
  row("Matches", matches.root, el("span", "lab-dim", "at once")),
  matchesHint,
  row("Repeat", repeat.root, el("span", "lab-dim", "more rounds"), repeatTip),
  row("Seeds", seedSummary, seedsButton),
  speedRow,
  hint("A ceiling, 100–10000%. The match is the same at any speed."),
  minutesRow,
  hint("…or sooner, when the match is decided."),
  row("Results folder", folderWrap),
  folderHint,
  outReplay.root,
  outLog.root,
  outCombat.root,
  outScript.root,
);
setupView.append(mapPanel, playersPanel, runPanel);

// ── Runs view ──
const statsPanel = createPanel("section", "lab-panel lab-stats");
const total: ProgressBar = createProgressBar({ scale: 0.8, label: "Not started" });
const stat = (label: string): { root: HTMLElement; value: HTMLElement } => {
  const r = el("div", "lab-stat");
  const value = el("b", "", "—");
  r.append(el("span", "lab-dim", label), value);
  return { root: r, value };
};
const sFinished = stat("Finished");
const sWins = stat("Wins by team");
const sProblems = stat("Problems");
const sDeterminism = stat("Determinism");
statsPanel.append(total.root, sFinished.root, sWins.root, sProblems.root, sDeterminism.root);

const tablePanel = createPanel("section", "lab-panel");
const tableWrap = el("div", "lab-runs-table");
const runsTable = el("table");
const runsHead = el("thead");
const headRow = el("tr");
for (const h of ["#", "Seed", "State", "Game clock", "Speed", "Progress", "Result", ""]) headRow.append(el("th", h === "Progress" ? "lab-bar" : "", h));
runsHead.append(headRow);
const runsBody = el("tbody");
runsTable.append(runsHead, runsBody);
tableWrap.append(runsTable);
const runButtons = el("div", "lab-row lab-row--end");
const openFolder = createGlueButton({ label: "Open folder", hotkey: "O", onClick: () => void lab?.openFolder() });
const again = createGlueButton({ label: "Run again", hotkey: "A", onClick: () => void start() });
const stopAll = createGlueButton({ label: "Stop all", hotkey: "P", onClick: () => void lab?.stop() });
runButtons.append(openFolder.root, again.root, el("span", "lab-fill"), stopAll.root);
tablePanel.append(tableWrap, runButtons);
runsView.append(statsPanel, tablePanel);

// ─── the setup ────────────────────────────────────────────────────────────────────────────────

/** Every change is kept: the tool opens on the setup it was left at. Debounced, since a slider
 *  being dragged is a change per pixel. */
let rememberTimer = 0;
function changed(paintAll = true): void {
  paintSummary();
  if (paintAll) paintSeatHints();
  clearTimeout(rememberTimer);
  rememberTimer = window.setTimeout(() => void lab?.remember({ ...batch, outDir }), 300);
}

// ── the Seeds window ──
//
// One row per ROUND (the first, then each repeat) and one box per MATCH of it. A box left blank
// gives that match a fresh random seed, written to the results; a box with a number plays that
// seed. So there is no "random or typed" switch to disagree with the boxes (the developer's
// note): the boxes are the whole answer.

const isSeed = (t: string): boolean => /^-?\d+$/.test(t.trim());
/** The largest seed a box takes: the game's seeds are 32-bit (a random one is drawn below 2^31). */
const MAX_SEED = 2 ** 31 - 1;
/** What a seed box keeps of what was typed or pasted: its digits, and no more than MAX_SEED. */
const seedDigits = (t: string): string => {
  const d = t.replace(/\D+/g, "").replace(/^0+(?=\d)/, "").slice(0, 10);
  return d && Number(d) > MAX_SEED ? String(MAX_SEED) : d;
};

/** Fit the typed boxes to the batch's rounds and matches — a box that falls off the end is
 *  forgotten, a new one is blank — and read them into `batch.seeds`. */
function syncSeeds(): void {
  const rounds = batch.repeat + 1;
  seedCells = Array.from({ length: rounds }, (_, r) => Array.from({ length: batch.matches }, (_, m) => seedCells[r]?.[m] ?? ""));
  batch.seeds = seedCells.map((row) =>
    row.every((t) => !t.trim()) ? "random" : row.map((t) => (isSeed(t) ? Number.parseInt(t, 10) : null)),
  );
  paintSeedSummary();
}

/** How many boxes hold something that is not a seed (Start waits for them). */
const badSeeds = (): number => seedCells.flat().filter((t) => t.trim() && !isSeed(t)).length;

function paintSeedSummary(): void {
  const all = seedCells.flat();
  const typed = all.filter(isSeed).length;
  const bad = badSeeds();
  seedSummary.textContent = bad
    ? `${bad} box${bad === 1 ? "" : "es"} not a whole number`
    : !typed ? "Random for every match" : typed === all.length ? `All ${typed} set` : `${typed} set, ${all.length - typed} random`;
  seedSummary.classList.toggle("lab-bad", bad > 0);
  seedSummary.classList.toggle("lab-dim", !bad);
}

const seedBack = el("div", "lab-modal-back");
const seedModal = createPanel("section", "lab-panel lab-modal");
seedModal.setAttribute("role", "dialog");
seedModal.setAttribute("aria-modal", "true");
seedModal.setAttribute("aria-label", "Seeds");
const seedGrid = el("div", "lab-seed-grid");
const seedsDone = createGlueButton({ label: "Done", onClick: () => closeSeeds() });
const seedsRandom = createGlueButton({
  label: "All random",
  onClick: () => {
    seedCells = seedCells.map((row) => row.map(() => ""));
    syncSeeds();
    paintSeedGrid();
    changed();
  },
});
const seedButtons = el("div", "lab-row lab-row--end");
seedButtons.append(seedsRandom.root, el("span", "lab-fill"), seedsDone.root);
seedModal.append(
  el("h2", "", "Seeds"),
  el("p", "lab-dim lab-note", "One row per round, one box per match. Leave a box empty and that match gets a fresh random seed (written to the results). Give two matches the same seed and the batch checks they came out identical."),
  seedGrid,
  seedButtons,
);
seedBack.append(seedModal);
seedBack.hidden = true;
seedBack.addEventListener("pointerdown", (e) => { if (e.target === seedBack) closeSeeds(); });
document.body.append(seedBack);

/** While the window is up, the page's letter hotkeys are asleep (a "T" must not start the
 *  tests behind it) and Escape closes it. */
const seedKeys = (e: KeyboardEvent): void => {
  if (e.key === "Escape") { e.preventDefault(); closeSeeds(); return; }
  const t = e.target as HTMLElement | null;
  if (e.key.length === 1 && !(t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) e.stopImmediatePropagation();
};

function openSeeds(): void {
  syncSeeds();
  paintSeedGrid();
  seedBack.hidden = false;
  window.addEventListener("keydown", seedKeys, true);
  seedGrid.querySelector("input")?.focus();
}

function closeSeeds(): void {
  if (seedBack.hidden) return;
  seedBack.hidden = true;
  window.removeEventListener("keydown", seedKeys, true);
  seedsButton.focus();
}

function paintSeedGrid(): void {
  seedGrid.replaceChildren();
  seedGrid.style.setProperty("--matches", String(batch.matches));
  seedGrid.append(el("span", "lab-seed-corner"));
  for (let m = 0; m < batch.matches; m++) seedGrid.append(el("span", "lab-dim lab-seed-head", `Match ${m + 1}`));
  seedGrid.append(el("span"));
  seedCells.forEach((cells, r) => {
    seedGrid.append(el("span", "lab-label", r === 0 ? "Round 1" : `Round ${r + 1}`));
    cells.forEach((text, m) => {
      const box = createField({
        value: text,
        placeholder: "random",
        onInput: (raw) => {
          // Whole numbers only: anything else never reaches the box.
          const v = seedDigits(raw);
          if (v !== raw) box.value = v;
          seedCells[r][m] = v;
          box.setInvalid(!!v.trim() && !isSeed(v));
          syncSeeds();
          changed(false);
        },
        onChange: () => changed(),
      });
      box.input.title = `Round ${r + 1}, match ${m + 1}: a whole number, or empty for a random seed`;
      box.input.inputMode = "numeric";
      box.input.maxLength = 10;
      // A typed key that is not a digit never lands (no flicker); a paste is cleaned in onInput.
      box.input.addEventListener("beforeinput", (e) => {
        if (e.inputType === "insertText" && e.data && /\D/.test(e.data)) e.preventDefault();
      });
      box.setInvalid(!!text.trim() && !isSeed(text));
      seedGrid.append(box.root);
    });
    const acts = el("span", "lab-seed-acts");
    const act = (label: string, fn: () => void): void => {
      const a = el("button", "lab-link", label);
      a.type = "button";
      a.addEventListener("click", () => { fn(); syncSeeds(); paintSeedGrid(); changed(); });
      acts.append(a);
    };
    if (r > 0) act("Same as round 1", () => { seedCells[r] = [...seedCells[0]]; });
    act("Clear", () => { seedCells[r] = cells.map(() => ""); });
    seedGrid.append(acts);
  });
}

const totalRuns = (): number => batch.matches * (batch.repeat + 1);

/** The matches and their seeds, in words, for the summary line. */
function seedsText(): string {
  const rounds = batch.repeat + 1;
  const all = seedCells.flat();
  const typed = all.filter(isSeed).length;
  const seeds = !typed ? "random seeds" : typed === all.length ? "your seeds" : "your seeds and random ones";
  return `<b>${batch.matches}</b> at once${rounds > 1 ? ` × <b>${rounds}</b> rounds` : ""} · ${seeds}`;
}

/** The number of matches this machine can hold at once: one core is left for the shell, and the
 *  memory of each is the shell's estimate (`INSTANCE_BYTES`, measured — see the tool's README). */
function suggested(): number {
  if (!info) return 4;
  const byMem = Math.floor(info.freeMem / info.instanceBytes);
  return Math.max(1, Math.min(MAX_AT_ONCE, info.cores - 1, byMem));
}

function paintSeatHints(): void {
  const n = suggested();
  const gb = (b: number): string => `${(b / 1024 ** 3).toFixed(1)} GB`;
  matchesHint.textContent = info
    ? `${info.cores} cores, ${gb(info.freeMem)} free: up to ${n} at once suggested (~${gb(info.instanceBytes)} each).`
    : "";
  matchesHint.classList.toggle("lab-warn", batch.matches > n);
}

function paintSummary(): void {
  const seated = batch.job.slots.filter((s) => s.controller !== "closed").length + (mapInfo?.slots.filter((s) => s.controller === "computer").length ?? 0);
  const map = batch.job.map ? baseName(batch.job.map) : "no map chosen";
  summaryLine.innerHTML = "";
  const parts = [
    `<b>${escapeHtml(map)}</b>`,
    `${seated} seat${seated === 1 ? "" : "s"}`,
    seedsText(),
    `up to <b>${batch.job.speed}%</b> speed`,
    `stop at ${clock(batch.job.gameMinutes * 60)}`,
    `results to <b>${escapeHtml(outDir || "—")}</b>`,
  ];
  summaryLine.innerHTML = parts.join(" · ");
  const why = startBlocker();
  startBtn.setDisabled(!!why);
  startBtn.button.title = why ?? "";
  const sub = startBtn.button.querySelector(".ow3-glue-btn__sub");
  const rounds = batch.repeat + 1;
  if (sub) sub.textContent = running ? "running…" : why ?? `${totalRuns()} match${totalRuns() === 1 ? "" : "es"}, ${batch.matches} at once${rounds > 1 ? ` × ${rounds}` : ""}`;
  runsTab.setLabel(runs.length ? `Runs (${runs.filter((r) => isEnded(r)).length}/${runs.length})` : "Runs");
  again.setDisabled(running || !!why || !runs.length);
  stopAll.setDisabled(!running);
}

function startBlocker(): string | null {
  if (!lab) return "Open this page from the OpenWar3 app";
  if (running) return "A batch is running";
  if (!info?.install.valid) return "No Warcraft III install";
  if (!batch.job.map) return "Choose a map";
  if (!mapInfo) return mapError ? "The map cannot be read" : "Reading the map…";
  if (!batch.job.slots.some((s) => s.controller !== "closed") && !mapInfo.slots.some((s) => s.controller === "computer")) return "Seat at least one player";
  if (badSeeds()) return "A seed is not a whole number";
  if (!outDir) return "Choose a results folder";
  return null;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ── map list ──

function paintMapList(): void {
  const q = search.value.trim().toLowerCase();
  const hit = (p: string): boolean => !q || p.toLowerCase().includes(q);
  const groups = new Map<string, string[]>();
  for (const p of installMaps) {
    if (!hit(p)) continue;
    const dir = p.split(/[\\/]/).slice(0, -1).join(" \\ ");
    (groups.get(dir) ?? groups.set(dir, []).get(dir)!).push(p);
  }
  const out: ListGroup[] = [...groups].map(([title, paths]) => ({
    title,
    items: paths.map((p) => ({ key: p, label: baseName(p), title: p })),
  }));
  const recent = (info?.recentMaps ?? []).filter(hit);
  if (recent.length) out.push({ title: "Recent files", items: recent.map((p) => ({ key: p, label: p, title: p })) });
  const empty = !info?.install.valid
    ? "No Warcraft III install is set up. Open OpenWar3 once and choose the folder, then come back."
    : q ? "No map matches." : "The install has no maps.";
  mapList.set(out, empty);
  if (batch.job.map) mapList.select(sameMap(batch.job.map), false);
}

/** The list's own spelling of a path the batch names (an install path's case may differ). */
const sameMap = (path: string): string => installMaps.find((p) => p.toLowerCase() === path.replace(/\//g, "\\").toLowerCase()) ?? path;

let mapSeq = 0;
async function chooseMap(path: string, keepSeats = false): Promise<void> {
  const seq = ++mapSeq;
  const prev = batch.job.map;
  batch.job.map = path;
  mapList.select(sameMap(path));
  mapInfo = null;
  mapError = "";
  paintMapFacts();
  paintSummary();
  try {
    const bytes = isAbsolute(path) ? await lab?.readMap(path) : await fetchInstallMap(path);
    if (!bytes) throw new Error("The file could not be read.");
    const parsed = parseMapInfo(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), baseName(path));
    if (seq !== mapSeq) return;
    mapInfo = parsed;
  } catch (e) {
    if (seq !== mapSeq) return;
    mapError = e instanceof Error ? e.message : String(e);
  }
  // A map's own file name picks its edition, as the game does (.w3m is Reign of Chaos).
  batch.job.edition = /\.w3m$/i.test(path) ? "roc" : "tft";
  if (!keepSeats || prev.toLowerCase() !== path.toLowerCase()) batch.job.slots = defaultSeats();
  else batch.job.slots = fitSeats(batch.job.slots);
  paintMapFacts();
  paintSeats();
  changed();
}

async function fetchInstallMap(path: string): Promise<Uint8Array> {
  const res = await fetch(`ow3-install://local/file?path=${encodeURIComponent(path)}`);
  if (!res.ok) throw new Error((await res.text().catch(() => "")) || `${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

function paintMapFacts(): void {
  mapFacts.replaceChildren();
  const fact = (k: string, v: string | HTMLElement): void => {
    const dd = el("dd");
    dd.append(v);
    mapFacts.append(el("dt", "", k), dd);
  };
  if (!batch.job.map) return;
  if (!mapInfo) {
    fact("Map", mapError ? Object.assign(el("span", "lab-bad"), { textContent: mapError }) : "reading…");
    return;
  }
  const m = mapInfo;
  const seats = m.slots.filter((s) => s.controller === "user").length;
  fact("Name", m.name);
  fact("Players", `${seats} · ${m.isMelee ? "Melee" : "Custom"}${m.fixedPlayerSettings ? " · fixed settings" : ""}`);
  fact("Size", `${m.width} × ${m.height} · ${TILESET_NAMES[m.tileset] ?? m.tileset ?? "?"}`);
  const script = el("span");
  const lua = m.format.scriptLanguage === "lua";
  script.append(lua ? "Lua" : "JASS");
  const notes = [m.format.partialW3i ? "protected or later w3i" : "", m.format.laterFormat ? "a later editor's format" : ""].filter(Boolean);
  if (notes.length) script.append(Object.assign(el("span", "lab-warn"), { textContent: ` · ${notes.join(", ")}` }));
  fact("Script", script);
  // The "Computer+ Compatible" sash's answer (src/ai/plus/customMaps.ts): what a Computer+ seat
  // will actually be on this map.
  const plus = m.isMelee ? "plays every seat" : customMapForPlus(m.classification) ? "has a Computer+ of its own" : "seats play Blizzard's AI";
  fact("Computer+", plus);
}

// ── seats ──

/** A fresh map's seats: the first two computers at Normal (Computer+ while its box is ticked), the rest closed — two is a match, and
 *  a twelve-seat map seated whole is twelve AIs nobody asked for. Computer+ is the developer's
 *  pick (runner/batch.mjs `DEFAULT_AI`); on a map it does not play it is Blizzard's AI anyway. */
function defaultSeats(): BatchSlot[] {
  const users = (mapInfo?.slots ?? []).filter((s) => s.controller === "user");
  return users.map((s, i): BatchSlot => (i < 2 ? { id: s.id, controller: "computer", ai: aiFor("normal"), race: "random", team: teamIndex(s.id) } : { id: s.id, controller: "closed" }));
}

/** A remembered (or loaded) setup's seats, kept where the map still has the seat. */
function fitSeats(slots: BatchSlot[]): BatchSlot[] {
  const users = (mapInfo?.slots ?? []).filter((s) => s.controller === "user");
  const by = new Map(slots.map((s) => [s.id, s]));
  return users.map((s) => by.get(s.id) ?? { id: s.id, controller: "closed" });
}

/** The map's own team for a seat: its force on a custom-forces map, else its own number. */
function teamIndex(id: number): number {
  return mapInfo?.slots.find((s) => s.id === id)?.team ?? id;
}

function teamOptions(): SelectOption<string>[] {
  const m = mapInfo;
  if (!m) return [];
  const n = m.forces.length ? m.forces.length : m.slots.length;
  return Array.from({ length: n }, (_, i) => ({ value: String(i), label: m.forces[i]?.name || `Team ${i + 1}` }));
}

function paintSeats(): void {
  seatTable.replaceChildren();
  const m = mapInfo;
  if (!m) {
    seatNote.textContent = batch.job.map ? "" : "Choose a map to seat its players.";
    return;
  }
  const head = el("tr");
  for (const h of ["", "Seat", "Race", "Team"]) head.append(el("th", "", h));
  seatTable.append(head);
  const locked = m.fixedPlayerSettings;
  const teams = teamOptions();
  // A map with forces of its own lists its seats UNDER their force's name, as the game's lobby
  // does (a melee map, which declares none, is one list). A seat sits under the team it is set
  // to, so moving it to another team moves the row.
  const forceOf = (s: MapInfo["slots"][number]): number => {
    if (s.controller === "computer" || locked) return s.team;
    const slot = batch.job.slots.find((x) => x.id === s.id);
    return slot && slot.controller !== "closed" ? slot.team ?? s.team : s.team;
  };
  // Only the seats that can be set are listed: the MAP's own computers (Legion TD's Legion
  // players) are locked, so they are left off the list — they still play, as the lobby keeps them
  // (src/headlessBoot.ts), and the summary still counts them.
  const open = m.slots.filter((s) => s.controller !== "computer");
  const grouped = m.forces.length
    ? m.forces.map((f, i) => ({ name: f.name || `Team ${i + 1}`, slots: open.filter((s) => forceOf(s) === i) }))
        .concat([{ name: "Other", slots: open.filter((s) => { const f = forceOf(s); return f < 0 || f >= m.forces.length; }) }])
        .filter((g) => g.slots.length)
    : [{ name: "", slots: open }];
  for (const g of grouped) {
    if (g.name) {
      const tr = el("tr", "lab-force");
      const td = el("td", "", g.name);
      td.colSpan = 4;
      tr.append(td);
      seatTable.append(tr);
    }
    for (const s of g.slots) paintSeat(s);
  }
  seatNote.textContent = locked
    ? "This map fixes its players' races and teams, as the lobby does."
    : "“Idle player” seats a person who never acts — for custom maps that only count human seats.";

  function paintSeat(s: MapInfo["slots"][number]): void {
    const tr = el("tr");
    const sw = el("span", "lab-swatch");
    sw.style.background = COLORS[s.id % COLORS.length];
    tr.append(el("td"), el("td"), el("td"), el("td"));
    tr.children[0].append(sw);
    const slot = batch.job.slots.find((x) => x.id === s.id) ?? { id: s.id, controller: "closed" as const };
    const seatValue: Seat = slot.controller === "computer" ? rungOf(slot.ai) : slot.controller;
    // The row's writer reads all three, so it is called through `write()` once they all exist.
    const onChange = (): void => write();
    const seat: Select<Seat> = createSelect<Seat>({ options: seatOptions(usePlus), value: seatValue, onChange });
    const race = createSelect<Race>({ options: RACES, value: locked ? RACE_OF[s.defaultRace] ?? "random" : slot.race ?? "random", onChange });
    const team = createSelect<string>({ options: teams, value: String(locked ? s.team : slot.team ?? s.team), onChange });
    const sync = (): void => {
      const closed = seat.value === "closed";
      race.setDisabled(closed || locked);
      team.setDisabled(closed || locked);
      race.root.classList.toggle("is-blank", closed);
      team.root.classList.toggle("is-blank", closed);
    };
    const write = (): void => {
      const v = seat.value;
      const next: BatchSlot =
        v === "closed" ? { id: s.id, controller: "closed" }
        : v === "idle" ? { id: s.id, controller: "idle", race: race.value, team: Number(team.value) }
        : { id: s.id, controller: "computer", ai: aiFor(v), race: race.value, team: Number(team.value) };
      const before = forceOf(s);
      batch.job.slots = [...batch.job.slots.filter((x) => x.id !== s.id), next].sort((a, b) => a.id - b.id);
      sync();
      changed();
      if (m!.forces.length && forceOf(s) !== before) paintSeats();
    };
    tr.children[1].append(seat.root);
    tr.children[2].append(race.root);
    tr.children[3].append(team.root);
    sync();
    seatTable.append(tr);
  }
}

// ── presets ──

async function doLoadPreset(): Promise<void> {
  try {
    const got = await lab?.loadPreset();
    if (!got) return;
    applyBatch(got.batch);
    if (info && got.batch.job.map && isAbsolute(got.batch.job.map) && !info.recentMaps.includes(got.batch.job.map)) {
      info.recentMaps = [got.batch.job.map, ...info.recentMaps].slice(0, 8);
    }
    paintMapList();
    await chooseMap(got.batch.job.map, true);
  } catch (e) {
    alertLine(`That preset could not be loaded: ${e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : e}`);
  }
}

async function doSavePreset(): Promise<void> {
  try {
    const path = await lab?.savePreset(toSend());
    if (path) alertLine(`Saved ${path}`, false);
  } catch (e) {
    alertLine(`The preset could not be saved: ${e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : e}`);
  }
}

/** The batch as a file holds it: without the page's own `outDir`, and with the wall-clock limit
 *  left to the runner, which derives it from the speed and the game minutes (runner/batch.mjs). */
function toSend(): Batch {
  const { outDir: _dir, wallMinutes: _wall, ...b } = batch;
  void _dir;
  void _wall;
  return structuredClone(b) as Batch;
}

let alertTimer = 0;
function alertLine(text: string, bad = true): void {
  const line = el("div", `lab-toast${bad ? " lab-toast--bad" : ""}`, text);
  document.querySelector(".lab-toast")?.remove();
  document.body.append(line);
  clearTimeout(alertTimer);
  alertTimer = window.setTimeout(() => line.remove(), 6000);
}

function applyBatch(b: Batch): void {
  const d = info?.defaults;
  batch = {
    ...structuredClone(d ?? b),
    ...structuredClone(b),
    job: { ...structuredClone(d?.job ?? b.job), ...structuredClone(b.job) },
    outputs: { ...structuredClone(d?.outputs ?? b.outputs), ...structuredClone(b.outputs) },
  };
  if (b.outDir) outDir = b.outDir;
  batch.outDir = undefined;
  // A setup kept before rounds and per-round seeds: one round of its "at once", random seeds.
  const old = batch as unknown as { runs?: number; concurrency?: number };
  if (typeof batch.matches !== "number") batch.matches = Math.max(1, Math.min(MAX_AT_ONCE, old.concurrency ?? old.runs ?? 4));
  if (typeof batch.repeat !== "number") batch.repeat = 0;
  if (!Array.isArray(batch.seeds)) batch.seeds = ["random"];
  delete old.runs;
  delete old.concurrency;
  for (const k of ["fog", "randomHero"]) delete (batch.job as Record<string, unknown>)[k];
  delete (batch.outputs as Record<string, unknown>).verifyPlayback;
  seedCells = batch.seeds.map((e) => (e === "random" ? [] : e.map((n) => (n === null ? "" : String(n)))));
  // The box says which AI the seats play: ticked unless every computer seat is Blizzard's.
  const computers = batch.job.slots.filter((x) => x.controller === "computer");
  usePlus = !computers.length || computers.some((x) => (x.ai ?? "plus-normal").startsWith("plus-"));
  paintAll();
}

function paintAll(): void {
  matches.value = String(batch.matches);
  repeat.value = String(batch.repeat);
  plusCheck.checked = usePlus;
  syncSeeds();
  speedSlider.value = batch.job.speed;
  speedNum.value = String(batch.job.speed);
  minutes.value = String(batch.job.gameMinutes);
  folder.value = outDir;
  outReplay.checked = batch.outputs.replay;
  outLog.checked = batch.outputs.matchLog;
  outCombat.checked = batch.outputs.combatLog;
  outScript.checked = batch.outputs.script;
  paintSeatHints();
  paintSummary();
}

async function checkOutDir(): Promise<void> {
  if (!lab || !outDir) return;
  const r = await lab.checkFolder(outDir);
  folder.setInvalid(!r.ok);
  folderHint.textContent = r.ok ? FOLDER_HINT : r.reason ?? "That folder cannot be written.";
  folderHint.classList.toggle("lab-bad", !r.ok);
}

// ─── running ──────────────────────────────────────────────────────────────────────────────────

const FINAL = new Set(["finished", "failed", "crashed", "hung", "timeout", "stopped"]);
const isEnded = (r: RunView): boolean => FINAL.has(r.state);

async function start(): Promise<void> {
  if (!lab || startBlocker()) return;
  const check = await lab.checkFolder(outDir);
  if (!check.ok) {
    folder.setInvalid(true);
    alertLine(check.reason ?? "The results folder cannot be written.");
    return;
  }
  try {
    const got = await lab.start(toSend(), outDir);
    running = true;
    runs = got.runs;
    summary = got.summary;
    show("runs");
    paintRuns();
  } catch (e) {
    alertLine(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e));
  }
}

const STATE_WORDS: Record<RunView["state"], string> = {
  queued: "Queued", loading: "Loading", running: "Running", finished: "Finished",
  failed: "Failed", crashed: "Crashed", hung: "Stopped responding", timeout: "Too long", stopped: "Stopped",
};
const END_WORDS: Record<string, string> = { decided: "", "script-ended": "map ended it", "time-limit": "time limit" };

function resultText(r: RunView): string {
  if (r.state === "finished") {
    const parts = [r.winner && r.winner !== "no winner" ? r.winner : r.end === "time-limit" ? "no winner" : r.winner ?? "", END_WORDS[r.end ?? ""] ?? ""].filter(Boolean);
    return `${parts.join(", ")} · ${clock(r.gameSeconds)}`;
  }
  return r.reason ?? "";
}

/** One row of the Runs table, kept for the life of the batch and UPDATED in place: rebuilding the
 *  table on every report made a new progress bar each time, which starts empty and chases its
 *  number (createProgressBar), so every bar went back to zero and refilled a few times a second. */
interface RunRow {
  tr: HTMLTableRowElement;
  cells: HTMLTableCellElement[];
  state: HTMLElement;
  bar: ProgressBar;
  actions: HTMLTableCellElement;
  /** What the actions cell was last drawn for: it is rebuilt only when that changes. */
  actionsKey: string;
}
const runRows = new Map<number, RunRow>();

function runRow(index: number): RunRow {
  let row = runRows.get(index);
  if (row) return row;
  const tr = el("tr");
  const cells = Array.from({ length: 7 }, () => el("td"));
  const state = el("span", "lab-state");
  const bar = createProgressBar({ scale: 0.55 });
  cells[2].append(state);
  cells[5].className = "lab-bar";
  cells[5].append(bar.root);
  const actions = el("td", "lab-actions");
  tr.append(...cells, actions);
  row = { tr, cells, state, bar, actions, actionsKey: "" };
  runRows.set(index, row);
  return row;
}

function paintRuns(): void {
  const limit = batch.job.gameMinutes * 60;
  // A new batch: the rows of the last one go.
  const live = new Set(runs.map((r) => r.index));
  for (const [i, row] of runRows) if (!live.has(i)) { row.tr.remove(); runRows.delete(i); }
  runs.forEach((r, n) => {
    const row = runRow(r.index);
    if (runsBody.children[n] !== row.tr) runsBody.insertBefore(row.tr, runsBody.children[n] ?? null);
    const ended = isEnded(r);
    const bad = ended && r.state !== "finished";
    const text = (i: number, t: string): void => { if (row.cells[i].textContent !== t) row.cells[i].textContent = t; };
    text(0, String(r.index));
    text(1, String(r.seed));
    row.state.className = `lab-state ${!ended ? "" : bad ? "lab-bad" : "lab-ok"}`;
    row.state.textContent = STATE_WORDS[r.state] ?? r.state;
    text(3, r.state === "queued" ? "—" : clock(r.gameSeconds));
    text(4, !ended && r.rate > 0 ? `${r.rate.toFixed(0)}×` : "—");
    text(6, resultText(r));
    // Only ever forward: a run's game clock does not go back, and a finished one is full.
    row.bar.set(ended ? (r.state === "finished" ? 1 : Math.min(1, r.gameSeconds / limit)) : r.phase === "loading" || r.state === "queued" ? 0 : Math.min(1, r.gameSeconds / limit));
    const key = [ended, r.files.replay, r.files.log, r.files.combat, r.files.script].join("|");
    if (key !== row.actionsKey) {
      row.actionsKey = key;
      row.actions.replaceChildren();
      const action = (label: string, fn: () => void): void => {
        const a = el("button", "lab-link", label);
        a.type = "button";
        a.addEventListener("click", fn);
        row.actions.append(a);
      };
      if (!ended) action("Stop", () => void lab?.stop(r.index));
      if (r.files.replay) action("Watch replay", () => void lab?.watchReplay(r.files.replay!).catch((e) => alertLine(String(e))));
      if (r.files.log) action("Log", () => void lab?.openFile(r.files.log!));
      if (r.files.combat) action("Combat", () => void lab?.openFile(r.files.combat!));
      if (r.files.script) action("Script", () => void lab?.openFile(r.files.script!));
    }
  });
  const s = summary;
  const done = runs.filter(isEnded).length;
  const frac = runs.length ? runs.reduce((a, r) => a + (isEnded(r) ? 1 : Math.min(1, r.gameSeconds / limit)), 0) / runs.length : 0;
  total.set(frac);
  const rounds = s?.rounds ?? 1;
  const roundNote = rounds > 1 ? ` · round ${s?.round ?? 1} of ${rounds}` : "";
  total.setLabel(!runs.length ? "Not started" : done === runs.length ? `All matches finished${s ? ` in ${clock(s.wallSeconds)}` : ""}` : `${runs.length - done} of ${runs.length} to go${roundNote}…`);
  sFinished.value.textContent = `${done} / ${runs.length}`;
  const wins = Object.entries(s?.wins ?? {});
  sWins.value.textContent = wins.length ? wins.sort((a, b) => Number(a[0]) - Number(b[0])).map(([t, n]) => `T${t}: ${n}`).join(" · ") : done ? "none" : "—";
  const problems = Object.entries(s?.problems ?? {});
  sProblems.value.textContent = problems.length ? problems.map(([k, n]) => `${n} ${k}`).join(", ") : "none";
  sProblems.value.className = problems.length ? "lab-bad" : "lab-ok";
  // Only runs that SHARE a seed ask the question: a seed typed twice is a determinism check.
  sDeterminism.root.hidden = new Set(runs.map((r) => r.seed)).size === runs.length;
  sDeterminism.value.textContent = s?.determinismText || "—";
  paintSummary();
}

lab?.onEvent((e) => {
  if (e.type === "run") {
    const i = runs.findIndex((r) => r.index === e.run.index);
    if (i < 0) runs.push(e.run);
    else runs[i] = e.run;
  } else {
    summary = e.summary;
    if (e.type === "done") running = false;
  }
  schedulePaint();
});
// Many runs report every second each: paint at most a few times a second.
let paintQueued = false;
function schedulePaint(): void {
  if (paintQueued) return;
  paintQueued = true;
  setTimeout(() => {
    paintQueued = false;
    paintRuns();
  }, 200);
}

// ─── boot ─────────────────────────────────────────────────────────────────────────────────────

async function boot(): Promise<void> {
  show("setup");
  bindHotkeys(document);
  if (!lab) {
    batch = { version: 1, job: { map: "", speed: 4000, gameMinutes: 40, slots: [] }, matches: 4, repeat: 0, seeds: ["random"], wallMinutes: 15, outputs: { replay: true, matchLog: true, combatLog: true, script: true } };
    paintAll();
    paintMapList();
    return;
  }
  info = await lab.info();
  outDir = info.outDir;
  applyBatch(info.lastSetup ?? info.defaults);
  if (info.install.valid) {
    try {
      const res = await fetch("ow3-install://local/manifest.json");
      const manifest = (await res.json()) as { maps: string[] };
      installMaps = manifest.maps.filter((p) => /\.w3[xm]$/i.test(p)).sort((a, b) => a.localeCompare(b));
    } catch {
      installMaps = [];
    }
  }
  paintMapList();
  if (batch.job.map) await chooseMap(batch.job.map, true);
  else {
    // Nothing remembered: the canonical test map, if the install has it.
    const echo = installMaps.find((p) => /\(2\)EchoIsles\.w3x$/i.test(p));
    if (echo) await chooseMap(echo);
  }
  void checkOutDir();
  paintRuns();
  const state = await lab.state();
  if (state) {
    runs = state.runs;
    summary = state.summary;
    running = !state.finished;
    paintRuns();
  }
}

void boot();
