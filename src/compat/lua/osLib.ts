import { lua, lauxlib, to_luastring, to_jsstring, type LuaState } from "fengari";

// The `os` library a Lua map gets (src/compat/lua/host.ts): Reforged's four, answered
// DETERMINISTICALLY.
//
// Reforged's Lua keeps `os.clock`, `os.date`, `os.difftime` and `os.time` and drops the rest of
// the library (Hive "Game & Editor — Facts Megathread", fact 2, measured on Reforged 3.0.x). On
// the real client the first and the last read the machine's clocks, which is a desync waiting to
// happen in a lockstep game; here the match is lockstep AND replayed AND, for a JASS map, saved,
// so the answers come off the GAME's clock instead:
//
//   * `os.clock()` is the game time in seconds (`Runtime.gameTime`) — what a map uses it for is
//     to measure how long something took, and game time is the time that passed in the match.
//   * `os.time()` is a wall clock that STARTS at a fixed date and runs on game time. The start
//     is drawn from the match's seed, so `math.randomseed(os.time())` — the standard Lua idiom —
//     still rolls differently from match to match (and the same on every client and in the
//     replay); with a constant start every match would have rolled alike.
//   * `os.date` reads that clock in UTC, always, with the C locale's names: no time zone and no
//     locale reaches a map, so two clients never print two different dates. fengari's own reads
//     the local zone and its formatter ignores the "!" for UTC, so it is not reused.
//   * `os.difftime` is plain subtraction, and `os.time{…}` of a date table is arithmetic on the
//     table — both deterministic by nature, done in UTC too.

/** The wall clock's earliest start: Reforged's release, 28 January 2020, 00:00 UTC. Ours. */
const MATCH_EPOCH_BASE = 1_580_169_600;
/** How far past it a match's seed may put the start: one year of seconds. Ours. */
const MATCH_EPOCH_SPREAD = 365 * 86_400;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The wall-clock second the match started on, from its seed. */
export function matchEpoch(seed: number | undefined): number {
  return MATCH_EPOCH_BASE + ((seed ?? 0) >>> 0) % MATCH_EPOCH_SPREAD;
}

/** Install `os` on `L`: the four functions, over `gameTime` and a clock starting at `epoch`. */
export function installOs(L: LuaState, gameTime: () => number, epoch: number): void {
  const now = (): number => epoch + Math.floor(gameTime());
  /** Lua 5.3's `l_checktime`: an integer argument. */
  const checkTime = (S: LuaState, i: number): number => lauxlib.luaL_checkinteger(S, i);
  const fns: Record<string, (S: LuaState) => number> = {
    clock(S) {
      lua.lua_pushnumber(S, gameTime());
      return 1;
    },
    difftime(S) {
      lua.lua_pushnumber(S, checkTime(S, 1) - checkTime(S, 2));
      return 1;
    },
    time(S) {
      let t: number;
      if (lua.lua_isnoneornil(S, 1)) t = now();
      else {
        lauxlib.luaL_checktype(S, 1, lua.LUA_TTABLE);
        lua.lua_settop(S, 1);
        // Lua 5.3's `os_time`: year, month and day are required, the hour defaults to NOON;
        // out-of-range fields are normalised and the table is rewritten with the result.
        const ms = Date.UTC(
          dateField(S, "year", -1),
          dateField(S, "month", -1) - 1,
          dateField(S, "day", -1),
          dateField(S, "hour", 12),
          dateField(S, "min", 0),
          dateField(S, "sec", 0),
        );
        t = Math.floor(ms / 1000);
        if (!Number.isFinite(t) || t < -2147483648 || t > 2147483647) {
          return lauxlib.luaL_error(S, to_luastring("time result cannot be represented in this installation"));
        }
        setDateFields(S, new Date(t * 1000));
      }
      lua.lua_pushinteger(S, t);
      return 1;
    },
    date(S) {
      let fmt = lua.lua_isnoneornil(S, 1) ? "%c" : to_jsstring(lauxlib.luaL_checkstring(S, 1));
      const t = lua.lua_isnoneornil(S, 2) ? now() : checkTime(S, 2);
      const d = new Date(t * 1000);
      if (fmt.startsWith("!")) fmt = fmt.slice(1); // UTC — which every answer here is anyway
      if (fmt.startsWith("*t")) {
        lua.lua_createtable(S, 0, 9);
        setDateFields(S, d);
        return 1;
      }
      const out = strftime(fmt, d);
      if (typeof out !== "string") {
        return lauxlib.luaL_argerror(S, 1, to_luastring(`invalid conversion specifier '%${out.bad}'`));
      }
      lua.lua_pushstring(S, to_luastring(out));
      return 1;
    },
  };
  lua.lua_createtable(L, 0, 4);
  for (const name of Object.keys(fns).sort()) {
    lua.lua_pushjsfunction(L, fns[name]);
    lua.lua_setfield(L, -2, to_luastring(name));
  }
  lua.lua_setglobal(L, to_luastring("os"));
}

/** Lua 5.3's `getfield` for a date table: an integer, or `d` when absent (`d < 0`: required). */
function dateField(S: LuaState, key: string, d: number): number {
  const ty = lua.lua_getfield(S, -1, to_luastring(key));
  const n = lua.lua_tointegerx(S, -1);
  lua.lua_pop(S, 1);
  if (n !== false) return n;
  if (ty !== lua.LUA_TNIL) return lauxlib.luaL_error(S, to_luastring(`field '${key}' is not an integer`));
  if (d < 0) return lauxlib.luaL_error(S, to_luastring(`field '${key}' missing in date table`));
  return d;
}

/** The nine fields of `os.date("*t")` into the table on top of `S`, in UTC. */
function setDateFields(S: LuaState, d: Date): void {
  const set = (k: string, v: number): void => {
    lua.lua_pushinteger(S, v);
    lua.lua_setfield(S, -2, to_luastring(k));
  };
  set("sec", d.getUTCSeconds());
  set("min", d.getUTCMinutes());
  set("hour", d.getUTCHours());
  set("day", d.getUTCDate());
  set("month", d.getUTCMonth() + 1);
  set("year", d.getUTCFullYear());
  set("wday", d.getUTCDay() + 1);
  set("yday", yearDay(d));
  lua.lua_pushboolean(S, false);
  lua.lua_setfield(S, -2, to_luastring("isdst"));
}

/** Day of the year, 1-based. */
function yearDay(d: Date): number {
  return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
}

const pad = (n: number, w = 2, c = "0"): string => String(n).padStart(w, c);

/** The week of the year with weeks starting on `first` (0 Sunday, 1 Monday): `%U` / `%W`. */
function weekOfYear(d: Date, first: number): number {
  const yday = yearDay(d) - 1;
  const wday = (d.getUTCDay() - first + 7) % 7;
  return Math.floor((yday + 7 - wday) / 7);
}

/** ISO 8601 week-based year and week (`%G`, `%V`). */
function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7)); // the Thursday of this week
  const year = t.getUTCFullYear();
  return { year, week: Math.floor((t.getTime() - Date.UTC(year, 0, 1)) / (7 * 86_400_000)) + 1 };
}

/**
 * C's `strftime` in the "C" locale, for a UTC date — the conversions C99 defines, which are the
 * ones Lua 5.3 accepts (`LUA_STRFTIMEOPTIONS`), the `E`/`O` alternative-representation
 * modifiers included (the C locale has no alternative, so they read as the plain conversion).
 * Answers `{ bad }` for a conversion Lua would refuse, so the caller raises Lua's own error.
 */
function strftime(fmt: string, d: Date): string | { bad: string } {
  const Y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const H = d.getUTCHours(), M = d.getUTCMinutes(), S = d.getUTCSeconds(), w = d.getUTCDay();
  const conv = (c: string): string | null => {
    switch (c) {
      case "a": return DAYS[w].slice(0, 3);
      case "A": return DAYS[w];
      case "b": case "h": return MONTHS[m].slice(0, 3);
      case "B": return MONTHS[m];
      case "c": return `${DAYS[w].slice(0, 3)} ${MONTHS[m].slice(0, 3)} ${pad(day, 2, " ")} ${pad(H)}:${pad(M)}:${pad(S)} ${Y}`;
      case "C": return pad(Math.floor(Y / 100));
      case "d": return pad(day);
      case "D": case "x": return `${pad(m + 1)}/${pad(day)}/${pad(Y % 100)}`;
      case "e": return pad(day, 2, " ");
      case "F": return `${Y}-${pad(m + 1)}-${pad(day)}`;
      case "g": return pad(isoWeek(d).year % 100);
      case "G": return String(isoWeek(d).year);
      case "H": return pad(H);
      case "I": return pad(H % 12 || 12);
      case "j": return pad(yearDay(d), 3);
      case "m": return pad(m + 1);
      case "M": return pad(M);
      case "n": return "\n";
      case "p": return H < 12 ? "AM" : "PM";
      case "r": return `${pad(H % 12 || 12)}:${pad(M)}:${pad(S)} ${H < 12 ? "AM" : "PM"}`;
      case "R": return `${pad(H)}:${pad(M)}`;
      case "S": return pad(S);
      case "t": return "\t";
      case "T": case "X": return `${pad(H)}:${pad(M)}:${pad(S)}`;
      case "u": return String(w || 7);
      case "U": return pad(weekOfYear(d, 0));
      case "V": return pad(isoWeek(d).week);
      case "w": return String(w);
      case "W": return pad(weekOfYear(d, 1));
      case "y": return pad(Y % 100);
      case "Y": return String(Y);
      case "z": return "+0000";
      case "Z": return "UTC";
      case "%": return "%";
      default: return null;
    }
  };
  let out = "";
  for (let i = 0; i < fmt.length; i++) {
    const ch = fmt[i];
    if (ch !== "%") { out += ch; continue; }
    let c = fmt[++i] ?? "";
    // C99's alternative representations: `%E` before c C x X y Y, `%O` before d e H I m M S u U
    // V w W y. Lua refuses any other pairing, and so do we.
    if (c === "E" || c === "O") {
      const next = fmt[++i] ?? "";
      const ok = c === "E" ? "cCxXyY".includes(next) : "deHImMSuUVwWy".includes(next);
      if (!next || !ok) return { bad: c + next };
      c = next;
    }
    const s = c ? conv(c) : null;
    if (s === null) return { bad: c };
    out += s;
  }
  return out;
}
