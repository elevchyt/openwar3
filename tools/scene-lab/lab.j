//==================================================================================================
// @TITLE@: a map that plays scripted scenes on the ORIGINAL game and writes down what happens.
// tools/scene-lab/README.md says how to run it and what each log line means.
//
// Written for the 1.30.4 client (no later native is used). The marked lines and names are filled
// in by make-map.mjs; the scenes themselves are the lab's own tests.mjs.
//
// The field is a grid of ARENAS. Each plays one TEST at a time: a list of STEPS (put a unit down, give
// it an item, press it, order a spell ...), each at its own second. The lab looks at everybody in the
// arena ten times a second and writes down only what has CHANGED since the last look.
//   slots 0-11   the units the test puts down
//   slots 12-23  whoever turns up by himself: a summon, an illusion, a ward, a raised body
//==================================================================================================
globals
    constant integer LAB_VERSION = 3
    constant integer SLOTS = 24
    constant integer FREE = 12
    constant integer BAG = 6
    constant integer ARENAS = @ARENAS@
    constant integer COLS = @COLS@
    constant integer TESTS = @TESTS@
    constant real SPACING = @SPACING@
    constant real GRID_X = @GRIDX@
    constant real GRID_Y = @GRIDY@
    constant real REACH = 1690.0 // how far from its middle an arena looks for strangers
@OPS@
    player array gP
    timer gClock = null
    group gGroup = null
    rect gRect = null
    trigger gHurt = null

    // the tests, and the steps of all of them in one row
    integer tN = 0
    integer array tFirst
    integer array tCount
    real array tLen
    boolean array tAlone
    integer array tBuff
    integer array tBuffN
    integer sN = 0
    real array sT
    integer array sOp
    integer array sA
    integer array sB
    integer array sC
    real array sX
    real array sY
    string array sS
    integer bN = 0
    integer array bId

    integer qNext = 0
    boolean qAlone = false
    integer qDone = 0
    boolean allDone = false
    integer running = 0
    integer pollAt = 0
    integer pollTurn = 0

    // the arenas
    integer array aTest
    integer array aState
    integer array aStep
    real array aStart
    real array aLook
    real array aSlow
    real array aX
    real array aY
    item array aItem

    // the slots, and what each was last seen as
    unit array uU
    integer array uMask
    string array uStat
    string array uBuffs
    string array uBag
    integer array uOrd
    real array uLife
    real array uMana
    real array uPX
    real array uPY

    integer evA = 0
    integer evS = 0
    integer adoptA = 0
    integer logLines = 0
    integer logFile = 0
    real logNext = 0.0
    real freeze = 1000000.0 // when the clock of day stands still again
endglobals

//--------------------------------------------------------------------------------------------------
// the log
//--------------------------------------------------------------------------------------------------
function Now takes nothing returns real
    return TimerGetElapsed(gClock)
endfunction

function LogFlush takes nothing returns nothing
    local string n
    if logLines == 0 then
        return
    endif
    set logFile = logFile + 1
    set n = I2S(logFile)
    if logFile < 10 then
        set n = "00" + n
    elseif logFile < 100 then
        set n = "0" + n
    endif
    call PreloadGenEnd("@FILE@_" + n + ".txt")
    call PreloadGenClear()
    call PreloadGenStart()
    set logLines = 0
    set logNext = Now() + 20.0
endfunction

function Log takes string s returns nothing
    call Preload(s)
    set logLines = logLines + 1
    if logLines >= 400 then
        call LogFlush()
    endif
endfunction

function T1 takes real t returns string
    return R2SW(t, 1, 2)
endfunction

function LogA takes string kind, integer a, string rest returns nothing
    call Log(kind + "|" + I2S(aTest[a]) + "|" + T1(Now() - aStart[a]) + "|" + rest)
endfunction

function Say takes string s returns nothing
    call DisplayTimedTextToPlayer(Player(0), 0.0, 0.0, 25.0, s)
endfunction

function B2I takes boolean b returns integer
    if b then
        return 1
    endif
    return 0
endfunction

//--------------------------------------------------------------------------------------------------
// who is who
//--------------------------------------------------------------------------------------------------
function Who takes unit u returns string
    local integer d
    if u == null then
        return "-"
    endif
    set d = GetUnitUserData(u)
    if d > 0 then
        return I2S(ModuloInteger(d - 1, SLOTS))
    endif
    return "?"
endfunction

// The arena and slot of a unit in a running test (evA, evS); false when it is nobody's.
function Find takes unit u returns boolean
    local integer d
    if u == null then
        return false
    endif
    set d = GetUnitUserData(u)
    if d <= 0 then
        return false
    endif
    set evA = (d - 1) / SLOTS
    set evS = ModuloInteger(d - 1, SLOTS)
    return aState[evA] == 1 and uU[d - 1] == u
endfunction

function OwnerOf takes unit u returns integer
    return GetPlayerId(GetOwningPlayer(u))
endfunction

function Blank takes integer s returns nothing
    set uMask[s] = -1
    set uStat[s] = ""
    set uBuffs[s] = ""
    set uBag[s] = ""
    set uOrd[s] = 0
    set uLife[s] = -1.0
    set uMana[s] = -1.0
    set uPX[s] = 999999.0
    set uPY[s] = 0.0
endfunction

function Seat takes integer a, integer k, unit u returns nothing
    local integer s = a * SLOTS + k
    set uU[s] = u
    call Blank(s)
    call SetUnitUserData(u, s + 1)
    call TriggerRegisterUnitEvent(gHurt, u, EVENT_UNIT_DAMAGED)
endfunction

// A unit nobody put down: give it the next free slot and say what it is and where it stands.
function Adopt takes integer a, unit u, unit by returns nothing
    local integer k = FREE
    loop
        exitwhen k >= SLOTS
        exitwhen uU[a * SLOTS + k] == null
        set k = k + 1
    endloop
    if k >= SLOTS then
        return
    endif
    call Seat(a, k, u)
    call LogA("n", a, I2S(k) + "|" + I2S(GetUnitTypeId(u)) + "|" + Who(by) + "|" + I2S(OwnerOf(u)) + "|" + I2S(R2I(GetUnitX(u) - aX[a])) + "|" + I2S(R2I(GetUnitY(u) - aY[a])) + "|" + I2S(R2I(GetUnitFacing(u))))
endfunction

function AdoptEnum takes nothing returns nothing
    local unit u = GetEnumUnit()
    if GetUnitUserData(u) == 0 and GetUnitState(u, UNIT_STATE_LIFE) > 0.405 then
        call Adopt(adoptA, u, null)
    endif
    set u = null
endfunction

//--------------------------------------------------------------------------------------------------
// the look: what each unit of an arena is now, written down when it differs from the last look
//--------------------------------------------------------------------------------------------------
function MaskOf takes unit u returns integer
    local integer m = 0
    local player foe = gP[1]
    local player ally = gP[2]
    local integer o = OwnerOf(u)
    if o == 1 then
        set foe = gP[0]
    endif
    if GetUnitState(u, UNIT_STATE_LIFE) > 0.405 then
        set m = 1
    endif
    if IsUnitHidden(u) then
        set m = m + 2
    endif
    if BlzIsUnitInvulnerable(u) then
        set m = m + 4
    endif
    if IsUnitType(u, UNIT_TYPE_STUNNED) then
        set m = m + 8
    endif
    if IsUnitType(u, UNIT_TYPE_ETHEREAL) then
        set m = m + 16
    endif
    if IsUnitType(u, UNIT_TYPE_MAGIC_IMMUNE) then
        set m = m + 32
    endif
    if IsUnitType(u, UNIT_TYPE_SLEEPING) then
        set m = m + 64
    endif
    if IsUnitType(u, UNIT_TYPE_SNARED) then
        set m = m + 128
    endif
    if IsUnitType(u, UNIT_TYPE_POLYMORPHED) then
        set m = m + 256
    endif
    if IsUnitInvisible(u, foe) then
        set m = m + 512
    endif
    if IsUnitVisible(u, foe) then
        set m = m + 1024
    endif
    if IsUnitDetected(u, foe) then
        set m = m + 2048
    endif
    if IsUnitIllusion(u) then
        set m = m + 4096
    endif
    if IsUnitType(u, UNIT_TYPE_SUMMONED) then
        set m = m + 8192
    endif
    if o == 1 and IsUnitVisible(u, ally) then
        set m = m + 16384
    endif
    if IsUnitPaused(u) then
        set m = m + 32768
    endif
    set foe = null
    set ally = null
    return m
endfunction

function StatOf takes unit u returns string
    local string r = I2S(GetUnitTypeId(u)) + "|" + I2S(OwnerOf(u)) + "|" + I2S(R2I(GetUnitMoveSpeed(u) + 0.5)) + "|" + R2SW(BlzGetUnitArmor(u), 1, 1) + "|" + I2S(R2I(GetUnitState(u, UNIT_STATE_MAX_LIFE) + 0.5)) + "|" + I2S(R2I(GetUnitState(u, UNIT_STATE_MAX_MANA) + 0.5))
    if IsUnitType(u, UNIT_TYPE_HERO) then
        set r = r + "|" + I2S(GetHeroLevel(u)) + "|" + I2S(GetHeroXP(u)) + "|" + I2S(GetHeroStr(u, true)) + "|" + I2S(GetHeroAgi(u, true)) + "|" + I2S(GetHeroInt(u, true)) + "|" + I2S(GetHeroSkillPoints(u))
    endif
    return r
endfunction

function BuffsOf takes integer t, unit u returns string
    local integer i = tBuff[t]
    local integer last = tBuff[t] + tBuffN[t]
    local string r = ""
    loop
        exitwhen i >= last
        if GetUnitAbilityLevel(u, bId[i]) > 0 then
            set r = r + "|" + I2S(bId[i])
        endif
        set i = i + 1
    endloop
    return r
endfunction

function BagOf takes unit u returns string
    local integer i = 0
    local string r = ""
    local item it
    loop
        exitwhen i >= UnitInventorySize(u)
        set it = UnitItemInSlot(u, i)
        if it != null then
            set r = r + "|" + I2S(i) + ":" + I2S(GetItemTypeId(it)) + ":" + I2S(GetItemCharges(it))
        endif
        set i = i + 1
    endloop
    set it = null
    return r
endfunction

function LookAt takes integer a, integer k, boolean slow returns nothing
    local integer s = a * SLOTS + k
    local unit u = uU[s]
    local integer m
    local string r
    local real v
    local real w
    if GetUnitTypeId(u) == 0 then
        if uMask[s] != -2 then
            call LogA("g", a, I2S(k)) // taken off the map
            set uMask[s] = -2
        endif
        set u = null
        return
    endif
    set m = MaskOf(u)
    if m != uMask[s] then
        set uMask[s] = m
        call LogA("f", a, I2S(k) + "|" + I2S(m))
    endif
    set r = StatOf(u)
    if r != uStat[s] then
        set uStat[s] = r
        call LogA("s", a, I2S(k) + "|" + r)
    endif
    set r = BuffsOf(aTest[a], u)
    if r != uBuffs[s] then
        set uBuffs[s] = r
        call LogA("b", a, I2S(k) + r)
    endif
    if UnitInventorySize(u) > 0 then
        set r = BagOf(u)
        if r != uBag[s] then
            set uBag[s] = r
            call LogA("i", a, I2S(k) + r)
        endif
    endif
    set m = GetUnitCurrentOrder(u)
    if m != uOrd[s] then
        set uOrd[s] = m
        call LogA("o", a, I2S(k) + "|" + I2S(m))
    endif
    if slow then
        set v = GetUnitState(u, UNIT_STATE_LIFE)
        set w = GetUnitState(u, UNIT_STATE_MANA)
        if RAbsBJ(v - uLife[s]) >= 0.5 or RAbsBJ(w - uMana[s]) >= 0.5 then
            set uLife[s] = v
            set uMana[s] = w
            call LogA("l", a, I2S(k) + "|" + R2SW(v, 1, 1) + "|" + R2SW(w, 1, 1))
        endif
        set v = GetUnitX(u) - aX[a]
        set w = GetUnitY(u) - aY[a]
        if RAbsBJ(v - uPX[s]) + RAbsBJ(w - uPY[s]) >= 24.0 then
            set uPX[s] = v
            set uPY[s] = w
            call LogA("p", a, I2S(k) + "|" + I2S(R2I(v)) + "|" + I2S(R2I(w)))
        endif
    endif
    set u = null
endfunction

function Look takes integer a returns nothing
    local integer k = 0
    local boolean slow = Now() >= aSlow[a]
    if slow then
        set aSlow[a] = aSlow[a] + 1.0
    endif
    set adoptA = a
    call GroupEnumUnitsInRange(gGroup, aX[a], aY[a], REACH, null)
    call ForGroup(gGroup, function AdoptEnum)
    loop
        exitwhen k >= SLOTS
        if uU[a * SLOTS + k] != null then
            call LookAt(a, k, slow)
        endif
        set k = k + 1
    endloop
endfunction

//--------------------------------------------------------------------------------------------------
// the steps
//--------------------------------------------------------------------------------------------------
function ItemLine takes integer a, string what, integer i, boolean ok returns nothing
    call LogA("u", a, what + "|" + I2S(sA[i]) + "|" + I2S(sB[i]) + "|" + I2S(B2I(ok)))
endfunction

// The client keeps to NIGHT sight when the hour is set on a clock that already stands: it has to run
// into the day. So the clock runs a second and a half after each setting.
function SetHour takes real hour returns nothing
    call SetFloatGameState(GAME_STATE_TIME_OF_DAY, hour)
    call SuspendTimeOfDay(false)
    set freeze = Now() + 1.5
endfunction

function DropAll takes nothing returns nothing
    call RemoveItem(GetEnumItem())
endfunction

function LogGroundItem takes nothing returns nothing
    call LogA("G", adoptA, I2S(GetItemTypeId(GetEnumItem())) + "|" + I2S(GetItemCharges(GetEnumItem())) + "|" + I2S(R2I(GetItemX(GetEnumItem()) - aX[adoptA])) + "|" + I2S(R2I(GetItemY(GetEnumItem()) - aY[adoptA])))
endfunction

function StepUnit takes integer a, integer i returns nothing
    local integer pack = S2I(sS[i]) // his facing, and in the thousands his life (scenes.mjs, `packed`)
    local integer tough = ModuloInteger(pack / 1000, 2001) * 10
    local unit u = CreateUnit(gP[ModuloInteger(sC[i], 8)], sB[i], aX[a] + sX[i], aY[a] + sY[i], I2R(ModuloInteger(pack, 1000)))
    local integer flags = sC[i] / 8
    if u == null then
        call LogA("x", a, "no unit in slot " + I2S(sA[i]))
        return
    endif
    call Seat(a, sA[i], u)
    call SuspendHeroXP(u, true)
    call SetUnitUseFood(u, false)
    if ModuloInteger(flags, 2) == 1 then
        call UnitRemoveAbility(u, 'Aatk') // it strikes nobody
    endif
    if ModuloInteger(flags / 2, 2) == 1 then
        call IssueImmediateOrder(u, "holdposition")
    endif
    if ModuloInteger(flags / 4, 2) == 1 then
        call SetUnitState(u, UNIT_STATE_MANA, 0.0) // it casts when CAST fills it, and not before
    endif
    if tough > 0 then
        call BlzSetUnitMaxHP(u, tough)
    endif
    if pack >= 1000 then
        call SetUnitState(u, UNIT_STATE_LIFE, GetUnitState(u, UNIT_STATE_MAX_LIFE) * I2R(pack / 1000 / 2001) / 100.0)
    endif
    set u = null
endfunction

function StepItem takes integer a, integer i returns nothing
    local integer op = sOp[i]
    local unit u = uU[a * SLOTS + sA[i]]
    local item it = aItem[a * BAG + sB[i]]
    local real x = aX[a] + sX[i]
    local real y = aY[a] + sY[i]
    if op == OP_GIVE then
        set it = CreateItem(sC[i], GetUnitX(u), GetUnitY(u))
        set aItem[a * BAG + sB[i]] = it
        call ItemLine(a, "give", i, UnitAddItem(u, it))
    elseif op == OP_GROUND then
        set aItem[a * BAG + sB[i]] = CreateItem(sC[i], x, y)
    elseif op == OP_USE then
        call ItemLine(a, "use", i, UnitUseItem(u, it))
    elseif op == OP_USET then
        call ItemLine(a, "useon", i, UnitUseItemTarget(u, it, uU[a * SLOTS + sC[i]]))
    elseif op == OP_USEP then
        call ItemLine(a, "useat", i, UnitUseItemPoint(u, it, x, y))
    elseif op == OP_PICK then
        call ItemLine(a, "pick", i, IssueTargetOrder(u, "smart", it))
    elseif op == OP_DROP then
        call UnitRemoveItem(u, it)
    elseif op == OP_HAND then
        call ItemLine(a, "hand", i, UnitDropItemTarget(u, it, uU[a * SLOTS + sC[i]]))
    elseif op == OP_CHARGES then
        call SetItemCharges(it, sC[i])
    elseif op == OP_GONE then
        call RemoveItem(it)
    endif
    set u = null
    set it = null
endfunction

// Who may an ability be aimed at? Everybody put down is tried in turn, then a bare point, and each order
// taken back before it can go off.
function StepAims takes integer a, integer i returns nothing
    local unit u = uU[a * SLOTS + sA[i]]
    local string r = ""
    local integer k = 0
    loop
        exitwhen k > FREE
        call BlzEndUnitAbilityCooldown(u, sC[i])
        call SetUnitState(u, UNIT_STATE_MANA, GetUnitState(u, UNIT_STATE_MAX_MANA))
        if k == FREE then
            set r = r + I2S(B2I(IssuePointOrder(u, sS[i], GetUnitX(u) + 300.0, GetUnitY(u))))
            call IssueImmediateOrder(u, "stop")
        elseif uU[a * SLOTS + k] != null then
            set r = r + I2S(B2I(IssueTargetOrder(u, sS[i], uU[a * SLOTS + k])))
            call IssueImmediateOrder(u, "stop")
        else
            set r = r + "-"
        endif
        set k = k + 1
    endloop
    call LogA("y", a, I2S(sA[i]) + "|" + I2S(sC[i]) + "|" + r)
    set u = null
endfunction

// Every order id the engine has for an ability (852000 to 852700), given four ways; what he takes is written
// down as `<way><id>`: n at nobody, e at an enemy, f at a friend, g at the ground.
function StepAnswers takes integer a, integer i returns nothing
    local unit u = uU[a * SLOTS + sA[i]]
    local unit foe = uU[a * SLOTS + sB[i]]
    local unit friend = uU[a * SLOTS + R2I(sX[i])]
    local string r = ""
    local boolean ok
    local integer id = 852000
    local integer way = 0
    loop
        exitwhen id > 852700
        set way = 0
        loop
            exitwhen way > 3
            if way == 0 then
                set ok = IssueImmediateOrderById(u, id)
            elseif way == 1 then
                set ok = IssueTargetOrderById(u, id, foe)
            elseif way == 2 then
                set ok = IssueTargetOrderById(u, id, friend)
            else
                set ok = IssuePointOrderById(u, id, GetUnitX(u) + 300.0, GetUnitY(u))
            endif
            if ok then
                set r = r + " " + SubString("nefg", way, way + 1) + I2S(id)
                call IssueImmediateOrder(u, "stop")
                call BlzEndUnitAbilityCooldown(u, sC[i])
                call SetUnitState(u, UNIT_STATE_MANA, GetUnitState(u, UNIT_STATE_MAX_MANA))
                if StringLength(r) > 150 then
                    call LogA("w", a, I2S(sA[i]) + "|" + I2S(sC[i]) + "|" + r)
                    set r = ""
                endif
            endif
            set way = way + 1
        endloop
        set id = id + 1
    endloop
    call LogA("w", a, I2S(sA[i]) + "|" + I2S(sC[i]) + "|" + r)
    set u = null
    set foe = null
    set friend = null
endfunction

function StepOrder takes integer a, integer i returns nothing
    local unit u = uU[a * SLOTS + sA[i]]
    local boolean ok = false
    if sOp[i] >= OP_CAST and sOp[i] <= OP_CASTP then
        call BlzEndUnitAbilityCooldown(u, sC[i])
        call SetUnitState(u, UNIT_STATE_MANA, GetUnitState(u, UNIT_STATE_MAX_MANA))
    endif
    if sOp[i] == OP_CAST or sOp[i] == OP_ORDER then
        set ok = IssueImmediateOrder(u, sS[i])
    elseif sOp[i] == OP_CASTT or sOp[i] == OP_ORDERT then
        set ok = IssueTargetOrder(u, sS[i], uU[a * SLOTS + sB[i]])
    else
        set ok = IssuePointOrder(u, sS[i], aX[a] + sX[i], aY[a] + sY[i])
    endif
    call LogA("q", a, I2S(sA[i]) + "|" + sS[i] + "|" + I2S(B2I(ok)))
    set u = null
endfunction

function StepUnitState takes integer a, integer i returns nothing
    local integer op = sOp[i]
    local integer k = 0
    local unit u = uU[a * SLOTS + sA[i]]
    if op == OP_LIFE then
        call SetUnitState(u, UNIT_STATE_LIFE, sX[i])
    elseif op == OP_LIFEP then
        call SetUnitState(u, UNIT_STATE_LIFE, GetUnitState(u, UNIT_STATE_MAX_LIFE) * sX[i])
    elseif op == OP_MANAP then
        call SetUnitState(u, UNIT_STATE_MANA, GetUnitState(u, UNIT_STATE_MAX_MANA) * sX[i])
    elseif op == OP_ABIL then
        call UnitAddAbility(u, sB[i])
        if sC[i] > 1 then
            call SetUnitAbilityLevel(u, sB[i], sC[i])
        endif
    elseif op == OP_STRIP then
        call UnitRemoveAbility(u, sB[i])
    elseif op == OP_LEARN then
        loop
            exitwhen k >= sC[i]
            call SelectHeroSkill(u, sB[i])
            set k = k + 1
        endloop
    elseif op == OP_LEVEL then
        call SetHeroLevel(u, sB[i], false)
    elseif op == OP_TOUGH then
        call BlzSetUnitMaxHP(u, sB[i])
        call SetUnitState(u, UNIT_STATE_LIFE, I2R(sB[i]))
    elseif op == OP_DEEP then
        call BlzSetUnitMaxMana(u, sB[i])
        call SetUnitState(u, UNIT_STATE_MANA, I2R(sB[i]))
    elseif op == OP_DICE then
        call BlzSetUnitDiceNumber(u, 1, 0) // every blow the same: one die of one side
        call BlzSetUnitDiceSides(u, 1, 0)
    elseif op == OP_KILL then
        call KillUnit(u)
    elseif op == OP_PAUSE then
        call PauseUnit(u, sB[i] == 1)
    elseif op == OP_PLACE then
        call SetUnitPosition(u, aX[a] + sX[i], aY[a] + sY[i])
    elseif op == OP_HURT then
        call UnitDamageTarget(u, uU[a * SLOTS + sB[i]], sX[i], sC[i] == 0, false, ConvertAttackType(sC[i]), ConvertDamageType(R2I(sY[i])), WEAPON_TYPE_WHOKNOWS)
    elseif op == OP_REVIVE then
        call LogA("q", a, I2S(sA[i]) + "|revive|" + I2S(B2I(ReviveHero(u, aX[a] + sX[i], aY[a] + sY[i], false))))
    elseif op == OP_COOL then
        call LogA("c", a, I2S(sA[i]) + "|" + I2S(sB[i]) + "|" + T1(BlzGetUnitAbilityCooldownRemaining(u, sB[i])))
    elseif op == OP_EAT then
        call SetUnitUseFood(u, true) // everybody is put down eating nothing
    elseif op == OP_SKILL then
        call SetUnitAbilityLevel(u, sB[i], sC[i])
    elseif op == OP_DEADLINE then
        call UnitApplyTimedLife(u, 'BTLF', sX[i])
    endif
    set u = null
endfunction

function StepWorld takes integer a, integer i returns nothing
    local integer op = sOp[i]
    if op == OP_CORPSE then
        call CreateCorpse(gP[sC[i]], sB[i], aX[a] + sX[i], aY[a] + sY[i], 0.0)
    elseif op == OP_HOUR then
        call SetHour(sX[i])
    elseif op == OP_CLOCK then
        call SuspendTimeOfDay(sB[i] == 0)
        set freeze = 1000000.0
    elseif op == OP_TELL then
        call LogA("t", a, T1(GetFloatGameState(GAME_STATE_TIME_OF_DAY)) + "|" + I2S(GetPlayerState(gP[0], PLAYER_STATE_RESOURCE_GOLD)) + "|" + I2S(GetPlayerState(gP[0], PLAYER_STATE_RESOURCE_LUMBER)) + "|" + I2S(GetPlayerState(gP[0], PLAYER_STATE_RESOURCE_FOOD_USED)) + "|" + I2S(B2I(IsPointBlighted(aX[a] + sX[i], aY[a] + sY[i]))) + "|" + I2S(B2I(IsVisibleToPlayer(aX[a] + sX[i], aY[a] + sY[i], gP[0]))))
    elseif op == OP_TECH then
        call LogA("T", a, I2S(sB[i]) + "|" + I2S(GetPlayerTechCount(gP[0], sB[i], true)))
    elseif op == OP_ITEMS then
        set adoptA = a
        call SetRect(gRect, aX[a] - REACH, aY[a] - REACH, aX[a] + REACH, aY[a] + REACH)
        call EnumItemsInRect(gRect, null, function LogGroundItem)
    elseif op == OP_TREE then
        call CreateDestructable('LTlt', aX[a] + sX[i], aY[a] + sY[i], 270.0, 1.0, 0)
    elseif op == OP_HANDS then
        call PanCameraToTimedForPlayer(Player(0), aX[a] + sX[i], aY[a] + sY[i], 0.0)
        call DisplayTimedTextToPlayer(Player(0), 0.0, 0.0, 90.0, "|cffffcc00" + sS[i] + "|r")
    endif
endfunction

function DoStep takes integer a, integer i returns nothing
    local integer op = sOp[i]
    if op == OP_UNIT then
        call StepUnit(a, i)
    elseif op <= OP_LAST_ITEM then
        call StepItem(a, i)
    elseif op == OP_AIMS then
        call StepAims(a, i)
    elseif op == OP_ANSWERS then
        call StepAnswers(a, i)
    elseif op <= OP_LAST_ORDER then
        call StepOrder(a, i)
    elseif op <= OP_LAST_STATE then
        call StepUnitState(a, i)
    else
        call StepWorld(a, i)
    endif
endfunction

//--------------------------------------------------------------------------------------------------
// one test, from its first step to a clean field
//--------------------------------------------------------------------------------------------------
function StartTest takes integer a, integer t returns nothing
    local integer k = 0
    loop
        exitwhen k >= SLOTS
        set uU[a * SLOTS + k] = null
        call Blank(a * SLOTS + k)
        set k = k + 1
    endloop
    set aTest[a] = t
    set aStep[a] = tFirst[t]
    set aStart[a] = Now()
    set aLook[a] = Now()
    set aSlow[a] = Now()
    set aState[a] = 1
    set running = running + 1
    call LogA("A", a, I2S(a))
endfunction

function RemoveEnum takes nothing returns nothing
    call RemoveUnit(GetEnumUnit())
endfunction

function RemoveTree takes nothing returns nothing
    call RemoveDestructable(GetEnumDestructable())
endfunction

function EndTest takes integer a returns nothing
    local integer k = 0
    call LogA("Z", a, "")
    loop
        exitwhen k >= SLOTS
        if uU[a * SLOTS + k] != null then
            call RemoveUnit(uU[a * SLOTS + k])
            set uU[a * SLOTS + k] = null
        endif
        set k = k + 1
    endloop
    call GroupEnumUnitsInRange(gGroup, aX[a], aY[a], REACH, null)
    call ForGroup(gGroup, function RemoveEnum)
    call SetRect(gRect, aX[a] - REACH, aY[a] - REACH, aX[a] + REACH, aY[a] + REACH)
    call EnumItemsInRect(gRect, null, function DropAll)
    call EnumDestructablesInRect(gRect, null, function RemoveTree)
    call SetBlight(gP[0], aX[a], aY[a], REACH, false)
    if tAlone[aTest[a]] then
        call SetHour(12.0)
    endif
    set aState[a] = 2
    set aStart[a] = Now() // the field stands empty for two seconds
endfunction

function NextTest takes integer a returns nothing
    loop
        exitwhen qNext >= tN
        exitwhen tAlone[qNext] == qAlone
        set qNext = qNext + 1
    endloop
    if qNext < tN then
        if qAlone and running > 0 then
            return
        endif
        call StartTest(a, qNext)
        set qNext = qNext + 1
    elseif not qAlone and running == 0 then
        set qAlone = true // the ones that move the sun, or a player's research: one after another
        set qNext = 0
    endif
endfunction

function StepArena takes nothing returns nothing
    local integer a = pollAt
    local integer last
    if aState[a] == 1 then
        set last = tFirst[aTest[a]] + tCount[aTest[a]]
        loop
            exitwhen aStep[a] >= last
            exitwhen sT[aStep[a]] > Now() - aStart[a] + 0.001
            set aStep[a] = aStep[a] + 1
            call DoStep(a, aStep[a] - 1)
        endloop
        if Now() >= aLook[a] then
            set aLook[a] = aLook[a] + 0.1
            call Look(a)
        endif
        if Now() - aStart[a] >= tLen[aTest[a]] then
            call EndTest(a)
        endif
    elseif aState[a] == 2 then
        if Now() - aStart[a] >= 2.0 then
            set aState[a] = 0
            set running = running - 1
            set qDone = qDone + 1
        endif
    elseif not allDone then
        call NextTest(a)
    endif
endfunction

function Poll takes nothing returns nothing
    set pollAt = 0
    loop
        exitwhen pollAt >= ARENAS
        call ForForce(bj_FORCE_PLAYER[0], function StepArena) // each arena a thread of its own
        set pollAt = pollAt + 1
    endloop
    if Now() >= freeze then
        set freeze = 1000000.0
        call SuspendTimeOfDay(true)
    endif
    if logLines > 0 and Now() >= logNext then
        call LogFlush()
    endif
    if qDone >= tN and not allDone then
        set allDone = true
        call Log("END|" + T1(Now()) + "|" + I2S(qDone))
        call LogFlush()
        call Say("|cff20ff20@TITLE@ is finished.|r The logs are in CustomMapData, named @FILE@_001.txt and up. You can leave the game now.")
    endif
endfunction

function Progress takes nothing returns nothing
    if not allDone then
        call Say("@TITLE@: " + I2S(qDone) + " of " + I2S(tN) + " tests done, " + I2S(logFile) + " log files written.")
    endif
endfunction

//--------------------------------------------------------------------------------------------------
// what happens on the field
//--------------------------------------------------------------------------------------------------
function OnSpell takes string kind returns nothing
    local unit t = GetSpellTargetUnit()
    local string r
    if Find(GetTriggerUnit()) then
        set r = I2S(evS) + "|" + I2S(GetSpellAbilityId())
        if t != null then
            set r = r + "|" + Who(t)
        elseif GetSpellTargetX() != 0.0 or GetSpellTargetY() != 0.0 then
            set r = r + "|@" + I2S(R2I(GetSpellTargetX() - aX[evA])) + "," + I2S(R2I(GetSpellTargetY() - aY[evA]))
        else
            set r = r + "|-"
        endif
        call LogA(kind, evA, r)
    endif
    set t = null
endfunction

function OnChannel takes nothing returns nothing
    call OnSpell("C")
endfunction

function OnEffect takes nothing returns nothing
    call OnSpell("E")
endfunction

function OnEndCast takes nothing returns nothing
    call OnSpell("N")
endfunction

function OnAttacked takes nothing returns nothing
    if Find(GetTriggerUnit()) then
        call LogA("a", evA, Who(GetAttacker()) + "|" + I2S(evS))
    endif
endfunction

function OnHurt takes nothing returns nothing
    if GetEventDamage() != 0.0 and Find(GetTriggerUnit()) then
        call LogA("h", evA, Who(GetEventDamageSource()) + "|" + I2S(evS) + "|" + T1(GetEventDamage()))
    endif
endfunction

function OnDeath takes nothing returns nothing
    if Find(GetTriggerUnit()) then
        call LogA("d", evA, I2S(evS) + "|" + Who(GetKillingUnit()))
    endif
endfunction

function OnSummon takes nothing returns nothing
    if Find(GetSummoningUnit()) and GetUnitUserData(GetSummonedUnit()) == 0 then
        call Adopt(evA, GetSummonedUnit(), GetSummoningUnit())
    endif
endfunction

function OnBag takes string kind returns nothing
    if Find(GetTriggerUnit()) then
        call LogA("e", evA, kind + "|" + I2S(evS) + "|" + I2S(GetItemTypeId(GetManipulatedItem())) + "|" + I2S(GetItemCharges(GetManipulatedItem())))
    endif
endfunction

function OnPickUp takes nothing returns nothing
    call OnBag("pickup")
endfunction

function OnDrop takes nothing returns nothing
    call OnBag("drop")
endfunction

function OnUse takes nothing returns nothing
    call OnBag("use")
endfunction

function Hook takes playerunitevent e, code c returns nothing
    local trigger t = CreateTrigger()
    local integer i = 0
    loop
        exitwhen i > 4
        call TriggerRegisterPlayerUnitEvent(t, gP[i], e, null)
        set i = i + 1
    endloop
    call TriggerAddAction(t, c)
    set t = null
endfunction

// "-end" stops when what is running has finished.
function OnChat takes nothing returns nothing
    if GetEventPlayerChatString() == "-end" then
        set qNext = tN
        set qAlone = true
        set tN = qDone + running
        call Say("@TITLE@: stopping when the running tests end.")
    endif
endfunction

//--------------------------------------------------------------------------------------------------
// setting up
//--------------------------------------------------------------------------------------------------
function Test takes real len, boolean alone returns nothing
    set tFirst[tN] = sN
    set tCount[tN] = 0
    set tLen[tN] = len
    set tAlone[tN] = alone
    set tBuff[tN] = bN
    set tBuffN[tN] = 0
    set tN = tN + 1
endfunction

function Buff takes integer id returns nothing
    set bId[bN] = id
    set bN = bN + 1
    set tBuffN[tN - 1] = tBuffN[tN - 1] + 1
endfunction

function S takes real at, integer op, integer a, integer b, integer c, real x, real y, string s returns nothing
    set sT[sN] = at
    set sOp[sN] = op
    set sA[sN] = a
    set sB[sN] = b
    set sC[sN] = c
    set sX[sN] = x
    set sY[sN] = y
    set sS[sN] = s
    set sN = sN + 1
    set tCount[tN - 1] = tCount[tN - 1] + 1
endfunction

//@@TESTS@@

function Research takes player p returns nothing
//@@TECHS@@
endfunction

function Header takes nothing returns nothing
    local unit u = CreateUnit(gP[1], 'ogru', GRID_X, GRID_Y, 0.0)
    // 700 is the melee balance, 680 the custom one (docs/editions.md)
    call Log("LAB|" + I2S(LAB_VERSION) + "|gruntHp=" + I2S(R2I(GetUnitState(u, UNIT_STATE_MAX_LIFE))) + "|tests=" + I2S(tN) + "|steps=" + I2S(sN) + "|stamp=@STAMP@")
    call RemoveUnit(u)
    set u = null
endfunction

function Allies takes player p, player q, boolean on returns nothing
    call SetPlayerAlliance(p, q, ALLIANCE_PASSIVE, on)
    call SetPlayerAlliance(q, p, ALLIANCE_PASSIVE, on)
    call SetPlayerAlliance(p, q, ALLIANCE_SHARED_VISION, on)
    call SetPlayerAlliance(q, p, ALLIANCE_SHARED_VISION, on)
    // …and what lets an ally's scroll, rune and aura reach you: without this flag they stop at his own men
    call SetPlayerAlliance(p, q, ALLIANCE_SHARED_SPELLS, on)
    call SetPlayerAlliance(q, p, ALLIANCE_SHARED_SPELLS, on)
endfunction

function Begin takes nothing returns nothing
    local integer a = 0
    call DestroyTimer(GetExpiredTimer())
    set gClock = CreateTimer()
    call TimerStart(gClock, 1000000.0, false, null)
    call SuspendTimeOfDay(true)
    call PreloadGenClear()
    call PreloadGenStart()
    call Header()
    loop
        exitwhen a >= ARENAS
        set aX[a] = GRID_X + SPACING * ModuloInteger(a, COLS)
        set aY[a] = GRID_Y + SPACING * (a / COLS)
        set aState[a] = 0
        set a = a + 1
    endloop
    set gHurt = CreateTrigger()
    call TriggerAddAction(gHurt, function OnHurt)
    call Hook(EVENT_PLAYER_UNIT_SPELL_CHANNEL, function OnChannel)
    call Hook(EVENT_PLAYER_UNIT_SPELL_EFFECT, function OnEffect)
    call Hook(EVENT_PLAYER_UNIT_SPELL_ENDCAST, function OnEndCast)
    call Hook(EVENT_PLAYER_UNIT_ATTACKED, function OnAttacked)
    call Hook(EVENT_PLAYER_UNIT_DEATH, function OnDeath)
    call Hook(EVENT_PLAYER_UNIT_SUMMON, function OnSummon)
    call Hook(EVENT_PLAYER_UNIT_PICKUP_ITEM, function OnPickUp)
    call Hook(EVENT_PLAYER_UNIT_DROP_ITEM, function OnDrop)
    call Hook(EVENT_PLAYER_UNIT_USE_ITEM, function OnUse)
    call TimerStart(CreateTimer(), 0.05, true, function Poll)
    call TimerStart(CreateTimer(), 30.0, true, function Progress)
    call Say("|cffffcc00@TITLE@|r: " + I2S(tN) + " tests, about @MINUTES@ minutes. Leave it running; nothing needs doing. Type -end to stop early.")
endfunction

function main takes nothing returns nothing
    local trigger t = CreateTrigger()
    call SetCameraBounds(@CAMERA@)
    call SetDayNightModels("Environment\\DNC\\DNCLordaeron\\DNCLordaeronTerrain\\DNCLordaeronTerrain.mdl", "Environment\\DNC\\DNCLordaeron\\DNCLordaeronUnit\\DNCLordaeronUnit.mdl")
    call NewSoundEnvironment("Default")
    call InitBlizzard()
    set gP[0] = Player(0)
    set gP[1] = Player(1)
    set gP[2] = Player(2)
    set gP[3] = Player(PLAYER_NEUTRAL_AGGRESSIVE)
    set gP[4] = Player(PLAYER_NEUTRAL_PASSIVE)
    set gGroup = CreateGroup()
    set gRect = Rect(0.0, 0.0, 1.0, 1.0)
    call SetFloatGameState(GAME_STATE_TIME_OF_DAY, 12.0)
    call Allies(gP[0], gP[2], true)
    call Allies(gP[0], gP[1], false)
    call Allies(gP[1], gP[2], false)
    call FogMaskEnable(false)
    call Research(gP[0])
    call Research(gP[1])
    call Research(gP[2])
    call SetPlayerState(gP[0], PLAYER_STATE_RESOURCE_GOLD, 1000)
    call SetPlayerState(gP[0], PLAYER_STATE_RESOURCE_LUMBER, 1000)
    call TriggerRegisterPlayerChatEvent(t, Player(0), "-", false)
    call TriggerAddAction(t, function OnChat)
    call SetCameraPosition(0.0, 0.0)
//@@CALLTESTS@@
    call TimerStart(CreateTimer(), 2.0, false, function Begin)
    set t = null
endfunction

function config takes nothing returns nothing
    local integer i = 0
    call SetMapName("@TITLE@")
    call SetMapDescription("Plays scripted scenes, and writes what happened to CustomMapData.")
    call SetPlayers(3)
    call SetTeams(3)
    call SetGamePlacement(MAP_PLACEMENT_FIXED)
    loop
        exitwhen i > 2
        call DefineStartLocation(i, 512.0 * (i - 1), 0.0)
        call SetPlayerStartLocation(Player(i), i)
        call ForcePlayerStartLocation(Player(i), i)
        call SetPlayerColor(Player(i), ConvertPlayerColor(i))
        call SetPlayerRacePreference(Player(i), RACE_PREF_HUMAN)
        call SetPlayerRaceSelectable(Player(i), false)
        call SetPlayerController(Player(i), MAP_CONTROL_COMPUTER)
        call SetPlayerTeam(Player(i), i)
        set i = i + 1
    endloop
    call SetPlayerController(Player(0), MAP_CONTROL_USER)
endfunction
