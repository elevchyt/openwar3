# Scene labs

The engine the [Items Lab](../items-lab/README.md), the [Abilities Lab](../abilities-lab/README.md) and the small
[Creep Level Lab](../creep-level-lab/README.md) share: a map that
plays a list of scripted SCENES in arenas side by side and writes down everything that happened, for the original
1.30.4 client and OpenWar3 to play alike.

- `lab.j`: the map's script. It reads each test as a list of timed steps, watches every unit in the arena ten
  times a second and logs what CHANGED (life, mana, buffs, flags, stats, orders, blows, spell events) through
  `Preload` files, the one way a map may write to disk.
- `scenes.mjs`: what scenes are written with (`pen`): put a unit down, give it an ability, order it, wait.
- `labs.mjs`: the labs there are. A new one is a folder with a `tests.mjs` that exports `programme()`, and a row here.
- `make-map.mjs <lab>`: builds the map, through `../lab-map.mjs`, which the [Creep Lab](../creep-lab/README.md) uses too.
- `read-log.mjs <lab>`: tells each test as a story, or with `--vs` only the tests in which two logs part.

```
node tools/scene-lab/make-map.mjs abilities --groups D --match "storm bolt" --arenas 12
node tools/scene-lab/read-log.mjs abilities <client folder> --vs .mapdata
```

Two things to know before reading a comparison. The scenes run on three seats, of which 1 and 2 are COMPUTERS with no
AI script, and the engine casts for those by itself, now and then: a spell nobody ordered is not a bug. And a unit's
own dice (which of two enemies, what a blow does) differ from run to run on the client too.
