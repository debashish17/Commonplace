// Static asset inventory for Phase 4 (V2-4A.1): sizes (and gzip sizes) of the
// built web bundle and the source public assets, so transfer/loading claims
// rest on measured bytes rather than guesses. Note Vite copies public/ into
// dist/, so the two trees overlap by construction — they are reported
// separately and must not be summed together.
//
//   node scripts/v2-baseline/phase4/assets-inventory.mjs --out artifacts/phase4/assets.json
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { round } from "./stats.mjs";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const outFile = args.out ?? "artifacts/phase4/assets.json";
const commit = args.commit ?? process.env.BENCH_COMMIT ?? "unknown";

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) stack.push(p);
      else if (entry.isFile()) out.push(p);
    }
  }
  return out;
}

function inventory(label, root) {
  const files = walk(root).map((f) => {
    const buf = fs.readFileSync(f);
    let gzipBytes = null;
    try {
      gzipBytes = zlib.gzipSync(buf, { level: 9 }).length;
    } catch {
      gzipBytes = null;
    }
    return {
      path: path.relative(process.cwd(), f),
      bytes: buf.length,
      gzipBytes,
      ext: path.extname(f).toLowerCase(),
    };
  });
  files.sort((a, b) => b.bytes - a.bytes);
  const byExt = {};
  for (const f of files) {
    const e = byExt[f.ext ?? "(none)"] ?? { count: 0, bytes: 0, gzipBytes: 0 };
    e.count += 1;
    e.bytes += f.bytes;
    e.gzipBytes += f.gzipBytes ?? 0;
    byExt[f.ext ?? "(none)"] = e;
  }
  return {
    label,
    root: path.relative(process.cwd(), root),
    exists: fs.existsSync(root),
    fileCount: files.length,
    totalBytes: files.reduce((a, f) => a + f.bytes, 0),
    totalGzipBytes: files.reduce((a, f) => a + (f.gzipBytes ?? 0), 0),
    byExtension: byExt,
    largest: files.slice(0, 15),
  };
}

const artifact = {
  kind: "phase4-assets",
  commit,
  measuredAtEpochMs: Date.now(),
  trees: [
    inventory("web-dist (production build output; includes Vite's copy of public/)", "apps/web/dist"),
    inventory("web-public-assets (source assets under apps/web/public/assets)", "apps/web/public/assets"),
    inventory("web-public-all (source public dir)", "apps/web/public"),
  ],
  note:
    "dist/ already contains public/, so dist and public totals overlap and must not be added. " +
    "What a browser actually transfers is measured separately by browser-sample.mjs PerformanceResourceTiming.",
};
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(artifact, null, 2));
for (const t of artifact.trees) {
  console.log(
    `[assets] ${t.label}: files=${t.fileCount} total=${t.totalBytes}B gzip=${round(t.totalGzipBytes / 1024, 1)}KiB largest=${t.largest[0]?.path ?? "-"} (${t.largest[0]?.bytes ?? 0}B)`,
  );
}
console.log(`[assets] -> ${outFile}`);
