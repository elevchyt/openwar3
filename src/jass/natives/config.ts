// config() + player-setup natives (Phase 7 — issue #33; see docs/triggers.md).
//
// These are the natives a map's config() calls to declare its players, teams, and
// start locations (verified on PlunderIsle / WarChasers). They record into the
// runtime's MapSetup, which we cross-check against war3map.w3i — the free
// correctness oracle for this milestone (7.1). No engine bridge is needed: config
// is pure declaration, so it runs identically headless or live.

import { MELEE } from "../../data/gameplayConstants";
import { neutralSlot, PlayerSlot, widePlayerTable } from "../../data/enums";
import { MAP_CONTROL, type JassPlayer, type NativeCtx, type Runtime } from "../runtime";
import { asInt, asNum, asStr, jBool, jInt, JNULL, jReal, truthy, type JassValue } from "../values";

/** The player table of a 1.29+ client: 24 players and four neutrals. */
const CLIENT_PLAYER_SLOTS = 28;

type NativeFn = (ctx: NativeCtx, args: JassValue[]) => JassValue;
const def = (rt: Runtime, name: string, fn: NativeFn): void => void rt.natives.set(name, fn);
const player = (ctx: NativeCtx, v: JassValue): JassPlayer | undefined => ctx.rt.data<JassPlayer>(v);
/** common.j `PLAYER_STATE_ALLIED_VICTORY = ConvertPlayerState(8)` — see JassPlayer.alliedVictory. */
const PLAYER_STATE_ALLIED_VICTORY = 8;
/** common.j's other seat states (see JassPlayer.gameResult): GAME_RESULT 0, PLACED 9,
 *  OBSERVER_ON_DEATH 10, OBSERVER 11, UNFOLLOWABLE 12. */
const PLAYER_STATE_GAME_RESULT = 0;
const PLAYER_STATE_PLACED = 9;
const PLAYER_STATE_OBSERVER_ON_DEATH = 10;
const PLAYER_STATE_OBSERVER = 11;
const PLAYER_STATE_UNFOLLOWABLE = 12;
/** common.j `PLAYER_GAME_RESULT_NEUTRAL = ConvertPlayerGameResult(3)`. */
const PLAYER_GAME_RESULT_NEUTRAL = 3;
/** common.j `MAP_OBSERVERS_ON_DEATH = ConvertMapFlag(32)` — a flag's index IS its bit. */
const MAP_OBSERVERS_ON_DEATH = 32;

/** The seat states this runtime keeps itself, or undefined for one the engine's hooks own. */
function seatState(rt: Runtime, p: JassPlayer, state: number): number | undefined {
  switch (state) {
    case PLAYER_STATE_ALLIED_VICTORY: return p.alliedVictory;
    case PLAYER_STATE_GAME_RESULT: return p.gameResult ?? PLAYER_GAME_RESULT_NEUTRAL;
    case PLAYER_STATE_PLACED: return p.placed ?? 0;
    case PLAYER_STATE_OBSERVER_ON_DEATH: return p.observerOnDeath ?? (rt.mapFlags & MAP_OBSERVERS_ON_DEATH ? 1 : 0);
    case PLAYER_STATE_OBSERVER: return p.observer ?? (rt.watchers.has(p.index) ? 1 : 0);
    case PLAYER_STATE_UNFOLLOWABLE: return p.unfollowable ?? 0;
    default: return undefined;
  }
}

/** …and its write. False for a state the engine's hooks own. */
function setSeatState(p: JassPlayer, state: number, value: number): boolean {
  switch (state) {
    case PLAYER_STATE_ALLIED_VICTORY: p.alliedVictory = value ? 1 : 0; return true;
    case PLAYER_STATE_GAME_RESULT: p.gameResult = value; return true;
    case PLAYER_STATE_PLACED: p.placed = value; return true;
    case PLAYER_STATE_OBSERVER_ON_DEATH: p.observerOnDeath = value ? 1 : 0; return true;
    case PLAYER_STATE_OBSERVER: p.observer = value ? 1 : 0; return true;
    case PLAYER_STATE_UNFOLLOWABLE: p.unfollowable = value ? 1 : 0; return true;
    default: return false;
  }
}

export function registerConfigNatives(rt: Runtime): void {
  // --- map identity + counts ---
  def(rt, "SetMapName", (c, a) => ((c.rt.setup.mapName = asStr(a[0])), JNULL));
  def(rt, "SetMapDescription", (c, a) => ((c.rt.setup.mapDescription = asStr(a[0])), JNULL));
  def(rt, "SetPlayers", (c, a) => ((c.rt.setup.numPlayers = asInt(a[0])), JNULL));
  // …and what it set. common.ai's StaggerSleep divides by it (`spread * I2R(GetAiPlayer()) /
  // I2R(GetPlayers())`), so the unimplemented native's 0 slept every AI thread for ever.
  def(rt, "GetPlayers", (c) => jInt(c.rt.setup.numPlayers));
  def(rt, "SetTeams", (c, a) => ((c.rt.setup.numTeams = asInt(a[0])), JNULL));
  def(rt, "GetTeams", (c) => jInt(c.rt.setup.numTeams));
  def(rt, "SetGamePlacement", (c, a) => ((c.rt.setup.placement = c.rt.enumIndex(a[0])), JNULL));

  // --- start locations (whichStartLoc, x, y) → the map's placement grid ---
  def(rt, "DefineStartLocation", (c, a) => {
    c.rt.setup.startLocations.set(asInt(a[0]), { x: asNum(a[1]), y: asNum(a[2]) });
    return JNULL;
  });
  // SetStartLocPrio(whichStartLoc, prioSlotIndex, otherStartLocIndex, priority) — the map's
  // preference ordering between start locations. The w3i says the same, and the lobby deals by that (world/startPlaces.ts); nothing acts on
  // it; it is RECORDED (other * 4 + priority, keyed start:slot) so GetStartLocPrio /
  // GetStartLocPrioSlot read back what the map wrote (natives/gameExtras.ts).
  def(rt, "SetStartLocPrio", (c, a) => {
    c.rt.nativeTable<string, number>("startLocPrio").set(`${asInt(a[0])}:${asInt(a[1])}`, asInt(a[2]) * 4 + Math.max(0, c.rt.enumIndex(a[3])));
    return JNULL;
  });
  def(rt, "SetStartLocPrioCount", () => JNULL);
  // …and their 1.31 twins, which say the same thing about which start an ENEMY should be put
  // at. Declared by our own compat prelude (src/compat/prelude.ts); no-ops for the same reason
  // as the pair above — the lobby seats players, not the map's preference ordering.
  def(rt, "SetEnemyStartLocPrio", () => JNULL);
  def(rt, "SetEnemyStartLocPrioCount", () => JNULL);

  // --- per-player setup (SetPlayer*) ---
  def(rt, "SetPlayerColor", (c, a) => {
    const p = player(c, a[0]);
    if (!p) return JNULL;
    p.color = c.rt.enumIndex(a[1]);
    // …and tell the engine, or the change is invisible: the colour a unit is drawn in is
    // chosen when it SPAWNS. A campaign map that recolours a slot after config() (Rise of
    // the Naga makes Maiev's slot blue) would otherwise keep minting red units.
    c.rt.hooks?.setPlayerColor?.(p.index, p.color);
    return JNULL;
  });
  def(rt, "SetPlayerRacePreference", (c, a) => {
    const p = player(c, a[0]);
    if (p) p.race = c.rt.enumIndex(a[1]);
    return JNULL;
  });
  def(rt, "SetPlayerRaceSelectable", (c, a) => {
    const p = player(c, a[0]);
    if (p) p.raceSelectable = truthy(a[1]);
    return JNULL;
  });
  /**
   * `SetPlayerController(p, mapcontrol)` — and one of the six values is a GAMEPLAY rule, not a
   * lobby setting.
   *
   * common.j: USER 0, COMPUTER 1, RESCUABLE 2, **NEUTRAL 3**, CREEP 4, NONE 5. A slot set to
   * NEUTRAL (or RESCUABLE, which is neutral-until-rescued) is played as a *neutral* player: its
   * units are nobody's enemy and pick nobody's fight, exactly as Neutral Passive's are. That is
   * the whole reason a campaign can park a village next to the army that is about to burn it.
   *
   * Rise of the Naga's config() sets it on three slots — the Fishing Village (2), the Watchers'
   * Trackers (1) and the Prisoners (9) — and every one of them is a side the mission needs to
   * find ALIVE when you get there. Without it, Illidan (a real computer slot standing 573 units
   * from the village's transport ship, well inside his 650 acquisition) simply attacked it in
   * the opening seconds, and the ships the quest is named after started dying before the player
   * had moved. The map's one-way `bj_ALLIANCE_NEUTRAL` lines are the belt to this braces: they
   * stop the Naga RETALIATING, and this stops anyone starting.
   *
   * The harbour sequence still burns those ships when it is time — it ORDERS its Naga onto
   * them, and an ordered attack overrides neutrality exactly as a force-attack on a shop does.
   */
  def(rt, "SetPlayerController", (c, a) => {
    const p = player(c, a[0]);
    if (!p) return JNULL;
    p.controller = c.rt.enumIndex(a[1]);
    c.rt.hooks?.setPlayerNeutral?.(p.index, p.controller === 2 || p.controller === 3);
    return JNULL;
  });
  def(rt, "SetPlayerStartLocation", (c, a) => {
    const p = player(c, a[0]);
    if (p) p.startLocation = asInt(a[1]);
    return JNULL;
  });
  def(rt, "ForcePlayerStartLocation", (c, a) => {
    const p = player(c, a[0]);
    if (p) {
      p.startLocation = asInt(a[1]);
      p.forcedStartLocation = true;
    }
    return JNULL;
  });
  def(rt, "SetPlayerTeam", (c, a) => {
    const p = player(c, a[0]);
    if (p) p.team = asInt(a[1]);
    return JNULL;
  });

  // --- the player-table shape itself (issue #102) ---
  //
  // All six of these were LITERALS in the game's common.j/Blizzard.j:
  //
  //     constant integer bj_MAX_PLAYERS            = 12
  //     constant integer bj_MAX_PLAYER_SLOTS       = 16
  //     constant integer bj_PLAYER_NEUTRAL_VICTIM  = 13
  //     constant integer bj_PLAYER_NEUTRAL_EXTRA   = 14
  //     constant integer PLAYER_NEUTRAL_AGGRESSIVE = 12
  //     constant integer PLAYER_NEUTRAL_PASSIVE    = 15
  //
  // 1.29 raised the cap (1.30.4's common.j declares 24 player colours, PLAYER_COLOR_PEANUT
  // being 23) and turned all six into natives so the same scripts run on either table. That
  // makes them OURS to answer, and the answer is the table this engine actually has:
  // src/data/enums.ts's PlayerSlot — 12 playable slots and four fixed neutral ones.
  //
  // Left unimplemented they each return a typed zero, and none of those zeroes is harmless.
  // PLAYER_NEUTRAL_PASSIVE = 0 hands every gold mine, shop and tavern to the first player; and
  // bj_PLAYER_NEUTRAL_VICTIM = 0 makes `InitBlizzard`'s very first act, ConfigureNeutralVictim,
  // walk the player list un-allying player 0 from their own team-mates.
  // …and on the 24-player table (a map saved by a 1.31+ editor — enums.ts setWidePlayerTable)
  // the answers are the ones THAT client gives: 24 players, 28 slots, neutrals on 24–27.
  def(rt, "GetBJMaxPlayers", () => jInt(widePlayerTable() ? 24 : MELEE.MAX_PLAYERS));
  def(rt, "GetBJMaxPlayerSlots", () => jInt(widePlayerTable() ? 28 : MELEE.MAX_PLAYER_SLOTS));
  def(rt, "GetBJPlayerNeutralVictim", () => jInt(neutralSlot(PlayerSlot.NeutralVictim)));
  def(rt, "GetBJPlayerNeutralExtra", () => jInt(neutralSlot(PlayerSlot.NeutralExtra)));
  def(rt, "GetPlayerNeutralAggressive", () => jInt(neutralSlot(PlayerSlot.NeutralHostile)));
  def(rt, "GetPlayerNeutralPassive", () => jInt(neutralSlot(PlayerSlot.NeutralPassive)));

  // --- player queries (used by blizzard.j slot logic + custom triggers) ---
  // A slot the client's player table does not have is NULL — nil to a Lua map — rather than a
  // fresh player. The table is 28 slots on every 1.29+ client whichever way its neutrals are
  // numbered (a 1.30 map seats players on 16–23 too, see GetBJMaxPlayerSlots above), and a
  // script may count on the null: W3Champions' Legion TD 11.4 finds its players with
  // `while Player(i) do … i = i + 1 end`, which used to run past two million handles.
  def(rt, "Player", (c, a) => {
    const i = asInt(a[0]);
    return i >= 0 && i < CLIENT_PLAYER_SLOTS ? c.rt.playerHandle(i) : JNULL;
  });
  def(rt, "GetPlayerId", (c, a) => jInt(player(c, a[0])?.index ?? 0));
  // Resolves against the current AUDIENCE, not against the host's own seat — see
  // Runtime.audience. Identical today (every client runs its own interpreter, so the audience
  // is null and this is localPlayer); the difference appears when one authority evaluates for
  // N recipients. Blizzard's own contract is that a GetLocalPlayer gate guards presentation
  // only ("no net traffic within this block"), which is what makes that safe to do per viewer.
  def(rt, "GetLocalPlayer", (c) => {
    // Bump the probe BEFORE answering: the interpreter watches this counter around an `if`'s
    // conditions to learn that the branch depends on who is watching (item 7b).
    c.rt.localViewerReads++;
    return c.rt.playerHandle(c.rt.localViewer);
  });
  // GetPlayersByMapControl(MAP_CONTROL_USER) — "for each human player" — is one of the most
  // common shapes in the whole corpus, and it is only as good as this answer.
  def(rt, "GetPlayerController", (c, a) =>
    c.rt.enumHandle("MapControl", player(c, a[0])?.controller ?? MAP_CONTROL.NEUTRAL));
  // Is the slot actually being played? The lobby's answer (Runtime.applyLobby), not the
  // map's — and the gate on blizzard.j's entire melee library (7.3): a slot that isn't
  // PLAYING gets no starting units, no resources, and keeps its start-location creeps.
  def(rt, "GetPlayerSlotState", (c, a) => c.rt.enumHandle("PlayerSlotState", player(c, a[0])?.slotState ?? 0));
  // The race the player actually plays (a lobby "random" already resolved) — what
  // MeleeStartingUnits branches on. ConvertRace: 1 human, 2 orc, 3 undead, 4 night elf.
  def(rt, "GetPlayerRace", (c, a) => c.rt.enumHandle("Race", player(c, a[0])?.raceIndex ?? 0));
  // A whole-game mod's native (mods/races.ts): the race the player at THIS machine picked. The mod
  // sends it to the others itself, with the game cache's Sync natives.
  def(rt, "GetRaceIndex", (c) => {
    const p = c.rt.setup.players.get(c.rt.localViewer);
    return jInt(p?.modRace ?? p?.raceIndex ?? 0);
  });
  // An observer is a player who holds no seat and only watches — our WATCHERS (Runtime.watchers:
  // this machine once it got up to watch, a LAN game's Observers bench). (GetPlayerName lives in
  // natives/text.ts.)
  def(rt, "IsPlayerObserver", (c, a) => {
    const p = player(c, a[0]);
    // …or a player the script made one (PLAYER_STATE_OBSERVER, JassPlayer.observer).
    return jBool(!!p && (p.observer !== undefined ? p.observer === 1 : c.rt.watchers.has(p.index)));
  });
  def(rt, "GetPlayerTeam", (c, a) => jInt(player(c, a[0])?.team ?? 0));
  def(rt, "GetPlayerColor", (c, a) => c.rt.enumHandle("PlayerColor", player(c, a[0])?.color ?? 0));
  def(rt, "GetPlayerStartLocation", (c, a) => jInt(player(c, a[0])?.startLocation ?? -1));
  def(rt, "GetStartLocationX", (c, a) => jReal(c.rt.setup.startLocations.get(asInt(a[0]))?.x ?? 0));
  def(rt, "GetStartLocationY", (c, a) => jReal(c.rt.setup.startLocations.get(asInt(a[0]))?.y ?? 0));

  // The selected game type gates blizzard.j's generic slot init (melee vs custom).
  def(rt, "GetGameTypeSelected", (c) => c.rt.enumHandle("GameType", c.rt.gameType));

  // --- player resources / state (SetPlayerState & the AdjustPlayerState*BJ family
  //     ride on these two). `state` is the raw playerstate index — the sim maps
  //     1 = gold, 2 = lumber, 4/5 = food cap/used (see the bridge in mapViewer). ---
  def(rt, "SetPlayerState", (c, a) => {
    const p = player(c, a[0]);
    if (!p) return JNULL;
    // ALLIED_VICTORY (8) is a fact about the SCRIPT's teams, not a sim resource: kept on the
    // player record (JassPlayer.alliedVictory), which is what the victory check reads back — and
    // so are the other SEAT states (game result, placing, observer, unfollowable; seatState).
    const state = c.rt.enumIndex(a[1]);
    // OBSERVER is both: the record answers the script, and the engine gives the player the
    // whole map (jassHooks state 11 → RtsController.setScriptObserver).
    if (!setSeatState(p, state, asInt(a[2])) || state === PLAYER_STATE_OBSERVER)
      c.rt.hooks?.setPlayerState?.(p.index, state, asInt(a[2]));
    return JNULL;
  });
  def(rt, "GetPlayerState", (c, a) => {
    const p = player(c, a[0]);
    if (!p) return jInt(0);
    const seat = seatState(c.rt, p, c.rt.enumIndex(a[1]));
    if (seat !== undefined) return jInt(seat);
    return jInt(c.rt.hooks?.getPlayerState?.(p.index, c.rt.enumIndex(a[1])) ?? 0);
  });
  // SetPlayerAlliance + GetPlayerAlliance + CripplePlayer live in natives/vision.ts (7.22).
  // They used to be no-ops HERE — and `SetPlayerAllianceStateBJ` was registered as a no-op
  // native too, which was worse than it looks: it is not a native at all but a blizzard.j
  // FUNCTION, and the interpreter resolves natives BEFORE user functions. So the stub
  // shadowed Blizzard's own code and silently swallowed the entire GUI alliance surface
  // ("Player - Make X treat Y as an Ally"), which is nothing but that BJ fanning out into
  // SetPlayerAlliance. Never register a …BJ name as a native unless you mean to replace
  // blizzard.j's version of it.
  // SetPlayerName is implemented in natives/text.ts (it feeds GetPlayerName).
}
