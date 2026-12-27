// The map's own FRAMES — the model (compat/frames.ts) and the tree the drawing is built from
// (ui/scriptFrameTree.ts) — driven the way Test of Balance's InitMB drives them.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-frames-test.cjs
//
// The map's own .toc/.fdf pair is reproduced here as text (it is the stock "BoxedText" tooltip
// box the Hive's UI tutorials hand out), so the test needs nothing from any archive. It pins:
// a stamped template's NAMED children are frames the script finds by name; SetAllPoints covers
// a frame without reparenting it; a registered frame event fires with the frame and the player
// in scope; and the tree puts every frame where the API says — absolute points in the centred
// 4:3 box, a scale applied to size, font and offsets, the template's own anchors renamed per
// instance.
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'jass', 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
require("../commonjs-build.cjs").commonjsBuild(join(REPO, '.jass-build'));
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { COMPAT_PRELUDE } = require(join(BUILD, 'compat', 'prelude.js'));
const { frameModel } = require(join(BUILD, 'compat', 'frames.js'));
const { buildScriptFrameTree, SCRIPT_UI_43 } = require(join(BUILD, 'ui', 'scriptFrameTree.js'));

const SCRIPTS = join(REPO, 'Warcraft III', 'ExtractedData', 'merged', 'Scripts');
if (!existsSync(join(SCRIPTS, 'common.j'))) {
  console.error("Run `pnpm data:extract` first — this test reads the install's own common.j.");
  process.exit(2);
}
const decode = (b) => new TextDecoder('windows-1252').decode(b);
const common = decode(readFileSync(join(SCRIPTS, 'common.j')));
const blizzard = decode(readFileSync(join(SCRIPTS, 'Blizzard.j')));

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

const FILES = {
  'BoxedText.toc': 'BoxedText.fdf\r\n\r\n',
  'Bars.toc': 'Bars.fdf\r\n',
  // Kobold Kingdom's own shape for a bar: a background layer, the markers over the fill.
  'Bars.fdf': `
Frame "SIMPLESTATUSBAR" "WaxBar" {
    Width 0.19,
    Height 0.035,
    BarTexture "fill.blp",
    Layer "BACKGROUND" {
        Texture "WaxBarBackground" { File "bg.blp", }
    }
    Layer "ARTWORK" {
        Texture "WaxBarWave" { Width 0.01, Height 0.01, File "wave.blp", Anchor TOPLEFT, 0.1, -0.03, }
    }
}
`,
  'BoxedText.fdf': `
Frame "BACKDROP" "BoxedTextBackgroundTemplate" {
    DecorateFileNames,
    BackdropBackground "ToolTipBackground",
    BackdropCornerSize 0.008,
    BackdropEdgeFile "ToolTipBorder",
}
Frame "BACKDROP" "BoxedText" INHERITS "BoxedTextBackgroundTemplate" {
    UseActiveContext,
    Frame "TEXT" "BoxedTextTitle" {
        UseActiveContext,
        SetPoint TOPLEFT, "BoxedText", TOPLEFT, 0.005, -0.005,
        SetPoint TOPRIGHT, "BoxedText", TOPRIGHT, -0.005, -0.005,
        FrameFont "MasterFont", 0.014, "",
    }
    Frame "TEXT" "BoxedTextValue" {
        UseActiveContext,
        SetPoint TOPLEFT, "BoxedText", TOPLEFT, 0.005, -0.02,
    }
}
`,
};
const hides = [];
// A path the map does not have is the INSTALL's, as through the game's own archive order — which
// is where the game's FrameDef.toc and the files it lists come from.
const INSTALL_UI = join(REPO, 'Warcraft III', 'ExtractedData', 'merged');
const installFile = (p) => {
  const f = join(INSTALL_UI, ...p.split(/[\\/]/));
  return existsSync(f) ? new Uint8Array(readFileSync(f)) : null;
};
const hooks = {
  readMapFile: (p) => (p in FILES ? new TextEncoder().encode(FILES[p]) : installFile(p)),
  hideOriginFrames: (h) => hides.push(['origin', h]),
  stockFrameText: (which) => (which === 'hp' ? '657 / 657' : ''),
  // Half the type's height a letter, and as many lines as that takes: a font of round numbers.
  measureFrameText: (t, size, w) => ({ width: t.length * size * 0.5, lines: w > 0 ? Math.ceil(t.length * size * 0.5 / w - 1e-6) : 1 }),
  clientSize: () => ({ width: 1600, height: 900 }),
  setConsoleBackdropVisible: (v) => hides.push(['backdrop', v]),
};

const SRC = `
globals
    framehandle lootIcon = null
    framehandle canvas = null
    framehandle splash = null
    framehandle choice = null
    framehandle lootBox = null
    framehandle panel = null
    framehandle icon = null
    framehandle hover = null
    framehandle tip = null
    framehandle title = null
    framehandle button = null
    integer clicks = 0
    integer clicker = -1
    boolean sameFrame = false
endglobals
function Setup takes nothing returns boolean
    local boolean loaded = BlzLoadTOCFile("BoxedText.toc")
    set panel = BlzCreateFrameByType("BACKDROP", "", BlzGetFrameByName("ConsoleUIBackdrop", 0), "", 0)
    call BlzFrameSetAbsPoint(panel, FRAMEPOINT_TOPLEFT, 0.601, 0.512)
    call BlzFrameSetSize(panel, 0.33, 0.1)
    call BlzFrameSetTexture(panel, "Textures/Black32", 0, true)
    set icon = BlzCreateFrameByType("BACKDROP", "", panel, "", 0)
    call BlzFrameSetAbsPoint(icon, FRAMEPOINT_TOPLEFT, 0.686, 0.486)
    call BlzFrameSetSize(icon, 0.013, 0.013)
    set hover = BlzCreateFrameByType("FRAME", "", icon, "", 0)
    call BlzFrameSetAllPoints(hover, icon)
    set tip = BlzCreateFrame("BoxedText", icon, 0, 0)
    call BlzFrameSetTooltip(hover, tip)
    call BlzFrameSetPoint(tip, FRAMEPOINT_RIGHT, icon, FRAMEPOINT_LEFT, -0.002, 0)
    call BlzFrameSetScale(tip, 0.85)
    set title = BlzGetFrameByName("BoxedTextTitle", 0)
    call BlzFrameSetText(title, "Wind Walk Lvl 1")
    set button = BlzCreateFrameByType("BUTTON", "", BlzGetFrameByName("ConsoleUIBackdrop", 0), "", 0)
    return loaded
endfunction
function OnClick takes nothing returns nothing
    set clicks = clicks + 1
    set clicker = GetPlayerId(GetTriggerPlayer())
    set sameFrame = BlzGetTriggerFrame() == button
endfunction
function Wire takes nothing returns nothing
    local trigger t = CreateTrigger()
    call BlzTriggerRegisterFrameEvent(t, button, FRAMEEVENT_CONTROL_CLICK)
    call TriggerAddAction(t, function OnClick)
endfunction
function TitleIsChild takes nothing returns boolean
    return title != null and title != tip and BlzFrameGetParent(title) == tip
endfunction
function HoverKeepsParent takes nothing returns boolean
    return BlzFrameGetParent(hover) == icon
endfunction
globals
    framehandle shopPanel = null
    framehandle litButton = null
    framehandle shopPane = null
    string stockHp = ""
    real stockW = 0.
    framehandle row = null
    real rowW = 0.
    real rowH = 0.
    real rowW2 = 0.
    real rowH2 = 0.
endglobals
function Loose takes nothing returns nothing
    call BlzFrameSetAbsPoint(BlzCreateFrameByType("BACKDROP", "", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0), FRAMEPOINT_TOPLEFT, 0.9, 0.5)
    call BlzFrameSetAbsPoint(BlzCreateFrameByType("SIMPLEFRAME", "", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0), FRAMEPOINT_TOPLEFT, 0.9, 0.4)
endfunction
function OnTheWorld takes nothing returns nothing
    local framehandle world = BlzGetOriginFrame(ORIGIN_FRAME_WORLD_FRAME, 0)
    set canvas = BlzCreateFrameByType("BACKDROP", "", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    call BlzFrameSetAbsPoint(canvas, FRAMEPOINT_TOPRIGHT, 0, 0)
    call BlzFrameSetSize(canvas, 0.001, 0.001)
    set splash = BlzCreateFrameByType("SIMPLEFRAME", "", canvas, "", 0)
    call BlzFrameSetSize(splash, 1.0667, 0.6)
    call BlzFrameSetPoint(splash, FRAMEPOINT_CENTER, world, FRAMEPOINT_CENTER, 0, 0)
    set choice = BlzCreateFrameByType("BACKDROP", "", canvas, "", 0)
    call BlzFrameSetAbsPoint(choice, FRAMEPOINT_CENTER, 0.52, 0.108)
    call BlzFrameSetSize(choice, 0.12, 0.14)
endfunction
function HideAll takes nothing returns nothing
    call BlzHideOriginFrames(true)
endfunction
function ShowTop takes nothing returns nothing
    call BlzFrameSetVisible(BlzGetFrameByName("ConsoleTopBar", 0), true)
endfunction
function Hides takes nothing returns nothing
    call BlzHideOriginFrames(true)
    call BlzFrameSetVisible(BlzGetFrameByName("ConsoleUIBackdrop", 0), false)
    call BlzHideOriginFrames(false)
endfunction
function Stock takes nothing returns nothing
    local integer i = 0
    local framehandle info
    call BlzHideOriginFrames(true)
    call BlzFrameSetVisible(BlzGetFrameByName("ConsoleTopBar", 0), false)
    call BlzFrameSetVisible(BlzGetOriginFrame(ORIGIN_FRAME_MINIMAP, 0), true)
    call BlzFrameSetAbsPoint(BlzGetOriginFrame(ORIGIN_FRAME_MINIMAP, 0), FRAMEPOINT_BOTTOMLEFT, 0.065, -0.011)
    call BlzFrameSetAbsPoint(BlzGetOriginFrame(ORIGIN_FRAME_MINIMAP, 0), FRAMEPOINT_TOPRIGHT, 0.205, 0.129)
    call BlzFrameSetParent(BlzGetFrameByName("CommandBarFrame", 0), BlzGetFrameByName("ConsoleUI", 0))
    loop
        exitwhen i > 1
        call BlzFrameSetAbsPoint(BlzGetOriginFrame(ORIGIN_FRAME_COMMAND_BUTTON, i), FRAMEPOINT_TOPLEFT, 0.2 + i * 0.0305, 0.047)
        call BlzFrameSetScale(BlzGetFrameByName("CommandButton_" + I2S(i), 0), 0.77)
        set i = i + 1
    endloop
    set info = BlzFrameGetParent(BlzGetFrameByName("SimpleInfoPanelUnitDetail", 0))
    call BlzFrameSetVisible(info, true)
    call BlzFrameSetAlpha(BlzGetFrameByName("SimpleHeroLevelBar", 0), 0)
    set stockHp = BlzFrameGetText(BlzGetOriginFrame(ORIGIN_FRAME_PORTRAIT_HP_TEXT, 0))
    set stockW = BlzFrameGetWidth(BlzGetFrameByName("ConsoleUIBackdrop", 0))
    if GetLocalPlayer() == Player(0) then
        call BlzFrameSetVisible(BlzGetFrameByName("InventoryButton_0", 0), true)
    endif
    if GetLocalPlayer() == Player(1) then
        call BlzFrameSetVisible(BlzGetFrameByName("InventoryButton_1", 0), true)
    endif
endfunction
globals
    framehandle markA = null
    framehandle markB = null
    framehandle onScreen = null
endglobals
function Clock takes nothing returns nothing
    call BlzFrameSetText(BlzGetFrameByName("ResourceBarLumberText", 0), "")
    call BlzFrameSetText(BlzGetFrameByName("ResourceBarSupplyText", 0), "3")
    call BlzFrameSetText(BlzGetFrameByName("ResourceBarUpkeepText", 0), "|cffffffff41|r")
    call BlzFrameClearAllPoints(BlzGetFrameByName("ResourceBarUpkeepText", 0))
    call BlzFrameSetAbsPoint(BlzGetFrameByName("ResourceBarUpkeepText", 0), FRAMEPOINT_TOPRIGHT, 0.655, 0.597)
    call BlzFrameSetVisible(BlzFrameGetChild(BlzGetFrameByName("ResourceBarFrame", 0), 1), false)
endfunction
function Mark takes real x, real y returns framehandle
    local framehandle m = BlzCreateFrameByType("BACKDROP", "", BlzGetOriginFrame(ORIGIN_FRAME_MINIMAP, 0), "", 0)
    call BlzFrameSetSize(m, 0.003, 0.003)
    call BlzFrameSetTexture(m, "ReplaceableTextures\\TeamColor\\TeamColor00.blp", 0, true)
    call BlzFrameSetAbsPoint(m, FRAMEPOINT_CENTER, x, y)
    return m
endfunction
function Marks takes nothing returns nothing
    set markA = Mark(0.05, 0.05)
    set markB = Mark(0.08, 0.09)
endfunction
function MoveMark takes nothing returns nothing
    call BlzFrameSetAbsPoint(markA, FRAMEPOINT_CENTER, 0.06, 0.05)
endfunction
function MarkTip takes nothing returns nothing
    call BlzFrameSetTooltip(markA, BlzCreateFrameByType("FRAME", "", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0))
endfunction
function MarkGone takes nothing returns nothing
    call BlzDestroyFrame(markB)
endfunction
function MarksGone takes nothing returns nothing
    call BlzDestroyFrame(markA)
endfunction
function OnScreen takes nothing returns nothing
    set onScreen = BlzCreateFrameByType("BACKDROP", "", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    call BlzFrameSetSize(onScreen, 0.02, 0.02)
    call BlzFrameSetPoint(onScreen, FRAMEPOINT_TOPLEFT, BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), FRAMEPOINT_TOPLEFT, 0.1, -0.03)
endfunction
function QuestRoom takes nothing returns nothing
    call BlzFrameSetSize(BlzGetFrameByName("QuestItemListContainer", 0), 0.01, 0.01)
endfunction
function NoToc takes nothing returns boolean
    return BlzLoadTOCFile("Missing.toc")
endfunction
function GameButton takes nothing returns framehandle
    local framehandle b = BlzCreateFrame("ScriptDialogButton", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0, 0)
    call BlzFrameSetText(b, "Menu")
    return b
endfunction
function Indicator takes nothing returns framehandle
    local framehandle host = BlzCreateFrameByType("BUTTON", "MyIndicator", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    local framehandle s = BlzCreateFrameByType("SPRITE", "", host, "", 0)
    call BlzFrameSetAllPoints(s, host)
    call BlzFrameSetModel(s, "war3mapImported\\\\Glow.mdx", 0)
    return host
endfunction
function HiddenOwnerTip takes nothing returns framehandle
    local framehandle b = BlzCreateFrame("ScriptDialogButton", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0, 0)
    local framehandle t = BlzCreateFrameByType("TEXT", "SV_Tooltip", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    call BlzFrameSetText(t, "Toggle spell view")
    call BlzFrameSetTooltip(b, t)
    call BlzFrameSetVisible(b, false)
    return t
endfunction
// Two panes in one panel, and the PANEL hidden: Kobold Kingdom's shops.
function ShopPane takes nothing returns framehandle
    set shopPanel = BlzCreateFrameByType("BACKDROP", "ShopPanel", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    set shopPane = BlzCreateFrameByType("BACKDROP", "ShopPane", BlzCreateFrameByType("FRAME", "ShopMid", shopPanel, "", 0), "", 0)
    call BlzFrameSetVisible(shopPanel, false)
    return shopPane
endfunction
function PaneSeen takes nothing returns boolean
    return BlzFrameIsVisible(shopPane)
endfunction
function ShowPanel takes boolean on returns nothing
    call BlzFrameSetVisible(shopPanel, on)
endfunction
function ShowPane takes boolean on returns nothing
    call BlzFrameSetVisible(shopPane, on)
endfunction
function InTip takes nothing returns boolean
    local framehandle b = BlzCreateFrameByType("BUTTON", "TipOwner", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    local framehandle t = BlzCreateFrameByType("FRAME", "TipBox", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    local framehandle c = BlzCreateFrameByType("TEXT", "TipText", t, "", 0)
    call BlzFrameSetTooltip(b, t)
    call BlzFrameSetVisible(t, false)
    return BlzFrameIsVisible(c)
endfunction
// One button in two states, the way Kobold Kingdom makes them: the lit one is only ever laid over
// the greyed one, which is hidden while the lit one shows.
function LitButton takes nothing returns framehandle
    local framehandle ui = BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0)
    local framehandle grey = BlzCreateFrameByType("BACKDROP", "Grey", ui, "", 0)
    local framehandle beside = BlzCreateFrameByType("BACKDROP", "Beside", ui, "", 0)
    set litButton = BlzCreateFrameByType("BACKDROP", "Lit", ui, "", 0)
    call BlzFrameSetSize(grey, 0.05, 0.04)
    call BlzFrameSetAbsPoint(grey, FRAMEPOINT_BOTTOMLEFT, 0.3, 0.2)
    call BlzFrameSetAllPoints(litButton, grey)
    call BlzFrameSetSize(beside, 0.02, 0.02)
    call BlzFrameSetPoint(beside, FRAMEPOINT_LEFT, grey, FRAMEPOINT_RIGHT, 0.01, 0)
    call BlzFrameSetVisible(grey, false)
    return grey
endfunction
function ReapplySame takes framehandle f returns nothing
    call BlzFrameSetVisible(f, true)
    call BlzFrameSetSize(f, 0.1, 0.03)
    call BlzFrameSetAbsPoint(f, FRAMEPOINT_CENTER, 0.4, 0.3)
endfunction
function QuestSlider takes nothing returns framehandle
    local framehandle f = BlzCreateFrameByType("SLIDER", "RotationSlider", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "QuestMainListScrollBar", 0)
    call BlzFrameSetSize(f, 0.015, 0.085)
    call BlzFrameSetAbsPoint(f, FRAMEPOINT_BOTTOMLEFT, 0.196, 0.022)
    return f
endfunction
function TextSizes takes nothing returns nothing
    set row = BlzCreateFrameByType("TEXT", "Row", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    call BlzFrameSetText(row, "0123456789")
    set rowW = BlzFrameGetWidth(row)
    set rowH = BlzFrameGetHeight(row)
    call BlzFrameSetSize(row, 0.04, 0.0)
    call BlzFrameSetAbsPoint(row, FRAMEPOINT_TOPLEFT, 0.1, 0.5)
    set rowW2 = BlzFrameGetWidth(row)
    set rowH2 = BlzFrameGetHeight(row)
endfunction
function Board takes nothing returns framehandle
    local framehandle f = BlzCreateFrameByType("FRAME", "PlayerBoard", BlzGetFrameByName("MultiboardListContainer", 0), "", 0)
    call BlzFrameSetSize(BlzGetFrameByName("MultiboardTitleBackdrop", 0), 0.2492, 0)
    call BlzFrameSetSize(f, 0.2, 0.08)
    call BlzFrameSetPoint(f, FRAMEPOINT_TOPRIGHT, BlzGetFrameByName("MultiboardBackdrop", 0), FRAMEPOINT_TOPRIGHT, 0, 0)
    return f
endfunction
// W3Champions' loot preview: an icon laid over a command button, its tooltip — hidden by the
// script itself, box and all — hung on a bare SIMPLEFRAME over the game's own UI.
function Loot takes nothing returns nothing
    local framehandle ui = BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0)
    local framehandle layer = BlzCreateFrameByType("SIMPLEFRAME", "LootLayer", ui, "", 0)
    local framehandle tip = BlzCreateFrameByType("SIMPLEFRAME", "LootTip", ui, "", 0)
    set lootIcon = BlzCreateFrameByType("BUTTON", "LootIcon", ui, "", 0)
    call BlzFrameSetAllPoints(lootIcon, BlzGetFrameByName("CommandButton_3", 0))
    set lootBox = BlzCreateFrameByType("BACKDROP", "LootBox", tip, "", 0)
    call BlzFrameSetSize(lootBox, 0.1, 0.05)
    call BlzFrameSetPoint(lootBox, FRAMEPOINT_BOTTOMRIGHT, layer, FRAMEPOINT_BOTTOMRIGHT, 0, 0.168)
    call BlzFrameSetTooltip(lootIcon, tip)
    call BlzFrameSetVisible(lootBox, false)
    call BlzFrameSetVisible(tip, false)
endfunction
globals
    framehandle wax = null
    framehandle rim = null
    framehandle behind = null
    framehandle skillbar = null
endglobals
function Wax takes nothing returns nothing
    call BlzLoadTOCFile("Bars.toc")
    set wax = BlzCreateSimpleFrame("WaxBar", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), 0)
endfunction
function Burn takes real v returns nothing
    call BlzFrameSetValue(wax, v)
endfunction
function WaxRange takes nothing returns nothing
    call BlzFrameSetMinMaxValue(wax, 50, 250)
endfunction
function WaxSkin takes nothing returns nothing
    call BlzFrameSetTexture(wax, "other.blp", 0, true)
endfunction
// Kobold Kingdom's minimap: found by NAME, hung on a panel of the map's, a picture under and over it.
function NamedMinimap takes nothing returns nothing
    local framehandle map = BlzGetFrameByName("MiniMapFrame", 0)
    call BlzHideOriginFrames(true)
    set skillbar = BlzCreateFrameByType("FRAME", "SkillBar", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "", 0)
    set behind = BlzCreateFrameByType("BACKDROP", "", skillbar, "", 0)
    call BlzFrameSetAllPoints(behind, map)
    call BlzFrameSetLevel(behind, 0)
    set rim = BlzCreateFrameByType("BACKDROP", "", skillbar, "", 0)
    call BlzFrameSetPoint(rim, FRAMEPOINT_TOPLEFT, map, FRAMEPOINT_TOPLEFT, -0.004, 0.004)
    call BlzFrameSetSize(rim, 0.152, 0.145)
    call BlzFrameSetLevel(rim, 2)
    call BlzFrameSetParent(map, skillbar)
    call BlzFrameSetVisible(map, true)
endfunction
function ShowSkillBar takes boolean on returns nothing
    call BlzFrameSetVisible(skillbar, on)
endfunction
function OneMinimap takes nothing returns boolean
    return BlzGetFrameByName("MiniMapFrame", 0) == BlzGetOriginFrame(ORIGIN_FRAME_MINIMAP, 0)
endfunction
function GameEditBox takes nothing returns framehandle
    return BlzCreateFrameByType("EDITBOX", "LtdBox", BlzGetOriginFrame(ORIGIN_FRAME_GAME_UI, 0), "EscMenuEditBoxTemplate", 0)
endfunction
`;

const realInfo = console.info;
console.info = () => {};
const interp = buildInterpreter([common, COMPAT_PRELUDE, blizzard, SRC], { hooks, blzIndexBase: 0 });
console.info = realInfo;
const call = (fn) => interp.callFunction(fn, []);
const callArgs = (fn, args) => interp.callFunction(fn, args);
const g = (n) => interp.rt.globals.get(n);

console.log('--- the model ---');
check("the map's .toc loads", call('Setup').b, true);
check('a .toc that is not there answers false', call('NoToc').b, false);
check("a stamped template's named child is a frame of its own, parented as the file nests it", call('TitleIsChild').b, true);
check('SetAllPoints covers a frame and does NOT reparent it', call('HoverKeepsParent').b, true);
const model = frameModel(interp.rt);
check('…and the title carries its text', model.frames.get(g('title').h).text, 'Wind Walk Lvl 1');
check('a text change is a TEXT change: named, and patched rather than rebuilt', model.textChanged.has(g('title').h), true);

console.log('\n--- frame events ---');
call('Wire');
interp.fireFrameEvent(g('button').h, 1, 2);
check('a click fires the trigger registered on that frame', g('clicks').n, 1);
check('…with GetTriggerPlayer the player who clicked', g('clicker').n, 2);
check('…and BlzGetTriggerFrame the frame', g('sameFrame').b, true);
interp.fireFrameEvent(g('button').h, 2, 2);
check('a mouse-enter is not a click', g('clicks').n, 1);
interp.fireFrameEvent(g('panel').h, 1, 2);
check('a click on another frame fires nothing', g('clicks').n, 1);

console.log('\n--- the tree the drawing mounts ---');
const tree = buildScriptFrameTree(model, model.lib);
const find = (n, name) => (n.name === name ? n : n.children.map((c) => find(c, name)).find(Boolean));
const prop = (n, key) => n?.props.filter((p) => p.key === key).map((p) => p.args.map((a) => (a.n ?? a.s)));
const panelName = tree.names.get(g('panel').h);
const panelNode = find(tree.root, panelName);
check('a frame hung on ConsoleUIBackdrop is a top-level frame of the tree', tree.root.children.some((c) => c.name === panelName), true);
check('an absolute point is measured in the centred 4:3 box', prop(panelNode, 'SetPoint'), [['TOPLEFT', SCRIPT_UI_43, 'BOTTOMLEFT', Math.fround(0.601), Math.fround(0.512)]]); // the script's reals are singles (#438)
check('a script texture is a stretched picture, slashes turned round', [prop(panelNode, 'BackdropBackground'), prop(panelNode, 'BackdropBlendAll')], [[['Textures\\Black32']], [[]]]);
const tipName = tree.names.get(g('tip').h);
const tipNode = find(tree.root, tipName);
check('the stamped box sits under the frame it was created on', find(find(tree.root, tree.names.get(g('icon').h)), tipName) !== undefined, true);
check('its anchor is the script\'s, its offsets scaled', prop(tipNode, 'SetPoint'), [['RIGHT', tree.names.get(g('icon').h), 'LEFT', Math.fround(-0.002) * Math.fround(0.85), 0]]); // the script's offset and scale are singles (#438)
const titleNode = find(tipNode, tree.names.get(g('title').h));
check("the template's inner anchors follow the per-instance rename, offsets scaled",
  prop(titleNode, 'SetPoint')[0], ['TOPLEFT', tipName, 'TOPLEFT', 0.005 * Math.fround(0.85), -0.005 * Math.fround(0.85)]); // the FDF's own offsets, the script's scale
check('…and its font too', prop(titleNode, 'FrameFont')[0][1], 0.014 * Math.fround(0.85));
check("the title's text is handed over as a literal override", tree.texts[titleNode.name], 'Wind Walk Lvl 1');
check('the tooltip is known as a tooltip of the hover frame', tree.tooltips, [{ owner: tree.names.get(g('hover').h), tip: tipName, grow: 'middle' }]);
check('the hover frame and the button are listened on; the button takes clicks',
  tree.listen.map((l) => [l.name, l.button, l.events]).sort(),
  [[tree.names.get(g('button').h), true, [1]], [tree.names.get(g('hover').h), false, []]].sort());
const hoverNode = find(tree.root, tree.names.get(g('hover').h));
check('SetAllPoints is two opposite corners on the frame it covers', prop(hoverNode, 'SetPoint'),
  [['TOPLEFT', tree.names.get(g('icon').h), 'TOPLEFT', 0, 0], ['BOTTOMRIGHT', tree.names.get(g('icon').h), 'BOTTOMRIGHT', 0, 0]]);

console.log('\n--- the 4:3 box, and the game frames a map hides ---');
call('Loose');
const tree2 = buildScriptFrameTree(model, model.lib);
const box = tree2.root.children.find((c) => c.name === SCRIPT_UI_43);
check('the clipped box is the 4:3 one', tree2.clipped, SCRIPT_UI_43);
check('a BACKDROP on the plain game UI is drawn INSIDE it (held to 4:3)', box.children.some((c) => c.type === 'BACKDROP'), true);
check('a SIMPLEFRAME is free of it', tree2.root.children.some((c) => c.type === 'SIMPLEFRAME'), true);
check('…and so is a frame on ConsoleUIBackdrop', tree2.root.children.some((c) => c.name === tree2.names.get(g('panel').h)), true);
// Kobold Kingdom's title screen: a 16:9 picture centred on the WORLD frame, on a panel of the game
// UI, with the buttons beside it on the same panel.
call('OnTheWorld');
{
  const t = buildScriptFrameTree(model, model.lib);
  const at = t.root.children.findIndex((c) => c.name === t.names.get(g('splash').h));
  const boxAt = t.root.children.findIndex((c) => c.name === SCRIPT_UI_43);
  check('a frame pinned to the world frame is out of the 4:3 box, and under it', at >= 0 && at < boxAt, true);
  check('…anchored to the whole screen', prop(t.root.children[at], 'SetPoint'), [['CENTER', t.root.name, 'CENTER', 0, 0]]);
  check('…while its sibling stays in the box', find(t.root.children[boxAt], t.names.get(g('choice').h)) !== undefined, true);
}
// A hidden frame keeps its place, and what is pinned to it stands there.
{
  const grey = call('LitButton').h;
  const t = buildScriptFrameTree(model, model.lib);
  const lit = find(t.root, t.names.get(g('litButton').h));
  const ghost = find(t.root, `__hidden${grey}`);
  check('the hidden half is not drawn', t.names.has(grey), false);
  check('…but is in the tree as an empty box of its own size and place',
    JSON.parse(JSON.stringify([ghost?.type, prop(ghost, 'Width'), prop(ghost, 'Height'), prop(ghost, 'SetPoint')],
      (_, v) => (typeof v === 'number' ? +v.toFixed(6) : v))), // a JASS real is 32-bit
    ['FRAME', [[0.05]], [[0.04]], [['BOTTOMLEFT', SCRIPT_UI_43, 'BOTTOMLEFT', 0.3, 0.2]]]);
  check('…with the lit half laid over it, corner to corner',
    prop(lit, 'SetPoint').map((p) => [p[0], p[1], p[2]]),
    [['TOPLEFT', ghost?.name, 'TOPLEFT'], ['BOTTOMRIGHT', ghost?.name, 'BOTTOMRIGHT']]);
  // …and once it is shown again the anchors are on the frame itself.
  callArgs('ReapplySame', [{ k: 'handle', h: grey }]);
  const back = buildScriptFrameTree(model, model.lib);
  check('shown again, there is no stand-in', find(back.root, `__hidden${grey}`), undefined);
}
call('Hides');
check('BlzHideOriginFrames and ConsoleUIBackdrop reach the screen', JSON.stringify(hides), JSON.stringify([['origin', true], ['backdrop', false], ['origin', false]]));

console.log('\n--- the stock console, re-arranged by a script (compat/stockFrames.ts) ---');
const { stockLayout, stockRect } = require(join(BUILD, 'compat', 'stockFrames.js'));
check('untouched, nothing is active', stockLayout(model).active, false);
call('HideAll');
check('BlzHideOriginFrames takes the console art, the leaderboard stays',
  ['consoleTop', 'consoleBottom', 'leaderboard'].map((w) => stockLayout(model).of(w).shown), [false, false, true]);
call('ShowTop');
check('…and a half the script shows again is back', ['consoleTop', 'consoleBottom'].map((w) => stockLayout(model).of(w).shown), [true, false]);
call('Stock');
const L = stockLayout(model);
check('the layout is active and origin frames are hidden', [L.active, L.originHidden], [true, true]);
check('a piece the script showed again is back', L.of('minimap').shown, true);
const mm = stockRect(L.of('minimap'), 0.139, 0.139);
check('…where its two absolute corners put it', [mm.x, mm.y, mm.w, mm.h].map((v) => +v.toFixed(4)), [0.065, -0.011, 0.14, 0.14]);
check('a piece nobody showed stays hidden', L.of('portrait').shown, false);
check('the command bar came back with its parent; a button is its own cell x the scale',
  [L.of('command1').shown, L.of('command1').moved, +L.of('command1').left.toFixed(4), L.of('command1').top, +L.of('command1').scale.toFixed(2)],
  [true, true, 0.2305, Math.fround(0.047), 0.77]);
check('…and an unmoved one is shown but not moved', [L.of('command5').shown, L.of('command5').moved], [true, false]);
check('the console art goes with the origin frames', [L.of('consoleTop').shown, L.of('consoleBottom').shown], [false, false]);
check('alpha 0 is carried', L.of('xpBar').alpha, 0);
check("a stock readout reads the console's live text", g('stockHp').s, '657 / 657');
check("ConsoleUIBackdrop is the bottom console's 0.8, the player's HUD scale and not the window's shape", +g('stockW').n.toFixed(4), 0.8);
check("a setter inside another seat's GetLocalPlayer block does not reach this screen",
  [L.of('item0').shown, L.of('item1').shown], [true, false]);

console.log('\n--- a map that draws its own minimap and its own resource bar (Risk Europe) ---');
{
  const { resourceReadouts } = require(join(BUILD, 'compat', 'stockFrames.js'));
  const bars = () => {
    const r = resourceReadouts(model) ?? {};
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, [v.text ?? null, v.shown, v.hover, v.at ? +(v.at.right ?? v.at.left ?? v.at.cx).toFixed(3) : null]]));
  };
  check('a resource bar nobody touched is the engine\'s', resourceReadouts(model), null);
  call('Clock');
  check('the script\'s words, the moved line and the hints it took off', bars(),
    { lumber: ['', true, false, null], supply: ['3', true, true, null], upkeep: ['|cffffffff41|r', true, true, 0.655] });
  resourceReadouts(model).supply.engineWrote('5/10');
  check('a number the engine writes again is the engine\'s until the script\'s next', bars().supply, [null, true, true, null]);

  const shapes = model.revision;
  call('Marks');
  check('two bare pictures on the minimap are marks', model.marks.size, 2);
  const treeM = buildScriptFrameTree(model, model.lib);
  check('…which are not frames of the tree', [...model.marks].some((f) => treeM.names.has(f.handleId)), false);
  const panels = model.revision, marks = model.markRevision;
  check('(making them is a change of shape)', panels > shapes, true);
  call('MoveMark');
  check('moving one repaints the marks and leaves the panels alone', [model.revision - panels, model.markRevision > marks], [0, true]);
  call('MarkTip');
  check('one that gets a tooltip is an ordinary frame from then on', [model.marks.size, model.revision > panels], [1, true]);
  call('MarkGone');
  check('a destroyed mark is gone', model.marks.size, 0);
  call('MarksGone');

  const { questItemsBox } = require(join(BUILD, 'compat', 'stockFrames.js'));
  check('the quest log\'s requirement box is the file\'s own', questItemsBox(model), null);
  call('QuestRoom');
  const room = questItemsBox(model);
  check('…until a script shrinks it', [room.width, room.height].map((v) => +v.toFixed(4)), [0.01, 0.01]);

  // Anchored to the game's UI, a frame is anchored to the 4:3 box.
  call('OnScreen');
  const treeS = buildScriptFrameTree(model, model.lib);
  const onScreen = find(treeS.root, treeS.names.get(g('onScreen').h));
  check('a SetPoint on ORIGIN_FRAME_GAME_UI is a SetPoint on the box', prop(onScreen, 'SetPoint').map((p) => p[1]), [SCRIPT_UI_43]);
}

console.log("\n--- the game's own templates (FrameDef.toc) ---");
const gameButton = model.frames.get(call('GameButton').h);
check('a template only the GAME loads is stamped with no .toc of the map\'s', gameButton.type, 'GLUETEXTBUTTON');
check('…with the children its INHERITS WITHCHILDREN brings', [...model.frames.values()].some((f) => f.instance === gameButton.handleId && f.handleId !== gameButton.handleId), true);
call('GameEditBox');
check('the renderer is handed the install files behind them, INHERITS included',
  [...model.gameFiles].map((f) => f.split('\\').pop()).sort(), ['EscMenuTemplates.fdf', 'ScriptDialog.fdf']);
check("…and the map's own templates still win their names", model.lib.template('BoxedText') !== undefined, true);
// A text button's text is its LABEL's (`ButtonText`): Direct Strike's "Menu" button drew empty
// while the text was keyed on the button itself.
{
  const t3 = buildScriptFrameTree(model, model.lib);
  const label = t3.textNames.get(gameButton.handleId);
  check('a text button\'s text goes to its ButtonText child', label && /^ScriptDialogButtonText/.test(label) ? t3.texts[label] : label, 'Menu');
}
// A setter that changes nothing is not a rebuild: Direct Strike re-applies its frames' state
// ~450 times a second, and every bump remounted the whole panel.
{
  const fh = call('GameButton');
  callArgs('ReapplySame', [fh]);
  const rev = model.revision;
  callArgs('ReapplySame', [fh]);
  callArgs('ReapplySame', [fh]);
  check('re-applying the same frame state does not bump the revision', model.revision, rev);
}
// A template's point on a frame that does not exist here is never set: Direct Strike's camera
// slider inherits QuestMainListScrollBar, whose TOPRIGHT names "QuestMainContainer".
{
  const h = call('QuestSlider').h;
  const t = buildScriptFrameTree(model, model.lib);
  const find = (n, name) => n.name === name ? n : n.children.map((c) => find(c, name)).find(Boolean);
  const node = find(t.root, t.names.get(h));
  check('a point on a frame that is not in the tree is dropped',
    node.props.filter((p) => p.key === 'SetPoint').map((p) => p.args[1]?.s), ['__ScriptUI43']);
}
// A TEXT answers the size of its WORDS: Castle Fight stacks its rows by BlzFrameGetHeight and
// centres its labels by BlzFrameGetWidth, and answered 0 they all sat on one another. A height
// set to 0 is still "fit the words", and is drawn so rather than clipped to nothing.
{
  call('TextSizes');
  const r = (n) => +g(n).n.toFixed(4);
  check('an unsized TEXT measures its words', [r('rowW'), r('rowH')], [0.05, 0.01]);
  check('...and wraps to a width it was given, a height of 0 staying automatic', [r('rowW2'), r('rowH2')], [0.04, 0.024]);
  const t = buildScriptFrameTree(model, model.lib);
  const node = find(t.root, t.names.get(g('row').h));
  check('a TEXT height of 0 is no Height at all in the tree', [prop(node, 'Width').length, prop(node, 'Height').length], [1, 0]);
}
// Frames hung on the game's own multiboard: pinned to where it is drawn, and gone while it is.
{
  const h = call('Board').h;
  check('the multiboard pieces a script holds are listed', model.boardPieces.map((f) => f.name), ['MultiboardListContainer', 'MultiboardTitleBackdrop', 'MultiboardBackdrop']);
  const up = buildScriptFrameTree(model, model.lib, () => ({ left: 0.6, right: 0.87, top: 0.52, bottom: 0.43 }));
  const node = find(up.root, up.names.get(h));
  const rel = prop(node, 'SetPoint')[0][1];
  check('a point on MultiboardBackdrop is kept, on a box where the board stands',
    [prop(node, 'SetPoint')[0].slice(0, 1), prop(find(up.root, rel), 'SetPoint')[0].slice(3)], [['TOPRIGHT'], [0.6, 0.52]]);
  check('...and the frame is free of the 4:3 box, as the board is', up.root.children.some((c) => c.name === node.name), true);
  check('with no board up it is not drawn', buildScriptFrameTree(model, model.lib, () => null).names.has(h), false);
}
// A frame by type that nobody sized or placed has no area: Mini Dota's "this one is picked" button
// sits above the whole hero picker until a hero is picked, and filling its parent it took every click.
{
  const h = call('Indicator').h;
  const t = buildScriptFrameTree(model, model.lib);
  const node = find(t.root, t.names.get(h));
  check('a frame with neither size nor points has no area', [prop(node, 'Width')[0], prop(node, 'Height')[0]], [[0], [0]]);
  check('a sprite is listed with its model', t.sprites.map((s) => s.model), ['war3mapImported\\Glow.mdx']);
}
// A tooltip whose owner is hidden is never up — Direct Strike's eight option tips, drawn at once.
{
  const tip = call('HiddenOwnerTip').h;
  check('a tooltip whose owner is hidden is not drawn', buildScriptFrameTree(model, model.lib).names.has(tip), false);
}
// BlzFrameIsVisible is "is it on the screen", so a hidden panel hides what it holds.
{
  const on = { k: 'bool', b: true };
  const off = { k: 'bool', b: false };
  call('ShopPane');
  check('a pane in a hidden panel is not visible, though nobody hid the pane', call('PaneSeen').b, false);
  callArgs('ShowPanel', [on]);
  check('…it is the moment the panel is shown', call('PaneSeen').b, true);
  callArgs('ShowPane', [off]);
  check('…and its own flag still counts', call('PaneSeen').b, false);
  callArgs('ShowPane', [on]);
  callArgs('ShowPanel', [off]);
  check('…and the panel closed takes it along again', call('PaneSeen').b, false);
  check("a TOOLTIP above it is the engine's to show and hides nothing here", call('InTip').b, true);
}
// The console's own buttons, for a frame laid over one (ui/hud.ts measures where each is).
{
  call('Loot');
  const asked = [];
  const t = buildScriptFrameTree(model, model.lib, (name) => {
    asked.push(name);
    return { left: 0.7, right: 0.73, top: 0.12, bottom: 0.09 };
  });
  const icon = t.names.get(g('lootIcon').h);
  const anchor = prop(find(t.root, icon), 'SetAllPoints').length ? null : prop(find(t.root, icon), 'SetPoint')[0][1];
  check('only the button in use is measured', asked.filter((n) => n.startsWith('CommandButton_')), ['CommandButton_3']);
  check('...and listed, so a moved console rebuilds the tree', t.stock.includes('CommandButton_3'), true);
  check('...the icon stands on it', anchor !== null && prop(find(t.root, anchor), 'SetPoint')[0].slice(3), [0.7, 0.12]);
  check('...and is drawn over the console', t.overConsole, [icon]);
  const box = find(t.root, t.names.get(g('lootBox').h));
  check('a tooltip is drawn whatever the script last said of it, and so is the box in a SIMPLE one', !!box, true);
  const layer = find(t.root, prop(box, 'SetPoint')[0][1]);
  check("a bare SIMPLEFRAME on the game's UI is a layer the size of it", [prop(layer, 'Width')[0], prop(layer, 'Height')[0]], [[0.8], [0.6]]);
}

console.log('\n--- a bar\'s fill, and a minimap brought back by its name (Kobold Kingdom) ---');
{
  const { barFill } = require(join(BUILD, 'compat', 'frames.js'));
  const real = (n) => ({ k: 'real', n });
  call('Wax');
  const bar = model.frames.get(g('wax').h);
  const tree = () => buildScriptFrameTree(model, model.lib);
  const t = tree();
  const node = find(t.root, t.names.get(bar.handleId));
  const { fill } = t.bars.get(bar.handleId);
  check('the fill is over the BACKGROUND layer and under the rest', node.children.map((c) => (c.name === fill ? 'fill' : c.name.replace(/__.*/, ''))), ['BACKGROUND', 'fill', 'ARTWORK']);
  check('…and is the file\'s BarTexture', prop(find(t.root, fill), 'File'), [['fill.blp']]);
  check('a bar nobody has set is empty', barFill(bar), 0);
  const shapes = model.revision;
  model.valueChanged.clear();
  callArgs('Burn', [real(79)]);
  check('79 of the default 0 to 100', barFill(bar), 0.79);
  check('a value is patched in place, never a rebuild', [model.revision === shapes, [...model.valueChanged]], [true, [bar.handleId]]);
  const told = model.valueRevision;
  callArgs('Burn', [real(79)]);
  check('…and the same value again is nothing at all', model.valueRevision, told);
  callArgs('Burn', [real(400)]);
  check('past its end it is full', barFill(bar), 1);
  call('WaxRange');
  callArgs('Burn', [real(100)]);
  check('the script\'s own ends', barFill(bar), 0.25);
  call('WaxSkin');
  check('BlzFrameSetTexture changes the fill', prop(find(tree().root, fill), 'File'), [['other.blp']]);
}
{
  check('MiniMapFrame is the origin minimap', call('OneMinimap').b, true);
  call('NamedMinimap');
  check('the minimap is back, on a panel of the map\'s', stockLayout(model).of('minimap').shown, true);
  callArgs('ShowSkillBar', [{ k: 'bool', b: false }]);
  check('…and goes with that panel', stockLayout(model).of('minimap').shown, false);
  callArgs('ShowSkillBar', [{ k: 'bool', b: true }]);
  check('…and comes with it', stockLayout(model).of('minimap').shown, true);
  const t = buildScriptFrameTree(model, model.lib, (name) => (name === 'MiniMapFrame' ? { left: 0.01, right: 0.15, top: 0.146, bottom: 0.007 } : null));
  const [over, under] = [g('rim'), g('behind')].map((h) => t.names.get(h.h));
  const anchor = prop(find(t.root, over), 'SetPoint')[0][1];
  check('a frame pinned to it stands on it', prop(find(t.root, anchor), 'SetPoint')[0].slice(3), [0.01, 0.146]);
  check('the picture above it is drawn over the console, the one below it is not', [t.overConsole.includes(over), t.overConsole.includes(under)], [true, false]);
}

console.log(failures ? `\n${failures} failure(s).` : '\nAll frame checks passed.');
process.exit(failures ? 1 : 0);
