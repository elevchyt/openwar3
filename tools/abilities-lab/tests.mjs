// The Abilities Lab's scenes (tools/abilities-lab/README.md): every ability cast into a mixed crowd, aimed at
// everybody, broken off, taken away and laid over another. tools/scene-lab plays them.

import fs from "node:fs";
import path from "node:path";
import { BLUE, RED, ALLY, HOSTILE, PASSIVE, REPO, pen, table } from "../scene-lab/scenes.mjs";

/** How each class is aimed: no table says (docs/abilities-audit.md), so it is read off our own list. */
const AIM = new Map([...fs.readFileSync(path.join(REPO, "src/data/abilities.ts"), "utf8").matchAll(/^\s+(\w{4}): \{[^}]*?target: "(\w+)"[^}]*\}/gm)].map((m) => [m[1], m[2]]));
const HELPERS = new Set(["hmpr", "hsor", "oshm", "odoc", "uban", "unec", "edoc", "edot", "ospm", "hspt", "ubsp", "ngsp"]);

export function programme() {
  const { t, abil, col, tests, test, orderOf, cast } = pen(undefined, { packed: true });
  const num = (a, c) => Number(col(a, c)) || 0;
  const code = (a) => col(a, "code");
  const name = (a) => `${t.nameOf(a)} \`${a}\``;
  const targs = (a) => new Set(col(a, "targs1").split(",").map((x) => x.trim()));
  const lasts = (a, l = 1) => Math.max(num(a, `Dur${l}`), num(a, `HeroDur${l}`));

  // --- one stock carrier an ability ------------------------------------------------------------------
  const carrier = new Map(), strip = new Map();
  const rank = (u) => (u.campaign ? 100 : 0) + (u.race === "creeps" ? 10 : 0) + u.spells.length + (u.moves ? 0 : 50);
  for (const u of [...t.units].sort((a, b) => rank(a) - rank(b))) for (const a of [...u.hero, ...u.spells]) if (!carrier.has(a)) { carrier.set(a, u); strip.set(a, u.spells.filter((x) => x !== a)); }
  const WORK = new Set(["Awrp", "AIta", "AAns", "Ansp", "ANbu", "Atlp", "Aeat", "Ambt", "ANcl", "Asac", "Acoi", "Acoa", "Acoh", "Adec", "Arep", "Aren", "Arst", "Auns", "Alam", "Amil", "Amic", "Aroo", "Aent", "Aloa", "Adro", "Adri", "Amel", "Amed", "Abtl", "Astd", "Ahar", "Ahrl", "Aaha", "Awha", "Agra"]);
  const spells = [...carrier.keys()].filter((a) => !WORK.has(code(a)) && orderOf(a) && ["none", "unit", "point"].includes(AIM.get(code(a))));
  const isHero = (a) => carrier.get(a).hero.includes(a);
  /** Whoever carries `a` by trade, at `level`, with nothing else to press and all the mana he needs. */
  const caster = (s, k, a, seat, x, y, { level = 1, ...o } = {}) => {
    s.unit(k, carrier.get(a).id, seat, x, y, { face: 0, ...o });
    for (const b of strip.get(a)) s.step("STRIP", k, b);
    if (isHero(a)) s.abil(k, a, level); else s.know(a);
    return s.step("DEEP", k, 1500);
  };
  const go = (s, k, a, at, x = 450, y = 0) => { const how = AIM.get(code(a)); return how === "none" ? s.cast(k, a) : how === "point" ? s.castAt(k, a, x, y) : s.castOn(k, a, at); };
  /** Any ability on a Blood Mage of `seat`: for the scenes about the target and not the caster. */
  const mage = (s, k, seat, x, y, ...abils) => s.unit(k, "Hblm", seat, x, y, { face: 180, abils }).step("DEEP", k, 1500);

  // ---------------------------------------------------------------------------------------------------
  // A. EVERY ABILITY INTO A CROWD, at its first level and (a hero's) at its last, twice over
  // ---------------------------------------------------------------------------------------------------
  const RAISES = new Set(["AUan", "ACad", "Arai", "ACrd", "AHre", "Acan", "ACcn", "AUcb", "Aast", "Avng", "AEsv"]);
  const crowd = (s) => s
    .unit(1, "hfoo", BLUE, 250, 0, { life: 0.5 }).unit(2, "hmpr", BLUE, 250, 150, { life: 0.5, mana: 0.3 }).unit(3, "hmtt", BLUE, 250, -170, { life: 0.5 })
    .unit(4, "hfoo", ALLY, -200, 150, { life: 0.5 }).unit(5, "hfoo", RED, 450, 100, { tough: 3000 }).unit(6, "Obla", RED, 450, -150, { tough: 3000, mana: 0.5 })
    .unit(7, "hgry", RED, 380, 350, { tough: 3000 }).unit(8, "hhou", RED, 150, -420).unit(9, "nogr", HOSTILE, 0, 520, { tough: 3000 })
    .unit(10, "hfoo", RED, 550, 0, { tough: 3000, abils: ["ACmi"] }).unit(11, "hmtt", RED, 600, 220, { tough: 3000 });
  /** Whom to press it on first, and then: an enemy and his hero, or a friend and an ally. */
  const pair = (a) => {
    const f = targs(a), hurts = f.has("enemy") || f.has("enemies"), helps = f.has("friend") || f.has("player") || f.has("allies");
    if (f.has("structure") && !f.has("ground")) return [8, 8];
    if (hurts && !helps) return [5, f.has("nonhero") ? 11 : 6];
    if (f.has("player")) return [1, 2];
    if (helps && !hurts) return [1, 4];
    return [5, 1];
  };
  for (const a of spells) {
    const top = isHero(a) ? num(a, "levels") : 1;
    for (const level of new Set([1, top])) {
      const long = Math.min(70, Math.max(9, lasts(a, level) + 5)), [first, then] = pair(a);
      const s = crowd(caster(test("A", `${name(a)} ${level}`, 4 + long + Math.min(long, 25)), 0, a, BLUE, 0, 0, { level }));
      if (RAISES.has(code(a)) || RAISES.has(a)) {
        s.at(0.5).step("CORPSE", 0, "hfoo", BLUE, 150, 300).step("CORPSE", 0, "ogru", RED, 250, 300).step("CORPSE", 0, "hkni", BLUE, 50, 300).step("CORPSE", 0, "hgry", RED, -50, 300);
      }
      if (AIM.get(code(a)) === "point" && targs(a).has("tree")) for (const x of [450, 580]) for (const y of [-64, 64]) s.at(0).step("TREE", 0, 0, 0, x, y);
      go(s.at(2), 0, a, first);
      s.at(3).step("COOL", 0, a);
      go(s.at(3 + long), 0, a, then);
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // B. WHO IT MAY BE AIMED AT
  // ---------------------------------------------------------------------------------------------------
  for (const a of spells.filter((x) => AIM.get(code(x)) === "unit" || AIM.get(code(x)) === "point")) {
    if (AIM.get(code(a)) === "unit") {
      caster(test("B", `${name(a)}: whom, plainly`, 3), 0, a, BLUE, 0, 0).unit(1, "hfoo", BLUE, 250, 0, { life: 0.5 }).unit(2, "Hamg", BLUE, 250, 150, { life: 0.5, mana: 0.5 }).unit(3, "hhou", BLUE, 0, -400, { life: 0.5 }).unit(4, "hmtt", BLUE, 250, -170, { life: 0.5 })
        .unit(5, "hfoo", ALLY, -200, 150, { life: 0.5 }).unit(6, "hfoo", RED, 450, 100).unit(7, "Obla", RED, 450, -100, { mana: 0.5 }).unit(8, "hhou", RED, 400, -420).unit(9, "hgry", RED, 380, 350).unit(10, "hfoo", RED, 550, 0, { abils: ["ACmi"] }).unit(11, "hmtt", RED, 600, 220)
        .at(1).aims(0, a);
    }
    caster(test("B", `${name(a)}: whom, by exception`, 3), 0, a, BLUE, 0, 0).unit(1, "hfoo", BLUE, 250, 0).unit(2, "hfoo", RED, 250, 150, { abils: ["Avul"] }).unit(3, "hfoo", RED, 250, -170, { abils: ["Aetl"] }).unit(4, "hwat", RED, 250, 300)
      .unit(5, "nogr", HOSTILE, -200, 150).unit(6, "nogl", HOSTILE, 450, 100).unit(7, "ugho", BLUE, 450, -100, { life: 0.5 }).unit(8, "ugho", RED, 400, -300).unit(9, "etrp", RED, 0, -450).unit(10, "oeye", RED, 550, 0).unit(11, "nshe", PASSIVE, 600, 220)
      .at(1).aims(0, a);
  }

  // ---------------------------------------------------------------------------------------------------
  // C. WHAT WORKS UNASKED: each passive striking, and struck; each aura and how far it goes
  // ---------------------------------------------------------------------------------------------------
  const passives = [];
  for (const u of [...t.units].sort((a, b) => rank(a) - rank(b))) for (const a of new Set([...u.all, ...["heroAbilList"].flatMap((c) => HERO(u.id, c))])) {
    if (AIM.get(code(a)) === "passive" && u.moves && !passives.some((p) => p.a === a)) passives.push({ a, u: u.id, hero: HERO(u.id, "heroAbilList").includes(a) });
  }
  for (const { a, u, hero } of passives) for (const level of new Set([1, hero ? num(a, "levels") : 1])) {
    const who = (s, o) => { s.unit(0, u, BLUE, 0, 0, { calm: false, hold: false, face: 0, tough: 4000, ...o }).step("DICE", 0); return hero ? s.abil(0, a, level) : s.know(a); };
    const f = targs(a), aura = f.has("friend") || f.has("self");
    if (aura || num(a, "Area1") > 500) {
      const r = num(a, `Area${level}`) || 900;
      who(test("C", `${name(a)} ${level}: whom it reaches`, 12), { hold: true, calm: true }).unit(1, "hfoo", BLUE, 300, 0, { life: 0.5 }).unit(2, "hfoo", BLUE, r - 60, 0, { life: 0.5 }).unit(3, "hfoo", BLUE, -(r + 60), 0, { life: 0.5 }).unit(4, "hfoo", ALLY, 0, 300, { life: 0.5 })
        .unit(5, "hfoo", RED, 0, -150, { life: 0.5 }).unit(6, "hrif", BLUE, 150, 300, { life: 0.5 }).unit(7, "hmtt", BLUE, -300, 200, { life: 0.5 }).unit(8, "hgry", BLUE, -300, -200, { life: 0.5 }).unit(9, "hhou", BLUE, 300, -400, { life: 0.5 }).unit(10, "Hamg", BLUE, 200, 200, { life: 0.5, mana: 0.3 }).unit(11, "nogr", HOSTILE, -150, -350, { life: 0.5 })
        .at(6).step("KILL", 0);
      continue;
    }
    const foes = (s) => s.unit(1, "hfoo", RED, 110, 0, { tough: 20000 }).unit(2, "hfoo", RED, 150, 90, { tough: 20000 }).unit(3, "hfoo", RED, 150, -90, { tough: 20000 }).unit(4, "hfoo", RED, 260, 0, { tough: 20000 });
    foes(who(test("C", `${name(a)} ${level}: he strikes`, 32), {})).at(1).orderOn(0, "attack", 1);
    who(test("C", `${name(a)} ${level}: he strikes a building, then a hero`, 32), {}).unit(1, "hcas", RED, 330, 0).unit(2, "Obla", RED, 0, 130, { tough: 20000 }).at(1).orderOn(0, "attack", 1).at(16).orderOn(0, "attack", 2);
    who(test("C", `${name(a)} ${level}: he is struck`, 26), { calm: true, hold: true }).unit(1, "ogru", RED, 100, 0, { calm: false, hold: false }).unit(2, "hrif", RED, 400, 0, { calm: false, hold: false }).step("DICE", 1).step("DICE", 2).at(1).orderOn(1, "attack", 0).orderOn(2, "attack", 0).at(18);
    mage(tests.at(-1), 3, RED, 500, 200, "AHtb").at(18).castOn(3, "AHtb", 0);
  }

  // ---------------------------------------------------------------------------------------------------
  // D. BROKEN OFF: what ends a spell that is being held, or is still being wound up
  // ---------------------------------------------------------------------------------------------------
  const HELD = ["AHbz", "ANst", "AEtq", "AEsf", "AUdd", "ANrf", "ANrc", "AHdr", "AOvd", "AOeq", "Amls", "ANto", "ANvc", "AHmt", "ANmo", "AOww", "ANsy", "Adev", "Acyc", "AUls", "ANtm", "AHhb", "AUan", "Aply", "ANdp"].filter((a) => carrier.has(a) && orderOf(a));
  const ENDS = {
    "a bolt": (s) => s.castOn(1, "AHtb", 0), "his own step away": (s) => s.orderAt(0, "move", -400, 0), "a stop": (s) => s.order(0, "stop"), "a silence": (s) => s.castAt(1, "ANsi", 0, 0), "a hex": (s) => s.castOn(1, "AOhx", 0),
    "his death": (s) => s.step("KILL", 0), "a pause": (s) => s.step("PAUSE", 0, 1).at(s.t + 3).step("PAUSE", 0, 0), "the target's death": (s) => s.step("KILL", 2), "the target out of reach": (s) => s.step("PLACE", 2, 0, 0, 1500, 900), "the caster set elsewhere": (s) => s.step("PLACE", 0, 0, 0, -900, 0),
    "the target unseen": (s) => s.abil(2, "Apiv"), "the target banished": (s) => s.castOn(1, "AHbn", 2), "a sleep": (s) => s.castOn(1, "AUsl", 0), "a banish": (s) => s.castOn(1, "AHbn", 0),
  };
  for (const a of HELD) for (const [how, end] of Object.entries(ENDS)) {
    const s = caster(test("D", `${name(a)}, then ${how}`, 16), 0, a, BLUE, 0, 0, { tough: 3000 });
    mage(s, 1, RED, 100, 500, "AHtb", "ANsi", "AOhx", "AHbn", "AUsl").unit(2, a === "Amls" ? "hgry" : a === "AHmt" ? "hhou" : "hfoo", a === "AHhb" || a === "AHmt" ? BLUE : RED, 350, 0, { tough: a === "AHmt" ? 0 : 3000 }).unit(3, "hfoo", RED, 350, 150, { tough: 3000 });
    if (a === "AUan") s.at(0.5).step("CORPSE", 0, "hfoo", BLUE, 150, 300);
    go(s.at(2), 0, a, 2, 350, 0);
    end(s.at(3.5));
    s.at(6).step("COOL", 0, a);
  }
  // …and in the wind-up itself, before anything has come of it
  for (const a of ["AHtb", "AHhb", "AUdc", "AOcl", "AHre", "ANfd", "AOeq", "AEer", "AUim"].filter((x) => carrier.has(x))) for (const [how, end] of [["a stop", (s) => s.order(0, "stop")], ["a move", (s) => s.orderAt(0, "move", -400, 0)], ["the target unseen", (s) => s.abil(2, "Apiv")], ["the target's death", (s) => s.step("KILL", 2)], ["the target out of reach", (s) => s.step("PLACE", 2, 0, 0, 1500, 900)], ["no mana", (s) => s.step("MANAP", 0, 0, 0, 0)]]) {
    const s = caster(test("D", `${name(a)} wound up, then ${how}`, 9), 0, a, BLUE, 0, 0).unit(2, "hfoo", a === "AHhb" ? BLUE : RED, 350, 0, { tough: 3000, life: 0.5 });
    if (a === "AHre") s.at(0.5).step("CORPSE", 0, "hfoo", BLUE, 150, 300);
    go(s.at(2), 0, a, 2, 350, 0);
    end(s.at(2.15));
    s.at(5).step("COOL", 0, a).step("COOL", 0, a);
  }

  // ---------------------------------------------------------------------------------------------------
  // E. TAKEN AWAY: what each of the game's dispels does to each spell that lies on a unit
  // ---------------------------------------------------------------------------------------------------
  const lying = spells.filter((a) => col(a, "BuffID1") && lasts(a) > 4 && !["Aeye", "Ahwd", "Asta", "AOwd", "AHpx", "Aeat"].includes(code(a)));
  const seen = new Set();
  for (const a of lying.filter((x) => !seen.has(code(x)) && seen.add(code(x)))) {
    const f = targs(a), hurts = pair(a)[0] === 5 && !f.has("self"), seat = hurts ? RED : BLUE;
    const s = caster(test("E", `${name(a)}, and four ways to be rid of it`, 26), 0, a, BLUE, 0, 0);
    for (const [k, x, y] of [[1, 400, 0], [2, 300, 260], [3, 300, -260], [4, 100, 380], [5, 100, -380]]) s.unit(k, "hfoo", seat, x, y, { tough: 3000 }).step("DICE", k);
    // whoever takes it off is on the target's side when it hurts and on the other when it helps, as in a game
    const off = hurts ? RED : RED;
    s.unit(6, "hmpr", off, 700, 0, { abils: ["Adis"] }).unit(7, "oshm", off, 650, 300, { abils: ["Apg2"] }).unit(8, "ubsp", off, 650, -300, { abils: ["Advm"] }).unit(9, "Hblm", off, 600, 500, { abils: ["AHtb"] });
    for (const k of [6, 7, 8]) s.step("DEEP", k, 1000);
    if (AIM.get(code(a)) === "unit") for (const k of [1, 2, 3, 4, 5]) s.at(1 + k * 1.5).castOn(0, a, k); else go(s.at(5), 0, a, 1, 300, 0);
    s.at(11).castAt(6, "Adis", 400, 0).castOn(7, "Apg2", 2).castAt(8, "Advm", 300, -260);
    s.at(13).step("ABIL", 4, "ACmi").step("PAUSE", 5, 1).at(15).step("PAUSE", 5, 0);
  }

  // ---------------------------------------------------------------------------------------------------
  // F. ONE OVER ANOTHER: the same twice, the weak over the strong, and what two slows come to
  // ---------------------------------------------------------------------------------------------------
  const body = (s) => s.unit(2, "hfoo", RED, 0, 0, { tough: 6000, calm: false }).step("DICE", 2).unit(3, "hfoo", BLUE, 90, 0, { tough: 6000 }).at(1).orderOn(2, "attack", 3);
  for (const a of lying.filter((x) => isHero(x) && num(x, "levels") > 1)) for (const [one, two] of [[1, 3], [3, 1], [2, 2]]) {
    if (AIM.get(code(a)) === "none" && (code(a) === "AHav" || carrier.get(a).id === "")) continue;
    const helps = pair(a)[0] !== 5 || targs(a).has("self");
    const s = test("F", `${name(a)} ${one}, then ${two} from another`, Math.min(40, 9 + lasts(a, 3)));
    caster(s, 0, a, BLUE, -250, 100, { level: one });
    caster(s, 1, a, BLUE, -250, -100, { level: two });
    s.unit(2, "hfoo", helps ? BLUE : RED, 0, 0, { tough: 6000 });
    go(s.at(2), 0, a, 2, 0, 0);
    go(s.at(5), 1, a, 2, 0, 0);
  }
  const HASTE = [["Aslo", "u"], ["Acri", "u"], ["AUfn", "u"], ["ANdh", "u"], ["ANab", "u"], ["AEsh", "u"], ["ANso", "u"], ["Acrs", "u"], ["AHtc", "n"], ["ANht", "n"], ["Ablo", "u"], ["Auhf", "u"], ["Ainf", "u"], ["AUfu", "u"], ["Afae", "u"], ["Aply", "u"], ["AHbn", "u"], ["Aroa", "n"]].filter(([a]) => abil.has(a) && orderOf(a));
  HASTE.forEach(([a], i) => HASTE.forEach(([b], j) => {
    if (j < i) return;
    const s = body(test("F", `${name(a)} and ${name(b)} on one footman`, 22));
    mage(s.at(0), 0, targs(a).has("enemy") || a === "AHtc" ? BLUE : RED, -120, 60, a);
    mage(s, 1, targs(b).has("enemy") || b === "AHtc" ? BLUE : RED, -120, -60, b);
    go(s.at(3), 0, a, 2, 0, 0);
    go(s.at(6), 1, b, 2, 0, 0);
  }));

  // ---------------------------------------------------------------------------------------------------
  // G. WHAT LETS WHAT THROUGH: every kind of damage on every kind of protection
  // ---------------------------------------------------------------------------------------------------
  const STATES = {
    "nothing": () => {}, "Banish": (s) => s.castOn(1, "AHbn", 2), "Anti-magic Shell": (s) => s.castOn(3, "Aam2", 2), "the old Anti-magic Shell": (s) => s.castOn(3, "Aams", 2), "spell immunity": (s) => s.abil(2, "ACmi"), "Divine Shield": (s) => s.abil(2, "AHds").cast(2, "AHds"), "Avatar": (s) => s.abil(2, "AHav").cast(2, "AHav"),
    "Mana Shield": (s) => s.abil(2, "ANms").step("ORDER", 2, 0, 0, 0, 0, "manashieldon"), "Resistant Skin": (s) => s.abil(2, "Arsk"), "Hardened Skin": (s) => s.abil(2, "Assk"), "Elune's Grace": (s) => s.abil(2, "Aegr"), "Defend": (s) => s.abil(2, "Adef").step("ORDER", 2, 0, 0, 0, 0, "defend"), "Spiked Carapace": (s) => s.abil(2, "AUts"),
    "Inner Fire": (s) => s.castOn(3, "Ainf", 2), "Frost Armor": (s) => s.castOn(3, "AUfu", 2), "Lightning Shield": (s) => s.castOn(1, "Alsh", 2), "Faerie Fire": (s) => s.castOn(1, "Afae", 2), "Spirit Link": (s) => s.castOn(3, "Aspl", 2), "Hex": (s) => s.castOn(1, "AOhx", 2), "Cyclone": (s) => s.castOn(1, "Acyc", 2), "Sleep": (s) => s.castOn(1, "AUsl", 2), "Berserk": (s) => s.abil(2, "Absk").cast(2, "Absk"), "Doom": (s) => s.castOn(1, "ANdo", 2), "Curse": (s) => s.castOn(1, "Acrs", 2),
  };
  // attack types 1 normal 2 pierce 3 siege 4 magic 5 chaos 6 hero, 0 a spell's; damage types 4 normal, 8 fire, 9 cold, 10 lightning, 14 magic, 26 universal
  const DAMAGE = [[1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [0, 14], [0, 8], [0, 9], [0, 10], [0, 26], [4, 14], [5, 26], [1, 14], [1, 26]];
  for (const [n, arm] of Object.entries(STATES)) for (const u of ["hfoo", "Obla"]) {
    const s = test("G", `on a ${u} under ${n}`, 22).unit(2, u, RED, 0, 0, { tough: 9000 });
    mage(s, 1, BLUE, -300, 0, "AHbn", "Alsh", "Afae", "AOhx", "Acyc", "AUsl", "ANdo", "Acrs"); mage(s, 3, RED, -300, 200, "Aam2", "Aams", "Ainf", "AUfu", "Aspl");
    s.unit(4, "hfoo", BLUE, 90, 0).unit(5, "hfoo", RED, 0, 250, { tough: 9000 });
    arm(s.at(1));
    DAMAGE.forEach(([at, dt], i) => s.at(4 + i * 0.4).step("HURT", 4, 2, at, 100, dt));
    // and three real spells
    mage(s.at(0), 6, BLUE, -200, -300, "AHtb", "AUdc", "ANfd");
    s.at(11).castOn(6, "AHtb", 2).at(14).castOn(6, "AUdc", 2).at(17).castOn(6, "ANfd", 2);
  }

  // ---------------------------------------------------------------------------------------------------
  // H. WHO COMES WHEN CALLED: how many stand at once, and what they eat (food tests run by themselves)
  // ---------------------------------------------------------------------------------------------------
  const bodies = (s, seat = BLUE) => { [["hfoo", 0], ["hkni", 1], ["ogru", 2], ["hrif", 3]].forEach(([u, i]) => s.step("CORPSE", 0, u, i === 2 ? RED : seat, 150 + 60 * i, 250)); return s; };
  for (const a of ["AHwe", "AOsf", "AUcb", "AEfn", "AUan", "Arai", "ACad", "ANsg", "ANsq", "ANsw", "ANlm", "AOsw", "AOmi", "AHpx", "AEsv", "AUin", "ANsy", "Aeye", "Ahwd", "Asta", "AEst", "Afla", "ANto", "ANvc", "AHre", "Aast"].filter((x) => carrier.has(x) && orderOf(x))) for (const level of new Set([1, isHero(a) ? num(a, "levels") : 1])) {
    const s = caster(test("H", `${name(a)} ${level}, called three times`, 24), 0, a, BLUE, 0, 0, { level });
    if (a === "AEfn") for (const x of [350, 480]) for (let y = -192; y <= 192; y += 128) s.step("TREE", 0, 0, 0, x, y);
    for (const at of [2, 7, 12]) { if (RAISES.has(a)) bodies(s.at(at - 0.5)); go(s.at(at), 0, a, 0, 350, 0); }
    s.at(18).step("KILL", 0);
  }
  /** Food: the player's whole count, so each runs with the map to itself. */
  const food = (n, len = 12) => { const s = test("H", `food: ${n}`, len, true); s.at(0.2).step("TELL"); return s; };
  for (const a of ["AUan", "ACad", "AHre", "Arai"]) for (const own of [true, false]) {
    const s = food(`${name(a)} on ${own ? "our own" : "the enemy's"} dead`, 14);
    caster(s.at(0), 0, a, BLUE, 0, 0, { level: 1 });
    s.unit(1, "hkni", own ? BLUE : RED, 150, 200).step("EAT", 1).unit(2, "hfoo", own ? BLUE : RED, 250, 200).step("EAT", 2);
    s.at(1).step("TELL").at(1.2).step("KILL", 1).step("KILL", 2).at(3).step("TELL");
    go(s.at(4), 0, a, 1).at(7).step("TELL").at(8).step("KILL", 1).step("KILL", 12).at(9).step("TELL").at(10);
  }
  for (const [a, u] of [["Aps2", "hkni"], ["ANch", "hkni"], ["Aast", "otau"]].filter(([x]) => carrier.has(x))) {
    const s = food(`${name(a)} takes a ${u}`, 16);
    caster(s.at(0), 0, a, BLUE, 0, 0).step("EAT", 0).unit(1, u, a === "Aast" ? BLUE : RED, 200, 0).step("EAT", 1).at(1).step("TELL");
    if (a === "Aast") s.step("KILL", 1).at(3).step("TELL");
    go(s.at(4), 0, a, 1, 200, 0).at(12).step("TELL").at(13).step("KILL", 1).at(14).step("TELL");
  }
  for (const a of ["AHwe", "AOsf", "AUcb", "AEfn", "ANsg", "AHpx", "AEsv", "ANlm", "ANsy", "AOmi", "ANwm"].filter((x) => carrier.has(x) && orderOf(x))) {
    const s = food(name(a));
    caster(s.at(0), 0, a, BLUE, 0, 0);
    if (a === "AEfn") s.step("TREE", 0, 0, 0, 350, 0).step("TREE", 0, 0, 0, 480, 0);
    s.at(1).step("TELL"); go(s.at(2), 0, a, 0, 350, 0).at(6).step("TELL");
  }
  {
    // Animate Dead from end to end: what the raised are, what heals or takes them, and what is left
    const raise = (n, len, then) => { const s = caster(test("H", `Animate Dead: ${n}`, len), 0, "AUan", BLUE, 0, 0); s.unit(1, "hkni", BLUE, 150, 200, { calm: false }).unit(2, "ogru", RED, 250, 200, { calm: false }).unit(3, "hmpr", BLUE, -150, 200).at(1).step("KILL", 1).step("KILL", 2).step("KILL", 3); s.at(4).cast(0, "AUan"); then(s.at(7)); return s; };
    raise("to the end", 60, () => {});
    raise("struck", 14, (s) => { s.unit(4, "hfoo", RED, 250, 330); s.step("HURT", 4, 1, 0, 5000, 4).step("HURT", 4, 2, 5, 5000, 26); });
    raise("dispelled", 16, (s) => { mage(s, 4, RED, 400, 0, "Adis"); s.at(8).castAt(4, "Adis", 150, 200); });
    raise("mended", 16, (s) => { mage(s, 4, BLUE, 0, -200, "AUdc", "AHhb"); s.at(7.5).step("LIFEP", 1, 0, 0, 0.3).step("LIFEP", 2, 0, 0, 0.3).at(8).castOn(4, "AUdc", 1).at(11).castOn(4, "AHhb", 2); });
    raise("his death", 16, (s) => s.step("KILL", 0));
    raise("raised again", 20, (s) => s.step("KILL", 1).step("KILL", 2).at(10).cast(0, "AUan"));
    raise("made to fight", 24, (s) => s.unit(4, "hfoo", RED, 300, 300, { tough: 4000 }).orderOn(1, "attack", 4).orderOn(2, "attack", 4));
  }

  // ---------------------------------------------------------------------------------------------------
  // I. ANOTHER SHAPE: every form, there and back, hurt, enchanted and interrupted
  // ---------------------------------------------------------------------------------------------------
  const FORMS = [["Abrf", "edoc", "bearform", "unbearform"], ["Arav", "edot", "ravenform", "unravenform"], ["Abur", "ucry", "burrow", "unburrow"], ["Abu2", "ucs2", "burrow", "unburrow"], ["Astn", "ugar", "stoneform", "unstoneform"], ["Aave", "uobs", "sphinxform", ""], ["Aave", "ubsp", "unsphinxform", ""], ["Acpf", "ospw", "corporealform", "uncorporealform"], ["Acpf", "ospm", "uncorporealform", "corporealform"], ["Asb1", "nmyr", "submerge", "unsubmerge"],
    ["AEme", "Edem", "metamorphosis", ""], ["AHav", "Hmkg", "avatar", ""], ["ANcr", "Nalc", "chemicalrage", ""], ["ANrg", "Ntin", "robogoblin", "unrobogoblin"], ["AEIl", "Eill", "metamorphosis", ""], ["AEvi", "Eevi", "metamorphosis", ""]];
  for (const [a, u, there, back] of FORMS) {
    const form = (n, len) => { const s = test("I", `${name(a)} of \`${u}\`: ${n}`, len).unit(0, u, BLUE, 0, 0, { life: 0.5, mana: 1, face: 0, calm: false }); return (u[0] < "a" ? s.abil(0, a) : s.know(a)).step("DEEP", 0, 1000); };
    const s = form("there and back", back ? 26 : 70).at(2).order(0, there);
    if (back) s.at(9).order(0, back).at(16).order(0, there).at(17).order(0, back);
    const e = form("under everything", 24); mage(e, 1, BLUE, -300, 0, "Ainf", "Ablo", "Arej", "Aslo"); mage(e, 2, RED, 300, 0, "Aslo", "Acrs", "AUsl");
    e.at(1).castOn(1, "Ainf", 0).castOn(2, "Aslo", 0).at(3).castOn(1, "Ablo", 0).castOn(2, "Acrs", 0).at(6).order(0, there); if (back) e.at(14).order(0, back);
    const b = form("struck by a bolt on the way", 16); mage(b, 1, RED, 300, 0, "AHtb"); b.at(2).castOn(1, "AHtb", 0).at(2.4).order(0, there).at(2.8).order(0, there).at(8).order(0, there);
    form("killed in it", 14).at(2).order(0, there).at(7).step("KILL", 0);
  }

  // ---------------------------------------------------------------------------------------------------
  // K. THE ODD ONES, each with the question it raises
  // ---------------------------------------------------------------------------------------------------
  const odd = (n, len, alone) => test("K", n, len, alone);
  {
    let s;
    for (const [u, n] of [["Otch", "AOre"], ["nsqa", "ACrn"]]) { s = odd(`${name(n)}: killed twice`, 30).unit(0, u, BLUE, 0, 0, { abils: [n] }).unit(1, "hfoo", RED, 200, 0); s.at(2).step("KILL", 0).at(3).step("TELL").at(14).step("KILL", 0).at(20).step("COOL", 0, n); }
    s = caster(odd("Phoenix: killed, and its egg left alone", 40), 0, "AHpx", BLUE, 0, 0).at(2).cast(0, "AHpx").at(6).step("KILL", 12);
    s = caster(odd("Phoenix: its egg struck", 30), 0, "AHpx", BLUE, 0, 0).unit(1, "hfoo", RED, 300, 0).at(2).cast(0, "AHpx").at(6).step("KILL", 12).at(8).step("HURT", 1, 13, 1, 5000, 4);
    for (const [n, then] of [["to the end", () => {}], ["he is killed", (x) => x.step("KILL", 0)], ["he is stunned", (x) => x.castOn(3, "AHtb", 0)], ["he devours another", (x) => x.castOn(0, "Adev", 2)]]) { s = odd(`Devour: ${n}`, 75).unit(0, "okod", BLUE, 0, 0, { tough: 3000 }).know("Adev").unit(1, "hfoo", RED, 120, 0).unit(2, "hfoo", RED, 120, 120); mage(s, 3, RED, 400, 0, "AHtb"); s.at(2).castOn(0, "Adev", 1); then(s.at(10)); }
    for (const [n, then] of [["a step away", (x) => x.orderAt(0, "move", -300, 0)], ["a bolt", (x) => x.castOn(3, "AHtb", 0)], ["to the end", () => {}]]) { s = odd(`Cannibalize: ${n}`, 40).unit(0, "ugho", BLUE, 0, 0, { tough: 900, life: 0.1 }).know("Acan").step("CORPSE", 0, "hfoo", BLUE, 60, 0); mage(s, 3, RED, 400, 0, "AHtb"); s.at(1).step("LIFEP", 0, 0, 0, 0.1).at(2).cast(0, "Acan"); then(s.at(8)); }
    for (const a of ["ANch", "Aps2", "ACps", "ANdo", "ANtm", "AUdr", "AUdp", "Asps", "Acmg"].filter((x) => carrier.has(x))) for (const [n, u, seat] of [["a grunt", "ogru", RED], ["our footman", "hfoo", BLUE], ["a summon", "hwat", RED], ["a creep of 7", "nogl", HOSTILE], ["a creep of 3", "nogr", HOSTILE], ["a siege engine", "hmtt", RED], ["a tauren", "otau", RED]]) {
      s = caster(odd(`${name(a)} on ${n}`, 14), 0, a, BLUE, 0, 0).unit(1, u, seat, 200, 0, { life: 0.8 }); mage(s, 2, seat === HOSTILE ? HOSTILE : seat, 300, 300, "Ainf", "Ablo"); mage(s, 3, seat ? BLUE : RED, -200, 300, "Aslo");
      s.unit(4, "hfoo", BLUE, 200, 120); s.step("LIFEP", 0, 0, 0, 0.3).step("MANAP", 0, 0, 0, 0.3).at(1).castOn(2, "Ainf", 1).castOn(3, "Aslo", 1).at(4).step("TELL").castOn(0, a, 1).at(8).step("TELL");
    }
    for (const [n, k, seat] of [["alone", 1, BLUE], ["three linked, one struck", 3, BLUE], ["five near", 5, BLUE]]) { s = caster(odd(`Spirit Link: ${n}`, 20), 0, "Aspl", BLUE, 0, 0); for (let i = 1; i <= k; i++) s.unit(i, "ogru", seat, 150 * i, 100, { tough: 1000 }); s.unit(8, "hfoo", RED, 150, -100).at(2).castOn(0, "Aspl", 1).at(5).step("HURT", 8, 1, 1, 200, 4).at(7).step("HURT", 8, 1, 0, 200, 14).at(9).step("HURT", 8, 1, 5, 2000, 26); }
    for (const [n, u, seat, x] of [["a footman walks in", "hfoo", RED, 900], ["our own walks in", "hfoo", BLUE, 900], ["a hero walks in", "Obla", RED, 900], ["a flyer comes over", "hgry", RED, 900], ["a siege engine rolls in", "hmtt", RED, 900], ["a spell-immune one", "edry", RED, 900]]) { s = caster(odd(`Stasis Trap: ${n}`, 40), 0, "Asta", BLUE, -600, 0).unit(1, u, seat, x, 0, { calm: true, hold: false }).unit(2, "hfoo", RED, 100, 380).unit(3, "hfoo", BLUE, 100, 60); s.at(1).castAt(0, "Asta", 0, 0).at(16).orderAt(1, "move", 120, 0); }
    s = caster(odd("Healing Ward: whom it mends, and killed", 24), 0, "Ahwd", BLUE, 0, 0).unit(1, "hfoo", BLUE, 300, 0, { life: 0.3 }).unit(2, "hmtt", BLUE, 300, 150, { life: 0.3 }).unit(3, "hfoo", ALLY, 300, -150, { life: 0.3 }).unit(4, "hfoo", RED, 450, 0, { life: 0.3 }).unit(5, "hhou", BLUE, 0, -400, { life: 0.3 }).unit(6, "hfoo", BLUE, 990, 0, { life: 0.3 }); s.at(2).castAt(0, "Ahwd", 300, 60).at(14).step("KILL", 12);
    for (const [n, u] of [["a footman", "hfoo"], ["a hero", "Obla"], ["a gryphon", "hgry"], ["a spell breaker", "hspt"], ["a siege engine", "hmtt"]]) for (const a of ["AEsh", "AUim", "ANso", "Aens", "ANab", "Aweb", "Acyc", "AEer", "AHbn", "AUsl", "Aply", "AOhx", "ANdh", "Aslo"].filter((x) => carrier.has(x))) {
      s = caster(odd(`${name(a)} on ${n}, who is then told to walk, cast and strike`, 16), 0, a, BLUE, 0, 0).unit(1, u, RED, 300, 0, { tough: 2500, calm: false, hold: false }).unit(2, "hfoo", BLUE, 390, 0, { tough: 2500 }); if (u === "Obla") s.abil(1, "AOwk").step("DEEP", 1, 500);
      go(s.at(2), 0, a, 1, 300, 0).at(3.5).orderAt(1, "move", 500, 300).at(5).orderOn(1, "attack", 2); if (u === "Obla") s.at(7).cast(1, "AOwk");
    }
    for (const [n, a] of [["Wind Walk", "AOwk"], ["Invisibility", "Aivs"]]) for (const [how, then] of [["he strikes", (x) => x.orderOn(1, "attack", 2)], ["he casts", (x) => x.castOn(1, "AHtb", 2)], ["he picks a thing up", (x) => x.step("GROUND", 0, 0, "phea", 300, 60).step("PICK", 1, 0)], ["a storm falls on him", (x) => x.castAt(3, "AHfs", 300, 0)], ["he walks through men", (x) => x.orderAt(1, "move", 700, 0)]]) {
      s = odd(`${n}: ${how}`, 22).unit(1, "Obla", BLUE, 300, 0, { calm: false, hold: true, abils: ["AHtb", ...(a === "AOwk" ? [a] : [])] }).step("DEEP", 1, 1000).unit(2, "hfoo", RED, 420, 0, { tough: 3000 }).unit(4, "hfoo", RED, 450, 70, { tough: 3000 }).unit(5, "hfoo", RED, 450, -70, { tough: 3000 }); mage(s, 3, RED, -200, 200, "AHfs"); if (a === "Aivs") mage(s, 6, BLUE, 0, 0, "Aivs");
      if (a === "AOwk") s.at(2).cast(1, a); else s.at(2).castOn(6, a, 1);
      then(s.at(6)); s.at(12).step("COOL", 1, a);
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // L. WHICH ORDERS EACH ONE ANSWERS TO: the tables name one for most, and a few of those are not the engine's
  // ---------------------------------------------------------------------------------------------------
  for (const a of spells) {
    const s = caster(test("L", `${name(a)}: its orders`, 6), 0, a, BLUE, 0, 0).unit(1, "hfoo", RED, 250, 0, { tough: 3000 }).unit(2, "hfoo", BLUE, 250, 150, { tough: 3000, life: 0.5 });
    if (RAISES.has(code(a)) || RAISES.has(a)) s.at(0.5).step("CORPSE", 0, "hfoo", BLUE, 100, 200).step("CORPSE", 0, "ogru", RED, 200, 300);
    s.at(1).answers(0, a, 1, 2);
  }

  return { tests, techs: t.needs([...cast, ...passives.map((p) => p.a)]) };

  function HERO(id, c) { return UA.list(id, c); }
}

const UA = table("UnitAbilities.slk");
