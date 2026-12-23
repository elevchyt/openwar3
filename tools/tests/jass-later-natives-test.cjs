// The natives a 1.31 / Reforged / 3.0 map calls (src/jass/natives/later.ts), declared by our own
// prelude (src/compat/preludeLater.ts) and called here the way such a map calls them, against
// stub hooks that record what arrived.
//
// Three promises are pinned, one per kind the module states:
//   BEHAVIOUR — the native reaches the engine with the right arguments, or computes its answer;
//   STORED    — a setter's value comes back out of its getter;
//   ABSENT    — a system this engine does not have answers as an engine without it would.
// …and one about the prelude itself: every declaration in it has an implementation, so a later
// map never logs "not implemented" for a native we chose to declare.
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-later-natives-test.cjs
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'jass', 'headless.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { COMPAT_PRELUDE } = require(join(BUILD, 'compat', 'prelude.js'));
const { LATER_PRELUDE } = require(join(BUILD, 'compat', 'preludeLater.js'));
const { rawcodeToInt } = require(join(BUILD, 'jass', 'lexer.js'));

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

const calls = [];
const log = (...a) => void calls.push(a);
const take = () => calls.splice(0);
const life = new Map([[1, 100]]);
const maxLife = new Map();
const cooldowns = new Map();
const itemCharges = new Map();
let nextUnit = 1;
const hooks = {
  createUnit: () => nextUnit++,
  getUnitState: (id, which) => (which === 0 ? life.get(id) ?? 0 : maxLife.get(id) ?? 400),
  setUnitState: (id, which, v) => void (which === 0 && life.set(id, v)),
  pauseUnit: (id, flag) => log('pause', id, flag),
  pauseUnitEx: (id, flag) => log('pauseEx', id, flag),
  getUnitAbilityLevel: () => 1,
  unitAbilityRankData: () => ({ cost: 75, cooldown: 20 }),
  unitAbilityCooldownLeft: (id, a) => cooldowns.get(a) ?? 0,
  startUnitAbilityCooldown: (id, a, s) => void cooldowns.set(a, s),
  endUnitAbilityCooldown: (id, a) => void cooldowns.delete(a),
  queueUnitOrder: (id, oid, order, kind, x, y, t) => (log('queue', id, order, kind, x, y, t), true),
  unitOrderCount: () => 3,
  clearUnitOrders: (id, onlyQueued) => log('clear', id, onlyQueued),
  unitAnimationDuration: (id, anim) => (anim === 'attack' ? 1.25 : anim === 2 ? 0.5 : 0),
  interruptAttack: (id) => log('interrupt', id),
  clientSize: () => ({ width: 1600, height: 900 }),
  clientActive: () => true,
  doodadCount: () => 2,
  doodadInfo: (i) => (i === 1 ? { x: 10, y: 20, z: 30, scale: 1.5, yaw: 0.5, id: 'D00A', variation: 0 } : undefined),
  setSingleDoodadAnimation: (i, anim, random) => log('doodadAnim', i, anim, random),
  findDestructable: () => 0,
  enableSelection: (kind, state, ui) => log('select', kind, state, ui),
  displayChatMessage: (p, recipient, text) => log('chat', p, recipient, text),
  isTerrainPathable: (x) => x > 0, // TRUE = NOT pathable, the classic native's polarity
  playerTypedUnitCount: (p, name) => (name === 'townhall' ? 2 : 0),
  createItem: (typeId) => (log('item', typeId), 9),
  itemInfo: (id) => ({ id, typeId: 'rat6', charges: itemCharges.get(id) ?? 0, x: 0, y: 0 }),
  setItemCharges: (id, n) => void itemCharges.set(id, n),
  // BlzItemAddAbility reaches the item's OWN list (SimWorld.editItemAbility), by sim id and rawcode.
  editItemAbility: (id, abil, add) => add && id === 9 && abil === 'AIat',
  unitInventorySize: () => 6,
  addSpecialEffect: () => 7,
  enumUnits: () => [{ id: 1, typeId: 'hfoo', owner: 0, x: 0, y: 0, facing: 0 }],
  destroyEffect: (id) => log('destroyEffect', id),
  removeEffect: (id) => log('removeEffect', id),
};

const SRC = `
globals
    unit u = null
    integer keys = 0
    integer lastMeta = -1
    boolean lastDown = false
    oskeytype lastKey = null
    string synced = ""
    string payload = ""
endglobals
function Make takes nothing returns nothing
    set u = CreateUnit(Player(0), 'hfoo', 0.0, 0.0, 0.0)
endfunction
// a = {u}, b = {}: "Fast" works on the SECOND group and answers how many it moved.
function GroupsFast takes nothing returns string
    local group a = CreateGroup()
    local group b = CreateGroup()
    local string s
    call GroupAddUnit(a, u)
    set s = I2S(BlzGroupAddGroupFast(a, b)) + "," + I2S(BlzGroupGetSize(b)) + "," + I2S(BlzGroupAddGroupFast(a, b))
    call GroupClear(a)
    set s = s + "|" + I2S(BlzGroupRemoveGroupFast(a, b)) + "," + I2S(BlzGroupGetSize(b))
    return s + "|" + I2S(BlzGroupRemoveGroupFast(b, b)) + "," + I2S(BlzGroupGetSize(b))
endfunction
function Bits takes nothing returns string
    return I2S(BlzBitOr(12, 3)) + "," + I2S(BlzBitAnd(12, 10)) + "," + I2S(BlzBitXor(12, 10)) + "," + I2S(MathRound(2.5)) + "," + I2S(MathRound(-1.4))
endfunction
function Color takes nothing returns integer
    return BlzConvertColor(255, 1, 2, 3)
endfunction
function Alive takes nothing returns boolean
    return BlzUnitIsAlive(u) and not BlzUnitIsAlive(null)
endfunction
function Heal takes nothing returns real
    return BlzUnitHeal(u, u, 500.0, false, false)
endfunction
function AliveAi takes nothing returns boolean
    return UnitAlive(u) and not UnitAlive(null)
endfunction
function HealBJ takes nothing returns real
    return UnitHealBJ(u, 50.0)
endfunction
function PauseTwice takes nothing returns nothing
    call BlzPauseUnitEx(u, true)
    call BlzPauseUnitEx(u, true)
    call BlzPauseUnitEx(u, false)
    call BlzPauseUnitEx(u, false)
endfunction
function Cooldown takes nothing returns string
    local string s = ""
    call BlzSetUnitAbilityCooldownRemaining(u, 'AHhb', 5.0)
    set s = R2S(BlzGetUnitAbilityCooldownPercent(u, 'AHhb'))
    call BlzAdjustUnitAbilityCooldownPercent(u, 'AHhb', 25.0)
    set s = s + "|" + R2S(BlzGetUnitAbilityCooldownRemaining(u, 'AHhb'))
    call BlzSetUnitAbilityCooldownPercent(u, 'AHhb', 0.0)
    return s + "|" + R2S(BlzGetUnitAbilityCooldownRemaining(u, 'AHhb'))
endfunction
function Orders takes nothing returns integer
    call BlzQueuePointOrderById(u, 851986, 100.0, 200.0)
    call BlzQueueImmediateOrderById(u, 851993)
    call BlzUnitClearOrders(u, true)
    call BlzUnitForceStopOrder(u, true)
    call BlzResetUnitAttack(u, 0)
    return BlzGetUnitOrderCount(u)
endfunction
function Anim takes nothing returns real
    return BlzGetUnitAnimationDuration(u, "attack") + BlzGetUnitAnimationDurationByIndex(u, 2)
endfunction
function OnKey takes nothing returns nothing
    set keys = keys + 1
    set lastKey = BlzGetTriggerPlayerKey()
    set lastMeta = BlzGetTriggerPlayerMetaKey()
    set lastDown = BlzGetTriggerPlayerIsKeyDown()
endfunction
function WatchKeys takes nothing returns nothing
    local trigger t = CreateTrigger()
    call BlzTriggerRegisterPlayerKeyEvent(t, Player(0), OSKEY_A, METAKEY_NONE, true)
    call BlzTriggerRegisterPlayerKeyEvent(t, Player(0), OSKEY_F2, METAKEY_SHIFT + METAKEY_CTRL, false)
    call TriggerAddAction(t, function OnKey)
endfunction
function KeyState takes nothing returns string
    local string s = I2S(keys) + "," + I2S(lastMeta)
    if lastDown then
        set s = s + ",down"
    endif
    if lastKey == OSKEY_A then
        set s = s + ",A"
    endif
    if lastKey == OSKEY_F2 then
        set s = s + ",F2"
    endif
    return s
endfunction
function OnSync takes nothing returns nothing
    set synced = synced + BlzGetTriggerSyncPrefix() + "=" + BlzGetTriggerSyncData() + ";"
endfunction
function Sync takes nothing returns string
    local trigger t = CreateTrigger()
    call BlzTriggerRegisterPlayerSyncEvent(t, Player(0), "cam", false)
    call TriggerAddAction(t, function OnSync)
    call BlzSendSyncData("cam", "1200")
    call BlzSendSyncData("other", "x")
    return synced
endfunction
function SendPayload takes nothing returns nothing
    call BlzSendSyncData("cam", payload)
endfunction
function Synced takes nothing returns string
    return synced
endfunction
function Window takes nothing returns string
    return I2S(BlzGetLocalClientWidth()) + "x" + I2S(BlzGetLocalClientHeight()) + " " + R2S(BlzPixelToFrameX(800)) + " " + R2S(BlzPixelToFrameY(450)) + " " + I2S(BlzFrameToPixelX(0.0)) + " " + I2S(BlzFrameToPixelY(0.6))
endfunction
function Pathable takes nothing returns boolean
    return BlzIsTerrainPathableEx(-5.0, 0.0, PATHING_TYPE_WALKABILITY) and not BlzIsTerrainPathableEx(5.0, 0.0, PATHING_TYPE_WALKABILITY)
endfunction
function Doodads takes nothing returns string
    call BlzSetSingleDoodadAnimation(1, "death", false)
    return I2S(BlzGetNumDoodads()) + " " + R2S(BlzGetDoodadX(1)) + " " + R2S(BlzGetDoodadScaleY(1)) + " " + I2S(BlzGetDoodadId(1) - 'D00A') + " " + R2S(BlzGetDoodadX(7))
endfunction
function Dest takes nothing returns boolean
    local destructable a = BlzCreateDestructableZWithSkinPitchRollColor('LTlt', 1.0, 2.0, 3.0, 90.0, 0.1, 0.2, 1.5, 4, 'LTlt', PLAYER_COLOR_RED)
    local destructable b = BlzCreateDeadDestructableWithColor('LTlt', 1.0, 2.0, 90.0, 1.5, 4, PLAYER_COLOR_RED)
    return a != null and b != null and GetDestructableTypeId(a) == 'LTlt'
endfunction
function Misc takes nothing returns string
    call BlzEnableSelections(false, false)
    call BlzDisplayChatMessage(Player(2), 1, "hello")
    return I2S(BlzGetPlayerTownHallCount(Player(0))) + "," + I2S(BlzGetUnitSkin(u) - 'hfoo') + "," + I2S(GetItemTypeId(BlzCreateItemWithSkin('rat6', 0.0, 0.0, 'rat6')) - 'rat6')
endfunction
function Stored takes nothing returns string
    local string s = ""
    local camerasetup cs = CreateCameraSetup()
    call BlzSetHUDScale(120)
    call BlzCameraSetupSetLabel(cs, "intro")
    call SetPlayerHandicapDamage(Player(1), 0.5)
    call DisallowHeroGlowOnUnit(u)
    call BlzEnableTargetIndicator(false)
    if BlzGetHUDScale() == 120.0 and BlzCameraSetupGetLabel(cs) == "intro" then
        set s = s + "hud+label"
    endif
    if GetPlayerHandicapDamage(Player(1)) == 0.5 and GetPlayerHandicapReviveTime(Player(1)) == 1.0 then
        set s = s + ",handicap"
    endif
    if not HeroGlowIsAllowedOnUnit(u) and not BlzIsTargetIndicatorEnabled() and not BlzIsSelectionEnabled() then
        set s = s + ",flags"
    endif
    return s
endfunction
function Handles takes nothing returns boolean
    local minimapicon m = CreateMinimapIcon(0.0, 0.0, 255, 255, 255, "x.mdl", FOG_OF_WAR_VISIBLE)
    local commandbuttoneffect e = CreateCommandButtonEffect('AHhb', "holybolt")
    call SetMinimapIconVisible(m, false)
    call DestroyMinimapIcon(m)
    call DestroyCommandButtonEffect(e)
    return m != null and e != null
endfunction
function MapIcons takes nothing returns nothing
    local minimapicon m
    call CreateMinimapIcon(10.0, 20.0, 255, 128, 0, "seen.mdl", FOG_OF_WAR_VISIBLE)
    call CreateMinimapIcon(10.0, 20.0, 255, 255, 255, "always.mdl", FOG_OF_WAR_MASKED)
    set m = CreateMinimapIconOnUnit(u, 1, 2, 3, "rider.mdl", FOG_OF_WAR_FOGGED)
    call SetMinimapIconOrphanDestroy(m, true)
    set m = CreateMinimapIcon(0.0, 0.0, 1, 2, 3, "hidden.mdl", FOG_OF_WAR_MASKED)
    call SetMinimapIconVisible(m, false)
endfunction
function Effects takes nothing returns nothing
    local effect e = AddSpecialEffect("x.mdl", 0.0, 0.0)
    call BlzRemoveEffect(e)
    call BlzRemoveEffect(null)
    call DestroyEffect(AddSpecialEffect("x.mdl", 0.0, 0.0))
endfunction
function Absent takes nothing returns string
    local string s = ""
    local item it = CreateItem('rat6', 0.0, 0.0)
    if not IsItemEquipped(it) and not BlzIsItemInBag(it) and not UnitEquipItem(u, it) and UnitItemInBagSlot(u, 0) == null then
        set s = s + "none equipped"
    endif
    if UnitHasLoadoutSlotEmpty(u, EQUIPMENT_LOADOUT_SLOT_HEAD) and UnitExtendedInventorySize(u) == 6 and GetItemEquipmentType(it) == EQUIPMENT_TYPE_NONE then
        set s = s + ",empty loadout"
    endif
    if not BlzTriggerIsRunning(CreateTrigger()) and not BlzIsKeyPressed(OSKEY_A) and not BlzSetItemIntegerField(it, null, 1) and not BlzPreloadModelCinematicGame("Cinematic.mdx") then
        set s = s + ",no answer"
    endif
    call BlzSetHDWaterColor(1, 2, 3)
    call BlzSetTerrainFogStyle(FOG_STYLE_EXP2)
    call BlzShowUnitTeamGlow(u, false)
    return s
endfunction
function ItemFields takes nothing returns string
    local item it = CreateItem('rat6', 0.0, 0.0)
    local string s = ""
    if BlzSetItemIntegerField(it, ITEM_IF_NUMBER_OF_CHARGES, 3) and BlzSetItemBooleanField(it, ITEM_BF_CAN_BE_DROPPED, false) then
        set s = "set"
    endif
    if not BlzSetItemIntegerField(it, ITEM_IF_TINTING_COLOR_RED, 3) and not BlzSetItemStringField(it, ITEM_SF_MODEL_USED, "x.mdl") then
        set s = s + ",refused"
    endif
    return s + "," + I2S(BlzGetItemIntegerField(it, ITEM_IF_NUMBER_OF_CHARGES)) + "=" + I2S(GetItemCharges(it)) + "," + I2S(BlzGetItemIntegerField(it, ITEM_IF_PRIORITY))
endfunction
function yn takes boolean b returns string
    if b then
        return "y"
    endif
    return "n"
endfunction
function BjUnits takes nothing returns string
    return yn(UnitIsAliveBJ(u)) + yn(UnitIsDeadBJ(u)) + yn(UnitIsDeadBJ(null))
endfunction
function BjFlags takes nothing returns string
    local string s
    call SetWantDestroyGroupBJ()
    set s = yn(GetWantDestroyGroupBJ())
    call ClearWantDestroyGroupBJ()
    set s = s + yn(GetWantDestroyGroupBJ())
    call BlzItemAddAbilityBJ(CreateItem('rat6', 0.0, 0.0), 'AIat')
    set s = s + yn(BlzIsLastInstanceObjectFunctionSuccessful())
    call BlzSetAbilityRealLevelArrayFieldBJ(null, null, 0, 0, 1.0)
    set s = s + yn(BlzIsLastInstanceObjectFunctionSuccessful())
    call SetPlayerHandicapDamageBJ(Player(0), 75.0)
    call SetPlayerHandicapReviveTimeBJ(Player(0), 50.0)
    call SetThematicMusicVolumeBJ(50.0)
    return s + "," + R2S(GetPlayerHandicapDamageBJ(Player(0))) + "," + R2S(GetPlayerHandicapReviveTimeBJ(Player(0)))
endfunction
function BjGlow takes nothing returns string
    local string s
    call DisallowHeroGlowOnUnitBJ(u)
    set s = yn(HeroGlowIsAllowedOnUnitBJ(u))
    call AllowHeroGlowOnAllUnitsBJ()
    call BlzAllUnitsEnableAurasBJ(false, true)
    call BlzEnableAuras(u, true)
    return s + yn(HeroGlowIsAllowedOnUnitBJ(u))
endfunction
function PingLook takes integer style, boolean onUnit returns string
    call ow3_CampaignPingLook(style, onUnit)
    return I2S(ow3_campPingRed) + "/" + I2S(ow3_campPingGreen) + "/" + I2S(ow3_campPingBlue) + " " + ow3_campPingPath
endfunction
function BjPings takes nothing returns string
    local string s = PingLook(bj_CAMPPINGSTYLE_PRIMARY, true) + "|" + PingLook(bj_CAMPPINGSTYLE_PRIMARY, false) + "|" + PingLook(bj_CAMPPINGSTYLE_BONUS, false) + "|" + PingLook(bj_CAMPPINGSTYLE_CONTROL_NEUTRAL, true) + "|" + PingLook(bj_CAMPPINGSTYLE_BOSS, true)
    call CampaignMinimapIconUnitBJ(u, bj_CAMPPINGSTYLE_TURNIN)
    set s = s + "|" + yn(GetLastCreatedMinimapIcon() != null)
    call CampaignMinimapIconLocBJ(Location(1.0, 2.0), bj_CAMPPINGSTYLE_BOSS)
    return s + yn(CreateMinimapIconBJ(0.0, 0.0, 1, 2, 3, "x.mdl", FOG_OF_WAR_VISIBLE) == GetLastCreatedMinimapIcon())
endfunction
function BjFx takes nothing returns nothing
    call DestroyEffectAfterTimeBJ(AddSpecialEffect("x.mdl", 0.0, 0.0), 2.0)
endfunction
function BjButtons takes nothing returns string
    local commandbuttoneffect e = CreateBuildCommandButtonEffectBJ('hhou')
    local trigger t = CreateTrigger()
    call TriggerRegisterBuildCommandEventBJ(t, 'hhou')
    call TriggerRegisterTrainCommandEventBJ(t, 'hfoo')
    call TriggerRegisterCommonCommandEventBJ(t, "stop")
    return yn(e != null and e == GetLastCreatedCommandButtonEffectBJ() and CreateTrainCommandButtonEffectBJ('hfoo') == GetLastCreatedCommandButtonEffectBJ())
endfunction
function BjEquipment takes nothing returns string
    local item made = UnitEquipItemByIdSwapped('rat6', u)
    local string s = yn(made != null and made == bj_lastCreatedItem and GetLastEquippedItem() == null)
    set s = s + I2S(GetInventoryBagIndexOfItemTypeBJ(u, 'rat6')) + I2S(GetEquipmentInventoryIndexOfItemTypeBJ(u, 'rat6')) + I2S(UnitExtendedInventoryCount(u)) + I2S(UnitEquipmentCount(u)) + I2S(UnitExtendedInventorySizeBJ(u))
    return s + yn(GetItemEquippedByHeroOfTypeBJ(u, 'rat6') == null and GetItemOfEquipmentTypeFromUnitBagBJ(u, EQUIPMENT_TYPE_NONE) == null and not UnitHasItemOfTypeBaggedBJ(u, 'rat6') and not UnitEquipItemSwapped(made, u))
endfunction
`;

const interp = buildInterpreter([common, COMPAT_PRELUDE, blizzard, SRC], { hooks });
const run = (fn, args = []) => interp.callFunction(fn, args);
run('Make');
take();

console.log('the prelude');
{
  const declared = [...LATER_PRELUDE.matchAll(/^\s*(?:constant\s+)?native\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]);
  const missing = declared.filter((n) => !interp.rt.natives.has(n));
  check(`all ${declared.length} natives it declares are implemented`, missing, []);
  check('…and none of them is one 1.30.4 already declares', declared.filter((n) => new RegExp(`native\\s+${n}\\b`).test(common)), []);
  check('an oskeytype is its virtual-key code, and compares', [interp.rt.enumIndex(interp.rt.globals.get('OSKEY_A')), interp.rt.enumIndex(interp.rt.globals.get('OSKEY_F2'))], [65, 113]);
  check('the Forsaken race is not declared', interp.rt.globals.has('RACE_PREF_FORSAKEN'), false);
  // Against the newest game's own list, where the developer has one unpacked
  // (`tools/patch-extract.mjs --install <Reforged>`): every native it declares is declared by the
  // install's common.j or by our prelude, and answered (issue #446 — BlzPreloadModelCinematicGame
  // was the last, and BlzFrameGetValue was answered but declared nowhere).
  const reforged = join(REPO, '.cdn-cache', 'extract', '3.0.1.24371', 'Scripts', 'common.j');
  if (existsSync(reforged)) {
    const names = (t) => [...t.matchAll(/^\s*(?:constant\s+)?native\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]);
    const ours = new Set([...names(common), ...names(COMPAT_PRELUDE)]);
    const theirs = names(decode(readFileSync(reforged)));
    check(`all ${theirs.length} of Reforged 3.0.1's natives are declared`, theirs.filter((n) => !ours.has(n)), []);
    check('…and answered', theirs.filter((n) => !new RegExp(`native\\s+${n}\\b`).test(common) && !interp.rt.natives.has(n)), []);
    // Its CONSTANTS too, common.j's and Blizzard.j's alike (issue #445): each is declared, and one
    // whose value is a plain number carries Reforged's number. Three groups are left out by
    // design — the Forsaken race and ITEM_TYPE_EQUIPMENT (this file's header), and the TFT
    // campaign offsets, which stay the install's 0–3 (preludeLater.ts says why). The object-field
    // constants are src/compat/blzFields.ts's table and are checked by jass-blz-fields-test.
    const reforgedBj = join(REPO, '.cdn-cache', 'extract', '3.0.1.24371', 'Scripts', 'Blizzard.j');
    // …and every FUNCTION its Blizzard.j defines (issue #442): the install's blizzard.j, or our
    // prelude's own body (src/compat/preludeBj.ts), or a native of ours.
    const bjFns = [...decode(readFileSync(reforgedBj)).matchAll(/^\s*function\s+(\w+)/gm)].map((m) => m[1]);
    check(`all ${bjFns.length} of Reforged 3.0.1's Blizzard.j functions are defined`, bjFns.filter((n) => !interp.rt.functions.has(n) && !interp.rt.natives.has(n)), []);
    const consts = (t) => [...t.matchAll(/^\s*constant\s+\w+\s+(\w+)\s*=\s*([^\r\n]*)/gm)].map((m) => [m[1], m[2].replace(/\/\/.*/, '').trim()]);
    const MEANT = /^(RACE_PREF_FORSAKEN|ITEM_TYPE_EQUIPMENT|bj_CAMPAIGN_OFFSET_X[NHUO])$/;
    const FIELD = /^(ABILITY|UNIT|ITEM)_(IF|RF|BF|SF|ILF|RLF|BLF|SLF|WEAPON_\w+?)_/;
    // The object-FIELD constants (issue #443): every one is declared, and an ability's or an
    // item's carries Reforged's own metadata id. A unit's and a weapon's index is ours
    // (src/compat/blzFields.ts says why), so only its name is checked.
    {
      const fields = consts(decode(readFileSync(reforged))).filter(([n]) => FIELD.test(n));
      check(`all ${fields.length} of Reforged 3.0.1's object-field constants are declared`, fields.filter(([n]) => !interp.rt.globals.has(n)).map(([n]) => n), []);
      const idOf = (v) => /'(....)'/.exec(v)?.[1];
      check('…and every ability and item field is converted from Reforged\'s own id', fields
        .filter(([n, v]) => /^(ABILITY|ITEM)_/.test(n) && interp.rt.globals.has(n) && interp.rt.enumIndex(interp.rt.globals.get(n)) !== rawcodeToInt(idOf(v)))
        .map(([n, v]) => `${n} ≠ ${v}`), []);
    }
    const want = [...consts(decode(readFileSync(reforged))), ...consts(decode(readFileSync(reforgedBj)))]
      .filter(([n]) => !MEANT.test(n) && !FIELD.test(n));
    check(`all ${want.length} of Reforged 3.0.1's other constants are declared`, want.filter(([n]) => !interp.rt.globals.has(n)).map(([n]) => n), []);
    const num = (s) => {
      const m = /^(?:Convert\w+\(\s*)?(\$[0-9A-Fa-f]+|0x[0-9A-Fa-f]+|-?\d+(?:\.\d+)?)\s*\)?$/.exec(s);
      if (!m) return undefined;
      return m[1][0] === '$' ? parseInt(m[1].slice(1), 16) : Number(m[1]);
    };
    const asNum = (v) => (v && typeof v === 'object' && ('n' in v) ? v.n : interp.rt.enumIndex(v));
    // Only OURS: a constant the install's own 1.30.4 scripts declare keeps the install's value
    // (ITEM_TYPE_UNKNOWN is 7 there and 8 in Reforged, which put EQUIPMENT at 7).
    const installs = new Set([...consts(common), ...consts(blizzard)].map(([n]) => n));
    check('…and each plain number of ours is Reforged\'s', want.filter(([n, v]) => {
      const w = num(v);
      return w !== undefined && !installs.has(n) && Math.abs(asNum(interp.rt.globals.get(n)) - w) > 1e-6;
    }).map(([n, v]) => `${n} ${asNum(interp.rt.globals.get(n))} ≠ ${v}`), []);
  } else {
    console.log('skip  Reforged 3.0.1 common.j not unpacked — the full-list check is skipped');
  }
}

console.log('\nbehaviour');
// jassdoc: "Iterates units of whichGroup and adds them to addGroup. Returns amount of successfully
// added units". One moved into the spare, none the second time; none removed, then the one.
check('BlzGroupAddGroupFast / RemoveGroupFast work on the second group', run('GroupsFast').s, '1,1,0|0,1|1,0');
check('bit arithmetic and rounding', run('Bits').s, '15,8,6,3,-1');
check('BlzConvertColor packs ARGB', run('Color').n, (255 << 24) | (1 << 16) | (2 << 8) | 3);
check('BlzUnitIsAlive', run('Alive').b, true);
check('BlzUnitHeal answers what was actually restored (100 → the 400 cap)', [run('Heal').n, life.get(1)], [300, 400]);
// A map may declare common.ai's `UnitAlive` for itself; left to the typed default it answered
// FALSE for every unit, and Test of Balance v1.30 read each hero it damaged as dead.
check('UnitAlive answers for a living unit and not for null', run('AliveAi').b, true);
check('UnitHealBJ (a 3.0 Blizzard.j function) heals and answers what it restored — nothing, at the cap', [run('HealBJ').n, life.get(1)], [0, 400]);
// The death threshold is the sim's own (data/life.ts; Hive "Facts Megathread" fact 45, issue
// #405): 0.405 life is dead on a 420-hp Footman and alive on a 650-hp Paladin, 0.4049 dead on
// both — the line moves with the maximum by a float32 step.
{
  const at = (hp, max) => (life.set(1, hp), maxLife.set(1, max), [run('Alive').b, run('AliveAi').b]);
  check('0.405 of a Footman\'s 420 is dead to both natives', at(0.405, 420), [false, false]);
  check('…0.405 of a Paladin\'s 650 is alive', at(0.405, 650), [true, true]);
  check('…0.4049 of either is dead', [at(0.4049, 420), at(0.4049, 650)], [[false, false], [false, false]]);
  check('…and 0.41 of either alive', [at(0.41, 420), at(0.41, 650)], [[true, true], [true, true]]);
  life.set(1, 400);
  maxLife.delete(1);
}
run('PauseTwice');
// The count itself is the unit's (SimWorld.pauseUnitEx; sim-megathread-facts-test.cjs).
check('BlzPauseUnitEx is a pause of its own, never PauseUnit', take().every((e) => e[0] === 'pauseEx'), true);
check('the cooldown, as seconds and as a share of the rank\'s 20', run('Cooldown').s, '25.000|10.000|0.000');
check('queued orders, clear, force-stop, reset attack', [run('Orders').n, take()], [3, [
  ['queue', 1, 'move', 'point', 100, 200, 0], ['queue', 1, 'holdposition', 'immediate', 0, 0, 0],
  ['clear', 1, true], ['clear', 1, false], ['interrupt', 1],
]]);
check('clip lengths by name and by index', run('Anim').n, 1.75);
// Hive "Facts Megathread" fact 56: DestroyEffect plays the Death clip, BlzRemoveEffect does not.
run('Effects');
check('BlzRemoveEffect takes the effect off at once — its own hook, not DestroyEffect\'s', take(), [['removeEffect', 7], ['destroyEffect', 7]]);

console.log('\nthe keyboard');
run('WatchKeys');
check('the interpreter knows a key event is registered', interp.watchesKeys(), true);
interp.firePlayerKey(0, 65, 0, true);
check('A down, no modifier', run('KeyState').s, '1,0,down,A');
interp.firePlayerKey(0, 65, 1, true); // Shift+A — the meta set must match exactly
interp.firePlayerKey(0, 65, 0, false); // A up — registered for down
interp.firePlayerKey(1, 65, 0, true); // another player
check('Shift+A, A up and another player\'s A do not fire it', run('KeyState').s, '1,0,down,A');
interp.firePlayerKey(0, 113, 3, false);
check('Shift+Ctrl+F2 coming UP fires the second registration', run('KeyState').s, '2,3,F2');
// Hive "Facts Megathread" fact 61: sync data is not delivered in the same instant (~105 ms in
// the probe), is cut at 255 bytes, and ends at a zero byte.
check('sync data does not arrive in the instant it is sent', run('Sync').s, '');
interp.advanceTime(0.1);
check('…nor 0.1 s later', run('Synced').s, '');
interp.advanceTime(0.01);
check('…but 0.105 s on, to the sender\'s own triggers, by prefix', run('Synced').s, 'cam=1200;');
{
  const send = (s) => {
    interp.rt.globals.set('payload', { k: 'string', s });
    interp.rt.globals.set('synced', { k: 'string', s: '' });
    run('SendPayload');
    interp.advanceTime(0.2);
    return run('Synced').s;
  };
  check('a zero byte ends the message', send('ab' + String.fromCharCode(0) + 'cd'), 'cam=ab;');
  check('the data is cut at 255 bytes', send('x'.repeat(300)), `cam=${'x'.repeat(255)};`);
  // 127 two-byte characters are 254 bytes; the 128th would straddle the cut, so it goes whole.
  check('…never in the middle of a character', send('é'.repeat(200)), `cam=${'é'.repeat(127)};`);
}

console.log('\nthe window');
check('client size, and pixels ↔ the 0.8×0.6 frame space of a 4:3 box centred in 16:9', run('Window').s, '1600x900 0.400 0.300 200 0');
check('BlzIsTerrainPathableEx reads the way its name does', run('Pathable').b, true);
check('doodads by index', [run('Doodads').s, take()], ['2 10.000 1.500 0 0.000', [['doodadAnim', 1, 'death', false]]]);
check('the 28 destructable creators are the classic one with the extras dropped', run('Dest').b, true);
check('town halls, a unit\'s "skin" is its type, an item with a skin is an item', run('Misc').s, '2,0,0');
check('…and the two that reach the screen', take().filter((c) => c[0] === 'select' || c[0] === 'chat'), [['select', 'select', false, false], ['chat', 2, 1, 'hello']]);

console.log('\nstored, and absent');
check('a setter\'s value comes back out of its getter', run('Stored').s, 'hud+label,handicap,flags');
check('minimap icons and button effects are real handles', run('Handles').b, true);
{
  const { scriptMinimapIcons } = require(join(BUILD, 'jass', 'natives', 'later.js'));
  run('MapIcons');
  const at = (unit, fog) => scriptMinimapIcons(interp.rt, () => unit, () => fog).map((i) => i.model.replace('.mdl', '')).join('|');
  check('a minimap icon shows while the fog is no darker than it was given', [at({ x: 1, y: 2 }, 2), at({ x: 1, y: 2 }, 1), at({ x: 1, y: 2 }, 0)].join(' / '), 'seen|always|rider / always|rider / always');
  check('its colour and place', JSON.stringify(scriptMinimapIcons(interp.rt, () => ({ x: 7, y: 8 }), () => 2).map((i) => [i.x, i.y, i.colour]).filter((_, i) => i !== 1)), JSON.stringify([[10, 20, 'rgb(255, 128, 0)'], [7, 8, 'rgb(1, 2, 3)']]));
  check('OrphanDestroy takes it with its unit, for good', [at(null, 2), at({ x: 1, y: 2 }, 2)].join(' / '), 'seen|always / seen|always');
}
check('the equipment system answers as an engine without one', run('Absent').s, 'none equipped,empty loadout,no answer');
check('an item field the classic API has a native for goes through it; the rest are refused', run('ItemFields').s, 'set,refused,3=3,0');

console.log('\nthe 3.0 Blizzard.j functions (src/compat/preludeBj.ts)');
check('UnitIsAliveBJ / UnitIsDeadBJ, and a null unit is dead', run('BjUnits').s, 'yny');
check('the group flag, the object-function result (an item ability added; an array field refused), the handicaps in percent', run('BjFlags').s, 'ynyn,75.000,50.000');
check('hero glow per unit and for all units', run('BjGlow').s, 'ny');
check('campaign pings: colour and icon per style (PRIMARY is red on a unit, green at a point)', run('BjPings').s,
  '255/0/0 MinimapQuestObjectivePrimary|0/255/0 MinimapQuestObjectivePrimary|255/255/0 MinimapQuestObjectiveBonus|255/255/255 MinimapQuestControlPoint|255/0/0 MinimapQuestBoss|yy');
take();
run('BjFx');
interp.advanceTime(1.9);
const early = take().filter((c) => c[0] === 'destroyEffect');
interp.advanceTime(0.2);
check('DestroyEffectAfterTimeBJ destroys the effect when its time is up, not before', [early, take().filter((c) => c[0] === 'destroyEffect')], [[], [['destroyEffect', 7]]]);
check('command-button effects are kept as the last created', run('BjButtons').s, 'y');
check('the equipment BJs over an engine with no equipment: made, never equipped, every slot empty', run('BjEquipment').s, 'y00006y');

console.log('\nwith no engine attached every one of them still runs');
{
  const bare = buildInterpreter([common, COMPAT_PRELUDE, blizzard, SRC], { hooks: {} });
  let threw = '';
  for (const fn of ['Make', 'GroupsFast', 'Bits', 'Alive', 'Heal', 'PauseTwice', 'Cooldown', 'Orders', 'Anim', 'WatchKeys', 'Sync', 'Window', 'Pathable', 'Doodads', 'Dest', 'Misc', 'Stored', 'Handles', 'Effects', 'Absent',
    'BjUnits', 'BjFlags', 'BjGlow', 'BjPings', 'BjFx', 'BjButtons', 'BjEquipment']) {
    try { bare.callFunction(fn, []); } catch (err) { threw += `${fn}: ${err.message}; `; }
  }
  check('no throw', threw, '');
}

console.log(failures ? `\n${failures} failure(s).` : '\nAll later-native checks passed.');
process.exit(failures ? 1 : 0);
