// NOTHING THE RULES MAKE MAY BE LOST ON ITS WAY TO THE PLAYER (docs/rules-thread.md "The check").
//
// A match played alone runs its rules on their own thread and the page is a client of it, as a LAN
// player is. So whatever the rules make has to be CARRIED to the page, and for months the way to
// find one that was not was to miss it in play: silent blows, silent wards, no "Upgrade complete",
// a stunned hero whose buttons looked live. This asks instead, of the code itself (the TypeScript
// compiler answers, not a search for text), and fails until somebody has said how a new thing gets
// across, or why it need not:
//
//   1. a unit's FIELD that the screen reads and no payload writes, read directly or through a
//      question put to the sim (`weaponVs`, `itemsLockedFor`). The same for the records a unit
//      carries (an ability, a buff, a building) and the ones beside it (a mine, a missile);
//   2. a QUEUE of the sim's (`drain…`) with no route;
//   3. a lane of the payload that one end never fills or the other never empties;
//   4. a sound or a picture made in code the page never reaches (below a `frozenClient` return).
//
// It says nothing about whether a payload's value is RIGHT: sim-snapshot-test and sim-wire-test do.
//
// Run: pnpm test page-reach
const { join, relative } = require("node:path");
const ts = require("typescript");
const REPO = join(__dirname, "..", "..");

// --- WHAT IS NOT SENT, AND WHY THAT IS RIGHT ------------------------------------------------------
// `own`:   the page has it by itself (the unit's TYPE says it, or the map does).
// `other`: it crosses under another name, or in a lane of its own.
// `rules`: only the end that runs the rules asks.
// `soft`:  the page may have it wrong and only be too WILLING: the order goes out and the rules
//          refuse it, with the same line.
// `known`: a real gap, left open; what the player misses is written down.
const FIELDS = {
  ward: "own: its type's classification",
  baseSpeed: "own: its type's (retypeRecord)",
  cargoSize: "own: its type's",
  depotGold: "own: its type's",
  depotLumber: "own: its type's",
  waterborne: "own: its type's",
  targClass: "own: its type's",
  ghostBody: "own: its type's",
  targetKey: "own: a destructible's body, made from the map on every machine",
  footprint: "own: its type's",
  cardRanks: "other: the ranks themselves are sent in place of the unit's own (snapshotFor)",
  commandedBy: "other: WorldSnapshot.allyCommanded",
  portalDestId: "other: WorldSnapshot.live's teleports (isTeleportTarget)",
  resId: "other: MineSnapshot.crew",
  resKind: "other: MineSnapshot.crew",
  inMineId: "other: MineSnapshot.crew",
  fieldOverrides: "other: the looks go by the script's own hooks (screenRelay), a blow's armour in its noise",
  bodyTurn: "other: `facing` is sent as it is drawn",
  pathStamp: "own: the ground it stands on, or its spot once it has come to rest",
  rootedStamp: "own: its type's pathing texture",
  guarding: "rules: set as the start gate lifts, for the computers",
  inPieces: "rules: a body between two forms takes no order",
  pauseFlag: "rules: a script's PauseUnit; the order is kept or refused there",
  paused: "soft: an item aimed at a paused unit",
  portalAbil: "soft: a second scroll pressed while one is read",
  entangler: "soft: which of two Trees of Life already holds a mine",
  doomed: "soft: an item aimed at a unit under Doom",
  detectFrom: "soft: an item aimed at what only a detector sees; the page is not told of a body it may not see",
  detectRadius: "soft: as detectFrom",
  path: "other: the dev drawer's Show Pathing asks for them (MapViewerScene.rulesAsked \"routes\")",
  waypoint: "other: as path",
};
const RECORDS = {
  "SimAbility.as": "own: derived on arrival (applyEngineering)",
  "SimTree.blighted": "own: the page paints its own blight (tickBlight); an undead axe's comes in WorldSnapshot.blightedTrees",
  "SimTree.blockRadius": "own: the map's",
  "SimWeapon.acquire": "own: its type's",
  "SimWeapon.showUI": "own: its type's",
  "SimWeapon.targets": "own: its type's",
  "WorkerState.deliversInPlace": "own: its type's",
  "WorkerState.minesInRing": "own: its type's",
  "FallenHero.keep": "rules: ReviveHero, a script's",
};
// Every queue, and its way to the player. `fx` and `notice` name the lane; `state` is told by the
// next payload being different (the applier's own lists); `page` is filled on the page itself.
const QUEUES = {
  drainSpellEffects: "fx: effects", drainSpellSplats: "fx: splats", drainSpellLightnings: "fx: lightnings",
  drainLightningStops: "fx: lightningStops", drainCastStarts: "fx: castStarts", drainCastFires: "fx: castFires",
  drainCombatTexts: "fx: texts", drainTreeHits: "fx: treeHits", drainPowerupPickups: "fx: pickups",
  drainMirrorMissiles: "fx: mirrors", drainHits: "fx: noises", drainChops: "fx: noises", drainAttackSwings: "fx: noises",
  drainAlerts: "notice: alerts", drainBuildCompletions: "notice: built", drainResearchCompletions: "notice: researched",
  drainUpgradeCompletions: "notice: upgraded", drainTrainedNotices: "notice: trained", drainLevelUps: "notice: levelUps",
  drainPossessed: "notice: possessed",
  drainDeaths: "other: WorldSnapshot.deaths", drainItemDeathsForWire: "other: WorldSnapshot.itemDeaths",
  drainFelledForWire: "other: WorldSnapshot.felledTrees", drainBlightedForWire: "other: WorldSnapshot.blightedTrees", drainFelledTrees: "page: fellTree, off WorldSnapshot.felledTrees",
  drainNoticesForWire: "other: WorldSnapshot.notices",
  drainRefusals: "other: MatchLink.refusePlayer", drainFoodStalls: "other: MatchLink.refusePlayer",
  drainRemovals: "state: ApplyResult.removed", drainMorphs: "state: ApplyResult.morphed", drainOwnerChanges: "state: ApplyResult.recoloured",
  drainItemSpawns: "state: ApplyResult.createdItems", drainItemRemovals: "state: ApplyResult.removedItems",
  drainSpawnedProjectiles: "state: ApplyResult.createdProjectiles", drainRemovedProjectiles: "state: ApplyResult.removedProjectiles",
  drainProjectileImpacts: "state: ApplyResult.removedProjectiles (one that fizzled bursts too)",
  drainAddedMines: "state: a mine the page has no record of (adoptMine)", drainDepletedMines: "state: a mine no longer listed (dropMine)",
  drainRemovedMines: "other: WorldSnapshot.goneMines (forgetMine)",
  drainBlightUpdates: "page: the page spreads its own blight (tickClient)",
  drainTrained: "rules: makes the unit, which then arrives as one", drainSummonRequests: "rules: as drainTrained",
  drainEntangleRequests: "rules: as drainTrained", drainDeadStructures: "rules: each side's memory of a building, sent as remembered",
  ...Object.fromEntries(["Death", "Damage", "Attack", "Order", "Spell", "Construct", "Summon", "SellUnit", "Upgrade", "Research", "Train", "Hero", "Item", "Load", "Rescue", "Decay"]
    .map((n) => [`drain${n}Events`, "rules: the map's triggers"])),
  drainUnitNews: "rules: the map's triggers",
};
const WAYS = { FIELDS: ["own", "other", "rules", "soft", "known"], RECORDS: ["own", "other", "rules", "soft", "known"], QUEUES: ["fx", "notice", "other", "state", "page", "rules"] };

let failed = 0;
const check = (what, bad, hint = "") => {
  if (bad.length) failed++;
  console.log(`${bad.length ? "  FAIL" : "  ok  "}  ${what}`);
  for (const b of bad) console.log(`          ${b}`);
  if (bad.length && hint) console.log(`        ${hint}`);
};

// --- THE PROGRAM ----------------------------------------------------------------------------------
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(join(REPO, "tsconfig.json"), ts.sys.readFile).config, ts.sys, REPO);
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const source = (path) => program.getSourceFile(join(REPO, path));
const rel = (f) => relative(REPO, f.fileName).replace(/\\/g, "/");
const at = (n) => { const f = n.getSourceFile(); return `${rel(f)}:${f.getLineAndCharacterOfPosition(n.getStart()).line + 1}`; };
const each = (root, visit) => { const go = (n) => { visit(n); ts.forEachChild(n, go); }; go(root); };
const top = (f, is, name) => f.statements.find((n) => is(n) && n.name?.text === name);
const declsOf = (n) => {
  const s = checker.getSymbolAtLocation(n);
  return (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s)?.declarations ?? [];
};

const world = source("src/sim/world.ts");
const simUnit = top(world, ts.isInterfaceDeclaration, "SimUnit");
const simWorld = top(world, ts.isClassDeclaration, "SimWorld");
const fields = new Map(simUnit.members.filter((m) => m.name).map((m) => [m, m.name.getText()]));
/** What draws, sounds and takes the player's hand: the code whose every read must be true on the page. */
const screen = program.getSourceFiles().filter((f) => !f.isDeclarationFile
  && /^src\/(render|ui|audio)\/|^src\/game\/(rts|observerView|autoCamera|renderUnit)\.ts$/.test(rel(f)));

const assigned = (n) => ts.isBinaryExpression(n.parent) && n.parent.left === n && n.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
const inSim = (d) => d.getSourceFile().fileName.includes("/src/sim/");
/** The unit fields a piece of code reads, and the sim's own functions it calls. */
function readsOf(root) {
  const reads = [], calls = [];
  each(root, (n) => {
    if (ts.isPropertyAccessExpression(n)) {
      for (const d of declsOf(n.name)) {
        if (fields.has(d)) { if (!assigned(n)) reads.push([fields.get(d), n]); }
        else if (ts.isFunctionLike(d) && d.body && inSim(d)) calls.push([d, n]);
      }
    } else if (ts.isIdentifier(n) && ts.isCallExpression(n.parent) && n.parent.expression === n) {
      for (const d of declsOf(n)) if (ts.isFunctionDeclaration(d) && d.body && inSim(d)) calls.push([d, n]);
    } else if (ts.isBindingElement(n) && ts.isObjectBindingPattern(n.parent)) {
      const p = checker.getTypeAtLocation(n.parent).getProperty((n.propertyName ?? n.name).getText());
      for (const d of p?.declarations ?? []) if (fields.has(d)) reads.push([fields.get(d), n]);
    }
  });
  return { reads, calls };
}

// --- 1. THE FIELDS --------------------------------------------------------------------------------
const sent = new Set();
/** Written whole (`u.hp = `), in part (`u.building.queue = `, `Object.assign(u.rally, …)`), or slot by
 *  slot (`for (const w of u.weapons)`): what a part leaves out is the records' business below. */
const written = (n) => {
  let top = n;
  while ((ts.isPropertyAccessExpression(top.parent) || ts.isParenthesizedExpression(top.parent)) && top.parent.expression === top) top = top.parent;
  const p = top.parent;
  if (ts.isBinaryExpression(p)) return p.left === top && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
  if (ts.isCallExpression(p)) return p.arguments[0] === top && p.expression.getText() === "Object.assign";
  return ts.isForOfStatement(p) && p.expression === top;
};
each(source("src/game/snapshotApply.ts"), (n) => {
  if (ts.isPropertyAccessExpression(n)) for (const d of declsOf(n.name)) if (fields.has(d) && (fields.get(d) === "id" || written(n))) sent.add(fields.get(d)); // the id is what a payload is matched by
});
/** field → the first place that reads it */
const unsent = new Map();
const note = (field, where) => { if (!sent.has(field) && !unsent.has(field)) unsent.set(field, where); };

const MUTATES = new Set(["push", "pop", "splice", "shift", "unshift", "set", "delete", "add", "clear", "sort"]);
const memo = new Map();
const bodyOf = (d) => {
  let b = memo.get(d);
  if (b) return b;
  memo.set(d, (b = { ...readsOf(d.body), writes: false }));
  each(d.body, (n) => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
      && (ts.isPropertyAccessExpression(n.left) || ts.isElementAccessExpression(n.left)) && /^(this|u|t|unit)\./.test(n.left.getText())) b.writes = true;
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && MUTATES.has(n.expression.name.text)
      && n.expression.expression.getText().startsWith("this.")) b.writes = true;
  });
  return b;
};
/** Everything a function comes to, or null when it CHANGES the world: that is an order or a step,
 *  whose outcome is the rules' to tell, where a question's answer is shown as it stands. */
const question = (d) => {
  const seen = new Set([d]);
  for (const f of seen) {
    const b = bodyOf(f);
    if (b.writes) return null;
    for (const [c] of b.calls) seen.add(c);
  }
  return seen;
};
const asked = new Map();
for (const f of screen) {
  const { reads, calls } = readsOf(f);
  for (const [field, n] of reads) note(field, at(n));
  for (const [d, n] of calls) if (!asked.has(d)) asked.set(d, n);
}
let questions = 0;
for (const [d, n] of asked) {
  const all = question(d);
  if (!all) continue;
  questions++;
  for (const f of all) for (const [field] of bodyOf(f).reads) note(field, `${at(n)} through ${d.name?.getText()}`);
}
check("the unit's fields, the payload and the screen were all found",
  [fields.size > 300, sent.size > 90, screen.length > 50, questions > 60].every(Boolean) ? [] : [`${fields.size} fields, ${sent.size} sent, ${screen.length} files, ${questions} questions`]);
check("every unit field the screen reads is sent, or sorted", [...unsent].filter(([f]) => !(f in FIELDS)).map(([f, where]) => `${f}  (${where})`),
  "Send it (UnitSnapshot, snapshotFor, applyUnitFields, snapshotWire), or say in FIELDS above why the page has it anyway.");
check("no sorted field is sent now, or read by nobody", Object.keys(FIELDS).filter((f) => !unsent.has(f)), "Take it out of FIELDS.");

const recordOf = new Map();
for (const n of world.statements) {
  if (!ts.isInterfaceDeclaration(n) || !/^(Sim(Weapon|Projectile|Ability|Buff|Corpse|Item|Mine|Tree)|FallenHero|ShopStock|BuildingState|WorkerState)$/.test(n.name.text)) continue;
  for (const m of n.members) if (m.name) recordOf.set(m, `${n.name.text}.${m.name.getText()}`);
}
const crossing = new Set();
for (const path of ["src/game/snapshot.ts", "src/game/snapshotWire.ts", "src/game/snapshotApply.ts"]) {
  each(source(path), (n) => {
    if (ts.isPropertyAccessExpression(n) || ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) crossing.add(n.name.getText());
  });
}
const lost = new Map();
for (const f of screen) {
  each(f, (n) => {
    if (!ts.isPropertyAccessExpression(n) || crossing.has(n.name.text)) return;
    for (const d of declsOf(n.name)) if (recordOf.has(d) && !lost.has(recordOf.get(d))) lost.set(recordOf.get(d), at(n));
  });
}
check("the records were found", recordOf.size > 100 ? [] : [`${recordOf.size} fields`]);
check("every field of a record the screen reads crosses, or is sorted", [...lost].filter(([k]) => !(k in RECORDS)).map(([k, where]) => `${k}  (${where})`),
  "Carry it in src/game/snapshotWire.ts, or say in RECORDS above why not.");
check("no sorted record field crosses now, or is read by nobody", Object.keys(RECORDS).filter((k) => !lost.has(k)), "Take it out of RECORDS.");

// --- 2. THE QUEUES --------------------------------------------------------------------------------
const queues = simWorld.members.filter((m) => ts.isMethodDeclaration(m) && /^drain[A-Z]/.test(m.name.getText())
  && !m.modifiers?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword)).map((m) => m.name.getText());
check("the queues were found", queues.length > 50 ? [] : [`${queues.length}`]);
check("every queue of the sim has a way to the player", queues.filter((q) => !(q in QUEUES)),
  "Give it a lane (FxSnapshot for a sight or a sound, WireNotices for one player's news) and name it in QUEUES above.");
check("no sorted queue is gone", Object.keys(QUEUES).filter((q) => !queues.includes(q)));
check("every reason says which way it goes", Object.entries({ FIELDS, RECORDS, QUEUES })
  .flatMap(([table, rows]) => Object.entries(rows).filter(([, why]) => !WAYS[table].includes(why.split(":")[0])).map(([k, why]) => `${table}.${k}: ${why}`)));

// --- 3. THE LANES ---------------------------------------------------------------------------------
const lanes = (file, name) => top(file, ts.isInterfaceDeclaration, name).members.map((m) => m.name.getText());
const fxLanes = lanes(source("src/game/snapshot.ts"), "FxSnapshot");
const noticeLanes = lanes(world, "WireNotices");
const named = (way) => new Set(Object.values(QUEUES).filter((w) => w.startsWith(`${way}: `)).map((w) => w.slice(way.length + 2)));
check("every fx lane has a queue behind it, and every queue a lane that is there",
  [...fxLanes.filter((l) => !named("fx").has(l)), ...[...named("fx")].filter((l) => !fxLanes.includes(l))]);
check("every notice too", [...noticeLanes.filter((l) => !named("notice").has(l)), ...[...named("notice")].filter((l) => !noticeLanes.includes(l))]);
const accesses = (root, on) => { const out = new Set(); each(root, (n) => { if (ts.isPropertyAccessExpression(n) && on.test(n.expression.getText())) out.add(n.name.text); }); return out; };
const method = (cls, name) => cls.members.find((m) => m.name?.getText() === name);
const rts = source("src/game/rts.ts").statements.find(ts.isClassDeclaration);
const filled = accesses(rts, /^this\.wireFx$/), emptied = accesses(method(rts, "applySnapshot"), /^fx$/);
check("the rules' end fills every fx lane", fxLanes.filter((l) => !filled.has(l)));
check("the page empties every fx lane", fxLanes.filter((l) => !emptied.has(l)));
const told = accesses(simWorld, /^this\.noticeWire$/), heard = method(simWorld, "receiveNotices").getText();
check("the sim tells every notice", noticeLanes.filter((l) => !told.has(l)));
check("the page hears every notice", noticeLanes.filter((l) => !new RegExp(`\\b${l}\\b`).test(heard)));

// --- 4. NOTHING PLAYED WHERE NOBODY IS ------------------------------------------------------------
const PLAYS = /^(sounds|hud)$/, SHOWS = /^(spawnEffect|showAlert)$/;
/** Every sound or picture a file makes in code a client does not reach. One call deep. */
function playedToNobody(file) {
  const methods = new Map();
  for (const c of file.statements.filter(ts.isClassDeclaration)) for (const m of c.members) if (m.name && m.body) methods.set(m.name.getText(), m);
  const plays = (n) => ts.isPropertyAccessExpression(n) && n.expression.kind === ts.SyntaxKind.ThisKeyword
    && (PLAYS.test(n.name.text) || (SHOWS.test(n.name.text) && ts.isCallExpression(n.parent)));
  const out = [];
  const look = (root) => each(root, (n) => {
    if (plays(n)) return void out.push(`${at(n)} this.${n.name.text}`);
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.expression.kind !== ts.SyntaxKind.ThisKeyword) return;
    const called = methods.get(n.expression.name.text);
    let deep = false;
    if (called) each(called.body, (x) => { deep ||= plays(x); });
    if (deep) out.push(`${at(n)} this.${n.expression.name.text}()`);
  });
  each(file, (n) => {
    if (!ts.isIfStatement(n) || !/\bfrozenClient\b/.test(n.expression.getText())) return;
    const forRules = /!\s*[\w.?!]*\bfrozenClient\b/.test(n.expression.getText());
    if (forRules) return look(n.thenStatement);
    const then = n.thenStatement;
    const leaves = ts.isReturnStatement(then) || (ts.isBlock(then) && then.statements.some(ts.isReturnStatement));
    if (leaves && ts.isBlock(n.parent) && !/&&/.test(n.expression.getText())) n.parent.statements.slice(n.parent.statements.indexOf(n) + 1).forEach(look);
  });
  return out;
}
{
  // The ward's own bug, as it stood: this must be able to see it.
  const was = ts.createSourceFile("ward.ts", `class S { sounds; rts; say() { this.sounds?.play(); }
    a() { if (this.rts?.frozenClient) return; for (const s of q) { if (s.art) emit(s); else this.sounds?.playModelBirthSound(s); } }
    b() { if (!this.rts?.frozenClient) this.say(); }
    c() { if (this.rts?.frozenClient) return this.hear(); this.route(); } }`, ts.ScriptTarget.Latest, true);
  check("a sound below the client's return is seen, and one a call away", playedToNobody(was).length === 2 ? [] : playedToNobody(was));
}
check("nothing is played or shown only where the rules run", ["src/render/mapViewer.ts", "src/game/rts.ts"].flatMap((f) => playedToNobody(source(f))),
  "Send it through the sim's queues (SimWorld.emitEffectAt / emitBirthSoundAt, noticeWire): on the rules thread there is nobody to hear it.");

console.log(`\n${unsent.size + lost.size} unsent fields read, all sorted; ${queues.length} queues; ${fxLanes.length + noticeLanes.length} lanes`);
console.log("Left open:");
for (const [k, why] of Object.entries({ ...FIELDS, ...RECORDS })) if (why.startsWith("known: ") && !/: as /.test(why)) console.log(`  ${k}: ${why.slice(7)}`);
process.exit(failed ? 1 : 0);
