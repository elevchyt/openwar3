// Headless check of the hotkey editor's WRITE half (issue #156): the document that edits a
// player's CustomKeys.txt in place (src/data/customKeysDoc.ts), the tooltip re-gilding that
// follows a rebound key, and the catalog of command cards read out of the install
// (src/data/hotkeyCatalog.ts).
// Run: pnpm sim:test
//
// What is pinned, and why each one fails silently in the running game:
//
//  1. **The file survives a save.** A CustomKeys.txt is hand-tuned after a generator wrote it.
//     A save that regenerates it deletes the player's comments, their sections the editor has no
//     button for, and the file's own ending — and nothing in the game would ever notice.
//  2. **A quoted list is a list.** `Tip="a, b","c"` is two levels. mdx-m3-viewer's IniFile
//     strips a value's first and last characters when it starts with a quote, which turns that
//     into `a, b","c` — so the editor reads INI itself, and a round trip must not change it.
//  3. **Setting a value back to the game's is taking it OUT of the file.** Otherwise "Reset"
//     leaves a line behind that silently pins today's default against a future patch's.
//  4. **The tooltip follows the key** in both styles a real file carries — the game's own
//     gilded letter (`|cffffcc00M|rove`) and a generator's bracket (`(|cffffcc00Q|r) Move`).
//  5. **Set All to Grid is the Grid rung, written down.** Every key is the letter of the cell its
//     button is drawn in, on every card, with no key twice — and Reset All takes all of it back.
//  6. **It is UTF-8**, as the game's own files are, and an ANSI file is still read.
const { join } = require("node:path");
const { existsSync, readFileSync, readdirSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));

const doc = require(join(REPO, ".sim-build", "src", "data", "customKeysDoc.js"));
const { CustomKeys } = require(join(REPO, ".sim-build", "src", "data", "customKeys.js"));
const { MappedData } = require(join(REPO, "node_modules", "mdx-m3-viewer", "dist", "cjs", "utils", "mappeddata.js"));

let failed = 0;
function ok(what, cond, detail = "") {
  console.log(`${cond ? "ok   " : "FAIL "} ${what}${detail ? `   ${detail}` : ""}`);
  if (!cond) failed++;
}
const section = (name) => console.log(`\n${name}`);

// Shaped like the developer's real file and like CustomKeysSample.txt: comments over sections,
// blank lines between them, lower-case names, a quoted autocast Untip, and a trailing blank line.
const FILE = [
  "//////////////////",
  "//move",
  "[cmdmove]",
  "Tip=|cffffcc00M|rove",
  "Hotkey=M",
  "",
  "//attack",
  "[CmdAttack]",
  "Tip=|cffffcc00A|rttack",
  "Hotkey=A",
  "",
  "[Arep]",
  "Tip=|cffffcc00R|repair",
  'Untip="|cffc3dbffRight-click to activate auto-casting.|r"',
  "Hotkey=R",
  "",
  "[Rhme]",
  'Tip="Iron, Forged","Steel, Forged","Mithril, Forged"',
  "Hotkey=S,S,S",
  "",
  "",
].join("\r\n");

section("reading: raw values, quotes kept, lists split on the commas that separate");
{
  const ini = doc.readIni(FILE);
  ok("sections are keyed lower-case", ini.has("cmdmove") && ini.has("rhme"));
  ok("…and remember the file's own spelling", ini.get("cmdattack").name === "CmdAttack");
  const tip = ini.get("rhme").fields.get("tip");
  ok("a quoted list stays raw", tip === '"Iron, Forged","Steel, Forged","Mithril, Forged"', tip);
  const levels = doc.splitList(tip);
  ok("…and splits into its three levels", levels.length === 3 && levels[1] === "Steel, Forged", JSON.stringify(levels));
  ok("joinList quotes only an entry with a comma of its own", doc.joinList(["a, b", "c"]) === '"a, b",c');
  ok("…so an unedited quoted list round-trips to the same levels",
    JSON.stringify(doc.splitList(doc.joinList(levels))) === JSON.stringify(levels));
}

section("writing: the file is edited in place, never regenerated");
{
  const d = new doc.CustomKeysDoc(FILE);
  ok("an untouched document writes the file back byte for byte", d.serialize() === FILE);
  ok("…and is not dirty", !d.dirty);

  d.set("CmdMove", "hotkey", "Q");
  d.set("cmdattack", "buttonpos", "0,1");
  d.set("Arep", "untip", null);
  d.set("hfoo", "hotkey", "F");
  const out = d.serialize();
  const lines = out.split("\r\n");
  ok("a changed field rewrites its own line", lines[4] === "Hotkey=Q", lines[4]);
  ok("…whatever case the file spelled the section in", lines[2] === "[cmdmove]");
  const atk = lines.indexOf("[CmdAttack]");
  ok("a new field goes at the end of its section, above the gap and the next comment",
    lines[atk + 3] === "Buttonpos=0,1" && lines[atk + 4] === "", JSON.stringify(lines.slice(atk, atk + 6)));
  ok("null takes the line out of the file", !out.includes("auto-casting"));
  ok("the comments are kept", out.startsWith("//////////////////\r\n//move\r\n") && out.includes("//attack\r\n[CmdAttack]"));
  ok("a section the file never had is appended", out.endsWith("\r\n\r\n[hfoo]\r\nHotkey=F\r\n"), JSON.stringify(out.slice(-40)));
  ok("every line is CRLF", !/[^\r]\n/.test(out));
  ok("get answers the edit", d.get("cmdmove", "hotkey") === "Q" && d.get("arep", "untip") === undefined);

  const back = new doc.CustomKeysDoc(FILE);
  back.set("cmdmove", "hotkey", "M");
  ok("setting a field to what the file already says is no edit at all", !back.dirty && back.serialize() === FILE);

  const repeat = new doc.CustomKeysDoc("[hfoo]\r\nHotkey=A\r\n[hfoo]\r\nHotkey=B\r\n");
  repeat.set("hfoo", "hotkey", "C");
  ok("a key repeated in the file is rewritten EVERY time — the later one is what the game reads",
    repeat.serialize() === "[hfoo]\r\nHotkey=C\r\n[hfoo]\r\nHotkey=C\r\n", JSON.stringify(repeat.serialize()));

  const empty = new doc.CustomKeysDoc(null);
  empty.set("CmdRally", "hotkey", "F");
  ok("a player with no file gets one holding only what they changed", empty.serialize() === "[CmdRally]\r\nHotkey=F\r\n");
}

section("what the editor writes is what the game then reads");
{
  const d = new doc.CustomKeysDoc(FILE);
  d.set("Rhme", "hotkey", "X,X,X");
  d.set("CmdMove", "hotkey", "Q");
  const keys = new CustomKeys(d.serialize());
  const t = new MappedData();
  t.map.Rhme = { map: { hotkey: "S,S,S" } };
  t.map.CmdMove = { map: { hotkey: "M" } };
  keys.applyTo(t);
  ok("the read half picks up a saved rebind", t.map.CmdMove.map.hotkey === "Q");
  ok("…and a per-level one", t.map.Rhme.map.hotkey === "X,X,X");
}

section("the tooltip's gilded letter follows the key");
{
  ok("the game's own style moves the gilding onto the new letter",
    doc.retip("|cffffcc00M|rove", "O") === "M|cffffcc00o|rve", doc.retip("|cffffcc00M|rove", "O"));
  ok("a key the name does not contain is appended, as CustomKeyInfo.txt writes it",
    doc.retip("|cffffcc00M|rove", "Q") === "Move (|cffffcc00Q|r)");
  ok("a generator's bracket keeps its place and changes its letter",
    doc.retip("(|cffffcc00Z|r) Holy Light - [|cffffcc00Level 1|r]", "T") === "(|cffffcc00T|r) Holy Light - [|cffffcc00Level 1|r]");
  ok("Cancel's ESC is a key in brackets like any other",
    doc.retip("Cancel (|cffffcc00ESC|r)", "V") === "Cancel (|cffffcc00V|r)", doc.retip("Cancel (|cffffcc00ESC|r)", "V"));
  const learn = "Learn Holy Ligh|cffffcc00t|r - [|cffffcc00Level %d|r]";
  ok("a longer gilded run (the level) is not taken for the key",
    doc.retip(learn, "L") === "|cffffcc00L|rearn Holy Light - [|cffffcc00Level %d|r]", doc.retip(learn, "L"));
  ok("…nor is a letter inside it", doc.retip(learn, "V") === "Learn Holy Light - [|cffffcc00Level %d|r] (|cffffcc00V|r)", doc.retip(learn, "V"));
}

section("encoding");
{
  const text = require(join(REPO, ".sim-build", "src", "vfs", "gameText.js"));
  const tip = "Tip=Blutmagier beschwören é€一";
  ok("what the editor saves is what the readers load", text.decodeGameText(text.encodeGameText(tip)) === tip);
  ok("a file the player saved as ANSI still reads", text.decodeGameText(Uint8Array.from([0x68, 0xf6, 0x72, 0x65, 0x6e])) === "hören");
}

section("the catalog, against the unpacked install");
{
  const root = join(REPO, "Warcraft III", "ExtractedData", "merged");
  if (!existsSync(join(root, "Units", "UnitData.slk"))) {
    console.log("  skip  no ExtractedData (pnpm data:extract)");
  } else {
    const index = new Map();
    const walk = (dir, rel) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}\\${e.name}` : e.name;
        if (e.isDirectory()) walk(join(dir, e.name), r);
        else index.set(r.toLowerCase(), join(dir, e.name));
      }
    };
    walk(join(root, "Units"), "Units");
    walk(join(root, "UI"), "UI");
    const vfs = {
      label: "extracted", list: () => [], read: async () => new Uint8Array(),
      exists: (p) => index.has(p.toLowerCase()),
      rawBytes: (p) => (index.has(p.toLowerCase()) ? new Uint8Array(readFileSync(index.get(p.toLowerCase()))) : null),
    };
    const { HotkeyCatalog } = require(join(REPO, ".sim-build", "src", "data", "hotkeyCatalog.js"));
    const cat = new HotkeyCatalog(vfs);
    const unit = (id) => cat.units.find((u) => u.id === id);
    const sections = (u, card = "main") => u.cards.find((c) => c.id === card).buttons.map((b) => b.section);
    for (const race of ["human", "orc", "nightelf", "undead"]) {
      const n = (g) => cat.units.filter((u) => u.race === race && u.group === g).length;
      ok(`${race}: four heroes, and units and buildings`, n("hero") === 4 && n("unit") >= 11 && n("building") >= 12, `${n("hero")}/${n("unit")}/${n("building")}`);
    }
    ok("a building's card is what it trains and researches, and its rally", ["hfoo", "hrif", "hkni", "Rhde", "CmdRally"].every((s) => sections(unit("hbar")).includes(s)), sections(unit("hbar")).join(","));
    ok("a worker's builds are a card of their own, with a way back", sections(unit("hpea"), "build").includes("hbar") && sections(unit("hpea"), "build").includes("CmdCancel"));
    ok("…behind its RACE's build button", sections(unit("uaco")).includes("CmdBuildUndead"));
    const learn = unit("Hpal").cards.find((c) => c.id === "learn").buttons;
    ok("a hero's learn card speaks the Research* fields", learn.length === 5 && learn.slice(0, 4).every((b) => b.variant === "research"));
    ok("a tower attacks and stops but has no Move", sections(unit("hgtw")).includes("CmdAttack") && !sections(unit("hgtw")).includes("CmdMove"));
    ok("an ability that is never drawn is not a button (Inventory)", !sections(unit("Hpal")).includes("AInv"));
    ok("the tavern's heroes are listed under Neutral", unit("Npbm")?.race === "neutral");
    ok("an upgrade's key has one entry per level", cat.levels("Rhme", "") === 3);
    ok("…and a shared button knows who else wears it", cat.usedBy("CmdMove").length > 50);

    // Set All to Grid (data/hotkeyEdits.ts), from a file with keys, a comment and a moved button.
    const { HotkeyEdits } = require(join(REPO, ".sim-build", "src", "data", "hotkeyEdits.js"));
    const MINE = "//mine\r\n[hfoo]\r\nHotkey=J\r\nButtonpos=3,0\r\n\r\n[cmdcancel]\r\nHotkey=B\r\n\r\n[zzzz]\r\nHotkey=K\r\n";
    const LETTERS = "QWERASDFZXCV";
    const d = new doc.CustomKeysDoc(MINE);
    const edits = new HotkeyEdits(d, cat);
    edits.setAllToGrid();
    const letter = (sec, v = "") => { const p = edits.pos(sec, v); return p && LETTERS[p[1] * 4 + p[0]]; };
    const wrong = [];
    for (const u of cat.units) for (const c of u.cards) for (const b of c.buttons) {
      if (/^(aneu|ane2)$/i.test(b.section) || !cat.default(b.section, `${b.variant}hotkey`)) continue;
      if (edits.key(b.section, b.variant) !== letter(b.section, b.variant)) wrong.push(`${u.id}:${b.section}`);
    }
    ok("grid: every key on every card is its cell's letter", wrong.length === 0, wrong.join(" "));
    ok("grid: Move, Stop, Hold, Attack are the top row", ["CmdMove", "CmdStop", "CmdHoldPos", "CmdAttack"].map((s) => edits.key(s, "")).join("") === "QWER");
    ok("grid: a hero's learn card is keyed by its own cells", edits.key("AHhb", "research") === letter("AHhb", "research"));
    ok("grid: an upgrade gets the letter on every level", edits.value("Rhme", "hotkey") === Array(3).fill(letter("Rhme")).join(","), edits.value("Rhme", "hotkey"));
    ok("grid: a button the player moved keeps its place and takes that place's key", edits.value("hfoo", "buttonpos") === "3,0" && edits.key("hfoo", "") === "R");
    ok("grid: Grunt and Demolisher, who both ask for 0,0, get a cell and a key each",
      edits.key("ogru", "") === "Q" && edits.key("ocat", "") === "E" && edits.value("ocat", "buttonpos") === "2,0", `${edits.key("ogru", "")} ${edits.key("ocat", "")}`);
    ok("…while Head Hunter and Berserker, one button in two forms, share theirs", edits.key("ohun", "") === "W" && edits.key("otbk", "") === "W");
    for (const id of ["ngme", "ngad", "nmer", "obar"]) {
      const keys = unit(id).cards[0].buttons.filter((b) => !/^(aneu|ane2|otbk)$/i.test(b.section)).map((b) => edits.key(b.section, "")).filter(Boolean);
      ok(`grid: no key twice on ${id}`, new Set(keys).size === keys.length, keys.join(""));
    }
    ok("grid: a unit on no melee card is set too", edits.key("nskf", "") === letter("nskf") && d.get("nskf", "hotkey") !== undefined);
    ok("grid: the altar's and tavern's tips follow the hero's key", new RegExp(`\\|cffffcc00${edits.key("Hmkg", "")}\\|r`, "i").test(edits.value("Hmkg", "revivetip")), edits.value("Hmkg", "revivetip"));
    ok("grid: the player's comment and unknown section stay", d.serialize().startsWith("//mine") && d.serialize().includes("[zzzz]\r\nHotkey=K"));
    ok("grid: an autocast's right-click hint gains no key", d.get("Ahea", "untip") === undefined && /Right-click/.test(edits.value("Ahea", "untip")), edits.value("Ahea", "untip"));
    ok("…while Stop Defend, which names one, has it moved", d.get("Adef", "untip") !== undefined, edits.value("Adef", "untip"));
    ok("grid: Destroyer Form, which wears the Destroyer's key and words, has both moved",
      edits.key("Aave", "") === letter("Aave") && new RegExp(`\\|cffffcc00${letter("Aave")}\\|r|\\(${letter("Aave")}\\)`, "i").test(edits.value("ubsp", "tip")), edits.value("ubsp", "tip"));
    const once = d.serialize();
    edits.setAllToGrid();
    ok("grid: a second press changes nothing", d.serialize() === once);

    const CANCELS = ["CmdCancel", "CmdCancelBuild", "CmdCancelTrain", "CmdCancelRevive"];
    ok("grid: all four Cancels are V", CANCELS.every((s) => edits.key(s, "") === "V"));
    edits.setKey("CmdCancel", "", "Escape");
    ok("…and one press of Esc gives all four Esc back", CANCELS.every((s) => edits.key(s, "") === "Escape" && d.get(s, "hotkey") === undefined && !/V\|r/.test(edits.value(s, "tip"))));
    ok("…leaving the rest on the grid", edits.key("CmdMove", "") === "Q");
    edits.resetAll();
    const left = [...doc.readIni(d.serialize())].filter(([, s]) => s.fields.size).map(([k]) => k);
    ok("reset all takes every one of them back out", left.join() === "zzzz", left.slice(0, 8).join());

    ok("Destroyer Form shows the T it borrows", edits.key("Aave", "") === "T", edits.key("Aave", ""));

    // The General tab (data/generalKeys.ts): the [Cmd*] buttons on no unit, and the game's own
    // key page sorted into groups. A parse that loses its place puts the whole page in one group.
    const gk = require(join(REPO, ".sim-build", "src", "data", "generalKeys.js"));
    const help = readFileSync(join(root, "UI", "HelpStrings.txt"), "utf8").split("\n");
    const engine = (list) => list.map((s) => cat.engineButton(s)).filter(Boolean);
    const keys = gk.generalKeys({ help, str: () => "", orders: engine(gk.ORDER_SECTIONS), others: engine(gk.OTHER_COMMAND_SECTIONS) });
    const group = (g) => keys.filter((k) => k.group === g);
    ok("general: every order is an editable [Cmd*] button", group("orders").filter((k) => k.button).length === 9, group("orders").filter((k) => k.button).map((k) => k.button.section).join(","));
    ok("…and a [Cmd*] button there wears the [Default] skin's icon", engine(["CmdMove"])[0].icon.length > 0);
    const find = (g, keys2) => group(g).find((k) => k.keys === keys2);
    ok("general: the Help page's keys land in their groups", !!find("selection", "Tab") && !!find("groups", "Ctrl + <#>") && !!find("camera", "Insert") && !!find("interface", "F10"));
    ok("…the MENU half's Esc is the menus', the GAME half's is an order", !!find("interface", "Esc") && !!find("orders", "Esc"));
    ok("…a key's trailing words are its note, not its key", find("orders", "Ctrl")?.note === "(when held issuing a command)");
    ok("…the mouse buttons that are the whole game are left out", !keys.some((k) => /^(Left|Right) Mouse/.test(k.keys)));
    const gb = require(join(REPO, ".sim-build", "src", "data", "generalBinds.js"));
    const caps = keys.flatMap((k) => (k.caps ?? []).flatMap((c) => c.bind ?? []));
    ok("general: every binding of ours has a cap to edit it by", gb.GENERAL_BINDS.every((b) => caps.includes(b.id)), gb.GENERAL_BINDS.filter((b) => !caps.includes(b.id)).map((b) => b.id).join());
    ok("…every row can be edited", keys.every((k) => k.button || k.caps?.some((c) => c.bind)), keys.filter((k) => !k.button && !k.caps).map((k) => k.keys).join());
    const foreign = gk.generalKeys({ help: ["|Cffc5ff26SPIEL|r", "|Cfffed312Umschalt|r", "- Etwas."], str: () => "", orders: [], others: [] });
    ok("…on a page in another language too", gb.GENERAL_BINDS.every((b) => foreign.some((k) => k.caps?.some((c) => c.bind === b.id))));
    ok("general: six pockets on the keypad (Tip50)", group("inventory").map((k) => k.keys).join(",") === "Num 7,Num 8,Num 4,Num 5,Num 1,Num 2");
    ok("general: Shift and Tab are reserved beside Esc, Alt and Ctrl", ["Escape", "Shift", "Tab", "Alt", "Control"].every((k) => gk.reservedKey(k, "")));
    ok("…and every function key", Array.from({ length: 12 }, (_, i) => `F${i + 1}`).every((k) => gk.reservedKey(k, k) === k));
    ok("…and the number row, the control groups", [..."1234567890"].every((d) => gk.reservedKey(d, `Digit${d}`) === d) && gk.reservedKey("!", "Digit1") === "1");
    ok("…and a numpad digit, which would write the same Hotkey=", gk.reservedKey("7", "Numpad7") === "Num 7");
    ok("…while a letter is free", gk.reservedKey("q", "KeyQ") === null && gk.reservedKey("Q", "KeyQ") === null);
  }
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
