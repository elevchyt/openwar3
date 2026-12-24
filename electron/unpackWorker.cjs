// 7-Zip, compiled to WebAssembly (`7z-wasm`, LGPL + the unRAR restriction), in a thread of its own:
// `callMain` is synchronous, and gigabytes of it on the main process would freeze the window.
// One library reads every format (zip, rar, 7z, tar, iso…) on every platform the app ships for,
// with no binary to build per architecture. Measured: 2.5 GB of zip in 5 s, ~100 MB resident.
//
// CommonJS like preload.cjs, so the 32-bit Linux shell loads this same file (docs/linux.md).

const { parentPort, workerData } = require("node:worker_threads");
const { basename, dirname } = require("node:path");
const SevenZip = require("7z-wasm");

const { archive, out } = workerData;

(async () => {
  const lines = [];
  const errors = [];
  const zip = await SevenZip({
    print: (line) => lines.push(line),
    printErr: (line) => errors.push(line),
    stdin: () => null, // never the terminal the app was started from
  });
  zip.FS.mkdir("/in");
  zip.FS.mount(zip.NODEFS, { root: dirname(archive) }, "/in");
  // A password that is nobody's: an encrypted archive then FAILS instead of asking for one.
  const args = ["-pnone", `/in/${basename(archive)}`];
  if (out) {
    zip.FS.mkdir("/out");
    zip.FS.mount(zip.NODEFS, { root: out }, "/out");
    // The archive's file TIMES are not kept. Nothing of ours reads them, and a date Node cannot hold
    // comes back from the disk as NaN and stops 7-Zip in the middle (seen on Electron 18's Node 16).
    const nodes = zip.NODEFS.node_ops;
    const setattr = nodes.setattr;
    nodes.setattr = (node, { atime, mtime, ctime, timestamp, ...attr }) => setattr(node, attr);
    // Counted at the write, because 7-Zip's own percentage reaches `print` only as one last line.
    const ops = zip.NODEFS.stream_ops;
    const write = ops.write;
    let written = 0;
    let told = 0;
    ops.write = (...a) => {
      const n = write(...a);
      written += n;
      if (Date.now() - told > 200) {
        told = Date.now();
        parentPort.postMessage({ written });
      }
      return n;
    };
    args.unshift("x", "-y", "-bd", "-o/out");
  } else args.unshift("l", "-slt", "-ba", "-bd");
  let code;
  try {
    code = zip.callMain(args);
  } catch (err) {
    code = typeof err?.status === "number" ? err.status : 2;
    errors.push(String(err?.message ?? err));
  }
  let size = 0;
  let encrypted = false;
  if (!out) {
    for (const line of lines) {
      if (line.startsWith("Size = ")) size += Number(line.slice(7)) || 0;
      else if (line === "Encrypted = +") encrypted = true;
    }
  }
  parentPort.postMessage({ done: true, code, errors, size, encrypted, lines: out ? lines.join("\n") : "" });
})().catch((err) => parentPort.postMessage({ done: true, code: 2, errors: [String(err?.message ?? err)], size: 0, encrypted: false }));
