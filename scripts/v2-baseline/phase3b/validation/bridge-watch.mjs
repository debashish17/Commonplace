// V2-3B live validation — LOCAL mailbox watcher for the one-shot bridge.
//
// The sandbox validation server (mailbox mode) writes synthetic transcript
// requests into its mailbox dir; this watcher downloads each request with
// `sbx cp`, feeds it to the local one-shot bridge agent (bridge-agent.mts,
// stdio, muse-ember-1.1, local key only, max 2 dispatches per agent
// lifetime), and uploads the raw extraction response. No secret crosses
// into the sandbox; only synthetic transcript + extraction JSON move.
// Stderr/logs carry seq/chars/counts only — never transcripts or prompts.
//
// Modes:
//   --live  real bridge agent (owner-confirmed free Ember for this run)
//   --dry   canned extraction from bridge-extraction.json (plumbing test,
//           no provider call, no credential read)
//
// Usage (owner machine, repo root):
//   node scripts/v2-baseline/phase3b/validation/bridge-watch.mjs --live
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import process from "node:process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(join(here, "..", "..", "..", ".."));
function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const SBX = arg("--sandbox-id", "sbx_001m8gx71gkcpwdnhzr24mn3ezg");
const REMOTE_DIR = "/home/agent/workspace/Commonplace-liveval/mailbox";
const HELP = "/home/agent/workspace/liveval-help.sh";
const live = process.argv.includes("--live");
const dry = process.argv.includes("--dry");
if (live === dry) {
  console.error("[bridge-watch] exactly one of --live / --dry is required");
  process.exit(2);
}
const maxServed = Math.min(2, Math.max(1, Number(arg("--max-served", "2")) || 2));
const maxMinutes = Number(arg("--max-minutes", "12")) || 12;
const outPath = resolve(
  arg("--out", join(repoRoot, "docs", "benchmarks", "v2", "phase3b-validation", live ? "bridge-watch-live.json" : "bridge-watch-dry.json")),
);
const localDir = join(tmpdir(), "opencode", "liveval-mailbox");
mkdirSync(localDir, { recursive: true });
mkdirSync(dirname(outPath), { recursive: true });

const result = {
  startedAt: new Date().toISOString(),
  mode: live ? "live" : "dry",
  served: [],
  classification: "incomplete",
};
const t0 = Date.now();
const log = (m) => console.error(`[bridge-watch ${Date.now() - t0}ms] ${m}`);

function sbx(args, opts = {}) {
  const r = spawnSync("sbx", args, { encoding: "utf8", shell: true, timeout: 120000, ...opts });
  return r;
}
function listRemote() {
  const r = sbx(["--cloud", "exec", SBX, "--", "bash", HELP, "mailbox-list"]);
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  return [...out.matchAll(/request-(\d+)\.json/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
}
function download(remote, local) {
  const r = sbx(["--cloud", "cp", `${SBX}:${remote}`, local]);
  return r.status === 0 && existsSync(local);
}
function upload(local, remote) {
  const r = sbx(["--cloud", "cp", local, `${SBX}:${remote}`]);
  return r.status === 0;
}

// --- live agent wiring -------------------------------------------------------
let agent = null;
const pending = new Map();
let nextId = 0;
let agentDone = false;
function startAgent() {
  agent = spawn(
    process.execPath,
    [
      "--import", "./apps/server/node_modules/tsx/dist/loader.mjs",
      "scripts/v2-baseline/phase3b/validation/bridge-agent.mts",
      "--max-calls", "2",
    ],
    { cwd: repoRoot, stdio: ["pipe", "pipe", "pipe"] },
  );
  agent.stderr.on("data", (d) => process.stderr.write(`[agent] ${d}`));
  const rl = createInterface({ input: agent.stdout });
  rl.on("line", (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const id = Number(msg.id ?? -1);
    pending.get(id)?.(msg);
    pending.delete(id);
  });
  agent.on("exit", () => { agentDone = true; });
}
async function agentExtract(transcript, context) {
  nextId += 1;
  const id = nextId;
  const p = new Promise((res, rej) => {
    pending.set(id, res);
    setTimeout(() => rej(new Error("agent response timeout")), 180000).unref?.();
  });
  agent.stdin.write(`${JSON.stringify({ id, op: "extractMeeting", transcript, context })}\n`);
  return p;
}

const canned = dry
  ? JSON.parse(readFileSync(join(repoRoot, "docs", "benchmarks", "v2", "phase3b-validation", "bridge-extraction.json"), "utf8"))
  : null;
if (live) startAgent();

const seen = new Set();
const deadline = t0 + maxMinutes * 60000;
try {
  while (Date.now() < deadline && result.served.length < maxServed) {
    const seqs = listRemote();
    for (const seq of seqs) {
      if (seen.has(seq) || result.served.length >= maxServed) continue;
      seen.add(seq);
      const localReq = join(localDir, `request-${seq}.json`);
      if (!download(`${REMOTE_DIR}/request-${seq}.json`, localReq)) {
        log(`seq=${seq} download failed (retry next poll)`);
        seen.delete(seq);
        continue;
      }
      let req;
      try { req = JSON.parse(readFileSync(localReq, "utf8")); } catch { continue; }
      const transcript = String(req.transcript ?? "");
      const context = req.context && typeof req.context === "object" ? req.context : { zoneId: "project_room" };
      log(`seq=${seq} chars=${transcript.length} mode=${live ? "live" : "dry"}`);
      let response;
      if (dry) {
        response = { result: canned };
        result.served.push({ seq, mode: "dry", ok: true, chars: transcript.length });
      } else {
        try {
          const msg = await agentExtract(transcript, context);
          if (msg.ok === true) {
            response = { result: msg.result };
            result.served.push({
              seq, mode: "live", ok: true, chars: transcript.length,
              callIndex: msg.callIndex ?? null,
              transportAttempts: msg.transportAttempts ?? null,
              totalUsage: msg.totalUsage ?? null,
            });
          } else {
            response = { result: null, errorKind: String(msg.errorKind ?? "agent-refused") };
            result.served.push({ seq, mode: "live", ok: false, errorKind: response.errorKind, chars: transcript.length });
          }
        } catch (e) {
          response = { result: null, errorKind: "agent-error" };
          result.served.push({ seq, mode: "live", ok: false, errorKind: String(e?.message ?? e).slice(0, 200), chars: transcript.length });
        }
      }
      const localRes = join(localDir, `response-${seq}.json`);
      writeFileSync(localRes, JSON.stringify(response), { mode: 0o600 });
      const okUp = upload(localRes, `${REMOTE_DIR}/response-${seq}.json`);
      log(`seq=${seq} uploaded=${okUp}`);
      result.served[result.served.length - 1].uploaded = okUp;
    }
    if (result.served.length >= maxServed) break;
    if (live && agentDone && result.served.length > 0) break;
    await new Promise((r) => setTimeout(r, 3000));
  }
} finally {
  try { agent?.stdin.end(); } catch { /* ignore */ }
  result.finishedAt = new Date().toISOString();
  result.elapsedMs = Date.now() - t0;
  result.classification = result.served.some((s) => s.ok) ? (live ? "watch-live-ok" : "watch-dry-ok") : "watch-no-service";
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`);
  log(`classification=${result.classification} served=${result.served.length}`);
}
process.exit(result.classification.endsWith("-ok") ? 0 : 2);
