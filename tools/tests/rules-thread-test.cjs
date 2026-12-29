// Which maps may have their rules on a thread of their own? (docs/rules-thread.md,
// src/rules/eligible.ts)
//
// The thread carries the melee library's screens to the page and nothing more, so a map whose
// script does more must be refused: it would play on without its cinematic, its sounds or its keys,
// and nobody would be told. The scripts here are ours, in the shapes the World Editor writes.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { plainMeleeScript } = require(join(REPO, ".sim-build", "src", "rules", "eligible.js"));

let failed = 0;
function check(what, ok) {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
}

const melee = `
function Unit000001_DropItems takes nothing returns nothing
    call UnitDropItem( trigUnit, itemID )
endfunction
function CreateNeutralHostile takes nothing returns nothing
    set t = CreateTrigger(  )
    call TriggerRegisterUnitEvent( t, u, EVENT_UNIT_DEATH )
    call TriggerRegisterUnitEvent( t, u, EVENT_UNIT_CHANGE_OWNER )
endfunction
function Trig_Melee_Initialization_Actions takes nothing returns nothing
    call MeleeStartingVisibility(  )
    call MeleeStartingAI(  )
    call MeleeInitVictoryDefeat(  )
endfunction
function main takes nothing returns nothing
    call SetAmbientDaySound( "LordaeronSummerDay" )
    call SetMapMusic( "Music", true, 0 )
    call InitBlizzard(  )
endfunction
`;
const plus = (line) => `${melee}\nfunction More takes nothing returns nothing\n    ${line}\nendfunction\n`;

check("a plain melee map", plainMeleeScript(melee));
check("…with an imported sound it never plays", plainMeleeScript(plus('set gg_snd_X = CreateSound( "a.wav", false, false, false, 10, 10, "" )')));
check("…saved by a later editor", plainMeleeScript(plus("set u = BlzCreateUnitWithSkin( p, 'nogr', 0, 0, 0, 'nogr' )")));
check("…that only MENTIONS a timer", plainMeleeScript(plus("// call TimerStart( t, 1, true, null )")));

for (const [what, line] of [
  ["a sound played", "call PlaySoundBJ( gg_snd_X )"],
  ["a timer", "call TimerStart( t, 1.00, true, function More )"],
  ["a timed trigger", "call TriggerRegisterTimerEventPeriodic( t, 2.00 )"],
  ["a chat command", 'call TriggerRegisterPlayerChatEvent( t, Player(0), "-ar", true )'],
  ["the arrow keys", "call TriggerRegisterPlayerEvent( t, Player(0), EVENT_PLAYER_ARROW_UP_DOWN )"],
  ["another event on a unit", "call TriggerRegisterUnitEvent( t, u, EVENT_UNIT_SPELL_EFFECT )"],
  ["a cinematic", "call CinematicModeBJ( true, GetPlayersAll() )"],
  ["a dialog", "set d = DialogCreate(  )"],
  ["a trackable", 'set k = CreateTrackable( "a.mdl", 0, 0, 0 )'],
  ["a later native", "call BlzSetSpecialEffectScale( e, 2.00 )"],
  ["an AI of its own", 'call StartMeleeAI( Player(1), "war3mapImported\\\\My.ai" )'],
]) check(`refused: ${what}`, !plainMeleeScript(plus(line)));

process.exit(failed ? 1 : 0);
