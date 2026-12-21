// The HEADLESS TEST TOOL's page (docs/headless-tests.md): Setup and Runs, built from the UI kit's
// DOM binding (@openwar3/ui/dom) and nothing else — no framework, no game screen. The layout is
// the developer's mockup (the plan's mockup-setup.png / mockup-runs.png).
//
// The page only DESCRIBES a batch; the shell (../shell/tool.mjs, through `window.ow3lab`) checks
// it, runs it, writes the files and decides which of them may be opened. The batch the page keeps
// is the same JSON object the command line takes (../runner/batch.mjs), so Save preset… writes
// exactly what `--headless-batch` reads, and the last setup is that object remembered.

import "@openwar3/ui/fonts.css";
import "@openwar3/ui/ui.css";
import "./style.css";
import { bindHotkeys, createGlueButton, createPanel, createProgressBar, type ProgressBar } from "@openwar3/ui/dom";
import {
  createCheck, createField, createFieldButton, createList, createSelect, createSlider,
  type ListGroup, type Select, type SelectOption,
} from "@openwar3/ui/dom/forms";
import { customMapForPlus } from "../../../src/ai/plus/customMaps";
import { parseMapInfo, type MapInfo } from "../../../src/world/mapInfo";
import { TILESET_NAMES } from "../../../src/world/tilesetNames";
import type { Ai, Batch, BatchSlot, LabInfo, Race, RunView, SeedRule, Summary } from "./lab";

const lab = window.ow3lab;
const root = document.getElementById("lab")!;

/** WC3's player colours by slot (src/ui/hud.ts PLAYER_COLORS — the same twelve; copied rather than
 *  imported, since that module is the match's HUD). */
const COLORS = ["#ff0303", "#0042ff", "#1ce6b9", "#540081", "#fffc01", "#fe8a0e", "#20c000", "#e55bb0", "#959697", "#7ebff1", "#106246", "#4e2a04"];
const MIN_SPEED = 100;
const MAX_SPEED = 10000;
const MAX_RUNS = 256;
const MAX_AT_ONCE = 32;

type Seat = "closed" | "idle" | Ai;
const SEATS: SelectOption<Seat>[] = [
  { value: "easy", label: "Computer (Easy)" },
  { value: "normal", label: "Computer (Normal)" },
  { value: "insane", label: "Computer (Insane)" },
  { value: "plus-easy", label: "Computer+ (Easy)" },
  { value: "plus-normal", label: "Computer+ (Normal)" },
  { value: "plus-insane", label: "Computer+ (Insane)" },
  { value: "idle", label: "Idle player", sub: "a person who never acts" },
  { value: "closed", label: "Closed" },
];
const RACES: SelectOption<Race>[] = [
  { value: "random", label: "Random" },
  { value: "human", label: "Human" },
  { value: "orc", label: "Orc" },
  { value: "undead", label: "Undead" },
  { value: "nightelf", label: "Night Elf" },
];
const RACE_OF: Record<string, Race> = { human: "human", orc: "orc", undead: "undead", nightelf: "nightelf", random: "random" };
const RULES: SelectOption<SeedRule>[] = [
  { value: "count", label: "Count up, one per match" },
  { value: "same", label: "Same seed for all (determinism check)" },
  { value: "list", label: "A list I type" },
  { value: "random", label: "Random, written to the results" },
];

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

// ─── layout ───────────────────────────────────────────────────────────────────────────────────

const top = el("div", "lab-top");
const heading = el("h1", "ow3-heading", "Headless Tests");
const tabs = el("div", "lab-tabs");
const setupTab = createGlueButton({ label: "Setup", hotkey: "S", onClick: () => show("setup") });
const runsTab = createGlueButton({ label: "Runs", hotkey: "R", onClick: () => show("runs") });
tabs.append(setupTab.root, runsTab.root);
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
const seatNote = el("p", "lab-dim lab-note");
const fog = createSelect<Batch["job"]["fog"]>({
  options: [
    { value: "unexplored", label: "Unexplored" },
    { value: "explored", label: "Explored" },
    { value: "revealall", label: "Always visible" },
  ],
  onChange: (v) => { batch.job.fog = v; changed(); },
});
const randomHero = createCheck("Random hero", { onChange: (v) => { batch.job.randomHero = v; changed(); } });
const playersMisc = el("div", "lab-split");
const fogRow = el("div", "lab-row");
fogRow.append(el("label", "lab-label lab-label--short", "Fog"), fog.root);
fog.root.classList.add("lab-grow");
playersMisc.append(fogRow, randomHero.root);
const presetRow = el("div", "lab-row lab-row--end");
const loadPreset = createGlueButton({ label: "Load preset…", hotkey: "L", onClick: () => void doLoadPreset() });
const savePreset = createGlueButton({ label: "Save preset…", hotkey: "V", onClick: () => void doSavePreset() });
presetRow.append(loadPreset.root, savePreset.root);
playersPanel.append(el("h2", "", "Players"), seatTable, seatNote, playersMisc, el("div", "lab-fill"), presetRow);

// ── Run panel ──
const runPanel = createPanel("section", "lab-panel");
const row = (label: string, ...kids: HTMLElement[]): HTMLElement => {
  const r = el("div", "lab-row");
  r.append(el("label", "lab-label", label), ...kids);
  return r;
};
const hint = (text: string): HTMLElement => el("p", "lab-dim lab-hint", text);

const matches = createField({
  number: { min: 1, max: MAX_RUNS },
  stepper: true,
  onChange: (v) => { batch.runs = Number(v); if (batch.concurrency > batch.runs) atOnce.value = String((batch.concurrency = batch.runs)); changed(); },
});
const atOnce = createField({
  number: { min: 1, max: MAX_AT_ONCE },
  stepper: true,
  onChange: (v) => { batch.concurrency = Math.min(Number(v), batch.runs); atOnce.value = String(batch.concurrency); changed(); },
});
const atOnceHint = hint("");
const seed = createField({
  onInput: (v) => { readSeedField(v); changed(false); },
  onChange: (v) => { readSeedField(v); changed(); },
});
const seedRule = createSelect<SeedRule>({ options: RULES, onChange: (v) => { batch.seeds.rule = v; paintSeedField(); changed(); } });
seedRule.root.classList.add("lab-grow");
seed.root.classList.add("lab-grow");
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
const outVerify = createCheck("Verify each replay by playing it back", { onChange: (v) => { batch.outputs.verifyPlayback = v; changed(); } });

const minutesRow = row("Stop after", minutes.root, el("span", "lab-dim", "game minutes"));
const speedRow = row("Game speed", speedSlider.root, speedNum.root, el("span", "lab-dim", "%"));
runPanel.append(
  el("h2", "", "Run"),
  row("Matches", matches.root),
  row("At once", atOnce.root),
  atOnceHint,
  row("Seed", seed.root),
  row("", seedRule.root),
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
  outVerify.root,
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

function readSeedField(v: string): void {
  if (batch.seeds.rule === "list") {
    const list = v.split(/[\s,;]+/).map((s) => Number.parseInt(s, 10)).filter(Number.isFinite);
    batch.seeds.list = list;
    seed.setInvalid(!list.length);
    if (list.length) batch.runs = list.length;
    matches.value = String(batch.runs);
    return;
  }
  const n = Number.parseInt(v, 10);
  seed.setInvalid(!Number.isFinite(n));
  if (Number.isFinite(n)) batch.seeds.base = n;
}

function paintSeedField(): void {
  const list = batch.seeds.rule === "list";
  seed.value = list ? (batch.seeds.list ?? []).join(", ") : String(batch.seeds.base);
  seed.input.placeholder = list ? "1337, 2001, 4242" : "";
  matches.setDisabled(list);
  if (list && batch.seeds.list?.length) matches.value = String((batch.runs = batch.seeds.list.length));
  seed.setInvalid(list && !batch.seeds.list?.length);
}

/** The seeds the runs will get, as the runner expands them (runner/batch.mjs `seedsFor`). */
function seedsText(): string {
  const { rule, base, list } = batch.seeds;
  if (rule === "same") return `seed <b>${base}</b> ×${batch.runs}`;
  if (rule === "count") return batch.runs === 1 ? `seed <b>${base}</b>` : `seeds <b>${base}–${base + batch.runs - 1}</b>`;
  if (rule === "list") return `seeds <b>${(list ?? []).join(", ")}</b>`;
  return `<b>${batch.runs}</b> random seeds`;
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
  atOnceHint.textContent = info
    ? `${info.cores} cores, ${gb(info.freeMem)} free: up to ${n} suggested (~${gb(info.instanceBytes)} each).`
    : "";
  atOnceHint.classList.toggle("lab-warn", batch.concurrency > n);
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
  if (sub) sub.textContent = running ? "running…" : why ?? `${batch.runs} match${batch.runs === 1 ? "" : "es"}, ${Math.min(batch.concurrency, batch.runs)} at once`;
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
  if (batch.seeds.rule === "list" && !batch.seeds.list?.length) return "Type the seeds";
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

/** A fresh map's seats: the first two Computer+ (Normal), the rest closed — two is a match, and
 *  a twelve-seat map seated whole is twelve AIs nobody asked for. Computer+ is the developer's
 *  pick (runner/batch.mjs `DEFAULT_AI`); on a map it does not play it is Blizzard's AI anyway. */
function defaultSeats(): BatchSlot[] {
  const users = (mapInfo?.slots ?? []).filter((s) => s.controller === "user");
  return users.map((s, i): BatchSlot => (i < 2 ? { id: s.id, controller: "computer", ai: "plus-normal", race: "random", team: teamIndex(s.id) } : { id: s.id, controller: "closed" }));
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
  for (const s of m.slots) {
    const tr = el("tr");
    const sw = el("span", "lab-swatch");
    sw.style.background = COLORS[s.id % COLORS.length];
    tr.append(el("td"), el("td"), el("td"), el("td"));
    tr.children[0].append(sw);
    if (s.controller === "computer") {
      // The MAP's computer stays the map's, as the lobby keeps it (src/headlessBoot.ts).
      const fixed = (text: string): HTMLElement => Object.assign(el("span", "lab-fixed"), { textContent: text });
      tr.children[1].append(fixed(`${s.name || "Computer"} (the map's)`));
      tr.children[2].append(fixed(RACES.find((r) => r.value === RACE_OF[s.defaultRace])?.label ?? "—"));
      tr.children[3].append(fixed(teams[s.team]?.label ?? `Team ${s.team + 1}`));
      seatTable.append(tr);
      continue;
    }
    const slot = batch.job.slots.find((x) => x.id === s.id) ?? { id: s.id, controller: "closed" as const };
    const seatValue: Seat = slot.controller === "computer" ? slot.ai ?? "plus-normal" : slot.controller;
    // The row's writer reads all three, so it is called through `write()` once they all exist.
    const onChange = (): void => write();
    const seat: Select<Seat> = createSelect<Seat>({ options: SEATS, value: seatValue, onChange });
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
        : { id: s.id, controller: "computer", ai: v, race: race.value, team: Number(team.value) };
      batch.job.slots = [...batch.job.slots.filter((x) => x.id !== s.id), next].sort((a, b) => a.id - b.id);
      sync();
      changed();
    };
    tr.children[1].append(seat.root);
    tr.children[2].append(race.root);
    tr.children[3].append(team.root);
    sync();
    seatTable.append(tr);
  }
  seatNote.textContent = locked
    ? "This map fixes its players' races and teams, as the lobby does."
    : "“Idle player” seats a person who never acts — for custom maps that only count human seats.";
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
    seeds: { ...structuredClone(d?.seeds ?? b.seeds), ...structuredClone(b.seeds) },
    outputs: { ...structuredClone(d?.outputs ?? b.outputs), ...structuredClone(b.outputs) },
  };
  if (b.outDir) outDir = b.outDir;
  batch.outDir = undefined;
  paintAll();
}

function paintAll(): void {
  matches.value = String(batch.runs);
  atOnce.value = String(Math.min(batch.concurrency, batch.runs));
  seedRule.value = batch.seeds.rule;
  paintSeedField();
  speedSlider.value = batch.job.speed;
  speedNum.value = String(batch.job.speed);
  minutes.value = String(batch.job.gameMinutes);
  folder.value = outDir;
  fog.value = batch.job.fog;
  randomHero.checked = batch.job.randomHero;
  outReplay.checked = batch.outputs.replay;
  outLog.checked = batch.outputs.matchLog;
  outCombat.checked = batch.outputs.combatLog;
  outScript.checked = batch.outputs.script;
  outVerify.checked = batch.outputs.verifyPlayback;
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
  queued: "Queued", loading: "Loading", running: "Running", verifying: "Verifying", finished: "Finished",
  failed: "Failed", crashed: "Crashed", hung: "Stopped responding", timeout: "Too long", stopped: "Stopped",
};
const END_WORDS: Record<string, string> = { decided: "", "script-ended": "map ended it", "time-limit": "time limit" };

function resultText(r: RunView): string {
  if (r.state === "finished") {
    const parts = [r.winner && r.winner !== "no winner" ? r.winner : r.end === "time-limit" ? "no winner" : r.winner ?? "", END_WORDS[r.end ?? ""] ?? ""].filter(Boolean);
    let text = `${parts.join(", ")} · ${clock(r.gameSeconds)}`;
    if (r.playback) text += r.playback.partedAt === null ? ` · playback ${r.playback.passed}/${r.playback.checks} ok` : ` · playback PARTED at ${clock(r.playback.partedAt)}`;
    return text;
  }
  return r.reason ?? "";
}

function paintRuns(): void {
  runsBody.replaceChildren();
  const limit = batch.job.gameMinutes * 60;
  for (const r of runs) {
    const tr = el("tr");
    const ended = isEnded(r);
    const bad = ended && (r.state !== "finished" || (r.playback && r.playback.partedAt !== null));
    const state = el("span", `lab-state ${!ended ? "" : bad ? "lab-bad" : "lab-ok"}`, r.state === "running" && r.phase === "verifying" ? "Verifying" : STATE_WORDS[r.state] ?? r.state);
    const bar = createProgressBar({ scale: 0.55 });
    bar.set(ended ? (r.state === "finished" ? 1 : Math.min(1, r.gameSeconds / limit)) : r.phase === "loading" || r.state === "queued" ? 0 : Math.min(1, r.gameSeconds / limit));
    const actions = el("td", "lab-actions");
    const action = (label: string, fn: () => void): void => {
      const a = el("button", "lab-link", label);
      a.type = "button";
      a.addEventListener("click", fn);
      actions.append(a);
    };
    if (!ended) action("Stop", () => void lab?.stop(r.index));
    if (r.files.replay) action("Watch replay", () => void lab?.watchReplay(r.files.replay!).catch((e) => alertLine(String(e))));
    if (r.files.log) action("Log", () => void lab?.openFile(r.files.log!));
    if (r.files.combat) action("Combat", () => void lab?.openFile(r.files.combat!));
    if (r.files.script) action("Script", () => void lab?.openFile(r.files.script!));
    const cells: Array<string | HTMLElement> = [
      String(r.index), String(r.seed), state,
      r.state === "queued" ? "—" : clock(r.gameSeconds),
      !ended && r.rate > 0 ? `${r.rate.toFixed(0)}×` : "—",
      bar.root, resultText(r),
    ];
    for (const c of cells) {
      const td = el("td");
      td.append(c);
      tr.append(td);
    }
    tr.children[5].className = "lab-bar";
    tr.append(actions);
    runsBody.append(tr);
  }
  const s = summary;
  const done = runs.filter(isEnded).length;
  const frac = runs.length ? runs.reduce((a, r) => a + (isEnded(r) ? 1 : Math.min(1, r.gameSeconds / limit)), 0) / runs.length : 0;
  total.set(frac);
  total.setLabel(!runs.length ? "Not started" : done === runs.length ? `All matches finished${s ? ` in ${clock(s.wallSeconds)}` : ""}` : `Running ${runs.length - done} of ${runs.length}…`);
  sFinished.value.textContent = `${done} / ${runs.length}`;
  const wins = Object.entries(s?.wins ?? {});
  sWins.value.textContent = wins.length ? wins.sort((a, b) => Number(a[0]) - Number(b[0])).map(([t, n]) => `T${t}: ${n}`).join(" · ") : done ? "none" : "—";
  const problems = Object.entries(s?.problems ?? {});
  sProblems.value.textContent = problems.length ? problems.map(([k, n]) => `${n} ${k}`).join(", ") : "none";
  sProblems.value.className = problems.length ? "lab-bad" : "lab-ok";
  // Only a same-seed batch asks the question (the "determinism check" seed rule).
  sDeterminism.root.hidden = batch.seeds.rule !== "same";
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
    batch = { version: 1, job: { map: "", speed: 4000, fog: "unexplored", randomHero: false, gameMinutes: 40, slots: [] }, runs: 4, concurrency: 4, seeds: { rule: "count", base: 1337 }, wallMinutes: 15, outputs: { replay: true, matchLog: true, combatLog: false, script: true, verifyPlayback: false } };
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
