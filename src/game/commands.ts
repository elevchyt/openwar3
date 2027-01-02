import type { QueuedOrder, RallyKind } from "../sim/world";

// The player command vocabulary — everything a CLIENT can ask the authority to do
// (docs/multiplayer.md Phase C).
//
// This is the type that goes on the wire. It is deliberately one level ABOVE `QueuedOrder`:
// that type is the sim's queue entry, "an order a unit performs and can queue", and it is a
// wire format for those — but several of the player actions the funnel audit turned up are not
// that shape at all, and forcing them in would produce members that can never be queued and
// never be dispatched:
//
//   * `shopbuyer` nominates who buys from a SHOP. The shop is typically a neutral Goblin
//     Merchant that nobody owns — the whole point of the ability — so it is not an order to a
//     unit you control, and rts.ts checks it before the usual ownership gate for that reason.
//   * `autocast` toggles a flag on an ability. No target, no execution, nothing to queue.
//   * `swapitem` rearranges a unit's own inventory and `learnskill` spends a skill point —
//     both mutate the unit rather than telling it to do something.
//
// Everything here is plain JSON with numeric ids and no object references, exactly as
// `QueuedOrder` already was, so it survives the trip through the relay untouched.
//
// Ownership is NOT encoded here. A command says what was asked for, never who is allowed to
// ask — that judgement belongs to the authority, which is the only party that can be trusted
// to make it (`RtsController.execute`). A client that fakes a `unitId` it does not own gets
// the command dropped there.

export type Command =
  /** Any queueable unit order — move, attack, harvest, build, hold, stop… `group`: the order
   *  went to a selection that holds this unit AND something not channelling, so a channel this
   *  unit is holding outlives it and the order waits in the queue (SimWorld.deferPastChannel). */
  | { c: "order"; unitId: number; order: QueuedOrder; queued: boolean; group?: boolean }
  /** Cast an ability. `targetId` 0 and x/y 0 for a self/instant cast; one or the other is
   *  set for unit- and point-target spells respectively (the ability's own data says which).
   *  `queued` (Shift) appends it to the unit's order queue instead of casting now — WC3 chains
   *  casts like any other order, and an Ancient told to eat four trees eats four trees. */
  | { c: "cast"; unitId: number; code: string; targetId: number; x: number; y: number; queued: boolean; /** an ITEM target, for a spell whose Targets Allowed names `item` (SimWorld.castItemTarget) */ itemId?: number }
  /** Load a worker into a burrow / transport. */
  | { c: "garrison"; unitId: number; buildingId: number }
  /** Send a unit to drink from a Moon Well (or an Obsidian Statue) — the ordinary right-click
   *  on a friendly battery. It walks there and the well pours when it arrives; `SimWorld`
   *  refuses one that would get nothing from it. */
  | { c: "drink"; unitId: number; wellId: number }
  /** Walk over and pick up a ground item. */
  | { c: "getitem"; unitId: number; itemId: number }
  /** Use a carried item. Point-target items carry x/y; instant ones use the holder's own. */
  | { c: "useitem"; unitId: number; slot: number; targetId: number; x: number; y: number; /** an ITEM target — the click on an inventory button while the item is being aimed (SimWorld.useItem) */ itemId?: number; /** Shift: behind the unit's other orders; optional so older replays still read */ queued?: boolean }
  /** Drop a carried item on the ground (the unit walks there first). `queued` (Shift — held at
   *  the inventory right-click or at the ground click) puts the drop behind whatever the unit is
   *  doing, so any number of drops chain; optional so older replays still read. */
  | { c: "dropitem"; unitId: number; slot: number; x: number; y: number; queued?: boolean }
  /** Sell a carried item back to a shop that buys (WC3 pawns by dragging the item onto it). */
  | { c: "sellitem"; unitId: number; slot: number; shopId: number }
  /** Hand a carried item to another unit with an inventory. */
  | { c: "giveitem"; unitId: number; slot: number; targetId: number }
  /** Nominate which of your units buys from `shopId` (0 clears it). Not a unit order — see above. */
  | { c: "shopbuyer"; shopId: number; unitId: number }
  /** Flip an ability's autocast. Not a unit order — see above. `arm` is a COMPUTER's: switch it
   *  ON and leave the unit's other autocasts as they are (SimWorld.armAutocast). */
  | { c: "autocast"; unitId: number; code: string; arm?: boolean }
  /** Set a production building's rally point (a point, or a unit, building, mine or tree to rally
   *  onto). `queued`: one more flag behind those already standing (SimWorld.setRally). */
  | { c: "rally"; unitId: number; x: number; y: number; kind: RallyKind; targetId: number; queued?: boolean }
  /** Rearrange a unit's own inventory. Not an order — nothing is performed, two slots swap. */
  | { c: "swapitem"; unitId: number; from: number; to: number }
  /** Spend a hero skill point. Not an order either — it mutates the hero, not its behaviour. */
  | { c: "learnskill"; unitId: number; abilityId: string }
  /**
   * Send a worker to repair a building. Carries INTENT ONLY — which worker, which building.
   *
   * `QueuedOrder`'s own `repair` member carries the derived rates (`hpPerSec`, `goldPerHp`,
   * `lumberPerHp`), and those must never come off the wire: they are the price and speed of
   * the repair, so a client that sent its own would be setting them. The authority derives
   * them from the building's `UnitDef` in `execute` and builds the `QueuedOrder` itself.
   *
   * The general rule this is an instance of: a command carries what the player ASKED FOR,
   * never what the engine DERIVED from it.
   */
  | { c: "repair"; unitId: number; buildingId: number; queued: boolean }
  /**
   * Send a worker to put up a building. Intent only: which worker, what, where.
   *
   * The PRICE is not on the wire and must never be. The renderer used to deduct gold and
   * lumber from the live stash itself and then post the amounts it had charged into the
   * `buildnew` order, which the sim trusts for the abandon-refund — so a client set both what
   * it paid and what it got back. `execute` looks the cost up in the registry, checks the
   * player can afford it, charges, and only then issues the order.
   */
  | { c: "build"; unitId: number; defId: string; x: number; y: number; queued: boolean }
  /**
   * Train a unit at a production building, or HIRE one from a shop (a Tavern hero, a
   * Mercenary Camp creep). Intent only: which building, which unit.
   *
   * Four derived things that used to be the client's are deliberately absent from the wire:
   * the gold and lumber cost, the build time, and whether this is the player's **free first
   * hero**. The renderer decided all of them — it read the live stash, consulted its own
   * `freeHeroUsed` set, deducted the price itself, and then handed the sim whichever build
   * time it liked — so a client could have hired a Mountain King for nothing, instantly.
   * `execute` looks the cost and the build time up in the registry and keeps the free-hero
   * record itself, one per player, authority-side.
   *
   * The card's gates go with them: hero cap and uniqueness, food, tech requirements, the
   * 7-deep queue, shop stock, and "does this building even train that?" are all re-checked
   * there. A command card is a picture of what is allowed, not the thing that allows it.
   */
  | { c: "train"; buildingId: number; unitId: string }
  /**
   * Bring a fallen hero back at an altar (or wake it at a Tavern). Intent only: which
   * building, which HERO.
   *
   * `heroId` is the sim id the hero died under — its identity, not its type. That matters
   * beyond bookkeeping: a player may have two dead heroes of the same type on a custom map,
   * and naming the type would revive whichever one the authority happened to find first,
   * with the other one's level and items. Nothing else is on the wire — the price and the
   * time are both derived from the hero's LEVEL, which is the authority's record and not the
   * caller's to state (a client that sent its own would revive a level 10 for a level 1's
   * 170 gold).
   */
  | { c: "revive"; buildingId: number; heroId: number }
  /**
   * Research an upgrade at a building. Intent only: which building, which upgrade.
   *
   * The LEVEL is not on the wire either, and that is the subtle one — an upgrade's price
   * rises with its level (Steel Forged Swords costs more than Iron), so a client that named
   * its own level would be buying level 3 at level 1's price. The authority works the next
   * level out from what the player has already researched plus what is already queued here.
   * The cost and the research time come from `UpgradeRegistry`, never from the caller.
   */
  | { c: "research"; buildingId: number; upgradeId: string }
  /**
   * Transform a building into its next tier (Town Hall → Keep, Scout Tower → Guard Tower).
   * Intent only: which building, what it becomes.
   *
   * A tier upgrade costs the DIFFERENCE between the two buildings, and that subtraction is
   * exactly the kind of arithmetic a client must not be trusted with — the renderer used to
   * do it, deduct the result itself, and hand the sim its own build time. `execute` computes
   * the difference from both registry entries and derives the time from the target.
   */
  | { c: "upgradebuilding"; buildingId: number; toTypeId: string }
  /**
   * Cancel a building that is still under construction. Intent only: which building.
   *
   * It used to carry the building's **typeId**, taken from the client's own selection, and
   * the renderer paid the refund out of it — so a client could cancel a Farm while naming a
   * Castle and collect 75% of a Castle. The authority reads the typeId off the sim unit it
   * is actually destroying, `ConstructionRefundRate` out of MiscGame.txt, and the share of
   * its life it has lost to damage off the sim (`SimWorld.constructionDamageFrac`).
   */
  | { c: "cancelbuild"; buildingId: number }
  /**
   * Cancel a job in a building's production queue. Intent only: which building, which slot
   * (`index` 0 is the job in progress; **-1** means "the last one queued", which is what the
   * card's Cancel button does).
   *
   * The REFUND RATE is not on the wire and never was safe to be: each kind has its own rate
   * in MiscGame.txt (training and research come back in full, a structure upgrade only 75%),
   * and the renderer both picked the rate and paid itself. It also decided, from a client-side
   * set, whether the cancelled hero was the free one — which is the difference between
   * refunding nothing and minting 425 gold. `execute` reads the job the sim actually removed
   * and refunds off that.
   */
  | { c: "canceltrain"; buildingId: number; index: number }
  /**
   * Battle Stations (`Abtl`) — pull nearby idle peons into this burrow and its neighbours.
   *
   * Nothing to derive here; the whole bug was that there was no gate at all. The sim picks
   * the peons off the BURROW's owner, so an ungated command let a client battle-station an
   * enemy's burrow and march that enemy's workers off their gold into it. Ownership is the
   * entire fix.
   */
  | { c: "battlestations"; buildingId: number }
  /**
   * Stand Down — eject every peon from a burrow, back to work. Ownership only, same as
   * `battlestations`: an ungated version emptied an enemy's burrow of its defenders.
   */
  | { c: "standdown"; buildingId: number }
  /** A TRANSPORT told to load a unit — its `Aloa`/`Slo3` button, or a right-click on a
   *  friendly ground unit with the Zeppelin selected. The opposite way round from `garrison`
   *  (which the passenger gives) and the two meet in the middle: the transport sets off for
   *  the passenger and the passenger for the transport (SimWorld.issueLoad). */
  | { c: "load"; transportId: number; unitId: number }
  /** Put ONE passenger off where the hold stands — the click on its slot in the cargo panel.
   *  Refused, and nothing happens, when there is nowhere to stand (a Zeppelin over water). */
  | { c: "unloadone"; buildingId: number; unitId: number }
  /** Unload All AT A POINT — the transport's `Adro`/`Sdro` button, which is a point order:
   *  it goes there and puts its cargo off one body at a time (SimWorld.issueUnloadAt). */
  | { c: "unloadat"; unitId: number; x: number; y: number }
  /**
   * Buy an ITEM from a shop. Intent only: which shop, which ware.
   *
   * The last purchase left outside the funnel — the card called `world.purchaseItem`
   * straight into the sim, which single-player never noticed and a frozen client turned
   * into theater: the item landed in a local record the next snapshot re-wrote, the local
   * stash and shelf were charged and reverted, and the host never heard a purchase had
   * been attempted at all. The RECEIVING unit is not on the wire either: the authority
   * nominates the patron with the same `shopBuyer` rule the card's overhead arrow uses, so
   * the arrow and the delivery agree — and a client cannot name somebody else's hero as
   * the recipient. `purchaseItem` itself re-judges everything (stock, tech, range, patron,
   * cost) and charges, exactly as it always did.
   */
  | { c: "buyitem"; shopId: number; itemId: string }
  /**
   * Press a NEUTRAL building's ability aimed at a point — the Goblin Laboratory's Reveal
   * (`Andt`), bought by anybody with a unit at its door. Not a `cast`: the building is not the
   * issuer's, so `cast`'s ownership gate refuses it, and what it does is done for the ISSUER'S
   * side and charged to the issuer (SimWorld.neutralCast, which re-judges the door, the price
   * and the cooldown).
   */
  | { c: "neutralcast"; shopId: number; abilityId: string; x: number; y: number }
  /**
   * The player SELECTED something. Changes nothing anywhere — a selection is the client's own
   * (RtsController.selected) — and exists to be COUNTED: it is an action for APM (game/apm.ts)
   * as much as an order is, and the authority is where every seat's actions are counted, the
   * host's observer HUD and a replay included. Which units it named is nobody's business here.
   */
  | { c: "select" };
