import type { Race } from "../data/races";

// The game-setup config: what the Custom Game screen (ui/fdfSkirmish.ts) produces and the
// melee initializer consumes (render/mapViewer.ts — it spawns each race's starting units at
// the map's start locations).
//
// This used to also hold a hand-authored DOM lobby. It doesn't any more: the setup screen
// is now built from the game's own UI\FrameDef\Glue\Skirmish.fdf like every other menu
// (issue #61), so all that is left here is the contract between it and the sim.

/** Who is at the wheel of a slot. `open`/`closed` are lobby states (an empty seat a joiner
 *  drops into, and one the host took off the table); `neutral`/`rescuable` are the MAP's, for
 *  the players it declares that no lobby ever seats — see MapInfo.neutralPlayers. */
export type Controller = "user" | "computer" | "open" | "closed" | "neutral" | "rescuable";

export interface SlotConfig {
  id: number;
  controller: Controller;
  race: Race;
  /** The seat chose Random, so the voice plates show a question mark rather than its race
   *  (issue #133). A LAN start rolls `race` on the host and says so here; a skirmish leaves
   *  `race` as "random" itself, which reads the same. */
  random?: boolean;
  team: number;
  /**
   * The colour the seat plays in — a PLAYER_COLORS index (ui/hud.ts), applied through the
   * sim's own `SetPlayerColor` at match start. The LAN lobby and the Custom Game screen both
   * set it (a colour picked off the row's menu, unique across the rows — src/net/lobbySetup.ts
   * `swapColors`); absent reads as the slot's own index, which is WC3's default and what a
   * campaign chapter and the map's own neutral players keep.
   */
  color?: number;
  /** The seat's HANDICAP in per cent, as its row's pulldown has it (`HANDICAPS`): "Units for this
   *  player will have their maximum hit points adjusted by this percentage" (GlobalStrings'
   *  HANDICAP_TIP). Applied as the sim's own `SetPlayerHandicap` before a unit exists
   *  (SimWorld.unitHandicap). Absent reads as 100. */
  handicap?: number;
  startX: number;
  startY: number;
  /** This seat was DEALT that start (world/startPlaces.ts), so it is where it starts whatever the
   *  map's config() goes on to say. Absent = the map's own. */
  placed?: boolean;
  /** The MAP's own name for this slot (w3i player record), when it has one. A campaign map
   *  names every side it fields — "Illidan's Naga", "Wild Mur'guls", "Night Elf Villagers" —
   *  and that name is what the owner line of a hover tooltip reads, exactly as in WC3.
   *  A MELEE map fills the same record and says nothing with it (Echo Isles: "Player 1",
   *  "Player 2" — the World Editor's placeholders), so there the SEATING names the slot
   *  instead; `slotLabel` in ui/playerSlots.ts is that rule. */
  name?: string;
  /** What the MAP types this slot as (w3i player record). Set where a LOBBY seated the slot, so
   *  `slotLabel` can tell a seat the map leaves to players from a side the map fields itself. */
  mapController?: "user" | "computer";
  /**
   * WHO is in the seat — the human's own name, as they typed it on the LAN screen or as the
   * profile saved it. Distinct from `name`, which is what the MAP calls the side: on Rise of
   * the Naga slot 0 is "Watchers" and the person playing it is you.
   *
   * It is here for the LOADING SCREEN, which is the one screen that lists the players by name
   * (issue #78) — `UI\FrameDef\Glue\Loading.fdf`'s `LoadingPlayerSlotName`. Absent on a
   * computer slot and on everything the map owns, which are named by what they are.
   */
  playerName?: string;
  /** In a LAN game, the relay peer sitting in this slot (src/net/protocol.ts). Absent in a
   *  single-player match, and absent on a computer slot in any match. */
  peer?: number;
  /**
   * WHICH computer this is — `MeleeDifficulty()`'s MELEE_NEWBIE / MELEE_NORMAL / MELEE_INSANE
   * (src/ai/ids.ts), as the slot's name menu named it ("Computer (Easy)" / "(Normal)" /
   * "(Insane)").
   *
   * Only a `computer` slot has one, and only in a MELEE match: a campaign chapter's computers
   * are the mission's and take no melee AI at all. Omitted reads as NORMAL, which is what
   * every seat was before the menu offered the other two.
   */
  aiDifficulty?: number;
  /**
   * This computer is a **Computer+** — OpenWar3's own improved melee AI (src/ai/plus/,
   * docs/computer-plus.md) rather than Blizzard's ported one.
   *
   * Set on every computer seat by the Custom Game screen's Advanced Options checkbox, which is
   * one switch for the whole match; it rides per SLOT all the same, because that is the grain
   * the two AIs are seated at (`RtsController.startMeleeAIFor`) and a lobby that mixed them
   * would need no other change. Absent reads as false — the classic AI, which is what every
   * seat was before the checkbox existed.
   */
  aiPlus?: boolean;
  /** The race of a whole-game mod's that the seat plays (mods/races.ts `ModRace.index`), with
   *  `race` the one of the four it stands beside. Absent, or 0 for one still to be rolled. */
  modRace?: number;
}

/** PlayerSlot.fdf's own HandicapPopupMenuMenu items, in its order — and so every handicap a
 *  lobby may hand out (`editSlot` refuses any other off the wire). */
export const HANDICAPS = [100, 90, 80, 70, 60, 50];

/**
 * How a MELEE map's lobby opens a slot: its race and its team.
 *
 * A melee map's w3i records a race per slot, and it is the World Editor's placeholder rather than
 * a choice — 144 of the install's 191 melee maps read human/orc/undead/nightelf down their slots
 * and 29 read human/orc — so the lobby does not take it: every seat opens on **Random**.
 *
 * And the map declares no forces (one nameless force holding everybody, `MapInfo.forces` empty),
 * which left every seat on a team of its own — a free-for-all nobody asked for. A melee game of
 * more than two is a TEAM game, so the seats split into two teams down the slot order: the first
 * half is Team 1 and the rest Team 2 (a 4-player map is 2v2, an 8-player map 4v4, a 12-player map
 * 6v6; an odd count gives the first team the extra seat). Two slots are the two teams already.
 */
export function meleeSeat(index: number, slotCount: number): { race: Race; team: number } {
  return { race: "random", team: index < Math.ceil(slotCount / 2) ? 0 : 1 };
}

/** Fog-of-war start mode chosen in the lobby:
 *   • explored   — whole map begins dimmed grey (terrain memory), live fog still on
 *   • unexplored — normal WC3 fog: unseen ground is pitch black
 *   • revealall  — no fog of war at all; the entire map + every unit stays visible */
export type FogMode = "explored" | "unexplored" | "revealall";

/**
 * The seat an OBSERVER sits in — one past the last slot there is.
 *
 * common.j's `bj_MAX_PLAYER_SLOTS` is 16: slots 0-11 are the players and 12-15 the four fixed
 * neutrals (data/enums.ts). Every one of those owns something a match can hand it, so an
 * observer is given a number OUTSIDE them, and that is the point rather than a spare index —
 * it makes the answer to every "is this player mine / my ally / my enemy" fall out of the
 * checks already written: the alliance matrix is 16 x 16 and grants a number off its edge
 * nothing, and the sim's own `owner >= 0 && owner < MAX_PLAYERS` tests already exclude it.
 * Nobody's unit, nobody's ally, nobody's enemy — which is what a watcher is.
 */
export const OBSERVER_PLAYER = 16;

/**
 * …which on a map of more than twelve players is NOT past the last slot: 16 is the seventeenth
 * player there (data/enums.ts `setWidePlayerTable` — players 0–23, neutrals 24–27), and a watcher
 * numbered 16 would be handed that player's army. So a match that seats anybody past slot 11
 * numbers its watchers from 28, common.j's own `bj_MAX_PLAYER_SLOTS` on that table. Read off the
 * match's slots rather than off the table, because every machine in a LAN game has to number the
 * bench alike before any of them has opened the map.
 */
export function observerBase(slots: ReadonlyArray<{ id: number }>): number {
  return slots.some((s) => s.id >= 12) ? 28 : OBSERVER_PLAYER;
}

/** What the match calls a watcher — `UI\FrameDef\GlobalStrings.fdf`'s own `OBSERVER`
 *  ("Observer"). Here rather than in the FDF overrides layer for the reason the Computer+
 *  labels are in ui/playerSlots.ts: it is asked for mid-match, with no FDF library in scope. */
export const OBSERVER_NAME = "Observer";

export interface MeleeConfig {
  slots: SlotConfig[];
  fog: FogMode; // fog-of-war start mode; default "explored"
  /**
   * What each TEAM's members grant one another, indexed by team — which on a custom map is
   * the map's own force list, flags and all (`MapInfo.forces`). Omitted (every melee game)
   * means the lobby's promise: allies are allied and share vision.
   *
   * It is here and not on the slots because it is a property of the force, and because the
   * one thing it must reach is the alliance seeding, which happens once for the whole match.
   */
  forces?: ReadonlyArray<{ allied: boolean; sharedVision: boolean }>;
  /**
   * What to CALL this match — the quest log's header, and nothing else. A map names itself in
   * its w3i and that is normally the answer, but a campaign chapter does not: Rise of the
   * Naga's own w3i name is the literal string "NightElfX01", and the title WC3 shows is the
   * campaign index's ("Chapter One — Rise of the Naga"). So the campaign start states it.
   */
  mapName?: string;
  /** The match's RNG seed. Everything the sim rolls — damage dice, crits, evasion, item
   *  drops, summon scatter — comes off this one number, so it is part of the match's
   *  identity rather than of any one machine's: a replay needs it to replay, and in a LAN
   *  game the host picks it and every client is told (docs/multiplayer.md). Omitted means
   *  "roll one" — only single-player setup may leave it out. */
  seed?: number;
  /**
   * Which slot THIS MACHINE plays — the one whose units it selects and whose sight lifts its
   * fog. Omitted means "the first `user` slot", which is the whole answer in single player
   * because there is only one.
   *
   * A LAN match is the case that needs it stated: every client is handed the SAME config (it
   * is the match's identity, not one machine's) and every human slot in it says `user`, so
   * "the first user slot" would point all of them at the same player. Each client sets this
   * from the slot holding its own peer id instead. See docs/multiplayer.md.
   */
  localPlayer?: number;
  /**
   * THIS MACHINE is only WATCHING: it holds no seat in the match at all.
   *
   * The Custom Game screen's "Observer Mode" switch (ui/fdfSkirmish.ts) sets it — the local
   * player gets up from their slot, which becomes an ordinary Open one anybody may re-seat as
   * a computer, and the match plays itself out while you watch. So there is no `user` slot in
   * `slots` and `localPlayer` is `OBSERVER_PLAYER`, a seat nothing in the match is played from.
   *
   * What the match does with it is in render/mapViewer.ts: the whole map is revealed to this
   * machine and to nobody else, and every rule that reads "is this mine" answers no, because
   * an observer owns nothing.
   */
  observer?: boolean;
  /**
   * The OBSERVERS BENCH of a LAN game — everyone watching, seated one past the last player
   * slot there is (`OBSERVER_PLAYER`, `OBSERVER_PLAYER + 1`, …) so that every rule already
   * written for the single-player watcher covers them too. Each carries the relay peer the
   * host addresses its snapshots to, and the name its chat lines arrive under.
   *
   * The machine that IS one of them sets `observer` and points `localPlayer` at its own entry;
   * the host seats them all with reveal-all eyes (they see the whole map) and routes their chat
   * to each other only (game/chat.ts). Absent in every match that has no bench.
   */
  observers?: ReadonlyArray<{ id: number; peer: number; name: string }>;
  /** Advanced Options → Lock Teams: alliances are fixed for the match, so the Allies dialog's
   *  boxes are dead. The real client's default, which is why the LAN lobby sends it. */
  lockTeams?: boolean;
  /** Advanced Options → Full Shared Unit Control: team-mates are seeded with
   *  `AllianceType.SharedControl` as well as the five ally grants. */
  sharedControl?: boolean;
  /** The lobby's options as common.j `mapflag` bits (net/advancedOptions.ts `mapFlagsOf`) —
   *  what the map script's `IsMapFlagSet` answers from, Random Hero above all (issue #296). */
  mapFlags?: number;
  /** Advanced Options → All Talk (issue #133): voice chat reaches everybody, not just allies. */
  allTalk?: boolean;
  /** The HOST's Game Speed (src/data/gameSpeed.ts) — present on every networked match, where it
   *  is the same on every machine and F10 cannot change it. Absent is single player, which runs
   *  at the player's own remembered speed. */
  gameSpeed?: import("../data/gameSpeed").GameSpeed;
  /**
   * The CAMPAIGN difficulty the player chose on the campaign screen, as the common.j
   * `gamedifficulty` index (MAP_DIFFICULTY_EASY 0 / NORMAL 1 / HARD 2 / INSANE 3). Omitted
   * outside a campaign, where the reference offers no such choice — a skirmish's difficulty
   * is the AI's, not the game's. Campaign chapters read it through `GetGameDifficulty`.
   */
  difficulty?: number;
  /**
   * The difficulty `GetDefaultDifficulty` answers with — the campaign SCREEN's own dropdown,
   * which is not always the one the match is running at.
   *
   * The two come apart at exactly one place, and it is why this field exists: the defeat
   * dialog's **Reduce Difficulty** restarts the mission a rung lower
   * (`CustomDefeatReduceDifficultyBJ`), and blizzard.j then puts the LIVE difficulty back to
   * this one on the way out of the chapter — "Bump the difficulty back up to the default", in
   * both `CustomVictoryOkBJ` and `CustomDefeatQuitBJ`. Up to, so the default is the player's
   * choice rather than the concession they were given. Defaults to `difficulty` when unset,
   * which is every start that is not a restart.
   */
  defaultDifficulty?: number;
  /**
   * This match is a CAMPAIGN chapter rather than a game off a map list.
   *
   * Set by the campaign start (src/main.ts) and read for the things a mission is not: there is
   * nobody to ally with and nobody to talk to, so WC3 leaves the console's Allies and Chat
   * buttons dead in a campaign (see MapViewerScene.togglePanel). `difficulty` happens to be
   * campaign-only too, but reading THAT as "this is a campaign" is reading a coincidence.
   */
  campaign?: boolean;
  /**
   * This match is a REPLAY being watched (issue #158, game/replay.ts): the config is the one the
   * recorded match was set up with, and every input comes out of this file instead of from a
   * person or a computer. The machine watches as an observer whatever seat the recorder held.
   */
  replay?: import("../game/replay").Replay;
  /** A replay played again to go BACK in time: the step to race to, and what the watcher had
   *  set (MapViewerScene.onReplayRewind). `from` is the step of the KEYFRAME the match is loaded
   *  from (game/replayKeyframes.ts), when it is not laid out from its start. */
  replayResume?: { at: number; from?: number } & import("../game/replay").ReplayView;
}
