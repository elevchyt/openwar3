#!/usr/bin/env node
// Build the Android app (docs/android.md), and with --publish put it on the GitHub release.
//
//   node tools/release-android.mjs            build release/OpenWar3-<version>-android.apk
//   node tools/release-android.mjs --debug    …a debug build, signed with the SDK's debug key
//   node tools/release-android.mjs --publish  …and upload it to the vX.Y.Z release
//
// The version is package.json's (android/app/build.gradle reads it too), and the file name is
// the one the app's updater looks for on the latest release (Updater.java): a release without
// `OpenWar3-<version>-android.apk` is invisible to Android players, exactly as a release without
// `latest.yml` is to the desktop updater.
//
// A RELEASE build must be signed with THE key (android/keystore.properties or OW3_KEYSTORE_*):
// Android refuses an update signed by any other, so a release signed with a key that is then
// lost is the last one those players can ever update to. This script refuses to build one
// unsigned rather than hand out an APK nobody can update.

import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const android = join(root, "android");
const args = new Set(process.argv.slice(2));
const debug = args.has("--debug");
const publish = args.has("--publish");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const env = { ...process.env };
env.ANDROID_HOME ??= env.ANDROID_SDK_ROOT ?? join(homedir(), "Android", "Sdk");

function run(cmd, argv, cwd = root) {
  console.log(`> ${cmd} ${argv.join(" ")}`);
  execFileSync(cmd, argv, { cwd, env, stdio: "inherit" });
}

if (!debug && !existsSync(join(android, "keystore.properties")) && !env.OW3_KEYSTORE_FILE) {
  console.error(
    "No signing key: create android/keystore.properties (storeFile, storePassword, keyAlias, keyPassword)\n" +
      "or set OW3_KEYSTORE_FILE / OW3_KEYSTORE_PASSWORD / OW3_KEY_ALIAS / OW3_KEY_PASSWORD. See docs/android.md.",
  );
  process.exit(1);
}
if (publish && debug) {
  console.error("A debug build is never published: the players' installs are signed with the release key.");
  process.exit(1);
}

run("pnpm", ["build"]);
run("pnpm", ["exec", "cap", "sync", "android"]);
run(process.platform === "win32" ? "gradlew.bat" : "./gradlew", [debug ? "assembleDebug" : "assembleRelease"], android);

const built = join(android, "app", "build", "outputs", "apk", debug ? "debug" : "release", debug ? "app-debug.apk" : "app-release.apk");
const out = join(root, "release", `OpenWar3-${version}-android${debug ? "-debug" : ""}.apk`);
mkdirSync(dirname(out), { recursive: true });
copyFileSync(built, out);
console.log(`Built ${out}`);

if (publish) {
  // Onto the SAME vX.Y.Z release the desktop builds went to (a draft until it is published;
  // the app's updater reads only the published latest).
  run("gh", ["release", "upload", `v${version}`, out, "--clobber"]);
}
