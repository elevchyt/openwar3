//==================================================================================================
// CREEP LAB: a map that watches the ORIGINAL game's own casters and writes down what they do.
// tools/creep-lab/README.md says how to run it and what each log line means.
//
// Written for the 1.30.4 client (no later native is used). The marked lines and names are filled
// in by make-map.mjs from the install's own tables.
//
// The field is a grid of ARENAS. Each arena plays one JOB (a caster, with one ability or all of
// them) through one SCENARIO at a time, then takes the next pair off the queue.
//   slot 0      the caster being watched
//   slots 1-2   its two friends (an Ogre Warrior and a Forest Troll Berserker)
//   slots 3-9   the enemy, player 1's
//   slots 10-17 a CAMP off a melee map, which is a job of its own kind: every member is watched
//==================================================================================================
globals
    constant integer LAB_VERSION = 4
    constant boolean PLACES = @PLACES@ // log where everybody stands, once a second (make-map.mjs --places)
    constant boolean BLOWS = @BLOWS@ // log every blow of an arena, thrown and landed (make-map.mjs --blows)
    constant integer SLOTS = 20
    constant integer CAMP = 10
    constant integer CAMP_END = 18
    constant integer ARENAS = @ARENAS@
    constant integer COLS = @COLS@
    constant integer JOBS = @JOBS@
    constant integer PHASES = @PHASES@
    constant integer PAIRS = @PAIRS@
    constant real SPACING = @SPACING@
    constant real GRID_X = @GRIDX@
    constant real GRID_Y = @GRIDY@
    constant integer SCENES = 15
    constant integer SC_REST = 0
    constant integer SC_NEAR = 1
    constant integer SC_SOLO = 2
    constant integer SC_ONE = 3
    constant integer SC_TWO = 4
    constant integer SC_THREE = 5
    constant integer SC_CROWD = 6
    constant integer SC_HERO = 7
    constant integer SC_MAGES = 8
    constant integer SC_SUMMON = 9
    constant integer SC_BUFFED = 10
    constant integer SC_AIR = 11
    constant integer SC_CORPSES = 12
    constant integer SC_WEAK = 13
    constant integer SC_CONTROL = 14
    // …and what a camp is met with
    constant integer CS_WALK = 0
    constant integer CS_HUMAN = 1
    constant integer CS_ORC = 2
    constant integer CS_ELF = 3
    constant integer CS_UNDEAD = 4
    constant integer CS_ARMY = 5
    constant integer CS_PULL = 6
    constant integer CS_MIX = 7 // a Raider, Abomination, Huntress, Tauren, Knight, Footman and Rifleman
    // what plays a phase (phOwner): creeps, the computer player, a camp by day, a camp by night
    constant integer BY_CPU = 1
    constant integer BY_CAMP = 2
    constant integer BY_CAMP_NIGHT = 3

    player pFoe = null
    player pCpu = null
    player pCreep = null
    timer gClock = null
    group gGroup = null
    rect gRect = null

    // the jobs, filled by the generated AddJobs functions
    integer jN = 0
    integer array jPhase
    integer array jUnit
    integer array jAbil
    string array jOrder
    integer array jStrip
    integer array jStripN
    integer array sStrip
    integer sN = 0
    // a camp job: its members are mT[jCamp] … in a row, jCampN of them (0: not a camp)
    integer array jCamp
    integer array jCampN
    integer array mT
    real array mX
    real array mY
    real array mF
    boolean array mCamp
    integer mN = 0

    // the phases
    integer array phFirst
    integer array phCount
    integer array phOwner
    boolean array phTech
    boolean array phNatural
    boolean array phScene
    string array phName
    integer qPhase = 1
    integer qScene = 0
    integer qJob = 0
    integer qTaken = 0
    integer qDone = 0
    boolean qEmpty = false
    boolean allDone = false
    integer openPhase = 0
    integer running = 0

    // the arenas
    integer array aJob
    integer array aScene
    integer array aState
    real array aStart
    real array aEnd
    real array aFight
    real array aNextA
    real array aNextB
    real array aNextC
    real array aX
    real array aY
    integer array aCasts
    integer array aHits
    integer array aFalls
    integer array aMinor
    integer array aLastOrd
    integer array aForm
    integer array aStep
    real array aMana
    boolean array aSpell
    destructable array aTree

    // the slots
    unit array uU
    integer array uT
    real array uX
    real array uY
    real array uBack
    unit array uBody
    unit array uV
    real array uSwing
    real array uStruck
    // when each camp member (a * 64 + member * 8 + foe) was last swung at by each of the party
    real array hitBy
    integer array uOrd
    integer evSlot = 0

    // helpers that cast one spell and are taken away
    unit array dU
    real array dT
    integer dHead = 0
    integer dTail = 0

    trigger gHurt = null // BLOWS: somebody took damage
    integer pollAt = 0
    integer logLines = 0
    integer logFile = 0
    real logNext = 0.0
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
    call PreloadGenEnd("CreepLab_" + n + ".txt")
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
    call Log(kind + "|" + I2S(a) + "|" + I2S(aJob[a]) + "|" + I2S(aScene[a]) + "|" + T1(Now() - aStart[a]) + "|" + rest)
endfunction

function Say takes string s returns nothing
    call DisplayTimedTextToPlayer(Player(0), 0.0, 0.0, 25.0, s)
endfunction

//--------------------------------------------------------------------------------------------------
// reading a unit
//--------------------------------------------------------------------------------------------------
function Alive takes unit u returns boolean
    return u != null and GetUnitTypeId(u) != 0 and GetUnitState(u, UNIT_STATE_LIFE) > 0.405
endfunction

function Pct takes unit u, unitstate now, unitstate top returns integer
    if GetUnitState(u, top) <= 0.0 then
        return -1
    endif
    return R2I(100.0 * GetUnitState(u, now) / GetUnitState(u, top) + 0.5)
endfunction

function HpPct takes unit u returns integer
    return Pct(u, UNIT_STATE_LIFE, UNIT_STATE_MAX_LIFE)
endfunction

function SetHpPct takes unit u, real pct returns nothing
    call SetUnitState(u, UNIT_STATE_LIFE, GetUnitState(u, UNIT_STATE_MAX_LIFE) * pct / 100.0)
endfunction

function FillMana takes unit u returns nothing
    call SetUnitState(u, UNIT_STATE_MANA, GetUnitState(u, UNIT_STATE_MAX_MANA))
endfunction

// how many living slots from..to of arena `a` stand within r of a point
function CountNear takes integer a, integer from, integer to, real x, real y, real r returns integer
    local integer i = a * SLOTS + from
    local integer last = a * SLOTS + to
    local integer n = 0
    local real dx
    local real dy
    loop
        exitwhen i > last
        if Alive(uU[i]) then
            set dx = GetUnitX(uU[i]) - x
            set dy = GetUnitY(uU[i]) - y
            if dx * dx + dy * dy <= r * r then
                set n = n + 1
            endif
        endif
        set i = i + 1
    endloop
    return n
endfunction

//--------------------------------------------------------------------------------------------------
// helpers: a hidden-hand caster that lays one buff on somebody, then goes
//--------------------------------------------------------------------------------------------------
function Helper takes real x, real y, integer abil, string order, unit target returns nothing
    local unit d = CreateUnit(pFoe, 'hsor', x, y, 270.0)
    call UnitRemoveAbility(d, 'Aslo')
    call UnitRemoveAbility(d, 'Aivs')
    call UnitRemoveAbility(d, 'Aply')
    call UnitAddAbility(d, 'Aloc')
    call SetUnitInvulnerable(d, true)
    call SetUnitPathing(d, false)
    call UnitAddAbility(d, abil)
    call FillMana(d)
    if target == null then
        call IssueImmediateOrder(d, order)
    else
        call IssueTargetOrder(d, order, target)
    endif
    set dU[dTail] = d
    set dT[dTail] = Now() + 1.6
    set dTail = dTail + 1
    if dTail >= 8000 then
        set dTail = 0
    endif
    set d = null
endfunction

function HelpersGo takes nothing returns nothing
    loop
        exitwhen dHead == dTail
        exitwhen dT[dHead] > Now()
        call RemoveUnit(dU[dHead])
        set dU[dHead] = null
        set dHead = dHead + 1
        if dHead >= 8000 then
            set dHead = 0
        endif
    endloop
endfunction

//--------------------------------------------------------------------------------------------------
// putting a slot on the field
//--------------------------------------------------------------------------------------------------
function CasterOwner takes integer a returns player
    if phOwner[jPhase[aJob[a]]] == 0 then
        return pCreep
    endif
    return pCpu
endfunction

function StripFodder takes unit u returns nothing
    call UnitRemoveAbility(u, 'Adef')
    call UnitRemoveAbility(u, 'Aslo')
    call UnitRemoveAbility(u, 'Aivs')
    call UnitRemoveAbility(u, 'Aply')
    call UnitRemoveAbility(u, 'Ahar')
    call UnitRemoveAbility(u, 'Amil')
    call UnitRemoveAbility(u, 'Ahrp')
endfunction

// A unit without the ability its job tests: a game version whose tables are not the ones the map
// was made from (a balance patch swapped a creep's spells). It loses every other tested ability and
// is given the one it should have had; the X line says so.
function Graft takes integer a, unit u, integer abil returns nothing
    local integer i = 0
    loop
        exitwhen i >= jN
        if jAbil[i] != 0 and jAbil[i] != abil then
            call UnitRemoveAbility(u, jAbil[i])
        endif
        set i = i + 1
    endloop
    if UnitAddAbility(u, abil) then
        call SetUnitAbilityLevel(u, abil, 3)
        call LogA("X", a, "ability added")
    else
        call LogA("X", a, "ability missing")
    endif
endfunction

function SpawnSlot takes integer a, integer k returns nothing
    local integer s = a * SLOTS + k
    local integer j = aJob[a]
    local integer i
    local unit u
    if uT[s] == 0 then
        return
    endif
    if k <= 2 then
        set u = CreateUnit(CasterOwner(a), uT[s], uX[s], uY[s], 270.0)
    else
        set u = CreateUnit(pFoe, uT[s], uX[s], uY[s], 90.0)
        call StripFodder(u)
    endif
    set uU[s] = u
    set uBack[s] = -1.0
    set uSwing[s] = 0.0
    set uStruck[s] = 0.0
    if u == null then
        call LogA("X", a, "no unit in slot " + I2S(k))
        return
    endif
    call SetUnitUserData(u, s + 1)
    if BLOWS then
        call TriggerRegisterUnitEvent(gHurt, u, EVENT_UNIT_DAMAGED)
    endif
    if k == 0 then
        if IsUnitType(u, UNIT_TYPE_HERO) then
            call SetHeroLevel(u, 10, false)
            if jAbil[j] != 0 then
                call SelectHeroSkill(u, jAbil[j])
                call SelectHeroSkill(u, jAbil[j])
                call SelectHeroSkill(u, jAbil[j])
            endif
        endif
        set i = 0
        loop
            exitwhen i >= jStripN[j]
            call UnitRemoveAbility(u, sStrip[jStrip[j] + i])
            set i = i + 1
        endloop
        if jAbil[j] != 0 and GetUnitAbilityLevel(u, jAbil[j]) == 0 then
            call Graft(a, u, jAbil[j])
        endif
        call FillMana(u)
        if aScene[a] == SC_WEAK then
            call SetHpPct(u, 25.0)
        elseif aScene[a] == SC_REST then
            call SetHpPct(u, 60.0)
        endif
        set aMana[a] = GetUnitState(u, UNIT_STATE_MANA)
        set aForm[a] = uT[s]
        set aLastOrd[a] = 0
    elseif k <= 2 then
        if aScene[a] == SC_REST then
            call SetHpPct(u, 50.0)
        endif
    else
        if IsUnitType(u, UNIT_TYPE_HERO) then
            call SetHeroLevel(u, 5, false)
        endif
        call FillMana(u)
        if aScene[a] != SC_NEAR then
            call IssuePointOrder(u, "attack", aX[a], aY[a])
        endif
    endif
    set u = null
endfunction

function Foe takes integer a, integer k, integer typ, real dx, real dy returns nothing
    local integer s = a * SLOTS + k
    set uT[s] = typ
    set uX[s] = aX[a] + dx
    set uY[s] = aY[a] + dy
endfunction

function LayOut takes integer a returns nothing
    local integer c = aScene[a]
    local integer i = 0
    loop
        exitwhen i >= SLOTS
        set uT[a * SLOTS + i] = 0
        set uU[a * SLOTS + i] = null
        set uBody[a * SLOTS + i] = null
        set uBack[a * SLOTS + i] = -1.0
        set i = i + 1
    endloop
    call Foe(a, 0, jUnit[aJob[a]], 0.0, 0.0)
    if c != SC_SOLO then
        call Foe(a, 1, 'nogr', -150.0, -70.0)
        call Foe(a, 2, 'nftb', 150.0, -20.0)
    endif
    if c == SC_NEAR then
        call Foe(a, 3, 'hpea', -60.0, -680.0)
        call Foe(a, 4, 'hpea', 60.0, -680.0)
    elseif c == SC_SOLO or c == SC_ONE then
        call Foe(a, 3, 'hfoo', 0.0, -700.0)
    elseif c == SC_TWO or c == SC_BUFFED or c == SC_CORPSES or c == SC_WEAK then
        call Foe(a, 3, 'hfoo', -60.0, -700.0)
        call Foe(a, 4, 'hfoo', 60.0, -700.0)
    elseif c == SC_THREE then
        call Foe(a, 3, 'hfoo', -100.0, -700.0)
        call Foe(a, 4, 'hfoo', 0.0, -700.0)
        call Foe(a, 5, 'hfoo', 100.0, -700.0)
    elseif c == SC_CROWD then
        call Foe(a, 3, 'hfoo', -150.0, -700.0)
        call Foe(a, 4, 'hfoo', -50.0, -700.0)
        call Foe(a, 5, 'hfoo', 50.0, -700.0)
        call Foe(a, 6, 'hfoo', 150.0, -700.0)
        call Foe(a, 7, 'hrif', -100.0, -800.0)
        call Foe(a, 8, 'hrif', 0.0, -800.0)
        call Foe(a, 9, 'hrif', 100.0, -800.0)
    elseif c == SC_HERO then
        call Foe(a, 3, 'Hpal', 0.0, -700.0)
        call Foe(a, 4, 'hfoo', -100.0, -700.0)
        call Foe(a, 5, 'hfoo', 100.0, -700.0)
        call Foe(a, 6, 'hrif', 0.0, -800.0)
    elseif c == SC_MAGES or c == SC_CONTROL then
        call Foe(a, 3, 'hsor', -50.0, -800.0)
        call Foe(a, 4, 'hsor', 50.0, -800.0)
        call Foe(a, 5, 'hfoo', -60.0, -700.0)
        call Foe(a, 6, 'hfoo', 60.0, -700.0)
    elseif c == SC_SUMMON then
        call Foe(a, 3, 'hfoo', 0.0, -700.0)
        call Foe(a, 4, 'hrif', 0.0, -800.0)
    elseif c == SC_AIR then
        call Foe(a, 3, 'hgry', -100.0, -800.0)
        call Foe(a, 4, 'hgry', 100.0, -800.0)
        call Foe(a, 5, 'hfoo', 0.0, -700.0)
    endif
endfunction

function Corpses takes integer a, integer n returns nothing
    loop
        exitwhen n <= 0
        call CreateCorpse(pFoe, 'hfoo', aX[a] - 250.0 + 100.0 * n, aY[a] - 200.0, 0.0)
        set n = n - 1
    endloop
endfunction

function RegrowTrees takes integer a returns nothing
    local integer i = 0
    loop
        exitwhen i >= 5
        if GetDestructableLife(aTree[a * 5 + i]) < 1.0 then
            call DestructableRestoreLife(aTree[a * 5 + i], GetDestructableMaxLife(aTree[a * 5 + i]), false)
        endif
        set i = i + 1
    endloop
endfunction

//--------------------------------------------------------------------------------------------------
// a camp off a melee map: laid out as the map has it, met by a creeping party
//--------------------------------------------------------------------------------------------------
function Party takes integer a, integer k, integer typ, integer level, real dx, real dy returns nothing
    local unit u = CreateUnit(pFoe, typ, aX[a] + dx, aY[a] - 1000.0 + dy, 90.0)
    set uU[a * SLOTS + k] = u
    call SetUnitUserData(u, a * SLOTS + k + 1)
    call StripFodder(u)
    if level > 1 then
        call SetHeroLevel(u, level, false)
    endif
    if typ == 'osw1' then
        call UnitAddType(u, UNIT_TYPE_SUMMONED)
        call UnitApplyTimedLife(u, 'BFig', 60.0)
    endif
    set u = null
endfunction

function CampStart takes integer a returns nothing
    local integer j = aJob[a]
    local integer c = aScene[a]
    local integer i = 0
    local integer s
    local integer m
    loop
        exitwhen i >= SLOTS
        set s = a * SLOTS + i
        set uT[s] = 0
        set uU[s] = null
        set uBody[s] = null
        set uBack[s] = -1.0
        set uV[s] = null
        set uOrd[s] = 0
        set uSwing[s] = 0.0
        set uStruck[s] = 0.0
        set i = i + 1
    endloop
    set i = 0
    loop
        exitwhen i >= 64
        set hitBy[a * 64 + i] = -100.0
        set i = i + 1
    endloop
    set i = 0
    loop
        exitwhen i >= jCampN[j]
        set s = a * SLOTS + CAMP + i
        set m = jCamp[j] + i
        set uX[s] = aX[a] + mX[m]
        set uY[s] = aY[a] + mY[m]
        set uU[s] = CreateUnit(pCreep, mT[m], uX[s], uY[s], mF[m])
        call SetUnitUserData(uU[s], s + 1)
        // the editor writes this line for a creep set to "Camp"
        if mCamp[m] then
            call SetUnitAcquireRange(uU[s], 200.0)
        endif
        set i = i + 1
    endloop
    if c == CS_WALK then
        call Party(a, 3, 'hfoo', 1, 0.0, 0.0)
        call IssuePointOrder(uU[a * SLOTS + 3], "move", aX[a], aY[a])
        return
    elseif c == CS_HUMAN then
        call Party(a, 3, 'Hamg', 1, 0.0, -150.0)
        call Party(a, 4, 'hfoo', 1, -120.0, 0.0)
        call Party(a, 5, 'hfoo', 1, -40.0, 0.0)
        call Party(a, 6, 'hfoo', 1, 40.0, 0.0)
        call Party(a, 7, 'hfoo', 1, 120.0, 0.0)
    elseif c == CS_ORC then
        call Party(a, 3, 'Ofar', 2, 0.0, -150.0)
        call Party(a, 4, 'osw1', 1, -60.0, 60.0)
        call Party(a, 5, 'osw1', 1, 60.0, 60.0)
        call Party(a, 6, 'ogru', 1, -100.0, 0.0)
        call Party(a, 7, 'ogru', 1, 0.0, 0.0)
        call Party(a, 8, 'ogru', 1, 100.0, 0.0)
    elseif c == CS_ELF then
        call Party(a, 3, 'Edem', 2, 0.0, 60.0)
        call Party(a, 4, 'earc', 1, -120.0, -100.0)
        call Party(a, 5, 'earc', 1, -40.0, -100.0)
        call Party(a, 6, 'earc', 1, 40.0, -100.0)
        call Party(a, 7, 'earc', 1, 120.0, -100.0)
    elseif c == CS_UNDEAD then
        call Party(a, 3, 'Udea', 2, 0.0, -100.0)
        call Party(a, 4, 'ugho', 1, -120.0, 0.0)
        call Party(a, 5, 'ugho', 1, -40.0, 0.0)
        call Party(a, 6, 'ugho', 1, 40.0, 0.0)
        call Party(a, 7, 'ugho', 1, 120.0, 0.0)
    elseif c == CS_ARMY then
        call Party(a, 3, 'Hpal', 4, 0.0, 0.0)
        call Party(a, 4, 'hkni', 1, -120.0, 0.0)
        call Party(a, 5, 'hkni', 1, 120.0, 0.0)
        call Party(a, 6, 'hrif', 1, -60.0, -120.0)
        call Party(a, 7, 'hrif', 1, 60.0, -120.0)
        call Party(a, 8, 'hsor', 1, 0.0, -200.0)
    elseif c == CS_PULL then
        call Party(a, 3, 'Obla', 3, 0.0, 0.0)
    elseif c == CS_MIX then
        call Party(a, 3, 'orai', 1, -150.0, 0.0)
        call Party(a, 4, 'uabo', 1, -90.0, 80.0)
        call Party(a, 5, 'esen', 1, -30.0, 0.0)
        call Party(a, 6, 'otau', 1, 30.0, 80.0)
        call Party(a, 7, 'hkni', 1, 90.0, 0.0)
        call Party(a, 8, 'hfoo', 1, 150.0, 80.0)
        call Party(a, 9, 'hrif', 1, 0.0, -120.0)
    endif
    set aNextA[a] = Now()
endfunction

// where slots `from` up to `to` stand, off the middle of the arena, and their life
function Places takes integer a, integer from, integer to returns nothing
    local string g = ""
    local unit u
    loop
        exitwhen from >= to
        set u = uU[a * SLOTS + from]
        if Alive(u) then
            set g = g + " " + I2S(from) + ":" + I2S(R2I(GetUnitX(u) - aX[a])) + ":" + I2S(R2I(GetUnitY(u) - aY[a])) + ":" + I2S(HpPct(u))
        endif
        set from = from + 1
    endloop
    call LogA("W", a, g)
    set u = null
endfunction

function CampPoll takes integer a returns nothing
    local integer s = a * SLOTS
    local integer k = CAMP
    local integer o
    local integer living = 0
    local string g = ""
    local unit u
    local boolean leave = aScene[a] == CS_PULL and aFight[a] >= 0.0 and Now() - aStart[a] > aFight[a] + 4.0
    // each member: where it stands, what it is at, its life; asleep is a "z"
    loop
        exitwhen k >= CAMP_END
        set u = uU[s + k]
        if Alive(u) then
            set living = living + 1
            set o = GetUnitCurrentOrder(u)
            if o != uOrd[s + k] then
                set uOrd[s + k] = o
                if o != 0 and o != 851971 and o != 851972 and o != 851983 and o != 851986 then
                    call LogA("O", a, I2S(o) + "|" + OrderId2String(o) + "|" + I2S(k))
                endif
            endif
            if Now() >= aNextB[a] then
                set g = g + " " + I2S(k) + ":" + I2S(R2I(SquareRoot((GetUnitX(u) - uX[s + k]) * (GetUnitX(u) - uX[s + k]) + (GetUnitY(u) - uY[s + k]) * (GetUnitY(u) - uY[s + k])))) + ":" + I2S(o) + ":" + I2S(HpPct(u))
                if UnitIsSleeping(u) then
                    set g = g + "z"
                endif
            endif
        endif
        set k = k + 1
    endloop
    if Now() >= aNextB[a] then
        set aNextB[a] = Now() + 1.0
        if g != "" then
            if PLACES then
                call Places(a, 3, CAMP)
                call Places(a, CAMP, CAMP_END)
            endif
            call LogA("G", a, I2S(R2I(SquareRoot((GetUnitX(uU[s + 3]) - aX[a]) * (GetUnitX(uU[s + 3]) - aX[a]) + (GetUnitY(uU[s + 3]) - aY[a]) * (GetUnitY(uU[s + 3]) - aY[a])))) + "|" + g)
        endif
    endif
    if living == 0 and aEnd[a] > Now() + 1.0 then
        set aEnd[a] = Now() + 1.0
    endif
    // the party: it does not die, it fights on, and in the pull it leaves four seconds in
    set k = 3
    loop
        exitwhen k >= CAMP
        set u = uU[s + k]
        if Alive(u) then
            if HpPct(u) < 25 then
                call SetHpPct(u, 100.0)
            endif
            if leave and aStep[a] == 0 then
                call IssuePointOrder(u, "move", aX[a], aY[a] - 1450.0)
                set aStep[a] = 1
                call LogA("K", a, "leave|1")
            elseif aScene[a] != CS_WALK and aStep[a] == 0 and Now() >= aNextA[a] and GetUnitCurrentOrder(u) == 0 then
                call IssuePointOrder(u, "attack", aX[a], aY[a])
            endif
        endif
        set k = k + 1
    endloop
    if Now() >= aNextA[a] then
        set aNextA[a] = Now() + 2.0
    endif
    set u = null
endfunction

//--------------------------------------------------------------------------------------------------
// the queue: phase by phase, scenario by scenario, job by job
//--------------------------------------------------------------------------------------------------
function OpenPhase takes integer p returns nothing
    set openPhase = p
    if phTech[p] and phOwner[p] == 0 then
        call ExecuteFunc("ResearchCreeps")
    endif
    // noon for good, or midnight for the camps that are to be asleep
    if phOwner[p] == BY_CAMP_NIGHT then
        call SetFloatGameState(GAME_STATE_TIME_OF_DAY, 0.0)
    else
        call SetFloatGameState(GAME_STATE_TIME_OF_DAY, 12.0)
    endif
    call Log("P|" + I2S(p) + "|" + T1(Now()) + "|" + phName[p])
    call Say("|cffffcc00Creep Lab|r: phase " + I2S(p) + " of " + I2S(PHASES) + " (" + phName[p] + ")")
endfunction

// Move the queue's head onto a pair that exists. False when there is none left.
function QueueSettle takes nothing returns boolean
    loop
        exitwhen qPhase > PHASES
        if qScene < SCENES and phScene[qPhase * SCENES + qScene] and qJob < phCount[qPhase] then
            return true
        endif
        set qJob = 0
        set qScene = qScene + 1
        if qScene >= SCENES then
            set qScene = 0
            set qPhase = qPhase + 1
        endif
    endloop
    return false
endfunction

function StartArena takes integer a returns nothing
    local integer k = 0
    local real len = 26.0
    if not QueueSettle() then
        set qEmpty = true
        return
    endif
    // a phase may change what the creeps have researched, so it waits for the one before to end
    if qPhase != openPhase then
        if running > 0 then
            return
        endif
        call OpenPhase(qPhase)
    endif
    set aJob[a] = phFirst[qPhase] + qJob
    set aScene[a] = qScene
    set qJob = qJob + 1
    set qTaken = qTaken + 1
    if jCampN[aJob[a]] > 0 then
        set len = 45.0
        if qScene == CS_WALK then
            set len = 20.0
        endif
    elseif qScene == SC_REST or qScene == SC_NEAR then
        set len = 15.0
    endif
    set running = running + 1
    set aState[a] = 1
    set aStart[a] = Now()
    set aEnd[a] = Now() + len
    set aFight[a] = -1.0
    set aCasts[a] = 0
    set aHits[a] = 0
    set aFalls[a] = 0
    set aMinor[a] = 0
    set aStep[a] = 0
    set aSpell[a] = false
    set uV[a * SLOTS] = null
    set aNextA[a] = Now() + 3.0
    set aNextB[a] = Now() + 1.0
    set aNextC[a] = Now() + 5.0
    call RegrowTrees(a)
    if jCampN[aJob[a]] > 0 then
        call CampStart(a)
        call LogA("A", a, "")
        return
    endif
    call LayOut(a)
    if aScene[a] == SC_CORPSES or aScene[a] == SC_CONTROL then
        call Corpses(a, 4)
    endif
    loop
        exitwhen k >= 10
        call SpawnSlot(a, k)
        set k = k + 1
    endloop
    call LogA("A", a, "")
endfunction

function ClearArena takes integer a returns nothing
    local unit u
    local integer k = 0
    loop
        exitwhen k >= SLOTS
        if uU[a * SLOTS + k] != null then
            call RemoveUnit(uU[a * SLOTS + k])
            set uU[a * SLOTS + k] = null
        endif
        set k = k + 1
    endloop
    // everything else that came to stand here: summons, raised dead, wards, corpses
    call SetRect(gRect, aX[a] - 1600.0, aY[a] - 1600.0, aX[a] + 1600.0, aY[a] + 1600.0)
    call GroupEnumUnitsInRect(gGroup, gRect, null)
    loop
        set u = FirstOfGroup(gGroup)
        exitwhen u == null
        call GroupRemoveUnit(gGroup, u)
        call RemoveUnit(u)
    endloop
endfunction

function EndArena takes integer a returns nothing
    call LogA("Z", a, I2S(aCasts[a]) + "|" + T1(aFight[a]) + "|" + I2S(aHits[a]) + "|" + I2S(aFalls[a]))
    call ClearArena(a)
    set aState[a] = 2
    set aEnd[a] = Now() + 1.5
    set running = running - 1
    set qDone = qDone + 1
endfunction

//--------------------------------------------------------------------------------------------------
// the control: is the button there at all? Order it by hand, one way of aiming after another
//--------------------------------------------------------------------------------------------------
function Control takes integer a returns nothing
    local integer s = a * SLOTS
    local string o = jOrder[aJob[a]]
    local unit c = uU[s]
    local unit foe = uU[s + 3]
    local integer n = aStep[a]
    local boolean ok = false
    local string way = ""
    if o == "" or not Alive(c) or n >= 6 then
        set c = null
        set foe = null
        return
    endif
    if not Alive(foe) then
        set foe = uU[s + 5]
    endif
    if n == 0 then
        set way = "none"
        set ok = IssueImmediateOrder(c, o)
    elseif n == 1 then
        set way = "enemy"
        set ok = IssueTargetOrder(c, o, foe)
    elseif n == 2 then
        set way = "friend"
        call SetHpPct(uU[s + 1], 40.0)
        set ok = IssueTargetOrder(c, o, uU[s + 1])
    elseif n == 3 then
        set way = "self"
        set ok = IssueTargetOrder(c, o, c)
    elseif n == 4 then
        set way = "point"
        set ok = IssuePointOrder(c, o, GetUnitX(foe), GetUnitY(foe))
    else
        set way = "tree"
        set ok = IssueTargetOrder(c, o, aTree[a * 5 + 2])
    endif
    set aStep[a] = n + 1
    if ok then
        call LogA("K", a, way + "|1")
        set aNextC[a] = Now() + 2.5
    else
        call LogA("K", a, way + "|0")
        set aNextC[a] = Now() + 0.2
    endif
    set c = null
    set foe = null
endfunction

//--------------------------------------------------------------------------------------------------
// the poll: four times a second for each arena
//--------------------------------------------------------------------------------------------------
function PollCaster takes integer a returns nothing
    local unit c = uU[a * SLOTS]
    local real m
    local integer o
    if not Alive(c) then
        set c = null
        return
    endif
    set m = GetUnitState(c, UNIT_STATE_MANA)
    // mana that went with no spell event: an attack modifier, a toggle's upkeep
    if aMana[a] - m > 1.5 and not aSpell[a] and aMinor[a] < 24 then
        set aMinor[a] = aMinor[a] + 1
        call LogA("M", a, R2SW(aMana[a] - m, 1, 1))
    endif
    set aSpell[a] = false
    if not phNatural[jPhase[aJob[a]]] then
        call FillMana(c)
    endif
    set aMana[a] = GetUnitState(c, UNIT_STATE_MANA)
    if GetUnitTypeId(c) != aForm[a] then
        set aForm[a] = GetUnitTypeId(c)
        call LogA("T", a, I2S(aForm[a]))
    endif
    set o = GetUnitCurrentOrder(c)
    if o != aLastOrd[a] then
        set aLastOrd[a] = o
        // 851971 smart, 851972 stop, 851983 attack, 851986 move: walking and hitting, not news
        if o != 0 and o != 851971 and o != 851972 and o != 851983 and o != 851986 and aMinor[a] < 24 then
            set aMinor[a] = aMinor[a] + 1
            call LogA("O", a, I2S(o) + "|" + OrderId2String(o))
        endif
    endif
    if aScene[a] == SC_WEAK then
        if HpPct(c) < 12 then
            call SetHpPct(c, 30.0)
        endif
    elseif HpPct(c) < 15 then
        call SetHpPct(c, 100.0)
    endif
    set c = null
endfunction

function PollSlots takes integer a returns nothing
    local integer k = 0
    local integer s
    loop
        exitwhen k >= 10
        set s = a * SLOTS + k
        if uBody[s] != null then
            // no corpse is left lying where the scenario did not ask for one
            if aScene[a] != SC_CORPSES and aScene[a] != SC_CONTROL then
                call RemoveUnit(uBody[s])
            endif
            set uBody[s] = null
        endif
        if uBack[s] >= 0.0 then
            if Now() >= uBack[s] then
                call SpawnSlot(a, k)
            endif
        elseif uU[s] != null and k > 0 and Alive(uU[s]) and HpPct(uU[s]) < 12 then
            // the bar runs down and is filled again, so every threshold is passed many times
            call SetHpPct(uU[s], 100.0)
        endif
        set k = k + 1
    endloop
endfunction

function PollScene takes integer a returns nothing
    local integer s = a * SLOTS
    local integer k
    local integer c = aScene[a]
    if Now() >= aNextA[a] then
        set aNextA[a] = Now() + 3.0
        if c != SC_NEAR and c != SC_REST then
            set k = 3
            loop
                exitwhen k >= 10
                if Alive(uU[s + k]) and GetUnitCurrentOrder(uU[s + k]) == 0 then
                    call IssuePointOrder(uU[s + k], "attack", aX[a], aY[a])
                endif
                set k = k + 1
            endloop
        endif
    endif
    if Now() >= aNextB[a] then
        set aNextB[a] = Now() + 9.0
        if c == SC_SUMMON then
            call Helper(aX[a], aY[a] - 650.0, 'ACwe', "waterelemental", null)
        elseif c == SC_BUFFED then
            if Alive(uU[s + 3]) then
                call Helper(GetUnitX(uU[s + 3]), GetUnitY(uU[s + 3]), 'ACbl', "bloodlust", uU[s + 3])
            endif
            if Alive(uU[s + 1]) then
                call Helper(GetUnitX(uU[s + 1]), GetUnitY(uU[s + 1]), 'ACsw', "slow", uU[s + 1])
            endif
            if Alive(uU[s + 2]) then
                call Helper(GetUnitX(uU[s + 2]), GetUnitY(uU[s + 2]), 'ACcs', "curse", uU[s + 2])
            endif
        elseif c == SC_CORPSES then
            call Corpses(a, 2)
        endif
    endif
    if c == SC_CONTROL and Now() >= aNextC[a] then
        call Control(a)
    endif
endfunction

function PollArena takes integer a returns nothing
    if aState[a] == 1 then
        if jCampN[aJob[a]] > 0 then
            call CampPoll(a)
        else
            call PollCaster(a)
            call PollSlots(a)
            call PollScene(a)
        endif
        if Now() >= aEnd[a] then
            call EndArena(a)
        endif
    elseif aState[a] == 2 then
        if Now() >= aEnd[a] then
            call ClearArena(a) // what a last missile or a dying summon left
            set aState[a] = 0
        endif
    elseif not qEmpty then
        call StartArena(a)
    endif
endfunction

function PollRun takes nothing returns nothing
    call PollArena(pollAt)
endfunction

// A fifth of the arenas every 0.05 s, each on a thread of its own (a thread may only run so long).
function Poll takes nothing returns nothing
    local integer n = ARENAS / 5 + 1
    call HelpersGo()
    loop
        exitwhen n <= 0
        set pollAt = pollAt + 1
        if pollAt >= ARENAS then
            set pollAt = 0
        endif
        call ExecuteFunc("PollRun")
        set n = n - 1
    endloop
    if logLines > 0 and Now() >= logNext then
        call LogFlush()
    endif
    if qEmpty and running == 0 and not allDone then
        set allDone = true
        call Log("END|" + T1(Now()) + "|" + I2S(qDone))
        call LogFlush()
        call Say("|cff20ff20Creep Lab is finished.|r The logs are in CustomMapData, named CreepLab_001.txt and up. You can leave the game now.")
    endif
endfunction

function Progress takes nothing returns nothing
    if not allDone then
        call Say("Creep Lab: " + I2S(qDone) + " of " + I2S(PAIRS) + " tests done, phase " + I2S(openPhase) + " of " + I2S(PHASES) + ", " + I2S(logFile) + " log files written.")
    endif
endfunction

//--------------------------------------------------------------------------------------------------
// what happens on the field
//--------------------------------------------------------------------------------------------------
function Who takes unit t returns string
    local integer d = GetUnitUserData(t)
    if d > 0 then
        return I2S(ModuloInteger(d - 1, SLOTS))
    endif
    if GetOwningPlayer(t) == pFoe then
        return "W"
    endif
    return "w"
endfunction

// The arena of the caster behind a spell event, or -1 when it is not one we watch.
function EventArena takes nothing returns integer
    local integer d = GetUnitUserData(GetTriggerUnit())
    if d <= 0 then
        return -1
    endif
    set evSlot = ModuloInteger(d - 1, SLOTS)
    if evSlot != 0 and evSlot < CAMP then
        return -1
    endif
    set d = (d - 1) / SLOTS
    if aState[d] != 1 then
        return -1
    endif
    return d
endfunction

// seconds since a moment that may never have come
function Since takes real t returns string
    if t <= 0.0 then
        return "-1"
    endif
    return T1(Now() - t)
endfunction

function OnChannel takes nothing returns nothing
    local integer a = EventArena()
    local unit c = GetTriggerUnit()
    local unit t = GetSpellTargetUnit()
    local real x
    local real y
    local real f
    local string r
    if a >= 0 then
        set aSpell[a] = true
        set aCasts[a] = aCasts[a] + 1
        set f = -1.0
        if aFight[a] >= 0.0 then
            set f = Now() - aStart[a] - aFight[a]
        endif
        set r = I2S(GetSpellAbilityId()) + "|" + T1(f) + "|" + I2S(R2I(GetUnitState(c, UNIT_STATE_MANA))) + "|" + I2S(HpPct(c))
        if t != null then
            set x = GetUnitX(t)
            set y = GetUnitY(t)
            set r = r + "|" + Who(t) + "|" + I2S(GetUnitTypeId(t)) + "|" + I2S(HpPct(t)) + "|" + I2S(Pct(t, UNIT_STATE_MANA, UNIT_STATE_MAX_MANA))
            set r = r + "|" + I2S(UnitCountBuffsEx(t, true, false, true, true, true, false, false)) + "|" + I2S(UnitCountBuffsEx(t, false, true, true, true, true, false, false))
            set r = r + "|" + I2S(GetUnitCurrentOrder(t))
            if t == uV[a * SLOTS + evSlot] then
                set r = r + "|1"
            else
                set r = r + "|0"
            endif
        else
            set x = GetSpellTargetX()
            set y = GetSpellTargetY()
            if x == 0.0 and y == 0.0 then
                set x = GetUnitX(c)
                set y = GetUnitY(c)
                set r = r + "|-|0|0|0|0|0|0|0"
            else
                set r = r + "|P|0|0|0|0|0|0|0"
            endif
        endif
        set r = r + "|" + I2S(R2I(SquareRoot((x - GetUnitX(c)) * (x - GetUnitX(c)) + (y - GetUnitY(c)) * (y - GetUnitY(c)))))
        set r = r + "|" + I2S(CountNear(a, 3, 9, x, y, 300.0)) + "|" + I2S(CountNear(a, 0, 2, x, y, 300.0) + CountNear(a, CAMP, CAMP_END - 1, x, y, 300.0)) + "|" + I2S(CountNear(a, 3, 9, GetUnitX(c), GetUnitY(c), 600.0)) + "|" + I2S(evSlot) + "|" + Since(uSwing[a * SLOTS + evSlot]) + "|" + Since(uStruck[a * SLOTS + evSlot])
        call LogA("S", a, r)
    endif
    set c = null
    set t = null
endfunction

function OnEffect takes nothing returns nothing
    local integer a = EventArena()
    if a >= 0 then
        set aSpell[a] = true
        call LogA("F", a, I2S(GetSpellAbilityId()) + "|" + I2S(evSlot))
        if evSlot == 0 and aScene[a] == SC_CONTROL and aStep[a] > 0 then
            set aStep[a] = 6 // the button works: the control has its answer
        endif
    endif
endfunction

function OnAttacked takes nothing returns nothing
    local integer h
    local integer d = GetUnitUserData(GetAttacker())
    local integer v = GetUnitUserData(GetTriggerUnit())
    local integer a
    if v > 0 then
        set uStruck[v - 1] = Now()
        // who is on each camp member: a line when one of the party starts on it, or comes back
        if d > 0 and (v - 1) / SLOTS == (d - 1) / SLOTS and ModuloInteger(v - 1, SLOTS) >= CAMP and ModuloInteger(d - 1, SLOTS) >= 3 and ModuloInteger(d - 1, SLOTS) < CAMP then
            set a = (v - 1) / SLOTS
            set h = a * 64 + (ModuloInteger(v - 1, SLOTS) - CAMP) * 8 + ModuloInteger(d - 1, SLOTS) - 3
            if Now() - hitBy[h] > 4.0 then
                call LogA("I", a, I2S(ModuloInteger(v - 1, SLOTS)) + "|" + I2S(ModuloInteger(d - 1, SLOTS)))
            endif
            set hitBy[h] = Now()
        endif
    endif
    if d > 0 then
        set uSwing[d - 1] = Now()
        set a = (d - 1) / SLOTS
        if ModuloInteger(d - 1, SLOTS) == 0 then
            set aHits[a] = aHits[a] + 1
        elseif ModuloInteger(d - 1, SLOTS) >= CAMP and uV[d - 1] != GetTriggerUnit() then
            // a camp's creep turns on somebody: whom, how far off, his life, and what he is doing
            call LogA("H", a, I2S(ModuloInteger(d - 1, SLOTS)) + "|" + Who(GetTriggerUnit()) + "|" + I2S(GetUnitTypeId(GetTriggerUnit())) + "|" + I2S(R2I(SquareRoot((GetUnitX(GetTriggerUnit()) - GetUnitX(GetAttacker())) * (GetUnitX(GetTriggerUnit()) - GetUnitX(GetAttacker())) + (GetUnitY(GetTriggerUnit()) - GetUnitY(GetAttacker())) * (GetUnitY(GetTriggerUnit()) - GetUnitY(GetAttacker()))))) + "|" + I2S(HpPct(GetTriggerUnit())) + "|" + I2S(GetUnitCurrentOrder(GetTriggerUnit())))
        endif
        set uV[d - 1] = GetTriggerUnit()
    elseif v > 0 then
        set a = (v - 1) / SLOTS
    else
        return
    endif
    if aState[a] == 1 and aFight[a] < 0.0 then
        set aFight[a] = Now() - aStart[a]
    endif
endfunction

// BLOWS: `b` a swing or a shot begins, `B` it lands: whose, and on whom
function LogBlow takes string kind, unit from, unit on returns nothing
    local integer d = GetUnitUserData(from) - 1
    local integer v = GetUnitUserData(on) - 1
    if d >= 0 and v >= 0 and d / SLOTS == v / SLOTS and aState[d / SLOTS] == 1 then
        call LogA(kind, d / SLOTS, I2S(ModuloInteger(d, SLOTS)) + "|" + I2S(ModuloInteger(v, SLOTS)))
    endif
endfunction

function OnHurt takes nothing returns nothing
    if GetEventDamage() > 0.0 then
        call LogBlow("B", GetEventDamageSource(), GetTriggerUnit())
    endif
endfunction

function OnSwing takes nothing returns nothing
    call LogBlow("b", GetAttacker(), GetTriggerUnit())
endfunction

function OnDeath takes nothing returns nothing
    local unit u = GetTriggerUnit()
    local integer s = GetUnitUserData(u) - 1
    local integer a
    if s >= 0 and uU[s] == u then
        set a = s / SLOTS
        if aState[a] == 1 then
            if ModuloInteger(s, SLOTS) == 0 then
                set aFalls[a] = aFalls[a] + 1
            endif
            call LogA("D", a, I2S(ModuloInteger(s, SLOTS)))
            set uU[s] = null
            if jCampN[aJob[a]] == 0 then
                set uBody[s] = u
                set uBack[s] = Now() + 2.0
            endif
        endif
    endif
    set u = null
endfunction

// The enemy's Sea Elemental walks at the camp like the rest of them.
function OnSummon takes nothing returns nothing
    local unit u = GetSummonedUnit()
    local integer col
    local integer row
    local integer a
    if GetOwningPlayer(u) == pFoe then
        set col = R2I((GetUnitX(u) - GRID_X) / SPACING + 0.5)
        set row = R2I((GetUnitY(u) + 600.0 - GRID_Y) / SPACING + 0.5)
        set a = row * COLS + col
        if a >= 0 and a < ARENAS then
            call IssuePointOrder(u, "attack", aX[a], aY[a])
        endif
    endif
    set u = null
endfunction

function Hook takes playerunitevent e, code c returns nothing
    local trigger t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, pCreep, e, null)
    call TriggerRegisterPlayerUnitEvent(t, pCpu, e, null)
    call TriggerRegisterPlayerUnitEvent(t, pFoe, e, null)
    call TriggerAddAction(t, c)
    set t = null
endfunction

// "-phase 3" skips on to a phase; "-end" stops when what is running has finished.
function OnChat takes nothing returns nothing
    local string s = GetEventPlayerChatString()
    local integer p
    if SubString(s, 0, 6) == "-phase" then
        set p = S2I(SubString(s, 7, StringLength(s)))
        if p > openPhase and p <= PHASES then
            set qPhase = p
            set qScene = 0
            set qJob = 0
            call Log("SKIP|" + T1(Now()) + "|" + I2S(p))
            call Say("Creep Lab: going on to phase " + I2S(p) + " when the running tests end.")
        endif
    elseif s == "-end" then
        set qPhase = PHASES + 1
        set qEmpty = true
        call Say("Creep Lab: stopping when the running tests end.")
    endif
endfunction

//@@TABLES@@

//--------------------------------------------------------------------------------------------------
// setting up
//--------------------------------------------------------------------------------------------------
function AddJob takes integer phase, integer typ, integer abil, string order, integer strips returns nothing
    set jPhase[jN] = phase
    set jUnit[jN] = typ
    set jAbil[jN] = abil
    set jOrder[jN] = order
    set jStripN[jN] = strips
    set jStrip[jN] = sN - strips
    if phCount[phase] == 0 then
        set phFirst[phase] = jN
    endif
    set phCount[phase] = phCount[phase] + 1
    set jN = jN + 1
endfunction

function Member takes integer typ, real x, real y, real face, boolean camp returns nothing
    set mT[mN] = typ
    set mX[mN] = x
    set mY[mN] = y
    set mF[mN] = face
    set mCamp[mN] = camp
    set mN = mN + 1
endfunction

// A camp: the members just added are its own.
function AddCamp takes integer phase, integer first, integer n returns nothing
    call AddJob(phase, mT[first], 0, "", 0)
    set jCamp[jN - 1] = first
    set jCampN[jN - 1] = n
endfunction

function Strip takes integer abil returns nothing
    set sStrip[sN] = abil
    set sN = sN + 1
endfunction

function Phase takes integer p, integer owner, boolean tech, boolean natural, string scenes, string name returns nothing
    local integer i = 0
    set phOwner[p] = owner
    set phTech[p] = tech
    set phNatural[p] = natural
    set phName[p] = name
    set phCount[p] = 0
    loop
        exitwhen i >= SCENES
        set phScene[p * SCENES + i] = SubString(scenes, i, i + 1) == "1"
        set i = i + 1
    endloop
endfunction

//@@JOBS@@

function Header takes nothing returns nothing
    local unit u = CreateUnit(pFoe, 'ogru', GRID_X, GRID_Y, 0.0)
    local string edition = "tft"
    if VersionGet() == VERSION_REIGN_OF_CHAOS then
        set edition = "roc"
    endif
    // 700 is the melee balance, 680 the custom one (docs/editions.md)
    call Log("LAB|" + I2S(LAB_VERSION) + "|gruntHp=" + I2S(R2I(GetUnitState(u, UNIT_STATE_MAX_LIFE))) + "|edition=" + edition + "|jobs=" + I2S(jN) + "|pairs=" + I2S(PAIRS) + "|stamp=@STAMP@")
    call RemoveUnit(u)
    set u = null
endfunction

function LayField takes nothing returns nothing
    local integer a = 0
    local integer i
    loop
        exitwhen a >= ARENAS
        set aX[a] = GRID_X + SPACING * ModuloInteger(a, COLS)
        set aY[a] = GRID_Y + SPACING * (a / COLS)
        set aState[a] = 0
        set i = 0
        loop
            exitwhen i >= 5
            set aTree[a * 5 + i] = CreateDestructable('LTlt', aX[a] - 256.0 + 128.0 * i, aY[a] + 448.0, 270.0, 1.0, i)
            set i = i + 1
        endloop
        set a = a + 1
    endloop
endfunction

function Allies takes player p, player q, boolean on returns nothing
    call SetPlayerAlliance(p, q, ALLIANCE_PASSIVE, on)
    call SetPlayerAlliance(q, p, ALLIANCE_PASSIVE, on)
endfunction

function Begin takes nothing returns nothing
    call DestroyTimer(GetExpiredTimer())
    set gClock = CreateTimer()
    call TimerStart(gClock, 1000000.0, false, null)
    call PreloadGenClear()
    call PreloadGenStart()
    call Header()
    call LayField()
    call Hook(EVENT_PLAYER_UNIT_SPELL_CHANNEL, function OnChannel)
    call Hook(EVENT_PLAYER_UNIT_SPELL_EFFECT, function OnEffect)
    call Hook(EVENT_PLAYER_UNIT_ATTACKED, function OnAttacked)
    call Hook(EVENT_PLAYER_UNIT_DEATH, function OnDeath)
    if BLOWS then
        call Hook(EVENT_PLAYER_UNIT_ATTACKED, function OnSwing)
        set gHurt = CreateTrigger()
        call TriggerAddAction(gHurt, function OnHurt)
    endif
    call Hook(EVENT_PLAYER_UNIT_SUMMON, function OnSummon)
    call TimerStart(CreateTimer(), 0.05, true, function Poll)
    call TimerStart(CreateTimer(), 30.0, true, function Progress)
    call Say("|cffffcc00Creep Lab|r: " + I2S(PAIRS) + " tests, about @MINUTES@ minutes. Leave it running; nothing needs doing. Type -phase N to skip ahead, -end to stop early.")
endfunction

function main takes nothing returns nothing
    local trigger t = CreateTrigger()
    call SetCameraBounds(@CAMERA@)
    call SetDayNightModels("Environment\\DNC\\DNCLordaeron\\DNCLordaeronTerrain\\DNCLordaeronTerrain.mdl", "Environment\\DNC\\DNCLordaeron\\DNCLordaeronUnit\\DNCLordaeronUnit.mdl")
    call NewSoundEnvironment("Default")
    call InitBlizzard()
    set pFoe = Player(1)
    set pCpu = Player(2)
    set pCreep = Player(PLAYER_NEUTRAL_AGGRESSIVE)
    set gGroup = CreateGroup()
    set gRect = Rect(0.0, 0.0, 1.0, 1.0)
    // noon for good: a creep sleeps at night
    call SetFloatGameState(GAME_STATE_TIME_OF_DAY, 12.0)
    call SuspendTimeOfDay(true)
    call Allies(Player(0), pFoe, true)
    call Allies(Player(0), pCpu, true)
    call Allies(pFoe, pCpu, false)
    call FogModifierStart(CreateFogModifierRect(Player(0), FOG_OF_WAR_VISIBLE, GetWorldBounds(), true, false))
    call TriggerRegisterPlayerChatEvent(t, Player(0), "-", false)
    call TriggerAddAction(t, function OnChat)
    call SetCameraPosition(0.0, 0.0)
    call ExecuteFunc("AddPhases")
    call ExecuteFunc("ResearchCpu")
//@@CALLJOBS@@
    call TimerStart(CreateTimer(), 2.0, false, function Begin)
    set t = null
endfunction

function config takes nothing returns nothing
    call SetMapName("Creep Lab")
    call SetMapDescription("Watches what creeps and computer casters do with every ability, and writes it to CustomMapData.")
    call SetPlayers(3)
    call SetTeams(3)
    call SetGamePlacement(MAP_PLACEMENT_FIXED)
    call DefineStartLocation(0, -512.0, 0.0)
    call DefineStartLocation(1, 0.0, 0.0)
    call DefineStartLocation(2, 512.0, 0.0)
    call SetPlayerStartLocation(Player(0), 0)
    call ForcePlayerStartLocation(Player(0), 0)
    call SetPlayerColor(Player(0), ConvertPlayerColor(0))
    call SetPlayerRacePreference(Player(0), RACE_PREF_HUMAN)
    call SetPlayerRaceSelectable(Player(0), false)
    call SetPlayerController(Player(0), MAP_CONTROL_USER)
    call SetPlayerStartLocation(Player(1), 1)
    call ForcePlayerStartLocation(Player(1), 1)
    call SetPlayerColor(Player(1), ConvertPlayerColor(1))
    call SetPlayerRacePreference(Player(1), RACE_PREF_HUMAN)
    call SetPlayerRaceSelectable(Player(1), false)
    call SetPlayerController(Player(1), MAP_CONTROL_COMPUTER)
    call SetPlayerStartLocation(Player(2), 2)
    call ForcePlayerStartLocation(Player(2), 2)
    call SetPlayerColor(Player(2), ConvertPlayerColor(2))
    call SetPlayerRacePreference(Player(2), RACE_PREF_ORC)
    call SetPlayerRaceSelectable(Player(2), false)
    call SetPlayerController(Player(2), MAP_CONTROL_COMPUTER)
    call SetPlayerTeam(Player(0), 0)
    call SetPlayerTeam(Player(1), 1)
    call SetPlayerTeam(Player(2), 2)
endfunction
