import type { CapacitorConfig } from "@capacitor/cli";

// The Android app (docs/android.md): the same `dist/` the desktop app serves, in Android's own
// WebView, with the desktop shell's duties answered by a native plugin
// (android/app/src/main/java/dev/elevchyt/openwar3/OpenWar3Plugin.java) and the page-side
// bridge (src/platform/android.ts).
const config: CapacitorConfig = {
  appId: "dev.elevchyt.openwar3",
  appName: "OpenWar3",
  webDir: "dist",
  android: {
    // The page is served from https://localhost, the WebView's secure origin — what WebGL,
    // OPFS and the install's ranged fetches all want.
    allowMixedContent: false,
    backgroundColor: "#000000",
  },
  server: {
    androidScheme: "https",
  },
  // A profiling build (OW3_PERF_CONSOLE=1, src/dev/perfLog.ts) prints to logcat in release too.
  ...(process.env.OW3_PERF_CONSOLE ? { loggingBehavior: "production" as const } : {}),
  plugins: {
    // A game is the whole screen: no status or navigation bar (MainActivity also keeps them
    // hidden), and the page is laid out under the camera cutout too — index.html's
    // `viewport-fit=cover`, which a WebView from Chromium 140 on honours. Without it the WebView
    // stopped short of the cutout and left a grey strip down that edge in landscape.
    SystemBars: {
      hidden: true,
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
