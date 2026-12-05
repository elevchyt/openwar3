// The Blizzard.j FUNCTIONS a later game's script defines and 1.30.4's does not (issue #442): the
// GUI actions a 1.31–3.0 World Editor compiles a trigger to (`UnitIsAliveBJ`, "Special Effect -
// Destroy After Time", "Hero - Equip Item"), which a map calls by name and an engine with the
// 1.30.4 install's blizzard.j had no definition for.
//
// **These bodies are OURS.** Reforged 3.0.1's Blizzard.j is the LIST — which names exist, what
// they take and return, and the bj_ variables they leave a result in — and each body below is
// written from what the function is documented to do, in the terms of the natives this engine
// answers. Where a function is the GUI's spelling of one native, the body is that native; where
// it is more, it is built our own way (a delayed destroy is a timer, not a sleeping thread).
//
// They are JASS rather than TypeScript natives on purpose: the prelude loads BEFORE the install's
// blizzard.j and the map's script (src/jass/index.ts), and a later definition of a function wins,
// so a map that ships its own copy of one of these runs its copy. A native would win over both.
// The bodies may call blizzard.j's functions and read its globals (`PercentTo255`,
// `bj_lastCreatedItem`): both are resolved when the function RUNS, by which time blizzard.j has
// loaded. What they may NOT do is use one in a global's initialiser here.
//
// What a call amounts to is the native's business (src/jass/natives/later.ts says which systems
// this engine lacks): the HD water, the terrain-fog styles, a doodad's tint, the hero glow
// (stored, drawn by nothing), a unit's auras switch, the camera blocker, the polled keyboard and
// the 3.0 equipment inventory all reach a native that does nothing or answers "none" — so the
// functions over them are faithful no-ops with the right return.

export const BJ_PRELUDE = `
globals
    // Reforged's own bj_ variables — what its functions leave a result in, and what a map's GUI
    // trigger reads back ("Last Created Minimap Icon", "Last Equipped Item").
    boolean             bj_HeroGlowAllUnitsFlag             = true
    boolean             bj_enableAurasAllUnits              = true
    boolean             bj_affectsUIAurasAllUnits           = true
    minimapicon         bj_lastCreatedMinimapIcon           = null
    commandbuttoneffect bj_lastCreatedCommandButtonEffect   = null
    item                bj_lastEquippedItem                 = null
    item                bj_lastUnequippedItem               = null
    effect              bj_destroyOrRemoveEffectAsyncEffect = null
    real                bj_destroyOrRemoveEffectAsyncTime   = 0
    boolean             bj_lastInstObjFuncSuccessful        = true

    // OURS: the effects waiting on a timer (parent key = the timer's handle id; child 0 = the
    // effect, child 1 = remove rather than destroy), and the campaign ping's chosen look.
    hashtable           ow3_effectTimers                    = InitHashtable()
    integer             ow3_campPingRed                     = 0
    integer             ow3_campPingGreen                   = 0
    integer             ow3_campPingBlue                    = 0
    string              ow3_campPingPath                    = ""
endglobals

// --- the group-destroy flag, as functions -------------------------------------------------
function SetWantDestroyGroupBJ takes nothing returns nothing
    set bj_wantDestroyGroup = true
endfunction

function ClearWantDestroyGroupBJ takes nothing returns nothing
    set bj_wantDestroyGroup = false
endfunction

function GetWantDestroyGroupBJ takes nothing returns boolean
    return bj_wantDestroyGroup
endfunction

// --- per-player camera ----------------------------------------------------------------------
// Each acts on ONE player's screen: the client whose local player it is does it, the rest skip.
function CameraSetupApplyForPlayerSmooth takes boolean doPan, camerasetup whichSetup, player whichPlayer, real forcedDuration, real easeInDuration, real easeOutDuration, real smoothFactor returns nothing
    if whichPlayer == GetLocalPlayer() then
        call BlzCameraSetupApplyForceDurationSmooth(whichSetup, doPan, forcedDuration, easeInDuration, easeOutDuration, smoothFactor)
    endif
endfunction

function SetCameraFieldControlledByInputForPlayer takes player whichPlayer, camerafield whichField, boolean controlled returns nothing
    if whichPlayer == GetLocalPlayer() then
        call SetCameraFieldControlledByInput(whichField, controlled)
    endif
endfunction

function SetCameraBlockerForPlayerBJ takes rect r, boolean flag, player whichPlayer returns nothing
    if whichPlayer == GetLocalPlayer() then
        call EnableCameraBlocker(r, flag)
    endif
endfunction

// --- the polled keyboard and mouse ----------------------------------------------------------
function IsMouseButtonPressedBJ takes mousebuttontype mouseButtonType returns boolean
    return BlzIsMouseButtonPressed(mouseButtonType)
endfunction

function IsMetaKeyPressedBJ takes integer metakey returns boolean
    return BlzIsMetaKeyPressed(metakey)
endfunction

function IsKeyPressedBJ takes oskeytype key returns boolean
    return BlzIsKeyPressed(key)
endfunction

// --- command-button events ------------------------------------------------------------------
// A build button belongs to the builder's RACE ability (the Peasant's AHbu, the Peon's AObu, …,
// a goblin or neutral builder's ANbu/AGbu), so "a build button for X was clicked" is all six.
function TriggerRegisterBuildCommandEventBJ takes trigger trig, integer unitId returns event
    local string order = UnitId2String(unitId)
    call TriggerRegisterCommandEvent(trig, 'AHbu', order)
    call TriggerRegisterCommandEvent(trig, 'AObu', order)
    call TriggerRegisterCommandEvent(trig, 'AUbu', order)
    call TriggerRegisterCommandEvent(trig, 'AEbu', order)
    call TriggerRegisterCommandEvent(trig, 'ANbu', order)
    return TriggerRegisterCommandEvent(trig, 'AGbu', order)
endfunction

// Training is the queue ability, Aque, with the trained unit's order string.
function TriggerRegisterTrainCommandEventBJ takes trigger trig, integer unitId returns event
    return TriggerRegisterCommandEvent(trig, 'Aque', UnitId2String(unitId))
endfunction

function TriggerRegisterUpgradeCommandEventBJ takes trigger trig, integer techId returns event
    return TriggerRegisterUpgradeCommandEvent(trig, techId)
endfunction

// A COMMON button (move, stop, attack…) has no ability: ability 0.
function TriggerRegisterCommonCommandEventBJ takes trigger trig, string order returns event
    return TriggerRegisterCommandEvent(trig, 0, order)
endfunction

// --- HD water (Reforged's HD renderer; every native under these is a no-op here) -------------
// The GUI speaks colour in PERCENT; the natives take 0–255.
function SetHDWaterParamsExBJ takes real red, real green, real blue, boolean override, integer vertexDisplacement, integer minOpacity, integer maxOpacity, integer reflectivity, integer emissivity, integer edgeSoftness, integer waveStrength, integer envMapStrength returns nothing
    call SetHDWaterParamsEx(PercentTo255(red), PercentTo255(green), PercentTo255(blue), override, vertexDisplacement, minOpacity, maxOpacity, reflectivity, emissivity, edgeSoftness, waveStrength, envMapStrength)
endfunction

// Setting a colour is pointless without the override that makes the water use it, so it sets both.
function BlzSetHDWaterColorBJ takes real red, real green, real blue returns nothing
    call BlzSetHDWaterColor(PercentTo255(red), PercentTo255(green), PercentTo255(blue))
    call BlzSetHDWaterColorOverride(true)
endfunction

function BlzSetHDWaterColorOverrideBJ takes nothing returns nothing
    call BlzSetHDWaterColorOverride(true)
endfunction

function BlzClearHDWaterColorOverrideBJ takes nothing returns nothing
    call BlzSetHDWaterColorOverride(false)
endfunction

function BlzSetHDWaterVertexDisplacementBJ takes integer vertexDisplacement returns nothing
    call BlzSetHDWaterVertexDisplacement(vertexDisplacement)
endfunction

function BlzSetHDWaterMinOpacityBJ takes integer minOpacity returns nothing
    call BlzSetHDWaterMinOpacity(minOpacity)
endfunction

function BlzSetHDWaterMaxOpacityBJ takes integer maxOpacity returns nothing
    call BlzSetHDWaterMaxOpacity(maxOpacity)
endfunction

function BlzSetHDWaterReflectivityBJ takes integer reflectivity returns nothing
    call BlzSetHDWaterReflectivity(reflectivity)
endfunction

function BlzSetHDWaterEmissivityBJ takes integer emissivity returns nothing
    call BlzSetHDWaterEmissivity(emissivity)
endfunction

function BlzSetHDWaterEdgeSoftnessBJ takes integer edgeSoftness returns nothing
    call BlzSetHDWaterEdgeSoftness(edgeSoftness)
endfunction

function BlzSetHDWaterWaveStrengthBJ takes integer waveStrength returns nothing
    call BlzSetHDWaterWaveStrength(waveStrength)
endfunction

function BlzSetHDWaterEnvMapStrengthBJ takes integer envMapStrengthy returns nothing
    call BlzSetHDWaterEnvMapStrength(envMapStrengthy)
endfunction

// --- terrain fog ----------------------------------------------------------------------------
// The GUI's colour is a percent; the natives take 0–1. SetTerrainFogExV reaches the classic fog
// (natives/later.ts); the per-term setters are the HD fog's and do nothing here.
function SetTerrainFogExVBJ takes integer style, real zstart, real zend, real density, real heightStart, real heightEnd, real linearStart, real linearEnd, real red, real green, real blue returns nothing
    call SetTerrainFogExV(style, zstart, zend, density, heightStart, heightEnd, linearStart, linearEnd, red / 100.0, green / 100.0, blue / 100.0)
endfunction

function BlzSetTerrainFogStyleBJ takes integer style returns nothing
    call BlzSetTerrainFogStyle(ConvertFogStyle(style))
endfunction

function BlzSetTerrainFogZStartBJ takes real zStart returns nothing
    call BlzSetTerrainFogZStart(zStart)
endfunction

function BlzSetTerrainFogZEndBJ takes real zEnd returns nothing
    call BlzSetTerrainFogZEnd(zEnd)
endfunction

function BlzSetTerrainFogDensityBJ takes real density returns nothing
    call BlzSetTerrainFogDensity(density)
endfunction

function BlzSetTerrainFogHeightStartBJ takes real heightStart returns nothing
    call BlzSetTerrainFogHeightStart(heightStart)
endfunction

function BlzSetTerrainFogHeightEndBJ takes real heightEnd returns nothing
    call BlzSetTerrainFogHeightEnd(heightEnd)
endfunction

function BlzSetTerrainFogLinearStartBJ takes real linearStart returns nothing
    call BlzSetTerrainFogLinearStart(linearStart)
endfunction

function BlzSetTerrainFogLinearEndBJ takes real linearEnd returns nothing
    call BlzSetTerrainFogLinearEnd(linearEnd)
endfunction

function BlzSetTerrainFogMaxLinearDensityBJ takes real maxLinearDensity returns nothing
    call BlzSetTerrainFogMaxLinearDensity(maxLinearDensity)
endfunction

function BlzSetTerrainFogDrawOverSkyBJ takes boolean drawOverSky returns nothing
    call BlzSetTerrainFogDrawOverSky(drawOverSky)
endfunction

function BlzSetTerrainFogColorBJ takes real red, real green, real blue returns nothing
    call BlzSetTerrainFogColor(red / 100.0, green / 100.0, blue / 100.0)
endfunction

// --- doodads --------------------------------------------------------------------------------
// The GUI names the clip first and the doodad second; the native the other way round, and plays
// the clip as named (no random variation).
function BlzSetSingleDoodadAnimationBJ takes string animName, integer index returns nothing
    call BlzSetSingleDoodadAnimation(index, animName, false)
endfunction

// Every doodad of the type within the circle, not just the nearest one.
function SetDoodadColorBJ takes playercolor color, integer doodadID, real radius, location center returns nothing
    call SetDoodadColor(GetLocationX(center), GetLocationY(center), radius, doodadID, false, color)
endfunction

function SetDoodadColorRectBJ takes playercolor color, integer doodadID, rect r returns nothing
    call SetDoodadColorRect(r, doodadID, color)
endfunction

function BlzSetSingleDoodadColorBJ takes playercolor color, integer index returns nothing
    call BlzSetSingleDoodadColor(index, color)
endfunction

// --- every unit of every player, for the two "all units" switches ----------------------------
function ow3_ForEveryPlayersUnits takes code callback returns nothing
    local group g = CreateGroup()
    local integer slot = 0
    loop
        exitwhen slot >= bj_MAX_PLAYER_SLOTS
        call GroupEnumUnitsOfPlayer(g, Player(slot), null)
        call ForGroup(g, callback)
        call GroupClear(g)
        set slot = slot + 1
    endloop
    call DestroyGroup(g)
endfunction

// --- the hero glow (3.0) — kept per unit by the natives, drawn by nothing here ---------------
function AllowHeroGlowOnUnitBJ takes unit whichUnit returns nothing
    call AllowHeroGlowOnUnit(whichUnit)
endfunction

function DisallowHeroGlowOnUnitBJ takes unit whichUnit returns nothing
    call DisallowHeroGlowOnUnit(whichUnit)
endfunction

function HeroGlowIsAllowedOnUnitBJ takes unit whichUnit returns boolean
    return HeroGlowIsAllowedOnUnit(whichUnit)
endfunction

// The enum callback reads the switch out of bj_HeroGlowAllUnitsFlag, which is how the value
// reaches a ForGroup callback that takes no arguments.
function ToggleHeroGlowOnAllUnitsBJEnum takes nothing returns nothing
    if bj_HeroGlowAllUnitsFlag then
        call AllowHeroGlowOnUnit(GetEnumUnit())
    else
        call DisallowHeroGlowOnUnit(GetEnumUnit())
    endif
endfunction

function ToggleHeroGlowOnAllUnitsBJ takes boolean allow returns nothing
    set bj_HeroGlowAllUnitsFlag = allow
    call ow3_ForEveryPlayersUnits(function ToggleHeroGlowOnAllUnitsBJEnum)
endfunction

function AllowHeroGlowOnAllUnitsBJ takes nothing returns nothing
    call ToggleHeroGlowOnAllUnitsBJ(true)
endfunction

function DisallowHeroGlowOnAllUnitsBJ takes nothing returns nothing
    call ToggleHeroGlowOnAllUnitsBJ(false)
endfunction

// --- auras on and off (3.0; BlzUnitEnableAuras has nothing to switch here) -------------------
function BlzAllUnitsEnableAurasBJEnum takes nothing returns nothing
    call BlzUnitEnableAuras(GetEnumUnit(), bj_enableAurasAllUnits, bj_affectsUIAurasAllUnits)
endfunction

function BlzAllUnitsEnableAurasBJ takes boolean enable, boolean affectsUI returns nothing
    set bj_enableAurasAllUnits = enable
    set bj_affectsUIAurasAllUnits = affectsUI
    call ow3_ForEveryPlayersUnits(function BlzAllUnitsEnableAurasBJEnum)
endfunction

// The one-unit form leaves the UI's aura display alone.
function BlzEnableAuras takes unit whichUnit, boolean enable returns nothing
    call BlzUnitEnableAuras(whichUnit, enable, false)
endfunction

// --- minimap icons --------------------------------------------------------------------------
function GetLastCreatedMinimapIcon takes nothing returns minimapicon
    return bj_lastCreatedMinimapIcon
endfunction

function CreateMinimapIconOnUnitBJ takes unit whichUnit, integer red, integer green, integer blue, string pingPath, fogstate fogVisibility returns minimapicon
    set bj_lastCreatedMinimapIcon = CreateMinimapIconOnUnit(whichUnit, red, green, blue, pingPath, fogVisibility)
    return bj_lastCreatedMinimapIcon
endfunction

function CreateMinimapIconAtLocBJ takes location where, integer red, integer green, integer blue, string pingPath, fogstate fogVisibility returns minimapicon
    set bj_lastCreatedMinimapIcon = CreateMinimapIconAtLoc(where, red, green, blue, pingPath, fogVisibility)
    return bj_lastCreatedMinimapIcon
endfunction

function CreateMinimapIconBJ takes real x, real y, integer red, integer green, integer blue, string pingPath, fogstate fogVisibility returns minimapicon
    set bj_lastCreatedMinimapIcon = CreateMinimapIcon(x, y, red, green, blue, pingPath, fogVisibility)
    return bj_lastCreatedMinimapIcon
endfunction

// The campaign's quest pings (bj_CAMPPINGSTYLE_*): a colour and a skin-table icon per style.
// Red / green / yellow / white as each style names itself; the PRIMARY style differs between the
// two forms in the 3.0 game — red on a unit, green at a point — and is kept that way. A style
// outside the table is drawn as PRIMARY.
function ow3_CampaignPingLook takes integer style, boolean onUnit returns nothing
    local string key = "MinimapQuestObjectivePrimary"
    set ow3_campPingRed = 255
    set ow3_campPingGreen = 0
    set ow3_campPingBlue = 0
    if style == bj_CAMPPINGSTYLE_PRIMARY_GREEN or style == bj_CAMPPINGSTYLE_CONTROL_ALLY or (style == bj_CAMPPINGSTYLE_PRIMARY and not onUnit) then
        set ow3_campPingRed = 0
        set ow3_campPingGreen = 255
    elseif style == bj_CAMPPINGSTYLE_BONUS or style == bj_CAMPPINGSTYLE_TURNIN then
        set ow3_campPingGreen = 255
    elseif style == bj_CAMPPINGSTYLE_CONTROL_NEUTRAL then
        set ow3_campPingGreen = 255
        set ow3_campPingBlue = 255
    endif
    if style == bj_CAMPPINGSTYLE_BONUS then
        set key = "MinimapQuestObjectiveBonus"
    elseif style == bj_CAMPPINGSTYLE_TURNIN then
        set key = "MinimapQuestTurnIn"
    elseif style == bj_CAMPPINGSTYLE_BOSS then
        set key = "MinimapQuestBoss"
    elseif style >= bj_CAMPPINGSTYLE_CONTROL_ALLY and style <= bj_CAMPPINGSTYLE_CONTROL_ENEMY then
        set key = "MinimapQuestControlPoint"
    endif
    set ow3_campPingPath = SkinManagerGetLocalPath(key)
endfunction

// On a unit the icon goes when the unit does (orphan-destroy); at a point it stays until destroyed.
function CampaignMinimapIconUnitBJ takes unit whichUnit, integer style returns nothing
    call ow3_CampaignPingLook(style, true)
    call CreateMinimapIconOnUnitBJ(whichUnit, ow3_campPingRed, ow3_campPingGreen, ow3_campPingBlue, ow3_campPingPath, FOG_OF_WAR_MASKED)
    call SetMinimapIconOrphanDestroy(bj_lastCreatedMinimapIcon, true)
endfunction

function CampaignMinimapIconLocBJ takes location where, integer style returns nothing
    call ow3_CampaignPingLook(style, false)
    call CreateMinimapIconAtLocBJ(where, ow3_campPingRed, ow3_campPingGreen, ow3_campPingBlue, ow3_campPingPath, FOG_OF_WAR_MASKED)
endfunction

// --- special effects: removed now, or after a while -----------------------------------------
function RemoveEffectBJ takes effect whichEffect returns nothing
    call BlzRemoveEffect(whichEffect)
endfunction

// A delayed destroy is a one-shot TIMER here, the effect parked in a hashtable under the timer's
// id — not a sleeping thread, so the delay is the timer's exact one and a save holds it as state.
function ow3_DelayedEffectDue takes nothing returns nothing
    local timer t = GetExpiredTimer()
    local integer key = GetHandleId(t)
    local effect e = LoadEffectHandle(ow3_effectTimers, key, 0)
    if LoadBoolean(ow3_effectTimers, key, 1) then
        call BlzRemoveEffect(e)
    else
        call DestroyEffect(e)
    endif
    call FlushChildHashtable(ow3_effectTimers, key)
    call DestroyTimer(t)
endfunction

function ow3_EffectAfter takes effect whichEffect, real seconds, boolean remove returns nothing
    local timer t = CreateTimer()
    call SaveEffectHandle(ow3_effectTimers, GetHandleId(t), 0, whichEffect)
    call SaveBoolean(ow3_effectTimers, GetHandleId(t), 1, remove)
    call TimerStart(t, RMaxBJ(seconds, 0), false, function ow3_DelayedEffectDue)
endfunction

// The two "Async" functions take their arguments out of the bj_destroyOrRemoveEffectAsync*
// pair, as the 3.0 script does, so a map that fills those itself and calls one still works.
function DestroyEffectAsyncBJ takes nothing returns nothing
    call ow3_EffectAfter(bj_destroyOrRemoveEffectAsyncEffect, bj_destroyOrRemoveEffectAsyncTime, false)
endfunction

function DestroyEffectAfterTimeBJ takes effect whichEffect, real time returns nothing
    set bj_destroyOrRemoveEffectAsyncEffect = whichEffect
    set bj_destroyOrRemoveEffectAsyncTime = time
    call DestroyEffectAsyncBJ()
endfunction

function RemoveEffectAsyncBJ takes nothing returns nothing
    call ow3_EffectAfter(bj_destroyOrRemoveEffectAsyncEffect, bj_destroyOrRemoveEffectAsyncTime, true)
endfunction

function RemoveEffectAfterTimeBJ takes effect whichEffect, real time returns nothing
    set bj_destroyOrRemoveEffectAsyncEffect = whichEffect
    set bj_destroyOrRemoveEffectAsyncTime = time
    call RemoveEffectAsyncBJ()
endfunction

// --- command-button effects -----------------------------------------------------------------
function ow3_KeepButtonEffect takes commandbuttoneffect e returns commandbuttoneffect
    set bj_lastCreatedCommandButtonEffect = e
    return e
endfunction

function CreateCommandButtonEffectBJ takes integer abilityId, string order returns commandbuttoneffect
    return ow3_KeepButtonEffect(CreateCommandButtonEffect(abilityId, order))
endfunction

function CreateTrainCommandButtonEffectBJ takes integer unitId returns commandbuttoneffect
    return ow3_KeepButtonEffect(CreateCommandButtonEffect('Aque', UnitId2String(unitId)))
endfunction

function CreateUpgradeCommandButtonEffectBJ takes integer techId returns commandbuttoneffect
    return ow3_KeepButtonEffect(CreateUpgradeCommandButtonEffect(techId))
endfunction

function CreateCommonCommandButtonEffectBJ takes string order returns commandbuttoneffect
    return ow3_KeepButtonEffect(CreateCommandButtonEffect(0, order))
endfunction

function CreateLearnCommandButtonEffectBJ takes integer abilityId returns commandbuttoneffect
    return ow3_KeepButtonEffect(CreateLearnCommandButtonEffect(abilityId))
endfunction

// The build button the LOCAL player sees is its own race's builder's; anything not one of the
// four is the neutral build ability.
function CreateBuildCommandButtonEffectBJ takes integer unitId returns commandbuttoneffect
    local race r = GetPlayerRace(GetLocalPlayer())
    local integer build = 'ANbu'
    if r == RACE_HUMAN then
        set build = 'AHbu'
    elseif r == RACE_ORC then
        set build = 'AObu'
    elseif r == RACE_UNDEAD then
        set build = 'AUbu'
    elseif r == RACE_NIGHTELF then
        set build = 'AEbu'
    endif
    return ow3_KeepButtonEffect(CreateCommandButtonEffect(build, UnitId2String(unitId)))
endfunction

function GetLastCreatedCommandButtonEffectBJ takes nothing returns commandbuttoneffect
    return bj_lastCreatedCommandButtonEffect
endfunction

// --- the 3.0 equipment inventory (absent here: nothing equips, every slot reads empty) ------
function UnitEquipItemSwapped takes item whichItem, unit whichHero returns boolean
    if BlzUnitEquipItem(whichHero, whichItem) then
        set bj_lastEquippedItem = whichItem
        return true
    endif
    return false
endfunction

// Makes the item at the hero's feet and equips it; the item is answered whether it took or not.
function UnitEquipItemByIdSwapped takes integer itemId, unit whichHero returns item
    set bj_lastCreatedItem = CreateItem(itemId, GetUnitX(whichHero), GetUnitY(whichHero))
    if BlzUnitEquipItem(whichHero, bj_lastCreatedItem) then
        set bj_lastEquippedItem = bj_lastCreatedItem
    endif
    return bj_lastCreatedItem
endfunction

function UnitUnequipItemSwapped takes unit whichHero, item whichItem returns nothing
    set bj_lastUnequippedItem = whichItem
    call BlzUnitUnequipItem(whichHero, whichItem)
endfunction

function UnitUnequipItemFromSlotSwapped takes unit whichHero, loadoutslot slot returns item
    set bj_lastUnequippedItem = BlzUnitUnequipItemFromSlot(whichHero, slot)
    return bj_lastUnequippedItem
endfunction

function GetLastEquippedItem takes nothing returns item
    return bj_lastEquippedItem
endfunction

function GetLastUnequippedItem takes nothing returns item
    return bj_lastUnequippedItem
endfunction

// The GUI's bag slots count from 1; the native's from 0.
function UnitItemInBagSlotBJ takes unit whichUnit, integer itemSlot returns item
    return BlzUnitItemInBagSlot(whichUnit, itemSlot - 1)
endfunction

function UnitItemInEquipmentSlotBJ takes unit whichUnit, loadoutslot slot returns item
    return BlzUnitItemInEquipmentSlot(whichUnit, slot)
endfunction

// The item in bag slot / equipment slot i (from 0) of either inventory.
function ow3_HeldAt takes unit whichUnit, integer i, boolean equipped returns item
    if equipped then
        return BlzUnitItemInEquipmentSlot(whichUnit, ConvertLoadoutSlot(i))
    endif
    return BlzUnitItemInBagSlot(whichUnit, i)
endfunction

function ow3_SlotCount takes boolean equipped returns integer
    if equipped then
        return bj_MAX_EQUIPMENT_INVENTORY
    endif
    return bj_MAX_EXTENDED_INVENTORY
endfunction

// The first slot (from 1; 0 for none) of either inventory holding an item of the type, or —
// when kind is not null — of that equipment type.
function ow3_SlotHolding takes unit whichUnit, integer itemId, equipmentType kind, boolean equipped returns integer
    local integer i = 0
    local item held
    loop
        exitwhen i >= ow3_SlotCount(equipped)
        set held = ow3_HeldAt(whichUnit, i, equipped)
        if held != null then
            if kind == null and GetItemTypeId(held) == itemId then
                return i + 1
            elseif kind != null and BlzGetItemEquipmentType(held) == kind then
                return i + 1
            endif
        endif
        set i = i + 1
    endloop
    return 0
endfunction

function ow3_ItemInSlot takes unit whichUnit, integer slot, boolean equipped returns item
    if slot == 0 then
        return null
    endif
    return ow3_HeldAt(whichUnit, slot - 1, equipped)
endfunction

function ow3_ItemsHeld takes unit whichUnit, boolean equipped returns integer
    local integer i = 0
    local integer n = 0
    loop
        exitwhen i >= ow3_SlotCount(equipped)
        if ow3_HeldAt(whichUnit, i, equipped) != null then
            set n = n + 1
        endif
        set i = i + 1
    endloop
    return n
endfunction

function GetInventoryBagIndexOfItemTypeBJ takes unit whichUnit, integer itemId returns integer
    return ow3_SlotHolding(whichUnit, itemId, null, false)
endfunction

function GetItemOfTypeFromUnitBagBJ takes unit whichUnit, integer itemId returns item
    return ow3_ItemInSlot(whichUnit, ow3_SlotHolding(whichUnit, itemId, null, false), false)
endfunction

function UnitHasItemOfTypeBaggedBJ takes unit whichUnit, integer itemId returns boolean
    return ow3_SlotHolding(whichUnit, itemId, null, false) > 0
endfunction

function GetInventoryBagIndexOfEquipmentTypeBJ takes unit whichUnit, equipmentType whichEquipmentType returns integer
    return ow3_SlotHolding(whichUnit, 0, whichEquipmentType, false)
endfunction

function GetItemOfEquipmentTypeFromUnitBagBJ takes unit whichUnit, equipmentType whichEquipmentType returns item
    return ow3_ItemInSlot(whichUnit, ow3_SlotHolding(whichUnit, 0, whichEquipmentType, false), false)
endfunction

function GetEquipmentInventoryIndexOfItemTypeBJ takes unit whichUnit, integer itemId returns integer
    return ow3_SlotHolding(whichUnit, itemId, null, true)
endfunction

function GetEquipmentInventoryIndexOfEquipmentTypeBJ takes unit whichUnit, equipmentType whichEquipmentType returns integer
    return ow3_SlotHolding(whichUnit, 0, whichEquipmentType, true)
endfunction

function GetItemEquippedByHeroOfTypeBJ takes unit whichUnit, integer itemId returns item
    return ow3_ItemInSlot(whichUnit, ow3_SlotHolding(whichUnit, itemId, null, true), true)
endfunction

function GetItemEquippedByHeroOfEquipmentTypeBJ takes unit whichUnit, equipmentType whichEquipmentType returns item
    return ow3_ItemInSlot(whichUnit, ow3_SlotHolding(whichUnit, 0, whichEquipmentType, true), true)
endfunction

function UnitHasItemOfTypeEquippedBJ takes unit whichUnit, integer itemId returns boolean
    return ow3_SlotHolding(whichUnit, itemId, null, true) > 0
endfunction

function UnitExtendedInventoryCount takes unit whichUnit returns integer
    return ow3_ItemsHeld(whichUnit, false)
endfunction

function UnitExtendedInventorySizeBJ takes unit whichUnit returns integer
    return BlzUnitExtendedInventorySize(whichUnit)
endfunction

function UnitEquipmentCount takes unit whichUnit returns integer
    return ow3_ItemsHeld(whichUnit, true)
endfunction

// The GUI puts the level first; the native the item class.
function ChooseRandomItemExWithFilterBJ takes integer level, itemtype whichType, equipmentType whichEquipmentType, itemTag whichTag returns integer
    return ChooseRandomItemExWithFilter(whichType, level, whichEquipmentType, whichTag)
endfunction

function ChooseRandomItemExWithFilterAndIncludesBJ takes integer level, itemtype whichType, equipmentType whichEquipmentType, itemTag whichTag, boolean includeInvalidMorphs, boolean includeNonPickRandom returns integer
    return ChooseRandomItemExWithFilterAndIncludes(whichType, level, whichEquipmentType, whichTag, includeInvalidMorphs, includeNonPickRandom)
endfunction

// --- handicaps: the GUI speaks percent, the natives a fraction ------------------------------
function SetPlayerHandicapDamageBJ takes player whichPlayer, real handicapPercent returns nothing
    call SetPlayerHandicapDamage(whichPlayer, handicapPercent / 100.0)
endfunction

function GetPlayerHandicapDamageBJ takes player whichPlayer returns real
    return 100.0 * GetPlayerHandicapDamage(whichPlayer)
endfunction

function SetPlayerHandicapReviveTimeBJ takes player whichPlayer, real handicapPercent returns nothing
    call SetPlayerHandicapReviveTime(whichPlayer, handicapPercent / 100.0)
endfunction

function GetPlayerHandicapReviveTimeBJ takes player whichPlayer returns real
    return 100.0 * GetPlayerHandicapReviveTime(whichPlayer)
endfunction

// --- units -----------------------------------------------------------------------------------
function UnitIsAliveBJ takes unit whichUnit returns boolean
    return BlzUnitIsAlive(whichUnit)
endfunction

function UnitIsDeadBJ takes unit whichUnit returns boolean
    return not BlzUnitIsAlive(whichUnit)
endfunction

// A heal FROM another unit: not an item's, and the healer's stat bonuses apply.
function UnitHealFromOtherBJ takes unit whichUnit, unit source, real life returns real
    return BlzUnitHeal(whichUnit, source, life, false, true)
endfunction

// The GUI's tint is percent per channel plus a TRANSPARENCY percent — alpha is its complement.
function SetDestructableVertexColorBJ takes destructable whichDestructable, real red, real green, real blue, real transparency returns nothing
    call SetDestructableVertexColor(whichDestructable, PercentTo255(red), PercentTo255(green), PercentTo255(blue), PercentTo255(100.0 - transparency))
endfunction

// --- dialogue (1.32's sound-borne transmissions) ---------------------------------------------
// A transmission whose speaker name and line come out of the SOUND (its dialogue keys), shown
// with speakerType's portrait in the given colour to the players in toForce — 1.30.4's
// TransmissionFromUnitWithNameBJ with the words taken from the sound rather than passed in.
// Waits out the line when asked to, which is why these are JASS: only a thread can wait.
function ow3_PlayDialogue takes force toForce, integer speakerType, playercolor color, sound soundHandle, integer timeType, real timeVal, boolean wait, boolean ping, real pingX, real pingY returns boolean
    local real seconds = RMaxBJ(timeVal, 0)
    call TryInitCinematicBehaviorBJ()
    set bj_lastTransmissionDuration = GetTransmissionDuration(soundHandle, timeType, seconds)
    set bj_lastPlayedSound = soundHandle
    if IsPlayerInForce(GetLocalPlayer(), toForce) then
        call SetCinematicSceneBJ(soundHandle, speakerType, color, GetLocalizedString(GetDialogueSpeakerNameKey(soundHandle)), GetLocalizedString(GetDialogueTextKey(soundHandle)), bj_lastTransmissionDuration + bj_TRANSMISSION_PORT_HANGTIME, bj_lastTransmissionDuration)
        if ping then
            call PingMinimap(pingX, pingY, bj_TRANSMISSION_PING_TIME)
        endif
    endif
    if wait and bj_lastTransmissionDuration > 0 then
        call WaitTransmissionDuration(soundHandle, timeType, seconds)
    endif
    return true
endfunction

// From a unit on the map: the sound plays from it, in its owner's colour.
function PlayDialogueFromSpeakerEx takes force toForce, unit speaker, integer speakerType, sound soundHandle, integer timeType, real timeVal, boolean wait returns boolean
    call AttachSoundToUnit(soundHandle, speaker)
    return ow3_PlayDialogue(toForce, speakerType, GetPlayerColor(GetOwningPlayer(speaker)), soundHandle, timeType, timeVal, wait, false, 0, 0)
endfunction

// From a unit TYPE and a place: the minimap is pinged there, unless there is no speaker (type 0).
function PlayDialogueFromSpeakerTypeEx takes force toForce, player fromPlayer, integer speakerType, location loc, sound soundHandle, integer timeType, real timeVal, boolean wait returns boolean
    return ow3_PlayDialogue(toForce, speakerType, GetPlayerColor(fromPlayer), soundHandle, timeType, timeVal, wait, speakerType != 0, GetLocationX(loc), GetLocationY(loc))
endfunction

// --- odds and ends ---------------------------------------------------------------------------
function SaveGameCheckPointBJ takes string mapSaveName, boolean doCheckpointHint returns nothing
    call SaveGameCheckpoint(mapSaveName, doCheckpointHint)
endfunction

// The GUI's music volume is a percent of the 0–127 scale the native takes.
function SetThematicMusicVolumeBJ takes real volumePercent returns nothing
    call SetThematicMusicVolume(PercentToInt(volumePercent, 127))
endfunction

// Whether the last object-field action (the *FieldBJ family below, BlzItemAdd/RemoveAbilityBJ)
// took: each leaves its native's answer in bj_lastInstObjFuncSuccessful.
function BlzIsLastInstanceObjectFunctionSuccessful takes nothing returns boolean
    return bj_lastInstObjFuncSuccessful
endfunction
`;
