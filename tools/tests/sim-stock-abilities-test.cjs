// Headless check of the stock abilities the engine used to DROP as unknown codes — the melee
// units' own buttons (Taunt, War Club, Sentinel, Spell Steal, Mana Flare, Phoenix Fire, the
// research-gated attack passives, Mount/Dismount, Wander…) and the campaign Dreadlord's two, which
// "Bleach vs One Piece" and "Balanced Hero Survival" build on (docs/map-compatibility.md "Stock
// abilities a map hands out").
//
// Every unit is built from the install's own rows (Units\*.slk + *AbilityFunc.txt via
// `pnpm data:extract`), so each number asserted below is the game's column, not a transcription.
// No tech tree is wired into these worlds, so every `Requires` reads as met — which is what lets
// the research-gated passives be exercised without researching them.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const fs = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld, weaponsFromDef } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { loadAbilityRegistry, KNOWN_ABILITIES } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));
const { loadUnitRegistry, autoArmed } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

const EXTRACT = join(REPO, "Warcraft III", "ExtractedData", "merged");
if (!fs.existsSync(join(EXTRACT, "Units", "AbilityData.slk"))) {
  console.log("skip  no extracted game data (run `pnpm data:extract`)");
  process.exit(0);
}
const vfs = {
  label: "ExtractedData",
  rawBytes(p) {
    let dir = EXTRACT;
    for (const part of p.split("\\")) {
      const hit = fs.readdirSync(dir).find((n) => n.toLowerCase() === part.toLowerCase());
      if (!hit) return null;
      dir = join(dir, hit);
    }
    return fs.statSync(dir).isFile() ? new Uint8Array(fs.readFileSync(dir)) : null;
  },
  exists: () => false,
  list: () => [],
};
const ABILITIES = loadAbilityRegistry(vfs);
const UNITS = loadUnitRegistry(vfs);

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

const W = 200, H = 200;
const DT = 1 / 32;
function world() {
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  return new SimWorld(grid, 1, ABILITIES, undefined, UNITS);
}
let nextId = 1;
/** A unit from its own row, as RtsController.buildInitialAbilities lists it — `heroLevel` puts
 *  every hero skill at that rank. */
function spawn(w, typeId, x, y, owner, team, heroLevel = 0) {
  const def = UNITS.get(typeId);
  if (!def) throw new Error(`no unit ${typeId}`);
  const abilities = [];
  for (const id of def.abilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: 1, cooldownLeft: 0, autocastOn: autoArmed(def, id, a.code) });
  }
  for (const id of def.heroAbilities) {
    const a = ABILITIES.get(id);
    if (a && KNOWN_ABILITIES[a.code]) abilities.push({ id, code: a.code, level: heroLevel, cooldownLeft: 0, autocastOn: false });
  }
  const flying = def.moveType === "fly";
  return w.add(
    {
      id: nextId++, owner, team, race: def.race, typeId: def.id, x, y, facing: 0,
      speed: def.speed, turnRate: def.turnRate, radius: def.collision || 16, flying, flyHeight: flying ? def.moveHeight : 0,
      sightDay: def.sightDay || 1400, sightNight: def.sightNight || 800,
      hp: def.hitPoints, maxHp: def.hitPoints, mana: def.mana, maxMana: def.mana,
      armor: def.armor, armorType: def.armorType, weapons: weaponsFromDef(def),
      castPoint: def.castPoint, castBackswing: def.castBackswing, targetedAs: flying ? "air" : "ground", moveType: flying ? "fly" : "foot",
      worker: null, depotGold: false, depotLumber: false, isHero: def.isHero,
    },
    null,
    { abilities, level: def.level, isPeon: def.classification.includes("peon"), building: def.isBuilding ? {} : undefined },
  );
}
const run = (w, secs) => { for (let t = 0; t < secs; t += DT) w.tick(DT); };
const has = (u, code) => u.abilities.some((a) => a.code === code);
const C = 3200; // the middle of the 200×200-cell world (32-unit cells)

console.log("the units carry them now (buildInitialAbilities keeps only KNOWN codes)");
{
  const w = world();
  const carries = (type, code) => has(spawn(w, type, C, C, 0, 0, 1), code);
  check("Mountain Giant: Taunt and War Club", [carries("emtg", "Atau"), carries("emtg", "Agra")], [true, true]);
  check("Huntress: Sentinel; Spell Breaker: Spell Steal; Faerie Dragon: Mana Flare", [carries("esen", "Aesn"), carries("hspt", "Asps"), carries("efdr", "Amfl")], [true, true, true]);
  check("Phoenix: Phoenix Fire; Flying Machine: Flak Cannons + Detect", [carries("hphx", "Apxf"), carries("hgyr", "Aflk"), carries("hgyr", "Agyv")], [true, true, true]);
  check("Frost Wyrm: Freezing Breath; Chimaera: Corrosive Breath + Lightning Attack", [carries("ufro", "Afrz"), carries("echm", "Acor"), carries("echm", "Alit")], [true, true, true]);
  check("Archer: Mount (Acoi); Hippogryph Rider: Dismount", [carries("earc", "Acoi"), carries("ehpr", "Adec")], [true, true]);
  check("critters Wander; the Brood Mother spawns spiders", [carries("nsha", "Awan"), carries("nsbm", "Aspd")], [true, true]);
  check("Mal'Ganis: Dark Conversion and Soul Preservation", [carries("Umal", "ANdc"), carries("Umal", "ANsl")], [true, true]);
  check("Akama's Shadow Meld (Ahid) is the Ashm stance", ABILITIES.get("Ahid")?.code, "Ashm");
}

console.log("\nDetect (Gyrocopter): True Sight at Rng1 900");
{
  const w = world();
  const g = spawn(w, "hgyr", C, C, 0, 0);
  w.tick(DT);
  check("a Flying Machine sees invisible units out to 900", g.detectRadius, 900);
}

console.log("\nSpawn Spiders (Aspd): DataA of DataB where it died");
{
  const w = world();
  const bm = spawn(w, "nsbm", C, C, 2, 2);
  w.drainSummonRequests();
  w.kill(bm);
  const reqs = w.drainSummonRequests();
  check("the Brood Mother leaves two Spiders (nspr), her owner's", reqs.map((r) => [r.unitId, r.owner, r.summonLeft]), [["nspr", 2, 0], ["nspr", 2, 0]]);
}

console.log("\nSpawn Hydra Hatchling (Aspt, base Aspd): the Hydra comes apart (issue #354)");
{
  // `nhyd`'s abilList is "Aspo, Aspt" — the one stock row with a space after its comma.
  check("the Hydra's list is read trimmed", UNITS.get("nhyd")?.abilities, ["Aspo", "Aspt"]);
  const w = world();
  const hy = spawn(w, "nhyd", C, C, 2, 2);
  w.drainSummonRequests();
  w.kill(hy);
  check("a dying Hydra leaves two Hydra Hatchlings (nhyh)", w.drainSummonRequests().map((r) => r.unitId), ["nhyh", "nhyh"]);
}

console.log("\nTaunt (Atau): the nearest enemies attack the Giant, again after DataE");
{
  const w = world();
  const giant = spawn(w, "emtg", C, C, 0, 0);
  const near = spawn(w, "hfoo", C + 200, C, 1, 1);
  const far = spawn(w, "hfoo", C + 2500, C, 1, 1); // beyond its own acquisition of the Giant too
  check("the press is accepted", w.issueCast(giant.id, "Atau", 0, giant.x, giant.y), true);
  run(w, 0.5);
  check("a Footman inside Area1 450 is put on the Giant", [near.order, near.targetId], ["attack", giant.id]);
  check("…one outside it is left alone", far.targetId === giant.id, false);
}

console.log("\nPhoenix Fire (Apxf): thrown every Cool1, DataA on landing and DataB a second after");
{
  const w = world();
  const phx = spawn(w, "hphx", C, C, 0, 0);
  const foot = spawn(w, "hfoo", C + 300, C, 1, 1);
  foot.speed = 0;
  const hp0 = foot.hp;
  run(w, 1.2);
  check("the Footman took fire without the Phoenix being told to", foot.hp < hp0, true);
  check("…and is burning (the phoenixfire DoT)", foot.buffs.some((b) => b.group === "phoenixfire" && b.kind === "dot" && b.value === 2), true);
  void phx;
}
{
  const w = world();
  const phx = spawn(w, "hphx", C, C, 0, 0);
  const dryad = spawn(w, "edry", C + 300, C, 1, 1);
  dryad.speed = 0;
  const hp0 = dryad.hp;
  let thrown = 0;
  for (let t = 0; t < 2; t += DT) { w.tick(DT); thrown += w.drainSpawnedProjectiles().filter((p) => /phoenix/i.test(p.art)).length; }
  check("a magic-immune Dryad is never thrown at", [dryad.magicImmune, thrown, dryad.hp, dryad.buffs.some((b) => b.group === "phoenixfire")], [true, 0, hp0, false]);
  const foot = spawn(w, "hfoo", C + 450, C, 1, 1);
  foot.speed = 0;
  run(w, 1.5);
  check("…and a Footman standing behind her still burns", foot.buffs.some((b) => b.group === "phoenixfire"), true);
  void phx;
}

console.log("\nMana Flare (Amfl): an enemy cast inside 750 costs its caster mana × 3, up to 90");
{
  const w = world();
  const dragon = spawn(w, "efdr", C, C, 0, 0);
  const sorc = spawn(w, "hsor", C + 400, C, 1, 1);
  const victim = spawn(w, "hfoo", C + 600, C, 0, 0);
  for (const u of [dragon, sorc, victim]) u.weapons = []; // only the flare may hurt anybody here
  for (const a of sorc.abilities) a.autocastOn = false; // …and only the Slow we press is cast
  check("the flare lights", w.issueCast(dragon.id, "Amfl", 0, dragon.x, dragon.y), true);
  run(w, 1.5);
  check("…and she channels it", [dragon.order, dragon.pendingCast?.code], ["cast", "Amfl"]);
  const before = sorc.hp;
  w.drainSpellLightnings();
  w.drainSpellEffects();
  check("the Sorceress casts Slow beside her", w.issueCast(sorc.id, "Aslo", victim.id), true);
  run(w, 2);
  const bolts = w.drainSpellLightnings();
  check("one bolt, from the middle of the dragon and not her muzzle (launchY 70)", bolts.map((b) => [Math.round(b.sx), Math.round(b.sy)]), [[Math.round(dragon.x), Math.round(dragon.y)]]);
  const boom = w.drainSpellEffects().filter((e) => /ManaFlareBoltImpact/i.test(e.art));
  check("…and its thunder on the caster, the model's own sound event ([Bmfa] Specialart)", boom.map((e) => [e.targetId, e.anim, e.events]), [[sorc.id, "stand", true]]);
  const slowCost = ABILITIES.get("Aslo").levelData[0].cost; // 50
  check(`Slow (${slowCost} mana) cost the Sorceress min(${slowCost}×3, 90)`, Math.round(before - sorc.hp), Math.min(slowCost * 3, 90));
  const flare = dragon.abilities.find((a) => a.code === "Amfl");
  const [cd, mana] = [flare.cooldownLeft, dragon.mana];
  check("the button still answers under its own cooldown", [cd > 0, w.castUseError(dragon.id, "Amfl")], [true, null]);
  w.issueCast(dragon.id, "Amfl", 0, dragon.x, dragon.y);
  check("…and putting it out costs nothing and leaves the cooldown running", [flare.cooldownLeft, dragon.mana], [cd, mana]);
  w.tick(DT);
  check("…but lighting it again has to wait", w.castUseError(dragon.id, "Amfl"), "Cooldown");
  check("pressing it again puts the flare out", dragon.order === "cast" && dragon.pendingCast?.code === "Amfl", false);
  // …where MiscGame's `CanDeactivateManaFlare` allows it: 1 in melee since 2.0.2 (the patch
  // chain), 0 in 1.30.4's file and in every custom set (issue #444).
  const E = require(join(REPO, ".sim-build", "src", "data", "edition.js"));
  E.setMapDataSet("custom");
  run(w, 21); // `[Amfl] Cool1` = 20
  dragon.mana = Math.max(dragon.mana, 100);
  check("the flare lights again", w.issueCast(dragon.id, "Amfl", 0, dragon.x, dragon.y), true);
  run(w, 1.5);
  check("on a custom map the cooldown refuses the press", w.castUseError(dragon.id, "Amfl"), "Cooldown");
  check("on a custom map the second press is refused (CanDeactivateManaFlare 0)", w.issueCast(dragon.id, "Amfl", 0, dragon.x, dragon.y), false);
  check("…and the flare burns on", dragon.order === "cast" && dragon.pendingCast?.code === "Amfl", true);
  E.setMapDataSet("melee");
}

console.log("\nPhase Shift (Apsh): on from birth, and set off by a blow");
{
  const w = world();
  const dragon = spawn(w, "efdr", C, C, 0, 0);
  const foe = spawn(w, "earc", C + 300, C, 1, 1);
  for (const u of [dragon, foe]) u.weapons = [];
  const shift = dragon.abilities.find((a) => a.code === "Apsh");
  const row = ABILITIES.get("Apsh").levelData[0];
  const gone = () => dragon.buffs.some((b) => b.group === "Apsh");
  check("a Faerie Dragon is born with it on autocast ([efdr] auto=Apsh)", shift.autocastOn, true);
  run(w, 3);
  check("standing about sets nothing off", gone(), false);
  const [hp, mana] = [dragon.hp, dragon.mana];
  w.landDamage(dragon, 20, foe.id);
  w.tick(DT);
  check("the blow that sets it off lands, and she is gone", [dragon.hp < hp, gone(), dragon.invulnerable], [true, true, true]);
  check("…for the row's mana and cooldown", [Math.round(mana - dragon.mana), shift.cooldownLeft > row.cooldown - 0.2], [row.cost, true]);
  const hp1 = dragon.hp;
  w.landDamage(dragon, 20, foe.id);
  check("the next one finds nobody", dragon.hp, hp1);
  run(w, row.duration + 0.2);
  check("she is back after Dur1", [gone(), dragon.invulnerable, dragon.stunned], [false, false, false]);
  w.landDamage(dragon, 5, foe.id);
  w.tick(DT);
  check("…and does not shift again inside the cooldown", gone(), false);
  run(w, row.cooldown);
  w.issueCast(dragon.id, "Amfl", 0, dragon.x, dragon.y);
  run(w, 1.5);
  w.landDamage(dragon, 5, foe.id);
  w.tick(DT);
  check("nor out of a Mana Flare, which burns on", [gone(), dragon.order, dragon.pendingCast?.code], [false, "cast", "Amfl"]);
  w.stop(dragon.id);
  w.toggleAutocast(dragon.id, "Apsh");
  w.landDamage(dragon, 5, foe.id);
  w.tick(DT);
  check("nor with the autocast switched off", [shift.autocastOn, gone()], [false, false]);
}

console.log("\nWar Club (Agra): a tree comes out, slot 1 (siege) in hand for DataE strikes");
{
  const w = world();
  const giant = spawn(w, "emtg", C, C, 0, 0);
  const tree = w.addTree(C + 60, C);
  check("the Giant starts on his normal slot", giant.weapons.map((x) => x.enabled), [true, false]);
  check("the press is accepted", w.issueCast(giant.id, "Agra", 0, tree.x, tree.y), true);
  run(w, 2);
  check("the tree is gone", w.trees.has(tree.id), false);
  check("…and the club is in hand: slot 0 down, slot 1 (siege) up", giant.weapons.map((x) => x.enabled), [false, true]);
  check("…for DataE strikes", giant.warClub?.strikes, 15);
}

console.log("\nSpell Steal (Asps): a buff the enemy's side hung goes to the Spell Breaker's side");
{
  const w = world();
  const breaker = spawn(w, "hspt", C, C, 0, 0);
  const grunt = spawn(w, "ogru", C + 300, C, 1, 1);
  const shaman = spawn(w, "oshm", C + 500, C, 1, 1);
  w.spellApi.applyBuff(grunt, { kind: "haste", group: "bloodlust", timeLeft: 40, sourceId: shaman.id, value: 0.25, value2: 0.4, buffId: "Bblo" });
  // The Shaman's own Bloodlust autocast is switched off: its attack is MAGIC and the Spell
  // Breaker is magic immune, so it has nothing to swing at and would simply hang a fresh
  // Bloodlust on the Grunt fighting beside it — the steal is what is measured here.
  for (const a of shaman.abilities) a.autocastOn = false;
  check("the press is accepted", w.issueCast(breaker.id, "Asps", grunt.id), true);
  run(w, 1.5);
  check("the Grunt has lost its Bloodlust", grunt.buffs.some((b) => b.group === "bloodlust"), false);
  check("…and nobody has it: the Spell Breaker, the only friend in Area1, is magic immune", breaker.buffs.some((b) => b.group === "bloodlust"), false);
}
{
  // A magic-immune unit is passed over for one further away that is not, both ways round.
  const w = world();
  const breaker = spawn(w, "hspt", C, C, 0, 0);
  const second = spawn(w, "hspt", C + 250, C + 100, 0, 0);
  const foot = spawn(w, "hfoo", C - 200, C, 0, 0);
  const grunt = spawn(w, "ogru", C + 300, C, 1, 1);
  const shaman = spawn(w, "oshm", C + 500, C, 1, 1);
  for (const u of [breaker, second, foot, grunt, shaman]) { u.weapons = []; for (const a of u.abilities) a.autocastOn = false; }
  const has = (u, g) => u.buffs.some((b) => b.group === g);
  w.spellApi.applyBuff(grunt, { kind: "haste", group: "bloodlust", timeLeft: 40, sourceId: shaman.id, value: 0.25, value2: 0.4, buffId: "Bblo" });
  check("a steal with a Footman in reach is accepted", w.issueCast(breaker.id, "Asps", grunt.id), true);
  run(w, 1.5);
  check("…the Footman has it, not the nearer second Spell Breaker", [grunt, second, breaker, foot].map((u) => has(u, "bloodlust")), [false, false, false, true]);
}
{
  // A curse on a friend, with only an immune enemy near to send it to: lifted, and nobody wears it.
  const w = world();
  const breaker = spawn(w, "hspt", C, C, 0, 0);
  const foot = spawn(w, "hfoo", C + 200, C, 0, 0);
  const dryad = spawn(w, "edry", C + 400, C, 1, 1);
  for (const u of [breaker, foot, dryad]) { u.weapons = []; for (const a of u.abilities) a.autocastOn = false; }
  w.spellApi.applyBuff(foot, { kind: "slow", group: "slow", timeLeft: 40, sourceId: dryad.id, value: 0.6, value2: 0.25, buffId: "Bslo" });
  // Left to its AUTOCAST: no recipient is no reason to hold back.
  breaker.abilities.find((a) => a.code === "Asps").autocastOn = true;
  run(w, 3);
  check("the autocast lifts a Slow with only a Dryad to send it to, and she does not get it", [foot, dryad].map((u) => u.buffs.some((b) => b.group === "slow")), [false, false]);
}

console.log("\nSpell Steal's order, its recipient and its clock");
{
  // Everybody quiet: what is measured is the steal. `lay` runs the spell's own handler, as its cast does.
  const quiet = (us) => { for (const u of us) { u.weapons = []; for (const a of u.abilities) a.autocastOn = false; } };
  const lay = (w, code, by, on) => w.applySpellEffect(code, 1, by, { targetId: on.id, x: on.x, y: on.y }, ABILITIES.get(code));
  const groups = (u) => [...new Set(u.buffs.map((b) => b.group))].filter((g) => ["bloodlust", "innerfire", "slow", "curse", "roar", "rejuv", "frostarmor", "lightningshield", "unholyfrenzy", "hex", "faeriefire", "banish"].includes(g)).sort();
  const steal = (w, br, t) => { const ab = br.abilities.find((a) => a.code === "Asps"); ab.cooldownLeft = 0; br.mana = br.maxMana; const ok = w.issueCast(br.id, "Asps", t.id); run(w, 1.5); return ok; };
  const scene = () => {
    const w = world();
    const br = spawn(w, "hspt", C, C, 0, 0);
    const foot = spawn(w, "hfoo", C - 150, C, 0, 0);
    const grunt = spawn(w, "ogru", C + 400, C, 1, 1);
    const sham = spawn(w, "oshm", C + 600, C, 1, 1);
    quiet([br, foot, grunt, sham]);
    return { w, br, foot, grunt, sham };
  };
  check("the priorities are the data's own", ["Ablo", "Afzy", "Ainf", "Aslo", "Afae", "Acrs", "Aroa"].map((id) => ABILITIES.get(id).stealPriority), [11, 11, 10, 3, 2, 1, 0]);
  {
    const { w, br, foot, grunt, sham } = scene();
    lay(w, "Ablo", sham, grunt);
    run(w, 20);
    lay(w, "Ainf", sham, grunt);
    run(w, 0.2);
    steal(w, br, grunt);
    check("Inner Fire was laid last, so it goes first, both halves of it", [groups(grunt), foot.buffs.filter((b) => b.group === "innerfire").map((b) => b.kind).sort()], [["bloodlust"], ["armor", "damage"]]);
    steal(w, br, grunt);
    check("…then the Bloodlust", [groups(grunt), groups(foot)], [[], ["bloodlust", "innerfire"]]);
    const left = foot.buffs.find((b) => b.group === "bloodlust").timeLeft;
    check("…on a full clock: Dur1 60, not what the Grunt had left", left > 57 && left <= 60, true);
  }
  {
    const { w, br, foot, grunt, sham } = scene();
    lay(w, "Arej", sham, grunt);
    lay(w, "Aroa", sham, grunt);
    steal(w, br, grunt);
    check("no priority: Roar before Rejuvenation", [groups(grunt), groups(foot)], [["rejuv"], ["roar"]]);
  }
  {
    // Nearest to the SPELL BREAKER, not to the Grunt; and past one that wears it already.
    const { w, br, foot, grunt, sham } = scene();
    const far = spawn(w, "hfoo", C + 300, C, 0, 0);
    quiet([far]);
    lay(w, "Ablo", sham, grunt);
    steal(w, br, grunt);
    check("the Footman beside the Spell Breaker has it, not the one beside the Grunt", [groups(foot), groups(far)], [["bloodlust"], []]);
    lay(w, "Ablo", sham, grunt);
    steal(w, br, grunt);
    check("…and the next goes past him to the other", [groups(foot), groups(far), groups(grunt)], [["bloodlust"], ["bloodlust"], []]);
  }
  {
    const { w, br, foot, grunt, sham } = scene();
    lay(w, "AUfu", sham, grunt);
    lay(w, "Alsh", sham, grunt);
    steal(w, br, grunt);
    check("a Frost Armor and a Lightning Shield stay where they are", [groups(grunt), groups(foot)], [["frostarmor", "lightningshield"], []]);
    lay(w, "Auhf", sham, grunt);
    br.mana = br.maxMana;
    br.abilities.find((a) => a.code === "Asps").cooldownLeft = 0;
    br.abilities.find((a) => a.code === "Asps").autocastOn = true;
    run(w, 3);
    check("the autocast leaves an Unholy Frenzy alone", [groups(grunt).includes("unholyfrenzy"), groups(foot)], [true, []]);
    br.abilities.find((a) => a.code === "Asps").autocastOn = false;
    steal(w, br, grunt);
    check("…and an order takes it, the burn with it", [groups(grunt).includes("unholyfrenzy"), foot.buffs.filter((b) => b.group === "unholyfrenzy").map((b) => b.kind).sort()], [false, ["dot", "haste"]]);
  }
  {
    // The autocast takes the buff the data wants most, though the other unit is nearer.
    const { w, br, foot, grunt, sham } = scene();
    const near = spawn(w, "ogru", C + 250, C, 1, 1);
    quiet([near]);
    lay(w, "Aroa", sham, near);
    grunt.buffs = []; // a Roar is an area: the one it caught him in is not the point here
    lay(w, "Ablo", sham, grunt);
    br.abilities.find((a) => a.code === "Asps").autocastOn = true;
    run(w, 1.5);
    check("the autocast goes for the Bloodlust further off before the Roar nearer", [groups(near), groups(grunt), groups(foot)], [["roar"], [], ["bloodlust"]]);
  }
  {
    // A curse of the other side's, sent back at a hero: his own, shorter, duration.
    const { w, br, foot, grunt, sham } = scene();
    w.removeUnit(grunt.id);
    w.removeUnit(sham.id);
    const bm = spawn(w, "Obla", C + 300, C, 1, 1, 1);
    bm.isHero = true; // the table this fixture spawns from does not say so
    quiet([bm]);
    lay(w, "Aslo", bm, foot);
    steal(w, br, foot);
    const slow = bm.buffs.find((b) => b.group === "slow");
    check("a Slow sent to a Blademaster lasts the hero's 10 seconds", [groups(foot), !!slow && slow.timeLeft > 8 && slow.timeLeft <= 10], [[], true]);
    bm.buffs = [];
    lay(w, "Aply", bm, foot);
    check("(a sheep)", foot.hexForm !== "", true);
    steal(w, br, foot);
    check("a Polymorph is never put on a hero: it is only lifted", [groups(foot), groups(bm), foot.hexForm], [[], [], ""]);
  }
}

console.log("\nDark Conversion (ANdc): a commoner sleeps Dur1, then is the caster's zombie");
{
  const w = world();
  w.captureSummons = true;
  const mal = spawn(w, "Umal", C, C, 0, 0, 1);
  const vil = spawn(w, "nvil", C + 300, C, 2, 2);
  vil.speed = 0;
  mal.weapons = []; // Mal'Ganis would otherwise kill the sleeper he is converting
  // DataA "Race to Convert" = commoner is a TARGET rule, refused at the click like any other
  // (TARGET_RULES), not an effect that quietly does nothing: a Footman fits `targs1` in full.
  const foot = spawn(w, "hfoo", C - 300, C, 2, 2);
  check("a Footman is refused (Notthisunit)", w.castError(mal.id, "ANdc", foot.id), "Notthisunit");
  check("…and the order with it", w.issueCast(mal.id, "ANdc", foot.id), false);
  w.removeUnit(foot.id);
  check("the press is accepted", w.issueCast(mal.id, "ANdc", vil.id), true);
  run(w, 7);
  check("…asleep in the meantime", vil.buffs.some((b) => b.group === "darkconversion"), true);
  check("…and nothing has been summoned yet", w.drainSummonEvents().length, 0);
  run(w, 6);
  check("the villager is a Zombie (UnitID1 nzom) and Mal'Ganis's", [vil.typeId, vil.owner], ["nzom", 0]);
  // Human06 counts Mal'Ganis's conversions — and removes the hidden converter that turns the
  // map's own villagers — off EVENT_PLAYER_UNIT_SUMMON, filed under the CASTER's owner.
  check("the turn is a SUMMON: Mal'Ganis summoning the zombie", w.drainSummonEvents().map((e) => [e.summoner.id, e.summoned.id, e.summoned.typeId]), [[mal.id, vil.id, "nzom"]]);
}

console.log("\nDismount (Adec) and Mount (Acoi)");
{
  const w = world();
  const rider = spawn(w, "ehpr", C, C, 0, 0);
  rider.hp = rider.maxHp / 2;
  w.drainSummonRequests();
  check("the press is accepted", w.issueCast(rider.id, "Adec", 0, rider.x, rider.y), true);
  run(w, 1);
  const reqs = w.drainSummonRequests();
  check("the rider is the Archer (DataA) and the Hippogryph (DataB) stands up beside her, as hurt", [rider.typeId, rider.flying, reqs.map((r) => [r.unitId, r.hpFrac])], ["earc", false, [["ehip", 0.5]]]);
  const hippo = spawn(w, "ehip", C + 400, C, 0, 0);
  check("the Archer calls a Hippogryph inside Area1 900", w.issueCast(rider.id, "Acoi", 0, rider.x, rider.y), true);
  run(w, 4);
  check("…it flies to her and the two are a Hippogryph Rider again (her body)", [rider.typeId, rider.flying, w.units.has(hippo.id)], ["ehpr", true, false]);
}

console.log("\nFreezing Breath, Flak Cannons, Fragmentation Shards, Burning Oil");
{
  const w = world();
  const wyrm = spawn(w, "ufro", C, C, 0, 0);
  const farm = spawn(w, "hhou", C + 200, C, 1, 1);
  farm.building = { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0, producesUnits: false };
  w.applyStrikePassives(wyrm, farm, "magic");
  check("a struck building is frozen for Dur1 (Bfrz)", farm.buffs.filter((b) => b.group === "freezingbreath").map((b) => [b.kind, b.timeLeft, b.buffId]), [["stun", 5, "Bfrz"]]);
  const gyro = spawn(w, "hgyr", C, C + 1000, 0, 0);
  const a = spawn(w, "owyv", C + 1000, C + 1000, 1, 1);
  const b = spawn(w, "owyv", C + 1060, C + 1000, 1, 1);
  const c = spawn(w, "owyv", C + 1300, C + 1000, 1, 1);
  const [hb, hc] = [b.hp, c.hp];
  w.applyStrikePassives(gyro, a, "piercing");
  check("Flak: the flyer beside the one struck takes damage, so does one in the small ring", [b.hp < hb, c.hp < hc], [true, true]);
  const mortar = spawn(w, "hmtm", C, C - 1000, 0, 0);
  const peon = spawn(w, "opeo", C + 1000, C - 1000, 1, 1); // Medium armour
  const php = peon.hp;
  w.applyShellPassives(mortar, peon.x, peon.y, "siege");
  check("Fragmentation Shards: a Medium-armoured unit under the burst takes the extra", peon.hp < php, true);
  const demo = spawn(w, "ocat", C, C - 2000, 0, 0);
  const fields = w.spellFields.length;
  w.applyShellPassives(demo, C + 800, C - 2000, "siege");
  check("Burning Oil: the shell lays Flame Strike's two burns on the ground", w.spellFields.length - fields, 2);
  const oil = w.spellFields.slice(fields);
  check("…6 at 0, 0.5 and 1.0 s (HeroDur1 1.01), then one 3 inside Dur1 2.51", oil.map((f) => [f.damagePerWave, f.waves, f.timer]), [[6, 3, 0], [3, 1, 2.01]]);
  check("…both burning and crackling, so the fire is there until its last wave", oil.every((f) => f.art && f.loopSound), true);
  // Test of Balance's Firehand Gauntlets: 100 a second for 5 s, thrown by a dummy that dies first.
  const row = ABILITIES.get("Abof").levelData[0];
  const { burningOilField } = require(join(REPO, ".sim-build", "src", "sim", "spells.js"));
  const lvl = { ...row, heroDuration: 0, duration: 5.000999927520752, data: row.data.map((v, i) => (i < 2 ? 0 : i === 2 ? 100 : v)) };
  check("a row with no full burn (HeroDur1 0, Dur1 5.001) ticks five times", burningOilField(demo, ABILITIES.get("Abof"), lvl, 0, 0).map((f) => f.damagePerWave * f.waves), [0, 500]);
}

console.log("\nBurning Oil outlives the Demolisher that threw it");
{
  const w = world();
  w.captureDamage = true;
  const demo = spawn(w, "ocat", C, C, 0, 0);
  const foe = spawn(w, "hfoo", C + 900, C, 1, 1);
  foe.hp = foe.maxHp = 5000;
  foe.paused = true;
  w.issueOrder(demo.id, { kind: "attack", targetId: foe.id, force: true });
  for (let i = 0; i < 400 && !w.projectiles.size; i++) w.tick(DT);
  check("the shell is in the air", w.projectiles.size, 1);
  w.kill(demo, 0);
  for (let i = 0; i < 400 && w.projectiles.size; i++) w.tick(DT);
  check("it lays its fire all the same", w.spellFields.length, 2);
  check("…as the Demolisher's", w.spellFields.every((f) => f.team === demo.team && f.flags.length > 0), true);
  w.drainDamageEvents();
  run(w, 3);
  const burns = w.drainDamageEvents().filter((e) => e.target.id === foe.id);
  check("…which burns, every wave of it his blow", [burns.length > 0, burns.every((e) => e.source?.typeId === "ocat")], [true, true]);
  check("…and he is let go once it is out", w.missileCasters.size, 0);
}

console.log("\nA dispel takes no AURA");
{
  const w = world();
  const pal = spawn(w, "Hpal", C, C, 0, 0, 1);
  const foot = spawn(w, "hfoo", C + 100, C, 0, 0);
  run(w, 1);
  const aura = () => foot.buffs.filter((b) => b.aura).length;
  check("the Footman wears the Paladin's Devotion Aura", aura() > 0, true);
  w.applyBuffInternal(foot, { kind: "haste", group: "bloodlust", timeLeft: 30, sourceId: pal.id, value: 0.25 });
  const before = aura();
  w.spellApi.dispel(foot);
  check("dispelled: the timed buff goes, the aura stays", [foot.buffs.some((b) => b.group === "bloodlust"), aura()], [false, before]);
}

console.log("\nWander (Awan): a critter left alone strolls about its post");
{
  const w = world();
  const sheep = spawn(w, "nshe", C, C, 15, 15);
  run(w, 25);
  check("the sheep has moved off the spot it was put on", Math.hypot(sheep.x - C, sheep.y - C) > 10, true);
  check("…and stayed near it", Math.hypot(sheep.x - C, sheep.y - C) <= 400 + 64, true);
}

console.log("\nSubmerge (ANsu) is the morph toggle");
{
  const w = world();
  const ashore = spawn(w, "nmyr", C - 600, C, 0, 0);
  // …only in DEEP water (SimWorld.submergeRefusal: [Errors] Cantsubmergethere). The grid is all
  // land, so a pool of 0x0a — the wpm's deep water — is dug around the spot it dives at.
  const [gx, gy] = w.grid.worldToCell(C, C);
  for (let y = gy - 6; y <= gy + 6; y++) for (let x = gx - 6; x <= gx + 6; x++) w.grid.flags[y * w.grid.width + x] = 0x0a;
  check("on land the press is refused", w.issueCast(ashore.id, "ANsu", 0, ashore.x, ashore.y), false);
  const myr = spawn(w, "nmyr", C, C, 0, 0);
  check("the press is accepted", w.issueCast(myr.id, "ANsu", 0, myr.x, myr.y), true);
  run(w, 2);
  check("the Myrmidon is submerged (UnitID1 nmys)", myr.typeId, "nmys");
}

console.log("\nSacrifice (Asac): the Acolyte walks into the Pit, and the Pit trains a Shade");
{
  const w = world();
  const pit = spawn(w, "usap", C, C, 0, 0);
  pit.speed = 0;
  // A finished pit has a production queue: that is where the Shade is trained.
  pit.building = { constructionLeft: 0, buildTimeTotal: 1, builderIds: [], goldCost: 0, lumberCost: 0, queue: [], rallyX: C, rallyY: C, rallyKind: "none", rallyTargetId: 0, producesUnits: false };
  const aco = spawn(w, "uaco", C + 400, C, 0, 0);
  check("the press is accepted", w.issueCast(pit.id, "Asac", aco.id), true);
  run(w, 6);
  check("the Acolyte has gone into the Pit", w.units.has(aco.id), false);
  const job = pit.building?.queue[0];
  check("the Pit is training a Shade, for `[ushd] bldtm`", `${job?.unitId} ${job?.buildTime}`, "ushd 15");
  w.drainTrained();
  run(w, 15);
  check("…and the Shade comes out of it", w.drainTrained().map((t) => t.unitId).join(), "ushd");
}

console.log("\nAcha (Berserker Upgrade / Tank Upgrade): the unit becomes UnitID1 once the row's Requires is met");
{
  const { loadTechRegistry } = require(join(REPO, ".sim-build", "src", "data", "techtree.js"));
  const { loadUpgradeRegistry } = require(join(REPO, ".sim-build", "src", "data", "upgrades.js"));
  const grid = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]);
  const w = new SimWorld(grid, 1, ABILITIES, undefined, UNITS, loadTechRegistry(vfs), loadUpgradeRegistry(vfs));
  const hunter = spawn(w, "ohun", C, C, 0, 0);
  const tank = spawn(w, "hmtt", C + 400, C, 0, 0);
  run(w, 0.5);
  check("a Headhunter (Sbsk, Requires=Robk) is itself before the research", hunter.typeId, "ohun");
  check("a Siege Engine (Srtt, which states NO Requires) is never moved by its row", tank.typeId, "hmtt");
  w.tech.setResearchLevel(0, "Robk", 1);
  w.tech.invalidate();
  run(w, 0.5);
  check("…and a Troll Berserker (UnitID1 otbk) once Robk is in", hunter.typeId, "otbk");
}

console.log("\nnonsapper (issue #362): a Goblin Sapper is refused by the rows that name it");
{
  const w = world();
  const sapper = spawn(w, "ngsp", C, C, 0, 0);
  const grunt = spawn(w, "ogru", C + 60, C, 0, 0);
  const zep = spawn(w, "nzep", C + 30, C + 30, 0, 0);
  check("the Sapper is classified one", [sapper.sapper, grunt.sapper], [true, false]);
  check("the Goblin Zeppelin's hold (Sch3) refuses the Sapper", w.issueGarrison(sapper.id, zep.id), false);
  check("…and takes the Grunt", w.issueGarrison(grunt.id, zep.id), true);
  check("Banish refuses it: Notsapper", w.targetError(spawn(w, "Hblm", C, C + 200, 1, 1, 1), sapper, ABILITIES.get("AHbn").targetFlags, "AHbn"), "Notsapper");
}

if (failed) {
  console.log(`\n${failed} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall stock-ability checks passed");
