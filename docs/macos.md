# OpenWar3 on macOS

## Install and update

Download `OpenWar3-<version>-universal.dmg` from [Releases](https://github.com/elevchyt/openwar3/releases).
One image covers Apple Silicon and Intel. Open the image, drag OpenWar3 to Applications,
eject the image and launch the app. If the game is in `/Applications/Warcraft III` or
`~/Applications/Warcraft III` (where Blizzard's installer puts it), or in the folder you dropped
OpenWar3 into, the app finds it by itself (`electron/locate.mjs`); otherwise choose your
Warcraft III folder when prompted.

### The first launch: "Apple could not verify…"

The app has an **ad hoc signature**. Apple has not verified the developer or notarized the
app, so macOS refuses the first launch of a downloaded copy. See
[Apple's guide to opening apps safely](https://support.apple.com/en-us/102445) before deciding
whether to open it. To open it once and for good:

1. Double-click OpenWar3 in Applications. macOS says it cannot verify it; click **Done**.
2. Open **System Settings → Privacy & Security**, scroll to *Security*, and click
   **Open Anyway** beside the line about OpenWar3. Confirm with your password.

Or, from Terminal, take the download's quarantine flag off the app:

```sh
xattr -dr com.apple.quarantine /Applications/OpenWar3.app
```

A copy you built yourself is never quarantined. The first time you use Voice Control or voice
chat, macOS asks for the microphone, and the first time you open the LAN screen it asks for the
local network; both can be changed later under Privacy & Security.

### Updates

At launch the app asks GitHub for the newest release (`electron/macUpdates.mjs`). When it carries
a newer DMG, the game asks the same "A new version of OpenWar3 is available" question as on the
other platforms, and **Yes** opens that DMG in your browser. Quit OpenWar3 and replace the app
with the copy from the new image; you will go through *Open Anyway* again for the new copy.
It cannot replace itself as the Windows and Linux builds do: see [Signing](#signing).

## Build on a Mac

Install the Xcode Command Line Tools, Node 24 and the [pinned pnpm version](../CONTRIBUTING.md#setup).
From the repository root, run

```sh
pnpm install --frozen-lockfile
pnpm dist:mac
pnpm app:test
```

The app and disk image land in `release/`. No game data, Apple credentials or GitHub token
are needed. To smoke-test the package, copy the app from the image, start it and check
that it reaches the folder picker on a fresh profile. With a local install, check that the
folder is remembered after quitting and reopening the app.

## Release from GitHub

[macOS release](../.github/workflows/macos-release.yml) runs when a release is published.
The Mac runner checks out the tag, checks its version against `package.json`, builds the DMG,
runs the desktop tests and mounts the image read-only. It checks both architectures in
the launcher and Electron framework and verifies the app signature. A separate job with
write access attaches only the DMG to the existing release. The website's
[`/download/macos` route](../web/lib/github.ts) already finds that file on the latest release.

Two manual runs are available from the Actions tab or the GitHub CLI.

```sh
# Build the selected ref and keep the DMG as a workflow artifact for seven days.
gh workflow run macos-release.yml --ref main

# Build an existing release tag and upload its DMG, replacing any file with the same name.
gh workflow run macos-release.yml --ref main -f tag=v0.4.52
```

The tagged run uses the code at the tag, including that version's desktop shell.
Check that the workflow succeeded and the DMG appears in `gh release view <tag>`.

## Signing

The DMG is signed ad hoc (`mac.identity` = `-` in package.json) and is not notarized, so no
Apple Developer account or secret is involved. Two consequences are built around:

- **Entitlements.** electron-builder signs with the hardened runtime even under an ad hoc
  identity, and the hardened runtime refuses the microphone to an app that does not hold
  `com.apple.security.device.audio-input`: `getUserMedia` fails without macOS ever asking. Our
  own [`packaging/entitlements.mac.plist`](../packaging/entitlements.mac.plist) is
  electron-builder's default three plus that one, and the release workflow fails a build whose
  app lacks it.
- **No self-update.** Squirrel.Mac (what electron-updater uses on a Mac) accepts a new build
  only if it meets the running one's designated requirement, and an ad hoc signature's
  requirement is its own hash, which no other build can meet. It would also need a ZIP and
  `latest-mac.yml` beside the DMG. So the Mac is told of a release and the player fetches it
  ([Updates](#updates)). With a Developer ID and notarization, electron-builder's
  [auto-update](https://www.electron.build/docs/features/auto-update/) could take over.

## Shell behaviour that is the Mac's own

- **The menu bar.** Windows and Linux have no application menu at all (a lone Alt raised it over
  the game). A Mac gets the app menu, the Edit menu and Minimize, because that is where Cmd+Q,
  Cmd+H and text-field copy and paste live; still no reload, Cmd+W or zoom (`macMenu` in
  `electron/main.mjs`).
- **Closing the window quits.** Not the Mac's document-app convention: a process left running
  with no window kept a host's relay and LAN beacon up, and their room open.
- **The mouse is not kept in the window.** Windows and Linux on X11 hold it there during a match
  ([pause.md](pause.md)); nothing does on a Mac yet.
