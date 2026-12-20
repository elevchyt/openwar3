// bornSight (src/data/units.ts): an EMPTY sight column falls back to 1400 by day and the day
// sight (or 800) by night — our own fallback — but a sight a MAP wrote (w3u `usid`/`usin`) is
// taken as written, 0 included. Warcraft: the Beginning's Alchemy Recipes (`n61O`, `usid=0
// usin=0`) is the player's own unit inside a sealed dungeon; read as an empty column it lit the
// dungeon from the first second.
const { join } = require("node:path");
const REPO = join(__dirname, "..", "..");
require("node:fs").writeFileSync(join(REPO, ".sim-build", "package.json"), '{"type":"commonjs"}');
const { bornSight } = require(join(REPO, ".sim-build", "src", "data", "units.js"));

let failed = 0;
const check = (what, got, want) => {
  const ok = got.day === want.day && got.night === want.night;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}: ${got.day}/${got.night}${ok ? "" : ` (want ${want.day}/${want.night})`}`);
};
check("a stock row's sight as written", bornSight({ sightDay: 1400, sightNight: 800 }), { day: 1400, night: 800 });
check("an empty column falls back", bornSight({ sightDay: 0, sightNight: 0 }), { day: 1400, night: 800 });
check("no night column sees its day sight", bornSight({ sightDay: 1000, sightNight: 0 }), { day: 1000, night: 1000 });
check("a map's 0 is 0", bornSight({ sightDay: 0, sightNight: 0, sightDaySet: true, sightNightSet: true }), { day: 0, night: 0 });
check("a map's day 0 alone still leaves night to the fallback", bornSight({ sightDay: 0, sightNight: 0, sightDaySet: true }), { day: 0, night: 800 });
console.log(failed ? `\n${failed} failed` : "\nall born-sight checks passed");
process.exit(failed ? 1 : 0);
