// Order ids are the ENGINE's (src/jass/orders.ts, src/jass/orderIds.ts).
//
//   npx tsc -p tools/tsconfig.jass.json && node tools/tests/jass-order-ids-test.cjs
//
// `OrderId("blizzard")` is 852089 in every Warcraft III, and a script may write the number
// instead of the name. Hand-written and optimised scripts do: the install's own
// `Maps\Download\DotA v6.77b AI` issues orders by raw id more than a thousand times and drives
// its whole AI off comparisons like `GetUnitCurrentOrder(u) < 852000`. While every ability
// order was a number we MINTED, each of those was an order nobody recognised — a point order
// degraded to a plain move, so the computers' heroes walked at whatever they meant to cast on
// — and each comparison was against a number from the wrong space.
//
// What is pinned here:
//   • the vocabulary: names ↔ the real ids, both ways, with a string the engine never numbered
//     still getting a stable id of its own;
//   • the ISSUE natives hand the bridge the order's STRING for a raw id, which is what the sim
//     matches an ability by;
//   • the inventory's string-less orders (852008–852013 use a slot, 852002–852007 drag to one);
//   • `IssueNeutralImmediateOrderById` — a purchase on a player's behalf — reaches its hook
//     with the buyer, the shop and the ware, and answers what the hook answers;
//   • `GetOrderTargetItem` for an order aimed at an item;
//   • `IssueTargetOrder`'s target is a WIDGET (issue #294): an item leaves through
//     `issueItemOrder` with the ITEM's id — never through the unit hook, where that number
//     names some unrelated unit — and a destructable through its stand-in unit or, having
//     none (a tree), `issueTreeOrder` at its own spot. The group twin does the same.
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
const orders = require(join(BUILD, 'jass', 'orders.js'));

const SCRIPTS = join(REPO, 'Warcraft III', 'ExtractedData', 'merged', 'Scripts');
if (!existsSync(join(SCRIPTS, 'common.j'))) {
  console.error("Run `pnpm data:extract` first — this test reads the install's own common.j.");
  process.exit(2);
}
const common = new TextDecoder('windows-1252').decode(readFileSync(join(SCRIPTS, 'common.j')));

let failures = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

console.log('the vocabulary');
check('attack keeps its id', orders.orderStringToId('attack'), 851983);
check('smart keeps its id', orders.orderStringToId('smart'), 851971);
check('blizzard is the engine\'s 852089', orders.orderStringToId('blizzard'), 852089);
check('channel is 852600', orders.orderStringToId('channel'), 852600);
check('…case and padding do not matter', orders.orderStringToId('  ThunderBolt '), 852095);
check('852089 reads back as blizzard', orders.orderIdToString(852089), 'blizzard');
check('852218 is carrionswarm', orders.orderIdToString(852218), 'carrionswarm');
check('a number that names no order has no string', orders.orderIdToString(852008), '');
const minted = orders.orderStringToId('amapsownorder');
check('a string the engine never numbered is minted above the engine\'s block', minted > 0xd0fff, true);
check('…stably', orders.orderStringToId('amapsownorder'), minted);
check('…and reads back', orders.orderIdToString(minted), 'amapsownorder');
check('an ability order is one', orders.isAbilityOrder(852089), true);
check('…a generic order is not', orders.isAbilityOrder(851983), false);
check('…nor is a number that names nothing', orders.isAbilityOrder(852008), false);
check('852008 uses slot 0', orders.itemUseSlot(852008), 0);
check('852013 uses slot 5', orders.itemUseSlot(852013), 5);
check('852014 uses no slot', orders.itemUseSlot(852014), -1);
check('852002 drags to slot 0', orders.itemDragSlot(852002), 0);
check('852008 is not a drag', orders.itemDragSlot(852008), -1);

console.log('\nthe natives');
const issued = [];
const neutral = [];
const itemOrders = [];
const treeOrders = [];
const hooks = {
  unitTypeByName: (name) => (name === 'custom_h00A' ? 'h00A' : ''),
  issueUnitOrder: (unitId, orderId, order, kind, x, y, targetId) => (issued.push({ unitId, orderId, order, kind, x, y, targetId }), order !== 'refuseme'),
  issueItemOrder: (unitId, orderId, order, itemId) => (itemOrders.push({ unitId, orderId, order, itemId }), true),
  issueTreeOrder: (unitId, orderId, order, x, y) => (treeOrders.push({ unitId, orderId, order, x, y }), true),
  // Record 5 is a gate with a unit standing in for it (sim id 900); record 6 is a tree.
  findDestructable: (typeId) => (typeId === 'LTg1' ? 5 : 6),
  destructableInfo: (id) => ({ id, typeId: id === 5 ? 'LTg1' : 'LTlt', name: '', x: id * 100, y: id * 10, life: 50, maxLife: 50 }),
  destructableUnit: (id) => (id === 5 ? 900 : 0),
  issueNeutralOrder: (player, shopId, orderId, kind) => (neutral.push({ player, shopId, orderId, kind }), orderId === 0x68666f6f /* 'hfoo' */),
};
const src = `
globals
    integer seenOrder = 0
    integer seenItemType = 0
    boolean seenWidget = false
endglobals
function Ids takes nothing returns boolean
    return OrderId("blizzard") == 852089 and OrderId("attack") == 851983 and OrderId2String(852600) == "channel"
endfunction
function NoName takes nothing returns boolean
    return OrderId2String('h00A') == null // what sends OrderId2StringBJ on to UnitId2String
endfunction
function PointByTypeName takes unit u returns boolean
    return IssuePointOrder(u, "custom_h00A", 30., 40.)
endfunction
function PointById takes unit u returns boolean
    return IssuePointOrderById(u, 852089, 10., 20.)
endfunction
function ImmediateById takes unit u returns boolean
    return IssueImmediateOrderById(u, 852008)
endfunction
function ByName takes unit u, unit t returns boolean
    return IssueTargetOrder(u, "thunderbolt", t)
endfunction
function AtItem takes unit u, item i returns boolean
    return IssueTargetOrder(u, "smart", i) // Blizzard.j IssueTargetItemOrder, verbatim
endfunction
function AtGate takes unit u returns boolean
    return IssueTargetOrder(u, "smart", CreateDestructable('LTg1', 0., 0., 0., 1., 0))
endfunction
function AtTree takes unit u returns boolean
    return IssueTargetOrder(u, "harvest", CreateDestructable('LTlt', 0., 0., 0., 1., 0))
endfunction
function GroupAtItem takes unit u, item i returns boolean
    local group g = CreateGroup()
    call GroupAddUnit(g, u)
    return GroupTargetOrder(g, "attack", i)
endfunction
function Buy takes unit shop returns boolean
    return IssueNeutralImmediateOrderById(Player(3), shop, 'hfoo')
endfunction
function BuyRefused takes unit shop returns boolean
    return IssueNeutralImmediateOrderById(Player(3), shop, 'hpea')
endfunction
function OnOrder takes nothing returns nothing
    set seenOrder = GetIssuedOrderId()
    set seenItemType = GetItemTypeId(GetOrderTargetItem())
    set seenWidget = GetOrderTarget() != null
endfunction
function Listen takes nothing returns nothing
    local trigger t = CreateTrigger()
    call TriggerRegisterPlayerUnitEvent(t, Player(1), EVENT_PLAYER_UNIT_ISSUED_TARGET_ORDER, null)
    call TriggerAddAction(t, function OnOrder)
endfunction
`;
// As a match does it: with a vocabulary taught, a string outside it is no order.
orders.learnOrderStrings(['thunderbolt']);
const interp = buildInterpreter([common, src], { hooks });
const rt = interp.rt;
const g = (n) => rt.globals.get(n);
const u = rt.unitForSim({ id: 11, typeId: 'Hpal', owner: 1, x: 0, y: 0, facing: 0 });
const t = rt.unitForSim({ id: 12, typeId: 'hfoo', owner: 2, x: 5, y: 5, facing: 0 });
const shop = rt.unitForSim({ id: 13, typeId: 'ngme', owner: 15, x: 9, y: 9, facing: 0 });

check('OrderId / OrderId2String answer with the engine\'s numbers', interp.callFunction('Ids', []).b, true);
check('OrderId2String is null for an id that names no order', interp.callFunction('NoName', []).b, true);
check('a raw-id point order is issued', interp.callFunction('PointById', [u]).b, true);
check('…carrying the order\'s STRING for the sim to match an ability by', issued.at(-1), { unitId: 11, orderId: 852089, order: 'blizzard', kind: 'point', x: 10, y: 20, targetId: 0 });
interp.callFunction('ImmediateById', [u]);
check('a string-less order travels by its number alone', issued.at(-1), { unitId: 11, orderId: 852008, order: '', kind: 'immediate', x: 0, y: 0, targetId: 0 });
interp.callFunction('ByName', [u, t]);
check('an order by NAME carries the same number a script would write', issued.at(-1), { unitId: 11, orderId: 852095, order: 'thunderbolt', kind: 'target', x: 0, y: 0, targetId: 12 });

check('a unit type\'s NAME is an order: the structure a builder raises', interp.callFunction('PointByTypeName', [u]).b, true);
check('…carried as that type\'s rawcode', issued.at(-1), { unitId: 11, orderId: 0x68303041, order: '', kind: 'point', x: 30, y: 40, targetId: 0 });

check('a neutral purchase answers what the sale answered', interp.callFunction('Buy', [shop]).b, true);
check('…and was asked of the shop, for the buyer, for that ware', neutral.at(-1), { player: 3, shopId: 13, orderId: 0x68666f6f, kind: 'immediate' });
check('a refused sale answers false', interp.callFunction('BuyRefused', [shop]).b, false);

console.log('\na target is a widget');
// Item 12 shares its number with unit `t` on purpose: read as a unit id it is that Footman.
const it = rt.itemForSim({ id: 12, typeId: 'ratc', charges: 0, x: 3, y: 4 });
const before = issued.length;
check('IssueTargetOrder at an item takes', interp.callFunction('AtItem', [u, it]).b, true);
check('…as an ITEM order, with the item\'s id', itemOrders.at(-1), { unitId: 11, orderId: 851971, order: 'smart', itemId: 12 });
check('…and never as an order at the unit holding that number', issued.length, before);
check('a group order at an item takes', interp.callFunction('GroupAtItem', [u, it]).b, true);
check('…as an item order for each member', itemOrders.at(-1), { unitId: 11, orderId: 851983, order: 'attack', itemId: 12 });
check('…and still not as a unit order', issued.length, before);
check('a destructable with a stand-in unit takes', interp.callFunction('AtGate', [u]).b, true);
check('…as a unit order at the stand-in', issued.at(-1), { unitId: 11, orderId: 851971, order: 'smart', kind: 'target', x: 0, y: 0, targetId: 900 });
check('a tree takes', interp.callFunction('AtTree', [u]).b, true);
check('…as a tree order at the record\'s own spot', treeOrders.at(-1), { unitId: 11, orderId: orders.orderStringToId('harvest'), order: 'harvest', x: 600, y: 60 });

console.log('\nan order aimed at an item');
interp.callFunction('Listen', []);
interp.pumpOrderEvents([{
  unit: { id: 11, typeId: 'Hpal', owner: 1, x: 0, y: 0, facing: 0 }, orderId: 851971, kind: 'target', x: 0, y: 0, target: null,
  item: { id: 77, typeId: 'ratc', charges: 0, x: 3, y: 4 },
}]);
check('GetIssuedOrderId is smart', g('seenOrder')?.n, 851971);
check('GetOrderTargetItem is the item', g('seenItemType')?.n, 0x72617463 /* 'ratc' */);
check('…and GetOrderTarget, the widget, is it too', g('seenWidget')?.b, true);

console.log(failures ? `\n${failures} FAILED` : '\nall order-id checks passed');
process.exit(failures ? 1 : 0);
