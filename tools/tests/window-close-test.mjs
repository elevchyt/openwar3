// Closing the game's window (electron/windowClose.mjs), against a stand-in for Electron's window
// and a page that answers as the real one does (src/main.ts `onShellClosing`).
import { EventEmitter } from "node:events";
import { holdClose } from "../../electron/windowClose.mjs";

let failed = 0;
const ok = (name, cond, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}${detail ? `   ${detail}` : ""}`);
  if (!cond) failed++;
};
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A window whose page is `inMatch` or not. `page.hung` never answers; `page.quitting` is the app's. */
function open(page) {
  const ipc = new EventEmitter();
  const seen = { asked: 0, goodbyes: 0, boxes: 0 };
  const win = Object.assign(new EventEmitter(), {
    gone: false,
    isDestroyed() { return this.gone; },
    close() {
      let held = false;
      this.emit("close", { preventDefault: () => { held = true; } });
      if (held) return;
      this.gone = true;
      this.emit("closed");
    },
    webContents: {
      send(channel, ask) {
        if (channel !== "ow3:closing") return;
        seen.asked++;
        if (page.hung) return;
        setTimeout(() => {
          const hold = ask && page.inMatch;
          if (hold) seen.boxes++;
          else seen.goodbyes++;
          ipc.emit(hold ? "ow3:close-held" : "ow3:close-ready", { sender: win.webContents });
        }, 5);
      },
    },
  });
  holdClose(win, { ipc, graceMs: 60, sure: () => page.quitting === true });
  const exit = () => ipc.emit("ow3:exit", { sender: win.webContents });
  return { win, ipc, seen, exit };
}

console.log("outside a match the window just closes");
let t = open({ inMatch: false });
t.win.close();
ok("the page says goodbye first", !t.win.gone);
await tick(20);
ok("…and it goes", t.win.gone && t.seen.goodbyes === 1);
ok("…leaving no listener behind", t.ipc.eventNames().length === 0, t.ipc.eventNames().join(" "));

console.log("in a match Alt+F4 is a question");
t = open({ inMatch: true });
t.win.close();
t.win.close();
t.win.close(); // the key held down: a stream of closes
await tick(20);
ok("the window stays and the page is asked once", !t.win.gone && t.seen.asked === 1 && t.seen.boxes === 1);
await tick(80);
ok("…past the patience a hung page gets", !t.win.gone);
t.win.close();
await tick(20);
ok("asked again later, it stays again", !t.win.gone);
t.exit();
ok("Exit Program: the goodbye goes out", !t.win.gone);
await tick(20);
ok("…and the window closes", t.win.gone && t.seen.goodbyes === 1);

console.log("what is not a question");
const page = { inMatch: true, quitting: true };
t = open(page);
t.win.close();
await tick(20);
ok("the app quitting closes a match", t.win.gone && t.seen.boxes === 0 && t.seen.goodbyes === 1);
page.quitting = false;
t = open(page);
t.win.close();
page.quitting = true;
t.win.close(); // the quit overtakes a question still being answered
await tick(30);
ok("…and one already being asked about", t.win.gone);
t = open({ inMatch: true, hung: true });
t.win.close();
await tick(100);
ok("a page that never answers cannot keep the window", t.win.gone);

process.exit(failed ? 1 : 0);
