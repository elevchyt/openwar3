// The original's cheat codes, as typed (src/data/cheats.ts), and what the switches do to the world.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const build = (...p) => require(join(REPO, ".sim-build", "src", ...p));
const { parseCheat, chapterFile } = build("data", "cheats.js");
const { SimWorld } = build("sim", "world.js");
const { PathingGrid } = build("sim", "pathing.js");
const { TechState } = build("sim", "tech.js");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

console.log("what is typed");
{
  const both = (n) => ({ do: "match", kinds: ["gold", "lumber"], n });
  check("any case, spaces round it", parseCheat("  GreedIsGood 1000 "), both(1000));
  check("no amount is 500", parseCheat("greedisgood"), both(500));
  check("a silly amount is a million", parseCheat("greedisgood 99999999"), both(1000000));
  check("KeyserSoze is gold", parseCheat("keysersoze 20").kinds, ["gold"]);
  check("LeafItToMe is lumber", parseCheat("leafittome 20").kinds, ["lumber"]);
  check("WarpTen", parseCheat("warpten"), { do: "match", kinds: ["warpten"] });
  check("DayLightSavings with an hour", parseCheat("daylightsavings 13.5"), { do: "match", kinds: ["clock"], n: 13.5 });
  check("…and without", parseCheat("daylightsavings").kinds, ["holdclock"]);
  check("ISeeDeadPeople", parseCheat("ISeeDeadPeople"), { do: "reveal" });
  for (const chat of ["", "gg", "greedisgood lol", "warpten now", "greed is good", "constructor", "__proto__", "daylightsavings 99", "motherland orc",
    "now warpten", "warptennow", "warpten 5", "whosyourdaddy!", "iseedeadpeople now", "greedisgood 1000 now", "greedisgood -5"]) {
    check(`"${chat}" is chat`, parseCheat(chat), null);
  }
}

console.log("Motherland");
{
  const m = (...files) => files.map((file) => ({ file, playable: /\.w3[mx]$/.test(file) }));
  const list = [
    { key: "Undead", missions: m("Maps\\UndeadX01.w3x", "Maps\\UndeadX01Interlude.w3x", "Maps\\UndeadX02.w3x", "Maps\\UndeadX07a.w3x", "Maps\\UndeadX07b.w3x") },
    { key: "RoC.Human", missions: m("Maps\\Human01.w3m", "Maps\\Human11.w3m") },
  ];
  check("an interlude does not count", chapterFile(list, "undead", 2), "Maps\\UndeadX02.w3x");
  check("a chapter in parts starts at the first", chapterFile(list, "undead", 7), "Maps\\UndeadX07a.w3x");
  check("Reign of Chaos's", chapterFile(list, "human", 1), "Maps\\Human01.w3m");
  check("no such chapter", [chapterFile(list, "human", 9), chapterFile(list, "naga", 1)], [null, null]);
}

const DT = 0.05;
const world = () => new SimWorld(new PathingGrid({ width: 100, height: 100, flags: new Uint8Array(100 * 100) }, [0, 0]), 1);
const unit = (w, id, owner) => w.add({
  id, owner, team: owner, race: "human", typeId: "test", x: 800 + id * 200, y: 1600, facing: 0, speed: 270, turnRate: 0.6, radius: 16,
  flying: false, flyHeight: 0, sightDay: 800, sightNight: 800, hp: 400, maxHp: 400, mana: 10, maxMana: 200, armor: 0,
  armorType: "none", weapons: [], castPoint: 0, castBackswing: 0, targetedAs: "ground", moveType: "foot", worker: null,
  depotGold: false, depotLumber: false, isHero: false,
});

console.log("mana, cooldowns, the clock, the dead");
{
  const w = world();
  const mine = unit(w, 1, 0), theirs = unit(w, 2, 1);
  for (const u of [mine, theirs]) u.abilities.push({ id: "AHtb", code: "AHtb", level: 1, cooldownLeft: 9 });
  w.manaPlayers.add(0);
  w.readyPlayers.add(0);
  w.tick(DT);
  check("ThereIsNoSpoon fills the typist's mana alone", [mine.mana, theirs.mana < 20], [200, true]);
  check("TheDudeAbides readies the typist's abilities alone", [mine.abilities[0].cooldownLeft, theirs.abilities[0].cooldownLeft > 8], [0, true]);
  const was = w.timeOfDay;
  w.clockHeld = true;
  for (let i = 0; i < 20; i++) w.tick(DT);
  check("DayLightSavings holds the clock", w.timeOfDay, was);
  w.clockHeld = false;
  w.tick(DT);
  check("…and lets it go on", w.timeOfDay > was, true);
  const rot = (fast) => {
    const x = world();
    unit(x, 1, 0);
    x.fastDecay = fast;
    x.killUnit(1);
    let s = 0;
    for (; s < 100 && (s < 1 || x.corpses.size); s += DT) x.tick(DT);
    return Math.round(s);
  };
  check("IocainePowder: a body is gone in seconds, not 88", [rot(false) > 80, rot(true) < 7], [true, true]);
}

console.log("Synergy");
{
  const tech = { requirements: () => [{ tech: "hkee", level: 1 }], satisfies: (id) => [id] };
  const t = new TechState(tech, { all: () => [], has: () => false }, () => []);
  check("a Knight wants a Keep", [t.meets(0, "hkni"), t.missing(0, "hkni").length], [false, 1]);
  t.noRequirements.add(0);
  check("…and nothing for the typist", [t.meets(0, "hkni"), t.missing(0, "hkni"), t.meets(1, "hkni")], [true, [], false]);
}

console.log("WarpTen");
{
  const secs = (kind, set) => {
    const w = world();
    const b = unit(w, 1, 0);
    b.building = { constructionLeft: 0, queue: [], rallyX: 0, rallyY: 0, rallyKind: "none", rallyTargetId: 0 };
    set(w);
    if (kind === "research") w.enqueueResearch(1, "Rhme", 1, 60);
    else w.enqueueUpgrade(1, "hkee", 140);
    let s = 0;
    for (; s < 5 && b.building.queue.length; s += DT) w.tick(DT);
    return s;
  };
  const off = () => {}, on = (w) => { w.warpTen = true; }, john = (w) => { w.fastResearch = true; };
  check("off, an upgrade takes its time", [secs("research", off) >= 5, secs("upgrade", off) >= 5], [true, true]);
  check("on, research and a building's upgrade are done in about a second", [secs("research", on) < 1.2, secs("upgrade", on) < 1.2], [true, true]);
  check("WhoIsJohnGalt is research alone", [secs("research", john) < 1.2, secs("upgrade", john) >= 5], [true, true]);
}

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
