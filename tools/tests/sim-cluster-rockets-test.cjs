// CLUSTER ROCKETS (`ANcs`, the Tinker's) — six rockets let go one at a time at six spots, and the
// ground under them hurting for `DataF` seconds (spells.ts ANcs, SimWorld.fireSalvo).
//
// Rank 1 of the stock row (Units\AbilityData.slk, AbilityMetaData Ncs1..Ncs6): DataA 11.25 to a body
// each DataB 0.25 s, DataC 6 rockets, DataD 105 an interval's budget, DataF 1.01 s, Area1 200,
// Dur1 1.01 the stun, Missilespeed 700. The tooltip's "up to 45 damage … stunning them for 1 second"
// is four of those intervals. A rocket a tenth of a second is a recording of 1.30.4.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};
const DT = 1 / 60;
const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const DEF = {
  id: "ANcs", code: "ANcs", target: "point", targetFlags: ["air", "ground", "enemy", "neutral", "structure"], lightning: [], buffFx: [],
  buffArt: "", targetArt: "", casterArt: "", specialArt: "", effectArt: "", areaArt: "", fxArt: "", fxSpecialArt: "",
  missileArt: "TinkerRocketMissile.mdx", missileSpeed: 700, missileArc: 0.2, animNames: [], isItem: false,
  levelData: [{ cost: 0, cooldown: 0, castRange: 800, area: 200, duration: 1.01, heroDuration: 1.01, castTime: 0, data: D(11.25, 0.25, 6, 105, 1, 1.01), dataStr: [], buffs: ["BNcs"], summon: "" }],
};
const W = 128, H = 128;
function world() {
  const w = new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 7);
  w.abilities = { get: (id) => (id === "ANcs" ? DEF : undefined), has: (id) => id === "ANcs", all: () => [DEF], buffFx: () => [], buffCarrier: () => null, buff: () => undefined };
  return w;
}
let nextId = 1;
const add = (w, team, x, y) => w.add({
  id: nextId++, owner: team, team, typeId: "t", x, y, facing: 0, hp: 1000, maxHp: 1000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
  speed: 270, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, sightDay: 1400, sightNight: 800,
  flying: false, mechanical: false, invulnerable: false, race: "other", isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
  upgrades: [], moveType: "foot", collisionSize: 16, canFlee: false, targetedAs: "ground", deathTime: 2, name: "T",
  worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0, weapons: [], oldWeapons: [],
}, null, { abilities: [{ id: "ANcs", code: "ANcs", level: 1, cooldownLeft: 0, autocastOn: false }] });

/** Cast at (1600, 1000) from 600 away and watch `secs`. */
function salvo(bodies, secs = 3.5) {
  const w = world();
  const tinker = add(w, 0, 1000, 1000);
  const foes = bodies.map(([x, y, team = 1]) => add(w, team, x, y));
  const out = { w, tinker, foes, launches: [], lands: [], firstHurt: -1, stunFrom: -1, stunTo: -1 };
  w.applySpellEffect("ANcs", 1, tinker, { targetId: 0, x: 1600, y: 1000 }, DEF);
  for (let i = 1; i <= Math.round(secs / DT); i++) {
    w.tick(DT);
    const t = i * DT;
    for (const p of w.drainSpawnedProjectiles()) out.launches.push({ t, to: { ...w.projectiles.get(p.id).lost } });
    for (const im of w.drainProjectileImpacts()) out.lands.push({ t, ...im });
    w.drainRemovedProjectiles();
    if (foes[0]) {
      if (out.firstHurt < 0 && foes[0].hp < 1000) out.firstHurt = t;
      if (foes[0].stunned) { if (out.stunFrom < 0) out.stunFrom = t; out.stunTo = t; }
    }
  }
  return out;
}

{
  const s = salvo([[1600, 1000], [1600, 1060], [1700, 1000, 0]]);
  check("six rockets in all", s.launches.length === 6 && s.lands.length === 6, `${s.launches.length} launched`);
  const gaps = s.launches.slice(1).map((l, i) => l.t - s.launches[i].t);
  check("…let go a tenth of a second apart", gaps.every((g) => Math.abs(g - 0.1) < 0.02), gaps.map((g) => g.toFixed(2)).join(" "));
  check("…each at a spot of its own inside the circle", s.launches.every((l) => Math.hypot(l.to.x - 1600, l.to.y - 1000) <= 200));
  let near = Infinity;
  for (let i = 0; i < 6; i++) for (let j = 0; j < i; j++) near = Math.min(near, Math.hypot(s.launches[i].to.x - s.launches[j].to.x, s.launches[i].to.y - s.launches[j].to.y));
  check("…spread, not bunched", near > 60, `nearest two ${near.toFixed(0)}`);
  // The damage keeps its own clock: a tenth of a second and the flight to the MIDDLE of the circle
  // (450 out, 0.75 s after the cast at both ranks on the 1.30.4 client; tools/abilities-lab A 192, 193).
  check("the first wave lands with a rocket flown to the middle", Math.abs(s.firstHurt - (0.1 + 600 / 700)) < 0.06, `hurt ${s.firstHurt.toFixed(2)}, landed ${s.lands[0].t.toFixed(2)}`);
  check("a body in the circle takes the tooltip's 45", s.foes[0].hp === 955 && s.foes[1].hp === 955, `${s.foes[0].hp} / ${s.foes[1].hp}`);
  check("…and the Tinker's own side none of it", s.foes[2].hp === 1000);
  check("…stunned once, for a second", Math.abs(s.stunTo - s.stunFrom - 1.01) < 0.05, `${(s.stunTo - s.stunFrom).toFixed(2)} s`);
}
{
  const many = [];
  for (let i = 0; i < 20; i++) many.push([1500 + (i % 5) * 45, 920 + Math.floor(i / 5) * 45]);
  const s = salvo(many);
  const took = s.foes.reduce((n, f) => n + (1000 - f.hp), 0);
  check("a crowd of 20 splits 105 an interval", Math.abs(took - 420) < 1e-6, `${took}`);
}
console.log(failures ? `\n${failures} FAILED` : "\nall ok");
process.exit(failures ? 1 : 0);
