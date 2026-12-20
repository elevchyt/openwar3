# Replay converter — a Warcraft III replay into an OpenWar3 replay

`.w3g` (+ `.w3ga`) → `.o3r`. One folder for every tool the conversion uses. The library they run
is [`src/w3g/`](../../src/w3g/README.md); the state track is [`docs/w3ga.md`](../../docs/w3ga.md).

| tool | what it does |
|---|---|
| `convert.mjs` | **the converter**: re-enacts a `.w3g` in the game, held to its `.w3ga` when one lies beside it, and writes the `.o3r` |
| `record.cjs` | records a `.w3ga`: the real Reforged client plays the replay, and its Observer API is sampled to the end |
| `observe.cjs` | reads Reforged's Observer API (under Proton, from Linux) — what `record.cjs` samples |
| `coverage.cjs` | over a folder of `.w3g`: how much of what they hold OpenWar3 has a command for (`pnpm w3g:coverage`) |
| `fetch-w3champions.mjs` | downloads a corpus of ladder replays from W3Champions |

## Converting one

```bash
npx tsc -p tools/tsconfig.w3g.json
node tools/replay-converter/convert.mjs ~/replays/match.w3g
```

writes `match.o3r` and `match.convert.json` (how the re-enactment went) beside the replay. The
replay's map must be in the install's `Maps\` under the replay's own file name — a W3Champions map
in `Maps\W3Champions\`. The converter starts a dev server and a headless Chrome of its own and
stops both when it is done. `--speed` (default 40) is the Sim Speed the match is raced at,
`--out` names the file.

When the `.o3r` is written it is PLAYED BACK in the same browser and every state check it carries
(one per ten game seconds) is compared with the match the playback makes; the tool fails if the
playback parts from the recording, and `match.convert.json` says where. `--no-verify` skips it.
For testing the converter itself, `--until <s>` stops at that game second and `--no-steer`
ignores the `.w3ga`.

Two things the tool must never do to the page, both found by that check: call
`holdAtStart(false)` (it steps the world before the match begins and before the recorder does,
so the file starts from a different world — the loading screen is let go by its own key), and
run on a dev server that hot-reloads (an edit to the source mid-conversion reloads the match;
the tool's server has no watcher).

## How exact it is

The `.o3r` is an ordinary OpenWar3 replay: it plays back the same every time, with neither the
`.w3g`, the `.w3ga` nor this tool. How close it is to the ORIGINAL match depends on the `.w3ga`:

- **Without one**, it is a re-enactment: every order the players gave, given to our units at
  its time. What survives is what the players decided (build order, tech, expansions, heroes,
  skills, buys, where the army went); the fights are OpenWar3's, and every difference compounds.
- **With one**, the match is also STEERED: every 0.8 game seconds the steerer compares each
  seat with the original's state and corrects what differs — the bank, each hero's level,
  experience, life, mana, death and belt, the count of each kind of unit, buildings the original
  lost, buildings it had (placed where its player ordered them, out of the `.w3g`), hall upgrades,
  research — and each correction is written into the `.o3r` as an input
  ([`src/game/replayFix.ts`](../../src/game/replayFix.ts)). `match.convert.json` counts them; the
  count is how far OpenWar3's match tried to drift.

What a `.w3ga` cannot give, the steered match cannot have either: single units are counted by
kind (a Footman killed is the most wounded of ours, not the one the original lost), and nothing
between two samples is known (docs/w3ga.md "What it does not hold").

## Recording the `.w3ga`

Needs the real Reforged client, signed in, and an agent with computer use — the whole runbook is
[`docs/w3ga-recording-workflow.md`](../../docs/w3ga-recording-workflow.md):

```bash
node tools/replay-converter/record.cjs prepare ~/replays/match.w3g --docs "<…/Documents/Warcraft III>"
node tools/replay-converter/record.cjs watch   ~/replays/match.w3g --docs "<…/Documents/Warcraft III>"
```
