# OpenWar3 on macOS

## Install and update

Download `OpenWar3-<version>-universal.dmg` from [Releases](https://github.com/elevchyt/openwar3/releases).
One image covers Apple Silicon and Intel. Open the image, drag OpenWar3 to Applications,
eject the image and launch the app. Choose your own Warcraft III folder when prompted.
To update, quit OpenWar3 and replace the app with the copy from the new DMG.

The app has an **ad hoc signature**. Apple has not verified the developer or notarized the
app, so macOS may block a downloaded copy. See [Apple's guide to opening apps safely](https://support.apple.com/en-us/102445)
before deciding whether to open it. You can also build from source.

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

The Mac build skips automatic update checks. Enabling them would require a consistent
signing identity and a ZIP alongside the DMG, plus the matching update metadata.
See [electron-builder's auto-update requirements](https://www.electron.build/docs/features/auto-update/).
