// Which launches start themselves again on X11 (electron/linuxDisplay.mjs): a Wayland session's,
// once, and nobody else's.
import { X11_ARG, wantsX11 } from "../../electron/linuxDisplay.mjs";

let failed = 0;
const ok = (name, cond) => {
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${name}`);
  if (!cond) failed++;
};

/** A Hyprland/KDE/GNOME launch with XWayland up, and what each case changes about it. */
const socket = (path) => path === "/tmp/.X11-unix/X1";
const ask = (over = {}) =>
  wantsX11({ platform: "linux", argv: ["/opt/openwar3"], env: { WAYLAND_DISPLAY: "wayland-1", DISPLAY: ":1" }, ozone: "wayland", saved: {}, exists: socket, ...over });

console.log("a Wayland session starts again on X11");
ok("Chromium chose Wayland and XWayland is there", ask());
ok("DISPLAY may name a screen", ask({ env: { DISPLAY: ":1.0" } }));
ok("other arguments do not stop it", ask({ argv: ["/opt/openwar3", "--no-sandbox"] }));
ok("a settings file about other things does not either", ask({ saved: { vsync: false, renderer: "webgl" } }));

console.log("and nobody else does");
ok("the second launch, which carries the argument", !ask({ argv: ["/opt/openwar3", X11_ARG], ozone: "x11" }));
ok("…even if Chromium still said Wayland (no loop)", !ask({ argv: ["/opt/openwar3", X11_ARG] }));
ok("an X11 session", !ask({ ozone: "x11" }));
ok("an Electron that names no platform (the i386 AppImage's 18)", !ask({ ozone: "" }));
ok("a player who asked for Wayland on the command line", !ask({ argv: ["/opt/openwar3", "--ozone-platform=wayland"] }));
ok("…or in settings.json", !ask({ saved: { displayBackend: "wayland" } }));
ok("no XWayland", !ask({ env: { WAYLAND_DISPLAY: "wayland-1" } }));
ok("a DISPLAY whose server is gone", !ask({ env: { DISPLAY: ":7" } }));
ok("a DISPLAY on another machine", !ask({ env: { DISPLAY: "host:1" } }));
ok("Windows and macOS", !ask({ platform: "win32" }) && !ask({ platform: "darwin" }));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
