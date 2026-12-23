// Which melee units reach across a cliff — FunnyWarcraft3's "Everything about Melee Units Attack
// Range": units at the foot of a cliff one tile wide, Scout Towers on the ledge. Real stock tables:
// needs the install.
const { openStockWorld } = require("../stock-world.cjs");
const S = openStockWorld();
if (!S) { console.log("no extracted install — skipped"); process.exit(0); }
const { load, spawn, units } = S;
const { SimWorld } = load("sim", "world.js");
const { PathingGrid } = load("sim", "pathing.js");
const N = 200;
const flags = new Uint8Array(N * N);
for (let y = 0; y < N; y++) for (let x = 100; x < 104; x++) flags[y * N + x] = 0x02 | 0x08;

/** Twelve seconds of `id` told to attack `target` up on the ledge `height` above it. */
function blows(id, height, target) {
  const w = new SimWorld(new PathingGrid({ width: N, height: N, flags }, [0, 0]), 1, S.abilities, S.items, units);
  w.setCliffLevelField((x) => (x < 3264 ? 0 : height));
  const t = spawn(w, target, target === "hwtw" ? 3392 : 3360, 3200, 1, { weapons: [], weapon: null });
  const u = spawn(w, id, 3000, 3200, 0);
  u.maxHp = u.hp = 9999;
  t.maxHp = t.hp = 99999;
  t.speed = t.baseSpeed = 0;
  w.issueAttack(u.id, t.id);
  let n = 0;
  w.damageObserver = (at, _amount, src) => { if (at === t && src === u.id) n++; };
  for (let i = 0; i < 12 * 32; i++) w.tick(1 / 32);
  return n;
}
for (const height of [128, 512]) {
  for (const id of ["emtg", "uabo", "nrvs", "nrvi", "hmtt"]) S.check(`${id} hits a tower ${height / 128} level(s) up`, blows(id, height, "hwtw") > 0, true);
}
for (const id of ["hfoo", "ogru", "otau", "nfgu", "Hmkg", "Otch", "Ucrl", "Nbst", "Npbm"]) S.check(`${id} does not`, blows(id, 128, "hwtw"), 0);
S.finish();
