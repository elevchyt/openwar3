// A map's own script bugs, put right as it is read (src/compat/scriptRepairs.ts).
//
// Test of Balance v1.24: on an ability day a hero with seven abilities is dealt several "Unlearn"
// buttons that shared one slot variable, so every one of them took the LAST one dealt. The script
// below is that trigger's shape with its bookkeeping (slot tables, the two buttons, the click),
// and it is run both as the map ships it and repaired. Run: pnpm jass:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
const BUILD = join(REPO, ".jass-build", "src");
require("node:fs").writeFileSync(join(REPO, ".jass-build", "package.json"), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, "jass", "headless.js"));
const { repairMapScript } = require(join(BUILD, "compat", "scriptRepairs.js"));

let failed = 0;
function check(what, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${want}, got ${got}`);
}

// The names are a function here so the test needs no object data; the BJs are Blizzard.j's.
const SRC = `
globals
    hashtable udg_maxabilities = null
    hashtable udg_Hotkey_Htable = null
    integer array udg_Hotkey_Abilities
    integer array udg_RetrainNr
    integer array udg_reward_dialog_button
    integer udg_X = 1
    integer udg_r_temp_num = 0
    integer udg_reward_chosenbutton_num = 0
    integer udg_temp_Ability = 0
    integer deal = 0
    boolean full = true
    string udg_reward_dialog = ""
    string udg_temp_string = ""
    string took = ""
endglobals
function GetAbilityName takes integer id returns string
    if id == 10 then
        return "Rain of Fire Q"
    elseif id == 11 then
        return "Rain of Fire W"
    elseif id == 20 then
        return "Stampede Q"
    elseif id == 21 then
        return "Stampede W"
    elseif id == 33 then
        return "Volcano R"
    endif
    return ""
endfunction
function LoadIntegerBJ takes integer key, integer missionKey, hashtable table returns integer
    return LoadInteger(table, missionKey, key)
endfunction
function LoadStringBJ takes integer key, integer missionKey, hashtable table returns string
    return LoadStr(table, missionKey, key)
endfunction
function DialogAddButtonBJ takes string d, string t returns nothing
endfunction
function GetLastCreatedButtonBJ takes nothing returns integer
    return 0
endfunction
function Put takes integer slot, integer index returns nothing
    call SaveInteger(udg_maxabilities, 1, slot, index)
    call SaveStr(udg_Hotkey_Htable, 1, slot, GetAbilityName(udg_Hotkey_Abilities[index]))
endfunction
function Setup takes nothing returns nothing
    set udg_maxabilities=InitHashtable()
    set udg_Hotkey_Htable=InitHashtable()
    set udg_Hotkey_Abilities[0]=10
    set udg_Hotkey_Abilities[1]=11
    set udg_Hotkey_Abilities[2]=20
    set udg_Hotkey_Abilities[3]=21
    set udg_Hotkey_Abilities[4]=33
    set udg_RetrainNr[1]=-1
    call Put(0, 0)
    call Put(1, 3)
    call Put(3, 4)
endfunction
function Swap takes nothing returns nothing
    call Put(0, 2)
    call Put(1, 1)
endfunction
function Trig_Learn_Ability_Func003C takes nothing returns boolean
    return udg_reward_chosenbutton_num == 0
endfunction
function Trig_Learn_Ability_Func003Func003C takes nothing returns boolean
    return full
endfunction
function Trig_Learn_Ability_Func003Func002C takes nothing returns boolean
    return udg_RetrainNr[udg_X] == -1
endfunction
//===========================================================================
function Trig_Learn_Ability_Actions takes nothing returns nothing
    if ( Trig_Learn_Ability_Func003C() ) then
        if ( Trig_Learn_Ability_Func003Func003C() ) then
            set udg_RetrainNr[udg_X]=deal
            set udg_temp_Ability=udg_Hotkey_Abilities[LoadIntegerBJ(udg_RetrainNr[udg_X], udg_X, udg_maxabilities)]
            set udg_temp_string=GetAbilityName(udg_temp_Ability)
            call DialogAddButtonBJ(udg_reward_dialog, ( "|cf0ff4f06Unlearn " + ( udg_temp_string + "|r" ) ))
            set udg_reward_dialog_button[udg_r_temp_num]=GetLastCreatedButtonBJ()
        else
            call DialogAddButtonBJ(udg_reward_dialog, ( "|cffffff00Learn " + "x" ))
            set udg_reward_dialog_button[udg_r_temp_num]=GetLastCreatedButtonBJ()
        endif
    else
        // Click Button
        if ( Trig_Learn_Ability_Func003Func002C() ) then
            set took="learned"
        else
            set udg_temp_Ability=udg_Hotkey_Abilities[LoadIntegerBJ(udg_RetrainNr[udg_X], udg_X, udg_maxabilities)]
            set took=GetAbilityName(udg_temp_Ability)
        endif
    endif
endfunction
//===========================================================================
function Offer takes integer n, integer slot returns nothing
    set udg_reward_chosenbutton_num=0
    set udg_r_temp_num=n
    set deal=slot
    call Trig_Learn_Ability_Actions()
endfunction
function OfferAll takes nothing returns nothing
    set full=true
    call Offer(11, 0)
    call Offer(12, 1)
    call Offer(13, 3)
endfunction
function OfferLearn takes nothing returns nothing
    set full=false
    call Offer(12, 0)
endfunction
function Click12 takes nothing returns nothing
    set udg_reward_chosenbutton_num=12
    call Trig_Learn_Ability_Actions()
endfunction
function Click11 takes nothing returns nothing
    set udg_reward_chosenbutton_num=11
    call Trig_Learn_Ability_Actions()
endfunction
`;

const boot = (src) => {
  const it = buildInterpreter([src]);
  const run = (...fns) => {
    for (const f of fns) it.callFunction(f, []);
    return it.rt.globals.get("took")?.s;
  };
  run("Setup");
  return run;
};

// The bug, as the map ships it: three buttons, and the second one takes the third's ability.
check("as shipped, Unlearn Stampede takes Volcano (the last button dealt)", boot(SRC)("OfferAll", "Click12"), "Volcano R");

for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"], ["bare CR", "\r"]]) {
  const fixed = repairMapScript(SRC.replace(/\n/g, eol));
  check(`${name}: Unlearn Stampede takes Stampede`, boot(fixed)("OfferAll", "Click12"), "Stampede W");
  check(`${name}: Unlearn Rain of Fire takes Rain of Fire`, boot(fixed)("OfferAll", "Click11"), "Rain of Fire Q");
}
const fixed = repairMapScript(SRC);
check("-swap with the dialog open: the ability is found in its new slot", boot(fixed)("OfferAll", "Swap", "Click12"), "Stampede Q");
check("a Learn button dealt under an old Unlearn's number is a Learn", boot(fixed)("OfferAll", "OfferLearn", "Click12"), "learned");

// All or nothing: a script without the trigger, or with one of its lines reworded, is untouched.
const other = "function main takes nothing returns nothing\nendfunction\n";
check("another map's script is the same string", repairMapScript(other) === other, true);
const reworded = SRC.replace("|cf0ff4f06Unlearn ", "Forget ");
check("a version that rewrote the trigger is left alone", repairMapScript(reworded) === reworded, true);
check("repairing twice changes nothing more", repairMapScript(fixed) === fixed, true);

console.log(failed ? `\n${failed} check(s) FAILED` : "\nall script repair checks passed");
process.exit(failed ? 1 : 0);
