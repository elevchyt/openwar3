// The 1.31 object-FIELD accessors (src/compat/blzFields.ts, natives/blzFields.ts).
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-blz-fields-test.cjs
//
// Two things have to hold and neither is visible from either side alone: the PRELUDE's
// constants and the NATIVE's table must agree on every index (they are generated from one
// array, so this pins that they still are), and a field must come back as the TYPE ROW's value
// rather than as a default. The primary attribute is checked by name, because its values are
// the one thing here that a map compares against as literals.
//
// Reads only the developer's own local install (gitignored; zero shipped assets).

const { readFileSync, existsSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const REPO = resolve(__dirname, '..', '..');
const BUILD = join(REPO, '.jass-build', 'src');
if (!existsSync(join(BUILD, 'compat', 'blzFields.js'))) {
  console.error('Build first:  npx tsc -p tools/tsconfig.jass.json');
  process.exit(2);
}
writeFileSync(join(REPO, '.jass-build', 'package.json'), '{"type":"commonjs"}');
const { buildInterpreter } = require(join(BUILD, 'jass', 'headless.js'));
const { COMPAT_PRELUDE } = require(join(BUILD, 'compat', 'prelude.js'));
const { UNIT_INTEGER_FIELDS, UNIT_REAL_FIELDS, UNIT_BOOLEAN_FIELDS, fieldConstantsJass } = require(join(BUILD, 'compat', 'blzFields.js'));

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
  const ok = String(got) === String(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${got}${ok ? '' : ` (want ${want})`}`);
};

// A stand-in registry row: one hero with values nothing else would produce, so a default is
// unmistakable. The keys are the compatibility layer's own (src/compat/blzFields.ts).
const ROW = {
  primaryAttribute: 2, // as the bridge converts it: 2 = intelligence
  level: 7,
  strengthPerLevel: 2.5,
  agilityPerLevel: 1.25,
  intelligencePerLevel: 3.75,
  scalingValue: 1.15,
  acquisitionRange: 640,
  goldBountyBase: 33,
  // The CURRENT values (SimWorld.unitField answers these for a live unit).
  life: 412.5,
  mana: 77,
  flyHeight: 240,
  sightRadius: 800,
  pointValue: 135,
  // …and a hero's attributes, three readings each (SimWorld.unitField says which is which).
  strength: 21,
  strengthPermanent: 21,
  strengthWithBonus: 24,
  isHero: true,
  isBuilding: false,
};
const writes = [];
const hooks = {
  createUnit: () => 1,
  unitTypeField: (unitId, field, slot) => (unitId === 1 ? (field === 'weaponAttackRange' ? 100 + slot : ROW[field]) : undefined),
  setUnitField: (unitId, field, value, slot) => { writes.push([field, value, slot ?? 0]); return field !== 'nope'; },
};

const SRC = `
globals
    unit u = null
endglobals
function Make takes nothing returns nothing
    set u = CreateUnit(Player(0), 'Hblm', 0.0, 0.0, 0.0)
endfunction
function PrimaryAttr takes nothing returns integer
    return BlzGetUnitIntegerField(u, UNIT_IF_PRIMARY_ATTRIBUTE)
endfunction
function Level takes nothing returns integer
    return BlzGetUnitIntegerField(u, UNIT_IF_LEVEL)
endfunction
function Bounty takes nothing returns integer
    return BlzGetUnitIntegerField(u, UNIT_IF_GOLD_BOUNTY_AWARDED_BASE)
endfunction
function StrPerLevel takes nothing returns real
    return BlzGetUnitRealField(u, UNIT_RF_STRENGTH_PER_LEVEL)
endfunction
function IntPerLevel takes nothing returns real
    return BlzGetUnitRealField(u, UNIT_RF_INTELLIGENCE_PER_LEVEL)
endfunction
function Scale takes nothing returns real
    return BlzGetUnitRealField(u, UNIT_RF_SCALING_VALUE)
endfunction
function Acquire takes nothing returns real
    return BlzGetUnitRealField(u, UNIT_RF_ACQUISITION_RANGE)
endfunction
function IsHero takes nothing returns boolean
    return BlzGetUnitBooleanField(u, UNIT_BF_IS_A_HERO_UNIT)
endfunction
function IsBuilding takes nothing returns boolean
    return BlzGetUnitBooleanField(u, UNIT_BF_IS_A_BUILDING)
endfunction
// A field we DECLARE and have no value for answers its typed default, never a wrong number.
function Unanswered takes nothing returns real
    return BlzGetUnitRealField(u, UNIT_RF_OCCLUSION_HEIGHT)
endfunction
// …and two different constants are two different handles.
function FieldsDiffer takes nothing returns boolean
    return UNIT_IF_LEVEL != UNIT_IF_PRIMARY_ATTRIBUTE
endfunction
// A per-unit WRITE reaches the engine with the field's key (SimWorld.setUnitField)…
function WriteScale takes nothing returns boolean
    return BlzSetUnitRealField(u, UNIT_RF_SCALING_VALUE, 1.5)
endfunction
function WriteDefense takes nothing returns boolean
    return BlzSetUnitIntegerField(u, UNIT_IF_DEFENSE_TYPE, 6)
endfunction
// …and one with nowhere to land answers false, rather than a success nobody made.
function WriteNowhere takes nothing returns boolean
    return BlzSetUnitRealField(u, UNIT_RF_OCCLUSION_HEIGHT, 9.0) == false
endfunction
// The unit's CURRENT values — 'uhpc'/'umpc'/'ufyh'/'usir' — read and written under their keys.
function Current takes nothing returns string
    return R2S(BlzGetUnitRealField(u, UNIT_RF_HP)) + "/" + R2S(BlzGetUnitRealField(u, UNIT_RF_MANA)) + "/" + R2S(BlzGetUnitRealField(u, UNIT_RF_FLY_HEIGHT)) + "/" + R2S(BlzGetUnitRealField(u, UNIT_RF_SIGHT_RADIUS)) + "/" + I2S(BlzGetUnitIntegerField(u, UNIT_IF_POINT_VALUE))
endfunction
function CurrentSet takes nothing returns boolean
    return BlzSetUnitRealField(u, UNIT_RF_HP, 100.0) and BlzSetUnitRealField(u, UNIT_RF_MANA, 20.0) and BlzSetUnitRealField(u, UNIT_RF_FLY_HEIGHT, 50.0) and BlzSetUnitRealField(u, UNIT_RF_SIGHT_RADIUS, 300.0)
endfunction
// A hero's attributes — 'ustc'/'ustm'/'ustb' — under their own keys.
function Attrs takes nothing returns string
    return I2S(BlzGetUnitIntegerField(u, UNIT_IF_STRENGTH)) + "/" + I2S(BlzGetUnitIntegerField(u, UNIT_IF_STRENGTH_PERMANENT)) + "/" + I2S(BlzGetUnitIntegerField(u, UNIT_IF_STRENGTH_WITH_BONUS))
endfunction
function AttrsSet takes nothing returns boolean
    return BlzSetUnitIntegerField(u, UNIT_IF_AGILITY, 7) and BlzSetUnitIntegerField(u, UNIT_IF_INTELLIGENCE_PERMANENT, 9)
endfunction
// The WEAPON fields take the map's index (0-based on a 1.31+ map) to a 0-based slot.
function WeaponRange takes nothing returns real
    return BlzGetUnitWeaponRealField(u, UNIT_WEAPON_RF_ATTACK_RANGE, 1)
endfunction
function WeaponRangeSet takes nothing returns nothing
    call BlzSetUnitWeaponRealFieldBJ(u, UNIT_WEAPON_RF_ATTACK_RANGE, 0, 600.0)
    call BlzSetUnitWeaponBooleanField(u, UNIT_WEAPON_BF_ATTACKS_ENABLED, 1, false)
endfunction
`;

const notes = [];
const realInfo = console.info;
console.info = (...a) => notes.push(a.join(' '));
const interp = buildInterpreter([common, COMPAT_PRELUDE, blizzard, SRC], { hooks, blzIndexBase: 0 });
interp.callFunction('Make', []);
console.info = realInfo;

const call = (fn) => interp.callFunction(fn, []);

console.log('--- the constants reach the table ---');
check('the primary attribute comes back as the row says', call('PrimaryAttr').n, 2);
check('an integer field reads the row', call('Level').n, 7);
check('…and another one', call('Bounty').n, 33);
check('a real field reads the row', call('StrPerLevel').n, 2.5);
check('…and is not the neighbouring constant', call('IntPerLevel').n, 3.75);
check('a scale', call('Scale').n, Math.fround(1.15)); // a real is a single (#438)
check('a range', call('Acquire').n, 640);
check('a boolean field', call('IsHero').b, true);
check('…and a false one', call('IsBuilding').b, false);
check('two constants are two handles', call('FieldsDiffer').b, true);

console.log('\n--- what we do not have, we do not invent ---');
check('an unanswered field is the typed default', call('Unanswered').n, 0);
check('a per-unit write reaches the engine', call('WriteScale').b, true);
check("…as the field's key and value", JSON.stringify(writes[0]), JSON.stringify(['scalingValue', 1.5, 0]));
call('WriteDefense');
check('an integer field crosses as its integer (the Damage Engine restores DIVINE = 6)', JSON.stringify(writes[1]), JSON.stringify(['defenseType', 6, 0]));
check('a field with nowhere to land answers false', call('WriteNowhere').b, true);

console.log('\n--- the current values (HP, mana, fly height, sight) ---');
check('UNIT_RF_HP/_MANA/_FLY_HEIGHT/_SIGHT_RADIUS and UNIT_IF_POINT_VALUE are answered', call('Current').s, '412.500/77.000/240.000/800.000/135');
writes.length = 0;
check('…and their writes are taken', call('CurrentSet').b, true);
check('…each under its own key', JSON.stringify(writes), JSON.stringify([['life', 100, 0], ['mana', 20, 0], ['flyHeight', 50, 0], ['sightRadius', 300, 0]]));

console.log('\n--- a hero\'s attributes ---');
check('UNIT_IF_STRENGTH / _PERMANENT / _WITH_BONUS are answered', call('Attrs').s, '21/21/24');
writes.length = 0;
check('…and their writes are taken', call('AttrsSet').b, true);
check('…under their own keys', JSON.stringify(writes), JSON.stringify([['agility', 7, 0], ['intelligencePermanent', 9, 0]]));

console.log('\n--- the weapon fields ---');
check("a weapon field's index is the map's (1 on a 1.31+ map is the second slot)", call('WeaponRange').n, 101);
writes.length = 0;
call('WeaponRangeSet');
check('…and its writes go to that slot', JSON.stringify(writes), JSON.stringify([['weaponAttackRange', 600, 0], ['weaponAttacksEnabled', 0, 1]]));

console.log('\n--- the prelude and the table cannot drift ---');
const jass = fieldConstantsJass();
for (const [family, list] of [['UNIT_IF', UNIT_INTEGER_FIELDS], ['UNIT_RF', UNIT_REAL_FIELDS], ['UNIT_BF', UNIT_BOOLEAN_FIELDS]]) {
  for (const [i, f] of list.entries()) {
    if (!jass.includes(`${f.name} = Convert`) || !jass.includes(`(${i})`)) {
      console.log(`FAIL  ${f.name} is not declared at index ${i}`);
      failures++;
    }
  }
}
{
  // Every unit and weapon family, the ability fields (the curated rows and the later game's table,
  // compat/blzFieldTable.ts) and the item fields — all generated by the same function.
  const B = require(join(BUILD, 'compat', 'blzFields.js'));
  const declared = jass.split('\n').filter((l) => l.includes('constant'));
  check('every constant is generated once', declared.length,
    B.UNIT_FIELD_FAMILIES.reduce((n, f) => n + f.fields.length, 0) + B.ALL_ABILITY_FIELDS.length + B.ITEM_FIELDS.length);
  const names = declared.map((l) => l.trim().split(/\s+/)[2]);
  check('…and no name twice', names.filter((n, i) => names.indexOf(n) !== i).join(',') || 'none', 'none');
}

console.log(failures ? `\n${failures} failure(s).` : '\nAll field-accessor checks passed.');
process.exit(failures ? 1 : 0);
