// Headless check of the multiplayer word filter (src/net/wordFilter.ts) against the lists the
// app ships (src/net/words/): which names are replaced and by what, and which WORDS of a message
// are. Half of it is what must be left alone — a filter that renames "Hassan" or stars out
// "grass" is worse than none.
//
// Run: pnpm sim:test
const { join } = require("node:path");
const { readFileSync, existsSync } = require("node:fs");
const REPO = join(__dirname, "..", "..");
require("../commonjs-build.cjs").commonjsBuild(join(REPO, ".sim-build"));
const F = require(join(REPO, ".sim-build", "src", "net", "wordFilter.js"));
const { saidLine } = require(join(REPO, ".sim-build", "src", "game", "chat.js"));
const { LanLobby } = require(join(REPO, ".sim-build", "src", "net", "lobby.js"));
const list = (n) => readFileSync(join(REPO, "src", "net", "words", `${n}.txt`), "utf8");

let failed = 0;
function check(what, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${what}`);
  if (!ok) console.log(`        want ${JSON.stringify(want)}\n        got  ${JSON.stringify(got)}`);
}

check("no lists loaded: nothing is bad", [F.censorText("shit"), F.isBadName("shit")], ["shit", false]);
F.loadWordLists({ bad: list("badwords"), allowed: list("allowedwords"), positive: list("positivewords"), nouns: list("nouns") });

console.log("messages");
for (const [said, want] of [
  ["gg wp", "gg wp"],
  ["you fucking noob", "you @#%! noob"],
  ["SHIT, shit. Shit!", "@#%!, @#%!. @#%!!"],
  ["ass ass", "@#%! @#%!"],
  ["bullshit", "@#%!"], // *shit*
  ["fuuuuck", "@#%!"],
  ["f u c k off", "@#%! off"],
  ["what a son of a bitch", "what a @#%!"],
  ["son-of-a-bitch", "@#%!"],
  ["sh!t @$$ b!tch", "@#%! @#%! @#%!"],
  ["a blow  job", "a @#%!"],
  ["nigger", "@#%!"],
  ["_shit_", "_@#%!_"],
  // Left alone.
  // Who somebody is, is not a bad word.
  ["gay gays gayboy lesbian lesbians queer queers trans transgender transsexual", "gay gays gayboy lesbian lesbians queer queers trans transgender transsexual"],
  ["what the hell, screw that crap, gay", "what the hell, screw that crap, gay"],
  ["pass the grass, class assassin", "pass the grass, class assassin"],
  ["Hellscream hellhound Michelle", "Hellscream hellhound Michelle"],
  ["that fitting cockpit in Arsenal", "that fitting cockpit in Arsenal"],
  ["woop woop scrap the document", "woop woop scrap the document"],
  ["lets hit their base", "lets hit their base"],
  ["-ap", "-ap"],
  ["καλησπέρα, как дела", "καλησπέρα, как дела"],
]) check(JSON.stringify(said), F.censorText(said), want);
for (const w of ["nigger", "niggers", "niger", "n1g3r", "n1gger", "n1gg3r", "nigg3r", "N!GGER", "nlgger", "ni99er", "n166er", "niiger", "niggggger",
  "nigga", "niggas", "n1gga", "nigg4", "n1gg@", "niga", "n1ga", "nigaz", "nigguh", "nigg", "nigur", "n1gr", "niglet", "sandn1gger", "n i g g e r", "n.1.g.3.r", "n-i-g-g-a"])
  check(`${w} is censored, and refused as a name`, [F.censorText(`hey ${w} gg`), F.isBadName(w)], ["hey @#%! gg", true]);
for (const w of ["Nigeria", "Nigerian", "Nigel", "night", "knight", "enigma", "niggle", "snigger", "denigrate", "vinegar", "nigh", "unique", "uniquer", "nig4t", "16 gold"])
  check(`${w} is left alone`, F.censorText(`hey ${w} gg`), `hey ${w} gg`);
check("a censored line censors to itself", F.censorText(F.censorText("shit ass")), "@#%! @#%!");

console.log("names");
for (const n of ["fuck", "FuckYou", "xXBigDickXx", "bigdick", "BIGDICK", "Dick69", "n1gg3r", "sh1t_head", "Sh1tHead", "f.u.c.k",
  "n_i_g_g_e_r", "AssMan", "big ass", "a55", "CockSucker", "thewhore", "pen1s", "MotherFucker", "NaziPunk", "n1g3r", "xXn1g3rXx", "N1G3R_KING", "assnigger", "Blow_Job"])
  check(`${n} is bad`, F.isBadName(n), true);
for (const n of ["Player", "Grubby", "Hassan", "Cassidy", "Michelle", "Dickens", "Hitchcock", "Riddick", "Peacock", "Hellscream",
  "GromHellscream", "Assassin", "BassMaster", "Scunthorpe", "Title", "Horsemen", "Thrall", "Moon", "Sky455", "Saltwater", "Mitsubishi",
  "Penelope", "Λευτέρης", "Иван", "Player 2", "xX_Arthas_Xx", "A B C", "Cumberland", "Analyst", "Butterfly", "Sussex", "HellRider", "Nigel", "NigeriaKing", "KnightRider", "NightElf", "Enigma", "GayGuy", "gayboy", "LesbianElf", "queerlord", "QUEER", "TransRights", "transgender", "xXgaygirlXx", "Screwdriver"])
  check(`${n} is fine`, F.isBadName(n), false);

check("a fine name is kept as it is", F.cleanName("Grubby"), "Grubby");
check("a bad one becomes the SAME one everywhere", F.cleanName("fuckface"), F.cleanName("fuckface"));
check("…and what it becomes is kept", F.cleanName(F.cleanName("fuckface")), F.cleanName("fuckface"));

// The lists ARE what a name is made of, so a word that should not be in one is taken out there.
for (const n of ["positivewords", "nouns"])
  check(`${n}.txt holds only plain words the filter lets through`,
    list(n).split("\n").filter((w) => w && (!/^[a-z]{2,}$/.test(w) || F.isBadName(w))), []);
const seen = new Set();
let wrong = null;
for (let i = 0; i < 20000; i++) {
  const n = F.makeName(Math.random);
  seen.add(n);
  if (!/^[A-Z][a-z]+[A-Z][a-z]+$/.test(n) || n.length > 15 || F.isBadName(n)) wrong = n;
}
check("20000 made names: two words, PascalCase, at most 15 letters, none of them bad", wrong, null);
check("…and hardly two alike", seen.size > 18000, true);
{
  let long = null;
  const short = new Set();
  for (let i = 0; i < 5000; i++) { const n = F.makeName(Math.random, 12); short.add(n); if (n.length > 12 || n === "Player") long = n; }
  check("a shorter limit is kept to, and never falls back on \"Player\"", [long, short.size > 4500], [null, true]);
}
check("a name over 15 characters is cut", F.cleanName("ArthasMenethilTheSecond"), "ArthasMenethilT");
check("…never through an emoji, nor ending in a space", [F.cleanName("ArthasMenethil\u{1F600}"), F.cleanName("Arthas of Lord aeron")], ["ArthasMenethil", "Arthas of Lord"]);
check("a bad one becomes the same whether or not the relay cut it first", F.cleanName("fuckfacefuckfacefuck"), F.cleanName("fuckfacefuckfacefuck".slice(0, 15)));
check("a seeded name spreads", new Set(Array.from({ length: 200 }, (_, i) => F.cleanName("fuck" + i))).size > 195, true);
console.log("        e.g. " + [...seen].slice(0, 24).join(", "));

console.log("what comes in from the relay");
const room = { id: "1", name: "Local Game (fuckface)", hostName: "fuckface", mapName: "Echo Isles", mapPath: "m", players: 1, maxPlayers: 2, observers: false };
const made = F.cleanName("fuckface");
const rooms = F.cleanServerMessage({ t: "rooms", rooms: [room] }).rooms[0];
check("a room's host, and the room named after them", [rooms.hostName, rooms.name, rooms.mapName], [made, `Local Game (${made})`, "Echo Isles"]);
check("a joiner", F.cleanServerMessage({ t: "peer-join", peer: { id: 2, name: "shithead", host: false } }).peer.name, F.cleanName("shithead"));
const deliver = { t: "deliver", from: 1, data: { k: "x", name: "fuck" } };
check("game traffic is not touched", F.cleanServerMessage(deliver) === deliver, true);
const lobby = new LanLobby();
lobby.handle({ t: "joined", room, token: "t", you: { id: 2, name: "Grubby", host: false }, peers: [{ id: 1, name: "fuckface", host: true }, { id: 2, name: "Grubby", host: false }] });
check("the lobby's own roster", lobby.snapshot.peers.map((p) => p.name), [made, "Grubby"]);

console.log("a line as it is said");
const line = { from: 0, text: "oh shit", target: { scope: "all" } };
check("censored for the players", saidLine(line).text, "oh @#%!");
check("…and the line the script and the replay hear is untouched", line.text, "oh shit");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall ok");
