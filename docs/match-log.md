# The match log — every match writes down what happened

The developer's: *"can we have each match produce a log file (even matches on the release client)
that records everything that happened in the match … so that we can actually test tons of matches
and record their progress … to see if things went as planned (this is especially good for testing
out Computer+ AI)."*

So every match, in a release build and under `pnpm dev` alike, writes a plain-text record of
itself into a `.logs/` folder:

| | where the file goes |
|---|---|
| the desktop app (release) | `.logs/` in OpenWar3's own data folder, beside its `settings.json` (`~/.config/openwar3/.logs/` on Linux, `%APPDATA%\openwar3\.logs\` on Windows; the browser engine's files are in `Chromium/` under it, electron/dataDir.mjs) |
| `pnpm dev` | the repo's own `.logs/` (gitignored), beside the opt-in perf recorder's sessions ([perf-logging.md](perf-logging.md)) |
| a plain web build | nowhere — a page has no disk |

File name: `<local date>_<time>_<map>.log`, e.g. `2026-10-25_14-03-22_Echo-Isles.log`.

## The pieces

| | |
|---|---|
| [`src/game/matchLog.ts`](../src/game/matchLog.ts) | the recorder: what it looks at, and the line format |
| [`electron/logStore.mjs`](../electron/logStore.mjs) | the ONE writer — the size cap, the roll-over, the three-day sweep |
| [`electron/main.mjs`](../electron/main.mjs) / [`preload.cjs`](../electron/preload.cjs) | the release door: `ow3native.matchLog` → `<DATA_DIR>/.logs/` |
| [`tools/vite-plugin-match-log.ts`](../tools/vite-plugin-match-log.ts) | the dev door: `POST /matchlog/*` → the repo's `.logs/` (`apply: "serve"`) |
| `MapViewerScene.tickMatchLog` / `closeMatchLog` | opens it when the start gate lifts, closes it in `stop` with the score screen |
| `ComputerPlusAi.logReport` | each Computer+ seat's build, mode, target and scouting, read-only |

## What a log says

A header (`#` lines): the map, version, the Warcraft III build the player's folder is (`warcraft iii:
1.29.2 (MPQ, .build.info 1.29.2.9232-legacy-tft, played as 1.30.4)` — `installedBuild`, vfs/loader.ts;
a 1.29 install reads its scripts differently, docs/versions.md), edition, patch level, mode, game speed, seed (the one ROLLED when the match named none, as
`seed: 1234567 (random)` — the same number the dev tools' Seed row shows and copies), and every
seat — `P1 Computer+ — orc, team 2, Computer+ (Insane)`. Then one line per event, stamped with
the GAME clock, and `P<n>` wherever it is about a player — so `grep ' P1 '` is that player's
whole match:

```
[02:41] P0 hero Archmage "Antonidas" (level 1)
[03:12] P1 built Barracks
[06:05] P0 Town Hall -> Keep (upgrading)
[06:30] P1 trained 2 Grunt, 1 Peon
[07:40] P1 AI mode massing -> attacking (target P0 Town Hall)
[07:52] P0 lost 3 Footman, 1 Peasant (to P1)
[08:10] P0 lost hero Paladin "Uther" (level 4) — killed by P1 Blademaster
[08:11] P1 killed creeps: 3 Gnoll, 1 Gnoll Poacher
[09:30] P1 researched Berserker Upgrade
[09:30] STATUS P1 gold=310 lumber=140 food=54/70 workers=16 heroes=[Blademaster L5, Shadow Hunter L3]
[09:30] STATUS P1 army=[6 Head Hunter, 4 Grunt, 2 Shaman]
[09:30] STATUS P1 buildings=[…]
[09:30] STATUS P1 AI build=massgrunts>taurens mode=attacking squad=48food target=P0 Keep enemy=seen 14 air 0 ranged 6
[09:30] PERF fps=58 speed=Fast units=212
```

Events: buildings begun / finished / upgraded / lost (with the killer), units trained (summed per
player per second), heroes hired, levelled, killed (with the killer) and revived, research by
rank, unit losses summed per second by who killed them, creep kills, Computer+ build transitions
and every change of AI mode or target, chat lines, cheats, game-speed changes, and each player's
VICTORY/DEFEAT. Every 30 game seconds a STATUS block per player (bank, food, workers, heroes,
army, buildings), one per Computer+ seat, and a PERF line (frame rate, speed, unit count). The
close is the score screen as text — result, unit/hero/resource score, units produced/killed,
largest army, gold, lumber, upkeep lost, tech %, heroes.

## Combat

Every blow that takes life is counted, by the player who DEALT it and by what kind of blow it was.
Each 30-second STATUS block then carries one COMBAT line per player: what it dealt, most damage
first, and what it took.

```
[07:30] COMBAT P0 dealt 1471 in 62 hits: melee 54 hits 1315 dmg (3 kills), missile 8 hits 156 dmg · took 685 in 34 hits
[07:30] COMBAT P1 dealt 1254 in 71 hits: missile 70 hits 1227 dmg (2 kills), Impale 2 hits 102 dmg · took 750 in 78 hits
```

The headless test tool can also write every blow on its own line (its **Combat log** output,
`MatchLogSink.combat`). The runner files those lines apart, in `.combat.log` (docs/headless-tests.md):

```
[07:34.6] HIT P0 Crypt Lord#146 -> P1 Demon Hunter#136 Impale 42.0 hp 354->312
[06:50.8] HIT creep Renegade Wizard#87 -> P0 Skeleton Warrior#174 Purge 200.0 hp 180->0 KILL
```

A HIT line reads as follows:

- **The stamp** is to a tenth of a game second.
- **The two units** are each the owner, the name and the sim's unit id.
- **The kind** is one of these:
  - `melee`, `missile` or `splash`: an attack;
  - `cleave`, `pulverize`, `orb` or `on-hit`: what rides a melee swing;
  - `thorns` or `spiked barricades`: what a struck unit or building hands back;
  - a spell, **by its name**: anything that lands while the spell's handler runs;
  - `effect`: everything else, such as a burn, an aura or damage that lands over time.
- **The amount** is the life that came OFF, after armour, the mana shield and every reduction.

What it does not see: the few effects that spend `hp` directly instead of landing a blow (some
drains and damage-over-time ticks), and a spell whose damage lands LATER than its handler (a
Blizzard wave, an Inferno meteor). Those are counted as `effect` rather than by the spell's name.

It is the match log's second hook, `SimWorld.damageObserver`, called in `landDamageInner` right
after the life comes off. The kind is the sim's `blowKind`, which the attack paths set around
themselves. The hook is read-only and null in any world nobody is recording.

## How it stays light

- **It looks once a game-second, by diffing.** It walks the unit table and compares it with what
  it saw a second earlier — births, a building's `constructionLeft` reaching 0, a type change, a
  hero's level, a research level — instead of hooking the sim's internals. The two hooks are a
  death (`SimWorld.deathObserver`), because only the moment of death knows the killer, and a
  blow (`SimWorld.damageObserver`, "Combat" above), because a blow leaves nothing to diff. It is
  asked once a sim STEP (cheap between seconds), so a frame of many boosted steps still stamps
  every second on time. It never measures a frame; that is the opt-in perf recorder's job.
- **Lines are buffered and flushed every 5 s** (and on `pagehide`), so a crash loses at most
  five seconds — the matches worth reading are often the ones that ended badly.
- **About 1 MB per file.** `logStore` rolls a match that writes more into `<name>.part2.log`,
  `.part3.log`… at a line boundary, each beginning `# continued from …`. A 40-minute four-player
  match is a few hundred kilobytes, so most never roll.
- **Nothing older than three days.** Every file in `.logs/` whose last write is older than that is
  deleted when the app (or dev server) starts and again whenever a match begins — the perf
  recorder's own sessions included.
- **Only the authority records.** Single player and a LAN host; a LAN client's world is a
  fog-limited copy and would record a match it cannot see.

## Testing many matches: the Sim Speed cheat

The dev tools drawer (`/dev` in chat) → Cheats → **Sim Speed**: the game's pace as a
PERCENTAGE of its Game Speed rung, 100 % (off) up to 10 000 % — type a number and press Enter, or
take a preset (300 / 1000 / 3000 / 10000 %). Single player only, like every cheat
(`MapViewerScene.setSpeedBoost`). The sim still takes whole fixed steps, so a boosted match plays
out exactly as it would at 100 % — only sooner — and the catch-up cap grows with it; a boosted
frame never spends more than `BOOST_FRAME_MS` (100 ms) stepping, so the window keeps answering
and the machine, not the number, decides the real ceiling. The log records the change
(`sim speed 3000% (cheat)`) and every PERF line carries the speed in force.

The loop this was built for: `?dev&map=EchoIsles&ai=plus-insane&observe&seed=7` (an observed
Computer+ match), open the drawer, set the pace, let it play out, and read the newest `.log`.
