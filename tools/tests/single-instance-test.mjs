// One game at a time (electron/singleInstance.mjs), against a stand-in for Electron's `app`, and
// the port the new copy then waits for (electron/server.mjs `waitMs`).
import { EventEmitter } from "node:events";
import { takeOver } from "../../electron/singleInstance.mjs";
import { startServer } from "../../electron/server.mjs";

let failed = 0;
const ok = (name, cond, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${detail ? `   ${detail}` : ""}`);
  if (!cond) failed++;
};

/** An `app` whose lock is refused `refusals` times. */
const fakeApp = (refusals) => Object.assign(new EventEmitter(), {
  asked: 0, quits: 0, exits: 0,
  requestSingleInstanceLock() { return ++this.asked > refusals; },
  quit() { this.quits++; },
  exit() { this.exits++; },
});
let clock = 0;
const opts = { now: () => clock, sleep: (ms) => { clock += ms; }, waitMs: 1000, exitAfterMs: 30 };

console.log("a launch closes the copy already open");
const alone = fakeApp(0);
ok("nothing open: it starts at once", takeOver(alone, opts) && alone.asked === 1 && clock === 0);
const second = fakeApp(3);
ok("a copy open: it asks until that copy is gone", takeOver(second, opts) && second.asked === 4);
clock = 0;
const stuck = fakeApp(Infinity);
ok("a copy that never goes: it gives up", !takeOver(stuck, opts) && clock >= 1000 && clock < 2000);

alone.emit("second-instance");
alone.emit("second-instance");
ok("asked to make way, a copy quits once", alone.quits === 1 && alone.exits === 0);
await new Promise((r) => setTimeout(r, 80));
ok("…and is ended if the quit hangs", alone.exits === 1);

console.log("the port the profiles are filed under");
const old = await startServer({ root: "/tmp", port: 18787, host: "127.0.0.1" });
const waiting = startServer({ root: "/tmp", port: old.port, host: "127.0.0.1", waitMs: 5000 });
setTimeout(() => void old.stop(), 500);
const next = await waiting;
ok("a busy port is waited for", next.port === old.port, `${next.port}`);
const other = await startServer({ root: "/tmp", port: old.port, host: "127.0.0.1", waitMs: 300 });
ok("…and one that stays busy is walked past", other.port !== old.port, `${other.port}`);
await next.stop();
await other.stop();

process.exit(failed ? 1 : 0);
