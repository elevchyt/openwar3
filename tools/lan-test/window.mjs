// One of the two `pnpm app:lan` windows (start.mjs): the real shell, made small and put beside the
// other, in a data folder of its own, with its traffic held back and its memory watched.
import { app, ipcMain, screen, session } from "electron";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { player, ping, memory, data } = JSON.parse(process.env.OW3_LAN_TEST);

mkdirSync(data, { recursive: true });
app.setPath("userData", data); // before the shell reads it: its lock is what closes a second copy

// LAN ONLY: the public OpenWar3 servers do not resolve in these windows, so a test game can never be
// listed to real players, and Create Game has nowhere to put one but this machine.
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.up.railway.app ~NOTFOUND");
// Only one of two windows is ever in front, and the other must play on at full speed.
for (const s of ["disable-renderer-backgrounding", "disable-background-timer-throttling", "disable-backgrounding-occluded-windows"]) app.commandLine.appendSwitch(s);

// The page's goodbye is held back like everything else it sends, so the window waits for it to leave.
const emit = ipcMain.emit.bind(ipcMain);
ipcMain.emit = (channel, ...rest) => {
  if (channel !== "ow3:close-ready") return emit(channel, ...rest);
  setTimeout(() => emit(channel, ...rest), ping / 2 + 100);
  return true;
};

process.env.OW3_LAN_PAGE = JSON.stringify({
  oneWay: ping / 2,
  name: player === 1 ? "PlayerOne" : "PlayerTwo",
  options: { healthBarStyle: "team", hotkeys: "grid" }, // data/options.ts; set again on every launch
});
void app.whenReady().then(() => {
  session.defaultSession.registerPreloadScript({ type: "frame", filePath: join(here, "page.cjs") });
  // A runaway window is closed before it takes the machine with it.
  setInterval(() => {
    const used = app.getAppMetrics().reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024 / 1024;
    if (used < memory) return;
    console.error(`closed: it was using ${used.toFixed(1)} GB (the limit is ${memory})`);
    app.exit(1);
  }, 1000);
});

app.on("browser-window-created", (_event, win) => {
  const title = `OpenWar3, player ${player} (${ping} ms ping)`;
  const place = () => {
    if (win.isDestroyed()) return;
    const area = screen.getPrimaryDisplay().workArea;
    // Half the screen each, and never too small to click: a hidden run's screen is a pixel wide.
    const width = Math.max(640, Math.floor(area.width / 2) - 8);
    const height = Math.max(416, Math.min(area.height - 60, Math.round(width * 0.65)));
    win.setTitle(title);
    win.setBounds({ x: area.x + 2 + (player - 1) * (width + 12), y: area.y + Math.max(30, Math.round((area.height - height) / 3)), width, height });
  };
  // The shell opens full screen, and a window manager only lets go of that once the window is up.
  win.once("show", () => setTimeout(() => {
    if (win.isDestroyed()) return;
    win.once("leave-full-screen", () => { place(); setTimeout(place, 300); });
    win.setFullScreen(false);
    setTimeout(place, 1200);
  }, 500));
  win.on("page-title-updated", (event) => { event.preventDefault(); win.setTitle(title); });
  // Only the window in use is heard, or every sound plays twice.
  win.webContents.setAudioMuted(player !== 1);
  win.on("focus", () => win.webContents.setAudioMuted(false));
  win.on("blur", () => win.webContents.setAudioMuted(true));
});

await import("../../electron/main.mjs");
