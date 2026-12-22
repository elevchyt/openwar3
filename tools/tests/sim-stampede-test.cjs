// STAMPEDE (`ANst`, the Beastmaster's ultimate) — a herd that RUNS (SimWorld.looseBeast / tickBeast),
// not a rain of explosions scattered over a circle.
//
// The stock row (Units\AbilityData.slk, AbilityMetaData Nst1..Nst5): DataA 2 beasts a second, DataB 55
// collision radius, DataC 60 damage in DataD 275, DataE 0.2 s late; Dur1 30, Area1 1000, Missilespeed
// 500, targs ground,structure,debris,enemy,neutral. The run — along the hero's heading, from 1000
// behind him to 1000 ahead, on after his death — is a recording of 1.30.4.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { SimWorld } = require(join(REPO, ".sim-build", "src", "sim", "world.js"));
const { PathingGrid } = require(join(REPO, ".sim-build", "src", "sim", "pathing.js"));
const { aoeCursorRadius, DIRECTIONAL_WAVES, NO_AOE_CURSOR } = require(join(REPO, ".sim-build", "src", "data", "abilities.js"));

let failures = 0;
const check = (label, cond, detail = "") => {
  console.log(`${cond ? "  ok  " : "  FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};
const DT = 1 / 60;
const D = (...v) => { const a = new Array(9).fill(NaN); v.forEach((x, i) => { a[i] = x; }); return a; };
const DEF = {
  id: "ANst", code: "ANst", target: "point", targetFlags: ["ground", "structure", "debris", "enemy", "neutral"], lightning: [], buffFx: [],
  buffArt: "", targetArt: "", casterArt: "", specialArt: "StampedeMissileDeath.mdx", effectArt: "", areaArt: "", fxArt: "", fxLoopSound: "",
  effectSoundLooped: "StampedeLoop", missileArt: "StampedeMissile.mdx", missileSpeed: 500, missileArc: 0, animNames: [], isItem: false,
  levelData: [{ cost: 0, cooldown: 0, castRange: 300, area: 1000, duration: 30, heroDuration: 30, castTime: 0, data: D(2, 55, 60, 275, 0.2), dataStr: [], buffs: [], summon: "" }],
};
const W = 256, H = 256;
function world() {
  const w = new SimWorld(new PathingGrid({ width: W, height: H, flags: new Uint8Array(W * H) }, [0, 0]), 11);
  w.abilities = { get: (id) => (id === "ANst" ? DEF : undefined), has: (id) => id === "ANst", all: () => [DEF], buffFx: () => [], buffCarrier: () => null, buff: () => undefined };
  return w;
}
let nextId = 1;
const add = (w, team, x, y, over = {}) => w.add({
  id: nextId++, owner: team, team, typeId: "t", x, y, facing: 0, hp: 5000, maxHp: 5000, mana: 0, maxMana: 0, manaRegen: 0, hpRegen: 0,
  speed: 270, turnRate: 6, radius: 16, scale: 1, armor: 0, armorType: "medium", defUp: 0, sightDay: 1400, sightNight: 800,
  flying: false, mechanical: false, invulnerable: false, race: "other", isBuilding: false, foodCost: 0, goldCost: 0, lumberCost: 0,
  upgrades: [], moveType: "foot", collisionSize: 16, canFlee: false, targetedAs: "ground", deathTime: 2, name: "T",
  worker: null, depotGold: false, depotLumber: false, castPoint: 0, castBackswing: 0, weapons: [], oldWeapons: [], ...over,
}, null, { abilities: [{ id: "ANst", code: "ANst", level: 1, cooldownLeft: 0, autocastOn: false }] });

const X = 4000, Y = 4000;
/** Press it at (X, Y) towards `ang`, hold the channel `hold` seconds, and watch `secs`. */
function stampede(ang, secs, hold, setup = () => {}) {
  const w = world();
  const hero = add(w, 0, X, Y);
  setup(w);
  const c = Math.cos(ang), s = Math.sin(ang);
  hero.order = "cast";
  hero.pendingCast = { code: "ANst", started: true, committed: true, fired: true, castLeft: 0, backLeft: 0, range: 300, resume: null, channelLeft: hold, abilityId: "ANst", rank: 1, targetId: 0, x: X + c * 200, y: Y + s * 200 };
  w.applySpellEffect("ANst", 1, hero, { targetId: 0, x: X + c * 200, y: Y + s * 200 }, DEF);
  const out = { w, hero, beasts: new Map(), effects: [], hurt: [], lastOver: 0 };
  const land = w.landDamage;
  w.landDamage = function (t, amount, src, ...r) { out.hurt.push({ t: out.t, id: t.id, amount }); return land.call(this, t, amount, src, ...r); };
  for (let i = 1; i <= Math.round(secs / DT); i++) {
    out.t = i * DT;
    if (out.t < hold) { hero.order = "cast"; hero.pendingCast.channelLeft = hold - out.t; } else if (!out.killed) { out.killed = true; w.killUnit(hero.id); }
    w.tick(DT);
    for (const p of w.drainSpawnedProjectiles()) out.beasts.set(p.id, { id: p.id, art: p.art, t: out.t, x: p.x, y: p.y, seen: [] });
    for (const p of w.projectiles.values()) if (p.wave?.beast) { out.beasts.get(p.id).seen.push([p.x, p.y]); out.beasts.get(p.id).fade = p.fade; }
    for (const im of w.drainProjectileImpacts()) { const b = out.beasts.get(im.id); if (b) { b.end = [im.x, im.y]; b.endT = out.t; } }
    out.effects.push(...w.drainSpellEffects().map((e) => ({ ...e, t: out.t })));
    w.drainRemovedProjectiles();
  }
  return out;
}

console.log("THE RUN");
{
  const ang = Math.PI / 3;
  const c = Math.cos(ang), s = Math.sin(ang);
  const r = stampede(ang, 12, 5);
  const all = [...r.beasts.values()];
  check("two beasts a second for as long as he holds it", all.length === 10, `${all.length} in 5 s`);
  const fwd = (x, y) => (x - X) * c + (y - Y) * s;
  const side = (x, y) => -(x - X) * s + (y - Y) * c;
  check("…each from 1000 BEHIND him", all.every((b) => Math.abs(fwd(b.x, b.y) + 1000) < 1e-6));
  check("…on a line of its own, within 1000 to either side", all.every((b) => Math.abs(side(b.x, b.y)) <= 1000) && new Set(all.map((b) => Math.round(side(b.x, b.y)))).size === all.length);
  check("…every one along his heading", all.every((b) => b.seen.every(([x, y]) => Math.abs(side(x, y) - side(b.x, b.y)) < 1e-6)));
  check("…at 500 a second, to 1000 AHEAD of him", all.every((b) => Math.abs(fwd(...b.end) - 1000) < 1e-6 && Math.abs(b.endT - b.t - 4) < 0.05));
  check("a beast that met nobody fades and never explodes", r.hurt.length === 0 && !r.effects.some((e) => e.art === DEF.specialArt) && all.every((b) => b.fade === 200));
  check("the herd in the field runs on past his death", !r.w.units.has(r.hero.id) && all.some((b) => b.endT > 8.4));
}
console.log("THE CRASH");
{
  const bodies = {};
  const r = stampede(0, 14, 8, (w) => {
    // A wall of enemies across the whole width, 300 ahead: no lane gets past it.
    for (let i = -20; i <= 20; i++) add(w, 1, X + 300, Y + i * 55);
    bodies.flyer = add(w, 1, X - 400, Y, { flying: true, targetedAs: "air" });
    bodies.own = add(w, 0, X + 250, Y);
    bodies.warded = add(w, 1, X - 600, Y + 20, {});
    bodies.warded.baseInvulnerable = true; bodies.warded.invulnerable = true;
  });
  const all = [...r.beasts.values()].filter((b) => b.end);
  check("every beast spends itself on the first body it meets", all.length > 12 && all.every((b) => b.end[0] < X + 301 && b.end[0] > X + 150), `${all.length} beasts, ${all.map((b) => Math.round(b.end[0] - X)).join(" ")}`);
  const bang = r.effects.filter((e) => e.art === DEF.specialArt);
  check("…with its explosion where it fell", bang.length === all.length && all.every((b) => bang.some((e) => e.x === b.end[0] && e.y === b.end[1])));
  const first = all.sort((a, b) => a.endT - b.endT)[0];
  const hurt = r.hurt.filter((h) => h.t < first.endT + 0.22);
  check("…60 to all within 275 of it, 0.2 s later", hurt.length > 5 && hurt.every((h) => h.amount === 60 && Math.abs(h.t - first.endT - 0.2) < 0.03), `${hurt.length} hurt, ${hurt.map((h) => h.amount + "@" + (h.t - first.endT).toFixed(2)).join(" ")}`);
  check("it runs over a flyer and over what nothing can hurt", bodies.flyer.hp === 5000 && bodies.warded.hp === 5000);
  check("…and its own side takes none of it", bodies.own.hp === 5000);
}
console.log("THE RETICLE");
check("Stampede arms with no circle", aoeCursorRadius(DEF) === 0 && NO_AOE_CURSOR.has("ANst"));
check("…and is not a directional wave to the computers", !DIRECTIONAL_WAVES.has("ANst") && DIRECTIONAL_WAVES.has("AOsh"));

console.log(failures ? `\n${failures} FAILED` : "\nall ok");
process.exit(failures ? 1 : 0);
