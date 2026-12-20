// Headless check that a unit INCINERATE kills is incinerated: "If a unit dies while under this
// effect, it is incinerated, causing up to <ANic,DataB1> damage to all nearby hostile units"
// (`[ANic] Ubertip`, Units\NeutralAbilityStrings.txt).
//
//   - the body bursts: no corpse, an exploded death, and the BUFF's burst art
//     (`[BNic] Specialart = …\Other\Incinerate\FireLordDeathExplode.mdl`), not the unit's gore;
//   - the blast is two rings, `Nic2`/`Nic3` Death Damage Full / Full Area (DataB 30 within
//     DataC 120) and `Nic4`/`Nic5` Death Damage Half / Half Area (DataD 15 within DataE 240);
//   - and it lands `Nic6` Death Damage Delay (DataF 0.2 s) after the death, not on the death tick;
//   - only the Firelord's enemies take it, and it still goes off if he is dead by then;
//   - a unit that dies NOT burning leaves its corpse as ever.
//
// Numbers are the install's 1.30.4 `[ANic]` rank 1 (Units\AbilityData.slk): DataA 2, DataB 30,
// DataC 120, DataD 15, DataE 240, DataF 0.2, Dur1 4, BuffID1 BNic.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const BURST = "Abilities\\Spells\\Other\\Incinerate\\FireLordDeathExplode.mdl";
const ABILITIES = {
  ANic: {
    id: "ANic", code: "ANic", target: "passive", targetFlags: ["enemy", "neutral", "organic", "nonancient"],
    lightning: [], buffFx: [], buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "",
    fxArt: "", fxSpecialArt: "", missileArt: "", buffEffectArt: "", buffSpecialArt: BURST, buffSpecialAttach: [],
    missileSpeed: 1000, missileArc: 0.35, animNames: [], isItem: false,
    levelData: [{ cost: 0, cooldown: 0, castRange: 0, area: 0, duration: 4, heroDuration: 4, castTime: 0, data: D(2, 30, 120, 15, 240, 0.2), buffs: ["BNic"], summon: "" }],
  },
};

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

function world() {
  const W = 128, H = 128;
  const g = new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [-(W * 32) / 2, -(H * 32) / 2]);
  const w = new SimWorld(g, 1);
  w.abilities = { get: (id) => ABILITIES[id], has: (id) => id in ABILITIES, all: () => Object.values(ABILITIES), buffFx: () => [] };
  return w;
}

let nextId = 1;
function add(w, over) {
  const u = w.add({
    id: nextId++, owner: 0, team: 0, typeId: "hfoo", x: 0, y: 0, facing: 0,
    hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
    speed: 270, turnRate: 100, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0,
    sight: 1400, nsight: 1400, baseSight: 1400, sightDay: 1400, sightNight: 1400,
    castPoint: 0, castBackswing: 0,
    flying: false, mechanical: false, invulnerable: false, race: "human",
    isBuilding: false, foodCost: 2, goldCost: 0, lumberCost: 0,
    abilities: [], upgrades: [], moveType: "foot", collisionSize: 16,
    canFlee: true, targetedAs: "ground", deathTime: 2, name: "Unit",
    worker: null, depotGold: false, depotLumber: false,
    ...over, weapons: [], oldWeapons: [],
  });
  u.x = over.x ?? 0;
  u.y = over.y ?? 0;
  return u;
}
const step = (w, seconds, dt = 0.05) => { for (let i = 0; i < Math.round(seconds / dt); i++) w.tick(dt); };

/** A Firelord (player 0) and a burning Footman of player 1 at the origin, with player 1's
 *  friends at 100 (full ring), 200 (half ring) and 300 (out of reach), and one of the
 *  Firelord's own beside the body. */
function scene({ burning = true } = {}) {
  const w = world();
  const fire = add(w, { name: "Firelord", x: -600 });
  const victim = add(w, { owner: 1, team: 1, name: "Victim" });
  const near = add(w, { owner: 1, team: 1, x: 100, name: "Near" });
  const mid = add(w, { owner: 1, team: 1, x: 0, y: 200, name: "Mid" });
  const far = add(w, { owner: 1, team: 1, x: -300, name: "Far" });
  const ally = add(w, { x: 0, y: -80, name: "Ally" });
  if (burning) {
    victim.incinerate = { abilityId: "ANic", rank: 1, sourceId: fire.id };
    victim.buffs.push({ kind: "mark", group: "incinerate", timeLeft: 4, value: 0, value2: 3, sourceId: fire.id });
  }
  w.drainSpellEffects();
  return { w, fire, victim, near, mid, far, ally };
}
const hpOf = (...us) => us.map((u) => Math.round(u.hp));
const corpsesOf = (w) => w.corpses.size;

{
  const s = scene();
  s.w.landDamage(s.victim, 5000, s.fire.id, false);
  check("the burning Footman dies", s.victim.hp <= 0, true);
  check("…and is INCINERATED: no corpse", corpsesOf(s.w), 0);
  check("…an exploded death, retired without a death clip", s.w.diedExploded(s.victim.id), true);
  const fx = s.w.drainSpellEffects();
  check("…in the buff's own burst, not the unit's gore", fx.map((e) => e.art), [BURST]);
  check("nothing is hurt on the death tick (Death Damage Delay)", hpOf(s.near, s.mid, s.far, s.ally), [1000, 1000, 1000, 1000]);
  step(s.w, 0.1);
  check("…nor 0.1 s later", hpOf(s.near, s.mid, s.far), [1000, 1000, 1000]);
  step(s.w, 0.15);
  check("0.2 s on: 30 inside 120, 15 inside 240, nothing at 300", hpOf(s.near, s.mid, s.far), [970, 985, 1000]);
  check("…and the Firelord's own side takes none of it", hpOf(s.ally), [1000]);
  step(s.w, 1);
  check("…once, not again", hpOf(s.near, s.mid), [970, 985]);
}

{
  // The Firelord dies in the 0.2 s between: the flames are still his side's.
  const s = scene();
  s.w.landDamage(s.victim, 5000, s.fire.id, false);
  s.w.landDamage(s.fire, 5000, s.near.id, false);
  step(s.w, 0.3);
  check("the blast goes off with its Firelord already dead", hpOf(s.near, s.ally), [970, 1000]);
}

{
  const s = scene({ burning: false });
  s.w.landDamage(s.victim, 5000, s.fire.id, false);
  step(s.w, 0.3);
  check("a Footman that dies NOT burning leaves a corpse", corpsesOf(s.w), 1);
  check("…and does not explode", s.w.diedExploded(s.victim.id), false);
  check("…and hurts nobody", hpOf(s.near, s.mid), [1000, 1000]);
}

console.log(`\n${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
