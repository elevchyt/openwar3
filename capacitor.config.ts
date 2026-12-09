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
};

export default config;
