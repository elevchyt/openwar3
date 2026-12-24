// Marks a compiled build folder (`.sim-build`, `.jass-build`, …) as CommonJS.
//
// The repo's package.json says "module" and those folders hold CommonJS, so nothing in them can
// be `require`d until they carry a package.json of their own. EVERY test calls this, so that each
// one also runs by itself, and the runner runs many at once (`--jobs`). Written in place each
// time, the file was empty for an instant and a test starting just then died of
// ERR_INVALID_PACKAGE_CONFIG. So it is written only where it is missing or wrong, and arrives by
// a rename: a reader finds the whole file or none.

const fs = require("node:fs");
const { join } = require("node:path");

const TEXT = '{"type":"commonjs"}';

function commonjsBuild(dir) {
  const pkg = join(dir, "package.json");
  try {
    if (fs.readFileSync(pkg, "utf8") === TEXT) return;
  } catch { /* not there yet */ }
  const mine = `${pkg}.${process.pid}`;
  fs.writeFileSync(mine, TEXT);
  fs.renameSync(mine, pkg);
}

module.exports = { commonjsBuild };
