// The Creep Level Lab's scenes (tools/creep-level-lab/README.md): which spells a script may aim at a creep of
// level 6 and up, really cast. A short map, made to be opened in Reforged. tools/scene-lab plays them.

import { BLUE, RED, HOSTILE, pen } from "../scene-lab/scenes.mjs";

/** Rows that say `nonhero` and name no level of their own: 1.30.4 lets a script aim them at anything. */
const PLAIN = ["ACen", "Aenr", "Aenw", "ANpa", "ACpa", "ANfd", "ACfd"];
/** Rows with a "Maximum Creep Level" column (5, the creeps' Charm 6). */
const CAPPED = ["ANch", "ACch", "ANdo", "ANtm", "Adev", "ACdv", "Aply", "ACpy", "Apos", "ACps", "Aps2"];
/** No `nonhero` at all, for comparison; and the creeps' Sleep, which only Reforged's table gives one. */
const FREE = ["Aens", "AEer", "AUsl", "ACsl"];

/** Who presses it, where a hero handed the ability would not do. */
const CARRIER = { Adev: "okod", ACdv: "nadr", Apos: "uban", ACps: "uban", Aps2: "uban" };

/** No Resistant Skin and no spell immunity on any creep here, on 1.30.4's tables or on Reforged's (3.0.1). */
const TARGETS = [
  ["a level 3 creep", "nogr", HOSTILE], ["a level 5 creep", "nogm", HOSTILE], ["a level 6 creep", "nowe", HOSTILE], ["a level 7 creep", "nfrg", HOSTILE], ["a level 8 creep", "nmdr", HOSTILE],
  ["an enemy player's level 7 creep", "nfrg", RED], ["an enemy's Footman with Resistant Skin", "hfoo", RED, { abils: ["ACrk"] }], ["an enemy's magic-immune Footman", "hfoo", RED, { abils: ["ACmi"] }],
];

export function programme() {
  const { t, tests, test, orderOf, cast } = pen(undefined, { packed: true });
  const caster = (s, a) => {
    s.unit(0, CARRIER[a] ?? "Hblm", BLUE, 0, 0, { face: 0 });
    for (const b of (t.units.find((u) => u.id === CARRIER[a])?.spells ?? []).filter((x) => x !== a)) s.step("STRIP", 0, b);
    return s.abil(0, a).step("DEEP", 0, 1500);
  };
  for (const a of [...PLAIN, ...CAPPED, ...FREE]) {
    const name = `${t.nameOf(a)} \`${a}\``;
    // the order alone, at everybody in turn
    const s = caster(test("A", `${name}: who may be aimed at`, 3), a);
    TARGETS.forEach(([, id, seat, o], i) => s.unit(i + 1, id, seat, 300 * Math.cos((i * Math.PI) / 4), 300 * Math.sin((i * Math.PI) / 4), { tough: 3000, ...o }));
    s.at(1).aims(0, a);
    // …and the spell itself, on one at a time
    for (const [who, id, seat, o] of TARGETS) caster(test("B", `${name} on ${who}`, 8), a).unit(1, id, seat, 250, 0, { tough: 3000, ...o }).at(1.5).castOn(0, a, 1);
  }

  // By hand: what a player's click may do, which no script can ask. Left alone, the scene just runs out.
  const BY_HAND = ["ACen", "Aenr", "ANpa", "ACfd"];
  const h = test("C", "by hand: Ensnare, Entangling Roots, Parasite and Finger of Pain", 75, true);
  BY_HAND.forEach((a, i) => { cast.add(a); h.unit(i, "Hblm", BLUE, -300, 300 - 200 * i, { face: 0 }).abil(i, a).step("DEEP", i, 1500); });
  h.unit(4, "nogm", HOSTILE, 150, 150, { tough: 3000 }).unit(5, "nfrg", HOSTILE, 150, -150, { tough: 3000 });
  h.at(1).hands("OPTIONAL, about a minute: each of the four Blood Mages has one spell. Try it on the ogre (level 5), then on the furbolg (level 7), and note what the game says when it refuses.");
  if (BY_HAND.some((a) => !orderOf(a))) throw new Error("a spell with no order");

  return { tests, techs: t.needs([...cast]) };
}
