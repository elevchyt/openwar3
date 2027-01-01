# Surrounds and body-blocking

Read this before touching `issueFollow`, `tickFollow`, `bodyBlocks`, `BODY_BLOCK_TIME` or what a Stop
does to a walking unit (all in [`src/sim/world.ts`](../src/sim/world.ts)). The rules are pinned by
[`tools/tests/sim-surround-test.cjs`](../tools/tests/sim-surround-test.cjs). Issue #458.

## Sources

- **The data.** `Units\MiscData.txt` "// follow ranges": `FollowRange=300`, `StructureFollowRange=100`.
  `Units\CommandStrings.txt` [CmdMove]: "Issuing a move order onto a target unit will cause your
  unit to follow the target using move orders."
- **Three surround tutorials** recorded in the live client: Grubby's (times below as G), GoTeRRoR's
  (T) and Inspirable's (I). Transcribed, and the clips measured frame by frame.
- **hiveworkshop 352974** (Dr Super Good; see [REFERENCES.md](REFERENCES.md)): "The engine simply
  makes both units stop and wait for a pathing update."

## How a player does it

1. Get in front, then spam **Move** on the target, not Attack (G 2:49-3:12, T 2:35-3:14,
   I 4:02-5:20). An attacker stops at its weapon's reach and leaves holes.
2. Four bodies in a **+** hold a unit; four in an **X** do not (T 0:38-2:25). Three do it only with a
   tree or a building as the fourth (I 5:46-6:08).
3. Once shut, attack, or press **Hold Position** so nobody chases out of the ring (G 1:38, T 1:23).
4. By hand: walk one past and press **Stop** beside the target (G 1:15-1:36).
5. A runner is cut off by one unit kept in front of it while the rest re-surround (G 5:06-5:16,
   T 5:33-6:52).

## The rules

| Rule | Where the value comes from |
| --- | --- |
| Move on a unit that can walk is a **follow**. | CmdMove's tooltip |
| It stops within 300, hull to hull; 100 of a building. | MiscData.txt |
| Each press walks a unit already in range further in, for `FOLLOW_PUSH` = 0.5 s. That is why one press leaves a loose ring and spamming packs it. | The behaviour is G 2:49-3:12 and T 2:54. The half second is **fitted to the clips**, not a game value |
| A follower of an enemy never picks a fight by itself, so a shut ring stays shut. | Read off the clips |
| A repeated order does not reset the stuck clocks. | Ours: spamming used to jam worse than one press |
| A body in the way holds a unit on a Move for `BODY_BLOCK_TIME` = 1.0 s before it looks for a way round. **Whose body it is makes no difference.** | G 5:10.6: an Abomination stopped by one Ghoul has not gone round a second later. **A floor, not a reading** |
| A fresh click re-plans at once, so a blocker has to keep moving. | Ours |
| Two units closing head-on are pushed straight apart and never slide past each other. | Ours, following 352974 |
| Ordered to follow while passing the target, a unit already as close as it can get stops there. | Ours. It used to walk its old route out, deaf to every further click |
| Stop halts a unit where it is (it used to hop up to 20 units onto the grid). | Ours, from step 4 |

## Ours and theirs

Ownership plays no part in any of the above (the developer's rule, and the test compares the two to the
hundredth of a second). Two things in the neighbourhood do ask whose a unit is, and neither is a block:

- one of your own units with **nothing to do** steps aside when another of yours walks into it
  (`mayMakeWay`); on Hold, following or fighting it stands like anybody else;
- two of your own stuck head-on for a long time let one go first (`tickJam`).

The hold happens ONCE. When it is up, the ordinary answers take over: mend the route, plan a new one, wait.
Restarted on every failed mend it kept a unit in front of a long line for ever.

The + and the X need no rule of their own: they fall out of the 32-unit cells and each body's block of
them ([REFERENCES.md](REFERENCES.md), pathing).

A group told to follow a friend used to be fanned into slots round it. The game has no such thing, and
a player's order no longer asks for it; the custom-map computers still pass offsets of their own.

## The way there

An order at a unit takes the SHORTEST walk to any place it can be carried out from, never the walk to one
chosen place. Two things used to send a hero round the far side of a target 200 units away:

- **Melee** (`assignAttackSlot`) knew only a dozen fixed compass points at one exact distance. They share a
  ring out evenly and are still tried first, but beside a tree or an ally every near one can clip something.
  When none lies about straight ahead, every cell in reach is looked at, and failing that the router is asked.
  "Can I walk straight there" is asked with the whole body (`lineClear`), not its middle.
- **Everything else** (casting, shooting, following, giving, using, dropping or picking up an item, selling)
  walked AT the target, which ends on the free cell nearest its MIDDLE. Use `walkWithin(u, x, y, reach)`,
  never a bare `pathTo`, for anything done from a distance; Repair has `workBox`.

[`tools/tests/sim-approach-straight-test.cjs`](../tools/tests/sim-approach-straight-test.cjs) compares the
walks with the cheapest there are, in random clutter.

## Open

- How long a body really holds a walker, and whether it differs by unit. A trigger map in the real
  client that logs positions would settle both constants.

## A worker on the harvest loop has no body

From its first trip HOME, with wood or with gold, a worker walks through everybody, and goes on doing
so until the player next orders it. The first way out does not count, and ANY order ends it: Stop,
Move, Gather, Return Goods (Hitman's ghosting video, [youtu.be/N8srYJ2lROg](https://youtu.be/N8srYJ2lROg),
on the live client). `startReturn` takes the body off and every manual order puts it back.

What players do with it is appear in the middle of something. Ghouls walk home over a Grunt and Stop:
each is put down on the nearest free ground (`settle`) and the Grunt is surrounded. And two Peons on
one spot, one laden and one empty, both told to Return Goods, are thrown apart: the laden one goes on
to the hall and the empty one to the mine. That needs the order to be good on an EMPTY-handed worker
too, so long as it is on the loop (`issueReturnResources`); an idle one has nothing to return.
`tools/tests/sim-harvest-test.cjs` plays both.
